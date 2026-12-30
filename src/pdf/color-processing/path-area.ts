/**
 * The area a filled path covers, for the background rule of the vector path (`./content-stream`,
 * `PSA-4` item 8): each subpath flattened to a polygon in default user space, clipped to the page
 * box, and the polygons' areas summed (capped at the box's), so a curved or diagonal white shape
 * counts as what it covers rather than as its bounding box. Overlapping subpaths and holes are not
 * told apart: a ring counts as its outer and inner areas together, which is the safe side for a
 * background (a larger white shape is the one that goes).
 */

/** Points `[x0, y0, x1, y1, …]` of one flattened subpath. */
export type FlatPolygon = number[]

/** Segments a cubic Bézier is flattened into (a background is large; the error is small). */
export const CURVE_SEGMENTS = 16

/**
 * The points of the cubic from `(x0, y0)` through controls `(x1, y1)`, `(x2, y2)` to `(x3, y3)`,
 * its start left out, pushed onto `out`.
 */
export function flattenCubic(
  out: FlatPolygon,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x3: number,
  y3: number,
  segments: number = CURVE_SEGMENTS,
): void {
  for (let k = 1; k <= segments; k++) {
    const t = k / segments
    const u = 1 - t
    const a = u * u * u
    const b = 3 * u * u * t
    const c = 3 * u * t * t
    const d = t * t * t
    out.push(a * x0 + b * x1 + c * x2 + d * x3, a * y0 + b * y1 + c * y2 + d * y3)
  }
}

/** The polygon's area (shoelace), positive whatever its winding. */
export function polygonArea(points: FlatPolygon): number {
  const n = points.length >> 1
  if (n < 3) return 0
  let twice = 0
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    twice += points[i * 2] * points[j * 2 + 1] - points[j * 2] * points[i * 2 + 1]
  }
  return Math.abs(twice) / 2
}

/** The polygon clipped to the box `[x0 y0 x1 y1]` (Sutherland–Hodgman; the box may be flipped). */
export function clipPolygonToBox(
  points: FlatPolygon,
  box: readonly [number, number, number, number],
): FlatPolygon {
  const minX = Math.min(box[0], box[2])
  const maxX = Math.max(box[0], box[2])
  const minY = Math.min(box[1], box[3])
  const maxY = Math.max(box[1], box[3])
  // Each edge as a signed distance, inside at 0 or more.
  const edges: ((x: number, y: number) => number)[] = [
    (x) => x - minX,
    (x) => maxX - x,
    (_, y) => y - minY,
    (_, y) => maxY - y,
  ]
  let current = points
  for (const inside of edges) {
    const n = current.length >> 1
    if (n === 0) break
    const next: FlatPolygon = []
    for (let i = 0; i < n; i++) {
      const ax = current[i * 2]
      const ay = current[i * 2 + 1]
      const j = (i + 1) % n
      const bx = current[j * 2]
      const by = current[j * 2 + 1]
      const da = inside(ax, ay)
      const db = inside(bx, by)
      if (da >= 0) next.push(ax, ay)
      if (da >= 0 !== db >= 0) {
        const t = da / (da - db)
        next.push(ax + (bx - ax) * t, ay + (by - ay) * t)
      }
    }
    current = next
  }
  return current
}

/** The area the subpaths cover inside `box`, at most the box's own area. */
export function coveredArea(
  subpaths: readonly FlatPolygon[],
  box: readonly [number, number, number, number],
): number {
  const boxArea = Math.abs((box[2] - box[0]) * (box[3] - box[1]))
  let area = 0
  for (const polygon of subpaths) area += polygonArea(clipPolygonToBox(polygon, box))
  return Math.min(area, boxArea)
}
