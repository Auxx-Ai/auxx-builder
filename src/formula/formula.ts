/**
 * Formulas: a small pure parser, evaluator, kind check, dependency order and canonical formatter,
 * shared by the builder's parameters and the PDF app's custom columns. It reads only `src/units`
 * and `src/config`: no building model, editor, scene or command imports, so both apps may import
 * it.
 *
 * Grammar, loosest binding first: or → and → not → comparison (one, not chained) → `+ -` → `* /` →
 *   unary `-` → `^` → value `^` is a power, right-associative (`2^3^2` is `2^9`) and tighter than
 *   unary minus (`-2^2` is -4); its exponent may carry its own sign (`2^-1`). A length may be
 *   raised only to a whole-number literal (`a^2` reads as `a * a`); a length exponent or another
 *   power of a length is a kind error, and a result that is no finite number (`(-8)^(1/3)`) a
 *   formula error. Values: numbers with an optional unit written directly after the digits (`300`,
 *   `300mm`, `3m`, `12"`, `12in`, `1'`, `1'-6"`, `1' 6 1/2"`, `3/4"`, `30°`, `30deg`), parameter
 *   names (letters, digits and `_`, no spaces) or any name in brackets (`[Clear height]`, `[Wall
 *   Area]`: trimmed, inner spaces kept; the name node holds the text between the brackets), `pi`,
 *   `yes`/`no`/`true`/`false`, parentheses, and the calls `min(…)`, `max(…)`, `floor(x)`,
 *   `ceil(x)`, `round(x)` (half away from zero; the result keeps the argument's kind), `abs(x)`,
 *   `sqrt(x)`, `sin`, `cos`, `tan` (of an angle in degrees), `asin`, `acos`, `atan`, `atan2(y, x)`
 *   (an angle in degrees; FI1) and `if(condition, then, else)`. Lengths evaluate in millimetres,
 *   angles in degrees, booleans as booleans. Bare numbers are unitless (millimetres in a length),
 *   so `width / 2` never scales the 2. A domain error (`sqrt(-1)`, `asin(2)`, `tan(90°)`) is a
 *   formula error.
 *
 * Families add, in every syntax and as words only when called (so a parameter named `log` stays a
 * name): `exp(x)`, `ln(x)` and `log(x)` (base 10) of a plain number (DFE9; a length is a kind
 * error, `ln(0)` a domain error), and Revit's `size_lookup(table, column, default, key1, key2?, …)`
 * (DFE2). Its table and column are names, bare or bracketed, or text in quotes (quotes read inside
 * its parentheses in every syntax); they name parts of a table, so they are no dependencies, while
 * the keys' names are. The host answers (`EvaluateFormulaOptions.sizeLookup`) with the value in the
 * column's kind, which `default` must share, or nothing, when `default` stands; without the option,
 * `size_lookup` is a formula error.
 *
 * A name may read one member of a value with members (FI4: a profile parameter's row sizes),
 * written directly after it: `[Stud].widthMm`, `Stud.heightMm` (a dot and a word; no spaces). The
 * name is the dependency; the host's `lookup` answers it with `{ members }` (`FormulaMembers`), and
 * the member is matched exactly, else without regard to case.
 *
 * The Estimator's assemblies use the same engine (`ES-0`; one dialect). Its additions, in every
 * syntax unless noted:
 * - `roundup(x)` (to a whole number) and `roundup(x, step)` (to a multiple of `step`);
 * - `select(key, case1, value1, case2, value2, …, otherwise?)`: the value of the first case equal
 *   to `key` (text compares without regard to case);
 * - `band(x, upTo1, value1, upTo2, value2, …, otherwise?)`: the value of the first band whose
 *   upper limit `x` does not exceed;
 * - `lookup(table, key, key2?)`: a value from a rate table the host names (`options.lookup`);
 * - `convert(x, "unit")`: `x` in another unit of the same dimension (`options.units`);
 * - with `syntax.text`, text in double quotes (`"flying"`) and names that read text;
 * - with `syntax.units`, a number followed directly by a unit code of the host's registry (`12in`,
 *   `27cy`) in place of the builder's length and angle literals.
 * These five functions are words only when called, so `select` or `band` may still name a value.
 *
 * Units convert themselves: a name may read a quantity (`{ value, unit }`), `*` and `/` combine
 * units, and `+`, `-`, comparisons, `min`/`max`, `sum`, `average`, `roundup`'s step and `band`'s
 * limits need one dimension on both sides, convert the right side to the left side's unit and keep
 * that unit. So `[Height] - [Deduct above]` is right with feet and inches, and nobody writes `/
 * 12`. A bare number takes the other side's unit, a ratio of one dimension (`[Length] / [Spacing]`)
 * is a plain number, and a different dimension is an error. A rate of two real units (`lb/cy`) has
 * a factor like any compound, so `[Area] * [Thickness] * [Density]` reads pounds. A unit with no
 * factor (`FormulaUnitInfo.asWritten`: `factor`, `usd`, `usd/cy`) converts nothing. The result
 * carries its unit (`EvaluateFormulaResult.unit`), for the host to bring to the unit it declares
 * (`formulaValueInUnit`), as a row of a Formulas list that declares a unit already does when read.
 *
 * `FormulaSyntax` adds variants: bracketed names only and decimal commas (the PDF app's custom
 * columns), dotted names and the form functions `sum`, `product`, `average`, `abs` and `round(x,
 * digits)` (the PDF app's form calculations), and the takeoff functions `length`, `area`, `volume`,
 * `count`, `edgeLength` and `perimeter` (and pdf-edge-tags.md: a guide assumption's allowance reads
 * the takeoff by condition and category values, `length("Slab edge", EdgeType = "Glazing system",
 * Level != "Below grade")`). Their first argument is the condition's name in quotes; each further
 * argument is a filter `Category = value` or `Category != value`, whose left side names a category
 * set (not a parameter: it is no dependency and scans as a `category` token) and whose right side
 * is evaluated. The host answers each call (`EvaluateFormulaOptions.takeoff`). With
 * `syntax.filterFunctions` (view filter conditions), `contains(text, part)`, `beginswith(text,
 * part)` and `endswith(text, part)` test text without regard to case.
 *
 * With `syntax.conditionalOperator`, `condition ? then: else` reads as `if(condition, then, else)`,
 * loosest of all. With `syntax.quantityLiterals`, a length, area or volume may be written with its
 * unit, spaces allowed (`10 lf`, `50 m²`, `500 sf`, `27 cy`), and evaluates in mm, mm² or mm³, as
 * the takeoff's measures do. Takeoff field formulas check their units apart, over these same
 * numbers (`formula-units.ts`, PO32 to PO35).
 *
 * For editors: parse errors carry their place (`from`/`to`); `scanFormula` reads text leniently
 * into tokens with offsets (the formula field's badges and colours); `FORMULA_FUNCTIONS` is the one
 * list of functions, with signatures and examples for pickers; `renameFormulaReference` renames a
 * name through the scan.
 */
import { COMPARISON_OPERATORS, isFormulaReservedWord } from './formula-format'
import { textLiteralAt } from './formula-text-literal'
export { unitFormulaSyntax } from './unit-formula-syntax'
import { findEstimatingUnit, formulaUnitOf } from '../units/estimating'
import {
  MM_PER_FOOT,
  MM_PER_INCH,
  MM_PER_YARD,
  parseLength,
  type LengthUnits,
} from '../units/length'
import {
  FORMULA_SECTION_EXTENT,
  FORMULA_SIZE_LOOKUP,
  type FormulaSectionExtentSide,
  type FormulaSizeLookup,
  isHostFunction,
  SECTION_EXTENT_ARGS_REFUSAL,
  sectionExtentArgsOk,
  sectionExtentValue,
} from './formula-host-functions'
import {
  FORM_FUNCTIONS,
  FORMULA_FUNCTIONS,
  FORMULA_TAKEOFF_GROUP,
  type FormFunction,
  type FormulaFunction,
  type FormulaFunctionDialect,
  type FormulaFunctionInfo,
  type FormulaTakeoffMeasure,
  formulaFunctionsFor,
  isEstimating,
  isFilterFunction,
  isLog,
  isMath,
  isRounding,
  isTakeoffMeasure,
  namesOf,
  type RoundingFunction,
  takeoffMeasureOf,
} from './formula-functions'

export {
  FORMULA_FUNCTIONS,
  FORMULA_TAKEOFF_GROUP,
  type FormulaFunctionDialect,
  type FormulaFunctionInfo,
  type FormulaTakeoffMeasure,
  formulaFunctionsFor,
}

export {
  FORMULA_SECTION_EXTENT,
  FORMULA_SECTION_EXTENT_SIDES,
  FORMULA_SIZE_LOOKUP,
  formulaCalls,
  type FormulaSectionExtentSide,
  type FormulaSizeLookup,
  type FormulaSizeLookupAnswer,
} from './formula-host-functions'

type FormulaLiteralUnit = 'number' | 'length' | 'angle'
type FormulaBinaryOperator =
  | '+'
  | '-'
  | '*'
  | '/'
  | '^'
  | '<'
  | '<='
  | '>'
  | '>='
  | '='
  | '!='
  | 'and'
  | 'or'
export type FormulaNode =
  /**
   * `value` is millimetres for lengths, degrees for angles; `text` is the canonical literal.
   * `unitCode` is a unit of the host's registry (`syntax.units`), and `value` is in that unit.
   */
  | { type: 'number'; value: number; unit: FormulaLiteralUnit; text: string; unitCode?: string }
  | { type: 'boolean'; value: boolean }
  /** Text in double quotes (`syntax.text`). */
  | { type: 'text'; value: string }
  | { type: 'pi' }
  /** `member`: the member read after the name (`[Stud].widthMm`, FI4). */
  | { type: 'name'; name: string; member?: string }
  /**
   * A formula of a list read in place (`formula-list.ts`), never parsed from text: it reads exactly
   * as `body` written out in parentheses would, and one evaluation works it out once. With `unit`
   * (the row's declared unit), its value converts to that unit where it can (`formulaValueInUnit`).
   */
  | { type: 'named'; name: string; body: FormulaNode; unit?: string }
  | { type: 'unary'; op: '-' | 'not'; operand: FormulaNode }
  | { type: 'binary'; op: FormulaBinaryOperator; left: FormulaNode; right: FormulaNode }
  | { type: 'call'; fn: FormulaFunction; args: FormulaNode[] }

/**
 * Variants of the grammar for formulas written elsewhere: the PDF app's custom columns, which are
 * Bluebeam's expressions (`[Length] * 2`, `1,5`).
 */
export interface FormulaSyntax {
  /** Names only in brackets: a bare word that is no keyword or function is refused. */
  bracketedNamesOnly?: boolean
  /** `1,5` is a decimal (one comma between digits, no spaces) outside a call's parentheses. */
  decimalComma?: boolean
  /** Plain numbers may have an exponent (`1e3`, `2.5E-2`). */
  exponent?: boolean
  /** Text in double quotes (`"flying"`); after digits, `"` stays inches where lengths are on. */
  text?: boolean
  /** `condition ? then: else` beside `if(condition, then, else)`, which it reads as. */
  conditionalOperator?: boolean
  /** Lengths, areas and volumes with their unit (`10 lf`, `50 m²`, `27 cy`), in mm, mm² and mm³. */
  quantityLiterals?: boolean
  /**
   * Unit literals of a registry: `units(code)` is the registry's code for a typed one (in any
   * case), or undefined. With it, the builder's length and angle literals are off.
   */
  units?: (code: string) => string | undefined
  /**
   * A bare name may have dotted parts (`order.qty`, `line_total.1`), as PDF form field names do.
   */
  dottedNames?: boolean
  /**
   * The PDF form calculations' functions (FA26): `sum`, `product`, `average` (one value or more),
   * `abs(x)`, and `round(x, digits)` beside `round(x)`. Each is a function only when called, so a
   * field named `sum` stays a name.
   */
  formFunctions?: boolean
  /**
   * The takeoff functions `length`, `area`, `volume`, `count`, `edgeLength` and `perimeter`
   * (guide allowances, TG8, ET11), each a function only when called, so a variable named `Length`
   * or `Area` stays a name.
   */
  takeoffFunctions?: boolean
  /**
   * The view filter text functions: `contains(text, part)`, `beginswith(text, part)` and
   * `endswith(text, part)`, yes or no, without regard to case. Each is a function only when called,
   * so a field named `Contains` stays a name.
   */
  filterFunctions?: boolean
}

