/**
 * Shared tolerance predicates. Pure and renderer-free; tolerances come from `config/tolerances`.
 */
import { NUMERIC_TOLERANCE_MM, PARALLEL_TOLERANCE } from '../config/tolerances'
import type { Point2 } from './vec2'
import { cross, length } from './vec2'

export { samePoint } from './vec2'

/**
 * Length-scaled parallel test for two direction vectors in millimeters:
 * |u × v| ≤ tolerance · max(1, |u|, |v|). This is the wall Trim/Extend and sketch line-intersection
 * rule (`lineIntersection` returns null exactly when this holds). With both vectors at least 1 mm
 * long it bounds the perpendicular offset of the shorter vector's tip from the longer vector's line
 * to `toleranceMm`, so long walls need a smaller angle to count as non-parallel than short ones.
 * A vector shorter than 1 mm is scaled as if 1 mm long. Zero vectors are parallel to everything.
 */
export function isParallel(u: Point2, v: Point2, toleranceMm = NUMERIC_TOLERANCE_MM): boolean {
  return Math.abs(cross(u, v)) <= toleranceMm * Math.max(1, length(u), length(v))
}

/**
 * The eight-direction wall rule: `delta` is horizontal, vertical or diagonal within an absolute
 * tolerance, |dx| < tol, |dy| < tol or ||dx| − |dy|| < tol. This is the comparison the saved-format
 * validator and `supportsDirection(…, 'octilinear')` make, so a diagonal built from grid values whose
 * differences round apart by a few ulps (45° walls on an inch grid) is accepted everywhere alike.
 */
export function isOctilinear(delta: Point2, toleranceMm = NUMERIC_TOLERANCE_MM): boolean {
  const x = Math.abs(delta.x),
    y = Math.abs(delta.y)
  return x < toleranceMm || y < toleranceMm || Math.abs(x - y) < toleranceMm
}

/**
 * Whether two angles in radians describe the same line direction, ignoring sense (modulo 180°):
 * |sin(a − b)| ≤ tolerance. This is the joist alignment rule; the same test on vectors is
 * |u × v| ≤ tolerance · |u| · |v|.
 */
export function parallelModulo180(a: number, b: number, tolerance = PARALLEL_TOLERANCE): boolean {
  return Math.abs(Math.sin(a - b)) <= tolerance
}
