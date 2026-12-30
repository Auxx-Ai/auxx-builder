import { LENGTH_INPUT } from '../config/editor-policy'
import {
  formatLength,
  type FractionFormat,
  type ImperialNotation,
  type LengthUnit,
  type LengthUnits,
} from './length'

/**
 * The display preferences a length field reads: a design's `preferences`, or those with the
 * overrides of an annotation or the Survey point (`effectiveLengthFormat`).
 */
export interface DisplayPreferences {
  displayUnits: LengthUnits
  imperialDenominator?: number
  metricIncrementMm?: number
  /** Decimal units only; 0 to `DECIMAL_PLACES_MAX`. */
  decimalPlaces?: number
  /** Drawn dimension labels only (`formatDimensionLabel`); fields keep inline words. */
  fractionFormat?: FractionFormat
  imperialNotation?: ImperialNotation
}

/**
 * The one shape of a saved length format: what an annotation or the Survey point may override;
 * absent fields come from the design. A precision field that does not belong to the units in force
 * is kept and ignored.
 */
export interface LengthFormatOverrides {
  units?: LengthUnits
  imperialDenominator?: number
  metricIncrementMm?: number
  /** Decimal units only; 0 to `DECIMAL_PLACES_MAX`. */
  decimalPlaces?: number
  /** How a drawn label shows a fraction (schema 31). */
  fractionFormat?: FractionFormat
  /** How a drawn label writes feet and inches (schema 31). */
  imperialNotation?: ImperialNotation
}

/** The format in force: each field of `overrides`, else that of `preferences`. */
export function effectiveLengthFormat(
  preferences: DisplayPreferences,
  overrides: LengthFormatOverrides = {},
): DisplayPreferences {
  return {
    displayUnits: overrides.units ?? preferences.displayUnits,
    imperialDenominator: overrides.imperialDenominator ?? preferences.imperialDenominator,
    metricIncrementMm: overrides.metricIncrementMm ?? preferences.metricIncrementMm,
    decimalPlaces: overrides.decimalPlaces ?? preferences.decimalPlaces,
    fractionFormat: overrides.fractionFormat ?? preferences.fractionFormat,
    imperialNotation: overrides.imperialNotation ?? preferences.imperialNotation,
  }
}

const BARE_UNITS: Readonly<Record<Exclude<LengthUnits, 'imperial'>, LengthUnit>> = {
  inches: 'in',
  metric: 'mm',
  feet: 'ft',
  'decimal-inches': 'in',
  meters: 'm',
  'survey-feet': 'usft',
}

/**
 * Bare-number unit of a length field, the unit in force for `parseLength`: millimeters in metric
 * display, `LENGTH_INPUT.imperialBareUnit` (feet) in imperial, feet, meters and US survey feet in
 * the decimal units, inches in the two inch units.
 */
export const defaultUnitFor = (
  preferences: Pick<DisplayPreferences, 'displayUnits'>,
): LengthUnit =>
  preferences.displayUnits === 'imperial'
    ? LENGTH_INPUT.imperialBareUnit
    : BARE_UNITS[preferences.displayUnits]

/** A length in the display units and rounding of `preferences`. */
export const formatDisplayLength = (mm: number, preferences: DisplayPreferences): string =>
  formatLength(mm, preferences.displayUnits, preferences)

/**
 * A length as a drawn dimension label writes it: `formatDisplayLength` in the notation of
 * `preferences` (`7′-10 1/2″` with marks, `87.42′` in the decimal foot units).
 */
export const formatDimensionLabel = (mm: number, preferences: DisplayPreferences): string =>
  formatLength(mm, preferences.displayUnits, {
    ...preferences,
    notation: preferences.imperialNotation,
  })
