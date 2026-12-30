/**
 * The PDF agent's field and choice references (stream K): the shared rule of
 * `src/agent/core/category-refs.ts` (by id, name or unique id prefix, an ambiguous one refused with
 * its candidates) over the project's fields (`records.fields`), Repeat and the measures, and over
 * the choices of a choice field. Every PDF tool that takes a field or a value of one reads it here,
 * and turns a tool's value into the field's (`pdfFieldValueOf`): a choice's spelling, a length in
 * real mm, yes/no.
 *
 * Replaces `./category-refs.ts` for the tools; that file resolves the quantity port's set ids
 * (now choice fields) for `takeoff-quantity-source.ts`.
 */
import { isOffsetField, isPlacementField } from '../../project-records/fixed-fields'
import { offsetFieldOf, placementFieldOf } from '../model/condition-inputs'
import {
  FIXED_INPUT_IDS,
  FIXED_INPUT_NAMES,
  type FixedInputKey,
  OLD_DEPTH_NAME,
} from '../../project-records/fixed-fields'
import {
  ambiguousCategoryRef,
  type CategoryRefRefusal,
  isCategoryRefRefusal,
  lookupCategoryRef,
} from '../../agent/core/category-refs'
import { newPdfId, type PdfDocument } from '../model/document'
import { edgeTagLengths, type PdfEdgeLengths } from '../takeoff/edge-lengths'
import { round } from './define'
import { categoryKey } from '../model/zone'
import {
  edgeLengthFieldId,
  isFieldNames,
  isFieldRowsValue,
  isMeasureFieldId,
  MEASURE_FIELD_IDS,
  MEASURE_FIELD_NAMES,
  type PdfField,
  type PdfFieldChoice,
  type PdfFieldDefaults,
  type PdfFieldPlaceValue,
  type PdfFieldPlaceValues,
  type PdfFieldRow,
  type PdfFieldValue,
  type PdfFieldValues,
  type PdfRowsVariable,
  REPEAT_FIELD,
  REPEAT_FIELD_ID,
} from '../model/field'
import {
  ROWS_QTY_NAME,
  rowsChoiceNamed,
  rowsTotalDefinition,
  rowsTotalOfFieldId,
  rowsVariableNamed,
  rowsVariablesOf,
} from '../model/rows-field'

export { isCategoryRefRefusal as isFieldRefRefusal }
export type FieldRefRefusal = CategoryRefRefusal

/** What a refusal says when the project has no field by that name: the tool that makes one. */
export const NO_FIELD_HINT = 'add one with manage_takeoff_fields add_field'

/** The measures as built-in, read-only fields (F3): their fixed ids and names, kind number. */
export const MEASURE_FIELDS: readonly PdfField[] = Object.freeze(
  (Object.keys(MEASURE_FIELD_IDS) as (keyof typeof MEASURE_FIELD_IDS)[]).map(
    (key, index): PdfField =>
      Object.freeze({
        id: MEASURE_FIELD_IDS[key],
        name: MEASURE_FIELD_NAMES[key],
        kind: 'number',
        order: -100 + index,
      }),
  ),
)

/** The project's fields in list order (`PdfField.order`); none before stream B's upgrade. */
export const projectFieldsOf = (document: Pick<PdfDocument, 'records'>): PdfField[] =>
  [...(document.records.fields ?? [])].sort((a, b) => a.order - b.order)

/** Every field a reference may name: the project's, Repeat, then the measures (read-only). */
const referable = (document: Pick<PdfDocument, 'records'>): readonly PdfField[] => [
  ...projectFieldsOf(document),
  // TP1: they always exist, and join the list when a write first sets them.
  ...(document.records.fields?.some(isPlacementField)
    ? []
    : [placementFieldOf(document.records.fields)]),
  ...(document.records.fields?.some(isOffsetField) ? [] : [offsetFieldOf(document.records.fields)]),
  REPEAT_FIELD,
  ...MEASURE_FIELDS,
]

/**
 * The field of `document` that `ref` names (id, name or id prefix; Repeat and the measures by
 * their names), or the refusal. `writable` refuses the measures (F3: the drawing is their one
 * source).
 */
