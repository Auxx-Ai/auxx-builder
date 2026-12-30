/**
 * A Rows field's table as its editor shows it: one model for the Inspector's block, the condition
 * dialog's and the action bar's popover, and what each does when a row changes. Pure; drawn by
 * `rows-table-view.tsx`.
 *
 * - **Objects** (`rowsTableOfMarkups`): several that differ read `Mixed`, with no rows and no editing
 *   (`mixedFieldRows`). A total that differs between objects sharing one table, since it reads each
 *   object's own values, says `Mixed` too; its cells read the first object's.
 * - **A default** (`rowsTableOfDefault`): the condition's or a family's, in the dialog's draft. No
 *   object stands behind it, so a name a row reads of the object is that default's own constant, and
 *   otherwise blank (OP40).
 *
 * Nothing here knows what a table's rows mean: its labels are the field's.
 */
import { clamp } from '../../units/numbers'
import { rowsBesideHosted, rowsBesideHostedWords } from '../takeoff/rows-beside-hosted'
import { type DisplayPreferences, defaultUnitFor, formatDisplayLength } from '../../units/display'
import { parseLength } from '../../units/length'
import type { HistoryMutation } from '../../shell/history/document-history'
import {
  addFieldRowsMutation,
  editFieldRowMutation,
  moveFieldRowMutation,
  pasteFieldRowsMutation,
  type PdfRowsPasteMode,
  removeFieldRowsMutation,
  setFieldRowsMutation,
} from '../commands/field-rows'
import { type RowsHost, rowsReader } from '../measure/rows-read'
import type { PdfMeasureFormat } from '../model/calibration'
import { newPdfId, type PdfDocument } from '../model/document'
import {
  isFieldRowsValue,
  type PdfField,
  type PdfFieldDefault,
  type PdfFieldOrigin,
  type PdfFieldRow,
  type PdfFieldValue,
  type PdfRowsVariable,
} from '../model/field'
import type { PdfMarkup } from '../model/markup'
import {
  copiedFieldRows,
  ROWS_QTY_VARIABLE_ID,
  rowsTotalDefinition,
  rowsTotalsOfField,
} from '../model/rows-field'
import {
  mixedFieldRows,
  type PdfFieldRowCell,
  type PdfFieldRowRead,
  readFieldRows,
  rowReadsOf,
} from '../takeoff/field-rows'
import { rowQtyOfText } from '../takeoff/field-rows-clipboard'
import { fieldValue } from '../takeoff/field-values'
import { fieldOwnShownUnit, fieldShownText, parseFieldShown } from '../takeoff/field-units'
import type { PdfRunCommand } from './run-command'

export const ROWS_MIXED = 'Mixed'
export const ROWS_NONE = 'No rows'

/** A total's line under the rows. */
export interface PdfRowsTableTotal {
  variableId: string
  /** The variable's name: the field's line above says whose. */
  name: string
  text: string
  error?: string
}

/** What an editor draws of a Rows field. */
export interface PdfRowsTable {
  field: PdfField
  /** The objects it edits; none for a default. */
  ids: readonly string[]
  /** How many tables a paste reaches. */
  targets: number
  locked: boolean
  /** Several objects with different rows: a paste action and no editing (OP36). */
  mixed: boolean
  rows: readonly PdfFieldRowRead[]
  /** The rows as saved, for a copy. */
  values: readonly PdfFieldRow[]
  totals: readonly PdfRowsTableTotal[]
  /** `6 · 98.14 ft²`, `No rows` or `Mixed`. */
  summary: string
  /** `from condition`, while it inherits. */
  from: string | null
  /** The whole table follows a level below: drawn muted (OP33). */
  inherited: boolean
  /** ⋯ Reset to …'s rows, where a target holds its own over rows it would inherit. */
  resetLabel: string | null
  /** How many targets hold rows now, which decides whether a paste asks (OP28). */
  holding: number
  /** Where a copy says it came from: the condition's name. */
  sourceName: string
  length: DisplayPreferences
  format: PdfMeasureFormat
  /** OP17: the objects' condition also hosts others, so one item can count twice. Never refuses. */
  warning?: string
}

