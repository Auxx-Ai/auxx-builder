/**
 * Overlay Pages without React (brief P5-j): the rows the dialog opens on, each row's default color
 * and alignment to the first, the names of the sources and of the new document, the writer's input,
 * and the markups brought along.
 *
 * The first row is the base: the new page is its page, and every other row is aligned onto it
 * through the alignment remembered on the first row's document (`alignmentFor`, the first row the
 * newer side), else the two pages' grid fit (`pageFitBetween` through `OverlayRequest.fitOf`), else
 * the default (lower-left corners together, no scale). Points picked by hand still override the
 * fit.
 */
import { PDF_COMPARE } from '../../config/pdf-compare-policy'
import type { Transform2D } from '../../editor/actions/transform'
import type { HistoryMutation } from '../../shell/history/document-history'
import { STANDARD_COLORS } from '../../ui/color-popover/default-grid'
import { markupClipboard, pasteMarkupsMutation } from '../clipboard/clipboard'
import { addLayerMutation } from '../commands/layers'
import { copiedMarkup, type MarkupCommandOptions, transformedMarkup } from '../commands/markups'
import {
  alignmentFor,
  DEFAULT_PAGE_ALIGNMENT,
  displayedCornersAlignment,
  type PageAlignmentUse,
  similarityAffine,
} from '../compare/alignment'
import { defaultAlignPagesRequest } from '../compare/align-pages-model'
import type { PdfDocument, PdfPage } from '../model/document'
import { DEFAULT_MARKUP_STATUS_ID, type PdfMarkup } from '../model/markup'
import type { PdfAlignedPageRef, PdfSimilarityTransform } from '../model/page-alignment'
import type { PageFit, PageFitLookup } from './live-overlay'
import { OVERLAY_REFUSALS, type OverlayAffine, type OverlayWriterInput } from './writer'

/** One input of the dialog: a page of an open PDF and its color. */
export interface OverlayRow {
  page: PdfAlignedPageRef
  /** `#rrggbb`. */
  color: string
}

/** What Create makes: the rows in order (the first the base) and whether markups come along. */
export interface OverlayRequest {
  rows: OverlayRow[]
  bringMarkups: boolean
  /** The pages' grid fit where no alignment is remembered (LG9); absent: none. */
  fitOf?: PageFitLookup
}

/** Inputs Overlay Pages takes at most (colors stay distinguishable, the file stays small). */
export const OVERLAY_MAX_ROWS = 8

const EXTRA_COLORS = ['Orange', 'Magenta', 'Cyan', 'Yellow'].map(
  (name) => STANDARD_COLORS.find((color) => color.name === name)?.color ?? '#808080',
)

/** The color of row `index`: red, green, blue, then the markup palette (L8). */
export function overlayDefaultColor(index: number): string {
  const colors = [...PDF_COMPARE.overlayColors, ...EXTRA_COLORS]
  return colors[index % colors.length]
}

const documentOf = (documents: readonly PdfDocument[], id: string) =>
  documents.find((document) => document.documentId === id)

/** The page `ref` names, with its document. */
export function overlayPageOf(
  documents: readonly PdfDocument[],
  ref: PdfAlignedPageRef,
): { document: PdfDocument; page: PdfPage } | null {
  const document = documentOf(documents, ref.documentId)
  const page = document?.pages.find((item) => item.id === ref.pageId)
  return document && page ? { document, page } : null
}

/**
 * The rows the dialog opens on: the active page first (the newer side), then its likely older
 * page as Align pages finds it (the same label in another open PDF, …); null without a page.
 */
export function defaultOverlayRows(
  documents: readonly PdfDocument[],
  activeId: string,
  pageId: string | null,
): OverlayRow[] | null {
  const pair = defaultAlignPagesRequest(documents, activeId, pageId)
  if (!pair) return null
  const rows = [pair.newer]
  if (pair.older.documentId !== pair.newer.documentId || pair.older.pageId !== pair.newer.pageId)
    rows.push(pair.older)
  return rows.map((page, index) => ({ page, color: overlayDefaultColor(index) }))
}

