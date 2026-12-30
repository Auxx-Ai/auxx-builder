/**
 * Formula function catalog and dialect predicates, shared by `formula.ts` and pickers.
 */
import {
  type FORMULA_SECTION_EXTENT,
  type FORMULA_SIZE_LOOKUP,
  HOST_FUNCTION_INFOS,
} from './formula-host-functions'

export type RoundingFunction = 'floor' | 'ceil' | 'round'
/**
 * FI1: trigonometry and roots, core words in every dialect. Angles are degrees, as every angle the
 * engine reads (`30°` is 30, an angle parameter holds degrees): `sin`, `cos` and `tan` read their
 * argument in degrees, `asin`, `acos`, `atan` and `atan2` give degrees.
 */
export type MathFunction =
  | 'sin'
  | 'cos'
  | 'tan'
  | 'asin'
  | 'acos'
  | 'atan'
  | 'atan2'
  | 'sqrt'
  | 'abs'
const MATH_FUNCTIONS: ReadonlySet<string> = new Set<MathFunction>([
  'sin',
  'cos',
  'tan',
  'asin',
  'acos',
  'atan',
  'atan2',
  'sqrt',
  'abs',
])
export const isMath = (fn: string): fn is MathFunction => MATH_FUNCTIONS.has(fn)
/**
 * DFE9: exponentials and logarithms of plain numbers, in every dialect but words only when called,
 * so a parameter named `log` stays a name. `log` is base 10.
 */
export type LogFunction = 'exp' | 'ln' | 'log'
export const isLog = (fn: string): fn is LogFunction => fn === 'exp' || fn === 'ln' || fn === 'log'
/** The estimating functions: words only when called (a bare word of the same name is a name). */
export type EstimatingFunction = 'roundup' | 'rounddown' | 'select' | 'band' | 'lookup' | 'convert'
/** Functions only `FormulaSyntax.formFunctions` reads (PDF form calculations, FA26). */
export type FormFunction = 'sum' | 'product' | 'average'
/**
 * Functions only `FormulaSyntax.filterFunctions` reads (view filter conditions): whether text
 * holds, begins or ends with a part, without regard to case.
 */
export type FilterFunction = 'contains' | 'beginswith' | 'endswith'
/** Functions only `FormulaSyntax.takeoffFunctions` reads (guide allowances, TG8). */
export type FormulaTakeoffMeasure =
  | 'length'
  | 'area'
  | 'volume'
  | 'count'
  | 'edgeLength'
  | 'perimeter'
/**
 * `group("Slabs on grade")`: the first argument of a takeoff function naming every condition of a
 * group (its folder or the schedule kind its family takes, the host's to say) instead of one.
 */
export const FORMULA_TAKEOFF_GROUP = 'group'
export type FormulaFunction =
  | 'min'
  | 'max'
  | 'if'
  | RoundingFunction
  | MathFunction
  | LogFunction
  | typeof FORMULA_SIZE_LOOKUP
  | typeof FORMULA_SECTION_EXTENT
  | EstimatingFunction
  | FormFunction
  | FormulaTakeoffMeasure
  | typeof FORMULA_TAKEOFF_GROUP
  | FilterFunction

/**
 * Where a function is offered: `core` in every dialect (words that must be called), `estimating` in
 * every syntax but meant for estimating formulas (words only when called), `form` only with
 * `FormulaSyntax.formFunctions` (PDF form calculations), `takeoff` only with
 * `FormulaSyntax.takeoffFunctions` (guide allowances over the takeoff, TG8), `filter` only with
 * `FormulaSyntax.filterFunctions` (view filter conditions).
 */
export type FormulaFunctionDialect = 'core' | 'estimating' | 'form' | 'takeoff' | 'filter'
/** One function of the engine, as pickers and help show it. */
export interface FormulaFunctionInfo {
  name: FormulaFunction
  signature: string
  description: string
  example: string
  dialect: FormulaFunctionDialect
}