const REAL_NUMBER = (value: number): string => String(Number(value.toFixed(6)))

/** A value of a number or length as a cell or a total reads it. */
export function rowsNumberText(
  variable: Pick<PdfField, 'kind' | 'quantity' | 'unit'>,
  value: number,
  length: DisplayPreferences,
  format: PdfMeasureFormat,
): string {
  if (variable.kind === 'length' || variable.quantity === 'length')
    return formatDisplayLength(value, length)
  const shown = fieldOwnShownUnit(variable)
  if (shown && shown.kind !== 'count') return fieldShownText(value, shown, format)
  if (shown) return REAL_NUMBER(value)
  return variable.unit ? `${REAL_NUMBER(value)} ${variable.unit}` : REAL_NUMBER(value)
}

/** What a cell reads at rest (OP43: `shown`, value × Qty with Total on). */
export function rowsCellText(
  cell: Pick<PdfFieldRowCell, 'variable' | 'shown' | 'error'>,
  length: DisplayPreferences,
  format: PdfMeasureFormat,
): string {
  const { variable, shown } = cell
  if (shown === null) return ''
  if (typeof shown === 'number') return rowsNumberText(variable, shown, length, format)
  if (typeof shown === 'boolean') return shown ? 'Yes' : 'No'
  return typeof shown === 'string' ? shown : ''
}

/** What a cell's box holds while it is edited: the row's own value, not × Qty (OP23). */
export function rowsCellEditText(
  cell: Pick<PdfFieldRowCell, 'variable' | 'value'>,
  length: DisplayPreferences,
  format: PdfMeasureFormat,
): string {
  const { variable, value } = cell
  if (typeof value !== 'number') return typeof value === 'string' ? value : ''
  return rowsNumberText(variable, value, length, format)
}

/** Typed text as `variable` holds it: null for blank (back to what it follows), or the reason. */
export function rowsCellParse(
  variable: PdfRowsVariable,
  text: string,
  length: DisplayPreferences,
  format: PdfMeasureFormat,
): { ok: true; value: PdfFieldValue | null } | { ok: false; error: string } {
  const typed = text.trim()
  if (!typed) return { ok: true, value: null }
  if (variable.kind === 'length' || variable.quantity === 'length') {
    const parsed = parseLength(typed, defaultUnitFor(length))
    return parsed.ok ? { ok: true, value: parsed.millimeters } : { ok: false, error: parsed.error }
  }
  const shown = fieldOwnShownUnit(variable)
  if (shown && shown.kind !== 'count' && shown.kind !== 'length')
    return parseFieldShown(typed, shown, format)
  const unit = variable.unit?.toLowerCase()
  const bare = unit && typed.toLowerCase().endsWith(unit) ? typed.slice(0, -unit.length) : typed
  const number = Number(bare.trim().replace(/,/g, ''))
  return Number.isFinite(number)
    ? { ok: true, value: number }
    : { ok: false, error: `${variable.name} needs a number.` }
}

/** Typed text as a row's Qty: null for blank, or the reason (a whole number, OP46). */
export function rowsQtyParse(
  text: string,
): { ok: true; value: number | null } | { ok: false; error: string } {
  if (!text.trim()) return { ok: true, value: null }
  const value = rowQtyOfText(text)
  return value === undefined
    ? { ok: false, error: 'Qty is a whole number of 1 or more.' }
    : { ok: true, value }
}

/** The line under the rows of a total, with the summary's value. */
function totalText(
  field: PdfField,
  variableId: string,
  value: number | null,
  error: string | undefined,
  length: DisplayPreferences,
  format: PdfMeasureFormat,
): string {
  if (error) return 'Problem'
  if (value === null) return '–'
  const definition = rowsTotalDefinition(field, variableId)
  return definition ? rowsNumberText(definition, value, length, format) : REAL_NUMBER(value)
}

