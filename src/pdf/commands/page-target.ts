/**
 * Which pages a command acts on (PDF scales across pages): the pure half of the page picker
 * (`src/pdf/app/page-picker.tsx`), used by Calibrate's Apply to, the Pages panel's scale commands,
 * Detect scales, Copy scale and, later, headers and footers.
 *
 * - **This page**: the current page (or the page under the pointer, as the caller decides).
 * - **Selected pages**: the Pages panel's selection at the moment the command runs.
 * - **All pages**.
 * - **Pages…**: the pages ticked in the sheet picker (`picked`), a page gone since refused. A typed
 *   range by page number ("1-5, 8") or by page label still resolves, for the Calibrate bar, agent
 *   tools, saved headers and footers and the picker's own typed row; a label range runs in page
 *   order from the first label to the second.
 */
import type { PdfDocument, PdfPage } from '../model/document'

export type PdfPageTarget =
  /** The current page (or the page under the pointer). */
  | { kind: 'this' }
  /** The Pages panel selection at the moment the command runs. */
  | { kind: 'selected' }
  | { kind: 'all' }
  /** "1-5, 8" by page number, or labels: "A-101, A-201-A-205". */
  | { kind: 'range'; text: string }
  /** The pages ticked in the sheet picker. Never saved: a header or footer saves `selected`. */
  | { kind: 'picked'; pageIds: readonly string[] }

export type PdfPageTargetKind = PdfPageTarget['kind']

/** What a target is resolved against. */
export interface PdfPageTargetContext {
  /** This page. */
  currentPageId: string
  /** The Pages panel's selection (any order; ids not in the document are skipped). */
  selectedPageIds?: readonly string[]
}

export const PAGE_GONE_MESSAGE = 'The page is not in the document.'
export const NO_SELECTED_PAGES_MESSAGE = 'Select pages in the Pages panel.'
export const NO_PICKED_PAGES_MESSAGE = 'Pick pages.'
export const PAGE_RANGE_FORMAT_MESSAGE = 'Enter pages such as 1-5, 8.'
export const PAGE_ORDER_MESSAGE = 'The first page comes after the last.'
export const pageRangeOutOfBoundsMessage = (count: number): string =>
  count === 1 ? 'This PDF has one page.' : `Enter pages from 1 to ${count}.`
export const unknownPageLabelMessage = (label: string): string => `No page is labeled "${label}".`

/**
 * The picker's choices, in order (`selected` names its count where it is shown). `range` is the
 * choice of Pages…, whichever of `range` and `picked` it holds.
 */
export const PAGE_TARGET_CHOICES: readonly { kind: PdfPageTargetKind; label: string }[] = [
  { kind: 'this', label: 'This page' },
  { kind: 'selected', label: 'Selected pages' },
  { kind: 'all', label: 'All pages' },
  { kind: 'range', label: 'Pages…' },
]

/**
 * The target of a picker or bar value; a range keeps the typed text of `current`, picked pages
 * their ids. The values of the earlier Apply to (`this-page`, `all-pages`) map onto This page and All pages.
 */
export function pageTargetOf(value: string, current?: PdfPageTarget): PdfPageTarget {
  if (value === 'all' || value === 'all-pages') return { kind: 'all' }
  if (value === 'selected') return { kind: 'selected' }
  if (value === 'range')
    return { kind: 'range', text: current?.kind === 'range' ? current.text : '' }
  if (value === 'picked')
    return current?.kind === 'picked' ? current : { kind: 'picked', pageIds: [] }
  return { kind: 'this' }
}

/**
 * The page indexes (from 0, ascending, without repeats) of a range text such as "1-5, 8" over
 * `pageCount` pages. Commas, semicolons or spaces separate parts; a part is a number or two
 * numbers joined by a hyphen or en dash, in either order ("5-1" is 1 to 5).
 */
export function parsePageRange(
  text: string,
  pageCount: number,
): { ok: true; indexes: number[] } | { ok: false; error: string } {
  const parts = text
    .replace(/\s*[-–]\s*/g, '-')
    .split(/[\s,;]+/)
    .filter(Boolean)
  if (!parts.length) return { ok: false, error: PAGE_RANGE_FORMAT_MESSAGE }
  const chosen = new Set<number>()
  for (const part of parts) {
    const match = /^(\d+)(?:-(\d+))?$/.exec(part)
    if (!match) return { ok: false, error: PAGE_RANGE_FORMAT_MESSAGE }
    const a = Number(match[1])
    const b = match[2] === undefined ? a : Number(match[2])
    const from = Math.min(a, b)
    const to = Math.max(a, b)
    if (from < 1 || to > pageCount)
      return { ok: false, error: pageRangeOutOfBoundsMessage(pageCount) }
    for (let n = from; n <= to; n++) chosen.add(n - 1)
  }
  return { ok: true, indexes: [...chosen].sort((x, y) => x - y) }
}

/** The index of the first page labeled `label` (exactly, else ignoring case), or -1. */
function labelIndex(pages: readonly Pick<PdfPage, 'label'>[], label: string): number {
  const wanted = label.trim()
  if (!wanted) return -1
  const exact = pages.findIndex((page) => page.label.trim() === wanted)
  if (exact >= 0) return exact
  const lower = wanted.toLowerCase()
  return pages.findIndex((page) => page.label.trim().toLowerCase() === lower)
}

