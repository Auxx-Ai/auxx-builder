/**
 * Paste Special of the PDF app (owner decisions Q3 to Q7): the rows of the paste menu with their
 * reasons, and where each row puts the clipboard's markups, as one placement per target page
 * (`PdfPastePlacement`). Pure: the command (`pasteMarkupsSpecial`, `../edit/commands`) runs every
 * placement in one undo step.
 *
 * - **Place at cursor**: the base point onto the cursor of the pointer's page (as ⌘/Ctrl V).
 * - **Paste in place**: the same position on the current page.
 * - **Aligned to current page**: Aligned to selected pages on the current page alone, one click.
 *   Place at cursor and Paste in place keep real size between two calibrated places of different
 *   scales, scaled about the base point; `keepPaperSize` (⌥) keeps paper size, and a copied text
 *   selection always pastes at paper size (`paperSized`).
 * - **Aligned to same pages**: each markup back on the page it was copied from, its position kept:
 *   in the same document by page id (only the markups no longer there: a cut or deleted markup),
 *   in another document by page label.
 * - **Aligned to selected pages**: a copy from one page onto every target page through the saved
 *   page alignment between the source and the target page (either direction), else the views' grid
 *   fit (in a project), else the lower-left corners together (`DEFAULT_PAGE_ALIGNMENT`, Q5). The
 *   source page is left out while its markups are still there (no stacked copy). No alignment is
 *   created.
 */
import { applyPoint, type Transform2D } from '../../editor/actions/transform'
import type { Point2 } from '../../geometry/vec2'
import { markupBounds } from '../markups/geometry/hits'
import { DEFAULT_PAGE_ALIGNMENT, invertSimilarity, similarityAffine } from '../compare/alignment'
import { pageScaleOf } from '../measure/regions'
import type { PdfDocument } from '../model/document'
import { isMeasurementKind } from '../model/measurement'
import {
  alignedByNote,
  gridPageTransform,
  type PdfPastePlanContext,
  realSizePlacement,
} from './paste-real-size'
import { findPageAlignment, type PdfSimilarityTransform } from '../model/page-alignment'
import {
  type PdfClipboardPage,
  type PdfMarkupClipboard,
  type PdfPastePlacement,
  pastePlacementOf,
} from './clipboard'
import {
  type PageGridTransform,
  PASTE_VIEWS_REASONS,
  type PasteViewReport,
  type PasteViewsContext,
  type PasteViewTargets,
  pasteSourceView,
  pasteToViewsPlan,
  pasteViewTargets,
  pasteViewsMessage,
  preselectedViews,
} from './paste-views'
import { disciplineLabel } from '../drawing-index/level-navigation'

export type PdfPasteSpecialId = 'cursor' | 'in-place' | 'current-page' | 'same-pages' | 'pages'

export const PDF_PASTE_SPECIAL_IDS: readonly PdfPasteSpecialId[] = [
  'cursor',
  'in-place',
  'current-page',
  'same-pages',
  'pages',
]

export const PDF_PASTE_SPECIAL_LABELS: Readonly<Record<PdfPasteSpecialId, string>> = {
  cursor: 'Place at cursor',
  'in-place': 'Paste in place',
  'current-page': 'Aligned to current page',
  'same-pages': 'Aligned to same pages',
  pages: 'Aligned to selected pages…',
}

/** The `pages` row on a project's sheets. */
export const PDF_PASTE_SHEETS_LABEL = 'Aligned to selected sheets…'

export const PASTE_SPECIAL_REASONS = Object.freeze({
  empty: 'The clipboard holds no markups.',
  image: 'The clipboard holds an image.',
  noLabels: 'No page of this document has the labels of the copied pages.',
  sourcePagesGone: 'The pages the markups were copied from are no longer in the document.',
  stillInPlace: 'The markups are still in place; paste in place on another page.',
  severalPages: 'Copy markups from one page to paste them on other pages.',
  noPages: 'Choose the pages to paste on.',
  onlySource: 'The markups are still on that page; paste in place on another page.',
  noCurrentPage: 'Open a page to paste on.',
  onCurrentPage: 'The markups are still on this page; open another page to paste on.',
})

/** One row of the paste menu: enabled, or disabled with its reason. */
export interface PdfPasteSpecialRow {
  id: PdfPasteSpecialId
  label: string
  enabled: boolean
  reason?: string
}

