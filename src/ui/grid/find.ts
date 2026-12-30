/**
 * Find and replace in the grid (Behaviour: "⌘F finds in the view; find and replace over a field,
 * with a preview of the lines affected"). Pure: matches over the rows shown, and a replace as one
 * `GridEdit` with its preview, which the grid commits as one undo step.
 */
import type { EditPlan, GridData, SkipReasons } from './clipboard'
import type { CoerceReason, GridEdit } from './types'

export interface FindOptions {
  /** One column to look in; all columns when absent. */
  columnId?: string | null
  matchCase?: boolean
}

export interface FindMatch {
  rowIndex: number
  colIndex: number
  rowId: string
  columnId: string
  /** The cell's text as shown. */
  text: string
}

/** Adjustable: matches listed at most, so a one-letter search over a large view stays quick. */
export const FIND_LIMIT = 5000

function needle(query: string, matchCase: boolean) {
  return matchCase ? query : query.toLowerCase()
}

/** Every cell of a line whose text as shown contains `query`, row by row (at most `FIND_LIMIT`). */
export function findMatches(data: GridData, query: string, options: FindOptions = {}): FindMatch[] {
  if (query === '') return []
  const q = needle(query, !!options.matchCase)
  const out: FindMatch[] = []
  const cols = data.columns
    .map((column, colIndex) => ({ column, colIndex }))
    .filter(({ column }) => !options.columnId || column.id === options.columnId)
  for (let r = 0; r < data.rows.length; r++) {
    const row = data.rows[r]
    if (row.kind !== 'line') continue
    for (const { column, colIndex } of cols) {
      const text = column.field.format(row.values[column.id])
      if (text === '') continue
      if ((options.matchCase ? text : text.toLowerCase()).includes(q)) {
        out.push({ rowIndex: r, colIndex, rowId: row.id, columnId: column.id, text })
        if (out.length >= FIND_LIMIT) return out
      }
    }
  }
  return out
}

/**
 * The match to go to from the cell at (row, column): the first after it (before it, `backwards`),
 * wrapping around; -1 when there are none.
 */
export function nextMatch(
  matches: readonly FindMatch[],
  from: { rowIndex: number; colIndex: number } | null,
  backwards = false,
): number {
  if (matches.length === 0) return -1
  if (!from) return backwards ? matches.length - 1 : 0
  const after = (m: FindMatch) =>
    m.rowIndex > from.rowIndex || (m.rowIndex === from.rowIndex && m.colIndex > from.colIndex)
  const before = (m: FindMatch) =>
    m.rowIndex < from.rowIndex || (m.rowIndex === from.rowIndex && m.colIndex < from.colIndex)
  if (backwards) {
    for (let i = matches.length - 1; i >= 0; i--) if (before(matches[i])) return i
    return matches.length - 1
  }
  const i = matches.findIndex(after)
  return i === -1 ? 0 : i
}

function replaceAll(text: string, query: string, replacement: string, matchCase: boolean) {
  if (matchCase) return text.split(query).join(replacement)
  const lower = text.toLowerCase()
  const q = query.toLowerCase()
  let out = ''
  let at = 0
  for (let i = lower.indexOf(q); i !== -1; i = lower.indexOf(q, at)) {
    out += text.slice(at, i) + replacement
    at = i + q.length
  }
  return out + text.slice(at)
}

/** One line of the replace preview. */
export interface ReplaceChange {
  rowId: string
  columnId: string
  rowIndex: number
  before: string
  /** The new text, as the cell will show it; the reason when the cell cannot take it. */
  after: string
  skipped?: CoerceReason
}

/**
 * Replace over the matches: each cell's editor text with `query` replaced, parsed by the cell's
 * field (the text as shown when the match is only there, as "$1,200" against `1200`). Read-only
 * cells and text that does not parse are skipped and counted. One `GridEdit` for all of it.
 */
export function planReplace(
  matches: readonly FindMatch[],
  query: string,
  replacement: string,
  data: GridData,
  options: FindOptions = {},
): EditPlan & { changes: ReplaceChange[] } {
  const matchCase = !!options.matchCase
  const edit: GridEdit = { kind: 'edit', updates: [], newRows: [] }
  const skipped: SkipReasons = new Map()
  const changes: ReplaceChange[] = []
  const skip = (change: ReplaceChange, reason: CoerceReason) => {
    skipped.set(reason, (skipped.get(reason) ?? 0) + 1)
    changes.push({ ...change, skipped: reason })
  }
  let top = Number.POSITIVE_INFINITY
  let bottom = -1
  let left = Number.POSITIVE_INFINITY
  let right = -1
  for (const m of matches) {
    const row = data.rows[m.rowIndex]
    const column = data.columns[m.colIndex]
    if (!row || !column || row.id !== m.rowId) continue
    const value = row.values[column.id]
    const base = { rowId: m.rowId, columnId: m.columnId, rowIndex: m.rowIndex, before: m.text }
    if (!column.editable || !data.isEditable(row, column.id)) {
      skip({ ...base, after: m.text }, 'read-only')
      continue
    }
    const seed = column.field.seed(value)
    const source = needle(seed, matchCase).includes(needle(query, matchCase)) ? seed : m.text
    const text = replaceAll(source, query, replacement, matchCase)
    const parsed = column.field.parse(text)
    if (!parsed.ok) {
      skip({ ...base, after: text }, parsed.reason)
      continue
    }
    const after = column.field.format(parsed.value)
    if (after === m.text && column.field.seed(parsed.value) === seed) continue
    edit.updates.push({ rowId: row.id, columnId: column.id, value: parsed.value })
    changes.push({ ...base, after })
    top = Math.min(top, m.rowIndex)
    bottom = Math.max(bottom, m.rowIndex)
    left = Math.min(left, m.colIndex)
    right = Math.max(right, m.colIndex)
  }
  const selection =
    bottom < 0 ? { top: 0, bottom: 0, left: 0, right: 0 } : { top, bottom, left, right }
  return { edit, skipped, selection, changes }
}