/**
 * A parse result. A refusal says where, as offsets into the text given (`from` ≤ `to`; an empty
 * range at the end for a formula that stops too early).
 */
export type ParseFormulaResult =
  | { ok: true; ast: FormulaNode }
  | { ok: false; error: string; from: number; to: number }
/** Text comes only from text literals and from names or tables that read text. */
export type FormulaValue = number | boolean | string
/** A number in a unit of the host's registry, as a name or a table may read it. */
export interface FormulaQuantity {
  value: number
  unit: string
}
/**
 * A value with named numeric members that a formula reads one at a time (`[Stud].widthMm`, FI4): a
 * profile parameter's row sizes in mm. Read without a member, it is an error.
 */
export interface FormulaMembers {
  members: Readonly<Record<string, number>>
  /** What the value is, for errors ("profile"); default "value". */
  what?: string
}
/** A number with a unit of several codes (`ea/lf`: `{ ea: 1, lf: -1 }`), as a name may read it. */
export interface FormulaUnitValue {
  value: number
  units: FormulaUnit
}
/** A unit as powers of registry codes (`{ sf: 1, in: 1 }`); no unit when absent or empty. */
export type FormulaUnit = Readonly<Record<string, number>>
/** A registry unit: its dimension as powers of base dimensions (`{ length: 2 }`) and its factor. */
export interface FormulaUnitInfo {
  dimension: Readonly<Record<string, number>>
  /** The factor to the dimension's base unit; 1 when absent. */
  toBase?: number
  /**
   * A unit that has no factor to anything (`factor`, `usd`, `usd/cy`; AFU4): a number holding it is
   * taken as written, never converted. A count or a percent is a plain number and has no such flag,
   * and a rate of two real units (`lb/cy`) is a compound with its own factor (`formulaUnitIn`).
   */
  asWritten?: boolean
}
export type EvaluateFormulaResult =
  | { ok: true; value: FormulaValue; unit?: FormulaUnit }
  | { ok: false; error: string }
export interface EvaluateFormulaOptions {
  unitSystem?: LengthUnits
  /**
   * The registry of unit literals, quantities and `convert` (the built-in estimating units of
   * `src/units/estimating.ts` when absent); a code it lacks is a dimension of its own.
   */
  units?: (code: string) => FormulaUnitInfo | undefined
  /** `lookup(table, keys…)`: the value, or undefined when the table or the row is missing. */
  lookup?: (
    table: string,
    keys: readonly FormulaValue[],
  ) => FormulaValue | FormulaQuantity | undefined
  /**
   * `size_lookup(table, column, default, keys…)` (DFE2): the family's lookup tables. Without it,
   * `size_lookup` is a formula error (no tables are available where the formula is evaluated).
   */
  sizeLookup?: FormulaSizeLookup
  /**
   * `section_extent(side)`: the member family's section extent on `side` in millimetres, or
   * undefined when its section makes no profile. Without it, `section_extent` is a formula error
   * (only a member family answers it).
   */
  sectionExtent?: (side: FormulaSectionExtentSide) => number | undefined
  /**
   * A takeoff call (`syntax.takeoffFunctions`): the quantity of the condition's objects that pass
   * every filter, or a refusal (text) the formula reports; undefined when there is no takeoff.
   */
  takeoff?: (
    query: FormulaTakeoffQuery,
  ) => FormulaValue | FormulaQuantity | FormulaUnitValue | { refusal: string }
}

/** One filter of a takeoff call: a category set, `=` or `!=`, and the value compared. */
export interface FormulaTakeoffFilter {
  /** The category set's name as written (`EdgeType`, `[Edge type]`). */
  category: string
  op: '=' | '!='
  value: string
}
/** What a takeoff call asks the host. */
export interface FormulaTakeoffQuery {
  measure: FormulaTakeoffMeasure
  /** The condition's name as written in quotes; with `group`, the group's. */
  condition: string
  /** Written `group("…")`: `condition` names a group of conditions, not one condition. */
  group?: true
  filters: FormulaTakeoffFilter[]
}
/**
 * FI4: the parameter kind (`kinds` of `checkFormulaKind`) whose names are read only with a member,
 * a profile parameter's row size (`[Stud].widthMm`).
 */
export const FORMULA_MEMBER_KIND = 'profile'
/** The parameter kinds a formula can produce or read (material parameters cannot appear). */
export type FormulaKind = 'length' | 'angle' | 'number' | 'boolean'
export type FormulaOrderResult = { ok: true; order: string[] } | { ok: false; error: string }

export { displayValue, formatFormula, isFormulaReservedWord } from './formula-format'

// ---------------------------------------------------------------------------------------------
// Tokens

type TokenBody =
  | { kind: 'number'; node: Extract<FormulaNode, { type: 'number' }>; raw: string }
  | { kind: 'word'; text: string; raw: string }
  /** A name in brackets; `text` is the name, trimmed. */
  | { kind: 'name'; text: string; raw: string }
  /** Text in double quotes. */
  | { kind: 'text'; text: string; raw: string }
  /** `.key` directly after a name (FI4); `text` is the key. */
  | { kind: 'member'; text: string; raw: string }
  | { kind: 'op'; text: string; raw: string }
  /** What the lenient lexer could not read (`scanFormula`); the strict one throws instead. */
  | { kind: 'error'; message: string; raw: string }
  | { kind: 'end'; raw: '' }
/** A token and its place in the source: `from` inclusive, `to` exclusive. */
type Token = TokenBody & { from: number; to: number }

const DECIMAL = String.raw`\d+(?:\.\d+)?|\.\d+`
const IMPERIAL_NUMBER = String.raw`\d+\s+\d+\/\d+|\d+\/\d+|${DECIMAL}`
const WORD_END = String.raw`(?![\p{L}\p{N}_])`
const FEET = String.raw`'|′|ft`
const INCHES = String.raw`"|″|in`
const compoundPattern = new RegExp(
  String.raw`(${IMPERIAL_NUMBER})(?:${FEET})(?:-|\s*)(${IMPERIAL_NUMBER})(?:${INCHES})${WORD_END}`,
  'uy',
)
const imperialPattern = new RegExp(
  String.raw`(${IMPERIAL_NUMBER})(${FEET}|${INCHES})${WORD_END}`,
  'uy',
)
const metricPattern = new RegExp(String.raw`(${DECIMAL})(mm|m|°|degrees|deg)${WORD_END}`, 'uy')
const plainPattern = new RegExp(String.raw`${DECIMAL}`, 'uy')
const EXPONENT = String.raw`(?:[eE][+-]?\d+)?`
const exponentPattern = new RegExp(String.raw`(?:${DECIMAL})${EXPONENT}`, 'uy')
const commaPattern = new RegExp(String.raw`\d+,\d+${EXPONENT}`, 'uy')
/** Every function word of the engine (`FORMULA_FUNCTIONS`). */
const CALLS: ReadonlySet<string> = new Set(
  FORMULA_FUNCTIONS.filter((fn) => fn.dialect !== 'takeoff' && fn.dialect !== 'filter').map(
    (fn) => fn.name,
  ),
)
/**
 * The functions that must be called: a bare `min` is an error, a bare `select` (or `log`) a name.
 * The DFE2 and DFE9 additions are words only when called, so no existing name breaks.
 */
const CORE_CALLS: ReadonlySet<string> = new Set(
  namesOf('core').filter((name) => !isLog(name) && !isHostFunction(name)),
)
const unitPattern = new RegExp(String.raw`(${DECIMAL})([A-Za-z][A-Za-z0-9]*)?${WORD_END}`, 'uy')
const wordPattern = /[\p{L}_][\p{L}\p{N}_]*/uy
const dottedWordPattern = /[\p{L}_][\p{L}\p{N}_]*(?:\.[\p{L}\p{N}_]+)*/uy
const operators: [string, string][] = [
  ['<=', '<='],
  ['>=', '>='],
  ['==', '='],
  ['!=', '!='],
  ['<>', '!='],
  ['≤', '<='],
  ['≥', '>='],
  ['≠', '!='],
  ['<', '<'],
  ['>', '>'],
  ['=', '='],
  ['+', '+'],
  ['-', '-'],
  ['−', '-'],
  ['*', '*'],
  ['×', '*'],
  ['·', '*'],
  ['/', '/'],
  ['÷', '/'],
  ['^', '^'],
  ['(', '('],
  [')', ')'],
  [',', ','],
]

/** A refusal; `from`/`to` say where in the source, when known. */
class FormulaError extends Error {
  constructor(
    message: string,
    readonly from?: number,
    readonly to?: number,
  ) {
    super(message)
  }
}

/** Collapses the spaces of a mixed fraction and normalizes a decimal (`1.50` → `1.5`). */
const canonicalMagnitude = (text: string): string =>
  text.includes('/') ? text.trim().split(/\s+/).join(' ') : String(Number(text))

/** `text` is the canonical literal; `source` is what the length parser reads (default `text`). */
function lengthLiteral(text: string, source = text): Extract<FormulaNode, { type: 'number' }> {
  const parsed = parseLength(source, 'mm')
  if (!parsed.ok) throw new FormulaError(`Invalid length ${text}`)
  return { type: 'number', value: parsed.millimeters, unit: 'length', text }
}

function matchAt(pattern: RegExp, source: string, index: number): RegExpExecArray | null {
  pattern.lastIndex = index
  return pattern.exec(source)
}

/** A number with an optional unit code of the host's registry (`syntax.units`). */
function unitNumberToken(
  source: string,
  index: number,
  units: (code: string) => string | undefined,
): TokenBody | null {
  const match = matchAt(unitPattern, source, index)
  if (!match) return null
  const magnitude = canonicalMagnitude(match[1])
  const node: Extract<FormulaNode, { type: 'number' }> = {
    type: 'number',
    value: Number(magnitude),
    unit: 'number',
    text: magnitude,
  }
  if (match[2] !== undefined) {
    const code = units(match[2])
    if (code === undefined)
      return {
        kind: 'error',
        message: `Unknown unit ${match[2]}`,
        raw: match[0],
      }
    node.text = `${magnitude}${code}`
    node.unitCode = code
  }
  return { kind: 'number', node, raw: match[0] }
}

/** One unit of an area or a volume in mm² or mm³ (`syntax.quantityLiterals`). */
const QUANTITY_LITERALS: Readonly<Record<string, number>> = {
  'm²': 1e6,
  m2: 1e6,
  'cm²': 100,
  cm2: 100,
  'mm²': 1,
  mm2: 1,
  'ft²': 92_903.04,
  ft2: 92_903.04,
  sf: 92_903.04,
  'in²': 645.16,
  in2: 645.16,
  'yd²': 836_127.36,
  yd2: 836_127.36,
  sy: 836_127.36,
  'm³': 1e9,
  m3: 1e9,
  'mm³': 1,
  mm3: 1,
  'ft³': 28_316_846.592,
  ft3: 28_316_846.592,
  cf: 28_316_846.592,
  'yd³': 764_554_857.984,
  yd3: 764_554_857.984,
  cy: 764_554_857.984,
}
/** One unit of a length written the takeoff's way (`10 lf`, `8 in`, `2 m`), in mm. */
const LENGTH_QUANTITY_LITERALS: Readonly<Record<string, number>> = {
  lf: MM_PER_FOOT,
  ft: MM_PER_FOOT,
  in: MM_PER_INCH,
  yd: MM_PER_YARD,
  m: 1000,
  cm: 10,
  mm: 1,
}
/** With a space, or `lf`, `yd`, `cm` joined: `10ft`, `8in` and `2m` stay the builder's literals. */
const lengthQuantityPattern =
  /(\d+(?:\.\d*)?|\.\d+)(?:\s*(lf|yd|cm)|\s+(ft|in|m|mm))(?![\p{L}\p{N}_])/iuy
