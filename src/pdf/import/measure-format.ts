/**
 * A measure dictionary of an imported file as one of our scales (brief decision 6): `/X` gives the
 * ratio (the reader's `realMmPerPaperMm`, else the scale named by `/R`), `/D` (else `/X`) the
 * length units and precision, `/A` the area unit and decimals, `/V` (Bluebeam's) the volume unit,
 * `/T` the angle decimals (M3). Scales with equal ratio and format are one scale.
 */
import { PDF_MEASURE } from '../../config/pdf-policy'
import type { PdfRawMeasure, PdfRawNumberFormat } from '../../integrations/pdf/annotations'
import { unitMm } from '../../integrations/pdf/viewports'
import type { LengthFormatOverrides } from '../../units/display'
import { DECIMAL_PLACES_MAX, type UnitFamily } from '../../units/length'
import type {
  PdfAreaUnit,
  PdfCalibrationSource,
  PdfMeasureFormat,
  PdfVolumeUnit,
} from '../model/calibration'
import { defaultMeasureFormat } from '../model/factory'
import { scalesInLine } from '../measure/scale-text'

/** One scale of the file: what a calibration or a measurement's own scale is made of. */
export interface ImportedScale {
  /** Real mm per paper mm, within `PDF_MEASURE.ratioRange`. */
  ratio: number
  format: PdfMeasureFormat
  source: PdfCalibrationSource
  /** Equal for scales with the same ratio (to 1e-6 relative) and format. */
  key: string
}

/** Two ratios the same scale (relative tolerance). */
export const sameRatio = (a: number, b: number): boolean =>
  Math.abs(a - b) <= 1e-6 * Math.max(Math.abs(a), Math.abs(b))

const inRatioRange = (ratio: number) =>
  Number.isFinite(ratio) && ratio >= PDF_MEASURE.ratioRange[0] && ratio <= PDF_MEASURE.ratioRange[1]

/** Decimal places of a decimal `/D` (10 → 1, 100 → 2), within 0 to `DECIMAL_PLACES_MAX`. */
function decimalPlaces(precision: number | null, fallback: number): number {
  if (precision === null || !(precision > 0)) return fallback
  const places = Math.round(Math.log10(precision))
  return Math.min(DECIMAL_PLACES_MAX, Math.max(0, places))
}

/** A fraction denominator (8, 16, …) within the length format's 1 to 1024. */
function denominator(precision: number | null): number {
  if (precision === null || !(precision >= 1)) return 16
  return Math.min(1024, Math.max(1, Math.round(precision)))
}

const unitKey = (format: PdfRawNumberFormat | undefined) =>
  (format?.unit ?? '').trim().toLowerCase().replace(/\.$/, '')

const IMPERIAL_UNITS = new Set([
  'ft',
  'in',
  'yd',
  'mi',
  'foot',
  'feet',
  'inch',
  'inches',
  "'",
  '"',
  '′',
  '″',
])
const FEET_UNITS = new Set(['ft', 'foot', 'feet', "'", '′', 'yd', 'mi'])
const INCH_UNITS = new Set(['in', 'inch', 'inches', '"', '″'])

/** The unit family a measure's first length format names. */
export function measureFamily(formats: readonly PdfRawNumberFormat[] | undefined): UnitFamily {
  return IMPERIAL_UNITS.has(unitKey(formats?.[0])) ? 'imperial' : 'metric'
}

/** Length units and precision from the length formats (`/D`, else `/X`). */
function lengthFormat(formats: readonly PdfRawNumberFormat[]): LengthFormatOverrides {
  const [first, second] = formats
  const unit = unitKey(first)
  const fraction = (format: PdfRawNumberFormat | undefined) => format?.display === 'F'
  if (FEET_UNITS.has(unit)) {
    if (INCH_UNITS.has(unitKey(second)))
      return {
        units: 'imperial',
        imperialDenominator: fraction(second) ? denominator(second.precision) : 16,
      }
    if (fraction(first))
      return { units: 'imperial', imperialDenominator: denominator(first.precision) }
    return { units: 'feet', decimalPlaces: decimalPlaces(first.precision, 2) }
  }
  if (INCH_UNITS.has(unit))
    return fraction(first)
      ? { units: 'inches', imperialDenominator: denominator(first.precision) }
      : { units: 'decimal-inches', decimalPlaces: decimalPlaces(first.precision, 2) }
  const mm = unitMm(first?.unit ?? null)
  if (mm === 1000) return { units: 'meters', decimalPlaces: decimalPlaces(first.precision, 2) }
  if (mm !== null && mm < 1000) {
    // Millimeters or centimeters: a step of one unit divided by the decimal precision.
    const places =
      first.display === 'D' || first.display === null ? decimalPlaces(first.precision, 0) : 0
    return { units: 'metric', metricIncrementMm: mm / 10 ** places }
  }
  return {}
}

