/**
 * Pure polygon helpers for validating scale regions and measurement loops: flattening bulged
 * chains, simple-polygon and overlap tests, containment. Page mm; a polygon is a closed loop whose
 * first point is not repeated. `EPSILON_MM` decides touching: polygons that only share edges or
 * corners do not overlap.
 */
import type { Point2 } from '../../geometry/vec2'
import type { PdfMeasureVertex } from './measurement'

/** Distances below this count as zero, mm. */
export const POLYGON_EPSILON_MM = 1e-6
/** Segments one bulged arc is flattened into, for validation only. */
const ARC_SEGMENTS = 16

const sub = (a: Point2, b: Point2): Point2 => ({ x: a.x - b.x, y: a.y - b.y })
const cross = (a: Point2, b: Point2): number => a.x * b.y - a.y * b.x
const orient = (a: Point2, b: Point2, c: Point2): number => cross(sub(b, a), sub(c, a))
const length = (a: Point2, b: Point2): number => Math.hypot(b.x - a.x, b.y - a.y)

/**
 * The points of a chain or loop with each bulged segment replaced by `ARC_SEGMENTS` chords (the arc
 * from a vertex to the next, `bulge = tan(sweep / 4)`, positive counterclockwise).
 */
export function flattenVertices(vertices: readonly PdfMeasureVertex[], closed: boolean): Point2[] {
  const out: Point2[] = []
  const count = vertices.length
  for (let i = 0; i < count; i++) {
    const a = vertices[i]
    out.push({ x: a.x, y: a.y })
    const last = i === count - 1
    if (last && !closed) break
    const b = vertices[(i + 1) % count]
    const bulge = a.bulge ?? 0
    if (!bulge) continue
    const chord = length(a, b)
    if (chord <= POLYGON_EPSILON_MM) continue
    const sweep = 4 * Math.atan(bulge)
    // Center: from the chord's midpoint along its left normal by (chord / 2) / tan(sweep / 2).
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const normal = { x: -(b.y - a.y) / chord, y: (b.x - a.x) / chord }
    const h = chord / 2 / Math.tan(sweep / 2)
    const center = { x: mid.x + normal.x * h, y: mid.y + normal.y * h }
    const radius = Math.hypot(a.x - center.x, a.y - center.y)
    const start = Math.atan2(a.y - center.y, a.x - center.x)
    for (let k = 1; k < ARC_SEGMENTS; k++) {
      const t = start + (sweep * k) / ARC_SEGMENTS
      out.push({ x: center.x + radius * Math.cos(t), y: center.y + radius * Math.sin(t) })
    }
  }
  return out
}

/**
 * The private annotation key Export writes beside `/Vertices` when a chain has arcs (PSM gap C):
 * one bulge per saved vertex (0 for a straight segment), in the saved convention, so Import can
 * read the arcs back from the chords of `/Vertices`. Other readers ignore it.
 */
export const ARC_BULGES_KEY = 'AuxxBulges'

/** The bulges `ARC_BULGES_KEY` holds for `vertices`, or null when every segment is straight. */
export function savedBulges(vertices: readonly PdfMeasureVertex[]): number[] | null {
  const bulges = vertices.map((vertex) => vertex.bulge ?? 0)
  return bulges.some((bulge) => bulge !== 0) ? bulges : null
}

/** `{ AuxxBulges: [...] }` for an annotation dictionary when the chain has arcs, else `{}`. */
export function arcBulges(vertices: readonly PdfMeasureVertex[]): { AuxxBulges?: number[] } {
  const bulges = savedBulges(vertices)
  return bulges ? { [ARC_BULGES_KEY]: bulges } : {}
}

/** How far a chord point read back may lie from the arc it came from, mm. */
const RECOVER_TOLERANCE_MM = 0.01

/**
 * The saved vertices behind `points` (the chords `flattenVertices` wrote) and their `bulges`, or
 * null when they do not match (another application changed the vertices, or the bulges are not
 * ours): each arc's chord points are dropped and its bulge put back on its first vertex, and the
 * result must flatten to `points` again.
 */
export function recoveredVertices(
  points: readonly Point2[],
  bulges: readonly number[],
  closed: boolean,
): PdfMeasureVertex[] | null {
  if (!bulges.length || !bulges.every(Number.isFinite)) return null
  if (!closed && bulges.at(-1) !== 0) return null
  const out: PdfMeasureVertex[] = []
  let at = 0
  for (const bulge of bulges) {
    const point = points[at]
    if (!point) return null
    out.push(bulge ? { x: point.x, y: point.y, bulge } : { x: point.x, y: point.y })
    at += bulge ? ARC_SEGMENTS : 1
  }
  if (at !== points.length) return null
  const again = flattenVertices(out, closed)
  if (again.length !== points.length) return null
  return again.every((p, index) => length(p, points[index]) <= RECOVER_TOLERANCE_MM) ? out : null
}

/** The circular arc a bulged chain segment a → b makes (DXF bulge: `tan(sweep / 4)`). */
export function bulgeArc(a: Point2, b: Point2, bulge: number) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const chord = Math.hypot(dx, dy)
  const sweep = 4 * Math.atan(bulge)
  // The center lies on the chord's bisector, to the left of a → b for a counterclockwise bulge.
  const h = (chord / 2) * ((1 - bulge * bulge) / (2 * bulge))
  const center = { x: (a.x + b.x) / 2 - (dy / chord) * h, y: (a.y + b.y) / 2 + (dx / chord) * h }
  const radiusMm = Math.hypot(a.x - center.x, a.y - center.y)
  return { center, radiusMm, startAngle: Math.atan2(a.y - center.y, a.x - center.x), sweep }
}