/** `6 · 98.14 ft²`: the Qty, then the first total. */
export function rowsSummaryText(
  rowCount: number,
  qty: number,
  totals: readonly Pick<PdfRowsTableTotal, 'text'>[],
): string {
  if (!rowCount) return ROWS_NONE
  const first = totals[0]
  return first ? `${REAL_NUMBER(qty)} · ${first.text}` : REAL_NUMBER(qty)
}

const shortName = (field: PdfField, variableId: string): string =>
  (field.variables ?? []).find((variable) => variable.id === variableId)?.name ?? variableId

/** What an origin's level is called in `from condition` and `Reset to condition's rows`. */
const levelWord = (origin: PdfFieldOrigin | null): string | null =>
  origin === 'condition' || origin === 'family' ? origin : origin === 'default' ? 'field' : null

/** The level `markup` would inherit rows from, where it holds its own over some. */
function resetLevelOf(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markup: PdfMarkup,
  fieldId: string,
): string | null {
  const held = (markup as { fields?: Record<string, unknown> }).fields
  if (!held || held[fieldId] === undefined) return null
  const { [fieldId]: _own, ...rest } = held
  const below = fieldValue(document, { ...markup, fields: rest } as PdfMarkup, fieldId)
  return isFieldRowsValue(below.value as PdfFieldValue) && (below.value as unknown[]).length
    ? levelWord(below.origin)
    : null
}

const conditionNameOf = (
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup | undefined,
): string => {
  const typeId = markup && 'typeId' in markup ? markup.typeId : undefined
  return (
    (document.records.measurementTypes ?? []).find((type) => type.id === typeId)?.name ??
    'the object'
  )
}

/**
 * Rows field `field` of `markups`; null where it does not reach them. `length` and `format`: the
 * units of what it shows (`fieldRowsLength`, `documentFormat`).
 */
export function rowsTableOfMarkups(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markups: readonly PdfMarkup[],
  field: PdfField,
  length: DisplayPreferences,
  format: PdfMeasureFormat,
): PdfRowsTable | null {
  const reads = markups.map((markup) => readFieldRows(document, markup, field.id))
  if (!reads.length || reads.some((read) => !read)) return null
  const mixed = mixedFieldRows(document, markups, field.id).mixed
  // OP17: what is loaded here says it; `check_takeoff` reads the whole set.
  const beside = rowsBesideHosted(document, document.records.markups).find(
    (entry) =>
      entry.field.id === field.id && markups.some((markup) => entry.markupIds.includes(markup.id)),
  )
  const base = {
    ...(beside ? { warning: rowsBesideHostedWords(beside) } : {}),
    field,
    ids: markups.map((markup) => markup.id),
    targets: seamItemCount(markups),
    locked: markups.some((markup) => markup.locked),
    mixed,
    resetLabel: resetLabelOf(document, markups, field.id),
    holding: reads.filter((read) => read!.values.length).length,
    sourceName: conditionNameOf(document, markups[0]),
    length,
    format,
  }
  if (mixed)
    return {
      ...base,
      rows: [],
      values: [],
      totals: [],
      summary: ROWS_MIXED,
      from: null,
      inherited: false,
    }
  const read = reads[0]!
  const qty = read.totals.find((total) => total.variableId === ROWS_QTY_VARIABLE_ID)?.value ?? 0
  const totals = read.totals
    .filter((total) => total.variableId !== ROWS_QTY_VARIABLE_ID)
    .map((total): PdfRowsTableTotal => {
      const others = reads.map(
        (each) => each!.totals.find((entry) => entry.variableId === total.variableId)?.value,
      )
      const same = others.every((value) => value === total.value)
      return {
        variableId: total.variableId,
        name: shortName(field, total.variableId),
        text: same
          ? totalText(field, total.variableId, total.value, total.error, length, format)
          : ROWS_MIXED,
        ...(total.error ? { error: total.error } : {}),
      }
    })
  const word = read.inherited ? levelWord(read.origin) : null
  return {
    ...base,
    rows: read.rows,
    values: read.values,
    totals,
    summary: rowsSummaryText(read.rows.length, qty, totals),
    from: word ? `from ${word}` : null,
    inherited: read.inherited && read.rows.length > 0,
  }
}

