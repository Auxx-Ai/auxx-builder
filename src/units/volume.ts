/**
 * Volume units: volumes are kept in cubic millimeters and written or typed in cubic feet, cubic
 * yards, cubic meters or liters, with a fixed number of decimals. Design-free, as `area.ts`.
 */
import { formatDecimalNumber, type ParseQuantityResult, parseQuantity } from './area'
import { MM_PER_FOOT } from './length'

export const VOLUME_UNITS = ['ft3', 'yd3', 'm3', 'l'] as const
export type VolumeUnit = (typeof VOLUME_UNITS)[number]

/** Cubic millimeters in one unit. */
export const MM3_PER_VOLUME_UNIT: Readonly<Record<VolumeUnit, number>> = Object.freeze({
  ft3: MM_PER_FOOT ** 3,
  yd3: (3 * MM_PER_FOOT) ** 3,
  m3: 1e9,
  l: 1e6,
})

/** The unit as written after a value. */
export const VOLUME_UNIT_LABELS: Readonly<Record<VolumeUnit, string>> = Object.freeze({
  ft3: 'ft³',
  yd3: 'yd³',
  m3: 'm³',
  l: 'L',
})

/** The message of every volume the grammar refuses. */
export const VOLUME_FORMAT_ERROR =
  'Enter a volume such as 48 ft³, 2.5 m³ or 300 L; use a decimal point.'

export const volumeInUnit = (mm3: number, unit: VolumeUnit): number =>
  mm3 / MM3_PER_VOLUME_UNIT[unit]
export const volumeFromUnit = (value: number, unit: VolumeUnit): number =>
  value * MM3_PER_VOLUME_UNIT[unit]

/** A volume in `unit` with `decimals` decimals (2): `48.00 ft³`. */
export const formatVolume = (mm3: number, unit: VolumeUnit, decimals = 2): string =>
  `${formatDecimalNumber(volumeInUnit(mm3, unit), decimals)} ${VOLUME_UNIT_LABELS[unit]}`

const VOLUME_MARKS: Readonly<Record<string, VolumeUnit>> = Object.freeze({
  ft3: 'ft3',
  'ft³': 'ft3',
  'ft^3': 'ft3',
  cf: 'ft3',
  cuft: 'ft3',
  yd3: 'yd3',
  'yd³': 'yd3',
  'yd^3': 'yd3',
  cy: 'yd3',
  cuyd: 'yd3',
  m3: 'm3',
  'm³': 'm3',
  'm^3': 'm3',
  cum: 'm3',
  l: 'l',
  liter: 'l',
  liters: 'l',
})

/**
 * The volume grammar: `48`, `48 ft3`, `48 ft³`, `48 cf`, `48 cu ft`, `2 cy`, `2.5 m³`, `300 L`, any
 * case; a bare number is `defaultUnit`. Negative values, commas and arithmetic are refused.
 */
export function parseVolume(text: string, defaultUnit: VolumeUnit): ParseQuantityResult<'mm3'> {
  const parsed = parseQuantity(text, VOLUME_MARKS, defaultUnit)
  return parsed
    ? { ok: true, mm3: volumeFromUnit(parsed.value, parsed.unit) }
    : { ok: false, error: VOLUME_FORMAT_ERROR }
}
