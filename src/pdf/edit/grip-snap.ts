/**
 * Snapping of the move and rotate grips of a markup and of a markup group. Pure: the grip sets pass
 * the raw grip point and the tab's point snap.
 *
 * - **Move grip:** the body drag's rule (`pdfSnapMovingPoints`) over the markup's own snap points,
 *   or the corners and center of a group's box; the grip's own point (the center) first on a tie.
 * - **Rotate grip:** the direction from the center snaps as Rotate's ray does (`pdfSnapRay`):
 *   through a snapped point, parallel to a segment, else on the Rotate increments measured from
 *   straight up, where the grip stands at no turn.
 */
import { distance, type Point2 } from '../../geometry/vec2'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import {
  capMovingPoints,
  extentMovingPoints,
  type PdfMovingPoint,
  type PdfMovingSnapResult,
  type PdfPointMovingQuery,
  type PdfPointSnap,
  type PdfPointSnapQuery,
  type PdfRaySnapResult,
} from '../snap/provider'
import { groupExtent } from './group-grips'
import { markupBox } from './grips'

/** The direction a rotate grip stands in at no turn: straight up from the center. */
export const ROTATE_GRIP_REFERENCE: Point2 = Object.freeze({ x: 0, y: 1 })

const nearestFirst = (points: PdfMovingPoint[], to: Point2): PdfMovingPoint[] =>
  points.sort((a, b) => distance(a.point, to) - distance(b.point, to))

/**
 * The points the move grip of a box markup moves by: its own snap points (capped), the center
 * first. Leader tips are left out: they stay on what they point at when the box moves.
 */
export function markupMoveGripPoints(
  document: PdfDocument,
  markup: PdfMarkup,
  snap: Pick<PdfPointSnap, 'ownPoints'>,
): PdfMovingPoint[] {
  const box = markupBox(markup)
  if (!box) return []
  const own = snap
    .ownPoints(document, markup)
    .filter((point) => !/:tip-[a-z]+-\d+$/.test(point.key))
  return nearestFirst(capMovingPoints(own), box.center)
}

/** The points a group's move grip moves by: the center of its box, then its corners. */
export function groupMoveGripPoints(markups: readonly PdfMarkup[]): PdfMovingPoint[] {
  const extent = groupExtent(markups)
  return extent ? nearestFirst(extentMovingPoints(extent), extent.center) : []
}

/**
 * A move grip standing at `grip` dragged to `raw`: the grip's point after the snapped travel, with
 * the move's result for the marks.
 */
export function snapMoveGrip(
  snap: Pick<PdfPointSnap, 'moving'>,
  query: PdfPointMovingQuery,
  points: readonly PdfMovingPoint[],
  grip: Point2,
  raw: Point2,
): { point: Point2; moved: PdfMovingSnapResult } {
  const moved = snap.moving(query, points, { x: raw.x - grip.x, y: raw.y - grip.y })
  return { point: { x: grip.x + moved.delta.x, y: grip.y + moved.delta.y }, moved }
}

/**
 * A rotate grip about `center` dragged to the query's cursor: the point at the cursor's distance
 * along the snapped ray (the cursor itself when the ray is free), with the ray for the marks.
 */
export function snapRotateGrip(
  snap: Pick<PdfPointSnap, 'ray'>,
  query: PdfPointSnapQuery,
  center: Point2,
): { point: Point2; ray: PdfRaySnapResult } {
  const ray = snap.ray(query, center, ROTATE_GRIP_REFERENCE)
  if (!ray.direction || ray.kind === 'free') return { point: query.point, ray }
  const reach = distance(query.point, center)
  return {
    point: { x: center.x + ray.direction.x * reach, y: center.y + ray.direction.y * reach },
    ray,
  }
}
