/**
 * Offset's (OF) step math, shared by the editor tool (`src/app/tools/offset.ts`; its pure part
 * is `./tools/offset-tool.ts`) and the sketch sessions' Offset (`../sketch/modify-tools`): the distance
 * and side one placement uses, and the zero-distance check. Both sides pick their own segment and
 * cursor point; this module only turns them into a distance and a side.
 */
import { NUMERIC_TOLERANCE_MM as EPS } from '../../config/editor-policy'
import { arcGeometry, curveSideOf, pointLineDistance, sideOf } from '../../geometry/sketch'
import type { Point2 } from '../../geometry/vec2'
import type { SketchCurve } from '../../model/sketch'
import type { OffsetOptions } from './tools/offset-options'

/** Whether an offset of `distanceMm` places (false for zero, negative and NaN). */
export const offsetDistanceAllowed = (distanceMm: number): boolean => distanceMm > EPS

/**
 * The distance and side of one placement at `point` from the picked segment.
 *
 * - Numerical (the hover step, `graphical` false): the set distance, or `typedMm`.
 * - Graphical (the second step): `typedMm`, else the set distance when the Distance field was
 *   edited (`options.typed`), else the perpendicular distance from the segment's line to `point`.
 *
 * The side is the side of the segment `point` lies on (1 left of its direction, −1 right). In the
 * hover step the cursor is on the drawn body, so there it is the side of the body's middle: a
 * segment along a face would leave the whole body, and so every hover, on one side.
 * `typedMm` is the distance typed on the canvas (the sketch sessions' badge); absent, the options
 * alone decide.
 */
/** The picked segment of an Offset; `curve` when it is curved (sketch curves). */
export interface OffsetSegment {
  start: Point2
  end: Point2
  curve?: SketchCurve
  /**
   * Where the middle of the drawn body lies from the segment, signed along its left normal (a wall
   * whose location line is a face); absent: on the segment.
   */
  bodyMiddleMm?: number
}

/**
 * The distance from `point` to the segment's line, or for an arc to its circle (an offset arc is
 * concentric, so that is the distance a placement through `point` needs).
 */
function placementDistance(segment: OffsetSegment, point: Point2): number {
  const arc =
    segment.curve?.kind === 'arc'
      ? arcGeometry(segment.start, segment.end, segment.curve.bulge)
      : null
  if (!arc) return pointLineDistance(point, segment.start, segment.end)
  return Math.abs(Math.hypot(point.x - arc.center.x, point.y - arc.center.y) - arc.radius)
}

export function offsetPlacement(
  segment: OffsetSegment,
  point: Point2,
  options: Pick<OffsetOptions, 'distanceMm' | 'typed'>,
  graphical: boolean,
  typedMm?: number,
): { distanceMm: number; side: 1 | -1 } {
  const distanceMm = graphical
    ? (typedMm ?? (options.typed ? options.distanceMm : placementDistance(segment, point)))
    : (typedMm ?? options.distanceMm)
  const side = segment.curve
    ? curveSideOf(segment, point)
    : sideOf(segment.start, segment.end, point)
  if (graphical || !segment.bodyMiddleMm) return { distanceMm, side }
  const fromMiddleMm = side * placementDistance(segment, point) - segment.bodyMiddleMm
  return { distanceMm, side: fromMiddleMm < 0 ? -1 : 1 }
}
