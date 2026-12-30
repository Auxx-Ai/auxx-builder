/**
 * Hide/Isolate over the whole set (docs/tasks/project-sheets-store-gaps): a project's Sheets tab
 * holds the records of its loaded sheets only, so what counts or names markups of the whole takeoff
 * reads the store's query (`SheetQuery.markups` rows), never the view alone. The view is still what
 * is drawn: `hide-isolate.ts` resolves it as before.
 *
 * - **Conditions in use** (Isolate condition's conditions, Hide taken off's, the Categories
 *   section): the conditions of the takeoff rows of every sheet.
 * - **Elsewhere** (the rows the view does not hold): counted by the set's markup, condition,
 *   category and place entries (a place lies on one loaded page, so every row elsewhere is outside
 *   it; a set's category entries name the objects of `query.categoryUse` with all their values
 *   among them, as `resolveMarkup`'s; a value's zones, which have no row, are `query.zones`'), and
 *   dimmed by Isolate element.
 * - **Made, not loaded**: of the markups a view gained since it was last read, those the store's
 *   history made (`SheetStore.createdMarkups`), so a sheet scrolling in is no new object.
 *
 * For a single PDF the rows are the document's own, so nothing is elsewhere and the answers are
 * the view's.
 */
import type { PdfMarkup } from '../model/markup'
import { isTakeoffKind } from '../model/takeoff'
import { categoryKey } from '../model/zone'
import type { MarkupRow, SheetQuery, SheetStore } from '../store/types'
import type { HideIsolateState, HideIsolateSummary } from './hide-isolate'

/** The conditions that have takeoff objects on any sheet (memoized by the query). */
export const conditionsInUse = (query: SheetQuery): ReadonlySet<string> => query.usedConditionIds()

/** The conditions of `ids` with takeoff objects on any sheet, in `ids`' order. */
export const conditionsWithObjectsIn = (query: SheetQuery, ids: readonly string[]): string[] => {
  const used = conditionsInUse(query)
  return ids.filter((id) => used.has(id))
}

/**
 * Hide taken off's conditions over the set: `viewIds` (the view's, `takenOffConditionIds`) and
 * the condition of every takeoff object on a sheet not loaded.
 */
export const takenOffConditionIdsIn = (query: SheetQuery, viewIds: readonly string[]): string[] => [
  ...new Set([...viewIds, ...conditionsInUse(query)]),
]

/** Whether any sheet has a takeoff object (the Categories section shows). */
export const hasTakeoffObjects = (query: SheetQuery): boolean => conditionsInUse(query).size > 0

const away = new WeakMap<SheetQuery, { markups: readonly PdfMarkup[]; rows: MarkupRow[] }>()

/** The query's markup rows the view (`markups`) does not hold: a project's sheets not loaded. */
export function rowsElsewhere(query: SheetQuery, markups: readonly PdfMarkup[]): MarkupRow[] {
  const kept = away.get(query)
  if (kept?.markups === markups) return kept.rows
  const held = new Set(markups.map((markup) => markup.id))
  const rows = query.markups().filter((row) => !held.has(row.id))
  away.set(query, { markups, rows })
  return rows
}

const inCategories = new WeakMap<
  SheetQuery,
  { state: HideIsolateState; ids: ReadonlySet<string> }
>()

/**
 * The objects of every sheet the category entries of `state` name, as `resolveMarkup` does: per
 * set, those with an entry for each value they have. `query.categoryUse` lists an object under each
 * of them, so it is tallied per object. The last answer is kept per query.
 */
function objectsInCategories(state: HideIsolateState, query: SheetQuery): ReadonlySet<string> {
  const kept = inCategories.get(query)
  if (kept?.state === state) return kept.ids
  const sets = new Map<string, Set<string | null>>()
  for (const entry of state.entries)
    if (entry.kind === 'category') {
      let keys = sets.get(entry.setId)
      if (!keys) sets.set(entry.setId, (keys = new Set()))
      keys.add(entry.value === null ? null : categoryKey(entry.value))
    }
  const ids = new Set<string>()
  for (const [setId, keys] of sets) {
    const inEntries = new Set<string>()
    const outside = new Set<string>()
    // A category entry names a choice field by id.
    for (const use of query.fieldUse(setId)) {
      const tally = keys.has(use.name === null ? null : categoryKey(use.name)) ? inEntries : outside
      for (const object of use.objects) tally.add(object.id)
    }
    for (const id of inEntries) if (!outside.has(id)) ids.add(id)
  }
  inCategories.set(query, { state, ids })
  return ids
}

