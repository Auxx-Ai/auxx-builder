/**
 * A lookup table's band limits in words and back (mockup "the harder cases", screen A). A band axis
 * keeps its limits in one unit: the unit the book's assemblies give the field (a column's Height in
 * ft, which a table shares with them), else the field's own unit, else the number as the takeoff
 * stores it (a length in mm, an area in mm², a volume in mm³). A limit reads in that unit, or, for
 * a stored length, area or volume, in the book's unit system (ft or m, sf or m2, cy or m3), with
 * the workbook's number format (at most three decimals, grouped: `numberField(3)`), so no stored
 * number is printed unrounded ("6 ft", not "1828.8000000000002"). A limit typed reads in the same
 * unit and goes back to the kept one.
 *
 * Pure. Shared by the work item panel's table (`work-item-panel-model.ts`, `work-item-table.tsx`).
 */
import type { TakeoffTemplateField } from './contract/fields'

export type BandUnitSystem = 'imperial' | 'metric'

/** What a band axis's limits are kept in and how they read. */
export interface BandLimitUnit {
  /** The unit the limits read in ("ft"); absent: a plain number. */
  label?: string
  /** One shown unit in the kept number (304.8 for ft over mm); 1 when shown as kept. */
  factor: number
}

const MM_PER_LENGTH: Readonly<Record<string, number>> = {
  mm: 1,
  cm: 10,
  m: 1000,
  in: 25.4,
  ft: 304.8,
  lf: 304.8,
  yd: 914.4,
}

const STORED: Readonly<
  Record<'length' | 'area' | 'volume', Record<BandUnitSystem, { label: string; factor: number }>>
> = {
  length: { imperial: { label: 'ft', factor: 304.8 }, metric: { label: 'm', factor: 1000 } },
  area: { imperial: { label: 'sf', factor: 92_903.04 }, metric: { label: 'm2', factor: 1e6 } },
  volume: {
    imperial: { label: 'cy', factor: 764_554_857.984 },
    metric: { label: 'm3', factor: 1e9 },
  },
}

/**
 * The unit of a band axis on `field`: `kept` (the assemblies' unit of the field, MC14) when given,
 * else the field's unit, else the stored number read in `system`'s unit.
 */
export function bandLimitUnit(
  field: Pick<TakeoffTemplateField, 'kind' | 'quantity' | 'unit'> | undefined,
  kept: string | undefined,
  system: BandUnitSystem = 'imperial',
): BandLimitUnit {
  const own = kept?.trim() || field?.unit?.trim()
  if (own) return { label: own, factor: 1 }
  const measure = field?.kind === 'length' ? 'length' : field?.quantity
  if (measure === 'length' || measure === 'area' || measure === 'volume')
    return STORED[measure][system]
  return { factor: 1 }
}

const display = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 })

/** A limit kept as `unit` keeps it, in words: "14 ft", "6 ft", "2.5". */
export function bandLimitText(limit: number, unit: BandLimitUnit): string {
  const shown = display.format(Number((limit / unit.factor).toFixed(9)))
  return unit.label ? `${shown} ${unit.label}` : shown
}

/**
 * A typed limit, in the unit it reads in (`bandLimitText`'s), as kept; null when it is no number. A
 * trailing unit as shown (`14 ft`, `14'`) is taken; any other unit of length converts on a stored
 * length (`168 in` over mm).
 */
export function bandLimitFromText(text: string, unit: BandLimitUnit): number | null {
  const match = /^\s*(-?[\d,]*\.?\d+(?:e[+-]?\d+)?)\s*([a-z'"²³0-9]*)\s*$/i.exec(text)
  if (!match) return null
  const value = Number(match[1]!.replace(/,/g, ''))
  if (!Number.isFinite(value)) return null
  const written = match[2]!.toLowerCase().replace(/'/g, 'ft').replace(/"/g, 'in')
  if (!written || written === unit.label?.toLowerCase()) return keptOf(value * unit.factor)
  // A length typed in another unit, where the limits are kept in mm.
  const per = MM_PER_LENGTH[written]
  if (per === undefined) return null
  const labelPer = unit.label ? MM_PER_LENGTH[unit.label.toLowerCase()] : undefined
  if (labelPer === undefined) return null
  // The kept number is in `factor / labelPer` of a mm per kept unit.
  return keptOf((value * per * unit.factor) / labelPer)
}

/** A kept number rid of float noise beyond what a person could type. */
const keptOf = (value: number) => Number(value.toPrecision(15))

/** "Up to 14 ft", the band's own words; `over` for the band above the last limit. */
export const bandUpToText = (limit: number, unit: BandLimitUnit) =>
  `Up to ${bandLimitText(limit, unit)}`

export const bandOverText = (limit: number, unit: BandLimitUnit) =>
  `Over ${bandLimitText(limit, unit)}`

/** "Limits: 6 ft, 12 ft, 20 ft". */
export const bandLimitsText = (limits: readonly number[], unit: BandLimitUnit) =>
  `Limits: ${limits.map((limit) => bandLimitText(limit, unit)).join(', ')}`
