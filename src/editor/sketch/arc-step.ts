/**
 * The last step of an arc drawn start, end, then a third point: the bulge of the arc from `start`
 * to `end` that the third point (or a typed radius or height) gives. Shared by the sketch Arc tool
 * (`arc-tool.ts`) and the line drawing tool's Arc segments (railings, `src/app/tools/line-drawing.ts`),
 * so both build arcs the same way. Moved out of `arc-tool.ts` (railings `RL-2`). Pure.
 */
import { NUMERIC_TOLERANCE_MM as EPS } from '../../config/editor-policy'
import { arcWithRadius, bulgeThroughPoint } from '../../geometry/sketch'
import { cross, distance, sub, type Point2 } from '../../geometry/vec2'
import { SHORT_RADIUS_MESSAGE, STRAIGHT_ARC_MESSAGE } from './curve-tool-common'

/** How the last step bends the arc: through the picked point, or by its height off the chord. */
export type ArcThirdStep = 'through' | 'height'

/** The values typed in the last step (a typed height wins over a radius). */
export interface ArcStepTyped {
  radiusMm?: number
  heightMm?: number
}

/**
 * The bulge of the arc from `start` to `end` for the last step: through `through` (or, for
 * `third: 'height'`, as high off the chord as `through` is), or with the typed height or radius on
 * `through`'s side of the chord (a typed height wins). An error message when no arc exists (the
 * point on the chord's line, a radius below half the chord). A bulge above 1 (more than a half
 * circle) is returned as it is: `arcSegments` splits it into two saved segments.
 */
export function arcStepBulge(
  start: Point2,
  end: Point2,
  through: Point2,
  typed: ArcStepTyped,
  third: ArcThirdStep = 'through',
): { bulge: number } | { error: string } {
  const { radiusMm, heightMm } = typed
  const chord = distance(start, end)
  if (heightMm !== undefined) {
    if (!(heightMm > EPS) || chord <= EPS) return { error: STRAIGHT_ARC_MESSAGE }
    // bulge = tan(sweep / 4) = sagitta / half chord; positive bulges to the right of start → end.
    const right = cross(sub(end, start), sub(through, start)) < 0
    return { bulge: ((right ? 1 : -1) * 2 * heightMm) / chord }
  }
  if (radiusMm !== undefined) {
    // A positive bulge bulges to the right of start → end: the cursor's side decides.
    const right = cross(sub(end, start), sub(through, start)) < 0
    const curve = arcWithRadius(start, end, radiusMm, right ? 1 : -1)
    return curve?.kind === 'arc' ? { bulge: curve.bulge } : { error: SHORT_RADIUS_MESSAGE }
  }
  if (third === 'height') {
    // The signed height of `through` off the chord, right of start → end positive.
    const height = chord > EPS ? -cross(sub(end, start), sub(through, start)) / chord : 0
    return Math.abs(height) > EPS
      ? { bulge: (2 * height) / chord }
      : { error: STRAIGHT_ARC_MESSAGE }
  }
  const bulge = bulgeThroughPoint(start, end, through)
  return bulge && Number.isFinite(bulge) ? { bulge } : { error: STRAIGHT_ARC_MESSAGE }
}
