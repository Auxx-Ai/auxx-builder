/**
 * What's left: View › Hide taken off hides every takeoff object of the tab, so the linework not
 * measured yet stands out. It writes to the tab's hidden set (`hide-isolate.ts`) as a hide entry
 * per condition that has objects (as Isolate condition dims: an empty condition hides nothing), the
 * HI-1 contract's first way: the Takeoff panel's eyes, the bottom bar's Show entries and "n
 * conditions hidden" read it as they read `HC`, Reset (`HR`) clears it, and the menu entry reads
 * checked while every condition with objects is hidden. Session only, per tab.
 *
 * HOOK for Fade drawing: `takenOffHidden(state, ids)` says Hide taken off is on; with Fade drawing
 * on, the drawing fades slightly less than for a place isolate (plan, "What's left").
 */
import type { PdfMarkup } from '../model/markup'
import type { PdfDocumentRecords } from '../model/document'
import { conditionsOf } from '../model/takeoff-tree'
import {
  conditionMode,
  type HideIsolateState,
  hideConditions,
  markupConditionId,
  showConditions,
} from './hide-isolate'

/**
 * The tab's conditions Hide taken off acts on: the document's conditions and the condition of
 * every takeoff object (a Default type has no record), in record order, then by first object.
 */
export function takenOffConditionIds(
  records: Pick<PdfDocumentRecords, 'measurementTypes'> & { markups: readonly PdfMarkup[] },
): string[] {
  const ids = new Set(conditionsOf(records).map((condition) => condition.id))
  for (const markup of records.markups) {
    const id = markupConditionId(markup)
    if (id) ids.add(id)
  }
  return [...ids]
}

/** The conditions of `ids` that have takeoff objects in `markups`. */
export function conditionsWithObjects(
  markups: readonly PdfMarkup[],
  ids: readonly string[],
): string[] {
  const used = new Set<string>()
  for (const markup of markups) {
    const id = markupConditionId(markup)
    if (id) used.add(id)
  }
  return ids.filter((id) => used.has(id))
}

/** Whether Hide taken off is on: some condition has objects, and every one of them is hidden. */
export function takenOffHidden(
  state: HideIsolateState,
  conditionIdsWithObjects: readonly string[],
): boolean {
  return (
    conditionIdsWithObjects.length > 0 &&
    conditionIdsWithObjects.every((id) => conditionMode(state, id) === 'hide')
  )
}

/**
 * View › Hide taken off: on, every condition of `ids` hidden (a dimmed one turns hidden); off
 * (while on), every condition shown again (their entries removed; markup entries stay).
 */
export function toggleHideTakenOff(
  state: HideIsolateState,
  ids: readonly string[],
  conditionIdsWithObjects: readonly string[],
): HideIsolateState {
  return takenOffHidden(state, conditionIdsWithObjects)
    ? showConditions(state, ids)
    : hideConditions(state, ids, 'hide')
}
