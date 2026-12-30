/**
 * Formula units of takeoff field formulas: what a formula works out to, told from the formula, and
 * what it may not do. Pure, like the engine.
 *
 * Numbers never move here. A takeoff formula's value stays what `evaluateFormula` gives over the
 * drawing's base numbers (mm, mm², mm³, a count), and every reader takes that value as it did. This
 * is a check beside it, over the parsed text, so a branch not taken is checked too and a refused
 * formula is refused as it is typed, with no drawing to hand:
 *
 * - `FormulaUnit` powers of the base parts `mm`, `mm2`, `mm3` and `ea`: `[Volume] / [Area]` is
 *   `{ mm3: 1, mm2: -1 }`, a length, and `[Area] / [Volume]` is `{ mm2: 1, mm3: -1 }`, SF/CY when shown
 *   (`result-units.ts`). `{}` is a plain number. A dimension is told through `formulaUnitDimension`
 *   with `takeoffBaseUnit`, the shared engine's own reading of units.
 * - A count has no dimension, so it scales: `[Count] * [Length]` is a length, `[Count] + 1` a count.
 * - A bare number only scales (PO35): `[Width] / 2` stands, `[Width] + 100` is refused. Zero is zero
 *   in every unit, so `max(0, [Height] - [Deduct])` needs none. Literals with a unit carry it.
 * - `^` raises a unit as repeated `*` does (RFD13): a whole-number literal exponent multiplies its
 *   powers (`[Width] ^ 2` an area), a plain number takes any plain exponent, anything else is refused.
 * - What cannot be told (a name of no known kind, text, a yes/no value, `lookup`, `convert`, an angle)
 *   is `unknown`: it refuses nothing, and whatever reads it is unknown too.
 *
 * `writeFormulaUnits` is the upgrade's half (PO35): the same walk, writing the unit a bare number
 * was read in beside it, keeping its value exact.
 */
import { FIELD_FORMULA_SYNTAX } from './condition-formula'
import {
  type FormulaNode,
  type FormulaUnit,
  type FormulaUnitInfo,
  formulaUnitDimension,
  parseFormula,
  sameDimension,
  scanFormula,
} from './formula'

/** The kinds a takeoff holds a number in. */
export type TakeoffBaseQuantity = 'length' | 'area' | 'volume' | 'count'

/** What a name reads as: a unit of base parts (`{}`, a plain number), or not known. */
export type FormulaReadKind = FormulaUnit | 'unknown'

/** The base part of each quantity. */
const BASE_PARTS: Readonly<Record<TakeoffBaseQuantity, string>> = {
  length: 'mm',
  area: 'mm2',
  volume: 'mm3',
  count: 'ea',
}

/** The unit of a quantity held in base numbers. */
export const takeoffQuantityUnit = (quantity: TakeoffBaseQuantity): FormulaUnit => ({
  [BASE_PARTS[quantity]]: 1,
})

const BASE_UNITS: Readonly<Record<string, FormulaUnitInfo>> = {
  mm: { dimension: { length: 1 }, toBase: 1e-3 },
  mm2: { dimension: { length: 2 }, toBase: 1e-6 },
  mm3: { dimension: { length: 3 }, toBase: 1e-9 },
  ea: { dimension: {} },
}

/** The base parts as the engine's unit registry (`formulaUnitDimension`), with factors to metres. */
export const takeoffBaseUnit = (code: string): FormulaUnitInfo | undefined =>
  Object.hasOwn(BASE_UNITS, code) ? BASE_UNITS[code] : undefined

const dimensionOf = (unit: FormulaUnit) => formulaUnitDimension(unit, takeoffBaseUnit).dimension

/** The power of length of a dimension that is only a length; null for any other. */
export function lengthPowerOfUnit(unit: FormulaUnit): number | null {
  return lengthPowerOfDimension(dimensionOf(unit))
}

/** The power of length of `dimension` when it is only a length; null for any other. */
function lengthPowerOfDimension(dimension: Readonly<Record<string, number>>): number | null {
  const names = Object.keys(dimension)
  if (!names.length) return 0
  return names.length === 1 && names[0] === 'length' ? dimension.length : null
}

/** What a result is called in a sentence; `units` a registry beyond the base parts (`options.units`). */
function describeUnit(unit: FormulaUnit, units?: FormulaUnitOptions['units']): string {
  const dimension = units ? formulaUnitDimension(unit, units).dimension : dimensionOf(unit)
  const power = lengthPowerOfDimension(dimension)
  if (power === 0) return (unit.ea ?? 0) > 0 ? 'a count' : 'a plain number'
  if (power === 1) return 'a length'
  if (power === 2) return 'an area'
  if (power === 3) return 'a volume'
  const names = Object.keys(dimension)
  if (names.length === 1 && names[0] === 'mass' && dimension.mass === 1) return 'a weight'
  return 'a rate'
}

