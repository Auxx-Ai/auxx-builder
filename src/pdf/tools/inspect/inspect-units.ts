/** Inspect's lengths and areas, in the frame's units, written as a drawing writes them. */
import { formatArea } from '../../../units/area'
import { formatLength, MM_PER_INCH } from '../../../units/length'
import type { PdfDisplayUnits } from '../../app/format'
import { gridInchDenominator, gridMetricIncrementMm } from '../../measure/coordinate-grid'

/** Below this a drawing gives inches alone: a 24″ column, an 8″ wall. */
const INCHES_BELOW_MM = 48 * MM_PER_INCH
const SIXTEENTHS = 16

const greatestDivisor = (a: number, b: number): number => (b ? greatestDivisor(b, a % b) : a)

function inchesText(mm: number) {
  const sixteenths = Math.round((mm / MM_PER_INCH) * SIXTEENTHS)
  const whole = Math.floor(sixteenths / SIXTEENTHS)
  const part = sixteenths % SIXTEENTHS
  if (!part) return `${whole}″`
  const divisor = greatestDivisor(part, SIXTEENTHS)
  const fraction = `${part / divisor}/${SIXTEENTHS / divisor}`
  return whole ? `${whole} ${fraction}″` : `${fraction}″`
}

export function inspectLengthText(mm: number, units: PdfDisplayUnits) {
  if (units === 'mm') return formatLength(mm, 'metric')
  return Math.abs(mm) < INCHES_BELOW_MM
    ? inchesText(mm)
    : formatLength(mm, 'imperial', { imperialDenominator: SIXTEENTHS, notation: 'marks' })
}

export const inspectAreaText = (mm2: number, units: PdfDisplayUnits) =>
  units === 'mm' ? formatArea(mm2, 'm2', 2) : formatArea(mm2, 'ft2', 0)

/** A drawn real length at the rounding a page's print grid supports, in the frame's units. */
export function inspectDrawnLengthMm(
  mm: number,
  gridPaperMm: number,
  ratio: number,
  units: PdfDisplayUnits,
) {
  const step =
    units === 'mm'
      ? gridMetricIncrementMm(gridPaperMm, ratio)
      : MM_PER_INCH / gridInchDenominator(gridPaperMm, ratio)
  return Math.round(mm / step) * step
}
