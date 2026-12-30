/**
 * The PDF app's paper sizes in its paper units: the conversions and range rule the paper length
 * fields (`paper-length-field.tsx`) share. Values stay as they are saved: paper mm, or points where
 * the record holds points (font sizes, line widths, padding).
 */
import type { MeasurementContext } from '../../ui/measurement-field'
import { formatPaperLength, MM_PER_POINT, type PaperUnits, POINTS_PER_MM } from '../../units/paper'
import type { PdfDisplayUnits } from '../app/format'
import { PDF_PAPER_LENGTH_PREFERENCES } from '../measure/length-scale'

/** Significant digits a size in points keeps after a trip through paper mm (drops float noise). */
const POINT_DIGITS = 12
/** Slack of the range check in paper mm, far below any visible size and above float noise. */
const RANGE_SLACK_MM = 1e-9

/** Paper mm of `pt` points. */
export const pointsToPaperMm = (pt: number): number => pt * MM_PER_POINT

/**
 * Points of `mm` paper mm, as a font size or line width is saved: `12 pt` typed comes back as
 * exactly 12, not 11.999999999999998; `3mm` as 8.50393700787.
 */
export function paperMmToPoints(mm: number): number {
  const pt = Number((mm * POINTS_PER_MM).toPrecision(POINT_DIGITS))
  return pt === 0 ? 0 : pt
}

/**
 * A paper field's range rule (PU12): `min` and `max` in paper mm, applied after parsing, so an
 * out-of-range length stays in the field marked invalid and commits nothing. The message writes
 * the bounds in the field's own units.
 */
export function paperRangeValidator(
  range: { min?: number | undefined; max?: number | undefined },
  units: PaperUnits,
): (mm: number) => string | null {
  const { min, max } = range
  const text = (mm: number) => formatPaperLength(mm, units)
  return (mm) => {
    const below = min !== undefined && mm < min - RANGE_SLACK_MM
    const above = max !== undefined && mm > max + RANGE_SLACK_MM
    if (Number.isFinite(mm) && !below && !above) return null
    if (min !== undefined && max !== undefined)
      return `Enter a size from ${text(min)} to ${text(max)}.`
    if (min !== undefined) return `Enter a size of at least ${text(min)}.`
    if (max !== undefined) return `Enter a size of at most ${text(max)}.`
    return 'Enter a size.'
  }
}

const contexts = new Map<PdfDisplayUnits, MeasurementContext>()

/**
 * The measurement context of a paper size field: the paper units' preferences (inch marks), with
 * no document revision, as the PDF app's plain number fields had none.
 */
export function pdfPaperLengthContext(units: PaperUnits): MeasurementContext {
  const family: PdfDisplayUnits = units === 'in' ? 'in' : 'mm'
  let context = contexts.get(family)
  if (!context) {
    context = {
      preferences: PDF_PAPER_LENGTH_PREFERENCES[family],
      revisionId: '',
      isStale: () => false,
    }
    contexts.set(family, context)
  }
  return context
}
