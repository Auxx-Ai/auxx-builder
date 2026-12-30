/**
 * The grid's one CSV writer: the rows of a row model as the grid shows them (groups, children,
 * notes, subtotals and the total, labels indented by depth), optionally followed by plain-number
 * columns (`<heading> (number)`, and `<heading> (unit)` for amounts) a spreadsheet can sum. It
 * follows the rules the builder's three writers share (`src/exports/schedule-csv.ts`,
 * `src/pdf/list/csv.ts`, `summaryCsv` in `src/pdf/takeoff/summary.ts`): RFC 4180 fields, quoted
 * with edge spaces so indents survive, a formula guard on text, CRLF line ends and the byte order
 * mark left to the download. Those can move onto this one as their tables move onto the grid.
 */
import type { GridColumn } from './fields'
import type { GridRow } from './types'

/** Spaces per depth step of a label (as the schedule CSV). */
export const CSV_INDENT = '  '
export const CSV_LINE_END = '\r\n'
/** Excel reads a UTF-8 file as such only with a byte order mark; add it when downloading. */
export const CSV_BOM = '﻿'
/** Decimals of a plain number (enough for every unit; no float noise). */
const PLAIN_DECIMALS = 6

/** A field per RFC 4180, quoted when it holds a quote, comma, line break or edge spaces. */
export const csvField = (text: string): string =>
  /[",\r\n]/.test(text) || text !== text.trim() ? `"${text.replace(/"/g, '""')}"` : text

/** Text a spreadsheet would run as a formula is written after a single quote, which makes it text. */
export const csvText = (text: string, numeric: boolean): string =>
  !numeric && /^[=+\-@\t\r]/.test(text) ? `'${text}` : text

export const plainNumber = (value: number): string => String(Number(value.toFixed(PLAIN_DECIMALS)))

export interface GridCsvOptions {
  /**
   * Plain-number columns after the shown ones, for the numeric columns. Default false. A function
   * picks the numeric columns that take them (the Summary's quantity columns).
   */
  plainNumbers?: boolean | ((column: GridColumn) => boolean)
  /** The depth the label of a row at depth 0 starts from (lines of a grouped view are deeper). */
  baseDepth?: number
}

const NUMERIC = new Set(['number', 'money', 'percent', 'amount'])

/** The rows as CSV text, a header line first (no byte order mark). */
export function gridCsv(
  rows: readonly GridRow[],
  columns: readonly GridColumn[],
  options: GridCsvOptions = {},
): string {
  const pick = options.plainNumbers
  const plain = pick
    ? columns.filter((c) => NUMERIC.has(c.field.type) && (pick === true || pick(c)))
    : ([] as GridColumn[])
  const header = [
    ...columns.map((c) => csvText(c.header, false)),
    ...plain.flatMap((c) =>
      c.field.isUnit
        ? [csvText(`${c.header} (number)`, false), csvText(`${c.header} (unit)`, false)]
        : [csvText(`${c.header} (number)`, false)],
    ),
  ]
  const lines = [header.map(csvField).join(',')]
  const base = options.baseDepth ?? 0
  for (const row of rows) {
    if (row.kind === 'placeholder') continue
    const fields = columns.map((column, c) => {
      const label = c === 0 && row.kind !== 'line' && row.label
      const text = label || column.field.format(row.values[column.id])
      if (!text) return ''
      const indent = c === 0 ? CSV_INDENT.repeat(Math.max(0, row.depth - base)) : ''
      return indent + csvText(text, !label && NUMERIC.has(column.field.type))
    })
    for (const column of plain) {
      const clip = column.field.clip(row.values[column.id])
      const n = clip[0]?.number
      fields.push(n === undefined ? '' : plainNumber(n))
      if (column.field.isUnit) fields.push(n === undefined ? '' : (clip[1]?.text ?? ''))
    }
    lines.push(fields.map(csvField).join(','))
  }
  return lines.map((line) => line + CSV_LINE_END).join('')
}
