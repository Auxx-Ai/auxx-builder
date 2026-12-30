/**
 * Where a Length's witness lines start: `a` and `b` moved across the direction by `witnessAMm` and
 * `witnessBMm`, on the axis of `offsetMm`. Pure, page mm.
 */
import { addScaled, perpendicular, type Point2, sub, unit } from '../../geometry/vec2'
import type { PdfMeasureLengthGeometry } from '../model/measurement'

export function lengthWitnessStarts(
  geometry: Pick<PdfMeasureLengthGeometry, 'a' | 'b' | 'witnessAMm' | 'witnessBMm'>,
): { a: Point2; b: Point2 } {
  const { a, b, witnessAMm = 0, witnessBMm = 0 } = geometry
  const u = unit(sub(b, a), 1e-9)
  if (!u) return { a: { ...a }, b: { ...b } }
  const n = perpendicular(u)
  return { a: addScaled(a, n, witnessAMm), b: addScaled(b, n, witnessBMm) }
}
