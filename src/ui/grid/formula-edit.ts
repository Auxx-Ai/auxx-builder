/**
 * Formula cells in the grid's editor: which editor a cell opens in, and what its commit writes.
 * Pure: no React. The formula's language is the host's; the grid only knows that a formula starts
 * with `=` and that the host writes a `GridFormulaValue` it gets through the adapter.
 */
import { type GridField, type GridFormulaValue } from './fields'
import { quickMathFormulaTail } from './quick-math'
import type { GridRow, ParseResult } from './types'

/** Whether editor text is a formula: it starts with `=`. */
export const isFormulaText = (text: string) => text.startsWith('=')

/** A formula's text without its `=` (and the spaces around it). */
export const formulaBody = (text: string) => (isFormulaText(text) ? text.slice(1) : text).trim()

/** The formula editor's text for a formula the cell holds: shown with its `=`. */
export const formulaDraft = (formula: string) => (isFormulaText(formula) ? formula : `=${formula}`)

/**
 * The draft the `=` key over an on-screen keyboard starts: bare over the value the cell opened with,
 * as `=` typed on the cell, so a cell tapped next follows it (`=0` and a reference is no formula);
 * with what was typed since, that text is kept.
 */
export const formulaKeyDraft = (draft: string, initial: string | null) =>
  draft === initial ? '=' : `=${draft}`

/** The formula a line's cell holds (`GridFormulaEditor.formulaOf`), or null: a value, no hook. */
export function heldFormula(field: GridField, row: GridRow, columnId: string): string | null {
  if (!field.formula || row.kind === 'placeholder') return null
  return field.formula.formulaOf(row, columnId)
}

/**
 * How an edit opens on a cell: `formula` (the host's formula editor) when the field has one and
 * either the typed text starts with `=` or, opened with no text (Enter, F2, a double click, a click
 * to edit), the cell holds a formula; `refused` with the host's reason when `=` is typed on a cell
 * that cannot hold one; else `plain` (the text editor, a choice list, a picker, as before). The
 * initial text is the formula with its `=` when it opens on a held formula.
 */
export type EditOpening =
  | { kind: 'plain'; initial: string }
  | { kind: 'formula'; initial: string }
  | { kind: 'refused'; reason: string }

export function editOpening(
  field: GridField,
  row: GridRow,
  columnId: string,
  typed: string | null,
): EditOpening {
  const formula = field.formula
  if (typed !== null) {
    if (!formula || !isFormulaText(typed)) return { kind: 'plain', initial: typed }
    const reason = formula.refusal?.(row, columnId) ?? null
    return reason ? { kind: 'refused', reason } : { kind: 'formula', initial: typed }
  }
  const held = heldFormula(field, row, columnId)
  return held === null
    ? { kind: 'plain', initial: field.seed(row.values[columnId]) }
    : { kind: 'formula', initial: formulaDraft(held) }
}

/** Whether the plain text editor hands over to the formula editor at this draft (`=…`). */
export function switchesToFormula(field: GridField, row: GridRow, columnId: string, draft: string) {
  return !!field.formula && isFormulaText(draft) && !field.formula.refusal?.(row, columnId)
}

/** What an editor's commit writes: the value, and whether it is the cell's as it is (no write). */
export type EditCommit =
  | { ok: true; value: unknown; unchanged: boolean }
  | Extract<ParseResult, { ok: false }>

/**
 * The value an editor's commit writes to a cell (`cell`: its value and held formula; null for the
 * placeholder row, which adds a line).
 *
 * - The formula editor (`asFormula`): a `GridFormulaValue` of the text after the `=`, unchanged
 *   when the cell holds that formula already; nothing after the `=` clears the cell.
 * - The text editor over a cell that holds a formula: quick math on the value (`*2`, `+10%`) wraps
 *   the formula (`(F)*2`, CF6); other text is a value (quick math's result, or `parse`'s), which
 *   replaces the formula, so it is never unchanged, even when it equals the formula's result.
 * - Otherwise as the text editor always wrote: quick math first, then `parse`.
 */
export function editCommit(
  field: GridField,
  draft: string,
  cell: { value: unknown; formula: string | null } | null,
  asFormula: boolean,
): EditCommit {
  if (asFormula) {
    const body = formulaBody(draft)
    if (body === '') {
      const cleared = field.parse('')
      if (!cleared.ok) return cleared
      const unchanged = cell ? cell.formula === null && field.seed(cell.value) === '' : true
      return { ok: true, value: cleared.value, unchanged }
    }
    const value: GridFormulaValue = { formula: body }
    return { ok: true, value, unchanged: cell?.formula === body }
  }
  const held = cell?.formula ?? null
  if (held !== null) {
    const tail = quickMathFormulaTail(draft)
    if (tail !== null) {
      const value: GridFormulaValue = { formula: `(${held})${tail}` }
      return { ok: true, value, unchanged: false }
    }
  }
  const parsed = field.calc?.(draft, cell ? cell.value : undefined) ?? field.parse(draft)
  if (!parsed.ok) return parsed
  const unchanged = cell ? held === null && field.seed(cell.value) === draft : parsed.value === null
  return { ok: true, value: parsed.value, unchanged }
}
