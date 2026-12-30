/**
 * Sheets linked to sheets: the halves of a floor at 1/8" and its overall plan at 1/16" show the
 * same level; callouts and beam tags are only on the halves, the whole floor only on the overall
 * sheet. A sheet-to-sheet link (`SetSheetToSheetLink`, set schema 6) ties a view on one page
 * (`pdf`, the finer sheet) to a view on another (`to`) with a similarity fitted on the grid
 * crossings both read (`fitSheetToSheet`, the fit of `register_sheet`).
 *
 * This module is pure: which views the index proposes to link (`sheetLinkCandidates`: plan views
 * of one level, discipline and aspect on two pages, a partial one to an overall one covering it,
 * or at two scales where coverage is unknown), whether a fit stands (`judgeSheetFit`), the halves'
 * tags and callouts drawn on the overall sheet (`linkedOverlayItems`), the occurrences of an
 * element on a linked sheet mapped onto the sheet asked for (`linkedOccurrences`, for
 * `query_elements { sheet }`), and measurements counted once (`linkedMeasurements`).
 *
 * **Counted once.** A measurement (a takeoff markup) belongs to the sheet it is drawn on and is
 * counted there only. A linked sheet shows it projected through the link (an overlay item, never a
 * markup), so the Summary, which reads markups, counts it once by construction. Tools that place
 * measurements (Take off beams) look at the linked sheets first and leave out what is already
 * measured there. A measurement drawn by hand on both sheets (same condition, the same place once
 * mapped) is a **duplicate**: the one on the coarser sheet (`to`) is reported, never deleted.
 */
import type { PdfBox } from '../../integrations/pdf'
import type { SetFinding, SetSheetToSheetLink } from '../../persistence/set-findings'
import { type ProjectSheet, registerIndex } from '../../persistence/project-register'
import { scaleOfText } from '../drawing/title-block'
import type { PdfDocument } from '../model/document'
import { mapBox, sheetToSheetMap, type SheetToSheetFit } from '../project/sheet-links'
import type { DrawingOccurrence } from './elements'
import type { DocumentIndex } from './index-view'
import { foldLevel, isTaggedPlan, readViewTags, type ViewTagContext } from './view-tags'

const PT_PER_MM = 72 / 25.4

/** Tolerances of the link checks. */
export const LINKED_SHEETS = Object.freeze({
  /** A fit needs at least this many crossings named on both sheets. */
  minCrossings: 3,
  /** A fit whose residual is above this (points of `to`) is poor. */
  maxResidualPt: 3,
  /** The fitted scale may differ from the views' scales by this share. */
  scaleTolerance: 0.05,
  /** Two mapped places closer than this (paper mm on the sheet shown) are one. */
  samePlaceMm: 3,
  /** The scales of two views of one level differ by at least this factor to be linked. */
  minScaleStep: 1.2,
  /** An overall view covers a partial one naming at least this share of its gridlines. */
  coverShare: 0.8,
})

/** A plan view of the index with its level and scale. */
export interface LinkableView {
  documentId: string
  pageId: string
  sheetNumber: string | null
  /** The view's entry id (`view:…`), which a link saves as `viewId`. */
  viewId: string
  /** The reader's id on the page (`v1`), which the grid readers take. */
  readerViewId: string
  title: string | null
  level: string
  /** Its sheet's discipline (the view tags), or null. */
  discipline: string | null
  /** Its aspect (`general`, `rebar-top`, …), or null. */
  aspect: string | null
  /** Overall or partial, or null while not known. */
  coverage: string | null
  /** Its gridlines' names (empty: none read). */
  gridNames: string[]
  /** Real mm per paper mm. */
  ratio: number
  boxMm: PdfBox
}

/** Two views the index proposes to link: `from` (the finer scale) drawn again on `to`. */
export interface SheetLinkCandidate {
  level: string
  from: LinkableView
  to: LinkableView
}

/**
 * The plan views of the indexes with a level and a scale (key plans left out), with their tags
 * (`./view-tags.ts`: the level, discipline, aspect and coverage as classified, read with the
 * project's register, members and aspect list in `context`).
 */
