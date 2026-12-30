/**
 * What shows a Rows field reads of an object: the rows it takes and from where, each row's cells
 * with their origin, and its totals. Pure, for the Inspector, the condition dialog, the action bar,
 * the workbook and the agent tools; no surface here.
 *
 * - A **cell** says where its value came from: `typed` in the row, `brought` by a choice or `default`.
 *   `muted` is a value the row does not hold itself; `overtyped` is one typed over what a choice or a
 *   default gives, which `below` shows and clearing goes back to.
 * - **`shown`** is what the cell reads (OP43): value × Qty with Total on, else the row's own.
 * - A **total** is the part's: the object's × its share (OP11).
 */
import type { PdfDocument } from '../model/document'
import {
  type PdfField,
  type PdfFieldOrigin,
  type PdfFieldPart,
  type PdfFieldRow,
  type PdfFieldValue,
  type PdfRowsVariable,
} from '../model/field'
import type { PdfMarkup } from '../model/markup'
import { rowsTotalFieldId, rowsTotalsOfField, rowsVariablesOf } from '../model/rows-field'
import {
  type RowCell,
  type RowCellOrigin,
  type RowsReader,
  rowCellShownValue,
} from '../measure/rows-read'
import { fieldRowsReader, fieldValue } from './field-values'

export { rowCellShownValue } from '../measure/rows-read'
export type { RowCellOrigin } from '../measure/rows-read'

/** One variable of one row as a cell shows it. */
export interface PdfFieldRowCell {
  variable: PdfRowsVariable
  /** The row's own value, what a formula in the row reads (OP23). Null: none. */
  value: PdfFieldValue | null
  /** What the cell reads (OP43). */
  shown: PdfFieldValue | null
  origin: RowCellOrigin | null
  /** Not the row's own: a choice's, a default's, or a formula's. */
  muted: boolean
  /** Typed over a value a choice or a default would give. */
  overtyped: boolean
  /** The choice that brought it, by name, and its variable. */
  broughtBy?: { variableId: string; choice: string }
  formula?: string
  error?: string
  /** What clearing it goes back to. */
  below?: RowCell['below']
}

/** One row as a table shows it. */
export interface PdfFieldRowRead {
  row: PdfFieldRow
  qty: number
  qtyOrigin: RowCellOrigin | null
  qtyBroughtBy?: { variableId: string; choice: string }
  /** Every variable's, by id; a table draws those with `showInRow`. */
  cells: Readonly<Record<string, PdfFieldRowCell>>
}

/** A total under the table. */
export interface PdfFieldRowsTotal {
  variableId: string
  /** `Field · Variable`. */
  name: string
  fieldId: string
  definition: PdfField
  /** The part's, 0 with no rows; null: blank, by what a row read of the object (OP40). */
  value: number | null
  error?: string
}

/** A Rows field as `markup` takes it. */
export interface PdfFieldRowsRead {
  field: PdfField
  /** Where the table comes from (OP33): null for no value at any level, which reads as no rows. */
  origin: PdfFieldOrigin | null
  /** Inherited from a condition, a family or the field: shown muted, `from condition`. */
  inherited: boolean
  rows: readonly PdfFieldRowRead[]
  totals: readonly PdfFieldRowsTotal[]
  /** The rows the object takes, for a copy. */
  values: readonly PdfFieldRow[]
}

/** Each row of `reader` as a table shows it: its Qty and every variable's cell. */
export function rowReadsOf(reader: RowsReader): PdfFieldRowRead[] {
  return reader.rows.map((row): PdfFieldRowRead => {
    const qty = reader.qty(row)
    const cells: Record<string, PdfFieldRowCell> = {}
    for (const variable of rowsVariablesOf(reader.field)) {
      const cell = reader.cell(row, variable)
      cells[variable.id] = {
        variable,
        value: cell.value,
        shown: rowCellShownValue(variable, cell.value, qty.value),
        origin: cell.origin,
        muted: cell.origin !== 'typed',
        overtyped: cell.origin === 'typed' && !!cell.below,
        ...(cell.broughtBy ? { broughtBy: cell.broughtBy } : {}),
        ...(cell.formula !== undefined ? { formula: cell.formula } : {}),
        ...(cell.error ? { error: cell.error } : {}),
        ...(cell.below ? { below: cell.below } : {}),
      }
    }
    return {
      row,
      qty: qty.value,
      qtyOrigin: qty.origin,
      ...(qty.broughtBy ? { qtyBroughtBy: qty.broughtBy } : {}),
      cells,
    }
  })
}

/**
 * Field `fieldId` as `part` of `markup` takes it, row by row (`part` absent: the whole object); null
 * for a field that is no Rows field, or that does not reach the object's family.
 */
export function readFieldRows(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markup: PdfMarkup,
  fieldId: string,
  part?: PdfFieldPart,
): PdfFieldRowsRead | null {
  const reader = fieldRowsReader(document, markup, fieldId, part)
  if (!reader) return null
  const resolved = fieldValue(document, markup, fieldId, part)
  if (resolved.notUsed) return null
  const { field } = reader
  const rows = rowReadsOf(reader)
  const totals = rowsTotalsOfField(field).map((total): PdfFieldRowsTotal => {
    const id = rowsTotalFieldId(field.id, total.variableId)
    const { value, error } = fieldValue(document, markup, id, part)
    return {
      variableId: total.variableId,
      name: total.name,
      fieldId: id,
      definition: total.definition,
      value: typeof value === 'number' ? value : null,
      ...(error ? { error } : {}),
    }
  })
  return {
    field,
    origin: resolved.origin,
    inherited:
      resolved.origin === 'condition' ||
      resolved.origin === 'family' ||
      resolved.origin === 'default',
    rows,
    totals,
    values: reader.rows,
  }
}

/** The display value of a variable's cell in a row (OP43), by ids; null: no such cell or none. */
export function fieldRowCell(
  read: PdfFieldRowsRead,
  rowId: string,
  variableId: string,
): PdfFieldRowCell | null {
  return read.rows.find((entry) => entry.row.id === rowId)?.cells[variableId] ?? null
}

/**
 * Several objects' rows as a selection reads them (OP23, the plan's "Where it shows"): the one table
 * they share, or `mixed` when they differ. The same rows read the same, by ids and values.
 */
export function mixedFieldRows(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markups: readonly PdfMarkup[],
  fieldId: string,
): { mixed: false; read: PdfFieldRowsRead | null } | { mixed: true } {
  const reads = markups.map((markup) => readFieldRows(document, markup, fieldId))
  const first = reads[0] ?? null
  const key = (read: PdfFieldRowsRead | null) => JSON.stringify(read?.values ?? null)
  return reads.every((read) => key(read) === key(first))
    ? { mixed: false, read: first }
    : { mixed: true }
}
