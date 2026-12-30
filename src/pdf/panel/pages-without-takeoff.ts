/**
 * Pages without takeoff: the Pages section marks the pages that hold no object of the active
 * condition, or of any condition while none is active, and its menu's filter lists only those.
 * Pure.
 */
import type { PdfMarkup } from '../model/markup'
import { markupConditionId } from '../view/hide-isolate'
import type { PageRow } from './panel-model'

/** What the marks read: the condition they are for (null: any) and the pages without it. */
export interface PagesWithoutTakeoff {
  conditionId: string | null
  /** Pages holding no such object. */
  pageIds: ReadonlySet<string>
}

/**
 * The pages of `pageIds` that hold no takeoff object of `conditionId` (any condition for null), or
 * null when nothing is marked: no condition is active and the document has no takeoff object yet
 * (every page would read "No takeoff" before the takeoff starts).
 */
export function pagesWithoutTakeoff(
  pageIds: readonly string[],
  markups: readonly PdfMarkup[],
  conditionId: string | null,
): PagesWithoutTakeoff | null {
  const taken = new Set<string>()
  let any = false
  for (const markup of markups) {
    const id = markupConditionId(markup)
    if (!id) continue
    any = true
    if (conditionId === null || id === conditionId) taken.add(markup.pageId)
  }
  if (!conditionId && !any) return null
  return { conditionId, pageIds: new Set(pageIds.filter((id) => !taken.has(id))) }
}

/** The rows the Pages section lists: with the filter on, only pages without takeoff. */
export function pageRowsWithoutTakeoff(
  rows: readonly PageRow[],
  marks: PagesWithoutTakeoff | null,
  only: boolean,
): readonly PageRow[] {
  return only && marks ? rows.filter((row) => marks.pageIds.has(row.pageId)) : rows
}

/** The mark's tooltip: "No Slab edge on this page", "No takeoff on this page". */
export const noTakeoffTitle = (conditionName: string | null) =>
  `No ${conditionName ?? 'takeoff'} on this page`

/**
 * A limit on what the Pages section and the sheet bar list, set from elsewhere and cleared with its
 * chip's × (a zone value's pages; `CLO-3` of condition-locate.md can set a condition's). A snapshot
 * of the pages at the click, per tab and unsaved.
 */
export interface PageLimit {
  /** What it is the pages of: "Pour 3". */
  label: string
  pageIds: readonly string[]
}

/** The rows a limit leaves; every row with none. A page deleted since simply is not listed. */
export function pageRowsInLimit(
  rows: readonly PageRow[],
  limit: PageLimit | null,
): readonly PageRow[] {
  if (!limit) return rows
  const pageIds = new Set(limit.pageIds)
  return rows.filter((row) => pageIds.has(row.pageId))
}

/** The chip's tooltip. */
export const pageLimitTitle = (limit: PageLimit) =>
  `Only the pages of ${limit.label}: show every page`

export const NO_TAKEOFF_TAG = 'No takeoff'
export const PAGES_WITHOUT_TAKEOFF_LABEL = 'Only pages without takeoff'
