/**
 * One calibrated length format for the PDF tools' badges, typed values and bar lengths. Geometry
 * stays in paper mm; what is shown and typed is a real length in the units and precision of the
 * calibration under the point (`scaleAt`), or on an uncalibrated page a paper length in the app's
 * paper units, marked "(paper)" in the tooltip. A badge is resolved at its own point (a segment's
 * badge at the segment's midpoint), so a sketch across two scale regions shows each segment at the
 * scale under it.
 */
import type { Point2 } from '../../geometry/vec2'
import { type DisplayPreferences, defaultUnitFor, formatDisplayLength } from '../../units/display'
import {
  type DesignUnits,
  nearestDesignUnits,
  type ParseLengthResult,
  parseLength,
} from '../../units/length'
import type { PdfDisplayUnits } from '../app/format'
import type { PdfCalibration } from '../model/calibration'
import type { PdfDocument } from '../model/document'
import { formatMeasureLength, measureLengthFormat } from './format'
import { scaleAt } from './scale'

/** The paper units' formats: 0.1 mm, or inches to 1/64″ (the PDF's lengths are paper lengths). */
export const PDF_PAPER_LENGTH_PREFERENCES: Readonly<Record<PdfDisplayUnits, DisplayPreferences>> =
  Object.freeze({
    mm: Object.freeze({ displayUnits: 'metric', metricIncrementMm: 0.1 }),
    in: Object.freeze({ displayUnits: 'imperial', imperialDenominator: 64 }),
  })

/** The tooltip mark of a paper length (an uncalibrated page). */
export const PAPER_LENGTH_HINT = '(paper)'

/** How a length at one point of a page is shown and read. */
export interface PdfLengthScale {
  /** The calibration under the point; `null`: not calibrated (paper lengths). */
  calibration: PdfCalibration | null
  /** Real mm per paper mm (1 without a calibration). */
  ratio: number
  /** The shown format: the calibration's length format, else the paper units'. */
  preferences: DisplayPreferences
  /** The tooltip mark: `(paper)` without a calibration, else null. */
  hint: string | null
  /** A paper length as shown (real mm with a calibration, else the paper mm). */
  shown(paperMm: number): number
  /** A shown length (real mm with a calibration) back to paper mm. */
  paper(shownMm: number): number
  /** A paper length as text (`12′-0″` calibrated, `76.2 mm` on paper). */
  format(paperMm: number): string
  /** Typed text to paper mm; a bare number is in the shown units. */
  parse(text: string): ParseLengthResult
}

/** The length scale of a calibration (or of paper, `null`). */
export function pdfLengthScale(
  calibration: PdfCalibration | null,
  paperUnits: PdfDisplayUnits,
): PdfLengthScale {
  if (!calibration) {
    const preferences = PDF_PAPER_LENGTH_PREFERENCES[paperUnits]
    return {
      calibration: null,
      ratio: 1,
      preferences,
      hint: PAPER_LENGTH_HINT,
      shown: (mm) => mm,
      paper: (mm) => mm,
      format: (mm) => formatDisplayLength(mm, preferences),
      parse: (text) => parseLength(text, defaultUnitFor(preferences)),
    }
  }
  const { ratio, format } = calibration
  const preferences = measureLengthFormat(format)
  return {
    calibration,
    ratio,
    preferences,
    hint: null,
    shown: (mm) => mm * ratio,
    paper: (mm) => mm / ratio,
    format: (mm) => formatMeasureLength(mm * ratio, format),
    parse: (text) => {
      const result = parseLength(text, defaultUnitFor(preferences))
      return result.ok ? { ok: true, millimeters: result.millimeters / ratio } : result
    },
  }
}

/** The length scale under `point` of page `pageId` (`scaleAt`: a region's, else the page's). */
export const pdfLengthScaleAt = (
  document: PdfDocument,
  pageId: string,
  point: Point2,
  paperUnits: PdfDisplayUnits,
): PdfLengthScale => pdfLengthScale(scaleAt(document, pageId, point), paperUnits)

/**
 * The fields of a bar length (`kind: 'length'`) shown in a scale: the value in shown mm, the
 * design units it falls back on and the format it shows and reads in. A typed bar value comes back
 * in shown mm; `scale.paper` turns it into paper mm.
 */
export function pdfLengthBarFormat(
  scale: PdfLengthScale,
  paperMm: number,
): { valueMm: number; units: DesignUnits; preferences: DisplayPreferences } {
  const units = scale.preferences.displayUnits
  return {
    valueMm: scale.shown(paperMm),
    units: nearestDesignUnits(units),
    preferences: scale.preferences,
  }
}
