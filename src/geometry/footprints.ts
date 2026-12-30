import { NUMERIC_TOLERANCE_MM } from '../config/editor-policy'
import { distance, pointInPolygon, turn, type Point2 } from './vec2'

/** Rotated rectangle corners, counterclockwise from the local lower-left corner. */
export function boxFootprint(
  center: Point2,
  widthMm: number,
  depthMm: number,
  angle: number,
): Point2[] {
  return [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ].map(([x, y]) => ({
    x: center.x + ((x * widthMm) / 2) * Math.cos(angle) - ((y * depthMm) / 2) * Math.sin(angle),
    y: center.y + ((x * widthMm) / 2) * Math.sin(angle) + ((y * depthMm) / 2) * Math.cos(angle),
  }))
}
/** Offsets of a wall's two faces from its drawn line (see `wallSides`). */
export interface FaceOffsets {
  leftMm: number
  rightMm: number
}

/**
 * Rectangle between the faces `leftMm` left and `rightMm` right of the segment `start → end` (left
 * normal `(-dy, dx)`), butt-capped at both ends: start+left, end+left, end−right, start−right.
 */
export function faceFootprint(start: Point2, end: Point2, offsets: FaceOffsets): Point2[] {
  const dx = end.x - start.x,
    dy = end.y - start.y,
    length = Math.hypot(dx, dy)
  const ux = -dy / length,
    uy = dx / length
  const l = { x: ux * offsets.leftMm, y: uy * offsets.leftMm },
    r = { x: ux * offsets.rightMm, y: uy * offsets.rightMm }
  return [
    { x: start.x + l.x, y: start.y + l.y },
    { x: end.x + l.x, y: end.y + l.y },
    { x: end.x - r.x, y: end.y - r.y },
    { x: start.x - r.x, y: start.y - r.y },
  ]
}

/**
 * Lateral position and width of the wall body between faces `offsets` (the mid-face line, along the
 * left normal from the drawn line): a box of `widthMm` centred `midMm` left of the drawn line.
 */
export function faceBand(offsets: FaceOffsets): { midMm: number; widthMm: number } {
  return {
    midMm: (offsets.leftMm - offsets.rightMm) / 2,
    widthMm: offsets.leftMm + offsets.rightMm,
  }
}

/**
 * Convex polygon SAT; touching boundaries are not volumetric intersections. Penetration up to
 * `NUMERIC_TOLERANCE_MM` counts as touching, so an item snapped flush to a wall face whose center
 * picked up float noise (300.00000000000006) does not read as overlapping it.
 */
export function polygonsOverlap(a: Point2[], b: Point2[]): boolean {
  for (const polygon of [a, b])
    for (let i = 0; i < polygon.length; i++) {
      const p = polygon[i],
        q = polygon[(i + 1) % polygon.length]
      const length = distance(q, p)
      if (length <= 0) continue
      const axis = { x: -(q.y - p.y) / length, y: (q.x - p.x) / length }
      const project = (points: Point2[]) =>
        points.map((point) => point.x * axis.x + point.y * axis.y)
      const pa = project(a),
        pb = project(b)
      if (
        Math.max(...pa) - Math.min(...pb) <= NUMERIC_TOLERANCE_MM ||
        Math.max(...pb) - Math.min(...pa) <= NUMERIC_TOLERANCE_MM
      )
        return false
    }
  return true
}

/**
 * How far two footprints penetrate each other (mm): the smallest overlap of their projections on
 * the edge normals `polygonsOverlap` tests, i.e. the shortest push along those axes that separates
 * them. 0 exactly where `polygonsOverlap` is false (apart, or touching within
 * `NUMERIC_TOLERANCE_MM`). A penetration depth only for convex polygons: for any other footprint
 * the edge normals do not bound the overlap, so check convexity before reading it as one.
 */
export function polygonsOverlapDepth(a: Point2[], b: Point2[]): number {
  let depth = Infinity
  for (const polygon of [a, b])
    for (let i = 0; i < polygon.length; i++) {
      const p = polygon[i],
        q = polygon[(i + 1) % polygon.length]
      const length = distance(q, p)
      if (length <= 0) continue
      const axis = { x: -(q.y - p.y) / length, y: (q.x - p.x) / length }
      const project = (points: Point2[]) =>
        points.map((point) => point.x * axis.x + point.y * axis.y)
      const pa = project(a),
        pb = project(b)
      const overlap = Math.min(Math.max(...pa) - Math.min(...pb), Math.max(...pb) - Math.min(...pa))
      if (overlap <= NUMERIC_TOLERANCE_MM) return 0
      if (overlap < depth) depth = overlap
    }
  return depth
}

