/**
 * The Inspector's Inputs rows, replaced by the **Fields** rows (`field-rows.ts`): condition inputs
 * are fields now, drawn by the Fields section with categories, so `inputFieldStates` gives no rows
 * and the Inputs section is not drawn. What stays is the Belongs to row, which is no field.
 *
 * TODO(takeoff-fields): `inputFieldStates` stays only for `src/pdf/takeoff/inputs.test.ts`; it
 * goes with that test's Inspector rows case.
 */
import { canHost, hostConditionIdOf } from '../model/condition-family'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { isTakeoffKind } from '../model/takeoff'
import { conditionOfMarkup } from '../takeoff/inputs'
import type { PdfCountItemScope } from './count-item-fields'

/** No rows any more: the Fields section draws inputs (kept for the Inspector's mount). */
export interface PdfInputFieldStates {
  rows: readonly never[]
}

/** The Inspector's Belongs to row. */
export interface PdfHostFieldState {
  ids: string[]
  locked: boolean
  /** The host each object reads; undefined when they differ. */
  value: string | undefined
  /** Some of them name their own. */
  own: boolean
  options: { value: string; label: string }[]
}

/** The row for `markups`, null unless each belongs to a condition. */
export function hostFieldState(
  document: PdfDocument,
  markups: readonly PdfMarkup[],
): PdfHostFieldState | null {
  if (!markups.length) return null
  const types = document.records.measurementTypes
  const held = markups.map((markup) => {
    const type = conditionOfMarkup(document, markup)
    return type?.hostConditionId
      ? hostConditionIdOf(types, type, markup as { hostConditionId?: string })
      : undefined
  })
  if (held.some((id) => !id)) return null
  return {
    ids: markups.map((markup) => markup.id),
    locked: markups.some((markup) => markup.locked),
    value: new Set(held).size === 1 ? held[0] : undefined,
    own: markups.some((markup) => 'hostConditionId' in markup && !!markup.hostConditionId),
    options: types
      .filter((type) => isTakeoffKind(type.kind) && canHost(type))
      .map((type) => ({ value: type.id, label: type.name })),
  }
}

/** Inputs are fields (F1): the Fields section's rows. Always null. */
export function inputFieldStates(
  document: PdfDocument,
  markups: readonly PdfMarkup[],
  items: PdfCountItemScope | null = null,
): PdfInputFieldStates | null {
  void document
  void markups
  void items
  return null
}