/**
 * The engine's functions (one list: the parser's call words come from it). `round` is listed twice:
 * its core form and the form calculations' `round(x, digits)`.
 */
export const FORMULA_FUNCTIONS: readonly FormulaFunctionInfo[] = [
  {
    name: 'if',
    signature: 'if(condition, then, else)',
    description: 'The second value when the condition is yes, else the third.',
    example: 'if(Height > 8, 2, 1)',
    dialect: 'core',
  },
  {
    name: 'min',
    signature: 'min(a, b, …)',
    description: 'The smallest of the values.',
    example: 'min(Width, 600)',
    dialect: 'core',
  },
  {
    name: 'max',
    signature: 'max(a, b, …)',
    description: 'The largest of the values.',
    example: 'max(Depth, 300)',
    dialect: 'core',
  },
  {
    name: 'floor',
    signature: 'floor(x)',
    description: 'Rounds down to a whole number.',
    example: 'floor(Length / 16)',
    dialect: 'core',
  },
  {
    name: 'ceil',
    signature: 'ceil(x)',
    description: 'Rounds up to a whole number.',
    example: 'ceil(Length / 16)',
    dialect: 'core',
  },
  {
    name: 'round',
    signature: 'round(x)',
    description: 'Rounds to the nearest whole number (half away from zero).',
    example: 'round(Area / 32)',
    dialect: 'core',
  },
  {
    name: 'abs',
    signature: 'abs(x)',
    description: 'The value without its sign.',
    example: 'abs(Offset)',
    dialect: 'core',
  },
  {
    name: 'sqrt',
    signature: 'sqrt(x)',
    description: 'The square root (of 0 or more).',
    example: 'sqrt(Width * Width + Depth * Depth)',
    dialect: 'core',
  },
  {
    name: 'sin',
    signature: 'sin(angle)',
    description: 'The sine of an angle in degrees.',
    example: 'Length * sin(Angle)',
    dialect: 'core',
  },
  {
    name: 'cos',
    signature: 'cos(angle)',
    description: 'The cosine of an angle in degrees.',
    example: 'AF / cos(Angle)',
    dialect: 'core',
  },
  {
    name: 'tan',
    signature: 'tan(angle)',
    description: 'The tangent of an angle in degrees.',
    example: 'Run * tan(Pitch)',
    dialect: 'core',
  },
  {
    name: 'asin',
    signature: 'asin(x)',
    description: 'The angle in degrees whose sine is x (from -1 to 1).',
    example: 'asin(Rise / Length)',
    dialect: 'core',
  },
  {
    name: 'acos',
    signature: 'acos(x)',
    description: 'The angle in degrees whose cosine is x (from -1 to 1).',
    example: 'acos(Run / Length)',
    dialect: 'core',
  },
  {
    name: 'atan',
    signature: 'atan(x)',
    description: 'The angle in degrees whose tangent is x.',
    example: 'atan(Rise / Run)',
    dialect: 'core',
  },
  {
    name: 'atan2',
    signature: 'atan2(y, x)',
    description: 'The angle in degrees from the +x direction to the point (x, y).',
    example: 'atan2(Rise, Run)',
    dialect: 'core',
  },
  {
    name: 'exp',
    signature: 'exp(x)',
    description: 'e raised to the power x.',
    example: 'exp(Rate * 2)',
    dialect: 'core',
  },
  {
    name: 'ln',
    signature: 'ln(x)',
    description: 'The natural logarithm (of a value above 0).',
    example: 'ln(Ratio)',
    dialect: 'core',
  },
  {
    name: 'log',
    signature: 'log(x)',
    description: 'The base-10 logarithm (of a value above 0).',
    example: 'log(Ratio)',
    dialect: 'core',
  },
  ...HOST_FUNCTION_INFOS,
  {
    name: 'roundup',
    signature: 'roundup(x, step?)',
    description: 'Rounds up to a whole number, or to a multiple of the step.',
    example: 'roundup(Length, 20)',
    dialect: 'estimating',
  },
  {
    name: 'rounddown',
    signature: 'rounddown(x, step?)',
    description: 'Rounds down to a whole number, or to a multiple of the step.',
    example: 'rounddown(Length, 20)',
    dialect: 'estimating',
  },
  {
    name: 'select',
    signature: 'select(key, case, value, …, otherwise?)',
    description: 'The value of the first case equal to the key.',
    example: 'select(Finish, "Broom", 1, "Trowel", 2, 0)',
    dialect: 'estimating',
  },
  {
    name: 'band',
    signature: 'band(x, upTo, value, …, otherwise?)',
    description: 'The value of the first band whose upper limit x does not exceed.',
    example: 'band(Height, 8, 1, 12, 2, 3)',
    dialect: 'estimating',
  },
  {
    name: 'lookup',
    signature: 'lookup("table", key, key2?)',
    description: 'A value from a rate table, by one or two keys.',
    example: 'lookup("Rebar", Thickness)',
    dialect: 'estimating',
  },
  {
    name: 'convert',
    signature: 'convert(x, "unit")',
    description: 'The value in another unit of the same dimension.',
    example: 'convert(Area * Thickness, "cy")',
    dialect: 'estimating',
  },
  {
    name: 'sum',
    signature: 'sum(a, b, …)',
    description: 'The sum of the values.',
    example: 'sum(qty1, qty2)',
    dialect: 'form',
  },
  {
    name: 'product',
    signature: 'product(a, b, …)',
    description: 'The product of the values.',
    example: 'product(qty, price)',
    dialect: 'form',
  },
  {
    name: 'average',
    signature: 'average(a, b, …)',
    description: 'The mean of the values.',
    example: 'average(a, b, c)',
    dialect: 'form',
  },
  {
    name: 'round',
    signature: 'round(x, digits)',
    description: 'Rounds to a number of decimal places.',
    example: 'round(total, 2)',
    dialect: 'form',
  },
  {
    name: 'length',
    signature: 'length("condition", Category = "value", …)',
    description: 'The length of the condition’s takeoff, filtered by category values.',
    example: 'length("Slab edge", EdgeType = "Glazing system")',
    dialect: 'takeoff',
  },
  {
    name: 'area',
    signature: 'area("condition", Category = "value", …)',
    description: 'The area of the condition’s takeoff, filtered by category values.',
    example: 'area("Slab on grade", Level != "Below grade")',
    dialect: 'takeoff',
  },
  {
    name: 'volume',
    signature: 'volume("condition", Category = "value", …)',
    description: 'The volume of the condition’s takeoff, filtered by category values.',
    example: 'volume("Footing")',
    dialect: 'takeoff',
  },
  {
    name: 'count',
    signature: 'count("condition", Category = "value", …)',
    description: 'How many objects or count points the condition has, filtered by category values.',
    example: 'count("Metal stair")',
    dialect: 'takeoff',
  },
  {
    name: 'edgeLength',
    signature: 'edgeLength("condition", EdgeSet = "tag", Category = "value", …)',
    description:
      'The length of the edges of the condition’s areas, perimeters and Linears: a filter on a set that applies to edges keeps the edges with (=) or without (!=) that tag, any other filter keeps the parts of the objects with that value.',
    example: 'edgeLength("Slab", EdgeType = "Elevator shaft")',
    dialect: 'takeoff',
  },
  {
    name: 'perimeter',
    signature: 'perimeter("condition", Category = "value", …)',
    description:
      'The perimeter of the condition’s areas and perimeters (the loops their Perimeter from counts), filtered as edgeLength.',
    example: 'perimeter("Slab", Level = "Below grade")',
    dialect: 'takeoff',
  },
  {
    name: 'group',
    signature: 'group("folder or kind")',
    description:
      'In place of the condition: every condition of a group, the conditions in the folder of that name (or path) and in its folders, or with a schedule kind (slab-on-grade, deck, beam, column, footing, or "Slabs on grade", "Suspended decks") every condition of the families that take it and of the folder named for it.',
    example: 'perimeter(group("Slabs on grade"))',
    dialect: 'takeoff',
  },
  {
    name: 'contains',
    signature: 'contains(text, part)',
    description: 'Yes when the text holds the part, without regard to case.',
    example: 'contains([Comments], "rated")',
    dialect: 'filter',
  },
  {
    name: 'beginswith',
    signature: 'beginswith(text, part)',
    description: 'Yes when the text begins with the part, without regard to case.',
    example: 'beginswith([Type], "Exterior")',
    dialect: 'filter',
  },
  {
    name: 'endswith',
    signature: 'endswith(text, part)',
    description: 'Yes when the text ends with the part, without regard to case.',
    example: 'endswith([Mark], "-A")',
    dialect: 'filter',
  },
]

