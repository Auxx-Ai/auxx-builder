/**
 * Copying a Rows field's table. Pure but for the one held copy.
 *
 * - **The held copy** is what the last Copy took, exact: its rows as saved, its field, and the text
 *   it also put on the system clipboard. Beside the markups' own clipboard, which it never touches:
 *   on the canvas ⌘C and ⌘V stay the markup's (OP30).
 * - **The text** is tab-separated, a line of column names, then one line per row: Qty and every
 *   variable that takes a value, as the row reads it. A variable with a formula of its own stays
 *   blank unless typed, and read-only ones are left out, so a formula is never turned into a value.
 * - **Reading text** matches columns by name, case aside (OP31). A column no variable holds is left
 *   out and named. A value equal to what the row would read anyway is not kept as typed, so a table
 *   that goes to a spreadsheet and back holds the same rows, brought values still brought.
 * - **Which rows a paste takes** (`rowsPasteSource`): the newest copy wins, as for markups: text that
 *   is not the held copy's is what was copied last.
 *
 * Nothing here knows what a table's rows mean.
 */
import { type DisplayPreferences, defaultUnitFor, formatDisplayLength } from '../../units/display'
import { parseLength } from '../../units/length'
import { rowsReader } from '../measure/rows-read'
import {
  type PdfField,
  type PdfFieldRow,
  type PdfFieldValue,
  type PdfFieldValues,
  type PdfRowsVariable,
  REPEAT_FIELD_ID,
} from '../model/field'
import { fittedFieldRows, ROWS_QTY_NAME, rowsVariablesOf } from '../model/rows-field'

/** The columns text holds: Qty, then each variable that can take a value. */
export const rowsTextVariables = (field: Pick<PdfField, 'variables'>): PdfRowsVariable[] =>
  rowsVariablesOf(field).filter((variable) => !variable.readOnly)

/** A cell's text as one tab-separated cell: no tab or line break can stay in it. */
const tidyCell = (text: string): string => text.replace(/[\t\r\n]+/g, ' ').trim()

/** What one saved row's cell holds, read: its value, and whether it follows a formula. */
export interface RowsTextCell {
  value: PdfFieldValue | null
  /** The cell is no value of the row's own but a formula's. */
  formula?: boolean
}

function valueText(
  variable: Pick<PdfRowsVariable, 'kind'>,
  value: PdfFieldValue | null,
  length: DisplayPreferences,
): string {
  if (value === null) return ''
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (typeof value === 'number')
    return variable.kind === 'length' ? formatDisplayLength(value, length) : String(value)
  return typeof value === 'string' ? tidyCell(value) : ''
}

/**
 * The rows as tab-separated text (OP31). `cellOf` says what a row reads (`readFieldRows`, the reader),
 * so what a choice brings goes out too, as a person reads the row.
 */
export function fieldRowsText(
  field: Pick<PdfField, 'variables'>,
  rows: readonly {
    row: PdfFieldRow
    qty: number
    cells: Readonly<Record<string, RowsTextCell | undefined>>
  }[],
  length: DisplayPreferences,
): string {
  const variables = rowsTextVariables(field)
  const lines = [[ROWS_QTY_NAME, ...variables.map((variable) => tidyCell(variable.name))]]
  for (const { qty, cells } of rows)
    lines.push([
      String(qty),
      ...variables.map((variable) => {
        const cell = cells[variable.id]
        return !cell || cell.formula ? '' : valueText(variable, cell.value, length)
      }),
    ])
  return lines.map((line) => line.join('\t')).join('\n')
}

/** A cell as a spreadsheet may give it: quoted when it holds a quote, with quotes doubled. */
function unquoted(cell: string): string {
  const text = cell.trim()
  return text.length >= 2 && text.startsWith('"') && text.endsWith('"')
    ? text.slice(1, -1).replace(/""/g, '"')
    : text
}

const fold = (name: string) => name.trim().toLowerCase()

const YES = new Set(['yes', 'y', 'true', '1'])
const NO = new Set(['no', 'n', 'false', '0'])

