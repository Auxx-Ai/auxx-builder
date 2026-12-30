/**
 * Writing a Rows field's rows. Each is one undo step, on one object or several. Every write goes
 * through `setFieldValueMutation`, so what a field's value is refused for (a family it does not
 * reach, a locked object, a read-only field) is refused here, and a seam-linked item's pieces take
 * it together (`writeSeamRows`, OP36).
 *
 * - **Saved** (OP33): an object holding no value inherits its condition's, family's or field's rows; an
 *   empty list is its own "no rows". `null` resets to what it inherits.
 * - **Editing a row it inherits** makes the object's own copy of the whole table, row ids kept, and
 *   the condition's stay as they were (test case 27).
 * - **A paste** (OP28, OP29) gives each target new row ids; pasted rows hold their own values, and what
 *   they read of the object comes from the target.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import { newPdfId, type PdfDocument } from '../model/document'
import type { PdfFieldRow, PdfFieldValue, PdfFieldValues } from '../model/field'
import type { PdfMarkup } from '../model/markup'
import { copiedFieldRows } from '../model/rows-field'
import { fieldOf } from '../takeoff/field-list'
import { fieldValue } from '../takeoff/field-values'
import { FIELD_GONE_MESSAGE, setFieldValueMutation } from './fields'
import { type PdfFieldDefaultTarget, setFieldDefaultMutation } from './field-list'
import { type MarkupCommandOptions, markupById, refuse } from './markups'

export const FIELD_ROW_GONE_MESSAGE = 'That row no longer exists.'
export const notRowsFieldMessage = (name: string): string => `${name} holds no rows.`

/** The rows `markup` takes now (OP33): its own, else what it inherits. */
function rowsInForce(document: PdfDocument, markup: PdfMarkup, fieldId: string): PdfFieldRow[] {
  const field = fieldOf(document, fieldId) ?? refuse(FIELD_GONE_MESSAGE)
  if (field.kind !== 'rows') refuse(notRowsFieldMessage(field.name))
  const { value } = fieldValue(document, markup, fieldId)
  return Array.isArray(value) ? structuredClone(value as PdfFieldRow[]) : []
}

/** `ids` with one piece of each seam-linked item: the write reaches the others (OP36). */
function onePerItem(document: PdfDocument, ids: readonly string[]): PdfMarkup[] {
  const items = new Set<string>()
  return ids.flatMap((id) => {
    const markup = markupById(document, id)
    if (!markup.seamItemId) return [markup]
    if (items.has(markup.seamItemId)) return []
    items.add(markup.seamItemId)
    return [markup]
  })
}

/** Each of `ids` given what `next` makes of its rows, in one step. */
function eachRowsMutation(
  ids: readonly string[],
  fieldId: string,
  next: (rows: PdfFieldRow[], markup: PdfMarkup) => PdfFieldRow[],
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    if (!ids.length)
      setFieldValueMutation({ kind: 'markups', ids }, fieldId, [], options)(candidate, base)
    for (const markup of onePerItem(candidate, ids)) {
      const rows = next(rowsInForce(candidate, markup, fieldId), markup)
      setFieldValueMutation(
        { kind: 'markups', ids: [markup.id] },
        fieldId,
        rows,
        options,
      )(candidate, base)
    }
  }
}

/**
 * Replaces the rows of `ids` with `rows`, as they are; an empty list says "no rows" and null resets to
 * what they inherit (OP33, ⋯ Reset to condition's rows). One undo step.
 */
export function setFieldRowsMutation(
  ids: readonly string[],
  fieldId: string,
  rows: readonly PdfFieldRow[] | null,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return setFieldValueMutation(
    { kind: 'markups', ids },
    fieldId,
    rows === null ? null : structuredClone([...rows]),
    options,
  )
}

/** What `pasteFieldRowsMutation` does with a target's rows (OP28). */
export type PdfRowsPasteMode = 'replace' | 'add'

/**
 * `rows` onto every object of `ids` (OP26 to OP29): each takes its own copy, in place of its rows or
 * after them, under the same new ids, so objects given one table in one paste read as one table and
 * can be edited together (`mixedFieldRows`), as objects inheriting one do. A family the field does not
 * reach refuses with the reason (OP31). One undo step whatever the targets.
 */
export function pasteFieldRowsMutation(
  ids: readonly string[],
  fieldId: string,
  rows: readonly PdfFieldRow[],
  mode: PdfRowsPasteMode,
  options?: MarkupCommandOptions & { newId?: () => string },
): HistoryMutation<PdfDocument> {
  const copies = copiedFieldRows(rows, options?.newId ?? newPdfId)
  return eachRowsMutation(
    ids,
    fieldId,
    (held) => [...(mode === 'add' ? held : []), ...structuredClone(copies)],
    options,
  )
}

/** Adds `rows` after what each object of `ids` takes (Add row, Add to rows). One undo step. */
export function addFieldRowsMutation(
  ids: readonly string[],
  fieldId: string,
  rows: readonly PdfFieldRow[],
  options?: MarkupCommandOptions & { newId?: () => string },
): HistoryMutation<PdfDocument> {
  return pasteFieldRowsMutation(ids, fieldId, rows, 'add', options)
}

/**
 * Writes `values` in row `rowId` of each object of `ids`, null clearing a value, so a brought or
 * default value shows again (test case 3). What an object inherits becomes its own (test case 27).
 * One undo step. A target without the row is refused.
 */
export function editFieldRowMutation(
  ids: readonly string[],
  fieldId: string,
  rowId: string,
  values: Readonly<Record<string, PdfFieldValue | null>>,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return eachRowsMutation(
    ids,
    fieldId,
    (rows) => {
      const row = rows.find((entry) => entry.id === rowId) ?? refuse(FIELD_ROW_GONE_MESSAGE)
      const next: PdfFieldValues = { ...row.values }
      for (const [id, value] of Object.entries(values))
        if (value === null) delete next[id]
        else next[id] = value
      row.values = next
      return rows
    },
    options,
  )
}

/** Removes the rows `rowIds` from each object of `ids`. One undo step. */
export function removeFieldRowsMutation(
  ids: readonly string[],
  fieldId: string,
  rowIds: readonly string[],
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  const gone = new Set(rowIds)
  return eachRowsMutation(ids, fieldId, (rows) => rows.filter((row) => !gone.has(row.id)), options)
}

/** Moves row `rowId` to place `toIndex` in each object of `ids`. One undo step. */
export function moveFieldRowMutation(
  ids: readonly string[],
  fieldId: string,
  rowId: string,
  toIndex: number,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return eachRowsMutation(
    ids,
    fieldId,
    (rows) => {
      const from = rows.findIndex((row) => row.id === rowId)
      if (from < 0) refuse(FIELD_ROW_GONE_MESSAGE)
      const [row] = rows.splice(from, 1)
      rows.splice(Math.max(0, Math.min(toIndex, rows.length)), 0, row)
      return rows
    },
    options,
  )
}

/**
 * The rows a condition or a family gives its objects (OP14, OP33), null clearing them; an empty list
 * says "no rows" for them. One undo step, through `setFieldDefaultMutation`.
 */
export function setFieldRowsDefaultMutation(
  target: PdfFieldDefaultTarget,
  fieldId: string,
  rows: readonly PdfFieldRow[] | null,
): HistoryMutation<PdfDocument> {
  return setFieldDefaultMutation(
    target,
    fieldId,
    rows === null ? null : { kind: 'constant', value: structuredClone([...rows]) },
  )
}
