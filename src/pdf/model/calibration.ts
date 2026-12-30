/**
 * Page scales and scale regions (schema 3): `records.calibrations` on the PDF document. A page has
 * at most one page scale (`region: null`) and any number of scale regions (Bluebeam viewports) that
 * never overlap. Coordinates are page mm.
 */
import type { Point2 } from '../../geometry/vec2'
import type { LengthFormatOverrides } from '../../units/display'
import type { SlopeFormat } from '../../units/slope'
import type { PdfAutoSetupMark } from './auto-setup-mark'

/** Area units of a scale's format (M3). */
export const PDF_AREA_UNITS = ['ft2', 'in2', 'yd2', 'm2', 'cm2', 'mm2'] as const
export type PdfAreaUnit = (typeof PDF_AREA_UNITS)[number]

/** Volume units of a scale's format (M3); `l` is liters. */
export const PDF_VOLUME_UNITS = ['ft3', 'yd3', 'm3', 'l'] as const
export type PdfVolumeUnit = (typeof PDF_VOLUME_UNITS)[number]

/** The slope formats of `src/units/slope.ts`, for validation. */
export const PDF_SLOPE_FORMATS = [
  'rise-12',
  'ratio',
  'degrees',
  'percent',
] as const satisfies readonly SlopeFormat[]

/** The display units and precision of one scale (M3: each scale carries its own). */
export interface PdfMeasureFormat {
  /** Read with `effectiveLengthFormat` against the fixed system defaults. */
  length: LengthFormatOverrides
  areaUnit: PdfAreaUnit
  /** 0 to `DECIMAL_PLACES_MAX`. */
  areaDecimals: number
  volumeUnit: PdfVolumeUnit
  /** 0 to `DECIMAL_PLACES_MAX`. */
  volumeDecimals: number
  /** 0 to `DECIMAL_PLACES_MAX`. */
  angleDecimals: number
  slopeFormat: SlopeFormat
}

/** The area and volume format fields a condition sets over its scale's (schema 72). */
export const PDF_QUANTITY_FORMAT_FIELDS = [
  'areaUnit',
  'areaDecimals',
  'volumeUnit',
  'volumeDecimals',
] as const satisfies readonly (keyof PdfMeasureFormat)[]
export type PdfQuantityFormat = Partial<
  Pick<PdfMeasureFormat, (typeof PDF_QUANTITY_FORMAT_FIELDS)[number]>
>

/**
 * Where a scale's ratio came from; points are kept so the Scales dialog can show and redo them.
 * `file`: read from a measure dictionary of an imported PDF; `text` is its `/R` as the file writes
 * it (for example `3.0014 in = 24 ft' in"`), shown in the Scales dialog.
 */
export type PdfCalibrationSource =
  | { kind: 'preset'; presetId: string }
  | { kind: 'file'; text: string }
  | {
      kind: 'points'
      /** Two picked points, page mm. */
      a: Point2
      b: Point2
      /** The typed real length between them, mm (> 0). */
      realMm: number
    }

/** A scale region: a closed, simple outline in page mm, implicitly closed (first point not repeated). */
export interface PdfScaleRegionShape {
  /** Unique on its page (case-insensitive); "Region 1" for a new one. */
  name: string
  /** At least three points. */
  outline: Point2[]
}

export interface PdfCalibration {
  id: string
  pageId: string
  /** `null`: the page scale. */
  region: PdfScaleRegionShape | null
  /** Real mm per paper mm (1/4″ = 1′-0″ → 48), within `PDF_MEASURE.ratioRange`. */
  ratio: number
  source: PdfCalibrationSource
  format: PdfMeasureFormat
  /** Set on a page scale or scale region Auto-setup made (`auto-setup-mark.ts`); absent: by hand. */
  autoSetup?: PdfAutoSetupMark
}

/** A calibration that is a page's page scale. */
export const isPageScale = (calibration: PdfCalibration): boolean => calibration.region === null

/**
 * A measurement's own scale (`ownScale` on a measurement markup): an imported measurement whose
 * scale is neither its page scale nor a region's keeps the scale from the file until it is
 * recalibrated (Recalibrate removes it). It wins over `scaleAt` for that measurement.
 */
export interface PdfOwnScale {
  /** Real mm per paper mm, within `PDF_MEASURE.ratioRange`. */
  ratio: number
  source: PdfCalibrationSource
  format: PdfMeasureFormat
}
