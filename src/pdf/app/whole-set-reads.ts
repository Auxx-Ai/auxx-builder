/**
 * Whole-set reads the app makes from the store's query, not the tab's view (docs/tasks/
 * project-sheets-store-gaps): a project's Sheets tab holds the records of its loaded sheets only,
 * so a total, a list or a check over the takeoff reads `store.query`, and says when the query
 * itself is partial (`query.coverage`, `partialTotalsText`).
 *
 * - **Linked-sheet measurements**: the measurements of every sheet, takeoff or not
 *   (`query.indexRecords`, in record shape with their geometry), each with its page's own document,
 *   beside the view's.
 * - **Checklist allowances** (`checklist/use-checklist.ts`, SG-8's): the open PDF's takeoff as its
 *   store's query, and the partial note of the takeoffs an allowance read.
 */
import type { AllowanceTakeoff } from '../checklist/allowance'
import { fileAllowanceTakeoff } from '../checklist/allowance'
import { type LinkedMeasurement, measurementsOf } from '../drawing-index/linked-sheets'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import type { SheetQuery, SheetStore } from '../store/types'
import { partialTotalsText } from '../takeoff/partial-totals-note'

/**
 * The measurements `linkedMeasurements` reads over the whole set: the view's (`measurementsOf`)
 * and the takeoff objects of the sheets the view does not hold, each with `documentOf` its page's.
 */
export function setMeasurementsOf(
  view: PdfDocument,
  query: Pick<SheetQuery, 'indexRecords'>,
  documentOf: (pageId: string) => string,
): LinkedMeasurement[] {
  const out = measurementsOf(view, documentOf)
  const held = new Set(view.records.markups.map((markup) => markup.id))
  // Every measurement the index holds (takeoff or not), with its geometry.
  const elsewhere: PdfMarkup[] = query
    .indexRecords()
    .filter((markup) => markup.kind.startsWith('measure-') && !held.has(markup.id))
  if (!elsewhere.length) return out
  return [
    ...out,
    ...measurementsOf({ ...view, records: { ...view.records, markups: elsewhere } }, documentOf),
  ]
}

/**
 * The takeoff an allowance reads of `document`: its store's query while the store's view is the
 * document (a project's Sheets tab: every sheet, through the index), else the file query.
 */
export function storeAllowanceTakeoff(
  document: PdfDocument,
  store: Pick<SheetStore, 'query' | 'viewOf'> | null | undefined,
): AllowanceTakeoff {
  return store && store.viewOf() === document
    ? { query: store.query, setup: document }
    : fileAllowanceTakeoff(document)
}

/**
 * The note for allowance totals over `takeoffs` ("Partial: 3 sheets not indexed yet") while any of their
 * queries covers some sheets only; null when every one is complete.
 */
export function allowancesPartialText(takeoffs: readonly AllowanceTakeoff[]): string | null {
  for (const takeoff of takeoffs) {
    const text = partialTotalsText(takeoff.query)
    if (text) return text
  }
  return null
}
