import { parseFormula, type FormulaSyntax, type ParseFormulaResult } from '../../formula/formula'

/**
 * The grammar of every family formula (family-text-type-formulas FTF2): the default grammar plus
 * text in double quotes and text predicates (`contains`, `beginswith`, `endswith`). After digits
 * `"` stays inches (`12"`). Frozen, so `parseFormula` keeps its parses by text.
 */
export const FAMILY_FORMULA_SYNTAX: FormulaSyntax = Object.freeze({
  text: true,
  filterFunctions: true,
})

/** `parseFormula` with `FAMILY_FORMULA_SYNTAX`: the one way family code parses a formula. */
export function parseFamilyFormula(text: string): ParseFormulaResult {
  return parseFormula(text, FAMILY_FORMULA_SYNTAX)
}