const quantityPattern =
  /(\d+(?:\.\d*)?|\.\d+)\s*(m²|m2|cm²|cm2|mm²|mm2|ft²|ft2|sf|in²|in2|yd²|yd2|sy|m³|m3|mm³|mm3|ft³|ft3|cf|yd³|yd3|cy)(?![\p{L}\p{N}_])/iuy

/** A length, an area or a volume with its unit (`syntax.quantityLiterals`), in mm, mm² or mm³. */
function quantityToken(source: string, index: number): TokenBody | null {
  const match = matchAt(quantityPattern, source, index)
  const factor = match && QUANTITY_LITERALS[match[2].toLowerCase()]
  if (!match || !factor) {
    const length = matchAt(lengthQuantityPattern, source, index)
    if (!length) return null
    const code = (length[2] ?? length[3]).toLowerCase()
    return {
      kind: 'number',
      node: {
        type: 'number',
        value: Number(length[1]) * LENGTH_QUANTITY_LITERALS[code],
        unit: 'length',
        text: length[0].replace(/\s+/g, ' '),
      },
      raw: length[0],
    }
  }
  return {
    kind: 'number',
    node: {
      type: 'number',
      value: Number(match[1]) * factor,
      unit: 'number',
      text: match[0].replace(/\s+/g, ' '),
    },
    raw: match[0],
  }
}

