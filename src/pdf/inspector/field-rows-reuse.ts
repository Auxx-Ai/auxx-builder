/**
 * Rows that read the same keep their objects from one build to the next, so a row's
 * `withStableProps` holds and an edit renders the rows it changed. Nothing here decides what a row
 * depends on: a row is kept only when its whole content, every value of it, compares equal to the
 * new build's. So a formula, an inherited value, a unit or a total another field moved makes a
 * different row, and that row renders.
 */
import type { PdfFieldRow, PdfFieldRows } from './field-rows'
import type { PdfRowsTable } from './rows-table'

/** Equal all the way down: numbers by `Object.is`, functions by identity, a missing key differs. */
export function sameContent(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) {
    const other = b as unknown[]
    return a.length === other.length && a.every((item, at) => sameContent(item, other[at]))
  }
  // Nothing in a row is a class, a map or a set; one that came would compare unequal, not wrongly.
  if (
    Object.getPrototypeOf(a) !== Object.prototype ||
    Object.getPrototypeOf(b) !== Object.prototype
  )
    return false
  const before = a as Record<string, unknown>
  const after = b as Record<string, unknown>
  const keys = Object.keys(before)
  return (
    keys.length === Object.keys(after).length &&
    keys.every((key) => Object.hasOwn(after, key) && sameContent(before[key], after[key]))
  )
}

const kept = <T>(
  before: readonly T[] | undefined,
  after: readonly T[],
  keyOf: (item: T) => string,
): T[] => {
  const earlier = new Map((before ?? []).map((item) => [keyOf(item), item]))
  return after.map((item) => {
    const old = earlier.get(keyOf(item))
    return old !== undefined && sameContent(old, item) ? old : item
  })
}

const rowKey = (row: PdfFieldRow) => row.field.id
const tableKey = (table: PdfRowsTable) => `${table.field.id}:${table.ids.join()}`

/** `next`, holding `previous`'s row and table objects wherever they read the same. */
export function keepUnchangedRows(previous: PdfFieldRows | null, next: PdfFieldRows): PdfFieldRows {
  if (!previous || previous === next) return next
  return {
    ...next,
    rows: kept(previous.rows, next.rows, rowKey),
    ...(next.rowsTables
      ? { rowsTables: kept(previous.rowsTables, next.rowsTables, tableKey) }
      : {}),
  }
}
