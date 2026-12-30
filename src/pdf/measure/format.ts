/**
 * Writing measurement values in a scale's format (each page scale and region has its own units and
 * precision). Lengths go through `effectiveLengthFormat` against fixed system defaults and are
 * written as drawn dimension labels (`24′-0″`); areas and volumes through `src/units/area.ts` and
 * `volume.ts`. Every value is a real quantity in mm, mm² or mm³, so one written in another scale's
 * format (a mixed-unit total, P3-l) needs no conversion step.
 */
import { areaInUnit, formatArea } from '../../units/area'
import type { TakeoffQuantityKind } from '../../units/estimating'
import {
  type DisplayPreferences,
  effectiveLengthFormat,
  formatDimensionLabel,
} from '../../units/display'
import {
  formatLength,
  type LengthUnits,
  MM_PER_FOOT,
  MM_PER_INCH,
  MM_PER_US_SURVEY_FOOT,
  unitFamily,
} from '../../units/length'
import { type DisplayUnits, type ScalePreset, scaleLabel, scalePresetsFor } from '../../units/scale'
import { formatSlope } from '../../units/slope'
import { formatVolume, volumeInUnit } from '../../units/volume'
import type { PdfCalibration, PdfMeasureFormat } from '../model/calibration'

/** What values read with no scale (plan "Resolving a scale"). */
export const NOT_CALIBRATED = 'Not calibrated'

/** Prefixes of radius, diameter and arc length values, as the builder's dimension labels. */
export const MEASURE_VALUE_PREFIXES = Object.freeze({
  'measure-radius': 'R',
  'measure-diameter': '⌀',
  'measure-arc-length': '⌒',
})

/**
 * The fixed system defaults a scale's `format.length` overrides: metric when it names no units,
 * 1/16″ fractions, whole millimeters, the decimal units' default places, and marks (`24′-0″`) as a
 * drawn label writes them.
 */
export const MEASURE_LENGTH_SYSTEM_DEFAULTS: Readonly<DisplayPreferences> = Object.freeze({
  displayUnits: 'metric',
  imperialDenominator: 16,
  metricIncrementMm: 1,
  decimalPlaces: 2,
  fractionFormat: 'inline',
  imperialNotation: 'marks',
})

/** The length format in force of a scale's format. */
export const measureLengthFormat = (format: PdfMeasureFormat): DisplayPreferences =>
  effectiveLengthFormat(MEASURE_LENGTH_SYSTEM_DEFAULTS, format.length)

/** A real length in a scale's format, as a measurement label writes it. */
export const formatMeasureLength = (mm: number, format: PdfMeasureFormat): string =>
  formatDimensionLabel(mm, measureLengthFormat(format))

/** A real area in a scale's format (`576.00 ft²`). */
export const formatMeasureArea = (mm2: number, format: PdfMeasureFormat): string =>
  formatArea(mm2, format.areaUnit, format.areaDecimals)

/** A real volume in a scale's format (`48.00 ft³`). */
export const formatMeasureVolume = (mm3: number, format: PdfMeasureFormat): string =>
  formatVolume(mm3, format.volumeUnit, format.volumeDecimals)

/** An angle in degrees with the scale's (or a default 1) decimals (`45.0°`). */
export function formatMeasureAngle(radians: number, angleDecimals = 1): string {
  const degrees = (radians * 180) / Math.PI
  const fixed = degrees.toFixed(angleDecimals)
  return `${Number(fixed) === 0 ? (0).toFixed(angleDecimals) : fixed}°`
}

/** A slope in the scale's slope format (`6/12`). */
export const formatMeasureSlope = (radians: number, format: PdfMeasureFormat): string =>
  formatSlope(radians, format.slopeFormat)

/** A waste percentage (`10%`). */
export const formatWaste = (percent: number): string => `${Number(percent.toFixed(2))}%`

/**
 * The quantities a value can be written as: the takeoff quantities an estimate binds to
 * (`TAKEOFF_QUANTITY_UNITS`, `src/units/estimating.ts`), and angles.
 */
export type PdfMeasureQuantityKind = TakeoffQuantityKind | 'angle'

/**
 * One real quantity written in any scale's format: what a mixed-unit total uses (brief decision 4:
 * the format of the group's first measurement by creation date). Length mm, area and wall area
 * mm², volume mm³, count items, angle radians.
 */
