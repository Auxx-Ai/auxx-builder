/**
 * The Formulas list: what is calculated, as named rows. An assembly's and a condition's share this
 * shape and this rule: **a row reads the rows before it**, so a list has no cycle to look for and
 * reads top to bottom, as a sheet's columns read left to right. Pure, and it names no trade.
 *
 * **Read in place.** A name on the list is not a value looked up: `compileFormulaList` puts the row
 * into the text that names it (`FormulaNode` `named`). So `[Net height]` evaluates as its text written
 * there in parentheses would: an `if` branch not taken does not divide by zero, and a name with no
 * value is reported as itself. A row with a declared unit then reads in that unit (AFU3), so `[Neat
 * CY]` written `[Area] * [Thickness]` reads cubic yards. `evaluateFormula` works each row out once
 * per evaluation, so a long chain costs its length, whatever reads it twice.
 */
import {
  type FormulaNode,
  type FormulaQuantity,
  type FormulaSyntax,
  formulaDependencies,
  type FormulaValue,
  parseFormula,
  scanFormula,
} from './formula'

/** One row of a Formulas list. */
export interface FormulaListEntry {
  id: string
  /** Not blank; unique within the list (trimmed, case-insensitive). */
  name: string
  /** `src/formula` text. */
  formula: string
  /** The unit the row declares: what reads it reads this unit (AFU3). */
  unit?: string
}

export const formulaListKey = (name: string): string => name.trim().toLowerCase()

/** A row of a compiled list: its text with the rows before it in place, or why it has none. */
export interface CompiledFormula<E extends FormulaListEntry = FormulaListEntry> {
  entry: E
  node?: Extract<FormulaNode, { type: 'named' }>
  error?: string
}

export interface CompiledFormulaList<E extends FormulaListEntry = FormulaListEntry> {
  rows: readonly CompiledFormula<E>[]
  /** `ast` with every row of the list it names in place. */
  expand(ast: FormulaNode): FormulaNode
}

/** `ast` with the rows in `rows` in place of their names; a part with none stays the same object. */
function substitute(ast: FormulaNode, rows: ReadonlyMap<string, FormulaNode>): FormulaNode {
  switch (ast.type) {
    case 'name':
      return rows.get(formulaListKey(ast.name)) ?? ast
    case 'unary': {
      const operand = substitute(ast.operand, rows)
      return operand === ast.operand ? ast : { ...ast, operand }
    }
    case 'binary': {
      const left = substitute(ast.left, rows)
      const right = substitute(ast.right, rows)
      return left === ast.left && right === ast.right ? ast : { ...ast, left, right }
    }
    case 'call': {
      const args = ast.args.map((arg) => substitute(arg, rows))
      return args.every((arg, at) => arg === ast.args[at]) ? ast : { ...ast, args }
    }
    default:
      return ast
  }
}

/**
 * `list` ready to read. A row that does not parse has no node, so a text naming it reads a name with
 * no value and says so. Of two rows of one name the first stands; `skip` leaves out names the host
 * gives itself (an assembly's variables win over a row of their name).
 */
export function compileFormulaList<E extends FormulaListEntry>(
  list: readonly E[],
  syntax: FormulaSyntax,
  skip: (key: string) => boolean = () => false,
): CompiledFormulaList<E> {
  const placed = new Map<string, FormulaNode>()
  const rows = list.map((entry): CompiledFormula<E> => {
    const parsed = parseFormula(entry.formula, syntax)
    if (!parsed.ok) return { entry, error: parsed.error }
    const key = formulaListKey(entry.name)
    if (skip(key) || placed.has(key)) return { entry }
    const node = {
      type: 'named' as const,
      name: entry.name.trim(),
      body: substitute(parsed.ast, placed),
      ...(entry.unit ? { unit: entry.unit } : {}),
    }
    placed.set(key, node)
    return { entry, node }
  })
  return { rows, expand: (ast) => substitute(ast, placed) }
}

/** Why a list cannot stand as written; each problem with the row it is on. */
export interface FormulaListProblem<E extends FormulaListEntry = FormulaListEntry> {
  entry: E
  message: string
}

/**
 * What is wrong with `list` by its own rule, whatever reads it: no name, a name twice, a name `taken`
 * says something else holds, a row that does not parse, or that reads itself or a row below it.
 */
export function formulaListProblems<E extends FormulaListEntry>(
  list: readonly E[],
  syntax: FormulaSyntax,
  taken: (key: string) => boolean = () => false,
): FormulaListProblem<E>[] {
  const out: FormulaListProblem<E>[] = []
  const add = (entry: E, message: string) => out.push({ entry, message })
  const at = new Map<string, number>()
  list.forEach((entry, index) => {
    const key = formulaListKey(entry.name)
    if (!key) add(entry, 'A formula needs a name.')
    else if (at.has(key)) add(entry, `Two formulas are named ${entry.name.trim()}.`)
    else if (taken(key)) add(entry, `${entry.name.trim()} is already a variable.`)
    if (key && !at.has(key)) at.set(key, index)
  })
  list.forEach((entry, index) => {
    if (!entry.formula.trim()) return add(entry, `${entry.name.trim() || 'A formula'} has no text.`)
    const parsed = parseFormula(entry.formula, syntax)
    if (!parsed.ok) return add(entry, parsed.error)
    for (const name of formulaDependencies(parsed.ast)) {
      const row = at.get(formulaListKey(name))
      if (row === undefined || row < index) continue
      add(
        entry,
        row === index
          ? `${entry.name.trim()} reads itself.`
          : `${entry.name.trim()} reads [${name}], which comes later on the list.`,
      )
    }
  })
  return out
}

/** The names `name` reads through the list, itself and the rows it reads included, as keys. */
export function formulaListReads(
  list: CompiledFormulaList,
  name: string,
): ReadonlySet<string> | undefined {
  const key = formulaListKey(name)
  const row = list.rows.find((entry) => entry.node && formulaListKey(entry.node.name) === key)
  return row?.node ? new Set(formulaDependencies(row.node).map(formulaListKey)) : undefined
}

/**
 * A value as a formula's numbers read: a number to four places, with its unit where it has one, a
 * yes or no, text as it is.
 */
const shownValue = (value: FormulaValue | FormulaQuantity): string =>
  typeof value === 'object'
    ? `${shownValue(value.value)} ${value.unit}`
    : typeof value === 'number'
      ? String(Number(value.toFixed(4)))
      : typeof value === 'boolean'
        ? value
          ? 'yes'
          : 'no'
        : `"${value}"`

/** `text` with the numbers in it (the plan's "formula with the numbers in it"); a name with no value stays. */
export function formulaWithValues(
  text: string,
  syntax: FormulaSyntax,
  read: (name: string) => FormulaValue | FormulaQuantity | undefined,
): string {
  let out = text
  for (const token of scanFormula(text, syntax).reverse()) {
    if (token.kind !== 'name' || token.name === undefined) continue
    const value = read(token.name)
    if (value !== undefined)
      out = `${out.slice(0, token.from)}${shownValue(value)}${out.slice(token.to)}`
  }
  return out
}
