/**
 * How a takeoff formula's result is shown, from its unit (`checkFormulaUnits`) and the project's
 * unit system. The stored value stays in base numbers (mm, mm², mm³, a count); these only say how
 * to read it.
 *
 * - A result of a length, area, volume or count has a default unit and a list of units that fit.
 * - A result with no named unit, such as area over volume, shows a compound built from its parts:
 *   SF/CY, or m²/m³ in metric.
 */
import type { FormulaUnit } from './formula'
import { formulaUnitDimension } from './formula'
import { takeoffBaseUnit } from './formula-units'
import {
  type EstimatingUnit,
  ESTIMATING_UNITS,
  findEstimatingUnit,
  STANDARD_UNITS,
  type UnitDimension,
} from '../units/estimating'

export type TakeoffUnitSystem = NonNullable<EstimatingUnit['system']>

/** What a result is: a named kind, a plain number, or `compound` for one with no named unit. */
export type FormulaResultKind = 'length' | 'area' | 'volume' | 'count' | 'plain' | 'compound'

/** The millimetre: a display unit for a thickness, in no registry. */
const MILLIMETRE: EstimatingUnit = {
  code: 'mm',
  name: 'Millimeter',
  dimension: 'length',
  toBase: 1e-3,
  system: 'metric',
}

const unitOfCode = (code: string): EstimatingUnit | undefined =>
  code === MILLIMETRE.code
    ? MILLIMETRE
    : (findEstimatingUnit(code, ESTIMATING_UNITS) ?? findEstimatingUnit(code, STANDARD_UNITS))

/** The units offered, the default first. Named here so a registry's trade units never join. */
const FITTING: Readonly<
  Partial<Record<UnitDimension, Readonly<Record<TakeoffUnitSystem, readonly string[]>>>>
> = {
  length: { imperial: ['lf', 'in'], metric: ['m', 'mm'] },
  area: { imperial: ['sf', 'sy'], metric: ['m2'] },
  volume: { imperial: ['cy', 'cf'], metric: ['m3'] },
  count: { imperial: ['ea'], metric: ['ea'] },
}

/** The units that fit a dimension in a system (PO33), the default first; none for any other. */
export function unitsThatFit(
  dimension: UnitDimension,
  system: TakeoffUnitSystem,
): readonly EstimatingUnit[] {
  return (FITTING[dimension]?.[system] ?? []).flatMap((code) => unitOfCode(code) ?? [])
}

/** What a result is, from its unit. A count only scales, so `[Area] / [Count]` is an area. */
export function formulaResultKind(unit: FormulaUnit): FormulaResultKind {
  const { dimension } = formulaUnitDimension(unit, takeoffBaseUnit)
  const names = Object.keys(dimension)
  if (!names.length) {
    const count = unit.ea ?? 0
    return count === 0 ? 'plain' : count === 1 ? 'count' : 'compound'
  }
  if (names.length > 1 || names[0] !== 'length') return 'compound'
  const power = dimension.length
  return power === 1 ? 'length' : power === 2 ? 'area' : power === 3 ? 'volume' : 'compound'
}

/** A length got by dividing lengths, as a volume over an area: a thickness, read small. */
const isThickness = (unit: FormulaUnit) =>
  Object.entries(unit).some(([code, power]) => code !== 'ea' && power < 0)

const DIMENSION_OF: Readonly<Partial<Record<FormulaResultKind, UnitDimension>>> = {
  length: 'length',
  area: 'area',
  volume: 'volume',
  count: 'count',
}

/** The units a result may be shown in (PO33): none for a plain number or a compound. */
export function unitsForResult(
  unit: FormulaUnit,
  system: TakeoffUnitSystem,
): readonly EstimatingUnit[] {
  const dimension = DIMENSION_OF[formulaResultKind(unit)]
  return dimension ? unitsThatFit(dimension, system) : []
}

/**
 * A result's default unit (PO33): the system's unit of its kind, with a length got by dividing, such
 * as `[Volume] / [Area]`, in inches or mm. Undefined for a plain number or a compound.
 */