/** One per seam-linked item, which has one table (OP36), and one per other object. */
function seamItemCount(markups: readonly PdfMarkup[]): number {
  const items = new Set<string>()
  let count = 0
  for (const markup of markups) {
    if (!markup.seamItemId) count += 1
    else if (!items.has(markup.seamItemId)) {
      items.add(markup.seamItemId)
      count += 1
    }
  }
  return count
}

function resetLabelOf(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markups: readonly PdfMarkup[],
  fieldId: string,
): string | null {
  for (const markup of markups) {
    const word = resetLevelOf(document, markup, fieldId)
    if (word) return `Reset to ${word}'s rows`
  }
  return null
}

/** The rows a default holds; none for a formula, which a Rows field does not take. */
const rowsOfDefault = (value: PdfFieldDefault | undefined): PdfFieldRow[] | null =>
  value?.kind === 'constant' && Array.isArray(value.value)
    ? (value.value as unknown as PdfFieldRow[])
    : null

/** What a row reads with no object behind it: a name's constant, by `constantOf`, else blank. */
function defaultRowsHost(constantOf: (name: string) => number | string | boolean | null): RowsHost {
  const working = new Set<string>()
  const stack: string[] = []
  class Cycle extends Error {}
  return {
    outer(name) {
      const value = constantOf(name)
      return value === null ? { kind: 'blank' } : { kind: 'value', value }
    },
    enter(key, name) {
      if (working.has(key)) throw new Cycle(`${name} reads itself.`)
      working.add(key)
      stack.push(key)
    },
    leave() {
      const key = stack.pop()
      if (key) working.delete(key)
    },
    cycleError: (error) => (error instanceof Cycle ? error.message : null),
  }
}

/**
 * Rows field `field` as a condition or a family gives it (OP33): its `own` rows in the draft, else
 * those it follows, from `inherited` or the field's default. `constantOf` is what a name reads there.
 */
export function rowsTableOfDefault(input: {
  field: PdfField
  own: PdfFieldDefault | undefined
  inherited?: { from: string; value: PdfFieldDefault } | undefined
  /** Whose rows these are, in a copy's words. */
  sourceName: string
  constantOf: (name: string) => number | string | boolean | null
  length: DisplayPreferences
  format: PdfMeasureFormat
}): PdfRowsTable {
  const { field, own, inherited, sourceName, constantOf, length, format } = input
  const ownRows = rowsOfDefault(own)
  const followed = rowsOfDefault(inherited?.value) ?? rowsOfDefault(field.default)
  const rows = ownRows ?? followed ?? []
  const reader = rowsReader(field, rows, defaultRowsHost(constantOf))
  const reads = rowReadsOf(reader)
  const all = rowsTotalsOfField(field)
  const qty = reader.total(ROWS_QTY_VARIABLE_ID).value ?? 0
  const totals = all
    .filter((total) => total.variableId !== ROWS_QTY_VARIABLE_ID)
    .map((total): PdfRowsTableTotal => {
      const { value, error } = reader.total(total.variableId)
      return {
        variableId: total.variableId,
        name: shortName(field, total.variableId),
        text: totalText(field, total.variableId, value, error, length, format),
        ...(error ? { error } : {}),
      }
    })
  const inheritedNow = !ownRows && !!followed?.length
  const word = rowsOfDefault(inherited?.value) ? 'family' : 'field'
  return {
    field,
    ids: [],
    targets: 1,
    locked: false,
    mixed: false,
    rows: reads,
    values: rows,
    totals,
    summary: rowsSummaryText(reads.length, qty, totals),
    from: inheritedNow ? `from ${word}` : null,
    inherited: inheritedNow,
    resetLabel: ownRows && followed?.length ? `Reset to ${word}'s rows` : null,
    holding: rows.length ? 1 : 0,
    sourceName,
    length,
    format,
  }
}