/** A number node of the formula. */
type NumberNode = Extract<FormulaNode, { type: 'number' }>

/**
 * The power of length of a literal: `50 m²` 2, `3 cf` 3, a length 1 (`100mm`, `10'`, `10 lf`), a bare
 * number 0. Null for an angle.
 */
export function literalLengthPower(node: NumberNode): number | null {
  if (node.unit === 'angle') return null
  if (node.unit === 'length') return 1
  const suffix = /^[\d.]+\s*(.*)$/.exec(node.text)?.[1] ?? ''
  if (!suffix) return 0
  if (/(?:²|2|sf|sy)$/i.test(suffix)) return 2
  if (/(?:³|3|cf|cy)$/i.test(suffix)) return 3
  return 0
}

/** A whole-number literal without a unit, perhaps negated (`2`, `-1`), or null. */
function wholeLiteral(node: FormulaNode): number | null {
  if (node.type === 'unary' && node.op === '-') {
    const inner = wholeLiteral(node.operand)
    return inner === null ? null : -inner
  }
  return node.type === 'number' && literalLengthPower(node) === 0 && Number.isInteger(node.value)
    ? node.value
    : null
}

/** A number the walk read: its unit, the bare numbers it is built of alone, and whether it is 0. */
interface Read {
  unit: FormulaUnit
  /** Only bare numbers: those that would take a unit (`2 * 1000` the 2; `1 + 2` both). */
  bare?: readonly NumberNode[]
  zero?: boolean
}
type Walked = Read | 'unknown'

/** One thing the walk found wrong; `writes` holds the fix where a bare number is all it needs. */
interface UnitProblem {
  message: string
  writes?: readonly { node: NumberNode; power: number }[]
}

const product = (a: FormulaUnit, b: FormulaUnit, sign: 1 | -1): FormulaUnit => {
  const out: Record<string, number> = { ...a }
  for (const [code, power] of Object.entries(b)) out[code] = (out[code] ?? 0) + sign * power
  for (const code of Object.keys(out)) if (out[code] === 0) delete out[code]
  return out
}

type Meeting = 'add' | 'compare' | 'choose'

const NEEDS_UNIT: Readonly<Record<Meeting, string>> = {
  add: 'to add to',
  compare: 'to compare with',
  choose: 'beside',
}
const SAMPLE_UNIT: Readonly<Record<number, string>> = { 1: 'lf', 2: 'sf', 3: 'cy' }

function mismatch(
  how: Meeting,
  a: FormulaUnit,
  b: FormulaUnit,
  units?: FormulaUnitOptions['units'],
): string {
  const [left, right] = [describeUnit(a, units), describeUnit(b, units)]
  if (how === 'add') return `Can't add ${left} and ${right}.`
  if (how === 'compare') return `Can't compare ${left} with ${right}.`
  return `One result can't be ${left} and another ${right}: they need one kind.`
}