export function linkableViews(
  indexes: readonly DocumentIndex[],
  findings: readonly SetFinding[] = [],
  context: Omit<ViewTagContext, 'findings'> = {},
): LinkableView[] {
  const tags = readViewTags(indexes, { ...context, findings })
  const out: LinkableView[] = []
  for (const index of indexes)
    for (const sheet of index.sheets ?? [])
      for (const view of sheet.views ?? []) {
        if (!isTaggedPlan(view)) continue
        const viewTags = tags.view(index.documentId, view.entryId)
        const level = viewTags?.mappedLevel ?? viewTags?.level.value ?? view.level
        const ratio = scaleOfText(view.scale ?? '')?.ratio ?? null
        if (!level || !ratio) continue
        out.push({
          documentId: index.documentId,
          pageId: sheet.pageId,
          sheetNumber: sheet.sheetNumber,
          viewId: view.entryId,
          readerViewId: view.id,
          title: view.title,
          level: foldLevel(level),
          discipline: viewTags?.discipline ?? sheet.discipline ?? null,
          aspect: viewTags?.aspect.value ?? null,
          coverage: viewTags?.coverage.value ?? null,
          gridNames: view.grids?.names ?? [],
          ratio,
          boxMm: view.boxMm,
        })
      }
  return out
}

/**
 * Whether `to` covers `from`: where both read gridlines, `to` names at least `coverShare` of
 * `from`'s; without gridlines on either, nothing says otherwise.
 */
const covers = (to: LinkableView, from: LinkableView) => {
  if (!to.gridNames.length || !from.gridNames.length) return true
  const names = new Set(to.gridNames)
  const shared = from.gridNames.filter((name) => names.has(name)).length
  return shared >= from.gridNames.length * LINKED_SHEETS.coverShare
}

/**
 * Whether `from` may be linked to `to` as the part of a level drawn again on its overall view:
 * with both coverages known (LG5), a partial view to an overall one covering it, not finer than
 * it; else (the fallback before coverage tags) scales differing by `minScaleStep`.
 */
function linkable(from: LinkableView, to: LinkableView): boolean {
  if (from.coverage && to.coverage)
    return (
      from.coverage === 'partial' &&
      to.coverage === 'overall' &&
      to.ratio >= from.ratio &&
      covers(to, from)
    )
  return to.ratio >= from.ratio * LINKED_SHEETS.minScaleStep
}

const placeOf = (view: LinkableView) => ({
  documentId: view.documentId,
  pageId: view.pageId,
  viewId: view.viewId,
})
const samePage = (a: { documentId: string; pageId: string }, b: typeof a) =>
  a.documentId === b.documentId && a.pageId === b.pageId

/**
 * Whether `a` and `b` are one place of a link: the same page, or with the project's `register`
 * revisions of the same register sheet (SR18: a link made on an older revision ties its sheet, so
 * the current revision is not proposed again).
 */
const samePlace = (
  register: readonly ProjectSheet[] | undefined,
  a: { documentId: string; pageId: string },
  b: { documentId: string; pageId: string },
) => {
  if (samePage(a, b)) return true
  if (!register?.length) return false
  const index = registerIndex(register)
  const sheet = index.ofPage(a.documentId, a.pageId)?.sheet
  return !!sheet && sheet === index.ofPage(b.documentId, b.pageId)?.sheet
}

/** Whether `links` already tie the pages (or register sheets) of `a` and `b` (either way). */
const linked = (
  links: readonly SetSheetToSheetLink[],
  a: LinkableView,
  b: LinkableView,
  register?: readonly ProjectSheet[],
) =>
  links.some(
    (link) =>
      (samePlace(register, link.pdf, a) && samePlace(register, link.to, b)) ||
      (samePlace(register, link.pdf, b) && samePlace(register, link.to, a)),
  )

/**
 * The views to link: plan views of the same level, discipline and aspect on two pages, a partial
 * view (`from`) to each overall one covering it where both coverages are known, else the finer one
 * to each coarser one (`minScaleStep`), leaving out the pairs `links` already tie. Two views at one
 * scale (the two halves) are not linked to each other, nor an architectural plan to a structural
 * one (its tags would be drawn on the other, its measurements counted twice).
 */