export function pdfFieldOf(
  document: Pick<PdfDocument, 'records'>,
  ref: string,
  options: { writable?: boolean } = {},
): PdfField | FieldRefRefusal {
  const fields = referable(document)
  const found = lookupCategoryRef(fields, ref)
  if ('ambiguous' in found) return { refusal: ambiguousCategoryRef(ref, found.ambiguous, 'fields') }
  if ('missing' in found) {
    const names = projectFieldsOf(document).map((field) => field.name)
    return {
      refusal: `There is no field "${ref}"${names.length ? ` (fields: ${names.join(', ')}, Repeat)` : `; ${NO_FIELD_HINT}`}.`,
    }
  }
  if (options.writable && isMeasureFieldId(found.found.id))
    return {
      refusal: `${found.found.name} is a measure: the drawing gives it and it cannot be set. Define a field whose default is the formula [${found.found.name}] to override it.`,
    }
  return found.found
}

/** The name of field `fieldId` (a gone field reads as its id). */
export function fieldNameOf(document: Pick<PdfDocument, 'records'>, fieldId: string): string {
  const named = referable(document).find((field) => field.id === fieldId)?.name
  if (named) return named
  // OP12: a Rows field's total is a measure of its own, `Field · Variable`.
  const total = rowsTotalOfFieldId(fieldId)
  const rows = total && document.records.fields?.find((field) => field.id === total.fieldId)
  return (total && rows && rowsTotalDefinition(rows, total.variableId)?.name) || fieldId
}

/** `values` (by field id) keyed by field name, as the tools return them. */
export function namedFieldValues(
  document: Pick<PdfDocument, 'records'>,
  values: Readonly<PdfFieldPlaceValues>,
): Record<string, PdfFieldPlaceValue> {
  return Object.fromEntries(
    Object.entries(values).map(([id, value]) => [fieldNameOf(document, id), value]),
  )
}

/**
 * The choice name `ref` stands for in choice field `field`: an existing choice's spelling (by id,
 * name or id prefix), else `ref` trimmed (a new choice, F16); the refusal when ambiguous.
 */
export function pdfFieldChoiceName(field: PdfField, ref: string): string | FieldRefRefusal {
  const choices: readonly PdfFieldChoice[] = field.choices ?? []
  const found = lookupCategoryRef(choices, ref)
  if ('found' in found) return found.found.name
  if ('ambiguous' in found)
    return { refusal: ambiguousCategoryRef(ref, found.ambiguous, `values of ${field.name}`) }
  return ref.trim()
}

/**
 * A row as a tool takes it (OP20, OP23): each variable by name or id, its value as a field's, and
 * `Qty`; `id` keeps a row a tool read earlier.
 */
export type AgentRowInput = Readonly<Record<string, number | string | boolean | null>>

/** A value as a tool takes it: a number (a length in real mm), a choice by name or id, yes/no, several choices, a Rows field's rows. */
export type AgentFieldInput =
  | number
  | string
  | boolean
  | readonly string[]
  | readonly AgentRowInput[]

const isRowInput = (entry: unknown): entry is AgentRowInput =>
  typeof entry === 'object' && entry !== null && !Array.isArray(entry)

/**
 * `input` as rows of Rows field `field`, or the refusal, naming what is wrong: a variable it does not
 * have, one that is read-only (its default is all that counts, F23), a value of the wrong kind, a
 * choice its variable does not have (a row adds none), a Qty that is no whole number of 1 or more
 * (OP46). `newId`: a row given no id. An empty list says "no rows" (OP33).
 */
