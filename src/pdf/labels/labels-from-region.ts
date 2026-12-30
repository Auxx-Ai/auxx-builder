/**
 * Page labels from a region: the label each page reads from a rectangle drawn once, previewed as
 * rows the dialog checks and applies as one undo step (`setPageLabelsMutation`). Pure: the text
 * comes from the `pdf.text-scan` job.
 *
 * The region is in page mm on the unrotated page it was drawn on. A page of the same size reads the
 * same rectangle; a page of another size is skipped unless Scale to page is on (the rectangle
 * scaled by the page sizes). A page reads the runs whose centers lie inside the rectangle, joined
 * into lines (`textLines`) in reading order, white space collapsed and trimmed. A page with no
 * vector text, or none in the rectangle, keeps its label (no OCR).
 */
import type { PdfTextRun } from '../../integrations/pdf'
import { parsePageRange } from '../export/options'
import { textLines } from '../jobs/text-lines'
import type { PdfDocument, PdfPage } from '../model/document'
import type { PageRow } from '../store/types'

/** A rectangle on a page, mm on the unrotated page (the Snapshot tool's region). */
export interface PdfPageRegion {
  pageId: string
  x: number
  y: number
  widthMm: number
  heightMm: number
}

export interface PageLabelOptions {
  /** Put before every label read (trimmed at the start only by the label's own trim). */
  prefix: string
  /** Page numbers and ranges such as `1-3, 5` (`parsePageRange`); blank: every page. */
  range: string
  /** Pages of another size read the rectangle scaled by the page sizes. */
  scaleToPage: boolean
}

export const DEFAULT_PAGE_LABEL_OPTIONS: Readonly<PageLabelOptions> = Object.freeze({
  prefix: '',
  range: '',
  scaleToPage: false,
})

/** A page's text as the scan gives it. */
export interface PageLabelText {
  runs: readonly PdfTextRun[]
}

/**
 * The pages' texts by page id (`pageLabelRows`): in a project view two pages of different files may
 * share a `sourceIndex`, so texts are keyed by page.
 */
export type PageLabelTexts = ReadonlyMap<string, PageLabelText>

/**
 * `document`'s page texts by page id from a scan of its one drawn file by `sourceIndex` (the PDF
 * app's `pdf.text-scan`); a page whose index was not scanned is left out.
 */
export function pageLabelTextsOf(
  document: Pick<PdfDocument, 'pages'>,
  bySourceIndex: ReadonlyMap<number, PageLabelText>,
): PageLabelTexts {
  const out = new Map<string, PageLabelText>()
  for (const page of document.pages) {
    const text = bySourceIndex.get(page.sourceIndex)
    if (text) out.set(page.id, text)
  }
  return out
}

/**
 * - `ready`: a new label, checked;
 * - `unchanged`: the label read is the page's label already;
 * - `duplicate`: another page would read, or keeps, the same label (case aside);
 * - `empty`: no text in the rectangle; `no-text`: the page has no vector text at all;
 * - `different-size`: the page has another size and Scale to page is off.
 */
export type PageLabelStatus =
  | 'ready'
  | 'unchanged'
  | 'duplicate'
  | 'empty'
  | 'no-text'
  | 'different-size'

export interface PageLabelRow {
  pageId: string
  /** The page's number from 1 in document order. */
  number: number
  current: string
  /** The label the page would get (prefix and text read); empty when it keeps its label. */
  label: string
  status: PageLabelStatus
  /** What the row's status says, for the preview. */
  note: string
  /** Whether the row can be checked (it has a label to apply). */
  checkable: boolean
  /** Checked when the dialog opens or the options change. */
  checkedByDefault: boolean
}

/** Pages within this of the region's page in width and height are of its size. */
export const PAGE_LABEL_SIZE_TOLERANCE_MM = 1

const STATUS_NOTES: Readonly<Record<PageLabelStatus, string>> = {
  ready: '',
  unchanged: 'Unchanged',
  duplicate: 'Duplicate',
  empty: 'Empty: keeps its label',
  'no-text': 'No text: keeps its label',
  'different-size': 'Different size: skipped',
}

const fold = (label: string) => label.toLowerCase()

/**
 * The text of `runs` inside `rect` (lower-left `x`, `y`, page mm): the runs whose box centers lie
 * inside, joined into lines in reading order, white space collapsed, trimmed.
 */