/**
 * The functions a dialect's formulas may call, as pickers list them: the core functions, then the
 * estimating or the form ones (`form` lists `round(x, digits)` in place of `round(x)`).
 */
export function formulaFunctionsFor(dialect: FormulaFunctionDialect): FormulaFunctionInfo[] {
  if (dialect === 'core') return FORMULA_FUNCTIONS.filter((fn) => fn.dialect === 'core')
  if (dialect === 'estimating')
    return FORMULA_FUNCTIONS.filter((fn) => fn.dialect === 'core' || fn.dialect === 'estimating')
  if (dialect === 'takeoff')
    return FORMULA_FUNCTIONS.filter(
      (fn) => fn.dialect === 'core' || fn.dialect === 'estimating' || fn.dialect === 'takeoff',
    )
  if (dialect === 'filter')
    return FORMULA_FUNCTIONS.filter((fn) => fn.dialect === 'core' || fn.dialect === 'filter')
  const form = FORMULA_FUNCTIONS.filter((fn) => fn.dialect === 'form')
  return [
    ...FORMULA_FUNCTIONS.filter(
      (fn) => fn.dialect === 'core' && !form.some((entry) => entry.name === fn.name),
    ),
    ...form,
  ]
}

export const namesOf = (dialect: FormulaFunctionDialect): string[] => [
  ...new Set(FORMULA_FUNCTIONS.filter((fn) => fn.dialect === dialect).map((fn) => fn.name)),
]
const ESTIMATING_FUNCTIONS: readonly string[] = namesOf('estimating')
export const isEstimating = (fn: string): fn is EstimatingFunction =>
  ESTIMATING_FUNCTIONS.includes(fn)