/**
 * A row choice with what it needs: the cursor's page and point, the current page, the targets.
 * `keepPaperSize` (⌥ while choosing, ⌥⌘/Ctrl V): Place at cursor and Paste in place keep the paper
 * size between pages of different scales, as before `PL-3`.
 */
export type PdfPasteSpecialChoice =
  | { mode: 'cursor'; pageId: string; point: { x: number; y: number }; keepPaperSize?: boolean }
  | { mode: 'in-place'; pageId: string; keepPaperSize?: boolean }
  | { mode: 'same-pages' }
  | { mode: 'pages'; pageIds: readonly string[] }
  /** Aligned to levels and disciplines: target views (`LevelView.key`s) by the grid. */
  | { mode: 'views'; viewKeys: readonly string[]; context: PasteViewsContext }

/** Other open documents (a saved alignment may be on the source document). */
export type PdfDocumentLookup = (documentId: string) => PdfDocument | null

/** A page left out of the paste, with the reason. */
export interface PdfPasteRefusal {
  pageId: string | null
  label: string
  reason: string
}

export interface PdfPastePlan {
  placements: PdfPastePlacement[]
  /** What the user is told beside the count ("2 pages have another size; …"). */
  notes: string[]
  refusals: PdfPasteRefusal[]
  /** The whole result note, where the choice words it itself (a paste to levels). */
  message?: string
  /** What each target view got (a paste to levels; `PL-4`'s Review reads it). */
  views?: PasteViewReport[]
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/** The source pages of the clipboard, in clipboard order of first use. */
function sourcePageIds(clipboard: Pick<PdfMarkupClipboard, 'markups' | 'guideLines'>): string[] {
  return [...new Set([...clipboard.markups, ...(clipboard.guideLines ?? [])].map((m) => m.pageId))]
}

const sameDocument = (document: PdfDocument, clipboard: PdfMarkupClipboard) =>
  clipboard.documentId === document.documentId

/** The ids of the clipboard's markups still in `document` (always none for another document). */
function stillThere(document: PdfDocument, clipboard: PdfMarkupClipboard): Set<string> {
  if (!sameDocument(document, clipboard)) return new Set()
  const present = new Set(
    [...document.records.markups, ...(document.records.guideLines ?? [])].map((item) => item.id),
  )
  return new Set(
    [...clipboard.markups, ...(clipboard.guideLines ?? [])]
      .filter((m) => present.has(m.id))
      .map((m) => m.id),
  )
}

/** The source page's description: from the clipboard, else from the same document. */
function sourcePage(
  document: PdfDocument,
  clipboard: PdfMarkupClipboard,
  pageId: string,
): PdfClipboardPage | null {
  const saved = clipboard.pages?.find((page) => page.id === pageId)
  if (saved) return saved
  if (!sameDocument(document, clipboard)) return null
  const page = document.pages.find((candidate) => candidate.id === pageId)
  return page
    ? { id: page.id, label: page.label, widthMm: page.widthMm, heightMm: page.heightMm }
    : null
}

/** The first page of `document` labelled `label` (exactly, else ignoring case). */
function pageByLabel(document: PdfDocument, label: string): string | null {
  const wanted = label.trim()
  const exact = document.pages.find((page) => page.label.trim() === wanted)
  if (exact) return exact.id
  const lower = wanted.toLowerCase()
  return document.pages.find((page) => page.label.trim().toLowerCase() === lower)?.id ?? null
}

/**
 * Aligned to same pages: the target page of each source page, or the reason it has none. Same
 * document: the page itself; another document: the page with its label.
 */
function samePageTargets(
  document: PdfDocument,
  clipboard: PdfMarkupClipboard,
): { source: string; target: string | null; label: string }[] {
  return sourcePageIds(clipboard).map((source) => {
    const page = sourcePage(document, clipboard, source)
    const label = page?.label ?? ''
    if (sameDocument(document, clipboard))
      return {
        source,
        target: document.pages.some((candidate) => candidate.id === source) ? source : null,
        label,
      }
    return { source, target: page ? pageByLabel(document, page.label) : null, label }
  })
}

/** Why Aligned to same pages cannot run, or null. */
function samePagesReason(document: PdfDocument, clipboard: PdfMarkupClipboard): string | null {
  if (
    stillThere(document, clipboard).size ===
    clipboard.markups.length + (clipboard.guideLines?.length ?? 0)
  )
    return PASTE_SPECIAL_REASONS.stillInPlace
  if (samePageTargets(document, clipboard).some((entry) => entry.target)) return null
  return sameDocument(document, clipboard)
    ? PASTE_SPECIAL_REASONS.sourcePagesGone
    : PASTE_SPECIAL_REASONS.noLabels
}

/** Why Aligned to current page cannot run, or null: as Aligned to selected pages on that page. */
function currentPageReason(
  document: PdfDocument,
  clipboard: PdfMarkupClipboard,
  currentPageId: string | undefined,
): string | null {
  if (!currentPageId) return PASTE_SPECIAL_REASONS.noCurrentPage
  const sources = sourcePageIds(clipboard)
  if (sources.length > 1) return PASTE_SPECIAL_REASONS.severalPages
  const onSource = currentPageId === sources[0] && sameDocument(document, clipboard)
  return onSource && stillThere(document, clipboard).size
    ? PASTE_SPECIAL_REASONS.onCurrentPage
    : null
}

/**
 * The paste menu's rows in order (Q4), Place at cursor first (the preselected row). `image`: the
 * newest copy is an image of the system clipboard, so the markup rows are disabled.
 */
export function pasteSpecialRows(
  document: PdfDocument | null,
  clipboard: PdfMarkupClipboard | null,
  /** `sheets`: on a project's sheets, the `pages` row is named for sheets. */
  options: { image?: boolean; currentPageId?: string; sheets?: boolean } = {},
): PdfPasteSpecialRow[] {
  const row = (id: PdfPasteSpecialId, reason: string | null): PdfPasteSpecialRow => ({
    id,
    label: id === 'pages' && options.sheets ? PDF_PASTE_SHEETS_LABEL : PDF_PASTE_SPECIAL_LABELS[id],
    enabled: reason === null,
    ...(reason ? { reason } : {}),
  })
  const blocked = options.image
    ? PASTE_SPECIAL_REASONS.image
    : !clipboard || !document
      ? PASTE_SPECIAL_REASONS.empty
      : null
  if (blocked || !clipboard || !document)
    return PDF_PASTE_SPECIAL_IDS.map((id) => row(id, blocked ?? PASTE_SPECIAL_REASONS.empty))
  return [
    row('cursor', null),
    row('in-place', null),
    row('current-page', currentPageReason(document, clipboard, options.currentPageId)),
    row('same-pages', samePagesReason(document, clipboard)),
    row('pages', sourcePageIds(clipboard).length > 1 ? PASTE_SPECIAL_REASONS.severalPages : null),
  ]
}

/** A similarity as the markup transform (`transformedMarkup`'s `Transform2D`). */
export function similarityTransform(transform: PdfSimilarityTransform): Transform2D {
  const [a, b, c, d, tx, ty] = similarityAffine(transform)
  return { a, b, c, d, tx, ty }
}

/**
 * The transform from the source page's mm to `targetPageId`'s (Q5): the alignment saved on the
 * target's document with the source as the older page, else the one saved with the target as the
 * older page (on the source's document, this one when it is the same), inverted, else the default
 * (lower-left corners together). `saved`: whether a saved alignment was used.
 */
export function pasteAlignment(
  document: PdfDocument,
  source: { documentId: string; pageId: string },
  targetPageId: string,
  documents: PdfDocumentLookup = () => null,
): { transform: PdfSimilarityTransform; saved: boolean } {
  const forward = findPageAlignment(document.records.pageAlignments, source, targetPageId)
  if (forward) return { transform: forward.transform, saved: true }
  const sourceDocument =
    source.documentId === document.documentId ? document : documents(source.documentId)
  const backward = sourceDocument
    ? findPageAlignment(
        sourceDocument.records.pageAlignments,
        { documentId: document.documentId, pageId: targetPageId },
        source.pageId,
      )
    : undefined
  if (backward) return { transform: invertSimilarity(backward.transform), saved: true }
  return { transform: DEFAULT_PAGE_ALIGNMENT, saved: false }
}

/** How a copy from one page lands on a target page (PL2's order). */
export type PasteLanding =
  | { by: 'saved' | 'corners'; transform: PdfSimilarityTransform }
  | { by: 'grid'; grid: PageGridTransform }

/**
 * How Aligned to selected pages places the copy from `sourcePageId` on `targetPageId` (PL2): a saved
 * page alignment first, then the views' grid fit, then the page corners. The paste's and the sheet
 * picker's notes' one rule.
 */
export function pasteLandingOn(
  document: PdfDocument,
  clipboard: PdfMarkupClipboard,
  sourcePageId: string,
  targetPageId: string,
  documents: PdfDocumentLookup = () => null,
  context: PdfPastePlanContext = {},
): PasteLanding {
  const { transform, saved } = pasteAlignment(
    document,
    { documentId: clipboard.documentId, pageId: sourcePageId },
    targetPageId,
    documents,
  )
  if (saved) return { by: 'saved', transform }
  const grid = gridPageTransform(document, clipboard, sourcePageId, targetPageId, context)
  return grid ? { by: 'grid', grid } : { by: 'corners', transform }
}

/**
 * Where the copied markups land on `targetPageId` (the sheet picker's preview, SPK3): each one's
 * bounding box as four corners in the target's page mm, through the placement the paste uses.
 */
export function pasteGhostsOn(
  document: PdfDocument,
  clipboard: PdfMarkupClipboard,
  targetPageId: string,
  documents: PdfDocumentLookup = () => null,
  context: PdfPastePlanContext = {},
): Point2[][] {
  const [sourceId] = sourcePageIds(clipboard)
  const landing = pasteLandingOn(document, clipboard, sourceId, targetPageId, documents, context)
  const transform =
    landing.by === 'grid' ? landing.grid.transform : similarityTransform(landing.transform)
  return clipboard.markups.flatMap((markup) => {
    const { minX, minY, maxX, maxY } = markupBounds(markup)
    // A markup that draws nothing has no box.
    if (!Number.isFinite(minX + minY + maxX + maxY)) return []
    return [
      [
        { x: minX, y: minY },
        { x: maxX, y: minY },
        { x: maxX, y: maxY },
        { x: minX, y: maxY },
      ].map((corner) => applyPoint(transform, corner)),
    ]
  })
}

/** What the sheet picker asks of each row of Aligned to selected sheets (SPK9). */
export interface PasteLandingReader {
  /** The source page, while the copied markups are still on it: the plan leaves it out. */
  holdsCopy(pageId: string): boolean
  /** The plan passes over a page that is not in `document` (outside a sheets tab's filter). */
  inDocument(pageId: string): boolean
  /** `pasteLandingOn`'s answer for the page, read once per page and only when asked. */
  landingOf(pageId: string): PasteLanding['by']
}

/** The reader of one opening: the copy's source page is read once, each target at most once. */
export function pasteLandingReader(
  document: PdfDocument,
  clipboard: PdfMarkupClipboard,
  documents: PdfDocumentLookup = () => null,
  context: PdfPastePlanContext = {},
): PasteLandingReader {
  const [sourceId] = sourcePageIds(clipboard)
  const occupied = stillThere(document, clipboard).size > 0
  const pages = new Set(document.pages.map((page) => page.id))
  const known = new Map<string, PasteLanding['by']>()
  return {
    holdsCopy: (pageId) => occupied && pageId === sourceId,
    inDocument: (pageId) => pages.has(pageId),
    landingOf(pageId) {
      let by = known.get(pageId)
      if (!by) {
        by = pasteLandingOn(document, clipboard, sourceId, pageId, documents, context).by
        known.set(pageId, by)
      }
      return by
    },
  }
}

const sameSize = (a: PdfClipboardPage, b: { widthMm: number; heightMm: number }) =>
  Math.abs(a.widthMm - b.widthMm) < 0.01 && Math.abs(a.heightMm - b.heightMm) < 0.01

/** The note on pages of another size pasted with the default alignment (Q5). */
export const otherSizeNote = (count: number): string =>
  `${plural(count, 'page has', 'pages have')} another size; the markups keep their position from the lower-left corner.`

/** The note on measurements pasted onto pages of another scale. */
export const otherScaleNote = (count: number): string =>
  `${plural(count, 'measurement now reads', 'measurements now read')} at the target page's scale.`

/** The note on markups Aligned to same pages left out because they are still there. */
export const stillThereNote = (count: number): string =>
  `${plural(count, 'markup is', 'markups are')} still in place and ${count === 1 ? 'was' : 'were'} left out.`

/** The note on the source page left out of Aligned to selected pages. */
export const SOURCE_PAGE_NOTE = 'The page the markups were copied from was left out.'

/** The result note: "Pasted on 12 pages." and the notes. */
export function pasteSpecialMessage(pageCount: number, notes: readonly string[]): string {
  return [`Pasted on ${plural(pageCount, 'page', 'pages')}.`, ...notes].join(' ')
}

/**
 * Where the choice puts the clipboard's markups: one placement per target page, the notes and the
 * pages left out; an error when nothing can be pasted.
 */
export function pasteSpecialPlan(
  document: PdfDocument,
  clipboard: PdfMarkupClipboard,
  choice: PdfPasteSpecialChoice,
  documents: PdfDocumentLookup = () => null,
  /** The grid and the pages' real documents; absent: page corners only, as before. */
  context: PdfPastePlanContext = {},
): { ok: true; plan: PdfPastePlan } | { ok: false; error: string } {
  if (choice.mode === 'views') return pasteViewsSpecialPlan(document, clipboard, choice)
  if (choice.mode === 'cursor' || choice.mode === 'in-place') {
    // Real size between two calibrated places of different scales (PL4); ⌥ keeps paper size, as
    // does a copy of the PDF's text, which has no real size.
    const real =
      choice.keepPaperSize || clipboard.paperSized
        ? null
        : realSizePlacement(
            document,
            clipboard,
            {
              pageId: choice.pageId,
              point: choice.mode === 'cursor' ? choice.point : clipboard.basePoint.point,
            },
            documents,
          )
    return {
      ok: true,
      plan: real
        ? {
            // Too large for the sheet at real size: its paper size, with the note saying why.
            placements: [real.placement ?? pastePlacementOf(clipboard, choice)],
            notes: [real.note],
            refusals: [],
          }
        : { placements: [pastePlacementOf(clipboard, choice)], notes: [], refusals: [] },
    }
  }
  if (choice.mode === 'same-pages') {
    const reason = samePagesReason(document, clipboard)
    if (reason) return { ok: false, error: reason }
    const there = stillThere(document, clipboard)
    const gone = [...clipboard.markups, ...(clipboard.guideLines ?? [])]
      .filter((markup) => !there.has(markup.id))
      .map((m) => m.id)
    const placements: PdfPastePlacement[] = []
    const refusals: PdfPasteRefusal[] = []
    for (const entry of samePageTargets(document, clipboard)) {
      if (!entry.target) {
        refusals.push({
          pageId: null,
          label: entry.label,
          reason: sameDocument(document, clipboard)
            ? 'The page is not in the document.'
            : `No page is labeled "${entry.label}".`,
        })
        continue
      }
      const placement: PdfPastePlacement = {
        pageId: entry.target,
        transform: similarityTransform(DEFAULT_PAGE_ALIGNMENT),
        sourcePageIds: [entry.source],
        ...(there.size ? { markupIds: gone } : {}),
      }
      if (
        [...clipboard.markups, ...(clipboard.guideLines ?? [])].some(
          (m) => m.pageId === entry.source && gone.includes(m.id),
        )
      )
        placements.push(placement)
    }
    if (!placements.length) return { ok: false, error: PASTE_SPECIAL_REASONS.stillInPlace }
    return {
      ok: true,
      plan: { placements, notes: there.size ? [stillThereNote(there.size)] : [], refusals },
    }
  }
  // Aligned to selected pages (Q5, Q6).
  const sources = sourcePageIds(clipboard)
  if (sources.length > 1) return { ok: false, error: PASTE_SPECIAL_REASONS.severalPages }
  if (!choice.pageIds.length) return { ok: false, error: PASTE_SPECIAL_REASONS.noPages }
  const [sourceId] = sources
  const page = sourcePage(document, clipboard, sourceId)
  const sourceDocument = sameDocument(document, clipboard)
    ? document
    : documents(clipboard.documentId)
  const sourceScale = sourceDocument ? pageScaleOf(sourceDocument, sourceId)?.ratio : undefined
  const measurements = clipboard.markups.filter((markup) => isMeasurementKind(markup.kind)).length
  const occupied = stillThere(document, clipboard).size > 0
  const placements: PdfPastePlacement[] = []
  const notes: string[] = []
  let otherSize = 0
  let otherScale = 0
  let sourceLeftOut = false
  const alignedBy = { saved: 0, grid: 0, corners: 0 }
  for (const pageId of choice.pageIds) {
    const target = document.pages.find((candidate) => candidate.id === pageId)
    if (!target) continue
    if (pageId === sourceId && sameDocument(document, clipboard) && occupied) {
      sourceLeftOut = true
      continue
    }
    const landing = pasteLandingOn(document, clipboard, sourceId, pageId, documents, context)
    if (landing.by === 'grid') {
      // Real size and place kept through the grid; annotations keep their paper size (PL3).
      alignedBy.grid++
      placements.push({ pageId, transform: landing.grid.transform, paperSize: 'kept' })
      continue
    }
    alignedBy[landing.by]++
    if (landing.by === 'corners' && page && !sameSize(page, target)) otherSize++
    if (measurements && sourceDocument) {
      const scale = pageScaleOf(document, pageId)?.ratio
      if (scale !== sourceScale) otherScale += measurements
    }
    placements.push({ pageId, transform: similarityTransform(landing.transform) })
  }
  if (!placements.length)
    return {
      ok: false,
      error: sourceLeftOut ? PASTE_SPECIAL_REASONS.onlySource : PASTE_SPECIAL_REASONS.noPages,
    }
  if (sourceLeftOut) notes.push(SOURCE_PAGE_NOTE)
  const byGrid = alignedByNote(alignedBy)
  if (byGrid) notes.push(byGrid)
  if (otherSize) notes.push(otherSizeNote(otherSize))
  if (otherScale) notes.push(otherScaleNote(otherScale))
  return { ok: true, plan: { placements, notes, refusals: [] } }
}

// ── Aligned to levels and disciplines ──────────

export type PdfPasteViewRowId = 'level-above' | 'level-below' | 'levels' | 'discipline'

/**
 * The level rows: `levels` and `discipline` in the menu's own group under the page rows (PL1),
 * Level above and below in the sub-list of `levels`.
 */
export const PDF_PASTE_VIEW_IDS: readonly PdfPasteViewRowId[] = [
  'level-above',
  'level-below',
  'levels',
  'discipline',
]

export const PDF_PASTE_VIEW_LABELS: Readonly<Record<PdfPasteViewRowId, string>> = {
  'level-above': 'Level above',
  'level-below': 'Level below',
  levels: 'Aligned to selected levels…',
  discipline: 'Aligned to discipline…',
}

/**
 * The sub-list of Aligned to selected levels… after Level above and below (PL1); `pick` opens the
 * Level picker.
 */
export type PdfPasteLevelsChoice = 'above' | 'below' | 'all' | 'pick'

export const PDF_PASTE_LEVELS_CHOICES: readonly { id: PdfPasteLevelsChoice; label: string }[] = [
  { id: 'above', label: 'All levels above' },
  { id: 'below', label: 'All levels below' },
  { id: 'all', label: 'All levels' },
  { id: 'pick', label: 'Levels…' },
]

export const PASTE_LEVELS_REASONS = Object.freeze({
  noLevels: (discipline: string) => `No other level has a ${discipline.toLowerCase()} view.`,
  noLevelsAbove: 'No level above has a view to paste on.',
  noLevelsBelow: 'No level below has a view to paste on.',
  noOtherLevel: 'No other level has a view to paste on.',
})

/** A level row: enabled, or disabled with its reason; `detail` names its target. */
export interface PdfPasteViewRow {
  id: PdfPasteViewRowId
  label: string
  enabled: boolean
  reason?: string
  detail?: string
}

/**
 * The level and discipline rows of the paste menu (PL1) with the targets their sub-lists are made
 * of (`pasteViewTargets`; null while the rows are off). `context.nav` null: outside a project.
 */
export function pasteViewRows(
  document: PdfDocument | null,
  clipboard: PdfMarkupClipboard | null,
  context: PasteViewsContext,
  options: { image?: boolean } = {},
): { rows: PdfPasteViewRow[]; targets: PasteViewTargets | null } {
  const off = (reason: string) => ({
    rows: PDF_PASTE_VIEW_IDS.map((id) => ({
      id,
      label: PDF_PASTE_VIEW_LABELS[id],
      enabled: false,
      reason,
    })),
    targets: null,
  })
  if (options.image) return off(PASTE_SPECIAL_REASONS.image)
  if (!document || !clipboard) return off(PASTE_SPECIAL_REASONS.empty)
  const found = pasteSourceView(document, clipboard, context)
  if (!found.ok) return off(found.reason)
  if (!context.nav) return off(PASTE_VIEWS_REASONS.noProject)
  const targets = pasteViewTargets(context.nav, found.source)
  const { source } = found
  const discipline = disciplineLabel(source.view.discipline)
  const row = (id: PdfPasteViewRowId, reason: string | null, detail?: string): PdfPasteViewRow => ({
    id,
    label: PDF_PASTE_VIEW_LABELS[id],
    enabled: reason === null,
    ...(reason ? { reason } : {}),
    ...(detail && reason === null ? { detail } : {}),
  })
  const named = (level: PasteViewTargets['above']) =>
    level?.views[0] ? `${level.level.name} · ${level.views[0].label}` : undefined
  const anyLevel = targets.levels.some((level) => level.views.length)
  return {
    rows: [
      row(
        'level-above',
        targets.above ? null : PASTE_VIEWS_REASONS.noLevelAbove(source.level.name, discipline),
        named(targets.above),
      ),
      row(
        'level-below',
        targets.below ? null : PASTE_VIEWS_REASONS.noLevelBelow(source.level.name, discipline),
        named(targets.below),
      ),
      row('levels', anyLevel ? null : PASTE_LEVELS_REASONS.noLevels(discipline)),
      row(
        'discipline',
        targets.disciplines.length ? null : PASTE_VIEWS_REASONS.noDiscipline(source.level.name),
      ),
    ],
    targets,
  }
}

/**
 * The target views of a level row's choice: Level above / below their level's preselected view
 * (or the views picked in its sub-list), Selected levels' All levels above / below / all the
 * preselected view of each such level, Discipline… the picked view; `pick` for Levels… (the
 * picker dialog chooses). Level above or below chosen in Selected levels comes as that row's id.
 */
export function pasteViewKeysOf(
  targets: PasteViewTargets,
  rowId: PdfPasteViewRowId,
  ids?: readonly string[],
): string[] | 'pick' {
  if (rowId === 'levels') {
    const which = (ids?.[0] ?? 'pick') as PdfPasteLevelsChoice | PdfPasteViewRowId
    if (which === 'level-above' || which === 'level-below') return pasteViewKeysOf(targets, which)
    if (which === 'pick') return 'pick'
    return preselectedViews(targets, which as Exclude<PdfPasteLevelsChoice, 'pick'>)
  }
  if (ids?.length) return [...ids]
  const level =
    rowId === 'level-above' ? targets.above : rowId === 'level-below' ? targets.below : null
  if (level?.preselected) return [level.preselected]
  if (rowId === 'discipline' && targets.disciplines[0]) return [targets.disciplines[0].preselected]
  return []
}

/** A paste to levels: the placements of `pasteToViewsPlan`, worded by `pasteViewsMessage`. */
function pasteViewsSpecialPlan(
  document: PdfDocument,
  clipboard: PdfMarkupClipboard,
  choice: Extract<PdfPasteSpecialChoice, { mode: 'views' }>,
): { ok: true; plan: PdfPastePlan } | { ok: false; error: string } {
  const found = pasteSourceView(document, clipboard, choice.context)
  if (!found.ok) return { ok: false, error: found.reason }
  const planned = pasteToViewsPlan(
    document,
    clipboard,
    found.source,
    choice.viewKeys,
    choice.context,
  )
  if (!planned.ok) return planned
  const { placements, notes, targets } = planned.plan
  // The views left out are in the message (their reasons name the sheet), not in `refusals`.
  return {
    ok: true,
    plan: {
      placements,
      notes,
      refusals: [],
      message: pasteViewsMessage(planned.plan),
      views: targets,
    },
  }
}
