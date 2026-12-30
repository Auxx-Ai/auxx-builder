/**
 * Copy a sheet's takeoff to similar sheets: the takeoff markups of one page (Linear, Area,
 * Perimeter and Count measurements, with their conditions; optionally only some conditions or some
 * markups) copied onto other pages of the same PDF, then what differs on each target listed for
 * review.
 *
 * - **Where the copies land** (`readCopyTakeoff`), per target page, the first that applies (one
 *   rule with a paste to levels):
 *   1. a saved sheet-to-sheet link between the two pages (either direction);
 *   2. the two views' fits to the project grid (`viewTransformBetween` onto a target view the
 *      request names, `toViewKeys`, else `pageGridTransform` of `../clipboard/paste-views`): the
 *      turn and the scale between them, so the copy keeps its real size; needs the project's level
 *      navigation;
 *   3. only for pages without fitted views: the similarity fitted on the grid crossings both pages
 *      name (`fitSheetToSheet`, the fit of `link_sheets`), standing with at least
 *      `COPY_TAKEOFF.minCrossings` crossings and a residual of at most `COPY_TAKEOFF.maxResidualPt`;
 *   4. Paste aligned (`pasteAlignment`): the page alignment saved between the two pages, else the
 *      pages' lower-left corners together (the pages share a frame), with a note when they have
 *      another size.
 * - **The copy** (`planCopyTakeoff`) is the paste of the clipboard (`pastedMarkupsOnPage`,
 *   `pasteMarkupsMutation`): new ids, the same conditions, every target in one mutation (one undo
 *   step). A copy that is already there (`isCopyAlreadyThere`, a paste to levels' rule too: same
 *   kind and condition, every point within `duplicateMm`) is left out, so copying again adds only
 *   what is missing. Values of the columns that tie a markup to a source entry ("Region callout",
 *   "Beam tag", "Model record") are not copied. A target page with no scale gets the source's,
 *   through the transform's scale.
 * - **Review** (`CopyReviewItem`), per target: copied edges that do not land on the target's
 *   linework where the source edge landed on the source's (a moved wall, a changed outline); X'd
 *   openings (`readOpenings`) on one sheet and not the other within the copied takeoff's extent (a
 *   new shaft: the copied Area has no hole there; a filled one: the copied Area keeps its hole);
 *   and a target whose page scale differs from the copy's. Derived, never saved. The same review
 *   over takeoff pasted to levels (`reviewPastedTakeoff`, PL9).
 *
 * Pure apart from the reads `readCopyTakeoff` asks of its `CopyTakeoffSheets`.
 */
import type { Point2 } from '../../geometry/vec2'
import type { Transform2D } from '../../editor/actions/transform'
import type { PageLinework } from '../../integrations/pdf/linework'
import { LINEWORK_CURVE, LINEWORK_HATCH } from '../../integrations/pdf/linework'
import type { PdfTextRun } from '../../integrations/pdf/text'
import type { SetSheetToSheetLink } from '../../persistence/set-findings'
import type { HistoryMutation } from '../../shell/history/document-history'
import { pastedMarkupsOnPage, pasteMarkupsMutation } from '../clipboard/clipboard'
import { pasteAlignment, similarityTransform } from '../clipboard/paste-special'
import type { PdfMarkupClipboard } from '../clipboard/clipboard'
import {
  fitToTransform2D,
  pageGridTransform,
  type PasteViewReport,
  type PasteViewsContext,
  pasteSourceView,
  poorFitNote,
  sourceViewsAt,
} from '../clipboard/paste-views'
import { setScaleMutation } from '../commands/calibrations'
import { type MarkupCommandOptions, transformedMarkup } from '../commands/markups'
import { readOpenings, type ReadOpening } from '../drawing/regions'
import { ringHolds } from '../drawing/region-raster'
import { CUSTOM_SCALE_PRESET_ID } from '../measure/scale-list'
import { pageScaleOf } from '../measure/regions'
import { scaleAt } from '../measure/scale'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { isTakeoffKind } from '../model/takeoff'
import {
  COPY_TAKEOFF,
  COPY_TAKEOFF_TIED_COLUMNS,
  type CopyTakeoffRequest,
  copiedTakeoffMarkups,
  copyAlreadyThere,
  isCopyAlreadyThere,
} from './copy-takeoff-source'
import type { LevelNavigation } from './level-navigation'
import { pointsBox } from './point-box'
import { fitSheetToSheet, type SheetCrossing } from '../project/sheet-links'
import { type ViewFit, type ViewRef, type ViewTransform, viewTransformBetween } from './view-fits'

export {
  COPY_TAKEOFF,
  COPY_TAKEOFF_TIED_COLUMNS,
  type CopyTakeoffRequest,
  copiedTakeoffMarkups,
  isCopyAlreadyThere,
  pageTakeoffConditions,
} from './copy-takeoff-source'

const PT_PER_MM = 72 / 25.4

/** A page's drawing as the review reads it. */
export interface CopySheetDrawing {
  runs: readonly PdfTextRun[]
  linework: PageLinework | null
}

/** The reads the copy asks for (the app and the agent tool lend them over the PDF reader). */
export interface CopyTakeoffSheets {
  /** The named grid crossings of the page (PDF points), or null when none can be read. */
  crossings(pageId: string): Promise<readonly SheetCrossing[] | null>
  /** The page's text and linework, or null when it cannot be read. */
  drawing(pageId: string): Promise<CopySheetDrawing | null>
}

export type CopyAlignmentKind = 'link' | 'views' | 'grids' | 'page-alignment' | 'page'

/** How a target page was aligned with the source. */
export interface CopyAlignment {
  kind: CopyAlignmentKind
  /** Source page mm to target page mm. */
  transform: Transform2D
  /** The fit's residual, points of the target (link, views, grids). */
  residualPt?: number
  /** Crossings the fit used (grids). */
  crossings?: number
  linkId?: string
  /** The views' fit's quality (views; a poor one is noted, PL7). */
  quality?: ViewTransform['quality']
  /** The target view (`LevelView.key`) the views' fit placed the copy on (views). */
  viewKey?: string
  /** Why the grids were not used, or that the pages differ in size (page); a poor fit (views). */
  note?: string
}

