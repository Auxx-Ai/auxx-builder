/** Convex hull shared by the wall joins (and, as a follow-up, the selection outlines). Pure. */
import type { Point2 } from './vec2'
import { turn } from './vec2'

/** Monotone-chain hull; collinear points are dropped. */
export function convexHull(input: readonly Point2[]): Point2[] {
  const points = [...input].sort((a, b) => a.x - b.x || a.y - b.y)
  const lower: Point2[] = [],
    upper: Point2[] = []
  for (const p of points) {
    while (lower.length >= 2 && turn(lower.at(-2)!, lower.at(-1)!, p) <= 0) lower.pop()
    lower.push(p)
  }
  for (const p of [...points].reverse()) {
    while (upper.length >= 2 && turn(upper.at(-2)!, upper.at(-1)!, p) <= 0) upper.pop()
    upper.push(p)
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)]
}