/** One typed cell as `variable` holds it; undefined when it does not fit. */
function cellValue(
  variable: PdfRowsVariable,
  text: string,
  length: DisplayPreferences,
): PdfFieldValue | undefined {
  switch (variable.kind) {
    case 'length': {
      const parsed = parseLength(text, defaultUnitFor(length))
      return parsed.ok ? parsed.millimeters : undefined
    }
    case 'number': {
      const number = Number(text.replace(/,/g, ''))
      return Number.isFinite(number) ? number : undefined
    }
    case 'boolean': {
      const word = fold(text)
      return YES.has(word) ? true : NO.has(word) ? false : undefined
    }
    case 'choice':
      return text
  }
}

/** A whole number of 1 or more (Qty by hand, as Repeat); undefined otherwise. */
export function rowQtyOfText(text: string): number | undefined {
  const number = Number(text.trim().replace(/,/g, ''))
  return Number.isInteger(number) && number >= 1 ? number : undefined
}

/** Text read as rows of a field. */
export interface ParsedFieldRows {
  rows: PdfFieldRow[]
  /** Columns matched, by the text's own spelling. */
  matched: string[]
  /** Columns no variable that takes a value holds. */
  ignored: string[]
  /** Cells that did not fit their column, left out of their rows. */
  skipped: number
}

/** A row's values less those it would read anyway (a choice's, a default's). */
function withoutFallbacks(field: PdfField, row: PdfFieldRow): PdfFieldRow {
  const readerOf = (of: PdfFieldRow) =>
    rowsReader(field, [of], {
      outer: () => ({ kind: 'blank' }),
      enter: () => {},
      leave: () => {},
      cycleError: () => null,
    })
  const reader = readerOf(row)
  const values: PdfFieldValues = {}
  for (const [id, held] of Object.entries(row.values)) {
    const variable = rowsVariablesOf(field).find((entry) => entry.id === id)
    const below = variable ? reader.cell(row, variable).below : undefined
    if (!below || below.value !== held) values[id] = held
  }
  const { [REPEAT_FIELD_ID]: qty, ...rest } = values
  // A Qty of what the row reads with none (1, or what its choice brings) is none.
  const bare = { id: row.id, values: rest }
  return qty !== undefined && readerOf(bare).qty(bare).value === qty ? bare : { id: row.id, values }
}

/**
 * Tab-separated `text` as rows of `field`, by its columns' names (OP31); null when it is no table of
 * this field: fewer than two lines, or no column it knows.
 */
export function parseFieldRowsText(
  field: PdfField,
  text: string,
  length: DisplayPreferences,
  newId: () => string,
): ParsedFieldRows | null {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((line) => line.trim())
  if (lines.length < 2) return null
  const names = lines[0].split('\t').map(unquoted)
  const variables = rowsTextVariables(field)
  const columns = names.map((name) =>
    fold(name) === fold(ROWS_QTY_NAME)
      ? ('qty' as const)
      : (variables.find((variable) => fold(variable.name) === fold(name)) ?? null),
  )
  if (!columns.some(Boolean)) return null
  let skipped = 0
  const rows = lines.slice(1).map((line): PdfFieldRow => {
    const cells = line.split('\t').map(unquoted)
    const values: PdfFieldValues = {}
    columns.forEach((column, at) => {
      const cell = cells[at] ?? ''
      if (!column || !cell) return
      const value = column === 'qty' ? rowQtyOfText(cell) : cellValue(column, cell, length)
      if (value === undefined) skipped += 1
      else values[column === 'qty' ? REPEAT_FIELD_ID : column.id] = value
    })
    return { id: newId(), values }
  })
  // A choice no longer among its variable's names does not fit either: it goes, and is counted.
  const fitted = fittedFieldRows(rowsVariablesOf(field), rows)
  fitted.forEach((row, at) => {
    skipped += Object.keys(rows[at].values).length - Object.keys(row.values).length
  })
  return {
    rows: fitted.map((row) => withoutFallbacks(field, row)),
    matched: names.filter((_, at) => columns[at]),
    ignored: names.filter((name, at) => !columns[at] && name),
    skipped,
  }
}

/** The held copy of a table. */
export interface HeldFieldRows {
  fieldId: string
  fieldName: string
  /** Where it was copied from, as the paste's words say it. */
  from: string
  rows: readonly PdfFieldRow[]
  /** What it put on the system clipboard, by which a later paste knows it. */
  text: string
}

let held: HeldFieldRows | null = null
const listeners = new Set<() => void>()

