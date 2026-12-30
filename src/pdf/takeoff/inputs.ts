/**
 * Inputs per markup as pure queries: an object's inputs are the project fields it reaches, said in
 * the shape the agent and link layer read (`PdfConditionInputField`). This module answers:
 *
 * - an object's value of each, with where it comes from, by the one order (`fieldValue`): its items'
 *   (a piece of a count), its own, a zone, the condition, the family. A zone or category value
 *   reaches a variable only through a field of its name, on the Estimator's side (WB27);
 * - the fields a selection shares (the Inspector's Inputs rows);
 * - the measures an object's number, length and yes/no values give (`AgentTakeoffMeasure`, what a
 *   saved map of a bid still reads by name);
 * - drafts for the condition dialog's Inputs section (a new field's name, a change of kind).
 */
import { isFieldNames } from '../model/field'
import {
  AGENT_TAKEOFF_MEASURES,
  type AgentPartInputOrigin,
  type AgentTakeoffMeasure,
} from '../../agent/core/quantities'
import { isOwnInputOrigin } from '../../agent/core/value-order'
import { FIXED_INPUT_NAMES, OLD_DEPTH_NAME } from '../../project-records/fixed-fields'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import {
  conditionInputRefusal,
  type PdfConditionInputField,
  type PdfConditionInputKind,
  type PdfConditionInputValue,
  type PdfMeasurementType,
} from '../model/measurement-type'
import { isTakeoffKind } from '../model/takeoff'
import { isBuiltInFieldId, type PdfField, type PdfFieldOrigin } from '../model/field'
import { conditionFieldDefault, fieldValue } from './field-values'
import { fieldContextOf, fieldReachesMarkup, fieldsInContext, projectFieldsOf } from './field-list'

export {
  handRowPlaces,
  inputDefaultsFrom,
  inputValueOrigin,
  orderedInputValue,
  type OrderedValue,
  type ValuePlace,
} from '../../agent/core/value-order'

/** UI words of the input kinds (the condition dialog's Kind select, the agent's summaries). */
export const INPUT_KIND_NAMES: Readonly<Record<PdfConditionInputKind, string>> = Object.freeze({
  number: 'Number',
  length: 'Length',
  choice: 'Choice',
  boolean: 'Yes/no',
})

/** Where an object's input value comes from, by the one order. */
export type PdfInputOrigin = AgentPartInputOrigin

/** An object's value of one field of its condition. */
export interface PdfMarkupInput {
  field: PdfConditionInputField
  /** Null: neither the object nor the field gives one. */
  value: PdfConditionInputValue | null
  origin: PdfInputOrigin | null
}

const lower = (text: string) => text.trim().toLowerCase()

/** The condition of `markup` when it is a takeoff object. */
export function conditionOfMarkup(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
): PdfMeasurementType | undefined {
  if (!isTakeoffKind(markup.kind) || !('typeId' in markup)) return undefined
  return document.records.measurementTypes.find((type) => type.id === markup.typeId)
}

/**
 * takeoff-fields.md F2: the project field `ref` names for `markup`, by its id, else by its name
 * (trimmed, case ignored), among the fields that reach the object's family (U1). Measures and Repeat
 * are not inputs. The writers by input name (`setMarkupInputsMutation`, `setCountItemValuesMutation`)
 * resolve through this, so they write `fields` as every value by hand is held (schema 75).
 */
export function markupFieldOf(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  ref: string,
): PdfField | undefined {
  const fields = markupFieldsOf(document, markup)
  return (
    fields.find((field) => field.id === ref) ?? fields.find((f) => lower(f.name) === lower(ref))
  )
}

/** The project's fields that reach `markup`'s family (U1), in list order; measures and Repeat aside. */
export function markupFieldsOf(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
): PdfField[] {
  return projectFieldsOf(document).filter(
    (field) => !isBuiltInFieldId(field.id) && fieldReachesMarkup(document, markup, field.id),
  )
}

/**
 * The project fields `markup`'s context lists (U1, U3: its family, its drawing kind, objects), as
 * the Fields rows show them; measures and Repeat aside.
 */