function numberToken(
  source: string,
  index: number,
  syntax: FormulaSyntax,
  inCall: boolean,
): TokenBody | null {
  if (syntax.units) return unitNumberToken(source, index, syntax.units)
  if (syntax.quantityLiterals) {
    const quantity = quantityToken(source, index)
    if (quantity) return quantity
  }
  let match = matchAt(compoundPattern, source, index)
  if (match) {
    const feet = canonicalMagnitude(match[1])
    const inches = canonicalMagnitude(match[2])
    return {
      kind: 'number',
      node: lengthLiteral(`${feet}'-${inches}"`, `${feet}' ${inches}"`),
      raw: match[0],
    }
  }
  match = matchAt(imperialPattern, source, index)
  if (match) {
    const symbol = /^('|′|ft)$/.test(match[2]) ? "'" : '"'
    return {
      kind: 'number',
      node: lengthLiteral(`${canonicalMagnitude(match[1])}${symbol}`),
      raw: match[0],
    }
  }
  match = matchAt(metricPattern, source, index)
  if (match) {
    const magnitude = canonicalMagnitude(match[1])
    const node: Extract<FormulaNode, { type: 'number' }> =
      match[2] === 'mm' || match[2] === 'm'
        ? lengthLiteral(`${magnitude}${match[2]}`)
        : { type: 'number', value: Number(magnitude), unit: 'angle', text: `${magnitude}°` }
    return { kind: 'number', node, raw: match[0] }
  }
  match =
    (syntax.decimalComma && !inCall ? matchAt(commaPattern, source, index) : null) ??
    matchAt(syntax.exponent ? exponentPattern : plainPattern, source, index)
  if (match) {
    const text = canonicalMagnitude(match[0].replace(',', '.'))
    return {
      kind: 'number',
      node: { type: 'number', value: Number(text), unit: 'number', text },
      raw: match[0],
    }
  }
  return null
}

/**
 * The tokens of `source` from `start` on. Strict, it throws at the first character it cannot read
 * (with its place); lenient (`scanFormula`), it records an `error` token and reads on.
 */
function lex(source: string, syntax: FormulaSyntax, start: number, lenient: boolean): Token[] {
  const tokens: Token[] = []
  /** Per open parenthesis: whether it opens a call's arguments (where a comma separates). */
  const parens: boolean[] = []
  /**
   * Per open parenthesis: whether it opens `size_lookup`'s or `section_extent`'s, where text reads
   * in any syntax.
   */
  const quoted: boolean[] = []
  let index = start
  const push = (body: TokenBody, from: number, to: number) => {
    if (body.kind === 'error' && !lenient) throw new FormulaError(body.message, from, to)
    tokens.push({ ...body, from, to })
    index = to
  }
  const fail = (message: string, from: number, to: number) =>
    push({ kind: 'error', message, raw: source.slice(from, to) }, from, to)
  /** FI4: `.key` directly after a name, as one `member` token. */
  const pushMember = () => {
    if (source[index] !== '.') return
    const key = matchAt(wordPattern, source, index + 1)
    if (key)
      push({ kind: 'member', text: key[0], raw: `.${key[0]}` }, index, index + 1 + key[0].length)
  }
  outer: while (index < source.length) {
    if (/\s/.test(source[index])) {
      index += 1
      continue
    }
    const from = index
    if (source[index] === '[') {
      const end = source.indexOf(']', index + 1)
      if (end < 0) {
        fail('Missing `]`', from, source.length)
        continue
      }
      const name = source.slice(index + 1, end).trim()
      if (!name) fail('A name in brackets is empty', from, end + 1)
      else {
        push({ kind: 'name', text: name, raw: source.slice(index, end + 1) }, from, end + 1)
        pushMember()
      }
      continue
    }
    if ((syntax.text || quoted.at(-1)) && source[index] === '"') {
      const literal = textLiteralAt(source, index)
      if (literal) push({ kind: 'text', text: literal.text, raw: literal.raw }, from, literal.end)
      else fail('Missing closing `"`', from, source.length)
      continue
    }
    let number: TokenBody | null
    try {
      number = numberToken(source, index, syntax, parens.at(-1) ?? false)
    } catch (error) {
      if (!(error instanceof FormulaError)) throw error
      fail(error.message, from, from + 1)
      continue
    }
    if (number) {
      push(number, from, from + number.raw.length)
      continue
    }
    const word = matchAt(syntax.dottedNames ? dottedWordPattern : wordPattern, source, index)
    if (word) {
      push({ kind: 'word', text: word[0], raw: word[0] }, from, from + word[0].length)
      pushMember()
      continue
    }
    if (syntax.conditionalOperator && (source[index] === '?' || source[index] === ':')) {
      push({ kind: 'op', text: source[index], raw: source[index] }, from, from + 1)
      continue
    }
    for (const [symbol, canonical] of operators)
      if (source.startsWith(symbol, index)) {
        if (canonical === '(') {
          const previous = tokens.at(-1)
          const word = previous?.kind === 'word' ? previous.text.toLowerCase() : undefined
          parens.push(word !== undefined && CALLS.has(word))
          quoted.push(word !== undefined && isHostFunction(word))
        } else if (canonical === ')') {
          parens.pop()
          quoted.pop()
        }
        push({ kind: 'op', text: canonical, raw: symbol }, from, from + symbol.length)
        continue outer
      }
    const char = String.fromCodePoint(source.codePointAt(index)!)
    fail(`Unexpected character \`${char}\``, from, from + char.length)
  }
  tokens.push({ kind: 'end', raw: '', from: source.length, to: source.length })
  return tokens
}

/** Where a formula's text starts: after leading spaces and a leading `=` (as the field shows it). */
const formulaStart = (text: string): number => /^\s*(?:=(?!=))?/.exec(text)![0].length

// ---------------------------------------------------------------------------------------------
// Parser

const comparisonOperators = COMPARISON_OPERATORS

class Parser {
  private index = 0
  constructor(
    private readonly tokens: Token[],
    private readonly syntax: FormulaSyntax,
  ) {}

  /** A method, not a getter, so TypeScript does not keep a narrowing across `this.index` moves. */
  private current(): Token {
    return this.tokens[this.index]
  }
  /** The current operator (canonical), if the current token is one. */
  private op(): string | undefined {
    const token = this.current()
    return token.kind === 'op' ? token.text : undefined
  }
  private isOp(text: string): boolean {
    return this.op() === text
  }
  private isWord(text: string): boolean {
    const token = this.current()
    return token.kind === 'word' && token.text.toLowerCase() === text
  }
  /** A refusal at `token` (the current one by default). */
  private fail(message: string, token: Token = this.current()): FormulaError {
    return new FormulaError(message, token.from, token.to)
  }
  private unexpected(): FormulaError {
    return this.current().kind === 'end'
      ? this.fail('Expected a value')
      : this.fail(`Unexpected \`${this.current().raw}\``)
  }

  parse(): FormulaNode {
    if (this.current().kind === 'end') throw this.fail('Enter a formula')
    const node = this.expression()
    if (this.current().kind !== 'end') throw this.unexpected()
    return node
  }

  /** `syntax.conditionalOperator`: `condition ? then: else`, as `if(condition, then, else)`. */
  private expression(): FormulaNode {
    const condition = this.or()
    if (!this.isOp('?')) return condition
    this.index += 1
    const then = this.expression()
    if (!this.isOp(':')) throw this.fail('Expected `:` after the value for yes')
    this.index += 1
    return { type: 'call', fn: 'if', args: [condition, then, this.expression()] }
  }

  private or(): FormulaNode {
    let left = this.and()
    while (this.isWord('or')) {
      this.index += 1
      left = { type: 'binary', op: 'or', left, right: this.and() }
    }
    return left
  }

  private and(): FormulaNode {
    let left = this.not()
    while (this.isWord('and')) {
      this.index += 1
      left = { type: 'binary', op: 'and', left, right: this.not() }
    }
    return left
  }

  private not(): FormulaNode {
    if (!this.isWord('not')) return this.comparison()
    this.index += 1
    return { type: 'unary', op: 'not', operand: this.not() }
  }

  private comparison(): FormulaNode {
    const left = this.additive()
    const op = this.op()
    if (op === undefined || !comparisonOperators.has(op)) return left
    this.index += 1
    const node: FormulaNode = {
      type: 'binary',
      op: op as FormulaBinaryOperator,
      left,
      right: this.additive(),
    }
    if (comparisonOperators.has(this.op() ?? ''))
      throw this.fail("Comparisons can't be chained; join them with `and`")
    return node
  }

  private additive(): FormulaNode {
    let left = this.multiplicative()
    while (this.isOp('+') || this.isOp('-')) {
      const op = this.op() as '+' | '-'
      this.index += 1
      left = { type: 'binary', op, left, right: this.multiplicative() }
    }
    return left
  }

  private multiplicative(): FormulaNode {
    let left = this.unary()
    while (this.isOp('*') || this.isOp('/')) {
      const op = this.op() as '*' | '/'
      this.index += 1
      left = { type: 'binary', op, left, right: this.unary() }
    }
    return left
  }

  private unary(): FormulaNode {
    if (this.isOp('-')) {
      this.index += 1
      return { type: 'unary', op: '-', operand: this.unary() }
    }
    if (this.isOp('+')) {
      this.index += 1
      return this.unary()
    }
    return this.power()
  }

  /** `base ^ exponent`, right-associative; the exponent may carry a sign (`2^-1`). */
  private power(): FormulaNode {
    const base = this.primary()
    if (!this.isOp('^')) return base
    this.index += 1
    return { type: 'binary', op: '^', left: base, right: this.unary() }
  }

  private primary(): FormulaNode {
    const token = this.current()
    if (token.kind === 'number') {
      this.index += 1
      return token.node
    }
    if (this.isOp('(')) {
      this.index += 1
      const node = this.expression()
      if (!this.isOp(')')) {
        if (this.current().kind === 'end') throw this.fail('Missing `)`', token)
        throw this.unexpected()
      }
      this.index += 1
      return node
    }
    if (token.kind === 'name') {
      this.index += 1
      return this.member({ type: 'name', name: token.text })
    }
    if (token.kind === 'text') {
      this.index += 1
      return { type: 'text', value: token.text }
    }
    if (token.kind !== 'word') throw this.unexpected()
    const word = token.text.toLowerCase()
    const called =
      this.tokens[this.index + 1]?.kind === 'op' && this.tokens[this.index + 1].raw === '('
    if (called && (isEstimating(word) || isLog(word) || isHostFunction(word))) {
      this.index += 2
      return this.call(word, token)
    }
    if (word === 'min' || word === 'max' || word === 'if' || isRounding(word) || isMath(word)) {
      if (!called)
        throw this.fail(
          word === 'if'
            ? '`if` needs parentheses: if(condition, then, else)'
            : word === 'atan2'
              ? '`atan2` needs parentheses: atan2(y, x)'
              : isRounding(word) || isMath(word)
                ? `\`${word}\` needs parentheses: ${word}(x)`
                : `\`${word}\` needs parentheses: ${word}(a, b)`,
        )
      this.index += 2
      return this.call(word, token)
    }
    if (called && this.syntax.formFunctions && FORM_FUNCTIONS.has(word)) {
      this.index += 2
      return this.call(word as FormFunction, token)
    }
    if (called && this.syntax.filterFunctions && isFilterFunction(word)) {
      this.index += 2
      return this.call(word, token)
    }
    const takeoff = called && this.syntax.takeoffFunctions ? takeoffMeasureOf(word) : undefined
    if (takeoff) {
      this.index += 2
      return this.call(takeoff, token)
    }
    if (called && this.syntax.takeoffFunctions && word === FORMULA_TAKEOFF_GROUP)
      throw this.fail(
        '`group` names a group of conditions only as the first argument of a takeoff function: area(group("Slabs on grade"))',
      )
    if (called) throw this.fail(`Unknown function ${token.text}`)
    if (word === 'and' || word === 'or' || word === 'not') throw this.unexpected()
    this.index += 1
    if (word === 'pi') return { type: 'pi' }
    if (word === 'yes' || word === 'true') return { type: 'boolean', value: true }
    if (word === 'no' || word === 'false') return { type: 'boolean', value: false }
    if (this.syntax.bracketedNamesOnly)
      throw this.fail(`Names go in brackets: [${token.text}]`, token)
    return this.member({ type: 'name', name: token.text })
  }

  /** A name with the member read after it, when one follows (FI4). */
  private member(node: Extract<FormulaNode, { type: 'name' }>): FormulaNode {
    const token = this.current()
    if (token.kind !== 'member') return node
    this.index += 1
    return { ...node, member: token.text }
  }

  /** A call's arguments and closing parenthesis; `word` is the function's token (for errors). */
  private call(fn: FormulaFunction, word: Token): FormulaNode {
    const args: FormulaNode[] = []
    const argument = (at: number): FormulaNode =>
      isTakeoffMeasure(fn) && at === 0
        ? this.takeoffSubject()
        : fn === FORMULA_SIZE_LOOKUP && at < 2
          ? this.sizeLookupPart(at === 0 ? 'table' : 'column', word)
          : this.expression()
    if (!this.isOp(')')) {
      args.push(argument(0))
      while (this.isOp(',')) {
        this.index += 1
        args.push(argument(args.length))
      }
    }
    if (!this.isOp(')')) {
      if (this.current().kind === 'end') throw this.fail('Missing `)`', word)
      throw this.unexpected()
    }
    const close = this.current()
    this.index += 1
    const refuse = (message: string) => new FormulaError(message, word.from, close.to)
    if (fn === 'if' && args.length !== 3)
      throw refuse('`if` needs three values: if(condition, then, else)')
    if ((fn === 'roundup' || fn === 'rounddown') && args.length > 2)
      throw refuse(`\`${fn}\` needs one or two values: ${fn}(x) or ${fn}(x, step)`)
    if (fn === 'select' && args.length < 3)
      throw refuse('`select` needs a key, a case and a value: select(key, case, value, …)')
    if (fn === 'band' && args.length < 3)
      throw refuse('`band` needs a value, a limit and a value: band(x, upTo, value, …)')
    if (fn === 'lookup' && (args.length < 2 || args.length > 3))
      throw refuse('`lookup` needs a table and one or two keys: lookup(table, key)')
    if (fn === 'convert' && (args.length !== 2 || args[1].type !== 'text'))
      throw refuse('`convert` needs a value and a unit in quotes: convert(x, "cy")')
    if (fn === FORMULA_SIZE_LOOKUP && args.length < 4)
      throw refuse(
        '`size_lookup` needs a table, a column, a default and at least one key: size_lookup(table, "column", default, key)',
      )
    if (fn === FORMULA_SECTION_EXTENT && !sectionExtentArgsOk(args))
      throw refuse(SECTION_EXTENT_ARGS_REFUSAL)
    if (isFilterFunction(fn) && args.length !== 2)
      throw refuse(`\`${fn}\` needs a text and a part: ${fn}(text, part)`)
    if (fn === 'round' && this.syntax.formFunctions) {
      if (args.length !== 1 && args.length !== 2)
        throw refuse('`round` needs one or two values: round(x) or round(x, digits)')
    } else if (fn === 'atan2') {
      if (args.length !== 2) throw refuse('`atan2` needs two values: atan2(y, x)')
    } else if ((isRounding(fn) || isMath(fn) || isLog(fn)) && args.length !== 1)
      throw refuse(`\`${fn}\` needs one value: ${fn}(x)`)
    if (isTakeoffMeasure(fn)) {
      if (args[0]?.type !== 'text' && !isTakeoffGroup(args[0]))
        throw refuse(
          `\`${fn}\` needs a condition in quotes first, or a group: ${fn}("Slab edge", …), ${fn}(group("Slabs on grade"), …)`,
        )
      const filter = args.slice(1).find((arg) => !takeoffFilterOf(arg))
      if (filter)
        throw refuse(
          `\`${fn}\` filters are written Category = "value" or Category != "value" after the condition`,
        )
    }
    if (fn !== 'if' && args.length === 0) throw refuse(`\`${fn}\` needs at least one value`)
    return { type: 'call', fn, args }
  }

  /**
   * `size_lookup`'s table or column (DFE2): a name, bare (`Pipe_sizes`, `Sizes.csv`) or bracketed
   * (`[Pipe sizes]`), or text in quotes, read as text. It names part of a table, never a parameter,
   * so it is no dependency.
   */
  private sizeLookupPart(part: 'table' | 'column', call: Token): FormulaNode {
    const token = this.current()
    let value: string | undefined
    if (token.kind === 'text' || token.kind === 'name' || token.kind === 'word') {
      this.index += 1
      value = token.text
      const member = this.current()
      if (token.kind === 'word' && member.kind === 'member') {
        this.index += 1
        value = `${value}.${member.text}`
      }
    }
    if (value === undefined || !(this.isOp(',') || this.isOp(')')))
      throw this.fail(
        `\`size_lookup\` needs a ${part} name ${part === 'table' ? 'first' : 'second'}, bare, in brackets or in quotes: size_lookup(table, "column", default, key)`,
        value === undefined ? token : call,
      )
    return { type: 'text', value }
  }

  /**
   * A takeoff call's first argument: `group("…")` (its word, a name in quotes and `)`), else any
   * value (a condition in quotes; `call` refuses anything else).
   */
  private takeoffSubject(): FormulaNode {
    const next = this.tokens[this.index + 1]
    if (!this.isWord(FORMULA_TAKEOFF_GROUP) || next?.kind !== 'op' || next.raw !== '(')
      return this.expression()
    const word = this.current()
    this.index += 2
    const name = this.current()
    if (name.kind !== 'text')
      throw this.fail('`group` needs a folder or kind in quotes: group("Slabs on grade")', word)
    this.index += 1
    if (!this.isOp(')')) {
      if (this.current().kind === 'end') throw this.fail('Missing `)`', word)
      throw this.unexpected()
    }
    this.index += 1
    return { type: 'call', fn: FORMULA_TAKEOFF_GROUP, args: [{ type: 'text', value: name.text }] }
  }
}

/** Whether `node` is a takeoff call's `group("…")`. */
const isTakeoffGroup = (node: FormulaNode | undefined): boolean =>
  node?.type === 'call' && node.fn === FORMULA_TAKEOFF_GROUP

/** A takeoff call's filter argument (`Category = value`, `Category != value`), or null. */
function takeoffFilterOf(
  node: FormulaNode,
): { category: string; op: '=' | '!='; value: FormulaNode } | null {
  if (node.type !== 'binary' || (node.op !== '=' && node.op !== '!=')) return null
  if (node.left.type !== 'name') return null
  return { category: node.left.name, op: node.op, value: node.right }
}

/** A built-in estimating unit as the evaluator reads it (`src/units/estimating.ts`). */
const builtInFormulaUnit = (code: string): FormulaUnitInfo | undefined => {
  const unit = findEstimatingUnit(code)
  return unit && formulaUnitOf(unit)
}

/** How many formula texts of one kept syntax `parseFormula` keeps parsed (FDS3). */
const PARSED_FORMULA_LIMIT = 4096
/**
 * Parse results of the default syntax by text: a family's formulas are read for every instance, so
 * each text is parsed once. Bounded: the oldest text is dropped first. Results are shared: never
 * mutate an AST.
 */
const parsedFormulas = new Map<string, ParseFormulaResult>()
/**
 * Parse results of frozen syntaxes (the family grammar, `FAMILY_FORMULA_SYNTAX`), by syntax object
 * then text, as `parsedFormulas`. DFC: validating a 2D family at an instance's values parsed each
 * of its formulas again, for every plane and vertex that reads one.
 */
const parsedBySyntax = new WeakMap<FormulaSyntax, Map<string, ParseFormulaResult>>()

/** Whether `syntax` is the default one (no option set), whose parses are kept by text. */
function defaultSyntax(syntax: FormulaSyntax): boolean {
  for (const _key in syntax) return false
  return true
}

/**
 * The parses kept for `syntax`: the default syntax's, or a frozen syntax's own (a frozen object
 * never changes, so its identity stands for its options); none for any other syntax.
 */
function parsesOf(syntax: FormulaSyntax): Map<string, ParseFormulaResult> | undefined {
  if (defaultSyntax(syntax)) return parsedFormulas
  if (!Object.isFrozen(syntax)) return undefined
  let parses = parsedBySyntax.get(syntax)
  if (!parses) parsedBySyntax.set(syntax, (parses = new Map()))
  return parses
}

/**
 * Parses formula text; a leading `=` (as the field shows it) is ignored. A refusal carries its
 * place in `text` (`from`/`to`). Parses of the default syntax and of a frozen syntax are kept by
 * text (shared: never mutate the result).
 */
export function parseFormula(text: string, syntax: FormulaSyntax = {}): ParseFormulaResult {
  const parses = parsesOf(syntax)
  if (!parses) return parseFormulaText(text, syntax)
  const known = parses.get(text)
  if (known) return known
  const result = parseFormulaText(text, syntax)
  if (parses.size >= PARSED_FORMULA_LIMIT) parses.delete(parses.keys().next().value as string)
  parses.set(text, result)
  return result
}

/** How many times `parseFormula` parsed text rather than reading a kept parse (tests). */
let formulaParses = 0
export const formulaParseCount = (): number => formulaParses

function parseFormulaText(text: string, syntax: FormulaSyntax): ParseFormulaResult {
  formulaParses++
  try {
    const tokens = lex(text, syntax, formulaStart(text), false)
    return { ok: true, ast: new Parser(tokens, syntax).parse() }
  } catch (error) {
    if (error instanceof FormulaError)
      return {
        ok: false,
        error: error.message,
        from: error.from ?? 0,
        to: error.to ?? text.length,
      }
    throw error
  }
}

// ---------------------------------------------------------------------------------------------
// Scanning (the formula field's badges, colours and renames)

/**
 * What a piece of formula text is, as an editor shows it: a `name` (bare or bracketed) or a
 * `table` (the quoted first argument of `lookup`) is a reference; a `function` is a call word (or a
 * core function word not called); a `keyword` is `and`, `or`, `not`, `pi` or a yes/no word; an
 * `error` is text the lexer could not read (an unclosed bracket or quote, an unknown unit, a stray
 * character).
 */
export type FormulaScanKind =
  | 'number'
  | 'name'
  | 'table'
  | 'function'
  | 'keyword'
  | 'text'
  | 'operator'
  | 'error'
  /** The quoted first argument of a takeoff call (`syntax.takeoffFunctions`): a condition. */
  | 'condition'
  /** The left side of a takeoff call's filter (`EdgeType` in `EdgeType = "Glazing system"`). */
  | 'category'
  /** `.key` read after a name (FI4: a profile parameter's row size); `name` is the key. */
  | 'member'

export interface FormulaScanToken {
  kind: FormulaScanKind
  /** Offsets into the scanned text: `from` inclusive, `to` exclusive. */
  from: number
  to: number
  /** The source text of the token. */
  raw: string
  /** A reference's name (trimmed, without brackets or quotes), a function's word. */
  name?: string
  /** A name written in brackets (`[Depth]`, UI11: kept as typed). */
  bracketed?: boolean
  /** A number's unit code (`27cy`), when it has one. */
  unit?: string
  /** Why an `error` token could not be read. */
  message?: string
}

const KEYWORDS: ReadonlySet<string> = new Set([
  'and',
  'or',
  'not',
  'pi',
  'yes',
  'no',
  'true',
  'false',
])

/**
 * The tokens of formula text with their offsets, read leniently: it never stops at an error (an
 * unreadable piece is an `error` token and reading goes on), and it does not parse, so a formula
 * being typed still colours and shows its references. Whitespace and a leading `=` are skipped.
 */
export function scanFormula(text: string, syntax: FormulaSyntax = {}): FormulaScanToken[] {
  const tokens = lex(text, syntax, formulaStart(text), true)
  const out: FormulaScanToken[] = []
  /** Per open parenthesis: whether it opens a takeoff call's arguments. */
  const parens: boolean[] = []
  /** Per open parenthesis: the argument it is at when it opens `size_lookup`'s, else undefined. */
  const sizeLookupArgs: (number | undefined)[] = []
  const isOp = (token: Token | undefined, op: string) => token?.kind === 'op' && token.text === op
  /**
   * DFE2: `size_lookup`'s table (`table`) or column (`text`), a whole argument that is a name or
   * text; undefined anywhere else.
   */
  const sizeLookupPart = (index: number): 'table' | 'text' | undefined => {
    const at = sizeLookupArgs.at(-1)
    if (at === undefined || at > 1) return undefined
    const before = tokens[index - 1]
    let after = tokens[index + 1]
    if (after?.kind === 'member' && tokens[index].kind === 'word') after = tokens[index + 2]
    if (!(isOp(before, '(') || isOp(before, ',')) || !(isOp(after, ',') || isOp(after, ')')))
      return undefined
    return at === 0 ? 'table' : 'text'
  }
  const isTakeoffCall = (token: Token | undefined) =>
    !!syntax.takeoffFunctions &&
    token?.kind === 'word' &&
    takeoffMeasureOf(token.text) !== undefined
  /** A name in a takeoff call's arguments, after `(` or `,` and before `=` or `!=`: a category. */
  const isCategory = (index: number) =>
    parens.at(-1) === true &&
    (isOp(tokens[index - 1], ',') || isOp(tokens[index - 1], '(')) &&
    (isOp(tokens[index + 1], '=') || isOp(tokens[index + 1], '!='))
  tokens.forEach((token, index) => {
    const base = { from: token.from, to: token.to, raw: token.raw }
    const next = tokens[index + 1]
    switch (token.kind) {
      case 'end':
        return
      case 'number':
        out.push({
          ...base,
          kind: 'number',
          ...(token.node.unitCode && { unit: token.node.unitCode }),
        })
        return
      case 'name': {
        const part = sizeLookupPart(index)
        if (part) {
          out.push({ ...base, kind: part, name: token.text })
          return
        }
        out.push({
          ...base,
          kind: isCategory(index) ? 'category' : 'name',
          name: token.text,
          bracketed: true,
        })
        return
      }
      case 'text': {
        const call = tokens[index - 2]
        const afterOpen = isOp(tokens[index - 1], '(')
        const table =
          (afterOpen && call?.kind === 'word' && call.text.toLowerCase() === 'lookup') ||
          sizeLookupPart(index) === 'table'
        if (afterOpen && isTakeoffCall(call))
          out.push({ ...base, kind: 'condition', name: token.text })
        else
          out.push(table ? { ...base, kind: 'table', name: token.text } : { ...base, kind: 'text' })
        return
      }
      case 'op':
        if (token.text === '(') {
          const call = tokens[index - 1]
          parens.push(isTakeoffCall(call))
          sizeLookupArgs.push(
            call?.kind === 'word' && call.text.toLowerCase() === FORMULA_SIZE_LOOKUP
              ? 0
              : undefined,
          )
        } else if (token.text === ')') {
          parens.pop()
          sizeLookupArgs.pop()
        } else if (token.text === ',') {
          const at = sizeLookupArgs.at(-1)
          if (at !== undefined) sizeLookupArgs[sizeLookupArgs.length - 1] = at + 1
        }
        out.push({ ...base, kind: 'operator' })
        return
      case 'error':
        out.push({ ...base, kind: 'error', message: token.message })
        return
      case 'member':
        out.push({ ...base, kind: 'member', name: token.text })
        return
      case 'word': {
        const word = token.text.toLowerCase()
        const called = next?.kind === 'op' && next.raw === '('
        const part = sizeLookupPart(index)
        if (part) out.push({ ...base, kind: part, name: token.text })
        else if (KEYWORDS.has(word)) out.push({ ...base, kind: 'keyword' })
        else if ((called && CALLS.has(word)) || CORE_CALLS.has(word))
          out.push({ ...base, kind: 'function', name: word })
        else if (called && isTakeoffCall(token)) out.push({ ...base, kind: 'function', name: word })
        else if (called && syntax.filterFunctions && isFilterFunction(word))
          out.push({ ...base, kind: 'function', name: word })
        else if (called) out.push({ ...base, kind: 'function', name: token.text })
        else
          out.push({
            ...base,
            kind: isCategory(index) ? 'category' : 'name',
            name: token.text,
            bracketed: false,
          })
      }
    }
  })
  return out
}

/** Whether `name` can be written bare in `syntax` (else it goes in brackets). */
export function isBareFormulaName(name: string, syntax: FormulaSyntax = {}): boolean {
  if (syntax.bracketedNamesOnly || isFormulaReservedWord(name) || CALLS.has(name.toLowerCase()))
    return false
  const pattern = syntax.dottedNames ? dottedWordPattern : wordPattern
  const match = matchAt(pattern, name, 0)
  return match?.[0] === name
}

/** A name as formula text: bare when it may be (`Depth`), else in brackets (`[Clear height]`). */
export const formulaNameText = (name: string, syntax: FormulaSyntax = {}): string =>
  isBareFormulaName(name, syntax) ? name : `[${name}]`

/**
 * `text` with every reference to the name `from` (compared without regard to case or outer
 * spaces) renamed `to`, through `scanFormula` (never a regex, so text literals stay as they are).
 * A bracketed reference stays bracketed; a bare one stays bare unless `to` needs brackets. Text
 * without such a reference comes back unchanged (the same string).
 */
export function renameFormulaReference(
  text: string,
  syntax: FormulaSyntax,
  from: string,
  to: string,
): string {
  const key = from.trim().toLowerCase()
  const name = to.trim()
  let out = text
  const hits = scanFormula(text, syntax).filter(
    (token) => token.kind === 'name' && token.name!.toLowerCase() === key,
  )
  for (const token of hits.reverse()) {
    const written = token.bracketed ? `[${name}]` : formulaNameText(name, syntax)
    out = out.slice(0, token.from) + written + out.slice(token.to)
  }
  return out
}

/** Every name read of the formula, in order (a shared `named` body once). */
function visitFormulaNames(
  ast: FormulaNode,
  onName: (node: Extract<FormulaNode, { type: 'name' }>) => void,
): void {
  const read = new Set<FormulaNode>()
  const visit = (node: FormulaNode): void => {
    if (node.type === 'name') onName(node)
    else if (node.type === 'named') {
      if (read.has(node)) return
      read.add(node)
      visit(node.body)
    } else if (node.type === 'unary') visit(node.operand)
    else if (node.type === 'binary') {
      visit(node.left)
      visit(node.right)
    } else if (node.type === 'call') {
      if (!isTakeoffMeasure(node.fn)) node.args.forEach(visit)
      // A takeoff call: the condition is text and a filter's left side names a category set.
      else for (const arg of node.args.slice(1)) visit(takeoffFilterOf(arg)?.value ?? arg)
    }
  }
  visit(ast)
}

/** Parameter names the formula reads, unique, in order of first appearance. */
export function formulaDependencies(ast: FormulaNode): string[] {
  const names: string[] = []
  visitFormulaNames(ast, (node) => {
    if (!names.includes(node.name)) names.push(node.name)
  })
  return names
}

/** FI4: names the formula reads without a member (`Size`, not `[Size].widthMm`), unique. */
export function formulaBareNames(ast: FormulaNode): string[] {
  const names: string[] = []
  visitFormulaNames(ast, (node) => {
    if (node.member === undefined && !names.includes(node.name)) names.push(node.name)
  })
  return names
}

// ---------------------------------------------------------------------------------------------
// Evaluation

const describe = (value: FormulaValue): string =>
  typeof value === 'boolean' ? 'a yes/no value' : typeof value === 'string' ? 'text' : 'a number'
const numberOperand = (op: string, value: FormulaValue): number => {
  if (typeof value !== 'number')
    throw new FormulaError(
      typeof value === 'string'
        ? `\`${op}\` needs numbers, not text`
        : `\`${op}\` needs numbers, not yes/no values`,
    )
  return value
}
const booleanOperand = (op: string, value: FormulaValue): boolean => {
  if (typeof value !== 'boolean')
    throw new FormulaError(
      typeof value === 'string'
        ? `\`${op}\` needs yes/no values, not text`
        : `\`${op}\` needs yes/no values, not numbers`,
    )
  return value
}
/** Equality tolerates floating-point noise (`0.1 + 0.2 = 0.3` is yes). */
const nearlyEqual = (a: number, b: number) =>
  Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b))