/** What `readCopyTakeoff` gathered for one target page. */
export interface CopyTakeoffTargetRead {
  pageId: string
  alignment: CopyAlignment
  drawing: CopySheetDrawing | null
  openings: ReadOpening[]
}

export interface CopyTakeoffRead {
  request: CopyTakeoffRequest
  /** The markups copied (as they were when read; `planCopyTakeoff` reads them again). */
  markupIds: string[]
  source: { pageId: string; drawing: CopySheetDrawing | null; openings: ReadOpening[] }
  targets: CopyTakeoffTargetRead[]
  /** Target views left out (not in this PDF, unknown), with the reason. */
  skipped?: { label: string; reason: string }[]
}

export type CopyReviewKind = 'edge-off-linework' | 'new-opening' | 'missing-opening' | 'scale'

/** One thing to look at on a target page after the copy. */
export interface CopyReviewItem {
  /** `copy:<page id>:<n>`, stable within one copy. */
  id: string
  kind: CopyReviewKind
  pageId: string
  /** The copied markup it is about (edges, an Area over or around an opening). */
  markupIds: string[]
  message: string
  /** Where to look, page mm. */
  atMm: Point2
  /** Edges that do not land (each a two-point path), page mm. */
  pathsMm?: Point2[][]
  /** An opening's outline, page mm. */
  outlineMm?: Point2[]
}

/** What one target page got. */
export interface CopyTakeoffPageReport {
  pageId: string
  label: string
  alignment: CopyAlignmentKind
  residualPt?: number
  crossings?: number
  linkId?: string
  /** The views' fit's quality and the target view (views). */
  quality?: ViewTransform['quality']
  viewKey?: string
  /** Paper mm of the target per paper mm of the source. */
  scale: number
  note?: string
  copied: number
  alreadyThere: number
  /** The page scale the page was given (real mm per paper mm), when it had none. */
  calibrated?: number
}

export interface CopyTakeoffPlan {
  mutate: HistoryMutation<PdfDocument> | null
  pages: CopyTakeoffPageReport[]
  review: CopyReviewItem[]
  /** The new markups, by target page. */
  markupIds: string[]
  /** Conditions of the copied markups. */
  conditionIds: string[]
  /** Target views left out (`CopyTakeoffRead.skipped`). */
  skipped: { label: string; reason: string }[]
}

