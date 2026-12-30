/**
 * The tables of an OST database as plain rows: the reader (`read.ts`) asks for tables and columns
 * by name through this interface, so it runs on `mdb-reader` in production (`mdb.ts`) and on plain
 * arrays in tests (`arrayTables`), and every cell is turned into a number, text or flag here,
 * whatever type the database gave it.
 */

export type OstRow = Readonly<Record<string, unknown>>

export interface OstTables {
  /** The user tables of the database. */
  names(): readonly string[]
  columns(table: string): readonly string[]
  rowCount(table: string): number
  /** Every row with only `columns` (each of which the table has). */
  rows(table: string, columns: readonly string[]): readonly OstRow[]
}

/** Tables from arrays of rows; a table's columns are its `columns` entry or its rows' keys. */
export function arrayTables(
  tables: Readonly<Record<string, readonly OstRow[]>>,
  columns: Readonly<Record<string, readonly string[]>> = {},
): OstTables {
  const columnsOf = (table: string) =>
    columns[table] ?? [...new Set((tables[table] ?? []).flatMap((row) => Object.keys(row)))]
  return {
    names: () => Object.keys(tables),
    columns: columnsOf,
    rowCount: (table) => tables[table]?.length ?? 0,
    rows: (table, wanted) =>
      (tables[table] ?? []).map((row) =>
        Object.fromEntries(wanted.map((column) => [column, row[column] ?? null])),
      ),
  }
}

const latin1 = new TextDecoder('latin1')

/** A number cell, or null. */
export const num = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value)
    ? value
    : typeof value === 'bigint'
      ? Number(value)
      : typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))
        ? Number(value)
        : null

/** A text cell (memo and binary columns arrive as bytes), or null; trailing NULs dropped. */
export const text = (value: unknown): string | null => {
  if (typeof value === 'string') return value.replace(/\0+$/, '')
  if (value instanceof Uint8Array) return latin1.decode(value).replace(/\0+$/, '')
  return null
}

export const flag = (value: unknown): boolean => value === true || value === 1 || value === -1
