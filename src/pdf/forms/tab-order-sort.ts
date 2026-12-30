/**
 * Sorting the Tab order (`FA-h`): **Sort by rows** (top to bottom, then left to right) and **Sort
 * by columns** (left to right, then top to bottom) over a page's widgets or a selection of them,
 * and the order export writes (`/Annots` and `/Tabs /S`).
 *
 * - **Rows:** boxes are taken from the top of the page down (page frame: y up); a box joins the
 *   row of the box that started it when their vertical centres differ by at most half the smaller
 *   of the two heights, so a checkbox beside a taller text field stays in its row. Columns are
 *   the same across: horizontal centres within half the smaller width.
 * - **Selection:** only the selected boxes are sorted; they take the places the selection held in
 *   the page's order, the other boxes stay where they were.
 */
import type { PdfDocument } from '../model/document'
import { normalizedTabOrder, type PdfFormBox } from '../model/owned-form'
import type { PdfDocumentForm } from './document-form'

export type PdfFormTabSort = 'rows' | 'columns'

/** What sorting reads of a widget. */
export interface PdfFormSortItem {
  id: string
  box: PdfFormBox
}

interface Span {
  centre: number
  size: number
}

const vertical = (box: PdfFormBox): Span => ({
  centre: (box.minY + box.maxY) / 2,
  size: Math.abs(box.maxY - box.minY),
})
const horizontal = (box: PdfFormBox): Span => ({
  centre: (box.minX + box.maxX) / 2,
  size: Math.abs(box.maxX - box.minX),
})

/**
 * Groups `items` into bands along one axis (`across`: rows by height, columns by width), bands in
 * `bandOrder` (descending: top first) and items within a band by `along` ascending.
 */
function banded<T extends PdfFormSortItem>(
  items: readonly T[],
  across: (box: PdfFormBox) => Span,
  bandFirst: (a: Span, b: Span) => number,
  along: (box: PdfFormBox) => number,
): T[] {
  const sorted = items
    .map((item, index) => ({ item, index, span: across(item.box) }))
    .sort((a, b) => bandFirst(a.span, b.span) || a.index - b.index)
  const bands: { lead: Span; members: typeof sorted }[] = []
  for (const entry of sorted) {
    const band = bands[bands.length - 1]
    if (
      band &&
      Math.abs(entry.span.centre - band.lead.centre) <=
        Math.min(entry.span.size, band.lead.size) / 2
    )
      band.members.push(entry)
    else bands.push({ lead: entry.span, members: [entry] })
  }
  return bands.flatMap((band) =>
    band.members
      .sort((a, b) => along(a.item.box) - along(b.item.box) || a.index - b.index)
      .map((entry) => entry.item),
  )
}

/** Top to bottom, then left to right (FA33). */
export function sortByRows<T extends PdfFormSortItem>(items: readonly T[]): T[] {
  // The page frame's y runs up: the top row has the largest centre.
  return banded(
    items,
    vertical,
    (a, b) => b.centre + b.size / 2 - (a.centre + a.size / 2),
    (box) => box.minX,
  )
}

/** Left to right, then top to bottom (FA33). */
export function sortByColumns<T extends PdfFormSortItem>(items: readonly T[]): T[] {
  return banded(
    items,
    horizontal,
    (a, b) => a.centre - a.size / 2 - (b.centre - b.size / 2),
    (box) => -box.maxY,
  )
}

export const sortFormItems = <T extends PdfFormSortItem>(
  items: readonly T[],
  by: PdfFormTabSort,
): T[] => (by === 'rows' ? sortByRows(items) : sortByColumns(items))

/**
 * A page's order (`order`, its widget ids) with the widgets `chosen` (all when absent) sorted
 * `by` into the places they held; `boxOf` gives each widget's box.
 */
export function sortedPageOrder(
  order: readonly string[],
  boxOf: (id: string) => PdfFormBox | undefined,
  by: PdfFormTabSort,
  chosen?: ReadonlySet<string>,
): string[] {
  const picked = order.filter((id) => (!chosen || chosen.has(id)) && boxOf(id))
  const sorted = sortFormItems(
    picked.map((id) => ({ id, box: boxOf(id) as PdfFormBox })),
    by,
  ).map((item) => item.id)
  const take = new Set(picked)
  let next = 0
  return order.map((id) => (take.has(id) ? sorted[next++] : id))
}

/** What to sort: whole pages, or the selected widgets (on whichever pages they are). */
export type PdfFormTabSortTarget = { pageIds: readonly string[] } | { widgetIds: readonly string[] }

/**
 * The new Tab order of each page `target` touches, sorted `by`, for `setFormTabOrdersMutation`;
 * pages whose order would not change are left out (an empty list: nothing to do). Hidden widgets
 * of a file's form are not listed (adoption leaves them out).
 */
export function sortedFormTabOrders(
  form: PdfDocumentForm,
  target: PdfFormTabSortTarget,
  by: PdfFormTabSort,
): { pageId: string; widgetIds: string[] }[] {
  let pages: string[]
  let chosen: ReadonlySet<string> | undefined
  if ('pageIds' in target) pages = [...new Set(target.pageIds)]
  else {
    chosen = new Set(target.widgetIds)
    pages = []
    for (const id of target.widgetIds) {
      const pageId = form.widgetById(id)?.widget.pageId
      if (pageId && !pages.includes(pageId)) pages.push(pageId)
    }
  }
  const out: { pageId: string; widgetIds: string[] }[] = []
  for (const pageId of pages) {
    // A file's hidden widgets are left out: adoption drops them (FA17), so no order names them.
    const entries = form.pageWidgets(pageId).filter((entry) => !entry.widget.hidden)
    const order = entries.map((entry) => entry.widget.id)
    const boxes = new Map(entries.map((entry) => [entry.widget.id, entry.widget.box]))
    const sorted = sortedPageOrder(order, (id) => boxes.get(id), by, chosen)
    if (sorted.some((id, index) => id !== order[index])) out.push({ pageId, widgetIds: sorted })
  }
  return out
}

/**
 * The export hook (FA33, for `FA-c`): per page of `document` with widgets of its owned form, in
 * page order, the widget ids in Tab order. Export writes the page's widget annotations into
 * `/Annots` in this order and sets `/Tabs /S` (structure order, which follows `/Annots` for
 * untagged files). Empty while the form is the file's (B2 keeps the file's own order).
 */
export function formExportTabOrder(
  document: Pick<PdfDocument, 'pages' | 'records'>,
): { pageId: string; widgetIds: string[]; tabs: 'S' }[] {
  const form = document.records.form
  if (!form) return []
  const order = normalizedTabOrder(form)
  return document.pages.flatMap((page) =>
    Object.hasOwn(order, page.id) && order[page.id].length
      ? [{ pageId: page.id, widgetIds: order[page.id], tabs: 'S' as const }]
      : [],
  )
}