export const COPY_TAKEOFF_REFUSALS = Object.freeze({
  noSource: 'The page to copy from is not in the PDF.',
  noTargets: 'Choose the pages to copy to (other than the page copied from).',
  nothing: 'The page has no takeoff to copy (Linear, Area, Perimeter or Count measurements).',
  nothingChosen: 'None of the chosen markups or conditions are takeoff on the page copied from.',
  noLevels: 'Copy to levels in a project whose drawings are indexed.',
  unknownView: (key: string) => `The view “${key}” is not in the drawing index.`,
  viewNotHere: (sheet: string) => `${sheet} is not a page of this PDF.`,
})

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`

type TakeoffMarkup = PdfMeasurementMarkup

// ── Where the copies land ────────────────────────────────────────────────────────────────────

/** A transform in PDF points ([a, b, c, d, e, f]) as one in page mm. */
export function pointTransformToMm(transform: SetSheetToSheetLink['transform']): Transform2D {
  const [a, b, c, d, e, f] = transform
  return { a, b, c, d, tx: e / PT_PER_MM, ty: f / PT_PER_MM }
}

/** The transform's inverse, or null. */
function invert(t: Transform2D): Transform2D | null {
  const det = t.a * t.d - t.b * t.c
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null
  const a = t.d / det
  const b = -t.b / det
  const c = -t.c / det
  const d = t.a / det
  return { a, b, c, d, tx: -(a * t.tx + c * t.ty), ty: -(b * t.tx + d * t.ty) }
}

const apply = (t: Transform2D, p: Point2): Point2 => ({
  x: t.a * p.x + t.c * p.y + t.tx,
  y: t.b * p.x + t.d * p.y + t.ty,
})

/** Target page mm per source page mm. */
export const transformScale = (t: Transform2D): number => Math.hypot(t.a, t.b)

/**
 * The saved sheet-to-sheet link between two pages of `documentId`, as a mm transform from `from`.
 * `documentId` may name each page's own document (a project tab's pages are their sheet files', as
 * the links name them).
 */
export function linkTransform(
  links: readonly SetSheetToSheetLink[],
  documentId: string | ((pageId: string) => string),
  fromPageId: string,
  toPageId: string,
): { transform: Transform2D; link: SetSheetToSheetLink } | null {
  const documentOf = typeof documentId === 'string' ? () => documentId : documentId
  for (const link of links) {
    const on = (place: SetSheetToSheetLink['pdf'], pageId: string) =>
      place.documentId === documentOf(pageId) && place.pageId === pageId
    if (on(link.pdf, fromPageId) && on(link.to, toPageId))
      return { transform: pointTransformToMm(link.transform), link }
    if (on(link.to, fromPageId) && on(link.pdf, toPageId)) {
      const back = invert(pointTransformToMm(link.transform))
      if (back) return { transform: back, link }
    }
  }
  return null
}

/** What the views' fits are read from: the project's level navigation (`readLevelNavigation`). */
export type CopyTakeoffNavigation = Pick<LevelNavigation, 'fits' | 'links' | 'list'>

/**
 * The alignment of a target page with the source page by the two views' fits to the project grid
 * (step 2 of the file comment): onto `toView` when given (the source's aligned view holding
 * `from.point` first, the smallest; then the page's others, the largest first), else the page's
 * view the point lands in (`pageGridTransform`). Null when the fits join no views of the two pages.
 */
export function viewAlignment(
  nav: Pick<LevelNavigation, 'fits' | 'links'>,
  from: { documentId: string; pageId: string; point: Point2 },
  to: { documentId: string; pageId: string },
  toView?: ViewRef & { key: string; sheet: string },
): CopyAlignment | null {
  let found:
    | (Pick<ViewTransform, 'residualMm' | 'quality' | 'source'> & {
        transform: Transform2D
      })
    | null = null
  let target: ViewFit | undefined
  let viewKey: string | undefined
  let sheet: string | undefined
  if (toView) {
    target = nav.fits.fit(toView.documentId, toView.viewId)
    for (const fit of sourceViewsAt(nav, from)) {
      const between = viewTransformBetween(nav.fits, nav.links, fit, toView)
      if (!between) continue
      found = { ...between, transform: fitToTransform2D(between.transform) }
      break
    }
    viewKey = toView.key
    sheet = toView.sheet
  } else {
    const byPage = pageGridTransform(nav, from, to)
    if (byPage) {
      found = byPage
      target = byPage.toView
      viewKey = `${byPage.toView.documentId}|${byPage.toView.viewId}`
      sheet = byPage.toView.sheetNumber ?? undefined
    }
  }
  if (!found) return null
  // The residual in real mm, as points of the target's paper (its fit's scale).
  const ratio = target?.scale ?? target?.expectedScale ?? null
  const residualPt =
    found.residualMm !== null && ratio ? (found.residualMm / ratio) * PT_PER_MM : undefined
  return {
    kind: found.source === 'link' ? 'link' : 'views',
    transform: found.transform,
    ...(residualPt !== undefined ? { residualPt } : {}),
    quality: found.quality,
    ...(viewKey ? { viewKey } : {}),
    ...(found.quality === 'poor'
      ? { note: poorFitNote(sheet ?? to.pageId, found.residualMm) }
      : {}),
  }
}

/**
 * The alignment of `toPageId` with `fromPageId` (see the file comment): a saved link, else the
 * views' fits (with `nav`), else the grid crossings' fit when it stands, else Paste aligned.
 */
export function alignPages(
  document: PdfDocument,
  fromPageId: string,
  toPageId: string,
  options: {
    links?: readonly SetSheetToSheetLink[]
    fromCrossings?: readonly SheetCrossing[] | null
    toCrossings?: readonly SheetCrossing[] | null
    /** A page's own document, as the links name it; absent: `document`'s. */
    documentOf?: (pageId: string) => string
    /** The project's level navigation (the views' fits); absent: no view fits are read. */
    nav?: Pick<LevelNavigation, 'fits' | 'links'> | null
    /** The copy's centre on the source page, page mm (which source view holds it). */
    atMm?: Point2
    /** The target view chosen (Level above, Level below, Levels…). */
    toView?: ViewRef & { key: string; sheet: string }
  } = {},
): CopyAlignment {
  const documentOf = options.documentOf ?? (() => document.documentId)
  const linked = linkTransform(options.links ?? [], documentOf, fromPageId, toPageId)
  if (linked)
    return {
      kind: 'link',
      transform: linked.transform,
      linkId: linked.link.id,
      ...(linked.link.residualPt !== undefined ? { residualPt: linked.link.residualPt } : {}),
    }
  if (options.nav && options.atMm) {
    const byViews = viewAlignment(
      options.nav,
      { documentId: documentOf(fromPageId), pageId: fromPageId, point: options.atMm },
      { documentId: documentOf(toPageId), pageId: toPageId },
      options.toView,
    )
    if (byViews) return byViews
  }
  let note: string | undefined
  if (options.fromCrossings?.length && options.toCrossings?.length) {
    const fit = fitSheetToSheet(options.fromCrossings, options.toCrossings)
    if (fit && fit.pairs.length >= COPY_TAKEOFF.minCrossings) {
      if (fit.residualPt <= COPY_TAKEOFF.maxResidualPt)
        return {
          kind: 'grids',
          transform: pointTransformToMm(fit.transform),
          residualPt: fit.residualPt,
          crossings: fit.pairs.length,
        }
      note = `The grids fit to ${fit.residualPt.toFixed(1)} pt only; the pages were aligned by their frame.`
    } else
      note = `${fit ? fit.pairs.length : 'No'} grid crossing${fit?.pairs.length === 1 ? ' is' : 's are'} named on both pages (${COPY_TAKEOFF.minCrossings} needed); the pages were aligned by their frame.`
  } else note = 'No grids were read on both pages; the pages were aligned by their frame.'
  const { transform, saved } = pasteAlignment(
    document,
    { documentId: document.documentId, pageId: fromPageId },
    toPageId,
  )
  if (saved) return { kind: 'page-alignment', transform: similarityTransform(transform) }
  const from = document.pages.find((page) => page.id === fromPageId)
  const to = document.pages.find((page) => page.id === toPageId)
  if (
    from &&
    to &&
    (Math.abs(from.widthMm - to.widthMm) > 0.01 || Math.abs(from.heightMm - to.heightMm) > 0.01)
  )
    note = `${note} The pages have another size; the markups keep their position from the lower-left corner.`
  return { kind: 'page', transform: similarityTransform(transform), note }
}

/**
 * The pages and views `request` copies to (`toPageIds` and `toViewKeys`): each target page once
 * (a view's page taken with the view), the views not in this PDF left out with the reason.
 */
function copyTargets(
  document: PdfDocument,
  request: CopyTakeoffRequest,
  nav: CopyTakeoffNavigation | null | undefined,
  documentOf: (pageId: string) => string,
): {
  pageIds: string[]
  views: Map<string, ViewRef & { key: string; sheet: string }>
  skipped: { label: string; reason: string }[]
} {
  const onPage = (pageId: string) =>
    pageId !== request.fromPageId && document.pages.some((page) => page.id === pageId)
  const pageIds = [...new Set(request.toPageIds)].filter(onPage)
  const views = new Map<string, ViewRef & { key: string; sheet: string }>()
  const skipped: { label: string; reason: string }[] = []
  for (const key of new Set(request.toViewKeys ?? [])) {
    if (!nav) {
      skipped.push({ label: key, reason: COPY_TAKEOFF_REFUSALS.noLevels })
      continue
    }
    const at = key.indexOf('|')
    const view = at > 0 ? nav.list.view(key.slice(0, at), key.slice(at + 1)) : undefined
    if (!view) {
      skipped.push({ label: key, reason: COPY_TAKEOFF_REFUSALS.unknownView(key) })
      continue
    }
    const sheet = view.sheetNumber ?? view.documentName
    if (!onPage(view.pageId) || documentOf(view.pageId) !== view.documentId) {
      if (view.pageId !== request.fromPageId)
        skipped.push({ label: sheet, reason: COPY_TAKEOFF_REFUSALS.viewNotHere(sheet) })
      continue
    }
    // One view per page: the first named.
    if (views.has(view.pageId)) continue
    views.set(view.pageId, { documentId: view.documentId, viewId: view.view.entryId, key, sheet })
    if (!pageIds.includes(view.pageId)) pageIds.push(view.pageId)
  }
  return { pageIds, views, skipped }
}

/**
 * Reads what the copy needs (`sheets`): the grid crossings and drawings of the source and each
 * target, each target's alignment and the X'd openings of every page within the copied takeoff's
 * extent. A refusal when nothing can be copied. `documentOf`: a page's own document, as the saved
 * links and the drawing index name it (a project tab's sheet file); absent: `document`'s. `nav`:
 * the project's level navigation, for the views' fits and the target views (`request.toViewKeys`);
 * absent: neither.
 */
export async function readCopyTakeoff(
  document: PdfDocument,
  request: CopyTakeoffRequest,
  sheets: CopyTakeoffSheets,
  links: readonly SetSheetToSheetLink[] = [],
  documentOf?: (pageId: string) => string,
  nav?: CopyTakeoffNavigation | null,
): Promise<CopyTakeoffRead | string> {
  if (!document.pages.some((page) => page.id === request.fromPageId))
    return COPY_TAKEOFF_REFUSALS.noSource
  const ownDocument = documentOf ?? (() => document.documentId)
  const { pageIds: toPageIds, views, skipped } = copyTargets(document, request, nav, ownDocument)
  if (!toPageIds.length) return skipped[0]?.reason ?? COPY_TAKEOFF_REFUSALS.noTargets
  const markups = copiedTakeoffMarkups(document, request)
  if (!markups.length)
    return request.ids || request.conditionIds
      ? COPY_TAKEOFF_REFUSALS.nothingChosen
      : COPY_TAKEOFF_REFUSALS.nothing
  const points = markups.flatMap(pointsOf)
  const extent = pointsBox(points, COPY_TAKEOFF.openingMarginMm)
  const tight = pointsBox(points)
  const atMm = { x: (tight.minX + tight.maxX) / 2, y: (tight.minY + tight.maxY) / 2 }
  // The source's crossings are read once, and only when a target is aligned by them.
  let fromCrossings: Promise<readonly SheetCrossing[] | null> | null = null
  const sourceCrossings = () => (fromCrossings ??= sheets.crossings(request.fromPageId))
  const sourceDrawing = await sheets.drawing(request.fromPageId)
  const openingsIn = (drawing: CopySheetDrawing | null, box: typeof extent) =>
    drawing?.linework ? readOpenings({ runs: drawing.runs, linework: drawing.linework, box }) : []
  const targets: CopyTakeoffTargetRead[] = []
  for (const pageId of toPageIds) {
    const toView = views.get(pageId)
    const common = {
      links,
      documentOf: ownDocument,
      ...(nav ? { nav, atMm } : {}),
      ...(toView ? { toView } : {}),
    }
    // A link or the views' fits first: the crossings are read only for pages without them.
    const placed = alignPages(document, request.fromPageId, pageId, common)
    const alignment =
      placed.kind === 'link' || placed.kind === 'views'
        ? placed
        : alignPages(document, request.fromPageId, pageId, {
            ...common,
            fromCrossings: await sourceCrossings(),
            toCrossings: await sheets.crossings(pageId),
          })
    const drawing = await sheets.drawing(pageId)
    const corners = [
      { x: extent.minX, y: extent.minY },
      { x: extent.maxX, y: extent.minY },
      { x: extent.maxX, y: extent.maxY },
      { x: extent.minX, y: extent.maxY },
    ].map((p) => apply(alignment.transform, p))
    targets.push({ pageId, alignment, drawing, openings: openingsIn(drawing, pointsBox(corners)) })
  }
  return {
    request: { ...request, toPageIds },
    markupIds: markups.map((markup) => markup.id),
    source: {
      pageId: request.fromPageId,
      drawing: sourceDrawing,
      openings: openingsIn(sourceDrawing, extent),
    },
    targets,
    ...(skipped.length ? { skipped } : {}),
  }
}

// ── The review ───────────────────────────────────────────────────────────────────────────────

/** Every saved point of a takeoff markup, page mm. */
function pointsOf(markup: PdfMarkup): Point2[] {
  const geometry = (markup as { geometry?: unknown }).geometry as
    | { points?: Point2[]; loops?: Point2[][] }
    | undefined
  return (geometry?.points ?? geometry?.loops?.flat() ?? []).map((p) => ({ x: p.x, y: p.y }))
}

/** The straight edges of a chain or loop markup (arcs are not judged). */
function edgesOf(markup: PdfMarkup): { a: Point2; b: Point2 }[] {
  const geometry = (markup as { geometry?: unknown }).geometry as
    | { points?: (Point2 & { bulge?: number })[]; loops?: (Point2 & { bulge?: number })[][] }
    | undefined
  const edges: { a: Point2; b: Point2 }[] = []
  const chain = (points: readonly (Point2 & { bulge?: number })[], closed: boolean) => {
    const n = points.length
    for (let i = 0; i < (closed ? n : n - 1); i++) {
      const a = points[i]
      if (a.bulge && Math.abs(a.bulge) > 1e-6) continue
      const b = points[(i + 1) % n]
      edges.push({ a: { x: a.x, y: a.y }, b: { x: b.x, y: b.y } })
    }
  }
  if (markup.kind === 'measure-polylength' && geometry?.points) chain(geometry.points, false)
  if ((markup.kind === 'measure-area' || markup.kind === 'measure-perimeter') && geometry?.loops)
    for (const loop of geometry.loops) chain(loop, true)
  return edges
}

/** The straight lines of a page (segments and joined dashed lines; no hatch, no curves) on a grid. */
export interface LineLookup {
  /** The share of `edge`'s samples within `toleranceMm` of a line running along it. */
  landed(edge: { a: Point2; b: Point2 }, toleranceMm: number): number
}

/** The line lookup of `linework` (see `LineLookup`). */
export function lineLookup(linework: PageLinework): LineLookup {
  const lines: number[] = []
  const c = linework.coords
  for (let i = 0; i < linework.segmentCount; i++) {
    const flags = linework.segmentFlags[i]
    if (flags & (LINEWORK_HATCH | LINEWORK_CURVE)) continue
    lines.push(c[4 * i], c[4 * i + 1], c[4 * i + 2], c[4 * i + 3])
  }
  for (let l = 0; l < linework.lineCount; l++) {
    if (linework.lineFlags[l] & LINEWORK_HATCH) continue
    const k = 4 * l
    lines.push(
      linework.lines[k],
      linework.lines[k + 1],
      linework.lines[k + 2],
      linework.lines[k + 3],
    )
  }
  const cell = 5
  const cells = new Map<string, number[]>()
  const key = (cx: number, cy: number) => `${cx}:${cy}`
  for (let s = 0; s < lines.length / 4; s++) {
    const [ax, ay, bx, by] = lines.slice(4 * s, 4 * s + 4)
    const length = Math.hypot(bx - ax, by - ay)
    if (length < 1e-6) continue
    const x0 = Math.floor(Math.min(ax, bx) / cell)
    const x1 = Math.floor(Math.max(ax, bx) / cell)
    const y0 = Math.floor(Math.min(ay, by) / cell)
    const y1 = Math.floor(Math.max(ay, by) / cell)
    // Long lines across many cells: only the cells their run passes near.
    for (let cx = x0; cx <= x1; cx++)
      for (let cy = y0; cy <= y1; cy++) {
        const mx = (cx + 0.5) * cell
        const my = (cy + 0.5) * cell
        const t = Math.max(
          0,
          Math.min(1, ((mx - ax) * (bx - ax) + (my - ay) * (by - ay)) / length ** 2),
        )
        if (Math.hypot(ax + t * (bx - ax) - mx, ay + t * (by - ay) - my) > cell) continue
        const list = cells.get(key(cx, cy))
        if (list) list.push(s)
        else cells.set(key(cx, cy), [s])
      }
  }
  const sinTolerance = Math.sin((COPY_TAKEOFF.angleToleranceDeg * Math.PI) / 180)
  return {
    landed(edge, toleranceMm) {
      const ex = edge.b.x - edge.a.x
      const ey = edge.b.y - edge.a.y
      const length = Math.hypot(ex, ey)
      if (length < 1e-9) return 1
      const n = Math.max(COPY_TAKEOFF.minSamples, Math.ceil(length / COPY_TAKEOFF.sampleStepMm))
      let hits = 0
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) / n
        const px = edge.a.x + t * ex
        const py = edge.a.y + t * ey
        const seen = new Set<number>()
        let hit = false
        for (
          let cx = Math.floor((px - toleranceMm) / cell);
          !hit && cx <= Math.floor((px + toleranceMm) / cell);
          cx++
        )
          for (
            let cy = Math.floor((py - toleranceMm) / cell);
            !hit && cy <= Math.floor((py + toleranceMm) / cell);
            cy++
          )
            for (const s of cells.get(key(cx, cy)) ?? []) {
              if (seen.has(s)) continue
              seen.add(s)
              const ax = lines[4 * s]
              const ay = lines[4 * s + 1]
              const lx = lines[4 * s + 2] - ax
              const ly = lines[4 * s + 3] - ay
              const ll = Math.hypot(lx, ly)
              if (Math.abs(lx * ey - ly * ex) / (ll * length) > sinTolerance) continue
              const u = ((px - ax) * lx + (py - ay) * ly) / (ll * ll)
              if (u < -toleranceMm / ll || u > 1 + toleranceMm / ll) continue
              const cu = Math.max(0, Math.min(1, u))
              if (Math.hypot(ax + cu * lx - px, ay + cu * ly - py) <= toleranceMm) {
                hit = true
                break
              }
            }
        if (hit) hits++
      }
      return hits / n
    },
  }
}

const centreOf = (points: readonly Point2[]): Point2 => {
  const box = pointsBox(points)
  return { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }
}

/** Whether two openings (in one page's mm) are the same one. */
function sameOpening(
  a: { centre: Point2; areaMm2: number; size: number },
  b: { centre: Point2; areaMm2: number; size: number },
): boolean {
  const reach = Math.max(
    COPY_TAKEOFF.openingCentreMinMm,
    COPY_TAKEOFF.openingCentreShare * Math.min(a.size, b.size),
  )
  if (Math.hypot(a.centre.x - b.centre.x, a.centre.y - b.centre.y) > reach) return false
  const ratio = a.areaMm2 / Math.max(b.areaMm2, 1e-9)
  return ratio <= COPY_TAKEOFF.openingAreaFactor && ratio >= 1 / COPY_TAKEOFF.openingAreaFactor
}

const describeOpening = (outline: readonly Point2[]) => {
  const box = pointsBox(outline)
  return {
    centre: centreOf(outline),
    size: Math.max(box.maxX - box.minX, box.maxY - box.minY),
  }
}

/**
 * The review of one target page (see the file comment): `sources` and `copies` pair up in order.
 */
export function reviewCopiedTakeoff(input: {
  pageId: string
  sourceLabel: string
  sources: readonly PdfMarkup[]
  copies: readonly PdfMarkup[]
  names: ReadonlyMap<string, string>
  alignment: CopyAlignment
  sourceDrawing: CopySheetDrawing | null
  targetDrawing: CopySheetDrawing | null
  sourceOpenings: readonly ReadOpening[]
  targetOpenings: readonly ReadOpening[]
}): CopyReviewItem[] {
  const items: CopyReviewItem[] = []
  const add = (item: Omit<CopyReviewItem, 'id' | 'pageId'>) =>
    items.push({ id: `copy:${input.pageId}:${items.length + 1}`, pageId: input.pageId, ...item })
  const residualMm = (input.alignment.residualPt ?? 0) / PT_PER_MM
  const scale = transformScale(input.alignment.transform)
  const nameOf = (markup: PdfMarkup) =>
    input.names.get((markup as TakeoffMarkup).typeId) ?? markup.subject
  // Edges: those that landed on the source's linework and do not land on the target's.
  const source = input.sourceDrawing?.linework ? lineLookup(input.sourceDrawing.linework) : null
  const target = input.targetDrawing?.linework ? lineLookup(input.targetDrawing.linework) : null
  if (source && target)
    input.copies.forEach((copy, i) => {
      const original = input.sources[i]
      const before = edgesOf(original)
      const after = edgesOf(copy)
      const off: Point2[][] = []
      before.forEach((edge, k) => {
        const moved = after[k]
        if (!moved) return
        if (Math.hypot(edge.b.x - edge.a.x, edge.b.y - edge.a.y) < COPY_TAKEOFF.minEdgeMm) return
        if (source.landed(edge, COPY_TAKEOFF.landToleranceMm) < COPY_TAKEOFF.landedShare) return
        const tolerance = COPY_TAKEOFF.landToleranceMm * Math.max(1, scale) + residualMm
        if (target.landed(moved, tolerance) >= COPY_TAKEOFF.landedShare) return
        off.push([moved.a, moved.b])
      })
      if (!off.length) return
      add({
        kind: 'edge-off-linework',
        markupIds: [copy.id],
        message: `${plural(off.length, 'edge')} of “${nameOf(copy)}” ${off.length === 1 ? 'does' : 'do'} not land on this sheet's linework (it did on ${input.sourceLabel}): a wall or edge may have moved.`,
        atMm: centreOf(off.flat()),
        pathsMm: off,
      })
    })
  // Openings on one sheet and not the other.
  const areas = input.copies
    .map((copy, i) => ({ copy, source: input.sources[i] }))
    .filter(({ copy }) => copy.kind === 'measure-area' || copy.kind === 'measure-perimeter')
  const loopsOf = (markup: PdfMarkup) =>
    ((markup as { geometry?: { loops?: Point2[][] } }).geometry?.loops ?? []).map((loop) =>
      loop.map((p) => ({ x: p.x, y: p.y })),
    )
  /** Copied areas whose filled part holds `p` (inside an odd number of loops), and those with a hole there. */
  const areasAt = (p: Point2) => {
    const filled: string[] = []
    const holed: string[] = []
    for (const { copy } of areas) {
      const loops = loopsOf(copy)
      const around = loops.filter((loop) => ringHolds(loop, p)).length
      if (around % 2 === 1) filled.push(copy.id)
      else if (around > 0) holed.push(copy.id)
    }
    return { filled, holed }
  }
  const mapped = input.sourceOpenings.map((opening) => {
    const outline = opening.outline.map((p) => apply(input.alignment.transform, p))
    return { outline, areaMm2: opening.areaMm2 * scale * scale, ...describeOpening(outline) }
  })
  const here = input.targetOpenings.map((opening) => ({
    outline: opening.outline,
    areaMm2: opening.areaMm2,
    ...describeOpening(opening.outline),
  }))
  for (const opening of here) {
    if (mapped.some((other) => sameOpening(opening, other))) continue
    const { filled } = areasAt(opening.centre)
    add({
      kind: 'new-opening',
      markupIds: filled,
      message: `An opening here is not on ${input.sourceLabel}${filled.length ? `: the copied ${filled.length === 1 ? 'Area has' : 'Areas have'} no hole here` : ''}.`,
      atMm: opening.centre,
      outlineMm: opening.outline,
    })
  }
  for (const opening of mapped) {
    if (here.some((other) => sameOpening(opening, other))) continue
    const { holed } = areasAt(opening.centre)
    add({
      kind: 'missing-opening',
      markupIds: holed,
      message: `${input.sourceLabel} has an opening here that this sheet does not${holed.length ? `: the copied ${holed.length === 1 ? 'Area keeps its' : 'Areas keep their'} hole` : ''}.`,
      atMm: opening.centre,
      outlineMm: opening.outline,
    })
  }
  return items
}

