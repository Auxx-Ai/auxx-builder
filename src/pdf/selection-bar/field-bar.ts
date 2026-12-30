/**
 * The selection bar's fields of takeoff objects (mockup `takeoff-fields.html`, the bar): the
 * **Fields** chip over every choice and yes/no field that applies, a number row per field the
 * conditions mark for the bar, and, while drilled into a count's items or an object's edges, the
 * breadcrumb ("Columns 600×600 › Item 3 of 12") with the chip and rows editing the item or the edge
 * (F10, F17).
 *
 * One rows model with the Inspector and the Fields card: stream D's `fieldRowsForSelection`
 * (`../inspector/field-rows.ts`) gives the target, the rows with their values, dots and
 * descriptions, and the place line; the bar draws them its way and writes through the same
 * `fieldRowWriteMutation` and `fieldRowResetMutation` (values by hand, `setFieldValueMutation`),
 * one undo step each. Each row hands on the model's source mark and chain (F26, F27, F29).
 */
import { fieldBarMeasured } from '../takeoff/field-units'
import { clearVaryingMutation, setVaryingValueMutation } from '../commands/varying-fields'
import { fieldAllowsNegative, isViewingField } from '../../project-records/fixed-fields'
import type { HistoryMutation } from '../../shell/history/document-history'
import type { PdfDocument } from '../model/document'
import type { PdfEdgeRef } from '../model/edge-tags'
import { fieldReadOnlyMessage, REPEAT_FIELD_ID } from '../model/field'
import type { PdfMarkup } from '../model/markup'
import { isTakeoffKind } from '../model/takeoff'
import {
  choiceRowValue,
  fieldRowResetMutation,
  fieldRowsForSelection,
  fieldRowsLength,
  fieldRowWriteMutation,
  type PdfFieldRow,
  type PdfFieldRows,
} from '../inspector/field-rows'
import {
  FIELD_RESET_VALUE,
  FIELD_VARIES_VALUE,
  type PdfFieldChipRow,
  type PdfToolStatusField,
  readFieldChipValue,
} from '../tools/common'
import {
  chipNameValue,
  choiceSwatch,
  conditionBarFieldIds,
  FIELD_NO,
  FIELD_YES,
  fieldNumberRefusal,
  fieldsChipSource,
  fieldsChipSummary,
  isChipField,
  isNumberRowField,
  readOnlyChipOptions,
} from './field-chip'

/** The field names of the selection bar's Fields chip, its number rows and its breadcrumb. */
export const MEASUREMENT_FIELDS_FIELD = 'measurement.fields'
export const MEASUREMENT_FIELD_ROW_PREFIX = 'measurement.field:'
export const MEASUREMENT_FIELD_CRUMB = 'measurement.fieldCrumb'
export const MEASUREMENT_FIELD_ROWS_PREFIX = 'measurement.fieldRows:'

/** Where the selection bar is drilled in: the picked count items, or the picked edges. */
export interface PdfFieldBarDrill {
  countItemPicks?: readonly number[]
  edges?: readonly PdfEdgeRef[]
}

/** The swatch of a yes/no value. */
const PLAIN_SWATCH = '#888888'

/** The rows the bar's fields show and write: D's model of the selection (null: not takeoff). */
export const fieldBarRows = (
  document: PdfDocument,
  markups: readonly PdfMarkup[],
  drill: PdfFieldBarDrill = {},
): PdfFieldRows | null =>
  fieldRowsForSelection(document, markups, drill.countItemPicks ?? null, drill.edges ?? null)

/** What a drilled-in target edits, for `/` ("this item", "these 3 edges"); none for objects. */
export function fieldBarScopeText(rows: Pick<PdfFieldRows, 'target'>): string | undefined {
  const { target } = rows
  if (target.kind === 'items')
    return target.pointIndexes.length === 1
      ? 'this item'
      : `these ${target.pointIndexes.length} items`
  if (target.kind === 'edges')
    return target.edges.length === 1 ? 'this edge' : `these ${target.edges.length} edges`
  return undefined
}

/**
 * The breadcrumb of a drilled-in target from D's place line ("Item 3 of 12 · Columns 600×600"):
 * the object first, then the item or the edge. None for objects.
 */
export function fieldBarCrumb(
  rows: Pick<PdfFieldRows, 'target' | 'place'>,
): { parent: string; part: string } | null {
  if (rows.target.kind === 'markups') return null
  const at = rows.place.indexOf(' · ')
  return at < 0
    ? { parent: '', part: rows.place }
    : { parent: rows.place.slice(at + 3), part: rows.place.slice(0, at) }
}

