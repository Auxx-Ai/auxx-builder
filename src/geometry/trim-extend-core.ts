/**
 * Pure corner/retain core of Trim/Extend to Corner, shared by walls (`editor/cad-tools.ts`) and
 * sketch segments (`geometry/sketch/trim-extend.ts`). Each pick marks the portion of a segment to
 * KEEP; the corner is the intersection of the two infinite supporting lines; the segment end on the
 * far side of the corner from the pick is the one that moves to the corner. Callers own what moving
 * an end means (junctions and atomic wall validation, or sketch vertices) and their error wording:
 * the core reports refusals as codes instead of throwing.
 */
import { NUMERIC_TOLERANCE_MM } from '../config/tolerances'
import type { Point2 } from './vec2'
import { cross, dot, length, sub } from './vec2'

export interface TrimLine {
  start: Point2
  end: Point2
}

export type TrimCornerRefusal =
  /** |u × v| ≤ tolerance · max(1, |u|, |v|): no unambiguous corner. */
  | 'parallel'
  /** The intersection overflowed (nearly parallel, very long lines). */
  | 'non-finite'

export type TrimCorner = { corner: Point2 } | { refusal: TrimCornerRefusal }

/**
 * Corner of two supporting lines. The parallel predicate is the one wall Trim/Extend always used
 * and `lineIntersection` mirrors: |u × v| ≤ tolerance · max(1, |u|, |v|).
 */
export function trimCorner(
  a: TrimLine,
  b: TrimLine,
  toleranceMm = NUMERIC_TOLERANCE_MM,
): TrimCorner {
  const u = sub(a.end, a.start),
    v = sub(b.end, b.start),
    denominator = cross(u, v)
  if (Math.abs(denominator) <= toleranceMm * Math.max(1, length(u), length(v)))
    return { refusal: 'parallel' }
  const t = cross(sub(b.start, a.start), v) / denominator
  const corner = { x: a.start.x + t * u.x, y: a.start.y + t * u.y }
  if (!Number.isFinite(corner.x) || !Number.isFinite(corner.y)) return { refusal: 'non-finite' }
  return { corner }
}

export type TrimRetainRefusal =
  /** The pick point is not finite. */
  | 'non-finite'
  /** The pick lies beyond the segment's ends (by more than the tolerance). */
  | 'off-segment'
  /** The pick is at the corner, so it does not say which portion to keep. */
  | 'at-corner'

export interface TrimRetained {
  /** The segment end that moves to the corner (the other end is kept). */
  moving: 'start' | 'end'
  /** Segment parameters (0 at start, 1 at end) of the pick and of the corner. */
  picked: number
  meeting: number
}

/**
 * Which end of `segment` moves to `corner`, given a pick on the portion to keep. Checks, in order:
 * finite pick, pick on the segment (within the tolerance beyond either end), pick away from the
 * corner (by more than the tolerance).
 */
export function trimRetained(
  segment: TrimLine,
  point: Point2,
  corner: Point2,
  toleranceMm = NUMERIC_TOLERANCE_MM,
): TrimRetained | { refusal: TrimRetainRefusal } {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return { refusal: 'non-finite' }
  const axis = sub(segment.end, segment.start),
    axisLength = length(axis),
    squared = dot(axis, axis)
  const picked = dot(sub(point, segment.start), axis) / squared
  const meeting = dot(sub(corner, segment.start), axis) / squared
  if (picked < -toleranceMm / axisLength || picked > 1 + toleranceMm / axisLength)
    return { refusal: 'off-segment' }
  if (Math.abs(picked - meeting) * axisLength <= toleranceMm) return { refusal: 'at-corner' }
  return { moving: picked < meeting ? 'end' : 'start', picked, meeting }
}