/** Walks `ast` for its kind, gathering what is wrong in reading order. */
function walkUnits(
  ast: FormulaNode,
  kindOf: (name: string) => FormulaReadKind,
  options?: FormulaUnitOptions,
) {
  const problems: UnitProblem[] = []
  const units = options?.units
  const dimensionIn = (unit: FormulaUnit) =>
    units ? formulaUnitDimension(unit, units).dimension : dimensionOf(unit)
  /** Two numbers that must be of one kind: what the result reads as. */
  const meet = (how: Meeting, a: Walked, b: Walked): Walked => {
    if (a === 'unknown' || b === 'unknown') return 'unknown'
    if (a.zero) return b
    if (b.zero) return a
    if (sameDimension(dimensionIn(a.unit), dimensionIn(b.unit))) {
      const unit = Object.keys(a.unit).length ? a.unit : b.unit
      return a.bare && b.bare ? { unit, bare: [...a.bare, ...b.bare] } : { unit }
    }
    if (options?.plainNumbersFree) {
      if (!Object.keys(a.unit).length) return b
      if (!Object.keys(b.unit).length) return a
    }
    const [plain, other] = a.bare ? [a, b] : [b, a]
    if (plain.bare) {
      const power = lengthPowerOfDimension(dimensionIn(other.unit))
      const sample = plain.bare[0]?.text ?? 'it'
      const known = power !== null && power >= 1 && power <= 3
      problems.push({
        message: known
          ? `${sample} needs a unit ${NEEDS_UNIT[how]} ${describeUnit(other.unit, units)}, such as ${sample} ${SAMPLE_UNIT[power]}.`
          : `A plain number can't meet ${describeUnit(other.unit, units)}: its unit can't be written.`,
        ...(known && plain.bare.length
          ? { writes: plain.bare.map((node) => ({ node, power })) }
          : {}),
      })
      return { unit: other.unit }
    }
    problems.push({ message: mismatch(how, a.unit, b.unit, units) })
    return { unit: a.unit }
  }
  /** `base ^ exponent`: as repeated `*`; only a plain number takes a power that is not whole. */
  const raised = (base: Walked, exponent: Walked, exponentNode: FormulaNode): Walked => {
    if (base === 'unknown' || exponent === 'unknown') return 'unknown'
    if (Object.keys(exponent.unit).length) {
      problems.push({ message: `Can't raise a value to ${describeUnit(exponent.unit, units)}.` })
      return 'unknown'
    }
    if (!Object.keys(base.unit).length) return { unit: {} }
    const n = wholeLiteral(exponentNode)
    if (n === null) {
      problems.push({
        message: `Can't raise ${describeUnit(base.unit, units)} to a power that is not a whole number.`,
      })
      return 'unknown'
    }
    const unit: Record<string, number> = {}
    for (const [code, power] of Object.entries(base.unit)) if (power * n) unit[code] = power * n
    return { unit }
  }
  const meetAll = (how: Meeting, nodes: readonly FormulaNode[]): Walked =>
    nodes.map(walk).reduce((first, next) => meet(how, first, next))
  const walk = (node: FormulaNode): Walked => {
    switch (node.type) {
      case 'number': {
        const power = literalLengthPower(node)
        if (power === null) return 'unknown'
        if (power > 0) return { unit: { [power === 1 ? 'mm' : `mm${power}`]: 1 } }
        return node.value === 0 ? { unit: {}, bare: [], zero: true } : { unit: {}, bare: [node] }
      }
      case 'pi':
        return { unit: {} }
      case 'boolean':
      case 'text':
        return 'unknown'
      case 'name': {
        const kind = kindOf(node.name)
        return kind === 'unknown' ? 'unknown' : { unit: kind }
      }
      case 'named':
        return walk(node.body)
      case 'unary': {
        const operand = walk(node.operand)
        return node.op === '-' ? operand : 'unknown'
      }
      case 'binary': {
        const { op } = node
        if (op === 'and' || op === 'or') {
          walk(node.left)
          walk(node.right)
          return 'unknown'
        }
        const left = walk(node.left)
        const right = walk(node.right)
        if (op === '+' || op === '-') return meet('add', left, right)
        if (op === '^') return raised(left, right, node.right)
        if (op === '*' || op === '/') {
          if (left === 'unknown' || right === 'unknown') return 'unknown'
          const unit = product(left.unit, right.unit, op === '*' ? 1 : -1)
          return left.bare && right.bare ? { unit, bare: left.bare } : { unit }
        }
        meet('compare', left, right)
        return 'unknown'
      }
      case 'call':
        return call(node)
    }
  }
  /** Every argument is walked, so a branch not taken is checked too. */
  const call = (node: Extract<FormulaNode, { type: 'call' }>): Walked => {
    const { fn, args } = node
    switch (fn) {
      case 'if':
        walk(args[0])
        return meetAll('choose', args.slice(1))
      case 'min':
      case 'max':
        return meetAll('compare', args)
      case 'floor':
      case 'ceil':
      case 'round':
      case 'abs': {
        const first = walk(args[0])
        args.slice(1).forEach(walk)
        // Rounded, it is no longer a number that would take a unit as it stands.
        return first === 'unknown' ? first : { unit: first.unit }
      }
      case 'roundup':
      case 'rounddown': {
        const first = walk(args[0])
        if (args[1]) meet('compare', first, walk(args[1]))
        return first === 'unknown' ? first : { unit: first.unit }
      }
      case 'select': {
        const key = walk(args[0])
        const pairs = Math.floor((args.length - 1) / 2)
        const values: FormulaNode[] = []
        for (let at = 0; at < pairs; at++) {
          meet('compare', key, walk(args[1 + 2 * at]))
          values.push(args[2 + 2 * at])
        }
        if (args.length % 2 === 0) values.push(args[args.length - 1])
        return values.length ? meetAll('choose', values) : 'unknown'
      }
      case 'band': {
        const x = walk(args[0])
        const bands = Math.floor((args.length - 1) / 2)
        const values: FormulaNode[] = []
        for (let at = 0; at < bands; at++) {
          meet('compare', x, walk(args[1 + 2 * at]))
          values.push(args[2 + 2 * at])
        }
        if (args.length % 2 === 0) values.push(args[args.length - 1])
        return values.length ? meetAll('choose', values) : 'unknown'
      }
      default:
        args.forEach(walk)
        return 'unknown'
    }
  }
  const result = walk(ast)
  return { result: result === 'unknown' ? ('unknown' as const) : result.unit, problems }
}