/** The origin a picker row shows beside a value in force ("by hand", "zone Podium"). */
function rowFrom(row: PdfFieldRow, target: PdfFieldRows['target']): string | undefined {
  if (row.own === 'all')
    return target.kind === 'markups'
      ? 'by hand'
      : `this ${target.kind === 'items' ? 'item' : 'edge'}`
  if (row.own !== 'none' || row.state.mixed) return undefined
  const [origin] = row.description.split(' · ')
  const text = (origin ?? '').replace(/^From\s+/i, '')
  return text ? text[0]!.toLowerCase() + text.slice(1) : undefined
}

/** A choice or yes/no row of D's model as a heading of the Fields chip. */
function chipRowOf(row: PdfFieldRow, rows: PdfFieldRows): PdfFieldChipRow {
  const { field } = row
  const { target } = rows
  const from = rowFrom(row, target)
  const chosen =
    field.kind === 'boolean'
      ? row.state.mixed
        ? [FIELD_YES, FIELD_NO].map((name) => ({ name, on: 'some' as const }))
        : typeof row.state.value === 'boolean'
          ? [{ name: row.state.value ? FIELD_YES : FIELD_NO, ...(from ? { from } : {}) }]
          : []
      : row.chosen.map((value) => ({
          name: value.name,
          ...(value.on === 'some' ? { on: 'some' as const } : from ? { from } : {}),
        }))
  const options =
    field.kind === 'boolean'
      ? [FIELD_YES, FIELD_NO].map((name) => ({ value: name, label: name, color: PLAIN_SWATCH }))
      : row.choices.map((choice) => ({
          value: choice.name,
          label: choice.name,
          color: choiceSwatch(field, choice),
        }))
  return {
    id: field.id,
    name: field.name,
    ...(field.several ? { several: field.several } : {}),
    chosen,
    own: row.own,
    origin: row.description,
    source: row.source,
    chain: (actions) => rows.chain(row, actions),
    options: row.readOnly ? readOnlyChipOptions(options, chosen) : options,
    ...(row.readOnly ? { readOnly: true } : {}),
    ...(field.kind === 'boolean' || row.readOnly ? { fixed: true } : {}),
  }
}

/** Why a number row takes no value here. */
const readOnlyReason = (row: PdfFieldRow): string =>
  row.field.readOnly ? fieldReadOnlyMessage(row.field.name) : row.description.split(' · ').at(-1)!

/**
 * Whether a number or length row shows in the bar: the conditions mark it (`conditionBarFieldIds`),
 * a reading holds it at this level (the dot), on edges every one that is typed (not read only), and
 * Repeat while it is not ×1.
 */
function showsInBar(row: PdfFieldRow, rows: PdfFieldRows, marked: ReadonlySet<string>): boolean {
  if (marked.has(row.field.id) || row.own !== 'none') return true
  if (rows.target.kind === 'edges') return !row.readOnly
  return row.field.id === REPEAT_FIELD_ID && (row.state.mixed || row.state.value !== 1)
}

/**
 * The bar's fields of takeoff objects: the breadcrumb while drilled in, the Fields chip, then the
 * number rows; none unless every one is a takeoff object.
 */
