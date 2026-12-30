/**
 * Inputs per markup as a command: a takeoff object's own values of its condition's input fields
 * (the Inspector's Inputs section, `set_markup_properties { inputs }`), one atomic `PdfHistory`
 * command (one undo step). A field is named by its id or its name, so one write reaches objects of
 * several conditions that share an input ("Mix" on Columns and on Walls); `null` resets the object
 * to the field's default. The fields themselves are project fields; values of fields gone, or that
 * a field's kind or choices no longer hold, are dropped by the reconcile step
 * (`keepFieldReferences`).
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { hostRefusal } from '../model/condition-family'
import { conditionInputRefusal, type PdfConditionInputValue } from '../model/measurement-type'
import { isTakeoffKind } from '../model/takeoff'
import { conditionOfMarkup, fieldAsInput, markupFieldOf, markupFieldsOf } from '../takeoff/inputs'
import {
  type MarkupCommandOptions,
  markupCommandTime,
  refuse,
  refuseLocked,
  renormalizeLinearSegments,
} from './markups'

export const INPUT_NOTHING_MESSAGE = 'Select takeoff objects to give them input values.'
export const INPUT_NOT_TAKEOFF_MESSAGE =
  'Only Linear, Area, Perimeter and Count objects take input values.'
export const inputMissingMessage = (condition: string, ref: string, fields: readonly string[]) =>
  `The condition “${condition}” has no input “${ref}”${fields.length ? ` (it has ${fields.join(', ')})` : '; add one in its Inputs section'}.`

const isTakeoffObject = (markup: PdfMarkup): markup is PdfMeasurementMarkup =>
  isTakeoffKind(markup.kind) && 'typeId' in markup

/**
 * Sets input values of takeoff objects `ids`: `values` maps a field (id or name) to the object's
 * own value, or to `null` to take the field's default again. Refuses no object, another kind, a
 * locked one, a field an object's condition lacks and a value its field cannot hold.
 */
export function setMarkupInputsMutation(
  ids: readonly string[],
  values: Readonly<Record<string, PdfConditionInputValue | null>>,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const wanted = new Set(ids)
    const markups = candidate.records.markups.filter((markup) => wanted.has(markup.id))
    if (!markups.length) refuse(INPUT_NOTHING_MESSAGE)
    if (markups.length !== wanted.size) refuse('A markup no longer exists.')
    if (!markups.every(isTakeoffObject)) refuse(INPUT_NOT_TAKEOFF_MESSAGE)
    refuseLocked(markups)
    if (!Object.keys(values).length) refuse('Name an input to set.')
    const now = markupCommandTime(options)
    for (const markup of markups as PdfMeasurementMarkup[]) {
      const type = conditionOfMarkup(candidate, markup)
      // Schema 75: an input is a project field reaching the object's family, and the object's value
      // is held in its `fields`.
      const next = { ...(markup.fields ?? {}) }
      for (const [ref, value] of Object.entries(values)) {
        const field = markupFieldOf(candidate, markup, ref)
        if (!field)
          refuse(
            inputMissingMessage(
              type?.name ?? markup.typeId,
              ref,
              markupFieldsOf(candidate, markup).map((entry) => entry.name),
            ),
          )
        if (value === null) {
          delete next[field.id]
          continue
        }
        const refusal = conditionInputRefusal(fieldAsInput(field), value)
        if (refusal) refuse(refusal)
        next[field.id] = value
      }
      if (JSON.stringify(next) === JSON.stringify(markup.fields ?? {})) continue
      if (Object.keys(next).length) markup.fields = next
      else delete markup.fields
      markup.modifiedAt = now
      renormalizeLinearSegments(candidate, markup)
    }
  }
}

/**
 * Takeoff objects `ids` belong to condition `hostId` over their condition's choice: so one blockout
 * condition serves every thickness. Null takes the condition's again. Refuses an object whose
 * condition belongs to none: nothing would read its choice.
 */
export function setMarkupHostMutation(
  ids: readonly string[],
  hostId: string | null,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const wanted = new Set(ids)
    const markups = candidate.records.markups.filter((markup) => wanted.has(markup.id))
    if (!markups.length) refuse(INPUT_NOTHING_MESSAGE)
    if (markups.length !== wanted.size) refuse('A markup no longer exists.')
    if (!markups.every(isTakeoffObject)) refuse(INPUT_NOT_TAKEOFF_MESSAGE)
    refuseLocked(markups)
    const types = candidate.records.measurementTypes
    const now = markupCommandTime(options)
    for (const markup of markups as PdfMeasurementMarkup[]) {
      const type = conditionOfMarkup(candidate, markup)
      if (!type?.hostConditionId)
        refuse('Give the object’s condition a host first: only then can one object name another.')
      if (hostId) {
        const refusal = hostRefusal(types, type, hostId)
        if (refusal) refuse(refusal)
      }
      if ((markup.hostConditionId ?? null) === hostId) continue
      if (hostId && hostId !== type.hostConditionId) markup.hostConditionId = hostId
      else delete markup.hostConditionId
      markup.modifiedAt = now
    }
  }
}