export function defaultResultUnit(
  unit: FormulaUnit,
  system: TakeoffUnitSystem,
): EstimatingUnit | undefined {
  const fits = unitsForResult(unit, system)
  if (!fits.length) return undefined
  return formulaResultKind(unit) === 'length' && isThickness(unit) ? fits[1] : fits[0]
}

/** What a base part reads as when a compound names it, per system. */
const PART_UNITS: Readonly<Record<string, Readonly<Record<TakeoffUnitSystem, string>>>> = {
  mm: { imperial: 'lf', metric: 'm' },
  mm2: { imperial: 'sf', metric: 'm2' },
  mm3: { imperial: 'cy', metric: 'm3' },
  ea: { imperial: 'ea', metric: 'ea' },
}
const PART_LABELS: Readonly<Record<string, string>> = { m2: 'm²', m3: 'm³', m: 'm', ea: 'EA' }

const partLabel = (code: string, power: number, system: TakeoffUnitSystem) => {
  const shown = PART_UNITS[code]?.[system] ?? code
  const label = system === 'imperial' && shown !== 'ea' ? shown.toUpperCase() : PART_LABELS[shown]
  return `${label ?? shown}${power === 1 ? '' : power === 2 ? '²' : power === 3 ? '³' : `^${power}`}`
}

/** A unit's compound text (PO34): SF/CY, LF/SF, EA/SF, 1/LF; `m²/m³` in metric. Blank for none. */
export function compoundUnitText(unit: FormulaUnit, system: TakeoffUnitSystem): string {
  const parts = Object.entries(unit)
  const up = parts.filter(([, power]) => power > 0)
  const down = parts.filter(([, power]) => power < 0)
  if (!parts.length) return ''
  const top = up.map(([code, power]) => partLabel(code, power, system)).join('·') || '1'
  if (!down.length) return top
  return `${top}/${down.map(([code, power]) => partLabel(code, -power, system)).join('·')}`
}

/** `value`, held in base numbers with unit `unit`, in the named unit `code` of the same dimension. */
export function resultValueInUnit(value: number, unit: FormulaUnit, code: string): number {
  const { factor } = formulaUnitDimension(unit, takeoffBaseUnit)
  return (value * factor) / (unitOfCode(code)?.toBase ?? 1)
}

/** `value`, held in base numbers, in the parts of its compound in a system (mm²/mm³ to SF/CY). */
function compoundValue(value: number, unit: FormulaUnit, system: TakeoffUnitSystem): number {
  let out = value
  for (const [code, power] of Object.entries(unit)) {
    const part = unitOfCode(PART_UNITS[code]?.[system] ?? code)
    const base = takeoffBaseUnit(code)?.toBase ?? 1
    out *= (base / (part?.toBase ?? base)) ** power
  }
  return out
}

/** A result read for showing: the number and the unit's text; `unit` blank for a plain number. */
export interface FormulaResultReading {
  value: number
  unit: string
  /** The code of a named unit; absent on a compound or a plain number. */
  code?: string
}

/**
 * `value` (as a formula gives it, in base numbers) as shown: in `chosen` where it fits, else the
 * default of its kind; a compound in its parts (PO34); a plain number as it is.
 */
export function readFormulaResult(
  value: number,
  unit: FormulaUnit,
  system: TakeoffUnitSystem,
  chosen?: string,
): FormulaResultReading {
  const kind = formulaResultKind(unit)
  if (kind === 'plain') return { value, unit: '' }
  if (kind === 'compound')
    return { value: compoundValue(value, unit, system), unit: compoundUnitText(unit, system) }
  const named =
    unitsForResult(unit, system).find((entry) => entry.code === chosen) ??
    defaultResultUnit(unit, system)!
  return {
    value: kind === 'count' ? value : resultValueInUnit(value, unit, named.code),
    unit: named.code,
    code: named.code,
  }
}