export function fieldBarStatusFields(
  document: PdfDocument,
  markups: readonly PdfMarkup[],
  drill: PdfFieldBarDrill,
  disabled: boolean,
): PdfToolStatusField[] {
  const rows = fieldBarRows(document, markups, drill)
  if (!rows) {
    // Takeoff objects with no field yet still have the chip: its list says so and makes one.
    return markups.length && markups.every((markup) => isTakeoffKind(markup.kind))
      ? [
          {
            kind: 'fields',
            field: MEASUREMENT_FIELDS_FIELD,
            label: 'Fields',
            summary: 'Fields',
            own: 'none',
            rows: [],
            familyIds: [],
            disabled,
          },
        ]
      : []
  }
  const locked = disabled || rows.locked
  const scope = fieldBarScopeText(rows)
  const out: PdfToolStatusField[] = []
  const crumb = fieldBarCrumb(rows)
  if (crumb) out.push({ kind: 'field-crumb', field: MEASUREMENT_FIELD_CRUMB, ...crumb })
  // TP7: Viewing's rows are the Inspector's and the dialog's; the bar's chip stays as it was.
  const chipRows = rows.rows.filter(
    (row) => row.group !== 'measure' && isChipField(row.field) && !isViewingField(row.field),
  )
  const chip = chipRows.map((row) => chipRowOf(row, rows))
  out.push({
    kind: 'fields',
    field: MEASUREMENT_FIELDS_FIELD,
    label: 'Fields',
    summary: fieldsChipSummary(chip),
    own: chip.some((row) => row.own === 'all')
      ? 'all'
      : chip.some((row) => row.own === 'some')
        ? 'some'
        : 'none',
    rows: chip,
    source: fieldsChipSource(chip),
    familyIds: rows.context.familyIds,
    ...(scope ? { scope } : {}),
    ...(locked ? { disabled: true } : {}),
  })
  const marked = new Set(
    rows.target.kind === 'edges'
      ? []
      : markups.flatMap((markup) =>
          conditionBarFieldIds(document, 'typeId' in markup ? markup.typeId : undefined),
        ),
  )
  const preferences = fieldRowsLength(document, rows)
  for (const row of rows.rows) {
    if (row.group !== 'value' || !isNumberRowField(row.field)) continue
    if (!showsInBar(row, rows, marked)) continue
    const value = row.state.mixed ? null : row.state.value
    const measured = fieldBarMeasured(row.shown, rows.format)
    out.push({
      kind: 'field-number',
      field: `${MEASUREMENT_FIELD_ROW_PREFIX}${row.field.id}`,
      fieldId: row.field.id,
      label: row.field.name,
      numberKind: row.shown?.kind === 'length' ? 'length' : 'number',
      value: typeof value === 'number' ? value : null,
      ...(row.state.mixed ? { mixed: true } : {}),
      ...(row.shown?.kind === 'length' ? { preferences } : {}),
      ...(row.field.unit ? { unit: row.field.unit } : {}),
      ...(measured ? { measured } : {}),
      ...(row.field.id === REPEAT_FIELD_ID ? { repeat: true } : {}),
      ...(fieldAllowsNegative(row.field) ? { allowNegative: true } : {}),
      own: row.own,
      origin: row.description,
      source: row.source,
      chain: (actions) => rows.chain(row, actions),
      ...(scope ? { scope } : {}),
      ...(row.readOnly ? { disabledReason: readOnlyReason(row) } : {}),
      ...(locked ? { disabled: true } : {}),
      ...(row.varies ? { varies: row.varies } : {}),
    })
  }
  // Takeoff-opening-rows.md, "Where it shows": each Rows field, opening its table.
  for (const table of rows.rowsTables ?? [])
    out.push({
      kind: 'field-rows',
      field: `${MEASUREMENT_FIELD_ROWS_PREFIX}${table.field.id}`,
      label: table.field.name,
      table,
      ...(disabled ? { disabled: true } : {}),
    })
  return out
}

/**
 * The command of a change of the bar's Fields chip or a number row, or null when `name` is neither
 * or the value is refused. One value sets the whole target, Clear and Reset go one level down
 * (F5); a value of several (F11) is added to or taken off the values in force (`choiceRowValue`).
 */
export function fieldBarWrite(
  document: PdfDocument,
  markups: readonly PdfMarkup[],
  drill: PdfFieldBarDrill,
  name: string | null,
  value: number | string | boolean,
): HistoryMutation<PdfDocument> | null {
  const isChip = name === MEASUREMENT_FIELDS_FIELD
  if (!isChip && !name?.startsWith(MEASUREMENT_FIELD_ROW_PREFIX)) return null
  const rows = fieldBarRows(document, markups, drill)
  if (!rows || rows.locked) return null
  if (isChip) {
    const change = readFieldChipValue(value)
    const row = change && rows.rows.find((each) => each.field.id === change.fieldId)
    if (!change || !row || row.readOnly || !isChipField(row.field)) return null
    if (change.op === 'clear' || (change.op === 'set' && !change.name.trim()))
      return fieldRowResetMutation(rows, row.field.id)
    if (row.field.kind === 'boolean')
      return fieldRowWriteMutation(rows, row.field.id, chipNameValue(row.field, change.name))
    return fieldRowWriteMutation(
      rows,
      row.field.id,
      change.op === 'set'
        ? row.field.several
          ? [change.name.trim()]
          : change.name.trim()
        : choiceRowValue(row, change.name, change.op === 'add'),
    )
  }
  const fieldId = name!.slice(MEASUREMENT_FIELD_ROW_PREFIX.length)
  const row = rows.rows.find((each) => each.field.id === fieldId)
  if (value === FIELD_VARIES_VALUE && row?.varies)
    return row.varies.on
      ? clearVaryingMutation({ markupId: row.varies.markupId, fieldId })
      : setVaryingValueMutation({ markupId: row.varies.markupId, fieldId, points: [] }, null)
  if (!row || row.readOnly || row.group !== 'value' || !isNumberRowField(row.field)) return null
  if (value === FIELD_RESET_VALUE) return fieldRowResetMutation(rows, fieldId)
  const number = typeof value === 'number' ? value : Number(String(value).trim())
  const refusal = fieldNumberRefusal(
    {
      label: row.field.name,
      numberKind: row.field.kind === 'length' ? 'length' : 'number',
      ...(fieldId === REPEAT_FIELD_ID ? { repeat: true } : {}),
      ...(fieldAllowsNegative(row.field) ? { allowNegative: true } : {}),
    },
    number,
  )
  return refusal ? null : fieldRowWriteMutation(rows, fieldId, number)
}