// ── The plan ─────────────────────────────────────────────────────────────────────────────────

const sameScale = (a: number, b: number) => Math.abs(a - b) <= b * COPY_TAKEOFF.scaleTolerance

/**
 * The copy of `read` (`readCopyTakeoff`) on `document` as it is now: one mutation for every target
 * (or null when everything is there already), what each page got and the review.
 */
export function planCopyTakeoff(
  document: PdfDocument,
  read: CopyTakeoffRead,
  options: MarkupCommandOptions = {},
): CopyTakeoffPlan | string {
  const sources = copiedTakeoffMarkups(document, read.request)
  if (!sources.length) return COPY_TAKEOFF_REFUSALS.nothing
  const labelOf = (pageId: string) =>
    document.pages.find((page) => page.id === pageId)?.label ?? pageId
  const sourceLabel = labelOf(read.request.fromPageId)
  const names = new Map(document.records.measurementTypes.map((type) => [type.id, type.name]))
  const tied = new Set(
    document.records.markupsList.customColumns
      .filter((column) => COPY_TAKEOFF_TIED_COLUMNS.includes(column.name))
      .map((column) => column.id),
  )
  const sourceScale = pageScaleOf(document, read.request.fromPageId)
  const pages: CopyTakeoffPageReport[] = []
  const review: CopyReviewItem[] = []
  const markupIds: string[] = []
  const steps: HistoryMutation<PdfDocument>[] = []
  for (const target of read.targets) {
    const existing = document.records.markups.filter(
      (markup) => markup.pageId === target.pageId && isTakeoffKind(markup.kind),
    )
    const copies =
      pastedMarkupsOnPage(
        document,
        { markups: sources },
        { pageId: target.pageId, transform: target.alignment.transform },
        options,
      ) ?? []
    const kept: { copy: PdfMarkup; source: PdfMarkup }[] = []
    copies.forEach((copy, i) => {
      if (isCopyAlreadyThere(copy, existing)) return
      if (copy.customValues && tied.size) {
        const values = Object.fromEntries(
          Object.entries(copy.customValues).filter(([id]) => !tied.has(id)),
        )
        if (Object.keys(values).length) copy.customValues = values
        else delete copy.customValues
      }
      kept.push({ copy, source: sources[i] })
    })
    const scale = transformScale(target.alignment.transform)
    const report: CopyTakeoffPageReport = {
      pageId: target.pageId,
      label: labelOf(target.pageId),
      alignment: target.alignment.kind,
      ...(target.alignment.residualPt !== undefined && {
        residualPt: Number(target.alignment.residualPt.toFixed(2)),
      }),
      ...(target.alignment.crossings !== undefined && { crossings: target.alignment.crossings }),
      ...(target.alignment.linkId && { linkId: target.alignment.linkId }),
      ...(target.alignment.quality !== undefined && { quality: target.alignment.quality }),
      ...(target.alignment.viewKey && { viewKey: target.alignment.viewKey }),
      scale: Number(transformScale(target.alignment.transform).toFixed(4)),
      ...(target.alignment.note && { note: target.alignment.note }),
      copied: kept.length,
      alreadyThere: copies.length - kept.length,
    }
    // The copy's scale on the target: the source's through the transform.
    if (sourceScale && scale > 0) {
      const ratio = sourceScale.ratio / scale
      const targetScale = pageScaleOf(document, target.pageId)
      const first = kept[0] ? pointsOf(kept[0].copy)[0] : null
      if (!targetScale && kept.length && first && !scaleAt(document, target.pageId, first)) {
        steps.push(
          setScaleMutation(
            { kind: 'page' },
            [target.pageId],
            sameScale(ratio, sourceScale.ratio)
              ? { ratio: sourceScale.ratio, source: sourceScale.source, format: sourceScale.format }
              : {
                  ratio,
                  source: { kind: 'preset', presetId: CUSTOM_SCALE_PRESET_ID },
                  format: sourceScale.format,
                },
            options,
          ),
        )
        report.calibrated = Number(ratio.toPrecision(6))
      } else if (targetScale && !sameScale(targetScale.ratio, ratio)) {
        review.push({
          id: `copy:${target.pageId}:scale`,
          kind: 'scale',
          pageId: target.pageId,
          markupIds: kept.map(({ copy }) => copy.id),
          message: `This page's scale (1:${Number(targetScale.ratio.toPrecision(4))}) is not the copy's (1:${Number(ratio.toPrecision(4))}): the copied quantities read at this page's scale.`,
          atMm: centreOf(kept.flatMap(({ copy }) => pointsOf(copy))),
        })
      }
    }
    pages.push(report)
    review.push(
      ...reviewCopiedTakeoff({
        pageId: target.pageId,
        sourceLabel,
        sources: kept.map((entry) => entry.source),
        copies: kept.map((entry) => entry.copy),
        names,
        alignment: target.alignment,
        sourceDrawing: read.source.drawing,
        targetDrawing: target.drawing,
        sourceOpenings: read.source.openings,
        targetOpenings: target.openings,
      }),
    )
    if (!kept.length) continue
    markupIds.push(...kept.map(({ copy }) => copy.id))
    const copied = kept.map(({ copy }) => copy)
    const originals = kept.map(({ source }) => source)
    steps.push(pasteMarkupsMutation(copied, { markups: originals }, options))
  }
  const conditionIds = [...new Set(sources.map((markup) => markup.typeId))]
  const skipped = read.skipped ?? []
  if (!markupIds.length) return { mutate: null, pages, review, markupIds, conditionIds, skipped }
  const mutate: HistoryMutation<PdfDocument> = (candidate, base) => {
    for (const step of steps) step(candidate, base)
  }
  return { mutate, pages, review, markupIds, conditionIds, skipped }
}

