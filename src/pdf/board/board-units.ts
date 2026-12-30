/**
 * Board lengths in display units (board annotations plan): a board stores board mm and page mm, and
 * shows every length (strip edge labels, export and clip-plan margins, the Inspector) in the
 * project's units (BA11; millimetres outside a project). One formatter so they all read alike.
 */
import { MM_PER_INCH } from '../../units/length'
import { formatPdfLength, type PdfDisplayUnits } from '../app/format'

/** A length of `mm` millimetres as a board shows it: "123.4 mm" or "4.86 in". */
export function formatBoardLength(mm: number, units: PdfDisplayUnits): string {
  return formatPdfLength(mm, units)
}

/** A length of `mm` millimetres as a number in `units` (a field's value). */
export const boardLengthInUnits = (mm: number, units: PdfDisplayUnits): number =>
  units === 'in' ? mm / MM_PER_INCH : mm

/** A field's `value` in `units` as millimetres. */
export const boardLengthFromUnits = (value: number, units: PdfDisplayUnits): number =>
  units === 'in' ? value * MM_PER_INCH : value