const AREA_UNITS: ReadonlyArray<[RegExp, PdfAreaUnit]> = [
  [/^(sq\.?\s*ft|ft²|ft2|sf|square feet|sq feet)$/, 'ft2'],
  [/^(sq\.?\s*in|in²|in2|square inches)$/, 'in2'],
  [/^(sq\.?\s*yd|yd²|yd2|sy|square yards)$/, 'yd2'],
  [/^(sq\.?\s*m|m²|m2|sqm|square meters|square metres)$/, 'm2'],
  [/^(sq\.?\s*cm|cm²|cm2)$/, 'cm2'],
  [/^(sq\.?\s*mm|mm²|mm2)$/, 'mm2'],
]
const VOLUME_UNITS: ReadonlyArray<[RegExp, PdfVolumeUnit]> = [
  [/^(cu\.?\s*ft|ft³|ft3|cf|cubic feet)$/, 'ft3'],
  [/^(cu\.?\s*yd|yd³|yd3|cy|cubic yards)$/, 'yd3'],
  [/^(cu\.?\s*m|m³|m3|cubic meters|cubic metres)$/, 'm3'],
  [/^(l|liter|liters|litre|litres)$/, 'l'],
]

function unitOf<U>(
  table: ReadonlyArray<[RegExp, U]>,
  format: PdfRawNumberFormat | undefined,
): U | null {
  const unit = unitKey(format)
  return table.find(([pattern]) => pattern.test(unit))?.[1] ?? null
}

/** Our format of a measure dictionary; what it does not say is the family's default. */
export function measureFormatOf(measure: PdfRawMeasure): PdfMeasureFormat {
  const lengths = measure.formats.D ?? measure.formats.X ?? []
  const family = measureFamily(lengths.length ? lengths : measure.formats.X)
  const format = defaultMeasureFormat(family)
  const length = lengths.length ? lengthFormat(lengths) : {}
  if (length.units) format.length = length
  const area = measure.formats.A?.[0]
  const areaUnit = unitOf(AREA_UNITS, area)
  if (areaUnit) format.areaUnit = areaUnit
  if (area) format.areaDecimals = decimalPlaces(area.precision, format.areaDecimals)
  const volume = measure.formats.V?.[0]
  const volumeUnit = unitOf(VOLUME_UNITS, volume)
  if (volumeUnit) format.volumeUnit = volumeUnit
  if (volume) format.volumeDecimals = decimalPlaces(volume.precision, format.volumeDecimals)
  const angle = measure.formats.T?.[0]
  if (angle) format.angleDecimals = decimalPlaces(angle.precision, format.angleDecimals)
  return format
}

/** The ratio a scale text names (`1/8" = 1'-0"`, `1:50`), or null. */
export function ratioFromText(text: string | null): number | null {
  if (!text) return null
  const match = scalesInLine(text)[0]
  return match && inRatioRange(match.ratio) ? match.ratio : null
}

/** The key of a scale: its ratio to six significant digits and its format. */
export function scaleKey(ratio: number, format: PdfMeasureFormat): string {
  return `${ratio.toPrecision(6)}|${JSON.stringify(format)}`
}

/**
 * The scale of an annotation's `/Measure`, or null when it names none we can use (not
 * rectilinear, no ratio from `/X` or `/R`, or one outside `PDF_MEASURE.ratioRange`).
 */
export function importedScaleOf(measure: PdfRawMeasure | null): ImportedScale | null {
  if (!measure || (measure.subtype !== null && measure.subtype !== 'RL')) return null
  const ratio = measure.realMmPerPaperMm ?? ratioFromText(measure.ratioText)
  if (ratio === null || !inRatioRange(ratio)) return null
  const format = measureFormatOf(measure)
  return {
    ratio,
    format,
    source: { kind: 'file', text: measure.ratioText ?? '' },
    key: scaleKey(ratio, format),
  }
}