export function sheetLinkCandidates(
  indexes: readonly DocumentIndex[],
  findings: readonly SetFinding[] = [],
  links: readonly SetSheetToSheetLink[] = [],
  context: Omit<ViewTagContext, 'findings'> = {},
): SheetLinkCandidate[] {
  const byGroup = new Map<string, LinkableView[]>()
  for (const view of linkableViews(indexes, findings, context)) {
    const key = `${view.level}|${view.discipline ?? ''}|${view.aspect ?? ''}`
    const list = byGroup.get(key)
    if (list) list.push(view)
    else byGroup.set(key, [view])
  }
  const out: SheetLinkCandidate[] = []
  for (const views of byGroup.values())
    for (const from of views)
      for (const to of views) {
        if (samePage(from, to)) continue
        if (!linkable(from, to)) continue
        if (linked(links, from, to, context.register)) continue
        out.push({ level: from.level, from, to })
      }
  return out
}

/** Whether a fit of `candidate` stands: enough crossings, a small residual, the views' scales. */
export function judgeSheetFit(
  candidate: Pick<SheetLinkCandidate, 'from' | 'to'>,
  fit: SheetToSheetFit | null,
): { ok: true } | { ok: false; reason: string } {
  if (!fit || fit.pairs.length < 2)
    return { ok: false, reason: 'fewer than two grid crossings are named on both sheets' }
  if (fit.pairs.length < LINKED_SHEETS.minCrossings)
    return {
      ok: false,
      reason: `only ${fit.pairs.length} grid crossings are named on both sheets (${LINKED_SHEETS.minCrossings} needed)`,
    }
  const expected = candidate.from.ratio / candidate.to.ratio
  if (Math.abs(fit.scale - expected) > expected * LINKED_SHEETS.scaleTolerance)
    return {
      ok: false,
      reason: `the grids fit at ${fit.scale.toFixed(3)} where the views' scales give ${expected.toFixed(3)}`,
    }
  if (fit.residualPt > LINKED_SHEETS.maxResidualPt)
    return { ok: false, reason: `the grids fit to ${fit.residualPt.toFixed(1)} pt` }
  return { ok: true }
}

/** The link a candidate and its fit make (not saved; `confirmed` when asked). */
export function sheetLinkOf(
  candidate: SheetLinkCandidate,
  fit: SheetToSheetFit,
  assets: { from: string; to: string },
  options: { id: string; confirmed?: boolean },
): SetSheetToSheetLink {
  return {
    id: options.id,
    kind: 'sheet',
    pdf: placeOf(candidate.from),
    to: placeOf(candidate.to),
    assetId: assets.from,
    toAssetId: assets.to,
    transform: fit.transform,
    residualPt: fit.residualPt,
    level: candidate.level,
    ...(options.confirmed ? { confirmed: true as const } : {}),
  }
}

// ── Mapping between linked sheets ────────────────────────────────────────────────────────────

/** Page mm on one sheet to page mm on the other, through `link` from its `from` end. */
export function linkMapMm(
  link: SetSheetToSheetLink,
  from: 'pdf' | 'to',
): ((point: { x: number; y: number }) => { x: number; y: number }) | null {
  const map = sheetToSheetMap(link, from)
  if (!map) return null
  return (point) => {
    const at = map({ x: point.x * PT_PER_MM, y: point.y * PT_PER_MM })
    return { x: at.x / PT_PER_MM, y: at.y / PT_PER_MM }
  }
}

/** The box (page mm) of the view a link end names, from the index; null without one. */
export function linkViewBox(
  indexes: readonly DocumentIndex[],
  place: SetSheetToSheetLink['pdf'],
): PdfBox | null {
  if (!place.viewId) return null
  const index = indexes.find((item) => item.documentId === place.documentId)
  const sheet = index?.sheets?.find((item) => item.pageId === place.pageId)
  return sheet?.views?.find((view) => view.entryId === place.viewId)?.boxMm ?? null
}

const inside = (box: PdfBox | null, p: { x: number; y: number }) =>
  !box || (p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY)
const centre = (box: PdfBox) => ({ x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 })

/** The links of `links` that draw another sheet onto page `pageId` of `documentId`. */
export const linksOnto = (
  links: readonly SetSheetToSheetLink[],
  documentId: string,
  pageId: string,
): { link: SetSheetToSheetLink; from: 'pdf' | 'to' }[] =>
  links.flatMap((link) => [
    ...(samePage(link.to, { documentId, pageId }) ? [{ link, from: 'pdf' as const }] : []),
    ...(samePage(link.pdf, { documentId, pageId }) ? [{ link, from: 'to' as const }] : []),
  ])

