/**
 * Markup dash patterns in page mm (they scale with the page, as a PDF's `/BS /D` does), from the
 * shared `PdfLinePattern` names. Export writes them in points (÷ `MM_PER_POINT`).
 */
import type { PdfLinePattern } from '../../../model/sketch'
import { MM_PER_POINT } from '../../../units/paper'

/**
 * `[on, off]` or `[on, off, on, off]` in mm for a line of `lineWidthMm`; null draws solid. The
 * pattern grows with the line width, never below that of a 1 pt line.
 */
export function markupDashMm(
  pattern: PdfLinePattern,
  lineWidthMm: number,
): [number, number] | [number, number, number, number] | null {
  const s = Math.max(lineWidthMm, MM_PER_POINT)
  switch (pattern) {
    case 'dashed':
      return [8 * s, 4 * s]
    case 'hidden':
      return [4 * s, 3 * s]
    case 'dotted':
      return [s, 2 * s]
    case 'dash-dot':
      return [10 * s, 3 * s, s, 3 * s]
    default:
      return null
  }
}