/** The form-only functions (`round` is core; the form syntax only widens it). */
export const FORM_FUNCTIONS: ReadonlySet<string> = new Set(
  namesOf('form').filter((name) => !namesOf('core').includes(name)),
)

/**
 * The takeoff functions (words only when called with `syntax.takeoffFunctions`), by their word
 * (written in any case, `edgelength`) to their name (`edgeLength`).
 */
const TAKEOFF_FUNCTIONS: ReadonlyMap<string, FormulaTakeoffMeasure> = new Map(
  namesOf('takeoff')
    .filter((name) => name !== FORMULA_TAKEOFF_GROUP)
    .map((name) => [name.toLowerCase(), name as FormulaTakeoffMeasure]),
)
/** The takeoff function a word names, written in any case. */
export const takeoffMeasureOf = (word: string): FormulaTakeoffMeasure | undefined =>
  TAKEOFF_FUNCTIONS.get(word.toLowerCase())
export const isTakeoffMeasure = (fn: string): fn is FormulaTakeoffMeasure =>
  takeoffMeasureOf(fn) === fn

/** The filter text functions (words only when called with `syntax.filterFunctions`). */
const FILTER_FUNCTIONS: ReadonlySet<string> = new Set(namesOf('filter'))
export const isFilterFunction = (fn: string): fn is FilterFunction => FILTER_FUNCTIONS.has(fn)

export const isRounding = (fn: string): fn is RoundingFunction =>
  fn === 'floor' || fn === 'ceil' || fn === 'round'
