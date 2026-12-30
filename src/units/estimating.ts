/**
 * Estimating units (`ES-0`): the trade units an estimate's quantities are kept in (sf, cy, lf, ea,
 * ls, wk…), with a dimension and a factor to the dimension's base (m, m², m³, kg, hour). The
 * factors come from the same constants as the PDF app's length, area and volume units (`length.ts`,
 * `area.ts`, `volume.ts`), so a takeoff in mm² becomes square feet by one shared number.
 * Design-free and PDF-free: the formula engine, the PDF app and the Estimator all read it.
 *
 * Also the one map from the PDF app's condition quantities (Length, Area, Wall area, Volume,
 * Count; `src/pdf/measure/condition-quantities.ts`) to their dimension and default estimating unit
 * (`TAKEOFF_QUANTITY_UNITS`), which an estimate's condition source names (`QuantitySource`).
 */
import { MM2_PER_AREA_UNIT } from './area'
import { MM_PER_FOOT, MM_PER_INCH } from './length'
import { KG_PER_LB } from './mass'
import { MM3_PER_VOLUME_UNIT } from './volume'

export const UNIT_DIMENSIONS = [
  'count',
  'length',
  'area',
  'volume',
  'mass',
  'time',
  'lumpSum',
  'percent',
  'other',
] as const
export type UnitDimension = (typeof UNIT_DIMENSIONS)[number]

export const TAKEOFF_MODES = ['none', 'count', 'length', 'area', 'perimeter', 'volume'] as const
/** The default digitizer mode for a variable in a unit. */
export type TakeoffMode = (typeof TAKEOFF_MODES)[number]

/** One unit of a registry (the Estimator's saved `UnitDef`). */
export interface EstimatingUnit {
  /** "sf", "csf", "cy", "lf", "ea", "ls", "wk", "md", "pr", "%"; unique in its registry. */
  code: string
  name: string
  dimension: UnitDimension
  /** Factor to the dimension's base (m, m², m³, kg, hour); absent for count, lumpSum, other. */
  toBase?: number
  system?: 'imperial' | 'metric'
  /** The unit in the other system (sf ↔ m²). */
  partner?: string
  takeoffMode?: TakeoffMode
}

const M_PER_MM = 1 / 1000

/**
 * The units every registry is seeded with; they cannot be deleted. Lengths, areas and volumes take
 * their factors from the PDF app's unit tables.
 */
export const ESTIMATING_UNITS: readonly EstimatingUnit[] = Object.freeze([
  { code: 'ea', name: 'Each', dimension: 'count', takeoffMode: 'count' },
  { code: 'ls', name: 'Lump sum', dimension: 'lumpSum' },
  { code: '%', name: 'Percent', dimension: 'percent' },
  {
    code: 'lf',
    name: 'Linear foot',
    dimension: 'length',
    toBase: MM_PER_FOOT * M_PER_MM,
    system: 'imperial',
    partner: 'm',
    takeoffMode: 'length',
  },
  {
    code: 'm',
    name: 'Meter',
    dimension: 'length',
    toBase: 1,
    system: 'metric',
    partner: 'lf',
    takeoffMode: 'length',
  },
  // Stairs price by the foot of riser.
  {
    code: 'rf',
    name: 'Riser foot',
    dimension: 'length',
    toBase: MM_PER_FOOT * M_PER_MM,
    system: 'imperial',
    takeoffMode: 'length',
  },
  {
    code: 'sf',
    name: 'Square foot',
    dimension: 'area',
    toBase: MM2_PER_AREA_UNIT.ft2 / 1e6,
    system: 'imperial',
    partner: 'm2',
    takeoffMode: 'area',
  },
  {
    // Contact square foot: one square foot of formed concrete face, never a hundred.
    code: 'csf',
    name: 'Contact square foot',
    dimension: 'area',
    toBase: MM2_PER_AREA_UNIT.ft2 / 1e6,
    system: 'imperial',
    takeoffMode: 'area',
  },
  {
    code: 'm2',
    name: 'Square meter',
    dimension: 'area',
    toBase: 1,
    system: 'metric',
    partner: 'sf',
    takeoffMode: 'area',
  },
  {
    code: 'cy',
    name: 'Cubic yard',
    dimension: 'volume',
    toBase: MM3_PER_VOLUME_UNIT.yd3 / 1e9,
    system: 'imperial',
    partner: 'm3',
    takeoffMode: 'volume',
  },
  {
    code: 'm3',
    name: 'Cubic meter',
    dimension: 'volume',
    toBase: 1,
    system: 'metric',
    partner: 'cy',
    takeoffMode: 'volume',
  },
  {
    code: 'lb',
    name: 'Pound',
    dimension: 'mass',
    toBase: KG_PER_LB,
    system: 'imperial',
    partner: 'kg',
  },
  { code: 'kg', name: 'Kilogram', dimension: 'mass', toBase: 1, system: 'metric', partner: 'lb' },
  { code: 'hr', name: 'Hour', dimension: 'time', toBase: 1 },
  { code: 'day', name: 'Day', dimension: 'time', toBase: 8 },
  { code: 'wk', name: 'Week', dimension: 'time', toBase: 40 },
  { code: 'mo', name: 'Month', dimension: 'time', toBase: 173.33333333333334 },
] satisfies EstimatingUnit[])

