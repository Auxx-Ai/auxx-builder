/**
 * What a hole is worth to a formula and a total: shared by the field resolver
 * (`takeoff/field-values.ts`) and a condition's formulas (`condition-formulas.ts`), as
 * `rows-read.ts` is. Pure; what each reads of the object comes in as a function.
 */
import { evaluateFormula, parseFormula, type FormulaNode } from '../../formula/formula'
import { FIELD_FORMULA_SYNTAX } from '../model/condition-formula'
import { isHoleField, type PdfField, type PdfFieldValue } from '../model/field'
import { fieldChoiceNames, fieldValueFrom } from '../model/field-formula-result'
import { HOLE_MEASURE_NAMES, type HoleMeasureKind } from '../../project-records/hole-measures'
import type { RealHole } from './quantities'

const fold = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase()

/** Why a hole's formula may not read a total by value (HF9): it would read what it decides. */
export const holeFormulaTotalMessage = (fieldName: string, read: string): string =>
  `${fieldName} is worked out per hole, so it cannot read [${read}], a total by hole values.`

/**
 * What one hole adds to a measure of `kind`: a seam notch its share of the count, and its own part of
 * the area and the edge (HF11), so the pieces of a hole add up to the hole.
 */
export function holeMeasureOf(hole: RealHole, kind: HoleMeasureKind): number {
  if (kind === 'count') return hole.share ?? 1
  return kind === 'area' ? hole.areaMm2 : hole.perimeterMm
}

/**
 * What `[Hole area]` and `[Hole perimeter]` read inside a hole's formula (HF9), real mm² or mm:
 * undefined for any other name. A notch's area is the whole hole's, so its pieces read one size (the
 * size rule's read since `STV-5`); its perimeter is its own run, the only length a piece knows.
 */
export function holeOwnRead(hole: RealHole, name: string): number | undefined {
  const key = fold(name)
  if (key === fold(HOLE_MEASURE_NAMES.area)) return hole.areaMm2 / (hole.share ?? 1)
  if (key === fold(HOLE_MEASURE_NAMES.perimeter)) return hole.perimeterMm
  return undefined
}

/** Whether a name is one a hole's formula reads of the hole (`holeOwnRead`). */
export const isHoleOwnName = (name: string): boolean => {
  const key = fold(name)
  return key === fold(HOLE_MEASURE_NAMES.area) || key === fold(HOLE_MEASURE_NAMES.perimeter)
}

/** Whether `value`, a hole's value of a holes field, holds the choice named `name` (case aside). */
export function holeValueHolds(value: PdfFieldValue | null | undefined, name: string): boolean {
  const key = fold(name)
  return fieldChoiceNames(value).some((each) => fold(each) === key)
}

/** The holes fields of a list, in no particular order. */
export const holeFieldsIn = <F extends { appliesTo?: PdfField['appliesTo'] }>(
  fields: readonly F[] | undefined,
): F[] => (fields ?? []).filter(isHoleField)

const parsed = new Map<string, FormulaNode | null>()

function astOf(text: string): FormulaNode | null {
  let ast = parsed.get(text)
  if (ast === undefined) {
    const result = parseFormula(text, FIELD_FORMULA_SYNTAX)
    ast = result.ok ? (result.ast as FormulaNode) : null
    if (parsed.size > 5_000) parsed.clear()
    parsed.set(text, ast)
  }
  return ast
}

/**
 * `text`, a holes field's formula default, worked out for `hole`: `read` gives every name but the
 * hole's own. Null: a name without a value, or a result that is no value of the field. For a
 * condition's formulas, which show no error: the resolver has its own read, with cycles named.
 */
export function holeFormulaValue(
  field: PdfField,
  hole: RealHole,
  text: string,
  read: (name: string) => number | string | undefined,
): PdfFieldValue | null {
  const ast = astOf(text)
  if (!ast) return null
  const evaluated = evaluateFormula(ast, (name) => holeOwnRead(hole, name) ?? read(name))
  if (!evaluated.ok) return null
  const worked = fieldValueFrom(field, evaluated.value)
  return worked.error ? null : worked.value
}
