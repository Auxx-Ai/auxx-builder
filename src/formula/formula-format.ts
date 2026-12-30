/**
 * Formula text from a parse tree, and a value as a field shows it (formula.ts, "Formatting"), with
 * the reserved words a parameter name cannot be.
 */
import { formatDegrees } from '../units/angle'
import type { DisplayPreferences } from '../units/display'
import { formatLength, type LengthUnits } from '../units/length'
import type { FormulaKind, FormulaNode, FormulaValue } from './formula'
import { formulaTextLiteral } from './formula-text-literal'

/** Words a parameter name cannot be (compared case-insensitively); the UI slugs around them. */
const FORMULA_RESERVED_WORDS = [
  'and',
  'or',
  'not',
  'if',
  'min',
  'max',
  'floor',
  'ceil',
  'round',
  'sin',
  'cos',
  'tan',
  'asin',
  'acos',
  'atan',
  'atan2',
  'sqrt',
  'abs',
  'pi',
  'yes',
  'no',
  'true',
  'false',
] as const

const reserved = new Set<string>(FORMULA_RESERVED_WORDS)
/** Whether `name` is a formula keyword and so cannot name a parameter. */
export const isFormulaReservedWord = (name: string): boolean => reserved.has(name.toLowerCase())

/** The comparison operators, which bind below arithmetic. */
export const COMPARISON_OPERATORS: ReadonlySet<string> = new Set(['<', '<=', '>', '>=', '=', '!='])

const precedence = (node: FormulaNode): number => {
  if (node.type === 'binary') {
    if (node.op === 'or') return 1
    if (node.op === 'and') return 2
    if (COMPARISON_OPERATORS.has(node.op)) return 4
    if (node.op === '+' || node.op === '-') return 5
    if (node.op === '^') return 8
    return 6
  }
  if (node.type === 'unary') return node.op === 'not' ? 3 : 7
  return 9
}

/** Canonical text: ASCII operators spaced, `yes`/`no`, lowercase keywords, minimal parentheses. */
export function formatFormula(ast: FormulaNode): string {
  const wrap = (node: FormulaNode, parens: boolean) =>
    parens ? `(${formatFormula(node)})` : formatFormula(node)
  switch (ast.type) {
    case 'number':
      return ast.text
    case 'boolean':
      return ast.value ? 'yes' : 'no'
    case 'text':
      return formulaTextLiteral(ast.value)
    case 'pi':
      return 'pi'
    case 'named':
    case 'name': {
      const name =
        /^[\p{L}_][\p{L}\p{N}_]*$/u.test(ast.name) && !isFormulaReservedWord(ast.name)
          ? ast.name
          : `[${ast.name}]`
      return ast.type === 'name' && ast.member !== undefined ? `${name}.${ast.member}` : name
    }
    case 'call':
      return `${ast.fn}(${ast.args.map(formatFormula).join(', ')})`
    case 'unary':
      return ast.op === 'not'
        ? `not ${wrap(ast.operand, precedence(ast.operand) < 3)}`
        : `-${wrap(ast.operand, precedence(ast.operand) < 7)}`
    case 'binary': {
      const own = precedence(ast)
      // Right-associative: the base needs parentheses for a power or a sign (`(-2) ^ 2`), the
      // exponent only below a sign (`2 ^ -1` and `2 ^ 3 ^ 2` read back as written).
      if (ast.op === '^')
        return `${wrap(ast.left, precedence(ast.left) <= own)} ^ ${wrap(ast.right, precedence(ast.right) < 7)}`
      const comparison = own === 4
      return `${wrap(ast.left, precedence(ast.left) < own || (comparison && precedence(ast.left) === own))} ${ast.op} ${wrap(ast.right, precedence(ast.right) <= own)}`
    }
  }
}

/** A value as the field shows it: lengths in the design's units, angles in degrees, yes/no. */
export function displayValue(
  value: FormulaValue,
  kind: FormulaKind,
  units: LengthUnits | DisplayPreferences,
): string {
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  if (typeof value === 'string') return value
  if (kind === 'boolean') return value ? 'yes' : 'no'
  if (kind === 'length') {
    const preferences = typeof units === 'string' ? { displayUnits: units } : units
    return formatLength(value, preferences.displayUnits, preferences)
  }
  if (kind === 'angle') return formatDegrees(value)
  return String(Number(value.toFixed(6)))
}