/** A unit of `registry` (the built-in units by default) by its code, typed in any case. */
export function findEstimatingUnit<T extends Pick<EstimatingUnit, 'code'> = EstimatingUnit>(
  code: string,
  registry: readonly T[] = ESTIMATING_UNITS as unknown as readonly T[],
): T | undefined {
  const exact = registry.find((unit) => unit.code === code)
  if (exact) return exact
  const lower = code.toLowerCase()
  return registry.find((unit) => unit.code.toLowerCase() === lower)
}

/** Inches in metres, for registries that add the inch (`ESTIMATING_UNITS` does not seed it). */
export const M_PER_INCH = MM_PER_INCH * M_PER_MM

/** Cubic metres per US gallon (exact). */
const M3_PER_GALLON = 0.003785411784

/**
 * Standard units with a fixed meaning that registries are **not** seeded with: a registry adds one
 * when it is first used (an import, a typed unit), with its dimension and factor, instead of making
 * a custom unit. Trade-specific units whose meaning varies by company ("pr" a pair or a pour, "md"
 * a man-day or a month) are not here: they stay custom units the user defines.
 */
export const STANDARD_UNITS: readonly EstimatingUnit[] = Object.freeze([
  {
    code: 'in',
    name: 'Inch',
    dimension: 'length',
    toBase: M_PER_INCH,
    system: 'imperial',
    takeoffMode: 'length',
  },
  {
    code: 'clf',
    name: 'Hundred linear feet',
    dimension: 'length',
    toBase: 100 * MM_PER_FOOT * M_PER_MM,
    system: 'imperial',
    takeoffMode: 'length',
  },
  {
    code: 'sy',
    name: 'Square yard',
    dimension: 'area',
    toBase: MM2_PER_AREA_UNIT.yd2 / 1e6,
    system: 'imperial',
    takeoffMode: 'area',
  },
  {
    code: 'msf',
    name: 'Thousand square feet',
    dimension: 'area',
    toBase: (1000 * MM2_PER_AREA_UNIT.ft2) / 1e6,
    system: 'imperial',
    takeoffMode: 'area',
  },
  {
    code: 'cf',
    name: 'Cubic foot',
    dimension: 'volume',
    toBase: MM3_PER_VOLUME_UNIT.ft3 / 1e9,
    system: 'imperial',
    takeoffMode: 'volume',
  },
  {
    code: 'gal',
    name: 'Gallon (US)',
    dimension: 'volume',
    toBase: M3_PER_GALLON,
    system: 'imperial',
  },
  {
    code: 'ton',
    name: 'Ton (short)',
    dimension: 'mass',
    toBase: 2000 * KG_PER_LB,
    system: 'imperial',
  },
  {
    code: 'cwt',
    name: 'Hundredweight',
    dimension: 'mass',
    toBase: 100 * KG_PER_LB,
    system: 'imperial',
  },
] satisfies EstimatingUnit[])

/** The base unit of each dimension that has one, for showing a factor ("1 lf = 0.3048 m"). */
export const DIMENSION_BASE_UNIT: Readonly<Partial<Record<UnitDimension, string>>> = Object.freeze({
  length: 'm',
  area: 'm²',
  volume: 'm³',
  mass: 'kg',
  time: 'h',
})

/**
 * A dimension as powers of base dimensions, as the formula engine compares units (`FormulaUnitInfo`):
 * an area is length², a lump sum, a percent and a count have none.
 */
export const DIMENSION_POWERS: Readonly<Record<UnitDimension, Readonly<Record<string, number>>>> =
  Object.freeze({
    count: {},
    lumpSum: {},
    percent: {},
    other: {},
    length: { length: 1 },
    area: { length: 2 },
    volume: { length: 3 },
    mass: { mass: 1 },
    time: { time: 1 },
  })