/** What a table's editor does; each returns its refusal, or null. */
export interface PdfRowsActions {
  edit(rowId: string, values: Readonly<Record<string, PdfFieldValue | null>>): string | null
  add(): string | null
  remove(rowId: string): string | null
  move(rowId: string, toIndex: number): string | null
  paste(rows: readonly PdfFieldRow[], mode: PdfRowsPasteMode): string | null
  clear(): string | null
  /** Back to what it inherits (OP33). */
  reset(): string | null
  /** Takes back the last paste, for its toast; absent: the toast has no Undo. */
  undoPaste?(): void
}

/** A new, empty row. */
const emptyRow = (newId: () => string): PdfFieldRow => ({ id: newId(), values: {} })

/** The actions of a table on objects: each one command, so one undo step (OP29). */
export function markupRowsActions(
  ids: readonly string[],
  fieldId: string,
  run: PdfRunCommand,
  undo?: () => void,
  newId: () => string = newPdfId,
): PdfRowsActions {
  const go = (mutation: HistoryMutation<PdfDocument>) => run(mutation)
  return {
    edit: (rowId, values) => go(editFieldRowMutation(ids, fieldId, rowId, values)),
    add: () => go(addFieldRowsMutation(ids, fieldId, [emptyRow(newId)], { newId })),
    remove: (rowId) => go(removeFieldRowsMutation(ids, fieldId, [rowId])),
    move: (rowId, toIndex) => go(moveFieldRowMutation(ids, fieldId, rowId, toIndex)),
    paste: (rows, mode) => go(pasteFieldRowsMutation(ids, fieldId, rows, mode, { newId })),
    clear: () => go(setFieldRowsMutation(ids, fieldId, [])),
    reset: () => go(setFieldRowsMutation(ids, fieldId, null)),
    ...(undo ? { undoPaste: undo } : {}),
  }
}

/**
 * The actions of a default in the condition dialog's draft: `table`'s rows as they read now, and `write`
 * setting the draft's own (null: clears it). Editing what it inherits makes its own copy, as an object.
 */
export function defaultRowsActions(
  table: Pick<PdfRowsTable, 'values' | 'inherited' | 'resetLabel'>,
  write: (rows: readonly PdfFieldRow[] | null) => string | null,
  newId: () => string = newPdfId,
): PdfRowsActions {
  const rows = table.values
  const hasBelow = table.inherited || table.resetLabel !== null
  const copy = () => structuredClone([...rows])
  return {
    edit: (rowId, values) => {
      const next = copy()
      const row = next.find((entry) => entry.id === rowId)
      if (!row) return 'That row no longer exists.'
      for (const [id, value] of Object.entries(values))
        if (value === null) delete row.values[id]
        else row.values[id] = value
      return write(next)
    },
    add: () => write([...copy(), emptyRow(newId)]),
    remove: (rowId) => write(copy().filter((row) => row.id !== rowId)),
    move: (rowId, toIndex) => {
      const next = copy()
      const from = next.findIndex((row) => row.id === rowId)
      if (from < 0) return 'That row no longer exists.'
      const [row] = next.splice(from, 1)
      next.splice(clamp(toIndex, 0, next.length), 0, row)
      return write(next)
    },
    paste: (pasted, mode) =>
      write([...(mode === 'add' ? copy() : []), ...copiedFieldRows(pasted, newId)]),
    // With nothing below, no rows and no value are one: the draft keeps none.
    clear: () => write(hasBelow ? [] : null),
    reset: () => write(null),
    undoPaste: () => void write(table.inherited || !rows.length ? null : copy()),
  }
}

/** How a paste goes by how it was asked (OP28): at once, or the question first. */
export function rowsPasteAsks(
  table: Pick<PdfRowsTable, 'holding'>,
  via: 'button' | 'key',
): boolean {
  return via === 'button' && table.holding > 0
}