/** The message after a copy: "Copied 12 markups to 3 pages; 4 to review." */
export function copyTakeoffMessage(
  plan: Pick<CopyTakeoffPlan, 'pages' | 'review'> & Partial<Pick<CopyTakeoffPlan, 'skipped'>>,
): string {
  const copied = plan.pages.reduce((sum, page) => sum + page.copied, 0)
  const there = plan.pages.reduce((sum, page) => sum + page.alreadyThere, 0)
  const onPages = plan.pages.filter((page) => page.copied).length
  const parts = [
    copied
      ? `Copied ${plural(copied, 'markup')} to ${plural(onPages, 'page')}`
      : 'Nothing new to copy',
    there ? `${there} already there` : null,
    plan.review.length ? `${plural(plan.review.length, 'difference')} to review` : null,
  ]
  const framed = plan.pages.filter((page) => page.alignment === 'page').length
  if (framed) parts.push(`${plural(framed, 'page')} aligned by the frame (no shared grids)`)
  if (plan.skipped?.length) parts.push(`${plural(plan.skipped.length, 'view')} left out`)
  return `${parts.filter(Boolean).join('; ')}.`
}

// ── Review after a paste to levels (PL9) ─────────────────────────────────────────────────────

/** One target view of a paste to levels as the review reads it. */
export interface PastedTakeoffReviewTarget {
  pageId: string
  /** The target view's sheet. */
  sheet: string
  alignment: CopyAlignment
  /** The clipboard's takeoff markups and their pasted copies on the page, paired in order. */
  sources: PdfMarkup[]
  copies: PdfMarkup[]
}