export function markupFieldsInContext(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
): PdfField[] {
  return fieldsInContext(document, fieldContextOf(document, [markup], 'objects')).filter(
    (field) => !isBuiltInFieldId(field.id),
  )
}

/** A project field as an input field (choices by name), for the input refusals. */
export function fieldAsInput(field: PdfField): PdfConditionInputField {
  return {
    id: field.id,
    name: field.name,
    // A Rows field is no input: nothing of the old shape reads it (OP20).
    kind: field.kind === 'rows' ? 'number' : field.kind,
    ...(field.kind === 'choice'
      ? { choices: (field.choices ?? []).map((choice) => choice.name) }
      : {}),
  }
}

/**
 * Every input of `markup`'s condition with the object's value by the one order; empty for others.
 * The assembly's default is not here: pricing applies it to a variable that reads nothing.
 */
export function markupInputs(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
): PdfMarkupInput[] {
  const type = conditionOfMarkup(document, markup)
  if (!type) return []
  // Schema 75: the inputs are the project fields the object's context lists (its family, its
  // drawing kind) that its condition or family gives a constant default, or that give it a value
  // otherwise (by hand, an item, a zone, the field's own default); each read by the one order. A
  // formula default is a Formula's, not an input's (F4).
  if (!document.records.fields) return []
  const out: PdfMarkupInput[] = []
  for (const field of markupFieldsInContext(document, markup)) {
    const given = conditionFieldDefault(document, type.id, field.id)
    if (given?.default.kind === 'formula') continue
    const read = fieldInputValue(document, markup, field.id) ?? {
      value: null,
      origin: null,
    }
    if (!given && read.origin === null) continue
    out.push({ field: fieldAsInput(field), ...read })
  }
  return out
}

/** How a field's origin reads as an input's. */
const INPUT_ORIGINS: Readonly<Record<Exclude<PdfFieldOrigin, 'drawing'>, PdfInputOrigin>> = {
  item: 'item',
  hand: 'markup',
  zone: 'zone',
  view: 'zone',
  condition: 'default',
  family: 'family',
  default: 'default',
}

/**
 * takeoff-fields.md F5: the value of input `fieldId` by the resolver (`fieldValue`) when the
 * project's field list holds a field of that id (the upgrade keeps an input's id), so the Inputs
 * rows read the one order; undefined otherwise.
 */
function fieldInputValue(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  fieldId: string,
): Omit<PdfMarkupInput, 'field'> | undefined {
  if (!document.records.fields?.some((field) => field.id === fieldId)) return undefined
  const pages = 'pages' in document ? (document as Pick<PdfDocument, 'pages'>).pages : []
  const resolved = fieldValue({ records: document.records, pages }, markup, fieldId)
  if (resolved.notUsed || resolved.origin === null || resolved.origin === 'drawing')
    return { value: null, origin: null }
  const value = resolved.value
  return {
    value: isFieldNames(value) ? value.join(', ') : Array.isArray(value) ? null : value,
    origin: INPUT_ORIGINS[resolved.origin],
  }
}

/**
 * `measures` without a zone property a row's own input of the same name overrules: the row comes
 * first in the one order, for a Measure or a field that reads the name.
 */
export function measuresUnderRowInputs(
  measures: readonly AgentTakeoffMeasure[],
  inputs: readonly { name: string; origin: PdfMarkupInput['origin'] }[],
): AgentTakeoffMeasure[] {
  const own = new Set(
    inputs.filter((input) => isOwnInputOrigin(input.origin)).map((input) => lower(input.name)),
  )
  const builtIn = new Set(AGENT_TAKEOFF_MEASURES.map(lower))
  return measures.filter(
    (measure) => builtIn.has(lower(measure.name)) || !own.has(lower(measure.name)),
  )
}

/**
 * The fields every one of `markups` has as an input through its condition, in the first one's order;
 * empty unless each is a takeoff object.
 */
