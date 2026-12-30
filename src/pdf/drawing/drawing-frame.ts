/**
 * The frame a drawing is read in (improvement plan IM-6 part B): a view's scale, its rotation on the
 * sheet and an origin, turning page millimetres into real millimetres through `pageToReal` of
 * `./views.ts` (the one conversion, shared with `to_real`). The readers take it as plain values:
 * the scale comes from the caller (an explicit scale, the view's, the page calibration or the
 * scale text).
 */
import type { Point2 } from '../../geometry/vec2'
import { pageToReal } from './views'

/** A view's frame on the page. */
export interface DrawingFrame {
  /** Real mm per paper mm, or null when the scale is unknown (results in paper only). */
  ratio: number | null
  /** How far the drawing is turned on the sheet, degrees counterclockwise. */
  rotation: number
  /** The page point (page mm) that reads 0, 0. */
  origin: Point2
}

/** A page point in real millimetres in `frame`, or null without a scale. */
export function toReal(frame: DrawingFrame, p: Point2): Point2 | null {
  if (frame.ratio === null) return null
  const { origin } = frame
  const boxMm = { minX: origin.x, minY: origin.y, maxX: origin.x, maxY: origin.y }
  return pageToReal({ boxMm, rotation: frame.rotation, ratio: frame.ratio }, p, origin)
}

/** The median of the values (NaN for none). */
export function median(values: readonly number[]): number {
  if (values.length === 0) return Number.NaN
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}
