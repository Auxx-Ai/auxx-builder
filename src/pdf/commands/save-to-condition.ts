/**
 * Save to condition ("To check" item 4): a value the selected items hold becomes their condition's
 * default, and they stop holding it, in one undo step. Pure and renderer-independent; the source
 * chain's action and the paste's hint are built on these.
 *
 * - **Offered** (`saveToConditionPlan`) when every selected object or count item holds the same value
 *   of the field and all belong to one condition. Not on a Mixed value, a locked object, a read-only or
 *   measure or Rows field, a Default (no condition of its own), an edge or a segment; nor where a
 *   stronger level (a count's own value, a zone, a view) would then give the selected items another
 *   value, since they would not read what was saved.
 * - **What moves** (`others`): the condition's other objects and items whose field resolves below the
 *   zone and view levels and would read differently. Those holding their own stay. A project's
 *   condition also reaches other member PDFs, which cannot be counted here: hence "in this PDF".
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfMarkup } from '../model/markup'
import { countItemGroupOf } from '../model/count-geometry'
import type { PdfDocument } from '../model/document'
import {
  fieldValueKey,
  isMeasureFieldId,
  type PdfFieldPart,
  type PdfFieldValue,
  type PdfFieldValues,
} from '../model/field'
import { isDefaultMeasurementType } from '../model/measurement-type'
import { fieldOf } from '../takeoff/field-list'
import { fieldValue } from '../takeoff/field-values'
import { setFieldDefaultMutation } from './field-list'
import { isFieldObject, type PdfFieldTarget, setFieldValuesMutation } from './fields'
import { type MarkupCommandOptions, refuse } from './markups'

export const SAVE_TO_CONDITION_REFUSED_MESSAGE = 'There is no value to save to a condition here.'

/** What Save to condition would do for one field. Plain data. */
export interface PdfSaveToConditionPlan {
  /** The condition whose default is set. */
  typeId: string
  name: string
  fieldId: string
  /** The value the selection holds, and the default it becomes. */
  value: PdfFieldValue
  /** The condition's other objects and items in this PDF that would read differently. */
  others: number
  /** The condition's own default of this field is a formula, which the value replaces. */
  replacesFormula: boolean
}

/** Levels above the condition's that outlast a save: a value from one is not the saved value. */
const STRONGER_LEVELS: ReadonlySet<string | null> = new Set(['item', 'hand', 'zone', 'view'])

/** One selected object or count item. */
interface PdfSaveReading {
  markup: PdfMarkup
  part?: PdfFieldPart
  held: PdfFieldValue | undefined
}

/** The selection's readings; null: it is not a selection Save to condition takes (CA6). */
function readingsOf(
  document: Pick<PdfDocument, 'records'>,
  target: PdfFieldTarget,
  fieldId: string,
): PdfSaveReading[] | null {
  if (target.kind !== 'markups' && target.kind !== 'items') return null
  const ids = target.kind === 'markups' ? target.ids : [target.markupId]
  const markups = ids.flatMap((id) => document.records.markups.find((each) => each.id === id) ?? [])
  if (!ids.length || markups.length !== ids.length) return null
  if (target.kind === 'markups')
    return markups.map((markup) => ({
      markup,
      held: (markup as { fields?: PdfFieldValues }).fields?.[fieldId],
    }))
  const [count] = markups
  if (count.kind !== 'measure-count' || !target.pointIndexes.length) return null
  return target.pointIndexes.map((pointIndex) => ({
    markup: count,
    part: { pointIndex },
    held: countItemGroupOf(count.geometry, pointIndex)?.fields?.[fieldId],
  }))
}

/**
 * What saving `target`'s value of `fieldId` to its condition would do, or null when it is not offered
 * (see the file's header). Reads only.
 */