/** Twice the signed area (counterclockwise positive). */
export function signedArea2(points: readonly Point2[]): number {
  let sum = 0
  for (let i = 0; i < points.length; i++) sum += cross(points[i], points[(i + 1) % points.length])
  return sum
}

const onSegment = (p: Point2, a: Point2, b: Point2): boolean =>
  Math.abs(orient(a, b, p)) <= POLYGON_EPSILON_MM * Math.max(1, length(a, b)) &&
  p.x >= Math.min(a.x, b.x) - POLYGON_EPSILON_MM &&
  p.x <= Math.max(a.x, b.x) + POLYGON_EPSILON_MM &&
  p.y >= Math.min(a.y, b.y) - POLYGON_EPSILON_MM &&
  p.y <= Math.max(a.y, b.y) + POLYGON_EPSILON_MM

/** Whether segments ab and cd share any point (touching included). */
function segmentsTouch(a: Point2, b: Point2, c: Point2, d: Point2): boolean {
  const o1 = orient(a, b, c)
  const o2 = orient(a, b, d)
  const o3 = orient(c, d, a)
  const o4 = orient(c, d, b)
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0)))
    return true
  return onSegment(c, a, b) || onSegment(d, a, b) || onSegment(a, c, d) || onSegment(b, c, d)
}

/** Whether segments ab and cd cross at a point inside both (not at an end, not collinear). */
function segmentsCrossProperly(a: Point2, b: Point2, c: Point2, d: Point2): boolean {
  const scale = Math.max(1, length(a, b), length(c, d))
  const eps = POLYGON_EPSILON_MM * scale
  const o1 = orient(a, b, c)
  const o2 = orient(a, b, d)
  const o3 = orient(c, d, a)
  const o4 = orient(c, d, b)
  return (
    ((o1 > eps && o2 < -eps) || (o1 < -eps && o2 > eps)) &&
    ((o3 > eps && o4 < -eps) || (o3 < -eps && o4 > eps))
  )
}

/**
 * A simple polygon: at least three points, finite, no zero-length edge, a nonzero area, and no two
 * edges meeting except neighbors at their shared corner.
 */
export function isSimplePolygon(points: readonly Point2[]): boolean {
  const n = points.length
  if (n < 3 || !points.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))) return false
  for (let i = 0; i < n; i++)
    if (length(points[i], points[(i + 1) % n]) <= POLYGON_EPSILON_MM) return false
  if (Math.abs(signedArea2(points)) <= POLYGON_EPSILON_MM) return false
  for (let i = 0; i < n; i++) {
    const a = points[i]
    const b = points[(i + 1) % n]
    for (let j = i + 1; j < n; j++) {
      const c = points[j]
      const d = points[(j + 1) % n]
      const neighbors = j === i + 1 || (i === 0 && j === n - 1)
      if (neighbors) {
        // Neighbors share one corner; they must not fold back onto each other.
        const shared = j === i + 1 ? b : a
        const other = j === i + 1 ? d : c
        const own = j === i + 1 ? a : b
        if (
          Math.abs(orient(own, shared, other)) <= POLYGON_EPSILON_MM * length(own, shared) &&
          (other.x - shared.x) * (own.x - shared.x) + (other.y - shared.y) * (own.y - shared.y) > 0
        )
          return false
        continue
      }
      if (segmentsTouch(a, b, c, d)) return false
    }
  }
  return true
}

/** Where a point lies against a polygon. */
export type PointPlace = 'inside' | 'boundary' | 'outside'

export function pointInPolygon(point: Point2, polygon: readonly Point2[]): PointPlace {
  const n = polygon.length
  for (let i = 0; i < n; i++)
    if (onSegment(point, polygon[i], polygon[(i + 1) % n])) return 'boundary'
  let inside = false
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const a = polygon[i]
    const b = polygon[j]
    if (a.y > point.y !== b.y > point.y) {
      const x = a.x + ((point.y - a.y) * (b.x - a.x)) / (b.y - a.y)
      if (point.x < x) inside = !inside
    }
  }
  return inside ? 'inside' : 'outside'
}

const edgeMidpoints = (polygon: readonly Point2[]): Point2[] =>
  polygon.map((p, i) => {
    const q = polygon[(i + 1) % polygon.length]
    return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }
  })

const sameLoop = (a: readonly Point2[], b: readonly Point2[]): boolean =>
  a.length === b.length && a.every((p) => b.some((q) => length(p, q) <= POLYGON_EPSILON_MM))

/**
 * Whether the interiors of two simple polygons overlap. Polygons that only share edges or corners
 * do not. Tested by proper edge crossings, then corners and edge midpoints of one strictly inside
 * the other, then identical outlines.
 */
export function polygonsOverlap(a: readonly Point2[], b: readonly Point2[]): boolean {
  for (let i = 0; i < a.length; i++)
    for (let j = 0; j < b.length; j++)
      if (segmentsCrossProperly(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length]))
        return true
  const probes = (from: readonly Point2[], into: readonly Point2[]) =>
    [...from, ...edgeMidpoints(from)].some((p) => pointInPolygon(p, into) === 'inside')
  if (probes(a, b) || probes(b, a)) return true
  return sameLoop(a, b)
}

/**
 * Whether `inner` lies within `outer` (touching the boundary allowed): no proper edge crossing and
 * no corner or edge midpoint of `inner` outside `outer`.
 */
export function polygonInside(inner: readonly Point2[], outer: readonly Point2[]): boolean {
  for (let i = 0; i < inner.length; i++)
    for (let j = 0; j < outer.length; j++)
      if (
        segmentsCrossProperly(
          inner[i],
          inner[(i + 1) % inner.length],
          outer[j],
          outer[(j + 1) % outer.length],
        )
      )
        return false
  return [...inner, ...edgeMidpoints(inner)].every((p) => pointInPolygon(p, outer) !== 'outside')
}
