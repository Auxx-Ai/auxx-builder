/**
 * Mass units: a member's weight is kept in kilograms (a profile table's mass per length is kg/m)
 * and written in kilograms or pounds, with a fixed number of decimals, as areas and volumes are
 * (`area.ts`, `volume.ts`). Design-free.
 */
import { formatDecimalNumber } from './area'

export const MASS_UNITS = ['kg', 'lb'] as const
export type MassUnit = (typeof MASS_UNITS)[number]

/** Pounds to kilograms (exact). */
export const KG_PER_LB = 0.45359237

/** Kilograms in one unit. */
export const KG_PER_MASS_UNIT: Readonly<Record<MassUnit, number>> = Object.freeze({
  kg: 1,
  lb: KG_PER_LB,
})

export const massInUnit = (kg: number, unit: MassUnit): number => kg / KG_PER_MASS_UNIT[unit]

/** A mass in `unit` with `decimals` decimals (2): `276.60 kg`, `609.80 lb`. */
export const formatMass = (kg: number, unit: MassUnit, decimals = 2): string =>
  `${formatDecimalNumber(massInUnit(kg, unit), decimals)} ${unit}`
