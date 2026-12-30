/** `unitFormulaSyntax`: the estimating formula dialect over a registry of units (`formula.ts`). */
import type { FormulaSyntax, FormulaUnitInfo } from './formula'
import {
  ESTIMATING_UNITS,
  type EstimatingUnit,
  findEstimatingUnit,
  formulaUnitIn,
} from '../units/estimating'

/**
 * The syntax and unit registry of estimating formulas over a registry of units (the built-in
 * estimating units by default): text, unit literals of the registry (`12in`, `27CY`), and the
 * registry for `convert` and the result's unit.
 */
export function unitFormulaSyntax(
  registry: readonly EstimatingUnit[] = ESTIMATING_UNITS,
  syntax: FormulaSyntax = {},
): { syntax: FormulaSyntax; units: (code: string) => FormulaUnitInfo | undefined } {
  const read = new Map<string, FormulaUnitInfo | undefined>()
  return {
    syntax: {
      ...syntax,
      text: true,
      units: (code) => findEstimatingUnit(code, registry)?.code,
    },
    units: (code) => {
      let held = read.get(code)
      if (!held && !read.has(code)) {
        const unit = findEstimatingUnit(code, registry)
        held = unit && formulaUnitIn(unit, registry)
        read.set(code, held)
      }
      return held
    },
  }
}