/** The held copy; null: none. */
export const heldFieldRows = (): HeldFieldRows | null => held

/** Holds a copy, for `useSyncExternalStore`'s readers too. */
export function holdFieldRows(next: HeldFieldRows | null): void {
  held = next && { ...next, rows: structuredClone([...next.rows]) }
  for (const listener of listeners) listener()
}

/** Called when the held copy changes. */
export function subscribeHeldFieldRows(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const NO_ROWS_ON_CLIPBOARD = 'The clipboard holds no rows.'
export const notARowsTableMessage = (fieldName: string): string =>
  `No column of the copied table is named as a column of ${fieldName}.`

/** What a paste would take, or why it takes nothing. */
export type RowsPasteSource =
  | { ok: true; rows: readonly PdfFieldRow[]; from: string | null; notes: readonly string[] }
  | { ok: false; reason: string }

const countOf = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/**
 * Which rows a paste into `field` takes (OP28, OP31).
 *
 * `text` is the system clipboard's, null when it cannot be read. Blank, unread or the held copy's own:
 * the held rows, as saved, when they are of this field; those of another field go by their columns'
 * names. Anything else was copied later, so it wins: a table is read by its columns' names. Text that
 * is no table takes nothing, unless `fallBackToHeld`, a button that says it pastes the held rows.
 */
export function rowsPasteSource(input: {
  field: PdfField
  held: HeldFieldRows | null
  text: string | null
  length: DisplayPreferences
  newId: () => string
  fallBackToHeld?: boolean
}): RowsPasteSource {
  const { field, held: copy, length, newId, fallBackToHeld } = input
  const text = input.text?.trim() ? input.text : null
  const fromText = (table: string): RowsPasteSource | null => {
    const parsed = parseFieldRowsText(field, table, length, newId)
    if (!parsed) return null
    const notes = [
      ...(parsed.ignored.length ? [`Left out: ${parsed.ignored.join(', ')}.`] : []),
      ...(parsed.skipped
        ? [`${countOf(parsed.skipped, 'value does', 'values do')} not fit their columns.`]
        : []),
    ]
    return { ok: true, rows: parsed.rows, from: null, notes }
  }
  const fromHeld = (copied: HeldFieldRows): RowsPasteSource =>
    copied.fieldId === field.id
      ? {
          ok: true,
          rows: fittedFieldRows(rowsVariablesOf(field), copied.rows),
          from: copied.from,
          notes: [],
        }
      : (fromText(copied.text) ?? { ok: false, reason: notARowsTableMessage(field.name) })
  if (!text || (copy && text === copy.text))
    return copy ? fromHeld(copy) : { ok: false, reason: NO_ROWS_ON_CLIPBOARD }
  const table = fromText(text)
  if (table) return table
  if (fallBackToHeld && copy) return fromHeld(copy)
  return {
    ok: false,
    reason: text.includes('\t') ? notARowsTableMessage(field.name) : NO_ROWS_ON_CLIPBOARD,
  }
}

/** What Copy says it did. */
export const rowsCopiedText = (fieldName: string, count: number): string =>
  `Copied ${countOf(count, 'row', 'rows')} of ${fieldName}. Select another object and paste.`

/** What a paste says it did, before its notes. */
export const rowsPastedText = (
  mode: 'replace' | 'add',
  count: number,
  targets: number,
  notes: readonly string[] = [],
): string =>
  [
    `${mode === 'add' ? 'Added' : 'Pasted'} ${countOf(count, 'row', 'rows')}${
      targets > 1 ? ` on ${targets} objects` : ''
    }.`,
    ...notes,
  ].join(' ')

/** What the paste's question says above Replace rows and Add to rows (OP28). */
export function rowsPasteQuestion(input: {
  held: HeldFieldRows | null
  fieldName: string
  targets: number
  holding: number
}): string {
  const { held: copy, fieldName, targets, holding } = input
  const what = copy
    ? `${countOf(copy.rows.length, 'row', 'rows')} of ${copy.fieldName}${copy.from ? ` from ${copy.from}` : ''}`
    : `Rows of ${fieldName}`
  const onto = `onto ${countOf(targets, 'object', 'objects')}`
  return holding
    ? `${what}, ${onto}; ${countOf(holding, 'already holds', 'already hold')} rows`
    : `${what}, ${onto}`
}