/**
 * The boundary rule of `band` and of a lookup table's band axis: a value belongs to a band when it
 * doesn't exceed the band's upper limit, floating-point noise aside.
 */
export const withinBandLimit = (value: number, limit: number): boolean =>
  value < limit || nearlyEqual(value, limit)
/** Which of ascending `limits` holds `value`, by `withinBandLimit`; `limits.length`: above them all. */
export function bandIndexOf(value: number, limits: readonly number[]): number {
  const at = limits.findIndex((limit) => withinBandLimit(value, limit))
  return at < 0 ? limits.length : at
}
const roundingOperand = (fn: string, value: FormulaValue): number => {
  if (typeof value !== 'number')
    throw new FormulaError(`\`${fn}\` needs a number, not ${describe(value)}`)
  return value
}
/**
 * `floor`, `ceil` and `round` (half away from zero). A value within the equality tolerance of a
 * whole number counts as that number first, so `floor(0.3 / 0.1)` is 3, not 2.
 */
function rounded(fn: RoundingFunction, value: number): number {
  const whole = Math.round(value)
  if (nearlyEqual(value, whole)) return whole
  if (fn === 'floor') return Math.floor(value)
  if (fn === 'ceil') return Math.ceil(value)
  return Math.sign(value) * Math.round(Math.abs(value))
}

/**
 * A filter text function (`syntax.filterFunctions`): whether `text` contains, begins or ends with
 * `part`, without regard to case.
 */
export function textTest(
  fn: 'contains' | 'beginswith' | 'endswith',
  text: string,
  part: string,
): boolean {
  const whole = text.toLowerCase()
  const piece = part.toLowerCase()
  return fn === 'contains'
    ? whole.includes(piece)
    : fn === 'beginswith'
      ? whole.startsWith(piece)
      : whole.endsWith(piece)
}

/** FI4: member `key` of `record`, matched exactly, else without regard to case. */
export function formulaMember(record: FormulaMembers, key: string): number | undefined {
  if (Object.hasOwn(record.members, key)) return record.members[key]
  const lower = key.toLowerCase()
  const found = Object.keys(record.members).find((entry) => entry.toLowerCase() === lower)
  return found === undefined ? undefined : record.members[found]
}

const degreesOf = (radians: number): number => (radians * 180) / Math.PI
/**
 * `sin`, `cos` or `tan` of `degrees`, exact at whole quarter turns (`cos(90°)` is 0, not 6e-17).
 * `tan` at an odd quarter turn is a domain error.
 */