/** A registry unit as the formula engine reads it (`EvaluateFormulaOptions.units`). */
export const formulaUnitOf = (unit: Pick<EstimatingUnit, 'dimension' | 'toBase'>) => ({
  dimension: DIMENSION_POWERS[unit.dimension],
  toBase: unit.toBase,
  // A plain factor or a price (`factor`, `usd`): nothing to convert by (AFU4).
  ...(unit.dimension === 'other' && unit.toBase === undefined ? { asWritten: true } : {}),
})

/**
 * A registry unit as the formula engine reads it within its registry. A rate written as two units of
 * the registry (`lb/cy`, `tn/cy`, `lb/sf`, `sf/cy`) is that compound, with a real dimension and factor,
 * though it is saved as dimension `other` with no `toBase`. A unit with a part that has no factor to
 * anything (`usd/cy`, as `usd`), or no parts (`factor`), stays as `formulaUnitOf` reads it.
 */
export function formulaUnitIn(
  unit: Pick<EstimatingUnit, 'code' | 'dimension' | 'toBase'>,
  registry: readonly EstimatingUnit[],
) {
  const parts = unit.code.split('/')
  if (unit.dimension !== 'other' || unit.toBase !== undefined || parts.length !== 2)
    return formulaUnitOf(unit)
  const [top, bottom] = parts.map(
    (code) => findEstimatingUnit(code, registry) ?? findEstimatingUnit(code),
  )
  if (!top || !bottom || top.dimension === 'other' || bottom.dimension === 'other')
    return formulaUnitOf(unit)
  const dimension: Record<string, number> = { ...DIMENSION_POWERS[top.dimension] }
  for (const [name, power] of Object.entries(DIMENSION_POWERS[bottom.dimension]))
    dimension[name] = (dimension[name] ?? 0) - power
  return { dimension, toBase: (top.toBase ?? 1) / (bottom.toBase ?? 1) }
}

// --- Takeoff quantities ----------------------------------------------------------------------------

/** The quantities a PDF condition gives (its Quantity 1/2/3 are one of these). */
export const TAKEOFF_QUANTITY_KINDS = ['length', 'area', 'wall-area', 'volume', 'count'] as const
export type TakeoffQuantityKind = (typeof TAKEOFF_QUANTITY_KINDS)[number]

/**
 * The quantities a takeoff measure can hold: a PDF condition's, plus a design member's `mass` (kg,
 * a profile table's weight), which converts to lb or kg as the others do.
 */
export type MeasureQuantityKind = TakeoffQuantityKind | 'mass'

/**
 * Each takeoff quantity's dimension, the power of millimetres the PDF app keeps it in (mm, mm²,
 * mm³; a count has none), and its default estimating unit per system.
 */
export const TAKEOFF_QUANTITY_UNITS: Readonly<
  Record<
    MeasureQuantityKind,
    { dimension: UnitDimension; mmPower: 0 | 1 | 2 | 3; imperial: string; metric: string }
  >
> = Object.freeze({
  length: { dimension: 'length', mmPower: 1, imperial: 'lf', metric: 'm' },
  area: { dimension: 'area', mmPower: 2, imperial: 'sf', metric: 'm2' },
  'wall-area': { dimension: 'area', mmPower: 2, imperial: 'sf', metric: 'm2' },
  volume: { dimension: 'volume', mmPower: 3, imperial: 'cy', metric: 'm3' },
  count: { dimension: 'count', mmPower: 0, imperial: 'ea', metric: 'ea' },
  mass: { dimension: 'mass', mmPower: 0, imperial: 'lb', metric: 'kg' },
})

/**
 * A PDF takeoff value (mm, mm², mm³ or a count) in an estimating unit of the quantity's dimension;
 * undefined when the unit is of another dimension.
 */
export function takeoffValueInUnit(
  value: number,
  quantity: MeasureQuantityKind,
  unit: Pick<EstimatingUnit, 'dimension' | 'toBase'>,
): number | undefined {
  const { dimension, mmPower } = TAKEOFF_QUANTITY_UNITS[quantity]
  if (unit.dimension !== dimension) return undefined
  // A mass is held in kg, the mass base unit: lb divides by its kilograms.
  if (dimension === 'mass') return value / (unit.toBase ?? 1)
  if (mmPower === 0) return value
  return (value * M_PER_MM ** mmPower) / (unit.toBase ?? 1)
}