/** A tag or callout of a linked sheet, drawn on the sheet it is linked to (page mm there). */
export interface LinkedOverlayItem {
  /** `linked:<link id>:<entry id>`. */
  id: string
  kind: 'tag' | 'callout'
  /** The entry on its own sheet. */
  entryId: string
  documentId: string
  pageId: string
  linkId: string
  /** Where it is drawn: the page it is linked onto. */
  onDocumentId: string
  onPageId: string
  label: string
  boxMm: PdfBox
}

/**
 * The tags and callouts of the `pdf` sheets of `links` (the halves) drawn on their `to` sheets (the
 * overall plan), mapped through each link; only those inside the linked view on the `pdf` sheet
 * when the link names one. Weak tags (numbers) are left out, as the overlay leaves them out.
 */
export function linkedOverlayItems(
  indexes: readonly DocumentIndex[],
  links: readonly SetSheetToSheetLink[],
): LinkedOverlayItem[] {
  const out: LinkedOverlayItem[] = []
  for (const link of links) {
    const index = indexes.find((item) => item.documentId === link.pdf.documentId)
    const map = linkMapMm(link, 'pdf')
    if (!index || !map) continue
    const area = linkViewBox(indexes, link.pdf)
    const entries = [
      ...index.tags.filter((tag) => !tag.weak).map((tag) => ({ kind: 'tag' as const, mark: tag })),
      ...index.callouts.map((callout) => ({ kind: 'callout' as const, mark: callout })),
    ]
    for (const { kind, mark } of entries) {
      if (mark.pageId !== link.pdf.pageId || !inside(area, centre(mark.boxMm))) continue
      out.push({
        id: `linked:${link.id}:${mark.entryId}`,
        kind,
        entryId: mark.entryId,
        documentId: link.pdf.documentId,
        pageId: link.pdf.pageId,
        linkId: link.id,
        onDocumentId: link.to.documentId,
        onPageId: link.to.pageId,
        label: mark.text,
        boxMm: mapBox(mark.boxMm, map),
      })
    }
  }
  return out
}

/** An occurrence of a linked sheet shown on the sheet asked for. */
export interface LinkedOccurrence {
  occurrence: DrawingOccurrence
  linkId: string
  /** Its point on the sheet asked for, page mm. */
  atMm: { x: number; y: number }
  documentId: string
  pageId: string
}

/**
 * The occurrences of `occurrences` on sheets linked to page `pageId` of `documentId`, mapped onto
 * it (both ways: a half's tags onto the overall plan, the overall plan's onto a half, only those
 * landing inside the view the link names there). One the page already has within `samePlaceMm`
 * (paper mm there) is the same occurrence and is left out: counted once.
 */
export function linkedOccurrences(
  occurrences: readonly DrawingOccurrence[],
  links: readonly SetSheetToSheetLink[],
  indexes: readonly DocumentIndex[],
  documentId: string,
  pageId: string,
): LinkedOccurrence[] {
  const own = occurrences.filter((item) => item.documentId === documentId && item.pageId === pageId)
  const out: LinkedOccurrence[] = []
  for (const { link, from } of linksOnto(links, documentId, pageId)) {
    const source = from === 'pdf' ? link.pdf : link.to
    const target = from === 'pdf' ? link.to : link.pdf
    const map = linkMapMm(link, from)
    if (!map) continue
    const sourceArea = linkViewBox(indexes, source)
    const targetArea = linkViewBox(indexes, target)
    for (const occurrence of occurrences) {
      if (occurrence.documentId !== source.documentId || occurrence.pageId !== source.pageId)
        continue
      if (!inside(sourceArea, occurrence.atMm)) continue
      const at = map(occurrence.atMm)
      if (!inside(targetArea, at)) continue
      const near = (p: { x: number; y: number }) =>
        Math.hypot(p.x - at.x, p.y - at.y) <= LINKED_SHEETS.samePlaceMm
      if (own.some((item) => near(item.atMm)) || out.some((item) => near(item.atMm))) continue
      out.push({ occurrence, linkId: link.id, atMm: at, documentId, pageId })
    }
  }
  return out
}