export function sharedInputFields(
  document: Pick<PdfDocument, 'records'>,
  markups: readonly PdfMarkup[],
): PdfConditionInputField[] {
  if (!markups.length) return []
  if (!markups.every((markup) => conditionOfMarkup(document, markup))) return []
  // Schema 75: one project field is one row over every object that has it as an input (F2).
  const [first, ...rest] = markups.map((markup) =>
    markupInputs(document, markup).map((input) => input.field),
  )
  return first.filter((field) =>
    rest.every((fields) => fields.some((other) => other.id === field.id)),
  )
}

/** The measure kind a field's value gives (`AgentTakeoffMeasure.quantity`); null for a choice. */
export function inputMeasureQuantity(
  kind: PdfConditionInputKind,
): AgentTakeoffMeasure['quantity'] | null {
  return kind === 'length' ? 'length' : kind === 'choice' ? null : 'number'
}

/**
 * The measures a part's number, length and yes/no values give (yes 1, no 0), by the field's name: a
 * saved map of a bid (`ConditionLink.map`, a source's) may name one. A name a built-in measure or
 * `taken` has is left out (the measure keeps its name); a choice gives none.
 */
export function fieldValueMeasures(
  values: readonly { name: string; kind: PdfConditionInputKind; value: unknown }[],
  taken: readonly string[] = [],
): AgentTakeoffMeasure[] {
  // Thickness is a measure only where its size has a value, so a saved field of the name keeps its
  // own; a saved field still called Depth is that size, and stays no measure of its own (PO13).
  const used = new Set(
    [
      ...AGENT_TAKEOFF_MEASURES.filter((name) => name !== FIXED_INPUT_NAMES.depthMm),
      OLD_DEPTH_NAME,
      ...taken,
    ].map(lower),
  )
  const out: AgentTakeoffMeasure[] = []
  for (const { name, kind, value } of values) {
    const quantity = inputMeasureQuantity(kind)
    if (!quantity || used.has(lower(name))) continue
    used.add(lower(name))
    out.push({
      name,
      quantity,
      value:
        typeof value === 'boolean' ? (value ? 1 : 0) : typeof value === 'number' ? value : null,
    })
  }
  return out
}

/** Why `name` cannot name an input of `fields` (other than the one at `except`); null when it can. */
export function inputNameRefusal(
  fields: readonly Pick<PdfConditionInputField, 'name'>[],
  name: string,
  except?: number,
): string | null {
  const key = lower(name)
  if (!key) return 'An input needs a name.'
  if (AGENT_TAKEOFF_MEASURES.some((measure) => lower(measure) === key))
    return `“${name.trim()}” is already a measure of every object; name the input otherwise.`
  if (fields.some((field, at) => at !== except && lower(field.name) === key))
    return `The condition already has an input “${name.trim()}”.`
  return null
}

/** "Input <n>" with the first `n` no field of `fields` is named yet. */
export function newInputName(fields: readonly Pick<PdfConditionInputField, 'name'>[]): string {
  const names = new Set(fields.map((field) => lower(field.name)))
  let n = fields.length + 1
  while (names.has(`input ${n}`)) n++
  return `Input ${n}`
}

/** `field` as kind `kind`: a choice gets choices (its own, else "Choice 1"); a default the new kind cannot hold is dropped. */
export function inputFieldWithKind(
  field: PdfConditionInputField,
  kind: PdfConditionInputKind,
): PdfConditionInputField {
  const { choices: _choices, default: value, ...rest } = field
  const next: PdfConditionInputField = { ...rest, kind }
  if (kind === 'choice') next.choices = field.choices?.length ? [...field.choices] : ['Choice 1']
  if (value !== undefined && !conditionInputRefusal(next, value)) next.default = value
  return next
}

/** `field` with choices `choices` (trimmed, blank and repeated ones dropped); a default no longer offered is dropped. */
export function inputFieldWithChoices(
  field: PdfConditionInputField,
  choices: readonly string[],
): PdfConditionInputField | string {
  const kept = [...new Set(choices.map((choice) => choice.trim()).filter(Boolean))]
  if (!kept.length) return `${field.name} needs at least one choice.`
  const { default: value, ...rest } = field
  const next: PdfConditionInputField = { ...rest, choices: kept }
  if (typeof value === 'string' && kept.includes(value)) next.default = value
  return next
}