/**
 * One comma-separated part read as labels: a page's label, or two labels joined by a hyphen or en
 * dash, split where both sides are labels.
 */
function labelPart(
  part: string,
  pages: readonly Pick<PdfPage, 'label'>[],
): { ok: true; indexes: number[] } | { ok: false; error: string } {
  const single = labelIndex(pages, part)
  if (single >= 0) return { ok: true, indexes: [single] }
  let backwards = false
  for (let at = 0; at < part.length; at++) {
    if (part[at] !== '-' && part[at] !== '–') continue
    const first = labelIndex(pages, part.slice(0, at))
    const last = labelIndex(pages, part.slice(at + 1))
    if (first < 0 || last < 0) continue
    if (first > last) {
      backwards = true
      continue
    }
    return { ok: true, indexes: Array.from({ length: last - first + 1 }, (_, k) => first + k) }
  }
  return { ok: false, error: backwards ? PAGE_ORDER_MESSAGE : unknownPageLabelMessage(part) }
}

/**
 * The page indexes (from 0, ascending, without repeats) of a typed range over `pages`: each
 * comma- or semicolon-separated part is page numbers (`parsePageRange`), else a label or a label
 * range. An unknown label, a label range whose first page comes after its last and numbers out of
 * range are refused.
 */
export function parsePageTargetRange(
  text: string,
  pages: readonly Pick<PdfPage, 'label'>[],
): { ok: true; indexes: number[] } | { ok: false; error: string } {
  const parts = text
    .split(/[,;]+/)
    .map((part) => part.trim())
    .filter(Boolean)
  if (!parts.length) return { ok: false, error: PAGE_RANGE_FORMAT_MESSAGE }
  const chosen = new Set<number>()
  for (const part of parts) {
    const numbers = parsePageRange(part, pages.length)
    const read = numbers.ok ? numbers : labelPart(part, pages)
    if (!read.ok) return /^[\d\s\-–]+$/.test(part) && !numbers.ok ? numbers : read
    for (const index of read.indexes) chosen.add(index)
  }
  return { ok: true, indexes: [...chosen].sort((x, y) => x - y) }
}

/** The ids of the pages a target names, in document order. */
export function resolvePageTarget(
  document: Pick<PdfDocument, 'pages'>,
  target: PdfPageTarget,
  context: PdfPageTargetContext,
): { ok: true; pageIds: string[] } | { ok: false; error: string } {
  const pages = document.pages
  switch (target.kind) {
    case 'this':
      return pages.some((page) => page.id === context.currentPageId)
        ? { ok: true, pageIds: [context.currentPageId] }
        : { ok: false, error: PAGE_GONE_MESSAGE }
    case 'selected': {
      const selected = new Set(context.selectedPageIds ?? [])
      const pageIds = pages.filter((page) => selected.has(page.id)).map((page) => page.id)
      return pageIds.length
        ? { ok: true, pageIds }
        : { ok: false, error: NO_SELECTED_PAGES_MESSAGE }
    }
    case 'all':
      return { ok: true, pageIds: pages.map((page) => page.id) }
    case 'range': {
      const parsed = parsePageTargetRange(target.text, pages)
      if (!parsed.ok) return parsed
      return { ok: true, pageIds: parsed.indexes.map((index) => pages[index].id) }
    }
    case 'picked': {
      if (!target.pageIds.length) return { ok: false, error: NO_PICKED_PAGES_MESSAGE }
      const picked = new Set(target.pageIds)
      const pageIds = pages.filter((page) => picked.has(page.id)).map((page) => page.id)
      return pageIds.length === picked.size
        ? { ok: true, pageIds }
        : { ok: false, error: PAGE_GONE_MESSAGE }
    }
  }
}

/** The ids of the selected pages that are in the document, in document order. */
export const selectedPagesInOrder = (
  document: Pick<PdfDocument, 'pages'>,
  selectedPageIds: readonly string[],
): string[] => {
  const selected = new Set(selectedPageIds)
  return document.pages.filter((page) => selected.has(page.id)).map((page) => page.id)
}

/**
 * The pages a Pages… value names now, in document order: what its button counts and the picker
 * starts ticked. Pages gone and a range that does not read name nothing; other targets too.
 */
export function pagesOfPagesTarget(
  document: Pick<PdfDocument, 'pages'>,
  target: PdfPageTarget,
): string[] {
  if (target.kind === 'picked') return selectedPagesInOrder(document, target.pageIds)
  if (target.kind !== 'range') return []
  const parsed = parsePageTargetRange(target.text, document.pages)
  return parsed.ok ? parsed.indexes.map((index) => document.pages[index].id) : []
}

/** The Pages… button's text: "8 pages", "1 sheet", or "Pick pages" with none. */
export const pagesTargetLabel = (count: number, noun: 'page' | 'sheet' = 'page'): string =>
  count === 0 ? `Pick ${noun}s` : `${count} ${noun}${count === 1 ? '' : 's'}`