function trigDegrees(fn: 'sin' | 'cos' | 'tan', degrees: number): number {
  const quarters = degrees / 90
  const whole = Math.round(quarters)
  if (nearlyEqual(quarters, whole)) {
    const q = ((whole % 4) + 4) % 4
    const sin = [0, 1, 0, -1][q]
    const cos = [1, 0, -1, 0][q]
    if (fn === 'sin') return sin
    if (fn === 'cos') return cos
    if (cos === 0) throw new FormulaError('`tan` has no value at 90° or 270°')
    return 0
  }
  const radians = (degrees * Math.PI) / 180
  return fn === 'sin' ? Math.sin(radians) : fn === 'cos' ? Math.cos(radians) : Math.tan(radians)
}

/** A value with the unit it carries (none for bare numbers, yes/no and text). */
interface Typed {
  v: FormulaValue
  u?: FormulaUnit
}

const hasUnit = (unit: FormulaUnit | undefined): unit is FormulaUnit =>
  !!unit && Object.keys(unit).length > 0
/** Powers of two units multiplied (`sign` 1) or divided (`sign` -1); zero powers dropped. */
function combineUnits(
  a: FormulaUnit | undefined,
  b: FormulaUnit | undefined,
  sign: 1 | -1,
): FormulaUnit | undefined {
  if (!hasUnit(a) && !hasUnit(b)) return undefined
  const out: Record<string, number> = { ...a }
  for (const [code, power] of Object.entries(b ?? {})) out[code] = (out[code] ?? 0) + sign * power
  for (const code of Object.keys(out)) if (out[code] === 0) delete out[code]
  return hasUnit(out) ? out : undefined
}
/** The unit of a square root: every power halved; an odd power has no root (an error). */
function halvedUnit(unit: FormulaUnit | undefined): FormulaUnit | undefined {
  if (!hasUnit(unit)) return undefined
  const out: Record<string, number> = {}
  for (const [code, power] of Object.entries(unit)) {
    if (power % 2 !== 0)
      throw new FormulaError(`\`sqrt\` can't take the root of ${formatFormulaUnit(unit)}`)
    out[code] = power / 2
  }
  return out
}
/** A number without a unit (an angle in degrees or a ratio), as the trigonometric functions read. */
function plainOperand(fn: string, value: Typed): number {
  const x = numberOperand(fn, value.v)
  if (hasUnit(value.u))
    throw new FormulaError(`\`${fn}\` needs a plain number, not ${formatFormulaUnit(value.u)}`)
  return x
}
/** A unit's text: `sf·in`, `lf²`, `sf/hr`. */
export function formatFormulaUnit(unit: FormulaUnit | undefined): string {
  if (!hasUnit(unit)) return 'no unit'
  const part = (entries: [string, number][]) =>
    entries.map(([code, power]) => (power === 1 ? code : `${code}^${power}`)).join('·')
  const entries = Object.entries(unit)
  const up = entries.filter(([, power]) => power > 0)
  const down = entries.filter(([, power]) => power < 0).map(([c, p]) => [c, -p] as [string, number])
  if (!down.length) return part(up)
  return `${up.length ? part(up) : '1'}/${part(down)}`
}

/**
 * A unit's dimension (powers of base dimensions) and its factor to the base, through the registry;
 * a code the registry lacks is a dimension of its own with factor 1.
 */
export function formulaUnitDimension(
  unit: FormulaUnit | undefined,
  units: EvaluateFormulaOptions['units'],
): { dimension: Record<string, number>; factor: number } {
  const dimension: Record<string, number> = {}
  let factor = 1
  for (const [code, power] of Object.entries(unit ?? {})) {
    const info = units?.(code)
    const base = info ? info.dimension : { [`unit:${code}`]: 1 }
    for (const [name, p] of Object.entries(base))
      dimension[name] = (dimension[name] ?? 0) + p * power
    factor *= (info?.toBase ?? 1) ** power
  }
  for (const name of Object.keys(dimension)) if (dimension[name] === 0) delete dimension[name]
  return { dimension, factor }
}
/** Whether two dimensions are the same (as `formulaUnitDimension` gives them). */
export function sameDimension(
  a: Readonly<Record<string, number>>,
  b: Readonly<Record<string, number>>,
): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)])
  for (const key of keys) if ((a[key] ?? 0) !== (b[key] ?? 0)) return false
  return true
}

/** Whether `unit` holds a code that has no factor to anything (`FormulaUnitInfo.asWritten`). */
const holdsAsWritten = (
  unit: FormulaUnit | undefined,
  units: EvaluateFormulaOptions['units'],
): boolean => Object.keys(unit ?? {}).some((code) => units?.(code)?.asWritten)

/** Whether two units are the same codes at the same powers, so no factor is worked out at all. */
function sameUnit(a: FormulaUnit, b: FormulaUnit): boolean {
  const codes = Object.keys(a)
  return codes.length === Object.keys(b).length && codes.every((code) => a[code] === b[code])
}

/**
 * `value` scaled by `factor`. A factor that is a whole number's reciprocal divides by that number, so
 * `8 in` in feet is the `8 / 12` it means and `600 sf·in` in CY the `600 / 324`, without the noise of
 * multiplying by a rounded `1 / 12`. A ratio's float noise (`lf` and `ft` by way of their metres) goes
 * too.
 */
function scaled(value: number, factor: number): number {
  const whole = (x: number) => Math.round(x) >= 1 && Math.abs(x - Math.round(x)) <= 1e-12 * x
  if (whole(factor)) return value * Math.round(factor)
  return whole(1 / factor) ? value / Math.round(1 / factor) : value * factor
}

/**
 * `value`, in `from`, as a number in `to`: undefined when they are of different dimensions or either
 * holds a unit with no factor (`asWritten`), when the number stays as it is.
 */
function numberInUnit(
  value: number,
  from: FormulaUnit,
  to: FormulaUnit,
  units: EvaluateFormulaOptions['units'],
): number | undefined {
  if (sameUnit(from, to)) return value
  if (holdsAsWritten(from, units) || holdsAsWritten(to, units)) return undefined
  const a = formulaUnitDimension(from, units)
  const b = formulaUnitDimension(to, units)
  if (!sameDimension(a.dimension, b.dimension)) return undefined
  return scaled(value, a.factor / b.factor)
}

/**
 * A result in the unit its field or member declares (AFU3): `[Area] * [Thickness]`, 600 sf·in, in
 * `cy` is 1.85. Undefined when it stays as written: no unit to convert from, another dimension
 * (which `unitMismatch` reports) or a unit with no factor (AFU4).
 */
export function formulaValueInUnit(
  value: number,
  unit: FormulaUnit | undefined,
  code: string,
  units: EvaluateFormulaOptions['units'],
): number | undefined {
  return hasUnit(unit) ? numberInUnit(value, unit, { [code]: 1 }, units) : undefined
}

/**
 * `formulaValueInUnit` to a unit of several codes (`{ ea: 1, lf: -1 }`): a cell formula's money per
 * a line's unit, or hours per unit. Undefined as there.
 */
export function formulaValueInUnits(
  value: number,
  unit: FormulaUnit | undefined,
  to: FormulaUnit,
  units: EvaluateFormulaOptions['units'],
): number | undefined {
  return hasUnit(unit) ? numberInUnit(value, unit, to, units) : undefined
}

/**
 * Evaluates a parsed formula. Every name is looked up before evaluation, so an unknown name is an
 * error even in an `if` branch that is not taken; `if`, `and` and `or` evaluate lazily otherwise.
 * `unitSystem` is accepted for the field's context; bare numbers stay unitless in both systems.
 * Units convert as the module header says; the result carries its unit when it has one.
 */