/** A next row for Add page: the first open page not in the rows yet (else the first page). */
export function nextOverlayRow(documents: readonly PdfDocument[], rows: readonly OverlayRow[]) {
  const taken = new Set(rows.map((row) => `${row.page.documentId}|${row.page.pageId}`))
  const pages = documents.flatMap((document) =>
    document.pages.map((page) => ({ documentId: document.documentId, pageId: page.id })),
  )
  const page = pages.find((ref) => !taken.has(`${ref.documentId}|${ref.pageId}`)) ?? pages[0]
  return page ? { page, color: overlayDefaultColor(rows.length) } : null
}

/**
 * Each row's source name, used for its PDF layer, its markup layer and the document's name: the
 * page label, or the document's name for a one-page PDF; where two rows would read alike, the label
 * with the document's name, then a number.
 */
export function overlaySourceNames(
  documents: readonly PdfDocument[],
  refs: readonly PdfAlignedPageRef[],
): string[] {
  const pages = refs.map((ref) => overlayPageOf(documents, ref))
  const short = pages.map((found) =>
    !found
      ? 'Missing page'
      : found.document.pages.length === 1
        ? found.document.name
        : found.page.label,
  )
  const count = (names: readonly string[], name: string) =>
    names.filter((other) => other.toLowerCase() === name.toLowerCase()).length
  const long = short.map((name, i) => {
    const found = pages[i]
    if (count(short, name) < 2 || !found || found.document.pages.length === 1) return name
    return `${found.page.label} (${found.document.name})`
  })
  return long.map((name, i) => {
    if (count(long, name) < 2) return name
    const n = long.slice(0, i + 1).filter((other) => other.toLowerCase() === name.toLowerCase())
    return n.length === 1 ? name : `${name} ${n.length}`
  })
}

/** "Overlay of A-201 and A-201 rev 3", "Overlay of A-201, A-202 and 2 more". */
export function overlayTitle(names: readonly string[]): string {
  if (names.length <= 2) return `Overlay of ${names.join(' and ')}`
  return `Overlay of ${names[0]}, ${names[1]} and ${names.length - 2} more`
}

/**
 * Row `index`'s alignment onto the first row (the first: the identity): the remembered one, else
 * the grid fit of `fitOf` (`fit`), else the pages as displayed with their lower-left corners
 * together (`displayedCornersAlignment`).
 */
export function overlayRowAlignment(
  documents: readonly PdfDocument[],
  rows: readonly OverlayRow[],
  index: number,
  fitOf?: PageFitLookup,
): PageAlignmentUse & { fit?: PageFit } {
  const first = rows[0]
  const base = first && documentOf(documents, first.page.documentId)
  if (index === 0 || !base) return { transform: DEFAULT_PAGE_ALIGNMENT, alignment: null }
  const remembered = alignmentFor(base, rows[index].page, first.page.pageId)
  if (remembered.alignment) return remembered
  const fit = fitOf?.(rows[index].page, first.page)
  if (fit) return { transform: fit.transform, alignment: null, fit }
  const row = overlayPageOf(documents, rows[index].page)
  const shown = overlayPageOf(documents, first.page)
  return row && shown
    ? { transform: displayedCornersAlignment(row.page, shown.page), alignment: null }
    : remembered
}

/** Why the rows cannot be overlaid, or null. */
export function overlayRowsError(
  documents: readonly PdfDocument[],
  rows: readonly OverlayRow[],
): string | null {
  if (rows.length < 2) return OVERLAY_REFUSALS.tooFew
  if (rows.length > OVERLAY_MAX_ROWS) return `Overlay at most ${OVERLAY_MAX_ROWS} pages.`
  const seen = new Set<string>()
  for (const row of rows) {
    if (!overlayPageOf(documents, row.page)) return 'A picked page is no longer open.'
    const key = `${row.page.documentId}|${row.page.pageId}`
    if (seen.has(key)) return 'A page is picked twice. Pick each page once.'
    seen.add(key)
  }
  return null
}

