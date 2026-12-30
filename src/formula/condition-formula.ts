/**
 * A condition's Formulas as a row reads them (`WB-Z-rows`). The drawing's own figures come from
 * `src/pdf/measure/condition-formulas.ts`, which sees the geometry; this is what a correction does
 * to them, for readers that hold a row's measures and no drawing.
 *
 * Each formula is worked out twice, from what the drawing gave and from what the corrections make of
 * it, and what it moved by is added to the drawing's figure, so a zone's multiplier, already in that
 * figure, stands. A formula that reads anything the row cannot say stays as the drawing gave it.
 */
import { type FormulaNode, type FormulaSyntax, evaluateFormula, parseFormula } from './formula'

/**
 * Names only in brackets, as the Markups List's custom columns (`[Net height]`), and quantities with
 * their unit (`50000000 mm²`, PO35), so a field's formula with a written unit reads here as it does in
 * the field's own syntax. Text and `? :` stay out: such a formula has never given a quantity here.
 */
export const CONDITION_FORMULA_SYNTAX: FormulaSyntax = Object.freeze({
  bracketedNamesOnly: true,
  quantityLiterals: true,
})

/**
 * A field's formula default: names in brackets as a condition's Formulas, and text in double
 * quotes, so a choice field can be worked out (`if([Object Area] > 50000000, "Large", "Small")`),
 * also written `[Object Area] > 50 m² ? "Large": "Small"` (F25).
 */
export const FIELD_FORMULA_SYNTAX: FormulaSyntax = Object.freeze({
  bracketedNamesOnly: true,
  text: true,
  conditionalOperator: true,
  quantityLiterals: true,
})

/** One formula of a condition, as the quantity port lists it. */
export interface RowFormula {
  name: string
  formula: string
}

/** What a row gives a formula to read. */
export interface RowFormulaReads {
  measures?: readonly { name: string; value: number | null }[]
  inputs?: readonly { name: string; value: number | string | boolean | null }[]
  /** Inputs the upgrade made from fixed fields: formulas read them as any other. */
  quietInputs?: readonly { name: string; value: number | string | boolean | null }[]
  /** The row's Deduct and Waste, which are no measures. */
  formulaSizes?: { deductMm?: number; wastePercent?: number }
}

/** What the row's corrections make of a measure the drawing gave as `drawn`. */
export type CorrectedRead = (name: string, drawn: number | null) => number | null

/** By lower-case name, what each formula moved by; a formula that did not move is left out. */
export type FormulaMoves = (corrected: CorrectedRead) => ReadonlyMap<string, number>

const parsed = new Map<string, FormulaNode | null>()

function astOf(text: string): FormulaNode | null {
  let ast = parsed.get(text)
  if (ast === undefined) {
    const result = parseFormula(text, CONDITION_FORMULA_SYNTAX)
    ast = result.ok ? result.ast : null
    parsed.set(text, ast)
  }
  return ast
}

const fold = (name: string) => name.trim().toLowerCase()

function valueOf(formula: RowFormula, read: (name: string) => number | string | undefined) {
  const ast = astOf(formula.formula)
  if (!ast) return undefined
  const result = evaluateFormula(ast, read)
  return result.ok && typeof result.value === 'number' && Number.isFinite(result.value)
    ? result.value
    : undefined
}

/**
 * What `formulas` come to on a row with no drawing: a hand row ("To check" item 3). In list order,
 * a later one reading an earlier one, over what the row holds; `none` says what the row has none of
 * and so reads 0, as a drawing with no holes does. A formula reading anything else the row cannot
 * say has no value, so it is left out. Bare numbers, as `rowFormulaMoves`.
 */
export function rowFormulaValues(
  formulas: readonly RowFormula[] | undefined,
  row: RowFormulaReads,
  none: (name: string) => boolean,
): ReadonlyMap<string, number> {
  const values = new Map<string, number>()
  if (!formulas?.length) return values
  const reads = new Map<string, number | string>()
  for (const { name, value } of [...(row.inputs ?? []), ...(row.quietInputs ?? [])])
    if (value !== null) reads.set(fold(name), typeof value === 'boolean' ? (value ? 1 : 0) : value)
  for (const { name, value } of row.measures ?? []) if (value !== null) reads.set(fold(name), value)
  const read = (name: string): number | string | undefined =>
    reads.get(fold(name)) ?? (none(name) ? 0 : undefined)
  for (const formula of formulas) {
    const value = valueOf(formula, read)
    if (value === undefined) continue
    values.set(formula.name, value)
    if (!reads.has(fold(formula.name))) reads.set(fold(formula.name), value)
  }
  return values
}

/** How `formulas` move over `row` under a correction; undefined when there are none. */
export function rowFormulaMoves(
  formulas: readonly RowFormula[] | undefined,
  row: RowFormulaReads,
): FormulaMoves | undefined {
  if (!formulas?.length) return undefined
  const inputs = new Map<string, number | string>()
  for (const { name, value } of [...(row.inputs ?? []), ...(row.quietInputs ?? [])])
    if (value !== null) inputs.set(fold(name), typeof value === 'boolean' ? (value ? 1 : 0) : value)
  const measures = new Map((row.measures ?? []).map(({ name, value }) => [fold(name), value]))
  const reader =
    (done: ReadonlyMap<string, number>, measure: CorrectedRead) =>
    (name: string): number | string | undefined => {
      const key = fold(name)
      const earlier = done.get(key)
      if (earlier !== undefined) return earlier
      const input = inputs.get(key)
      if (input !== undefined) return input
      if (measures.has(key)) return measure(name, measures.get(key) ?? null) ?? undefined
      // Blank reads as none, as the drawing's own reader has it.
      if (key === 'deduct') return row.formulaSizes?.deductMm ?? 0
      if (key === 'waste') return row.formulaSizes?.wastePercent ?? 0
      return undefined
    }
  return (corrected) => {
    const moved = new Map<string, number>()
    const before = new Map<string, number>()
    const after = new Map<string, number>()
    const readBefore = reader(before, (_name, drawn) => drawn)
    const readAfter = reader(after, corrected)
    for (const formula of formulas) {
      const was = valueOf(formula, readBefore)
      const now = valueOf(formula, readAfter)
      if (was === undefined || now === undefined) continue
      const key = fold(formula.name)
      const own = corrected(formula.name, null)
      before.set(key, was)
      after.set(key, own ?? now)
      if (own === null && now !== was) moved.set(key, now - was)
    }
    return moved
  }
}