/** What the review of a paste to levels reads (`pastedTakeoffReviewInput`). */
export interface PastedTakeoffReviewInput {
  /** The page copied from, when it is a page of the document pasted into (its drawing is read). */
  sourcePageId: string | null
  sourceLabel: string
  targets: PastedTakeoffReviewTarget[]
}

/**
 * The review input of a paste to levels, read after the paste from what the paste reports
 * (`PasteSpecialOutcome.views`, `PasteViewReport`s): per target view with something pasted, the
 * transform from the source view (`viewTransformBetween`, as the paste placed it) and the
 * clipboard's takeoff markups paired with their copies on the target page: by the ids the paste
 * reports (`pasted`, `PasteSpecialOutcome.pasted` of `../edit/commands`), else the markup of the
 * page that repeats the source moved by the transform (`copyAlreadyThere`). Null when there is
 * nothing to review (no takeoff, no target, no source view). Pure.
 */
export function pastedTakeoffReviewInput(
  document: PdfDocument,
  clipboard: PdfMarkupClipboard,
  reports: readonly PasteViewReport[],
  context: PasteViewsContext,
  pasted?: readonly {
    viewKey?: string
    pairs: readonly { sourceId: string; id: string }[]
  }[],
): PastedTakeoffReviewInput | null {
  const nav = context.nav
  if (!nav) return null
  const sources = clipboard.markups.filter((markup) => isTakeoffKind(markup.kind))
  if (!sources.length) return null
  const found = pasteSourceView(document, clipboard, context)
  if (!found.ok) return null
  const { source } = found
  const from = { documentId: source.view.documentId, viewId: source.view.view.entryId }
  const targets: PastedTakeoffReviewTarget[] = []
  for (const report of reports) {
    if (!report.pasted) continue
    const at = report.viewKey.indexOf('|')
    const to = { documentId: report.viewKey.slice(0, at), viewId: report.viewKey.slice(at + 1) }
    const between = viewTransformBetween(nav.fits, nav.links, from, to)
    if (!between) continue
    const transform = fitToTransform2D(between.transform)
    const onPage = document.records.markups.filter(
      (markup) => markup.pageId === report.pageId && isTakeoffKind(markup.kind),
    )
    const pairs: { source: PdfMarkup; copy: PdfMarkup }[] = []
    const byId = pasted
      ? new Map(
          (pasted.find((entry) => entry.viewKey === report.viewKey)?.pairs ?? []).map((pair) => [
            pair.sourceId,
            pair.id,
          ]),
        )
      : null
    for (const markup of sources) {
      const copy = byId
        ? onPage.find((each) => each.id === byId.get(markup.id))
        : copyAlreadyThere(
            transformedMarkup(markup, transform, document, { paperSize: 'kept' }),
            onPage,
          )
      if (copy) pairs.push({ source: markup, copy })
    }
    if (!pairs.length) continue
    const fit = nav.fits.fit(to.documentId, to.viewId)
    const ratio = fit?.scale ?? fit?.expectedScale ?? null
    targets.push({
      pageId: report.pageId,
      sheet: report.sheet,
      alignment: {
        kind: between.source === 'link' ? 'link' : 'views',
        transform,
        ...(between.residualMm !== null && ratio
          ? { residualPt: (between.residualMm / ratio) * PT_PER_MM }
          : {}),
        quality: between.quality,
        viewKey: report.viewKey,
      },
      sources: pairs.map((pair) => pair.source),
      copies: pairs.map((pair) => pair.copy),
    })
  }
  if (!targets.length) return null
  const sourcePageId = clipboard.basePoint.pageId
  const here =
    clipboard.documentId === document.documentId &&
    document.pages.some((page) => page.id === sourcePageId)
  return {
    sourcePageId: here ? sourcePageId : null,
    sourceLabel: source.view.sheetNumber ?? source.view.documentName,
    targets,
  }
}

