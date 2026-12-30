/**
 * The formula functions a host answers (`EvaluateFormulaOptions`): DFE2's `size_lookup` (a
 * family's lookup tables) and FR-1's `section_extent` (a member family's section). Split from
 * `formula.ts`, which re-exports what callers read.
 */
import type { FormulaFunctionInfo, FormulaNode, FormulaQuantity, FormulaValue } from './formula'

/**
 * DFE2: `size_lookup(table, column, default, key1, key2?, …)`, Revit's lookup into a family's
 * tables (`EvaluateFormulaOptions.sizeLookup`). In every dialect, a word only when called.
 */
export const FORMULA_SIZE_LOOKUP = 'size_lookup'
/**
 * `section_extent("min_u" | "max_u" | "min_v" | "max_v")`, the extent of a member family's own
 * section with the values being evaluated, in millimetres from the family's origin (u along the
 * profile's X, v along its Y). The member family answers it
 * (`EvaluateFormulaOptions.sectionExtent`); elsewhere it is a formula error. In every dialect, a
 * word only when called; its one argument is a side in quotes.
 */
export const FORMULA_SECTION_EXTENT = 'section_extent'
/** The sides `section_extent` reads. */
export const FORMULA_SECTION_EXTENT_SIDES = ['min_u', 'max_u', 'min_v', 'max_v'] as const
export type FormulaSectionExtentSide = (typeof FORMULA_SECTION_EXTENT_SIDES)[number]
export const isSectionExtentSide = (value: string): value is FormulaSectionExtentSide =>
  (FORMULA_SECTION_EXTENT_SIDES as readonly string[]).includes(value)

/** Whether `word` is a host function (a word only when called; its quoted arguments read in any syntax). */
export const isHostFunction = (
  word: string,
): word is typeof FORMULA_SIZE_LOOKUP | typeof FORMULA_SECTION_EXTENT =>
  word === FORMULA_SIZE_LOOKUP || word === FORMULA_SECTION_EXTENT

/** The pickers' and help's entries of the host functions (in `FORMULA_FUNCTIONS`, in order). */
export const HOST_FUNCTION_INFOS: readonly FormulaFunctionInfo[] = [
  {
    name: FORMULA_SIZE_LOOKUP,
    signature: 'size_lookup(table, "column", default, key, …)',
    description:
      'A value from the family’s lookup table: the column of the row whose key columns match the keys in order, else the default.',
    example: 'size_lookup(Pipe_sizes, "OD", 0, Diameter)',
    dialect: 'core',
  },
  {
    name: FORMULA_SECTION_EXTENT,
    signature: 'section_extent("min_u" | "max_u" | "min_v" | "max_v")',
    description:
      'In a member family: where its section ends on one side, from the origin (u across, v up).',
    example: 'section_extent("min_u")',
    dialect: 'core',
  },
]

/**
 * The host's answer to `size_lookup` (DFE2): the value of the column in the row whose key columns
 * match the keys in order, with the column's kind (a number for a length in mm or an angle in
 * degrees, text, yes/no, or a quantity in a unit of the registry); undefined when no row matches (the
 * formula's default stands); `{ error }` when the table or the column is missing or a key cannot be
 * compared, which the formula reports.
 */
export type FormulaSizeLookupAnswer = FormulaValue | FormulaQuantity | { error: string } | undefined
/** `size_lookup`'s question: the table and column as written, and the keys' values in order. */
export type FormulaSizeLookup = (
  table: string,
  column: string,
  keys: readonly FormulaValue[],
) => FormulaSizeLookupAnswer

/** The parser's refusal of a `section_extent` call without one side in quotes. */
export const SECTION_EXTENT_ARGS_REFUSAL =
  '`section_extent` needs one side in quotes: section_extent("min_u"), "max_u", "min_v" or "max_v"'

/** Whether `args` are `section_extent`'s one side in quotes. */
export const sectionExtentArgsOk = (args: readonly FormulaNode[]): boolean =>
  args.length === 1 && args[0].type === 'text' && isSectionExtentSide(args[0].value)

/**
 * `section_extent`'s value for its (checked) `args` from the host's `sectionExtent`, or the
 * formula error (text) when there is no host or no section to measure.
 */
export function sectionExtentValue(
  sectionExtent: ((side: FormulaSectionExtentSide) => number | undefined) | undefined,
  args: readonly FormulaNode[],
): number | string {
  if (!sectionExtent) return '`section_extent` is only for member families'
  const side = (args[0] as Extract<FormulaNode, { type: 'text' }>).value
  const value = isSectionExtentSide(side) ? sectionExtent(side) : undefined
  if (value === undefined || !Number.isFinite(value))
    return '`section_extent` has no section to measure'
  return value
}

/** Whether the formula calls `fn` anywhere (`section_extent`). */
export function formulaCalls(ast: FormulaNode, fn: string): boolean {
  switch (ast.type) {
    case 'call':
      return ast.fn === fn || ast.args.some((arg) => formulaCalls(arg, fn))
    case 'named':
      return formulaCalls(ast.body, fn)
    case 'unary':
      return formulaCalls(ast.operand, fn)
    case 'binary':
      return formulaCalls(ast.left, fn) || formulaCalls(ast.right, fn)
    default:
      return false
  }
}
