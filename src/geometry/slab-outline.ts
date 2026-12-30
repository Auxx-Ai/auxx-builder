/** A slab's outline with its overhangs, read by `slab-surface.ts`. */
import { EPS } from './slab-plan-polygons'
import { addScaled, distance, dot, lineIntersection, perpendicular, sub, type Point2 } from './vec2'

/**
 * The counterclockwise `loop` with the line of every edge `j` moved outward by `overhangs[j]` and
 * neighbours intersected again: the corners, each with the edge of `loop` it starts (-1 for the step
 * between two edges on one line with different overhangs). An edge its neighbours close over (a
 * short chamfer moved out past the corner they meet in) is left out.
 */
export function expandedOutline(
  loop: readonly Point2[],
  directions: readonly (Point2 | null)[],
  overhangs: readonly number[],
): { point: Point2; edge: number }[] {
  const n = loop.length
  let edges = directions.flatMap((direction, j) => (direction ? [j] : []))
  for (;;) {
    const corners = edges.map((j, k): Point2[] => {
      const i = edges[(k + edges.length - 1) % edges.length],
        before = directions[i] as Point2,
        after = directions[j] as Point2
      const onBefore = addScaled(loop[(i + 1) % n], perpendicular(before), -overhangs[i]),
        onAfter = addScaled(loop[j], perpendicular(after), -overhangs[j])
      const hit = lineIntersection(
        onBefore,
        addScaled(onBefore, before, 1),
        onAfter,
        addScaled(onAfter, after, 1),
      )
      if (hit) return [hit.point]
      return distance(onBefore, onAfter) <= EPS ? [onBefore] : [onBefore, onAfter]
    })
    // The edge that runs backwards the most goes first; the others may be whole without it.
    let gone = -1,
      least = -EPS
    edges.forEach((j, k) => {
      const run = sub(corners[(k + 1) % edges.length][0], corners[k][corners[k].length - 1])
      const along = dot(run, directions[j] as Point2)
      if (along < least) {
        least = along
        gone = k
      }
    })
    if (gone < 0 || edges.length <= 3)
      return corners.flatMap((points, k) =>
        points.map((point, at) => ({ point, edge: at === points.length - 1 ? edges[k] : -1 })),
      )
    edges = edges.filter((_, k) => k !== gone)
  }
}