export function pdfFieldRowsOf(
  field: PdfField,
  input: unknown,
  newId: () => string = newPdfId,
): PdfFieldRow[] | FieldRefRefusal {
  if (!Array.isArray(input) || !input.every(isRowInput))
    return {
      refusal: `${field.name} holds rows: give a list of rows, each { ${ROWS_QTY_NAME}, variable: value }.`,
    }
  const ids = new Set<string>()
  const variables = rowsVariablesOf(field)
  const rows: PdfFieldRow[] = []
  for (const [at, entry] of input.entries()) {
    const where = `Row ${at + 1} of ${field.name}`
    const values: PdfFieldValues = {}
    let id: string | undefined
    for (const [ref, raw] of Object.entries(entry)) {
      if (ref === 'id') {
        if (typeof raw !== 'string' || !raw || ids.has(raw))
          return { refusal: `${where} needs an id of its own.` }
        id = raw
        continue
      }
      if (raw === null) continue
      if (ref.trim().toLowerCase() === ROWS_QTY_NAME.toLowerCase()) {
        if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1)
          return { refusal: `${where}: ${ROWS_QTY_NAME} is a whole number of 1 or more.` }
        values[REPEAT_FIELD_ID] = raw
        continue
      }
      const variable =
        variables.find((each) => each.id === ref) ?? rowsVariableNamed<PdfRowsVariable>(field, ref)
      if (!variable)
        return {
          refusal: `${where}: ${field.name} has no variable "${ref}". It has ${[ROWS_QTY_NAME, ...variables.map((each) => each.name)].join(', ')}.`,
        }
      if (variable.readOnly)
        return {
          refusal: `${where}: ${variable.name} is read-only: its value comes from its default.`,
        }
      switch (variable.kind) {
        case 'number':
        case 'length':
          if (typeof raw !== 'number' || !Number.isFinite(raw))
            return {
              refusal: `${where}: ${variable.name} needs ${variable.kind === 'length' ? 'a length in real mm' : 'a number'}.`,
            }
          values[variable.id] = raw
          break
        case 'boolean':
          if (typeof raw !== 'boolean')
            return { refusal: `${where}: ${variable.name} needs true or false.` }
          values[variable.id] = raw
          break
        case 'choice': {
          const choice =
            typeof raw === 'string'
              ? (variable.choices?.find((each) => each.id === raw) ??
                rowsChoiceNamed(variable, raw))
              : undefined
          if (!choice)
            return {
              refusal: `${where}: ${variable.name} has no choice "${String(raw)}". It has ${(variable.choices ?? []).map((each) => each.name).join(', ') || 'none'}.`,
            }
          values[variable.id] = choice.name
          break
        }
      }
    }
    const rowId = id ?? newId()
    ids.add(rowId)
    rows.push({ id: rowId, values })
  }
  return rows
}

/**
 * A row as the tools answer it, by names: `id`, `Qty` where the row holds one, and each value it
 * holds itself; what a choice brings or a default gives is left for `get_takeoff` to read.
 */
export function namedFieldRow(field: PdfField, row: PdfFieldRow): Record<string, unknown> {
  const out: Record<string, unknown> = { id: row.id }
  for (const [id, value] of Object.entries(row.values))
    out[
      id === REPEAT_FIELD_ID
        ? ROWS_QTY_NAME
        : (rowsVariablesOf(field).find((variable) => variable.id === id)?.name ?? id)
    ] = value
  return out
}

/** A value of `fieldId` as the tools answer it: rows by names (`namedFieldRow`), any other as it is. */
export function namedFieldValue(
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
  value: PdfFieldValue | null,
): PdfFieldValue | null | Record<string, unknown>[] {
  const field = document.records.fields?.find((each) => each.id === fieldId)
  return field?.kind === 'rows' && isFieldRowsValue(value)
    ? value.map((row) => namedFieldRow(field, row))
    : value
}

/**
 * `input` as a value of `field`: a choice's name (several for a field with `several`), a number
 * (a length in real mm), yes/no; the refusal when it is of the wrong kind. Choices not yet in the
 * field are named as given (the write adds them, F16).
 */