export function saveToConditionPlan(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  target: PdfFieldTarget,
  fieldId: string,
): PdfSaveToConditionPlan | null {
  if (isMeasureFieldId(fieldId)) return null
  const field = fieldOf(document, fieldId)
  if (!field || field.readOnly || field.kind === 'rows') return null
  const readings = readingsOf(document, target, fieldId)
  if (!readings) return null
  const [first] = readings
  const value = first.held
  if (value === undefined || value === null) return null
  const key = fieldValueKey(value)
  const typeId = 'typeId' in first.markup ? first.markup.typeId : undefined
  const type = document.records.measurementTypes.find((each) => each.id === typeId)
  if (!type || isDefaultMeasurementType(type)) return null
  for (const { markup, part, held } of readings) {
    if (!isFieldObject(markup) || markup.locked || markup.typeId !== type.id) return null
    if (held === undefined || fieldValueKey(held) !== key) return null
    const resolved = fieldValue(document, markup, fieldId, part)
    // Varying across the object (VF9): the drawing reads it, whatever the object holds.
    if (resolved.origin !== 'item' && resolved.origin !== 'hand') return null
    const { below } = resolved
    if (below && STRONGER_LEVELS.has(below.origin) && fieldValueKey(below.value) !== key)
      return null
  }
  return {
    typeId: type.id,
    name: type.name,
    fieldId,
    value,
    others: othersChanging(document, target, type.id, fieldId, key),
    replacesFormula: type.fieldDefaults?.[fieldId]?.kind === 'formula',
  }
}

/** The condition's objects and items outside `target` that follow its default and would differ. */
function othersChanging(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  target: PdfFieldTarget,
  typeId: string,
  fieldId: string,
  key: string,
): number {
  const selectedObjects = new Set(target.kind === 'markups' ? target.ids : [])
  const selectedItems = new Set(target.kind === 'items' ? target.pointIndexes : [])
  const heldBy = target.kind === 'items' ? target.markupId : null
  let others = 0
  const read = (markup: PdfMarkup, part?: PdfFieldPart) => {
    const resolved = fieldValue(document, markup, fieldId, part)
    if (resolved.notUsed || STRONGER_LEVELS.has(resolved.origin) || resolved.origin === 'drawing')
      return
    if (fieldValueKey(resolved.value) !== key) others++
  }
  for (const markup of document.records.markups) {
    if (!isFieldObject(markup) || markup.typeId !== typeId || selectedObjects.has(markup.id))
      continue
    if (markup.kind !== 'measure-count') {
      read(markup)
      continue
    }
    markup.geometry.points.forEach((_, pointIndex) => {
      if (markup.id === heldBy && selectedItems.has(pointIndex)) return
      read(markup, { pointIndex })
    })
  }
  return others
}

/** What the action says before it runs; null: nothing to warn of, so it runs directly. */
export function saveToConditionWarning(
  plan: Pick<PdfSaveToConditionPlan, 'name' | 'others' | 'replacesFormula'>,
): string | null {
  const words = [
    ...(plan.others
      ? [
          `${plan.others} other ${plan.others === 1 ? 'item' : 'items'} of ${plan.name} in this PDF will change.`,
        ]
      : []),
    ...(plan.replacesFormula ? [`This replaces the formula on ${plan.name}.`] : []),
  ]
  return words.length ? words.join(' ') : null
}

/**
 * For each of `fieldIds` that `saveToConditionPlan` offers: sets the condition's default to the value
 * and clears it on `target`, all in one undo step. A field it does not offer is left as it is, so a
 * paste's several fields can be passed whole. Refused when none is offered.
 */
export function saveToConditionMutation(
  target: PdfFieldTarget,
  fieldIds: readonly string[],
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    let saved = 0
    for (const fieldId of fieldIds) {
      const plan = saveToConditionPlan(candidate, target, fieldId)
      if (!plan) continue
      setFieldDefaultMutation({ typeId: plan.typeId }, fieldId, {
        kind: 'constant',
        value: structuredClone(plan.value),
      })(candidate, base)
      setFieldValuesMutation(target, { [fieldId]: null }, options)(candidate, base)
      saved++
    }
    if (!saved) refuse(SAVE_TO_CONDITION_REFUSED_MESSAGE)
  }
}
