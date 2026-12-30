/**
 * Choice parameters: option lookups, the literals a formula compares with a choice parameter, and
 * the "Visible in …" formula form.
 */
import { formatFormula, type FormulaNode } from '../../formula/formula'
import { parseFamilyFormula } from './family-formula-syntax'

/** One option of a `choice` parameter (`FamilyParameter.options`, CH2). */
export interface FamilyChoiceOption {
  value: string
  label: string
}

/** What these functions read of a family parameter (`FamilyParameter`). */
interface ChoiceParameter {
  kind: string
  options?: readonly FamilyChoiceOption[]
  default: number | boolean | string
}

const fold = (text: string): string => text.trim().toLowerCase()

/** The option whose `value` key is `value`, or undefined (CH3: a stale key reads as the default). */
export function choiceOptionOf(
  parameter: Pick<ChoiceParameter, 'options'>,
  value: unknown,
): FamilyChoiceOption | undefined {
  if (typeof value !== 'string') return undefined
  return parameter.options?.find((option) => option.value === value)
}

/** The option whose label is `label`, ignoring case and surrounding spaces (CH4, CH15), or undefined. */
export function choiceOptionByLabel(
  parameter: Pick<ChoiceParameter, 'options'>,
  label: string,
): FamilyChoiceOption | undefined {
  const key = fold(label)
  return parameter.options?.find((option) => fold(option.label) === key)
}

/**
 * The label a formula reads for stored value `value` (CH4): the option's label, else the default's
 * label, else the first option's ('' with no options).
 */
export function choiceLabelOf(
  parameter: Pick<ChoiceParameter, 'options' | 'default'>,
  value: unknown,
): string {
  return (
    choiceOptionOf(parameter, value)?.label ??
    choiceOptionOf(parameter, parameter.default)?.label ??
    parameter.options?.[0]?.label ??
    ''
  )
}

/** A fresh option `value` key not used by `options` (CH2): `o1`, `o2`, … */
export function newChoiceOptionValue(options: readonly FamilyChoiceOption[]): string {
  const used = new Set(options.map((option) => option.value))
  for (let n = options.length + 1; ; n++) {
    const value = `o${n}`
    if (!used.has(value)) return value
  }
}

const isNamed = (node: FormulaNode, name: string): boolean =>
  node.type === 'name' && node.member === undefined && fold(node.name) === fold(name)

type TextNode = Extract<FormulaNode, { type: 'text' }>

/** Every text node of `ast` compared with `[name]` (CH5, CH9), in reading order. */
function comparedTextNodes(ast: FormulaNode, name: string): TextNode[] {
  const found: TextNode[] = []
  const visit = (node: FormulaNode): void => {
    switch (node.type) {
      case 'binary':
        if (node.op === '=' || node.op === '!=') {
          if (isNamed(node.left, name) && node.right.type === 'text') found.push(node.right)
          if (isNamed(node.right, name) && node.left.type === 'text') found.push(node.left)
        }
        visit(node.left)
        visit(node.right)
        return
      case 'call':
        if (node.fn === 'select' && node.args[0] && isNamed(node.args[0], name)) {
          // select(key, case, value, case, value, …, otherwise?): cases at odd indices, not the
          // trailing otherwise.
          for (let i = 1; i + 1 < node.args.length; i += 2) {
            const arg = node.args[i]
            if (arg?.type === 'text') found.push(arg)
          }
        }
        node.args.forEach(visit)
        return
      case 'unary':
        visit(node.operand)
        return
      case 'named':
        visit(node.body)
        return
      default:
        return
    }
  }
  visit(ast)
  return found
}

/**
 * The text literals `formula` compares with parameter `name` (CH5, CH9): operands of `=` and `!=`
 * whose other side is `[name]`, and the case arguments of `select([name], case, value, …)`. Names
 * match ignoring case. An unparsable formula has none.
 */
export function choiceLiteralsIn(formula: string, name: string): string[] {
  const parsed = parseFamilyFormula(formula)
  if (!parsed.ok) return []
  return comparedTextNodes(parsed.ast, name).map((node) => node.value)
}

/**
 * `formula` with every literal that `choiceLiteralsIn(formula, name)` finds equal to `from`
 * (ignoring case) replaced by `to` (CH5, CH6); the formula unchanged (same text) when there is none.
 */
export function renameChoiceLiteral(
  formula: string,
  name: string,
  from: string,
  to: string,
): string {
  const parsed = parseFamilyFormula(formula)
  if (!parsed.ok) return formula
  // A copy: parses are shared by text (`parseFormula`), so the kept AST must not change.
  const ast = structuredClone(parsed.ast)
  const nodes = comparedTextNodes(ast, name).filter((node) => fold(node.value) === fold(from))
  if (!nodes.length) return formula
  for (const node of nodes) (node as { value: string }).value = to
  return formatFormula(ast)
}

const quoted = (label: string): string => `"${label}"`
const bracketed = (name: string): string => `[${name}]`

/**
 * The Visible formula for "Visible in" `labels` of parameter `name` (CH13): `[name] = "A"` for one,
 * `[name] = "A" or [name] = "B" or …` for several, in the given order. Empty `labels` has no
 * formula: callers write `false` instead (this returns `false`).
 */
export function choiceVisibleFormula(name: string, labels: readonly string[]): string {
  const terms = labels.map((label) => `${bracketed(name)} = ${quoted(label)}`)
  if (!terms.length) return 'false'
  return terms.join(' or ')
}

/**
 * Reads a Visible formula of `choiceVisibleFormula`'s form back (CH13): the parameter name and labels
 * as written, or undefined for any other formula.
 */
export function readChoiceVisibleFormula(
  formula: string,
): { name: string; labels: string[] } | undefined {
  const parsed = parseFamilyFormula(formula)
  if (!parsed.ok) return undefined
  const terms: FormulaNode[] = []
  const flatten = (node: FormulaNode): void => {
    if (node.type === 'binary' && node.op === 'or') {
      flatten(node.left)
      flatten(node.right)
    } else terms.push(node)
  }
  flatten(parsed.ast)
  let name: string | undefined
  const labels: string[] = []
  for (const term of terms) {
    if (term.type !== 'binary' || term.op !== '=') return undefined
    const [named, text] =
      term.left.type === 'name' ? [term.left, term.right] : [term.right, term.left]
    if (named.type !== 'name' || named.member !== undefined || text.type !== 'text')
      return undefined
    if (name !== undefined && fold(name) !== fold(named.name)) return undefined
    name ??= named.name
    labels.push(text.value)
  }
  return name === undefined ? undefined : { name, labels }
}

/** Whether `parameter` is a choice parameter. */
export const isChoiceParameter = (parameter: Pick<ChoiceParameter, 'kind'>): boolean =>
  parameter.kind === 'choice'