// ── Measurements counted once ────────────────────────────────────────────────────────────────

/** A takeoff markup as the check reads it: its condition and points, page mm. */
export interface LinkedMeasurement {
  markupId: string
  documentId: string
  pageId: string
  /** Its condition (`typeId`), else its subject. */
  key: string
  points: { x: number; y: number }[]
}

/**
 * The takeoff markups of `document` as `linkedMeasurements` reads them, each with its page's own
 * document (`documentOf`: a project tab's page is its sheet file's, as the links name it; absent:
 * `document`'s).
 */
export function measurementsOf(
  document: PdfDocument,
  documentOf: (pageId: string) => string = () => document.documentId,
): LinkedMeasurement[] {
  const out: LinkedMeasurement[] = []
  for (const markup of document.records?.markups ?? []) {
    if (!markup.kind.startsWith('measure-')) continue
    const geometry = (markup as { geometry?: unknown }).geometry as
      | { points?: { x: number; y: number }[]; loops?: { x: number; y: number }[][] }
      | undefined
    const points = geometry?.points ?? geometry?.loops?.flat() ?? []
    if (!points.length) continue
    const typeId = (markup as { typeId?: string | null }).typeId
    out.push({
      markupId: markup.id,
      documentId: documentOf(markup.pageId),
      pageId: markup.pageId,
      key: typeId ? `type:${typeId}` : `subject:${markup.subject}`,
      points: points.map((p) => ({ x: p.x, y: p.y })),
    })
  }
  return out
}

/** Whether every point of `a` mapped lies within `mm` of a point of `b`, and the reverse. */
function samePlaces(
  a: readonly { x: number; y: number }[],
  b: readonly { x: number; y: number }[],
  map: (p: { x: number; y: number }) => { x: number; y: number },
  mm: number,
) {
  const mapped = a.map(map)
  const near = (p: { x: number; y: number }, list: readonly { x: number; y: number }[]) =>
    list.some((q) => Math.hypot(p.x - q.x, p.y - q.y) <= mm)
  return mapped.every((p) => near(p, b)) && b.every((p) => near(p, mapped))
}

/** What `linkedMeasurements` finds for a page. */
export interface LinkedMeasurements {
  /** Measurements of linked sheets shown on this page (projected, not counted here). */
  shown: { measurement: LinkedMeasurement; linkId: string; pointsMm: { x: number; y: number }[] }[]
  /**
   * Measurements drawn on both ends of a link: `duplicate` (on the coarser sheet, `to`) repeats
   * `original` (on the finer sheet). Reported, never deleted.
   */
  duplicates: { duplicate: LinkedMeasurement; original: LinkedMeasurement; linkId: string }[]
}

/**
 * The measurements of the sheets linked to page `pageId` of `documentId` shown on it, and the
 * measurements drawn on both ends of each of its links (see the module comment: counted once).
 */
export function linkedMeasurements(
  measurements: readonly LinkedMeasurement[],
  links: readonly SetSheetToSheetLink[],
  documentId: string,
  pageId: string,
): LinkedMeasurements {
  const out: LinkedMeasurements = { shown: [], duplicates: [] }
  const on = (place: { documentId: string; pageId: string }) =>
    measurements.filter((m) => samePage(m, place))
  for (const { link, from } of linksOnto(links, documentId, pageId)) {
    const map = linkMapMm(link, from)
    if (!map) continue
    const source = from === 'pdf' ? link.pdf : link.to
    for (const measurement of on(source))
      out.shown.push({ measurement, linkId: link.id, pointsMm: measurement.points.map(map) })
    // Duplicates: the finer sheet's measurement wins; the coarser one is the duplicate.
    const toMap = linkMapMm(link, 'pdf')
    if (!toMap) continue
    const fine = on(link.pdf)
    for (const coarse of on(link.to)) {
      const original = fine.find(
        (item) =>
          item.key === coarse.key &&
          samePlaces(item.points, coarse.points, toMap, LINKED_SHEETS.samePlaceMm),
      )
      if (original && !out.duplicates.some((d) => d.duplicate.markupId === coarse.markupId))
        out.duplicates.push({ duplicate: coarse, original, linkId: link.id })
    }
  }
  return out
}
