import {
  BUILDER_LENGTH_UNITS,
  LENGTH_UNITS_LABELS,
  type DecimalUnits,
  type FractionFormat,
  type ImperialNotation,
  type LengthUnits,
} from './length'
export interface FormatOption<V> {
  value: V
  label: string
  key?: string
}

/** Sorted distinct numbers of `base` plus the values the records use (an odd value stays listed). */
export function numberChoices(
  base: readonly number[],
  used: readonly number[],
  label: (value: number) => string,
): FormatOption<number>[] {
  return [...new Set([...base, ...used])]
    .sort((a, b) => a - b)
    .map((value) => ({ value, label: label(value) }))
}

/** The units written with a rounding: feet and inches and inches to a fraction, millimeters to an increment. */
export type RoundedUnits = Exclude<LengthUnits, DecimalUnits>

/** The rounding choices of the two rounded units, as every Format section lists them. */
export const LENGTH_ROUNDING = {
  imperial: [1, 2, 4, 8, 16, 32, 64],
  inches: [1, 2, 4, 8, 16, 32, 64],
  metric: [0.1, 0.5, 1, 5, 10],
} as const satisfies Record<RoundedUnits, readonly number[]>

export const roundingLabel = (units: RoundedUnits, value: number) =>
  units === 'metric' ? `${value} mm` : value === 1 ? '1 inch' : `1/${value} inch`

/** The fraction formats of a drawn label, as the settings and the inspectors list them. */
export const FRACTION_FORMAT_OPTIONS: readonly FormatOption<FractionFormat>[] = [
  { value: 'horizontal', label: 'Stacked, horizontal bar' },
  { value: 'diagonal', label: 'Stacked, diagonal' },
  { value: 'inline', label: 'Not stacked' },
]

/** The notations of a drawn label in feet and inches (and inches, `62 1/2″` or `62 1/2 in`). */
/**
 * The Fractions choices with their gallery pictures (7½″ drawn each way), one list for the
 * Inspector, Edit type and Design settings.
 */
export const FRACTION_FORMAT_PICTURED_OPTIONS: readonly (FormatOption<FractionFormat> & {
  pictureKey: string
})[] = FRACTION_FORMAT_OPTIONS.map((option) => ({
  ...option,
  pictureKey: `fraction-format/${option.value}`,
}))

export const IMPERIAL_NOTATION_OPTIONS: readonly FormatOption<ImperialNotation>[] = [
  { value: 'marks', label: '7′-10 1/2″' },
  { value: 'words', label: '7 ft 10 1/2 in' },
]

/** The Units choices of `units` (the builder's by default), named by `LENGTH_UNITS_LABELS`. */
export const lengthUnitsOptions = (
  units: readonly LengthUnits[] = BUILDER_LENGTH_UNITS,
): FormatOption<LengthUnits>[] =>
  units.map((value) => ({ value, label: LENGTH_UNITS_LABELS[value], key: value }))
