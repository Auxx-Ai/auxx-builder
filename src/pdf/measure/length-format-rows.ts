/**
 * The Format rows of a measurement type and of measurements (schema 37), as the builder's shared
 * Format section (`src/editor/inspector/fields/length-format.ts`): Units, the precision of that
 * unit (Rounding for feet and inches, inches and millimeters, Decimals for the decimal units), for
 * feet and inches Fractions and Notation, and for inches Notation. A type's fields override its scale's length format, a
 * measurement's its type's (`measurementFormat`).
 */
import type { DisplayPreferences } from '../../units/display'
import { LENGTH_ROUNDING, roundingLabel } from '../../units/format-options'
import { isDecimalUnits, isFractionUnits, type LengthUnits } from '../../units/length'
import type { PdfMeasurementValuesPatch } from '../commands/measurement-types'
import type { PdfMeasurementLengthField } from './chain'
import { decimalsOptions } from './ui/calibrate-model'

/** The length format field that holds the precision of `units`. */
export const precisionField = (units: LengthUnits): PdfMeasurementLengthField =>
  isDecimalUnits(units)
    ? 'decimalPlaces'
    : isFractionUnits(units)
      ? 'imperialDenominator'
      : 'metricIncrementMm'

/** The Precision row's title for `units`. */
export const precisionTitle = (units: LengthUnits): string =>
  isDecimalUnits(units) ? 'Decimals' : 'Rounding'

/** The Precision choices of `units`: a rounding, or decimal places. */
export function precisionChoices(units: LengthUnits): { value: string; label: string }[] {
  if (isDecimalUnits(units)) return decimalsOptions()
  return LENGTH_ROUNDING[units].map((value) => ({
    value: String(value),
    label: roundingLabel(units, value),
  }))
}

/** The Precision value of `units` in `format` (a `precisionChoices` value). */
export function precisionValue(format: DisplayPreferences, units: LengthUnits): string {
  const field = precisionField(units)
  const value =
    field === 'decimalPlaces'
      ? (format.decimalPlaces ?? 2)
      : field === 'imperialDenominator'
        ? format.imperialDenominator
        : format.metricIncrementMm
  return String(value)
}

/** The patch that sets the Precision `value` of `units`. */
export function precisionPatch(
  units: LengthUnits,
  value: string,
): NonNullable<PdfMeasurementValuesPatch['length']> {
  return { [precisionField(units)]: Number(value) }
}