export interface FormulaUnitOptions {
  /**
   * A plain number may meet any quantity: the Markups List's custom columns, whose numbers read in
   * the units each row shows, so only two kinds are refused (`customFormulaCheck`).
   */
  plainNumbersFree?: boolean
  /**
   * A registry beyond the base parts, by which dimensions are told: a work item's formula
   * (`workItemUnit` of `work-item-units.ts`), whose number fields read in their written unit, so
   * `[Area] * [Rebar density]` (lb/sf) is a weight and meets pounds. Absent: the base parts alone
   * (`takeoffBaseUnit`), as PO32 to PO35 have it.
   */
  units?: (code: string) => FormulaUnitInfo | undefined
}

export type FormulaUnitCheck =
  | { ok: true; unit: FormulaReadKind }
  | { ok: false; error: string; unit: FormulaReadKind }

/**
 * What a parsed formula works out to, or the first thing the unit rule refuses, in plain words. A
 * refused formula still has `unit`, as far as it could be told. `kindOf` says what a name reads as.
 */
export function checkFormulaUnits(
  ast: FormulaNode,
  kindOf: (name: string) => FormulaReadKind,
  options?: FormulaUnitOptions,
): FormulaUnitCheck {
  const { result, problems } = walkUnits(ast, kindOf, options)
  return problems.length
    ? { ok: false, error: problems[0].message, unit: result }
    : { ok: true, unit: result }
}

const WRITTEN_SUFFIX: Readonly<Record<number, string>> = { 1: 'mm', 2: ' mm²', 3: ' mm³' }

/** The number literals of `ast` in the order the text has them. */
function literalsInOrder(ast: FormulaNode): NumberNode[] {
  const out: NumberNode[] = []
  const visit = (node: FormulaNode) => {
    switch (node.type) {
      case 'number':
        out.push(node)
        return
      case 'unary':
        visit(node.operand)
        return
      case 'binary':
        visit(node.left)
        visit(node.right)
        return
      case 'named':
        visit(node.body)
        return
      case 'call':
        node.args.forEach(visit)
    }
  }
  visit(ast)
  return out
}

/** What the upgrade did with a formula: nothing needed, a unit written, or kept as it read. */
export type WrittenFormula =
  | { status: 'same'; text: string }
  | { status: 'written'; text: string }
  | { status: 'kept'; text: string; reason: string }

/**
 * `text` with the unit of each bare number that meets a quantity written beside it, in the unit it
 * was read in (`[Width] + 100` → `[Width] + 100mm`, `[Object Area] > 50000000` →
 * `[Object Area] > 50000000 mm²`), each value exact. `same` for text that passes, and that does not
 * parse (a formula no reader can read). `kept`, with the text as it was, for what writing a unit
 * cannot make pass or cannot keep exact: `[Volume] + [Area]`, or a plain number field beside a length.
 */
export function writeFormulaUnits(
  text: string,
  kindOf: (name: string) => FormulaReadKind,
): WrittenFormula {
  const parsed = parseFormula(text, FIELD_FORMULA_SYNTAX)
  if (!parsed.ok) return { status: 'same', text }
  const { problems } = walkUnits(parsed.ast, kindOf)
  if (!problems.length) return { status: 'same', text }
  const stuck = problems.find((problem) => !problem.writes)
  if (stuck) return { status: 'kept', text, reason: stuck.message }
  const powers = new Map<NumberNode, number>()
  for (const problem of problems)
    for (const { node, power } of problem.writes!) powers.set(node, power)
  const literals = literalsInOrder(parsed.ast)
  const tokens = scanFormula(text, FIELD_FORMULA_SYNTAX).filter((token) => token.kind === 'number')
  if (tokens.length !== literals.length)
    return { status: 'kept', text, reason: 'Its numbers could not be told apart.' }
  let next = text
  for (let at = literals.length - 1; at >= 0; at--) {
    const power = powers.get(literals[at])
    if (power === undefined) continue
    next = next.slice(0, tokens[at].to) + WRITTEN_SUFFIX[power] + next.slice(tokens[at].to)
  }
  // The proof: the text passes, and every number in it is the number that was read.
  const again = parseFormula(next, FIELD_FORMULA_SYNTAX)
  if (!again.ok) return { status: 'kept', text, reason: again.error }
  const after = literalsInOrder(again.ast)
  const exact =
    after.length === literals.length &&
    after.every((literal, at) => literal.value === literals[at].value)
  if (!exact) return { status: 'kept', text, reason: 'Its numbers would not stay exact.' }
  const check = checkFormulaUnits(again.ast, kindOf)
  return check.ok
    ? { status: 'written', text: next }
    : { status: 'kept', text, reason: check.error }
}