export function evaluateFormula(
  ast: FormulaNode,
  lookup: (
    name: string,
  ) => FormulaValue | FormulaQuantity | FormulaUnitValue | FormulaMembers | undefined,
  options: EvaluateFormulaOptions = {},
): EvaluateFormulaResult {
  const typed = (value: FormulaValue | FormulaQuantity | FormulaUnitValue): Typed =>
    typeof value !== 'object'
      ? { v: value }
      : 'units' in value
        ? { v: value.value, u: hasUnit(value.units) ? value.units : undefined }
        : { v: value.value, u: { [value.unit]: 1 } }
  const values = new Map<string, Typed>()
  const withMembers = new Map<string, FormulaMembers>()
  for (const name of formulaDependencies(ast)) {
    const value = lookup(name)
    if (value === undefined) return { ok: false, error: `Unknown parameter ${name}` }
    if (typeof value === 'object' && 'members' in value) withMembers.set(name, value)
    else values.set(name, typed(value))
  }
  /** FI4: a name read with its member, or an error for a member it lacks or a name it misreads. */
  const named = (node: Extract<FormulaNode, { type: 'name' }>): Typed => {
    const record = withMembers.get(node.name)
    if (node.member === undefined) {
      if (record)
        throw new FormulaError(
          `${node.name} is a ${record.what ?? 'value'} with sizes: read one, as [${node.name}].${Object.keys(record.members)[0] ?? 'size'}`,
        )
      return values.get(node.name)!
    }
    if (!record) throw new FormulaError(`${node.name} has no member ${node.member}`)
    const value = formulaMember(record, node.member)
    if (value === undefined)
      throw new FormulaError(
        `${node.name} has no size ${node.member}; its sizes are ${Object.keys(record.members).join(', ')}`,
      )
    return { v: value }
  }
  const registry = options.units ?? builtInFormulaUnit
  const dimensionOf = (unit: FormulaUnit | undefined) => formulaUnitDimension(unit, registry)
  /**
   * Two numbers that are added or compared, and the unit of the result (the left side's, else the
   * right side's). The right side converts to the left side's unit (AFU1) unless a unit has no factor
   * (AFU4); a bare number takes the other side's unit (AFU2); a mismatch of dimensions (`lf + sf`) is
   * an error.
   */
  const unify = (op: string, a: Typed, b: Typed): [number, number, FormulaUnit | undefined] => {
    const x = numberOperand(op, a.v)
    const y = numberOperand(op, b.v)
    if (!hasUnit(a.u) || !hasUnit(b.u)) return [x, y, hasUnit(a.u) ? a.u : b.u]
    if (!sameDimension(dimensionOf(a.u).dimension, dimensionOf(b.u).dimension))
      throw new FormulaError(
        `\`${op}\` needs values of one dimension, not ${formatFormulaUnit(a.u)} and ${formatFormulaUnit(b.u)}`,
      )
    return [x, numberInUnit(y, b.u, a.u, registry) ?? y, a.u]
  }
  const equal = (a: Typed, b: Typed): boolean => {
    if (typeof a.v !== typeof b.v) return false
    if (typeof a.v === 'number') {
      const [x, y] = unify('=', a, b)
      return nearlyEqual(x, y)
    }
    if (typeof a.v === 'string')
      return a.v.trim().toLowerCase() === String(b.v).trim().toLowerCase()
    return a.v === b.v
  }
  /**
   * A product or quotient with no dimension left and a factor (`[Length] / [Spacing]` in lf/in) is a
   * plain number at once, so `ceil` and `1 + …` read the count it means. Counts keep their unit.
   */
  const plainRatio = (value: { v: number; u: FormulaUnit | undefined }): Typed => {
    if (!hasUnit(value.u) || holdsAsWritten(value.u, registry)) return value
    const { dimension, factor } = dimensionOf(value.u)
    if (Object.keys(dimension).length || Math.abs(factor - 1) <= 1e-12) return value
    return { v: scaled(value.v, factor) }
  }
  /** A row's value in the unit it declares, where it converts (`formulaValueInUnit`). */
  const inDeclaredUnit = (value: Typed, code: string | undefined): Typed => {
    if (code === undefined || typeof value.v !== 'number') return value
    const v = formulaValueInUnit(value.v, value.u, code, registry)
    return v === undefined ? value : { v, u: { [code]: 1 } }
  }
  const worked = new Map<FormulaNode, Typed>()
  const evaluate = (node: FormulaNode): Typed => {
    switch (node.type) {
      case 'named': {
        let value = worked.get(node)
        if (!value) worked.set(node, (value = inDeclaredUnit(evaluate(node.body), node.unit)))
        return value
      }
      case 'number':
        return node.unitCode ? { v: node.value, u: { [node.unitCode]: 1 } } : { v: node.value }
      case 'boolean':
      case 'text':
        return { v: node.value }
      case 'pi':
        return { v: Math.PI }
      case 'name':
        return named(node)
      case 'unary': {
        const operand = evaluate(node.operand)
        return node.op === '-'
          ? { v: -numberOperand('-', operand.v), u: operand.u }
          : { v: !booleanOperand('not', operand.v) }
      }
      case 'call':
        return call(node)
      case 'binary': {
        const { op } = node
        if (op === 'and' || op === 'or') {
          const left = booleanOperand(op, evaluate(node.left).v)
          if (op === 'and' ? !left : left) return { v: left }
          return { v: booleanOperand(op, evaluate(node.right).v) }
        }
        const left = evaluate(node.left)
        const right = evaluate(node.right)
        if (op === '=' || op === '!=') {
          if (typeof left.v !== typeof right.v)
            throw new FormulaError(`Can't compare ${describe(left.v)} with ${describe(right.v)}`)
          const same = equal(left, right)
          return { v: op === '=' ? same : !same }
        }
        if (op === '^') return power(left, right)
        if (op === '*' || op === '/') {
          const a = numberOperand(op, left.v)
          const b = numberOperand(op, right.v)
          if (op === '/' && b === 0) throw new FormulaError('Division by zero')
          return plainRatio({
            v: op === '*' ? a * b : a / b,
            u: combineUnits(left.u, right.u, op === '*' ? 1 : -1),
          })
        }
        if (op === '+' && typeof left.v === 'string' && typeof right.v === 'string') {
          return { v: left.v + right.v }
        }
        const [a, b, unit] = unify(op, left, right)
        switch (op) {
          case '+':
            return { v: a + b, u: unit }
          case '-':
            return { v: a - b, u: unit }
          case '<':
            return { v: a < b }
          case '<=':
            return { v: a <= b || nearlyEqual(a, b) }
          case '>':
            return { v: a > b }
          case '>=':
            return { v: a >= b || nearlyEqual(a, b) }
        }
      }
    }
  }
  /** `^` (RFD13): a plain exponent; a unit's powers multiply by it and must stay whole. */
  const power = (left: Typed, right: Typed): Typed => {
    const base = numberOperand('^', left.v)
    const exponent = numberOperand('^', right.v)
    if (hasUnit(right.u))
      throw new FormulaError(
        `\`^\` needs a plain number exponent, not ${formatFormulaUnit(right.u)}`,
      )
    let unit: FormulaUnit | undefined
    if (hasUnit(left.u)) {
      const out: Record<string, number> = {}
      for (const [code, p] of Object.entries(left.u)) {
        const raised = p * exponent
        if (!Number.isInteger(raised))
          throw new FormulaError(`\`^\` can't raise ${formatFormulaUnit(left.u)} to ${exponent}`)
        if (raised !== 0) out[code] = raised
      }
      unit = hasUnit(out) ? out : undefined
    }
    const value = Math.pow(base, exponent)
    if (!Number.isFinite(value))
      throw new FormulaError(`\`^\` gives no finite number for ${base} ^ ${exponent}`)
    return plainRatio({ v: value, u: unit })
  }
  const call = (node: Extract<FormulaNode, { type: 'call' }>): Typed => {
    const { fn, args } = node
    switch (fn) {
      case 'if': {
        const condition = evaluate(args[0]).v
        if (typeof condition !== 'boolean') throw new FormulaError('`if` needs a yes/no condition')
        return evaluate(args[condition ? 1 : 2])
      }
      case 'floor':
      case 'ceil':
      case 'round': {
        const x = evaluate(args[0])
        const value = roundingOperand(fn, x.v)
        if (args.length < 2) return { v: rounded(fn, value), u: x.u }
        const digits = roundingOperand(fn, evaluate(args[1]).v)
        const scale = 10 ** Math.trunc(digits)
        return { v: rounded(fn, value * scale) / scale, u: x.u }
      }
      case 'abs': {
        const x = evaluate(args[0])
        return { v: Math.abs(numberOperand(fn, x.v)), u: x.u }
      }
      case 'sqrt': {
        const x = evaluate(args[0])
        const value = numberOperand(fn, x.v)
        if (value < 0 && !nearlyEqual(value, 0))
          throw new FormulaError('`sqrt` needs a value of 0 or more')
        return { v: Math.sqrt(Math.max(0, value)), u: halvedUnit(x.u) }
      }
      case 'sin':
      case 'cos':
      case 'tan':
        return { v: trigDegrees(fn, plainOperand(fn, evaluate(args[0]))) }
      case 'asin':
      case 'acos': {
        const value = plainOperand(fn, evaluate(args[0]))
        if (Math.abs(value) > 1 && !nearlyEqual(Math.abs(value), 1))
          throw new FormulaError(`\`${fn}\` needs a value from -1 to 1`)
        const clamped = Math.min(1, Math.max(-1, value))
        return { v: degreesOf(fn === 'asin' ? Math.asin(clamped) : Math.acos(clamped)) }
      }
      case 'atan':
        return { v: degreesOf(Math.atan(plainOperand(fn, evaluate(args[0])))) }
      case 'exp':
      case 'ln':
      case 'log': {
        const x = plainOperand(fn, evaluate(args[0]))
        if (fn !== 'exp' && !(x > 0)) throw new FormulaError(`\`${fn}\` needs a value above 0`)
        const value = fn === 'exp' ? Math.exp(x) : fn === 'ln' ? Math.log(x) : Math.log10(x)
        if (!Number.isFinite(value))
          throw new FormulaError(`\`${fn}\` gives no finite number for ${x}`)
        return { v: value }
      }
      case FORMULA_SIZE_LOOKUP: {
        if (!options.sizeLookup)
          throw new FormulaError('`size_lookup` reads lookup tables, which are not available here')
        const [table, column] = args
          .slice(0, 2)
          .map((arg) => (arg as Extract<FormulaNode, { type: 'text' }>).value)
        const keys = args.slice(3).map((arg) => evaluate(arg).v)
        const fallback = evaluate(args[2])
        const found = options.sizeLookup(table, column, keys)
        if (found === undefined) return fallback
        if (typeof found === 'object' && 'error' in found) throw new FormulaError(found.error)
        const value = typed(found)
        if (typeof value.v !== typeof fallback.v)
          throw new FormulaError(
            `\`size_lookup\` has a default of ${describe(fallback.v)}, but ${column} in ${table} holds ${describe(value.v)}`,
          )
        if (typeof value.v === 'number') unify(fn, value, fallback)
        return value
      }
      case FORMULA_SECTION_EXTENT: {
        const value = sectionExtentValue(options.sectionExtent, args)
        if (typeof value === 'string') throw new FormulaError(value)
        return { v: value }
      }
      case 'atan2': {
        const [y, x] = unify(fn, evaluate(args[0]), evaluate(args[1]))
        if (y === 0 && x === 0) throw new FormulaError('`atan2` has no angle at 0, 0')
        return { v: degreesOf(Math.atan2(y, x)) }
      }
      case 'sum':
      case 'average': {
        let total = evaluate(args[0])
        numberOperand(fn, total.v)
        for (const arg of args.slice(1)) {
          const [a, b, unit] = unify(fn, total, evaluate(arg))
          total = { v: a + b, u: unit }
        }
        return fn === 'sum' ? total : { v: (total.v as number) / args.length, u: total.u }
      }
      case 'product':
        return {
          v: args.reduce((product, arg) => product * numberOperand(fn, evaluate(arg).v), 1),
        }
      case 'roundup':
      case 'rounddown': {
        const direction = fn === 'roundup' ? 'ceil' : 'floor'
        const x = evaluate(args[0])
        const value = roundingOperand(fn, x.v)
        if (args.length === 1) return { v: rounded(direction, value), u: x.u }
        const step = evaluate(args[1])
        const [, size] = unify(fn, x, step)
        if (!(size > 0)) throw new FormulaError(`\`${fn}\` needs a step above 0`)
        return { v: rounded(direction, value / size) * size, u: x.u }
      }
      case 'min':
      case 'max': {
        let best = evaluate(args[0])
        numberOperand(fn, best.v)
        for (const arg of args.slice(1)) {
          const [a, b, unit] = unify(fn, best, evaluate(arg))
          best = { v: fn === 'min' ? Math.min(a, b) : Math.max(a, b), u: unit }
        }
        return best
      }
      case 'select': {
        const key = evaluate(args[0])
        const pairs = Math.floor((args.length - 1) / 2)
        for (let i = 0; i < pairs; i++) {
          const candidate = evaluate(args[1 + 2 * i])
          if (typeof candidate.v === typeof key.v && equal(key, candidate))
            return evaluate(args[2 + 2 * i])
        }
        if (args.length % 2 === 0) return evaluate(args[args.length - 1])
        throw new FormulaError(`\`select\` has no case for ${String(key.v)}`)
      }
      case 'band': {
        const x = evaluate(args[0])
        numberOperand(fn, x.v)
        const bands = Math.floor((args.length - 1) / 2)
        for (let i = 0; i < bands; i++) {
          const [value, limit] = unify(fn, x, evaluate(args[1 + 2 * i]))
          if (withinBandLimit(value, limit)) return evaluate(args[2 + 2 * i])
        }
        if (args.length % 2 === 0) return evaluate(args[args.length - 1])
        throw new FormulaError(`\`band\` has no band for ${String(x.v)}`)
      }
      case 'lookup': {
        const table = evaluate(args[0]).v
        if (typeof table !== 'string')
          throw new FormulaError('`lookup` needs a table name in quotes')
        const keys = args.slice(1).map((arg) => evaluate(arg).v)
        const found = options.lookup?.(table, keys)
        if (found === undefined)
          throw new FormulaError(`\`lookup\` finds no row ${keys.join(', ')} in ${table}`)
        return typed(found)
      }
      case 'length':
      case 'area':
      case 'volume':
      case 'count':
      case 'edgeLength':
      case 'perimeter': {
        if (!options.takeoff) throw new FormulaError(`\`${fn}\` needs a takeoff to read`)
        const filters = args.slice(1).map((arg): FormulaTakeoffFilter => {
          const filter = takeoffFilterOf(arg)!
          const value = evaluate(filter.value).v
          return { category: filter.category, op: filter.op, value: String(value) }
        })
        const subject = isTakeoffGroup(args[0])
          ? (args[0] as Extract<FormulaNode, { type: 'call' }>).args[0]
          : args[0]
        const answer = options.takeoff({
          measure: fn,
          condition: (subject as Extract<FormulaNode, { type: 'text' }>).value,
          ...(isTakeoffGroup(args[0]) ? { group: true as const } : {}),
          filters,
        })
        if (typeof answer === 'object' && 'refusal' in answer)
          throw new FormulaError(answer.refusal)
        return typed(answer)
      }
      case 'contains':
      case 'beginswith':
      case 'endswith': {
        const [text, part] = args.map((arg) => evaluate(arg).v)
        if (typeof text !== 'string' || typeof part !== 'string')
          throw new FormulaError(`\`${fn}\` needs text: ${fn}(text, part)`)
        return { v: textTest(fn, text, part) }
      }
      case 'group':
        // The parser places it only as a takeoff call's first argument, which that call reads.
        throw new FormulaError('`group` names conditions only inside a takeoff function')
      case 'convert': {
        const x = evaluate(args[0])
        const value = numberOperand(fn, x.v)
        const target = (args[1] as Extract<FormulaNode, { type: 'text' }>).value
        const to: FormulaUnit = { [target]: 1 }
        if (!hasUnit(x.u)) return { v: value, u: to }
        const from = dimensionOf(x.u)
        const into = dimensionOf(to)
        if (!registry(target) || !sameDimension(from.dimension, into.dimension))
          throw new FormulaError(`Can't convert ${formatFormulaUnit(x.u)} to ${target}`)
        return { v: scaled(value, from.factor / into.factor), u: to }
      }
    }
  }
  try {
    const { v: value, u: unit } = evaluate(ast)
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) return { ok: false, error: 'The result is not a finite number' }
      return hasUnit(unit)
        ? { ok: true, value: value === 0 ? 0 : value, unit }
        : { ok: true, value: value === 0 ? 0 : value }
    }
    return { ok: true, value }
  } catch (error) {
    if (error instanceof FormulaError) return { ok: false, error: error.message }
    throw error
  }
}

