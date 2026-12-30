/** A segment drawn past its ends along its own line (a modify tool's reference). Pure. */
import type { Point2 } from './vec2'

/**
 * The segment `start`–`end` moved outwards by `reachMm` at both ends along its own line; null for
 * a segment without length (it has no line).
 */
export function extendedSegment(
  start: Point2,
  end: Point2,
  reachMm: number,
): [Point2, Point2] | null {
  const dx = end.x - start.x,
    dy = end.y - start.y,
    length = Math.hypot(dx, dy)
  if (!(length > 0)) return null
  const ux = (dx / length) * reachMm,
    uy = (dy / length) * reachMm
  return [
    { x: start.x - ux, y: start.y - uy },
    { x: end.x + ux, y: end.y + uy },
  ]
}
