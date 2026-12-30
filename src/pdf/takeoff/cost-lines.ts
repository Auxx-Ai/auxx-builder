/**
 * The Cost tile's lines (`ES-3`): of an estimate's lines that read this PDF, those whose sources
 * are on the current page. A line with markup sources is on a page when one of its markups is; a
 * line with only condition sources when its condition has an object there.
 *
 * The **$ per condition** and running total (`conditionCosts`, the Pricing table and the agent):
 * what the estimate's counted lines that read the PDF add up to, a line reading several conditions
 * shared evenly among them, so the conditions add up to the running total.
 */
import type { EstimateCostLine, EstimateCostView } from '../../shell/estimate-link'
import type { PdfDocument } from '../model/document'

/** The lines of `view` whose sources are on `pageId` (all of them with `allPages`). */
export function costLinesOnPage(
  view: Pick<EstimateCostView, 'lines'>,
  document: Pick<PdfDocument, 'records'>,
  pageId: string | null,
  allPages = false,
): EstimateCostLine[] {
  if (allPages) return [...view.lines]
  if (!pageId) return []
  const onPage = new Set<string>()
  const conditionsOnPage = new Set<string>()
  for (const markup of document.records.markups) {
    if (markup.pageId !== pageId) continue
    onPage.add(markup.id)
    if ('typeId' in markup && typeof markup.typeId === 'string') conditionsOnPage.add(markup.typeId)
  }
  return view.lines.filter((line) =>
    line.markupIds.length
      ? line.markupIds.some((id) => onPage.has(id))
      : line.conditionIds.some((id) => conditionsOnPage.has(id)),
  )
}

/** The markups of `line` on `pageId` (all of them with `allPages`). */
export function costLineMarkups(
  line: Pick<EstimateCostLine, 'markupIds' | 'conditionIds'>,
  document: Pick<PdfDocument, 'records'>,
  pageId: string | null,
  allPages = false,
): string[] {
  const conditions = new Set(line.conditionIds)
  const markups = new Set(line.markupIds)
  return document.records.markups
    .filter(
      (markup) =>
        (allPages || markup.pageId === pageId) &&
        (markups.size
          ? markups.has(markup.id)
          : 'typeId' in markup && conditions.has(markup.typeId as string)),
    )
    .map((markup) => markup.id)
}

/** A sync state as written ("In sync", "Changed", "Source gone"); '' for none. */
export const SYNC_STATE_LABELS = {
  inSync: 'In sync',
  changed: 'Changed',
  gone: 'Source gone',
} as const

/** The $ per condition of `view` and their running total (counted lines only). */
export function conditionCosts(view: Pick<EstimateCostView, 'lines'>): {
  byCondition: ReadonlyMap<string, number>
  total: number
} {
  const byCondition = new Map<string, number>()
  let total = 0
  for (const line of view.lines) {
    if (!line.counted || !line.conditionIds.length) continue
    const share = line.total / line.conditionIds.length
    for (const id of line.conditionIds) byCondition.set(id, (byCondition.get(id) ?? 0) + share)
    total += line.total
  }
  return { byCondition, total }
}