// ---------------------------------------------------------------------------------------------
// Kind check

type Shape = 'numeric' | 'boolean' | 'text' | 'component-type'
const shapeName = (shape: Shape) =>
  shape === 'boolean'
    ? 'a yes/no value'
    : shape === 'text'
      ? 'text'
      : shape === 'component-type'
        ? 'a family type'
        : 'a number'
const shapePlural = (shape: Shape) =>
  shape === 'boolean'
    ? 'yes/no values'
    : shape === 'text'
      ? 'text'
      : shape === 'component-type'
        ? 'family types'
        : 'numbers'

/** What `checkFormulaKind` may know beyond the names' kinds. */
export interface CheckFormulaKindOptions {
  /**
   * DFE2: the kind of a lookup table's column (`length`, `angle`, `number`, `boolean`, `text`), or
   * undefined when unknown, when `size_lookup` takes the kind of its default.
   */
  sizeLookupKind?: (table: string, column: string) => string | undefined
}

const shapeOfKind = (kind: string): Shape =>
  kind === 'boolean'
    ? 'boolean'
    : kind === 'text'
      ? 'text'
      : kind === 'component-type'
        ? 'component-type'
        : 'numeric'

/**
 * A static check that a formula fits its field: lengths, angles and numbers interchange freely;
 * yes/no values do not mix with them. Returns the first problem, or null.
 */
export function checkFormulaKind(
  ast: FormulaNode,
  expectedKind: FormulaKind | 'text' | 'component-type',
  /** A name's parameter kind (`material` cannot appear; `boolean`, `text`, `component-type` keep their shapes; others are numeric). */
  kinds: (name: string) => string | undefined,
  options: CheckFormulaKindOptions = {},
): string | null {
  const columnKind = (node: Extract<FormulaNode, { type: 'call' }>): string | undefined => {
    const [table, column] = node.args.map((arg) => (arg.type === 'text' ? arg.value : ''))
    return options.sizeLookupKind?.(table, column)
  }
  const shape = (node: FormulaNode): Shape => {
    const need = (child: FormulaNode, wanted: Shape, what: string): void => {
      const actual = shape(child)
      if (actual === wanted) return
      throw new FormulaError(`${what} needs ${shapePlural(wanted)}, not ${shapePlural(actual)}`)
    }
    const checkComparable = (left: Shape, right: Shape): void => {
      if (left === right) return
      if (
        (left === 'component-type' && right === 'numeric') ||
        (left === 'numeric' && right === 'component-type')
      )
        throw new FormulaError(
          "Can't compare a family type with a number — wrap parameter names like `[4']` in brackets",
        )
      throw new FormulaError(`Can't compare ${shapeName(left)} with ${shapeName(right)}`)
    }
    /** Values of branches (`if`, `select`, `band`) must agree. */
    const agree = (fn: string, branches: FormulaNode[]): Shape => {
      const shapes = branches.map(shape)
      const other = shapes.find((entry) => entry !== shapes[0])
      if (other)
        throw new FormulaError(
          `\`${fn}\` gives ${shapeName(shapes[0])} in one branch and ${shapeName(other)} in another`,
        )
      return shapes[0]
    }
    switch (node.type) {
      case 'number':
      case 'pi':
        return 'numeric'
      case 'boolean':
        return 'boolean'
      case 'text':
        return 'text'
      case 'named':
        return shape(node.body)
      case 'name': {
        const kind = kinds(node.name)
        if (kind === undefined) throw new FormulaError(`Unknown parameter ${node.name}`)
        if (kind === 'material')
          throw new FormulaError(`Material parameter ${node.name} can't be used in a formula`)
        // FI4: a profile parameter is read only through one of its row's sizes.
        if (kind === FORMULA_MEMBER_KIND) {
          if (node.member === undefined)
            throw new FormulaError(
              `Profile parameter ${node.name} is read through a size, as [${node.name}].widthMm`,
            )
          return 'numeric'
        }
        if (node.member !== undefined)
          throw new FormulaError(`${node.name} has no member ${node.member}`)
        return shapeOfKind(kind)
      }
      case 'unary':
        need(node.operand, node.op === 'not' ? 'boolean' : 'numeric', `\`${node.op}\``)
        return node.op === 'not' ? 'boolean' : 'numeric'
      case 'call': {
        if (
          isRounding(node.fn) ||
          node.fn === 'roundup' ||
          node.fn === 'rounddown' ||
          node.fn === 'convert'
        ) {
          const actual = shape(node.args[0])
          if (actual !== 'numeric')
            throw new FormulaError(`\`${node.fn}\` needs a number, not ${shapeName(actual)}`)
          if (node.args[1]) need(node.args[1], 'numeric', `\`${node.fn}\``)
          return 'numeric'
        }
        if (node.fn === 'lookup') {
          node.args.forEach(shape)
          return 'numeric'
        }
        if (node.fn === FORMULA_SIZE_LOOKUP) {
          node.args.slice(3).forEach(shape)
          const fallback = shape(node.args[2])
          const kind = columnKind(node)
          const held = kind === undefined ? fallback : shapeOfKind(kind)
          if (held !== fallback)
            throw new FormulaError(
              `\`size_lookup\` has a default of ${shapeName(fallback)}, but the column holds ${shapeName(held)}`,
            )
          return held
        }
        if (node.fn === FORMULA_SECTION_EXTENT) return 'numeric'
        if (isLog(node.fn)) {
          need(node.args[0], 'numeric', `\`${node.fn}\``)
          if (lengthPower(node.args[0]) !== 0)
            throw new FormulaError(`\`${node.fn}\` needs a plain number, not a length`)
          return 'numeric'
        }
        if (isFilterFunction(node.fn)) {
          for (const arg of node.args) {
            const actual = shape(arg)
            if (actual !== 'text')
              throw new FormulaError(`\`${node.fn}\` needs text, not ${shapeName(actual)}`)
          }
          return 'boolean'
        }
        if (isTakeoffMeasure(node.fn)) {
          for (const arg of node.args.slice(1)) shape(takeoffFilterOf(arg)?.value ?? arg)
          return 'numeric'
        }
        if (node.fn === 'select' || node.fn === 'band') {
          const [first, ...rest] = node.args
          let keyShape: Shape | undefined
          if (node.fn === 'band') need(first, 'numeric', '`band`')
          else keyShape = shape(first)
          const branches: FormulaNode[] = []
          rest.forEach((arg, index) => {
            const isValue = index % 2 === 1 || index === rest.length - 1
            if (isValue) branches.push(arg)
            else if (node.fn === 'band') need(arg, 'numeric', '`band`')
            else checkComparable(keyShape!, shape(arg))
          })
          return agree(node.fn, branches)
        }
        if (node.fn !== 'if') {
          for (const arg of node.args) need(arg, 'numeric', `\`${node.fn}\``)
          return 'numeric'
        }
        if (shape(node.args[0]) !== 'boolean')
          throw new FormulaError('`if` needs a yes/no condition')
        const then = shape(node.args[1])
        const otherwise = shape(node.args[2])
        if (then !== otherwise)
          throw new FormulaError(
            `\`if\` gives ${shapeName(then)} in one branch and ${shapeName(otherwise)} in the other`,
          )
        return then
      }
      case 'binary': {
        const { op } = node
        if (op === 'and' || op === 'or') {
          need(node.left, 'boolean', `\`${op}\``)
          need(node.right, 'boolean', `\`${op}\``)
          return 'boolean'
        }
        if (op === '=' || op === '!=') {
          checkComparable(shape(node.left), shape(node.right))
          return 'boolean'
        }
        if (op === '+') {
          const left = shape(node.left)
          const right = shape(node.right)
          if (left === 'text' && right === 'text') return 'text'
          if (left !== 'numeric')
            throw new FormulaError(`\`+\` needs numbers, not ${shapePlural(left)}`)
          if (right !== 'numeric')
            throw new FormulaError(`\`+\` needs numbers, not ${shapePlural(right)}`)
          return 'numeric'
        }
        need(node.left, 'numeric', `\`${op}\``)
        need(node.right, 'numeric', `\`${op}\``)
        if (op === '^') checkPower(node.left, node.right)
        return comparisonOperators.has(op) ? 'boolean' : 'numeric'
      }
    }
  }
  /** Whether a node reads a length as written: a length literal or name, perhaps negated. */
  const isLength = (node: FormulaNode): boolean =>
    node.type === 'number'
      ? node.unit === 'length'
      : node.type === 'name'
        ? node.member === undefined && kinds(node.name) === 'length'
        : node.type === 'named'
          ? isLength(node.body)
          : node.type === 'unary' && node.op === '-' && isLength(node.operand)
  /**
   * The power of length a numeric node reads as written (1 for `Width` or `Width / 2`, 2 for an area,
   * 0 for a plain number or a ratio `Width / Depth`): what `exp`, `ln` and `log` refuse (DFE9).
   */
  const lengthPower = (node: FormulaNode): number => {
    switch (node.type) {
      case 'number':
      case 'name':
        return isLength(node) ? 1 : 0
      case 'named':
        return lengthPower(node.body)
      case 'unary':
        return node.op === '-' ? lengthPower(node.operand) : 0
      case 'binary':
        if (node.op === '*') return lengthPower(node.left) + lengthPower(node.right)
        if (node.op === '/') return lengthPower(node.left) - lengthPower(node.right)
        if (node.op === '+' || node.op === '-')
          return lengthPower(node.left) || lengthPower(node.right)
        if (node.op === '^' && node.right.type === 'number')
          return lengthPower(node.left) * node.right.value
        return 0
      case 'call':
        if (node.fn === 'if') return lengthPower(node.args[1])
        if (node.fn === 'sqrt') return lengthPower(node.args[0]) / 2
        if (node.fn === FORMULA_SECTION_EXTENT) return 1
        if (node.fn === FORMULA_SIZE_LOOKUP) {
          const kind = columnKind(node)
          return kind === undefined ? lengthPower(node.args[2]) : kind === 'length' ? 1 : 0
        }
        return [
          'min',
          'max',
          'abs',
          'floor',
          'ceil',
          'round',
          'roundup',
          'rounddown',
          'sum',
          'average',
        ].includes(node.fn)
          ? lengthPower(node.args[0])
          : 0
      default:
        return 0
    }
  }
  /** A whole-number literal, perhaps negated (`2`, `-1`). */
  const isWholeLiteral = (node: FormulaNode): boolean =>
    node.type === 'number'
      ? node.unit === 'number' && node.unitCode === undefined && Number.isInteger(node.value)
      : node.type === 'unary' && node.op === '-' && isWholeLiteral(node.operand)
  /** `^` with lengths: only a length to a whole-number literal power, as `a * a` would read. */
  const checkPower = (base: FormulaNode, exponent: FormulaNode): void => {
    if (isLength(exponent)) throw new FormulaError("`^` can't take a length as its exponent")
    if (isLength(base) && !isWholeLiteral(exponent))
      throw new FormulaError('`^` raises a length only to a whole number, as `a^2`')
  }
  try {
    const actual = shape(ast)
    const expected = shapeOfKind(expectedKind)
    if (actual === expected) return null
    if (expected === 'boolean')
      return `This parameter needs a yes/no formula, not ${shapeName(actual)}`
    if (expected === 'text') return `This parameter needs text, not ${shapeName(actual)}`
    if (expected === 'component-type')
      return `This parameter needs a family type, not ${shapeName(actual)}`
    return `This ${expectedKind === 'number' ? 'number' : expectedKind} needs a number, not ${shapeName(actual)}`
  } catch (error) {
    if (error instanceof FormulaError) return error.message
    throw error
  }
}