export function readRegionText(
  runs: readonly PdfTextRun[],
  rect: { x: number; y: number; widthMm: number; heightMm: number },
): string {
  const inside = runs.filter((run) => {
    const cx = (run.boxMm.minX + run.boxMm.maxX) / 2
    const cy = (run.boxMm.minY + run.boxMm.maxY) / 2
    return (
      cx >= rect.x && cx <= rect.x + rect.widthMm && cy >= rect.y && cy <= rect.y + rect.heightMm
    )
  })
  return textLines(inside)
    .map((line) => line.text)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The rectangle `region` stands for on `page`, or null when the page's size differs and is skipped. */
function regionOn(
  page: PdfPage,
  from: PdfPage,
  region: PdfPageRegion,
  scaleToPage: boolean,
): PdfPageRegion | null {
  const same =
    Math.abs(page.widthMm - from.widthMm) <= PAGE_LABEL_SIZE_TOLERANCE_MM &&
    Math.abs(page.heightMm - from.heightMm) <= PAGE_LABEL_SIZE_TOLERANCE_MM
  if (same) return region
  if (!scaleToPage || !(from.widthMm > 0) || !(from.heightMm > 0)) return null
  const sx = page.widthMm / from.widthMm
  const sy = page.heightMm / from.heightMm
  return {
    pageId: page.id,
    x: region.x * sx,
    y: region.y * sy,
    widthMm: region.widthMm * sx,
    heightMm: region.heightMm * sy,
  }
}

/**
 * The preview rows of the pages in the options' range, in document order, or the range's error.
 * `texts` holds the read pages by page id; a page missing from it reads as without text.
 * A label is a duplicate against `allPages`: every page of the store (`query.pages()`; in a project
 * the sheets beyond the document), not only the document's.
 */
export function pageLabelRows(
  document: PdfDocument,
  allPages: readonly Pick<PageRow, 'id' | 'label'>[],
  texts: PageLabelTexts,
  region: PdfPageRegion,
  options: PageLabelOptions,
): { rows: PageLabelRow[] } | { error: string } {
  const from = document.pages.find((page) => page.id === region.pageId)
  if (!from) return { error: 'The page the region was drawn on no longer exists.' }
  let inRange: Set<string> | null = null
  if (options.range.trim()) {
    const parsed = parsePageRange(document, options.range)
    if ('error' in parsed) return parsed
    inRange = new Set(parsed.pageIds)
  }
  const rows: PageLabelRow[] = []
  document.pages.forEach((page, index) => {
    if (inRange && !inRange.has(page.id)) return
    const row = (status: PageLabelStatus, label = ''): PageLabelRow => ({
      pageId: page.id,
      number: index + 1,
      current: page.label,
      label,
      status,
      note: STATUS_NOTES[status],
      checkable: !!label,
      checkedByDefault: status === 'ready',
    })
    const rect = regionOn(page, from, region, options.scaleToPage)
    if (!rect) return void rows.push(row('different-size'))
    const runs = texts.get(page.id)?.runs ?? []
    if (!runs.some((run) => run.text.trim())) return void rows.push(row('no-text'))
    const text = readRegionText(runs, rect)
    if (!text) return void rows.push(row('empty'))
    const label = `${options.prefix}${text}`.trim()
    rows.push(row(label === page.label ? 'unchanged' : 'ready', label))
  })
  // Duplicates: the same label read on two pages, or a label a page outside the change keeps.
  const relabeled = new Set(rows.filter((row) => row.label).map((row) => row.pageId))
  const counts = new Map<string, number>()
  for (const row of rows) {
    if (row.label) counts.set(fold(row.label), (counts.get(fold(row.label)) ?? 0) + 1)
  }
  for (const page of allPages) {
    if (!relabeled.has(page.id))
      counts.set(fold(page.label), (counts.get(fold(page.label)) ?? 0) + 1)
  }
  for (const row of rows) {
    if (row.label && (counts.get(fold(row.label)) ?? 0) > 1) {
      row.status = 'duplicate'
      row.note = STATUS_NOTES.duplicate
      row.checkedByDefault = false
    }
  }
  return { rows }
}

/** The labels to apply: the checked rows with a label that differs from the page's own. */
export function pageLabelChanges(
  rows: readonly PageLabelRow[],
  checked: (row: PageLabelRow) => boolean,
): { pageId: string; label: string }[] {
  return rows
    .filter((row) => row.checkable && checked(row) && row.label !== row.current)
    .map((row) => ({ pageId: row.pageId, label: row.label }))
}
