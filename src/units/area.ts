/**
 * Area units: areas are kept in square millimeters and written or typed in square feet, inches or
 * yards, or square meters, centimeters or millimeters, with a fixed number of decimals.
 * Design-free: nothing here reads a design or a PDF document.
 */
import { DECIMAL_PLACES_MAX, MM_PER_FOOT, MM_PER_INCH } from './length'
import { PLAIN_DECIMAL, splitNumberText } from './number-text'

export const AREA_UNITS = ['ft2', 'in2', 'yd2', 'm2', 'cm2', 'mm2'] as const
export type AreaUnit = (typeof AREA_UNITS)[number]

/** Square millimeters in one unit. */
export const MM2_PER_AREA_UNIT: Readonly<Record<AreaUnit, number>> = Object.freeze({
  ft2: MM_PER_FOOT * MM_PER_FOOT,
  in2: MM_PER_INCH * MM_PER_INCH,
  yd2: 3 * MM_PER_FOOT * (3 * MM_PER_FOOT),
  m2: 1_000_000,
  cm2: 100,
  mm2: 1,
})

/** The unit as written after a value. */
export const AREA_UNIT_LABELS: Readonly<Record<AreaUnit, string>> = Object.freeze({
  ft2: 'ft²',
  in2: 'in²',
  yd2: 'yd²',
  m2: 'm²',
  cm2: 'cm²',
  mm2: 'mm²',
})

/** The most decimals an area or volume shows. */
export const QUANTITY_DECIMALS_MAX = DECIMAL_PLACES_MAX

/** The message of every area the grammar refuses. */
export const AREA_FORMAT_ERROR = 'Enter an area such as 576 ft² or 53.5 m²; use a decimal point.'

/** An area in square millimeters as a number of `unit`. */
export const areaInUnit = (mm2: number, unit: AreaUnit): number => mm2 / MM2_PER_AREA_UNIT[unit]
/** A number of `unit` in square millimeters. */
export const areaFromUnit = (value: number, unit: AreaUnit): number =>
  value * MM2_PER_AREA_UNIT[unit]

/**
 * A number with exactly `places` decimals; ties round away from zero on the number's 15
 * significant digits (as `formatLength`'s decimal units) and negative zero is suppressed.
 */
export function formatDecimalNumber(value: number, places: number): string {
  if (!Number.isFinite(value)) throw new Error('Value must be finite')
  if (!Number.isInteger(places) || places < 0 || places > QUANTITY_DECIMALS_MAX)
    throw new Error('Invalid decimal places')
  const scaled = Math.abs(value) * 10 ** places
  const digits = String(Math.round(Number(scaled.toPrecision(15)))).padStart(places + 1, '0')
  const whole = digits.slice(0, digits.length - places)
  const number = places ? `${whole}.${digits.slice(-places)}` : whole
  return `${value < 0 && /[1-9]/.test(digits) ? '-' : ''}${number}`
}

/** An area in `unit` with `decimals` decimals (2): `576.00 ft²`. */
export const formatArea = (mm2: number, unit: AreaUnit, decimals = 2): string =>
  `${formatDecimalNumber(areaInUnit(mm2, unit), decimals)} ${AREA_UNIT_LABELS[unit]}`

/** What may be written after an area, any case, spaces removed. */
const AREA_MARKS: Readonly<Record<string, AreaUnit>> = Object.freeze({
  ft2: 'ft2',
  'ft²': 'ft2',
  'ft^2': 'ft2',
  sf: 'ft2',
  sqft: 'ft2',
  in2: 'in2',
  'in²': 'in2',
  'in^2': 'in2',
  sqin: 'in2',
  yd2: 'yd2',
  'yd²': 'yd2',
  'yd^2': 'yd2',
  sy: 'yd2',
  sqyd: 'yd2',
  m2: 'm2',
  'm²': 'm2',
  'm^2': 'm2',
  sqm: 'm2',
  cm2: 'cm2',
  'cm²': 'cm2',
  'cm^2': 'cm2',
  mm2: 'mm2',
  'mm²': 'mm2',
  'mm^2': 'mm2',
})

export type ParseQuantityResult<K extends string> =
  | ({ ok: true } & Record<K, number>)
  | { ok: false; error: string }

/**
 * A typed quantity: a plain non-negative decimal with a decimal point (`PLAIN_DECIMAL` of the one
 * number parser, `number-text.ts`), then an optional unit mark from `marks` (spaces inside the mark
 * ignored); a bare number is `defaultUnit`. Null when refused.
 */
export function parseQuantity<U extends string>(
  text: string,
  marks: Readonly<Record<string, U>>,
  defaultUnit: U,
): { value: number; unit: U } | null {
  const split = splitNumberText(text.toLowerCase(), PLAIN_DECIMAL)
  if (!split) return null
  const mark = split.rest.replace(/\s+/g, '')
  const unit = mark ? marks[mark] : defaultUnit
  return unit ? { value: split.value, unit } : null
}

/**
 * The area grammar: `576`, `576 ft2`, `576 ft²`, `576 sf`, `576 sq ft`, `53.5 m²`, any case; a bare
 * number is `defaultUnit`. Negative values, commas, exponents and arithmetic are refused.
 */
export function parseArea(text: string, defaultUnit: AreaUnit): ParseQuantityResult<'mm2'> {
  const parsed = parseQuantity(text, AREA_MARKS, defaultUnit)
  return parsed
    ? { ok: true, mm2: areaFromUnit(parsed.value, parsed.unit) }
    : { ok: false, error: AREA_FORMAT_ERROR }
}