/** General simple-polygon crossing, including concave structure zones. */
export function polygonsIntersect(a: Point2[], b: Point2[]): boolean {
  const inside = (p: Point2, polygon: Point2[]) => {
    for (let i = 0; i < polygon.length; i++) {
      const u = polygon[i],
        v = polygon[(i + 1) % polygon.length]
      if (
        Math.abs(turn(u, v, p)) < 1e-7 &&
        p.x >= Math.min(u.x, v.x) - NUMERIC_TOLERANCE_MM &&
        p.x <= Math.max(u.x, v.x) + NUMERIC_TOLERANCE_MM &&
        p.y >= Math.min(u.y, v.y) - NUMERIC_TOLERANCE_MM &&
        p.y <= Math.max(u.y, v.y) + NUMERIC_TOLERANCE_MM
      )
        return true
    }
    return pointInPolygon(p, polygon)
  }
  for (let i = 0; i < a.length; i++)
    for (let j = 0; j < b.length; j++) {
      const u = a[i],
        v = a[(i + 1) % a.length],
        p = b[j],
        q = b[(j + 1) % b.length]
      if (turn(u, v, p) * turn(u, v, q) < 0 && turn(p, q, u) * turn(p, q, v) < 0) return true
    }
  return a.some((p) => inside(p, b)) || b.some((p) => inside(p, a))
}

/**
 * A filled region as one ring for `polygonCoveredByUnion`, which pairs the crossings of a ring's
 * edges even-odd along each cut: the shell, then every hole joined to the first shell vertex by a
 * bridge walked out and back. The doubled bridge adds two equal crossings, which cancel, so the
 * ring fills the shell except its holes wherever the bridge runs. A region without holes is its
 * shell, unchanged. Not a simple polygon: use it only for coverage.
 */
export function regionCoverageRing(region: { shell: Point2[]; holes: Point2[][] }): Point2[] {
  if (!region.holes.length) return region.shell
  const anchor = region.shell[0]
  return [...region.shell, ...region.holes.flatMap((hole) => [anchor, ...hole, hole[0]])]
}

/** Exact linear-edge slab coverage: union may span multiple concave zones. */
export function polygonCoveredByUnion(target: Point2[], zones: Point2[][]): boolean {
  if (!zones.length) return false
  const polygons = [target, ...zones]
  const edges = polygons.flatMap((polygon) =>
    polygon.map((start, index) => ({ start, end: polygon[(index + 1) % polygon.length] })),
  )
  const xs = polygons.flatMap((polygon) => polygon.map((p) => p.x))
  for (let i = 0; i < edges.length; i++)
    for (let j = i + 1; j < edges.length; j++) {
      const a = edges[i],
        b = edges[j],
        rx = a.end.x - a.start.x,
        ry = a.end.y - a.start.y,
        sx = b.end.x - b.start.x,
        sy = b.end.y - b.start.y,
        den = rx * sy - ry * sx
      if (den === 0) continue
      const dx = b.start.x - a.start.x,
        dy = b.start.y - a.start.y,
        t = (dx * sy - dy * sx) / den,
        u = (dx * ry - dy * rx) / den
      if (t > 0 && t < 1 && u > 0 && u < 1) xs.push(a.start.x + t * rx)
    }
  const cuts = [...new Set(xs)].sort((a, b) => a - b)
  const intervals = (polygon: Point2[], x: number): [number, number][] => {
    const ys: number[] = []
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i],
        b = polygon[(i + 1) % polygon.length]
      if ((a.x < x && b.x > x) || (b.x < x && a.x > x))
        ys.push(a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x))
    }
    ys.sort((a, b) => a - b)
    const result: [number, number][] = []
    for (let i = 1; i < ys.length; i += 2) result.push([ys[i - 1], ys[i]])
    return result
  }
  for (let i = 1; i < cuts.length; i++) {
    if (cuts[i] - cuts[i - 1] <= NUMERIC_TOLERANCE_MM) continue
    const x = (cuts[i] + cuts[i - 1]) / 2,
      required = intervals(target, x),
      available = zones.flatMap((zone) => intervals(zone, x)).sort((a, b) => a[0] - b[0])
    for (const [bottom, top] of required) {
      let covered = bottom
      for (const [start, end] of available) {
        if (start > covered + NUMERIC_TOLERANCE_MM) break
        if (end > covered) covered = end
        if (covered >= top - NUMERIC_TOLERANCE_MM) break
      }
      if (covered < top - NUMERIC_TOLERANCE_MM) return false
    }
  }
  return true
}
