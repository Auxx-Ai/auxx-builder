/**
 * OST's measure and unit codes: a condition's `Quantity1/2/3` name what each slot measures, by
 * condition type, and `UOM1/2/3` how OST shows it. OST saves every total in raw inches, square
 * inches and cubic inches whatever the unit, so the unit decides only the display. Codes checked
 * against the sample's totals are `verified`; the count shape formulas are `assumed`; codes 9 and
 * 13 and any new code import as `unknown:<code>` with their stated totals and a warning.
 */
import type { PkgConditionKind, PkgQuantitySlot, TakeoffDimension } from '../../takeoff-package'

/** OST `Type`. */
export const OST_CONDITION_KIND: Readonly<Record<number, PkgConditionKind>> = {
  0: 'linear',
  1: 'area',
  2: 'count',
}

/** OST `UOM` codes: the display unit and what the stored number is. */
export const OST_UNITS: Readonly<Record<number, { unit: string; dimension: TakeoffDimension }>> = {
  0: { unit: 'ea', dimension: 'count' },
  2: { unit: 'ft', dimension: 'length' },
  5: { unit: 'sq ft', dimension: 'area' },
  9: { unit: 'cu yd', dimension: 'volume' },
}

type Known = Pick<PkgQuantitySlot, 'measure' | 'dimension' | 'basis'>

/** `Quantity` code → measure, by condition kind. */
const MEASURES: Readonly<Record<PkgConditionKind, Readonly<Record<number, Known>>>> = {
  linear: {
    1: { measure: 'length', dimension: 'length', basis: 'verified' },
    4: { measure: 'both-faces-area', dimension: 'area', basis: 'verified' },
    20: { measure: 'volume', dimension: 'volume', basis: 'verified' },
  },
  area: {
    11: { measure: 'area', dimension: 'area', basis: 'verified' },
    14: { measure: 'perimeter', dimension: 'length', basis: 'verified' },
    21: { measure: 'volume', dimension: 'volume', basis: 'verified' },
  },
  count: {
    23: { measure: 'count', dimension: 'count', basis: 'verified' },
    20: { measure: 'volume', dimension: 'volume', basis: 'assumed' },
    29: { measure: 'contact-area', dimension: 'area', basis: 'assumed' },
  },
}

export interface OstSlotReading {
  slot: PkgQuantitySlot | null
  /** Set for a code the reader does not decode. */
  unknownCode?: number
}

/**
 * One slot of a condition: `quantity` 0 (or null) is unused. An unknown code keeps its stated
 * totals as `unknown:<code>`, its dimension taken from the unit when the unit is known.
 */
export function ostSlot(
  kind: PkgConditionKind,
  quantity: number | null,
  uom: number | null,
): OstSlotReading {
  if (!quantity) return { slot: null }
  const unit = uom === null ? undefined : OST_UNITS[uom]
  const displayUnit = unit?.unit ?? null
  const known = MEASURES[kind][quantity]
  if (known) return { slot: { ...known, displayUnit } }
  return {
    slot: {
      measure: `unknown:${quantity}`,
      dimension: unit?.dimension ?? null,
      displayUnit,
      basis: 'unresolved',
    },
    unknownCode: quantity,
  }
}
