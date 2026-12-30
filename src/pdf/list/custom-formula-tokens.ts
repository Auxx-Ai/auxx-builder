/**
 * What the custom column formulas offer in the shared formula field: the names a formula or a rule
 * band's condition may read as `FormulaField` tokens (the quantities, the number and formula
 * columns, the other rule columns' band values and the project's fields (choice fields to compare
 * with text in quotes), in the order `customFormulaError` resolves them), and the live check (a
 * parse error where it is, else the column's fault, else two kinds of quantity, PO32).
 */
import { parseFormula } from '../../formula/formula'
import {
  checkFormulaUnits,
  type FormulaReadKind,
  takeoffQuantityUnit,
} from '../../formula/formula-units'
import type { FormulaFieldProblem, FormulaToken } from '../../ui/formula-field/formula-field'
import type { PdfCustomColumn } from '../model/markups-list'
import type { PdfField } from '../model/field'
import {
  CUSTOM_FORMULA_QUANTITIES,
  CUSTOM_FORMULA_SYNTAX,
  customFormulaError,
} from './custom-columns'

/** The names `column`'s formulas may read; never the column itself. */
export function customFormulaTokens(
  column: Pick<PdfCustomColumn, 'id'>,
  columns: readonly PdfCustomColumn[],
  fields: readonly PdfField[],
): FormulaToken[] {
  // `[Depth]` is Thickness's old name (PO13): a saved formula reads it, and no picker offers it.
  const tokens: FormulaToken[] = Object.entries(CUSTOM_FORMULA_QUANTITIES)
    .filter(([key]) => key !== 'depth')
    .map(([key, quantity]) => ({
      kind: 'variable',
      id: `quantity:${key}`,
      name: quantity.name,
      group: 'Quantities',
      description: "In the markup's units.",
    }))
  for (const other of columns) {
    if (other.id === column.id) continue
    if (other.kind === 'number' || other.kind === 'formula')
      tokens.push({
        kind: 'column',
        id: other.id,
        name: other.name,
        group: 'Columns',
        ...(other.kind === 'formula' && { description: other.expression ?? '' }),
      })
    if (other.kind === 'rule')
      tokens.push({
        kind: 'column',
        id: `${other.id}.value`,
        name: `${other.name}.value`,
        group: 'Rule band values',
      })
  }
  for (const field of fields) {
    // A Rows field reads through its totals, which `fields` lists beside it.
    if (field.kind === 'rows') continue
    tokens.push({
      kind: 'parameter',
      id: `field:${field.id}`,
      name: field.name,
      group: 'Fields',
      ...(field.kind === 'choice' && {
        description: `Compare with text in quotes: [${field.name}] = "…".`,
      }),
    })
  }
  return tokens
}

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`)

/** What a quantity a column names is, for the unit check; anything else is not told. */
function columnReadKind(name: string): FormulaReadKind {
  const key = name.trim().replace(/\s+/g, ' ').toLowerCase()
  if (!Object.hasOwn(CUSTOM_FORMULA_QUANTITIES, key)) return 'unknown'
  const { quantity } = CUSTOM_FORMULA_QUANTITIES[key as keyof typeof CUSTOM_FORMULA_QUANTITIES]
  switch (quantity) {
    case 'length':
    case 'area':
    case 'volume':
    case 'count':
      return takeoffQuantityUnit(quantity)
    case 'wall-area':
      return takeoffQuantityUnit('area')
    case 'percent':
      return {}
    default:
      return 'unknown'
  }
}

/**
 * The live check of a formula of `column` (its formula, or one band's condition of a rule column):
 * where it does not parse, else what `customFormulaError` finds (a name nothing has, a loop).
 */
export const customFormulaCheck =
  (
    column: Pick<PdfCustomColumn, 'id'>,
    columns: readonly PdfCustomColumn[],
    fields: readonly PdfField[],
  ) =>
  (text: string): FormulaFieldProblem[] => {
    if (!text.trim()) return []
    const parsed = parseFormula(text, CUSTOM_FORMULA_SYNTAX)
    if (!parsed.ok) return [{ message: sentence(parsed.error), from: parsed.from, to: parsed.to }]
    const error = customFormulaError(
      { id: column.id, kind: 'formula', expression: text },
      columns,
      fields,
    )
    if (error) return [{ message: error }]
    // PO32: two kinds refused as typed, as a field's formula. A bare number stays free: a column reads
    // in the units its row shows, so no raw millimetres, and a saved one has no one unit to write.
    const units = checkFormulaUnits(parsed.ast, columnReadKind, { plainNumbersFree: true })
    return units.ok ? [] : [{ message: units.error }]
  }