/**
 * The writer's input: each document's file once (`bytesOf`), the rows as layers named after their
 * sources with their alignment, and the new page turned as the first row's page.
 */
export function overlayWriterInput(
  documents: readonly PdfDocument[],
  rows: readonly OverlayRow[],
  bytesOf: (documentId: string) => Uint8Array,
  fitOf?: PageFitLookup,
): OverlayWriterInput {
  const names = overlaySourceNames(
    documents,
    rows.map((row) => row.page),
  )
  const files: Uint8Array[] = []
  const fileIndex = new Map<string, number>()
  const layers = rows.map((row, index) => {
    const found = overlayPageOf(documents, row.page)
    if (!found) throw new Error('A picked page is no longer open.')
    let file = fileIndex.get(row.page.documentId)
    if (file === undefined) {
      file = files.push(bytesOf(row.page.documentId)) - 1
      fileIndex.set(row.page.documentId, file)
    }
    const { transform } = overlayRowAlignment(documents, rows, index, fitOf)
    return {
      file,
      pageIndex: found.page.sourceIndex,
      name: names[index],
      color: row.color,
      transform: similarityAffine(transform) as OverlayAffine,
    }
  })
  const first = overlayPageOf(documents, rows[0].page)!
  return {
    files,
    layers,
    title: overlayTitle(names),
    ...(first.page.rotation ? { rotation: first.page.rotation } : {}),
  }
}

/** A similarity transform as the markup commands' `Transform2D`. */
export function similarityTransform2D(transform: PdfSimilarityTransform): Transform2D {
  const [a, b, c, d, tx, ty] = similarityAffine(transform)
  return { a, b, c, d, tx, ty }
}

/**
 * The markups of one input page brought along: every markup on it but its links (a link's action
 * points into its own document and means nothing on the overlay). Compare clouds come along as
 * ordinary markups (`copiedMarkup` drops their `compare` tag).
 */
export const overlayMarkupsOf = (document: PdfDocument, pageId: string): PdfMarkup[] =>
  document.records.markups.filter((markup) => markup.pageId === pageId && markup.kind !== 'link')

/** One input's markups to bring: the source and its alignment onto the overlay page. */
export interface OverlayMarkupSource {
  document: PdfDocument
  pageId: string
  /** The markup layer's name (the source name). */
  name: string
  transform: PdfSimilarityTransform
}

/**
 * Brings the inputs' markups onto `pageId` of the overlay document in one step: per input with
 * markups a new markup layer named after it, the markups copied onto it (new ids and times,
 * unlocked, their groups and measurement types along, a status the overlay lacks reset to None)
 * and moved by the input's alignment.
 */
export function overlayMarkupsMutation(
  sources: readonly OverlayMarkupSource[],
  pageId: string,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    for (const source of sources) {
      const markups = overlayMarkupsOf(source.document, source.pageId)
      const clipboard = markupClipboard(source.document, markups)
      if (!clipboard) continue
      let layerId = ''
      addLayerMutation(source.name, { ...options, onAdded: (id) => (layerId = id) })(
        candidate,
        base,
      )
      const move = similarityTransform2D(source.transform)
      const statuses = new Set(candidate.markupStatuses.map((status) => status.id))
      const copies = markups.map((markup) => {
        const copy = transformedMarkup(copiedMarkup(markup, { ...options, pageId }), move)
        copy.layerId = layerId
        if (!statuses.has(copy.statusId)) copy.statusId = DEFAULT_MARKUP_STATUS_ID
        return copy
      })
      pasteMarkupsMutation(copies, clipboard, options)(candidate, base)
    }
  }
}