/**
 * Whether an entry of `state` names a row: its markup, its condition, its set's category entries
 * (`objectsInCategories`) or a place it lies outside.
 */
function namerOf(state: HideIsolateState, query: SheetQuery): (row: MarkupRow) => boolean {
  const inCategory = objectsInCategories(state, query)
  return (row) => {
    if (isTakeoffKind(row.kind) && inCategory.has(row.id)) return true
    for (const entry of state.entries) {
      if (entry.kind === 'markup' && entry.markupId === row.id) return true
      if (entry.kind === 'condition' && isTakeoffKind(row.kind) && row.typeId === entry.conditionId)
        return true
      if (entry.kind === 'place' && entry.pageId !== row.pageId) return true
    }
    return false
  }
}

/**
 * The zones the view does not hold that a category entry or their own markup entry names
 * (`query.zones`: `query.markups` lists none); (No value) names no zone.
 */
function zonesElsewhere(
  state: HideIsolateState,
  query: SheetQuery,
  markups: readonly PdfMarkup[],
): number {
  const ids = new Set<string>()
  for (const entry of state.entries)
    if (entry.kind === 'category' && entry.value !== null)
      for (const zone of query.zones({ setId: entry.setId, name: entry.value })) ids.add(zone.id)
  const own = new Set(
    state.entries.flatMap((entry) => (entry.kind === 'markup' ? [entry.markupId] : [])),
  )
  if (own.size) for (const zone of query.zones()) if (own.has(zone.id)) ids.add(zone.id)
  if (ids.size) for (const markup of markups) ids.delete(markup.id)
  return ids.size
}

/**
 * The count of the bottom bar and the panels over the set: `viewCount` (`hideIsolateSummary`'s
 * over the view) plus the rows and zones elsewhere an entry names.
 */
export function setHiddenCount(
  state: HideIsolateState,
  query: SheetQuery,
  markups: readonly PdfMarkup[],
  viewCount: number,
): number {
  if (!state.entries.length) return viewCount
  const named = namerOf(state, query)
  let count = viewCount + zonesElsewhere(state, query, markups)
  for (const row of rowsElsewhere(query, markups)) if (named(row)) count++
  return count
}

/** `summary` (`hideIsolateSummary` over the view) with its count over the set; as is without a query. */
export function wholeSetSummary(
  summary: HideIsolateSummary,
  state: HideIsolateState,
  query: SheetQuery | null,
  markups: readonly PdfMarkup[],
): HideIsolateSummary {
  if (!query) return summary
  const count = setHiddenCount(state, query, markups, summary.count)
  return count === summary.count ? summary : { ...summary, count }
}

/** The rows elsewhere no entry names (shown now): what Isolate element dims beside the view's. */
export const shownElsewhere = (
  state: HideIsolateState,
  query: SheetQuery,
  markups: readonly PdfMarkup[],
): string[] => {
  const named = namerOf(state, query)
  return rowsElsewhere(query, markups).flatMap((row) => (named(row) ? [] : [row.id]))
}

/**
 * Of `gained` (markups the view did not hold when last read), those the store's history made;
 * without a store, every one (a single PDF's view changes only by its history).
 */
export function madeByHistory(
  store: Pick<SheetStore, 'createdMarkups'> | null | undefined,
  gained: readonly PdfMarkup[],
): PdfMarkup[] {
  if (!gained.length || !store) return [...gained]
  const made = new Set(store.createdMarkups(gained.map((markup) => markup.id)))
  return gained.filter((markup) => made.has(markup.id))
}