export function formatMeasureQuantity(
  value: number,
  quantity: PdfMeasureQuantityKind,
  format: PdfMeasureFormat,
): string {
  switch (quantity) {
    case 'length':
      return formatMeasureLength(value, format)
    case 'area':
    case 'wall-area':
      return formatMeasureArea(value, format)
    case 'volume':
      return formatMeasureVolume(value, format)
    case 'count':
      return String(value)
    case 'angle':
      return formatMeasureAngle(value, format.angleDecimals)
  }
}

const LENGTH_UNIT_MM: Readonly<Record<LengthUnits, number>> = Object.freeze({
  imperial: MM_PER_FOOT,
  inches: MM_PER_INCH,
  feet: MM_PER_FOOT,
  'decimal-inches': MM_PER_INCH,
  'survey-feet': MM_PER_US_SURVEY_FOOT,
  meters: 1000,
  metric: 1,
})

/**
 * One real quantity as a plain number in a format's unit (CSV, sorting by displayed unit): feet
 * for feet and inches and the foot units, inches for the inch units, meters, millimeters; the area and volume units; counts;
 * degrees. Not rounded.
 */
export function measureQuantityInUnit(
  value: number,
  quantity: PdfMeasureQuantityKind,
  format: PdfMeasureFormat,
): number {
  switch (quantity) {
    case 'length':
      return value / LENGTH_UNIT_MM[measureLengthFormat(format).displayUnits]
    case 'area':
    case 'wall-area':
      return areaInUnit(value, format.areaUnit)
    case 'volume':
      return volumeInUnit(value, format.volumeUnit)
    case 'count':
      return value
    case 'angle':
      return (value * 180) / Math.PI
  }
}

/**
 * A real length as a field shows it (words, `24 ft 0 in`), for typed depth and height values
 * entered with `LengthInput` in the scale's format.
 */
export const formatMeasureFieldLength = (mm: number, format: PdfMeasureFormat): string => {
  const preferences = measureLengthFormat(format)
  return formatLength(mm, preferences.displayUnits, preferences)
}

/**
 * Relative tolerance at which a PDF scale's ratio is a listed preset. A two-point calibration on
 * paper coordinates rounded to 0.0001 pt gives 48.000007 for 1/4″ = 1′-0″; the builder's own
 * `scalePreset` (exact ratios typed or picked) keeps its strict match.
 */
export const PDF_SCALE_PRESET_TOLERANCE = 1e-5

/** The preset this ratio rounds to (within `PDF_SCALE_PRESET_TOLERANCE`), the groups of `units` first. */
export function pdfScalePreset(ratio: number, units: DisplayUnits): ScalePreset | undefined {
  return scalePresetsFor(units).find(
    (p) => Math.abs(p.ratio - ratio) <= PDF_SCALE_PRESET_TOLERANCE * p.ratio,
  )
}

/**
 * A PDF scale's label: the preset it rounds to; else in imperial units a whole number of feet per
 * inch as an engineering scale (`1″ = 15′`, a typed Custom… scale); else `1:<ratio>` as
 * `scaleLabel` writes it.
 */
export function pdfScaleLabel(ratio: number, units: DisplayUnits): string {
  const preset = pdfScalePreset(ratio, units)
  if (preset) return preset.label
  const feet = Math.round(ratio / 12)
  if (
    units === 'imperial' &&
    feet >= 1 &&
    Math.abs(feet * 12 - ratio) <= PDF_SCALE_PRESET_TOLERANCE * ratio
  )
    return `1″ = ${feet}′`
  return scaleLabel(ratio, units)
}

/**
 * The name of a scale as the status bar shows it: `1/4″ = 1′-0″`, with the region's name for a
 * region (`1/4″ = 1′-0″ · Detail 5`); `Not calibrated` for none.
 */
export function formatScaleName(calibration: PdfCalibration | null): string {
  if (!calibration) return NOT_CALIBRATED
  const family = unitFamily(measureLengthFormat(calibration.format).displayUnits)
  const scale = pdfScaleLabel(calibration.ratio, family)
  return calibration.region ? `${scale} · ${calibration.region.name}` : scale
}
