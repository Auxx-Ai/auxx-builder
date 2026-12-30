/**
 * Line-end shapes (PDF `/LE`) at the end of a line, arrow, polyline or callout leader. A set size
 * (paper mm, ES6) is drawn as it is; Auto (none set) follows the line width
 * (`MARKUP_GEOMETRY.lineEndWidths`, at least `lineEndMinMm`). The size is the arrow's length;
 * circle, square and diamond are that wide, the slash that long. A closed shape (closed arrow,
 * circle, square, diamond) is filled with the markup's fill colour, or its stroke colour when it
 * has none, and outlined with the stroke; open shapes are strokes only.
 */
import type { Point2 } from '../../../geometry/vec2'
import type { PdfLineEnd } from '../../model/markup'
import { MARKUP_GEOMETRY } from './policy'

export interface LineEndShape {
  /** The outline: open for `open` and `slash`, closed (no repeated first point) otherwise. */
  points: Point2[]
  closed: boolean
  /** Closed shapes are filled (see the module comment). */
  filled: boolean
}

/**
 * A line end's overall size: `sizeMm` when set (ES1: no longer following the line width), else
 * Auto for a line of `lineWidthMm`. A set size is drawn as saved; validation keeps it in range.
 */
export function lineEndSizeMm(lineWidthMm: number, sizeMm?: number | null): number {
  if (typeof sizeMm === 'number' && sizeMm > 0) return sizeMm
  return Math.max(MARKUP_GEOMETRY.lineEndMinMm, MARKUP_GEOMETRY.lineEndWidths * lineWidthMm)
}

/**
 * How far back from the tip a line stops under `end` (ES12): a closed arrow's base, so a line wider
 * than the arrow cannot poke past its point; 0 for every other shape (the line runs to the tip,
 * under a centred circle, square or diamond as before). Not clamped to the segment (ES11): a caller
 * drops a stroke whose ends cross.
 */
export function lineEndSetbackMm(
  end: PdfLineEnd,
  lineWidthMm: number,
  sizeMm?: number | null,
): number {
  return end === 'closed' ? lineEndSizeMm(lineWidthMm, sizeMm) : 0
}

/**
 * The shape of `end` at `tip`, for a line arriving from `from` (the previous point). Null for
 * `none` or a zero-length last segment.
 */
export function lineEndShape(
  end: PdfLineEnd,
  tip: Point2,
  from: Point2,
  lineWidthMm: number,
  /** A set size, paper mm; absent or null: Auto (`lineEndSizeMm`). */
  sizeMm?: number | null,
): LineEndShape | null {
  if (end === 'none') return null
  const length = Math.hypot(tip.x - from.x, tip.y - from.y)
  if (!(length > 0)) return null
  // Local frame: u along the line toward the tip, v to its left.
  const u = { x: (tip.x - from.x) / length, y: (tip.y - from.y) / length }
  const v = { x: -u.y, y: u.x }
  const at = (along: number, side: number): Point2 => ({
    x: tip.x + u.x * along + v.x * side,
    y: tip.y + u.y * along + v.y * side,
  })
  const size = lineEndSizeMm(lineWidthMm, sizeMm)
  const half = size / 2
  switch (end) {
    case 'open':
    case 'closed': {
      const spread = size * Math.tan((MARKUP_GEOMETRY.arrowHalfAngleDeg * Math.PI) / 180)
      const points = [at(-size, spread), at(0, 0), at(-size, -spread)]
      return end === 'open'
        ? { points, closed: false, filled: false }
        : { points, closed: true, filled: true }
    }
    case 'circle': {
      const n = 24
      const points: Point2[] = []
      for (let i = 0; i < n; i++) {
        const t = (2 * Math.PI * i) / n
        points.push(at(half * Math.cos(t), half * Math.sin(t)))
      }
      return { points, closed: true, filled: true }
    }
    case 'square':
      return {
        points: [at(-half, -half), at(half, -half), at(half, half), at(-half, half)],
        closed: true,
        filled: true,
      }
    case 'diamond':
      return {
        points: [at(-half, 0), at(0, -half), at(half, 0), at(0, half)],
        closed: true,
        filled: true,
      }
    case 'slash': {
      const lean = (MARKUP_GEOMETRY.slashLeanDeg * Math.PI) / 180
      const dx = half * Math.sin(lean)
      const dy = half * Math.cos(lean)
      return { points: [at(-dx, -dy), at(dx, dy)], closed: false, filled: false }
    }
  }
}