export function pdfFieldValueOf(
  field: PdfField,
  input: AgentFieldInput,
): PdfFieldValue | FieldRefRefusal {
  const wrong = (what: string): FieldRefRefusal => ({
    refusal: `${field.name} is a ${field.kind === 'boolean' ? 'yes/no' : field.kind} field; give ${what}.`,
  })
  switch (field.kind) {
    case 'rows':
      return pdfFieldRowsOf(field, input)
    case 'number':
    case 'length':
      if (typeof input !== 'number' || !Number.isFinite(input))
        return wrong(field.kind === 'length' ? 'a length in real mm' : 'a number')
      return input
    case 'boolean':
      return typeof input === 'boolean' ? input : wrong('true or false')
    case 'choice': {
      const refs = typeof input === 'string' ? [input] : isFieldNames(input) ? input : null
      if (!refs) return wrong('a value by name or id')
      if (refs.length > 1 && !field.several)
        return { refusal: `${field.name} takes one value, not ${refs.length}.` }
      const names: string[] = []
      for (const ref of refs) {
        const name = pdfFieldChoiceName(field, ref)
        if (isCategoryRefRefusal(name)) return name
        if (!name) return wrong('a value that is not blank')
        names.push(name)
      }
      return field.several ? names : names[0]
    }
  }
}

/** The choice names `value` holds that `field` does not have yet (a write adds them first, F16). */
export function newChoiceNames(field: PdfField, value: PdfFieldValue | null): string[] {
  if (field.kind !== 'choice' || value === null) return []
  const have = new Set((field.choices ?? []).map((choice) => choice.name.trim().toLowerCase()))
  return [value]
    .flat()
    .filter((name): name is string => typeof name === 'string')
    .filter((name) => !have.has(name.trim().toLowerCase()))
}

/**
 * Defaults (a condition's or a family's, F4) by field name as the tools return them: a constant as
 * its value, a formula as `{ formula }`.
 */
export function namedFieldDefaults(
  document: Pick<PdfDocument, 'records'>,
  defaults: Readonly<PdfFieldDefaults> | undefined,
): Record<string, PdfFieldValue | { formula: string } | Record<string, unknown>[] | null> {
  return Object.fromEntries(
    Object.entries(defaults ?? {}).map(([id, value]) => [
      fieldNameOf(document, id),
      value.kind === 'constant'
        ? namedFieldValue(document, id, value.value)
        : { formula: value.text },
    ]),
  )
}

/** The fixed Thickness, Height, Deduct and Waste (M5): the field each became, by key. */
export type SizeFieldKey = FixedInputKey

/**
 * The field a fixed size became (the fixed inputs merge with a field of the same name): the one
 * with the fixed input's id (`input-height`), else the number or length field of that name;
 * undefined: none.
 */
export function sizeFieldOf(
  document: Pick<PdfDocument, 'records'>,
  key: SizeFieldKey,
): PdfField | undefined {
  const fields = projectFieldsOf(document)
  // A saved list may hold Thickness's field under its old name (PO13).
  const names = [FIXED_INPUT_NAMES[key], ...(key === 'depthMm' ? [OLD_DEPTH_NAME] : [])].map(
    (name) => name.toLowerCase(),
  )
  return (
    fields.find((field) => field.id === FIXED_INPUT_IDS[key]) ??
    names.flatMap((name) =>
      fields.filter(
        (field) =>
          field.name.trim().toLowerCase() === name &&
          (field.kind === 'number' || field.kind === 'length'),
      ),
    )[0]
  )
}

/**
 * Edge lengths by tag as the tools write them: the tags field's name, the choice, its length in mm,
 * and the measure's id that reads it (`edgeLengthFieldId`, `measure:edge-length:<field>:<choice>`)
 * where the choice is the field's.
 */
export function edgeTagLengthsOut(
  document: Pick<PdfDocument, 'records'>,
  lengths: PdfEdgeLengths,
): { field: string; value: string; measureId?: string; lengthMm: number }[] {
  return edgeTagLengths(document, lengths).map((tag) => {
    const field = document.records.fields?.find((entry) => entry.id === tag.setId)
    const choice = field?.choices?.find(
      (entry) => categoryKey(entry.name) === categoryKey(tag.value),
    )
    return {
      field: tag.setName,
      value: tag.value,
      ...(choice ? { measureId: edgeLengthFieldId(tag.setId, choice.id) } : {}),
      lengthMm: round(tag.lengthMm, 3),
    }
  })
}
