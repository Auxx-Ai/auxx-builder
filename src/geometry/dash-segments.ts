/**
 * A dashed path cut into visible segments. Path coordinates and dash lengths use the same units.
 */
import type { Point2 } from './vec2'

/**
 * The dashes of `points` (closed: back to the first point) for `pattern` (`[on, off, …]`), as
 * segment pairs `[a, b, a, b, …]` (a dash over a corner is one pair per edge). The pattern restarts at the path's start and runs on across
 * its corners.
 */
export function dashSegments(
  points: readonly Point2[],
  closed: boolean,
  pattern: readonly number[],
): Point2[] {
  const period = pattern.reduce((sum, value) => sum + value, 0)
  if (!(period > 0) || points.length < 2) return []
  const path = closed ? [...points, points[0]] : points
  const out: Point2[] = []
  let index = 0
  let left = pattern[0]
  let on = true
  let dashStart: Point2 | null = path[0]
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i]
    const b = path[i + 1]
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    let at = 0
    while (length - at > left) {
      at += left
      const p = { x: a.x + ((b.x - a.x) * at) / length, y: a.y + ((b.y - a.y) * at) / length }
      if (on && dashStart) out.push(dashStart, p)
      on = !on
      dashStart = on ? p : null
      index = (index + 1) % pattern.length
      left = pattern[index]
    }
    left -= length - at
    // A dash running on past the corner: its piece on this edge ends at the corner.
    if (on && dashStart && length > at) {
      out.push(dashStart, b)
      dashStart = b
    }
  }
  return out
}