/**
 * The review of a paste to levels (PL9): Copy takeoff's review (`reviewCopiedTakeoff`: edges off
 * the target's linework, openings that differ) over each target's pasted copies, reading the pages
 * through `sheets`. Openings are compared only when the source page's drawing can be read.
 */
export async function reviewPastedTakeoff(
  document: PdfDocument,
  input: PastedTakeoffReviewInput,
  sheets: CopyTakeoffSheets,
): Promise<{ items: CopyReviewItem[]; message: string }> {
  const names = new Map(document.records.measurementTypes.map((type) => [type.id, type.name]))
  const sourceDrawing = input.sourcePageId ? await sheets.drawing(input.sourcePageId) : null
  const extent = pointsBox(
    input.targets.flatMap((target) => target.sources).flatMap(pointsOf),
    COPY_TAKEOFF.openingMarginMm,
  )
  const openingsIn = (drawing: CopySheetDrawing | null, box: typeof extent) =>
    drawing?.linework ? readOpenings({ runs: drawing.runs, linework: drawing.linework, box }) : []
  const sourceOpenings = openingsIn(sourceDrawing, extent)
  const items: CopyReviewItem[] = []
  for (const target of input.targets) {
    const targetDrawing = await sheets.drawing(target.pageId)
    const corners = [
      { x: extent.minX, y: extent.minY },
      { x: extent.maxX, y: extent.minY },
      { x: extent.maxX, y: extent.maxY },
      { x: extent.minX, y: extent.maxY },
    ].map((p) => apply(target.alignment.transform, p))
    items.push(
      ...reviewCopiedTakeoff({
        pageId: target.pageId,
        sourceLabel: input.sourceLabel,
        sources: target.sources,
        copies: target.copies,
        names,
        alignment: target.alignment,
        sourceDrawing,
        targetDrawing,
        // Without the source's drawing every opening of the target would read as new.
        sourceOpenings: sourceDrawing ? sourceOpenings : [],
        targetOpenings: sourceDrawing ? openingsIn(targetDrawing, pointsBox(corners)) : [],
      }),
    )
  }
  const levels = input.targets.length
  return {
    items,
    message: items.length
      ? `${plural(items.length, 'difference')} to review on ${plural(levels, 'view')}.`
      : `Nothing differs on the ${plural(levels, 'view')} pasted on.`,
  }
}
