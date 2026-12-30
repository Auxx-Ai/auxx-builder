/**
 * Shared 2D vector and segment primitives. Pure and renderer-free.
 *
 * Tolerance semantics: every `toleranceMm` is an absolute distance in millimeters (default
 * `NUMERIC_TOLERANCE_MM`). Two points coincide when their distance is at most the tolerance;
 * a point lies on a line/segment when its perpendicular/closest distance is at most the tolerance.
 * Screen snap distances never enter these predicates.
 */
import { DEDUPE_GRID_MM, NUMERIC_TOLERANCE_MM } from '../config/tolerances'

/**
 * A 2D point or vector in millimetres (plan X right, Y up). Re-exported by `model/types` and
 * `model/design`, where most code imports it.
 */
export interface Point2 {
  x: number
  y: number
}

/**
 * Rounds a computed coordinate to a decimal grid (`grid` must be 1 or a negative power of ten), as
 * `Math.round(value * 1e6) / 1e6` does for the default grid. Values that are already the nearest
 * double to a decimal on the grid come back unchanged; float drift below half a grid step is removed.
 * Negative zero becomes zero. For keys and de-duplication only, never for saved dimensions.
 */
export function quantize(value: number, grid = DEDUPE_GRID_MM): number {
  const inverse = Math.round(1 / grid),
    rounded = Math.round(value * inverse) / inverse
  return rounded === 0 ? 0 : rounded
}

export const sub = (a: Point2, b: Point2): Point2 => ({ x: a.x - b.x, y: a.y - b.y })
export const add = (a: Point2, b: Point2): Point2 => ({ x: a.x + b.x, y: a.y + b.y })
export const scale = (a: Point2, factor: number): Point2 => ({ x: a.x * factor, y: a.y * factor })
export const dot = (a: Point2, b: Point2): number => a.x * b.x + a.y * b.y
export const cross = (a: Point2, b: Point2): number => a.x * b.y - a.y * b.x
export const length = (a: Point2): number => Math.hypot(a.x, a.y)
export const distance = (a: Point2, b: Point2): number => Math.hypot(a.x - b.x, a.y - b.y)
export const midpoint = (a: Point2, b: Point2): Point2 => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
})
/**
 * Three-point turn: `cross(sub(b, a), sub(c, a))`, twice the signed area of the triangle `a, b, c`.
 * Positive when `c` lies left of the directed line `a → b`. No tolerance; `orientation` is the
 * tolerance-aware predicate.
 */
export const turn = (a: Point2, b: Point2, c: Point2): number => cross(sub(b, a), sub(c, a))
/** Point at parameter `t` from `a` (t = 0) to `b` (t = 1): `a + (b − a) · t`, not clamped. */
export const lerp = (a: Point2, b: Point2, t: number): Point2 => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
})
/** `a + u · t`: the point `t` steps along `u` from `a` (same as `add(a, scale(u, t))`). */
export const addScaled = (a: Point2, u: Point2, t: number): Point2 => ({
  x: a.x + u.x * t,
  y: a.y + u.y * t,
})
/**
 * Unit vector along `a`, or null when `a` is not longer than `minimumLength` (default 0, so only the
 * zero vector has no direction). Callers pass their own threshold; it is compared with `>`.
 */
export function unit(a: Point2, minimumLength = 0): Point2 | null {
  const size = Math.hypot(a.x, a.y)
  return size > minimumLength ? { x: a.x / size, y: a.y / size } : null
}
/** Left-hand normal: `a` rotated 90° counterclockwise, same length. */
export const perpendicular = (a: Point2): Point2 => ({ x: -a.y, y: a.x })
export const samePoint = (a: Point2, b: Point2, toleranceMm = NUMERIC_TOLERANCE_MM): boolean =>
  distance(a, b) <= toleranceMm

/**
 * Tolerance-aware orientation of `c` relative to the directed line `a → b`:
 * 1 = left (counterclockwise), -1 = right, 0 = within tolerance of the infinite line
 * (or the base `a → b` is itself shorter than the tolerance).
 */
export function orientation(
  a: Point2,
  b: Point2,
  c: Point2,
  toleranceMm = NUMERIC_TOLERANCE_MM,
): -1 | 0 | 1 {
  const base = sub(b, a),
    baseLength = length(base)
  if (baseLength <= toleranceMm) return 0
  const value = cross(base, sub(c, a))
  if (Math.abs(value) <= toleranceMm * baseLength) return 0
  return value > 0 ? 1 : -1
}

/** Perpendicular distance from `p` to the infinite line through `a` and `b`. */
export function pointLineDistance(p: Point2, a: Point2, b: Point2): number {
  const base = sub(b, a),
    baseLength = length(base)
  if (baseLength === 0) return distance(p, a)
  return Math.abs(cross(base, sub(p, a))) / baseLength
}

export interface SegmentProjection {
  /** Closest point on the segment. */
  point: Point2
  /** Segment parameter of the closest point, clamped to [0, 1]. */
  t: number
  /** Unclamped parameter of the perpendicular foot on the infinite line. */
  lineT: number
  distance: number
}

export function projectPointOnSegment(p: Point2, a: Point2, b: Point2): SegmentProjection {
  const axis = sub(b, a),
    squared = dot(axis, axis)
  const lineT = squared === 0 ? 0 : dot(sub(p, a), axis) / squared
  const t = Math.min(1, Math.max(0, lineT))
  const point = { x: a.x + axis.x * t, y: a.y + axis.y * t }
  return { point, t, lineT, distance: distance(p, point) }
}

/**
 * `projectPointOnSegment(p, a, b).distance` without building the projection: the same operations
 * in the same order, so the same value to the bit. A hot path (slab coverage, boundary lookups).
 */
export function pointSegmentDistance(p: Point2, a: Point2, b: Point2): number {
  const ax = b.x - a.x,
    ay = b.y - a.y,
    squared = ax * ax + ay * ay
  const lineT = squared === 0 ? 0 : ((p.x - a.x) * ax + (p.y - a.y) * ay) / squared
  const t = Math.min(1, Math.max(0, lineT))
  return Math.hypot(p.x - (a.x + ax * t), p.y - (a.y + ay * t))
}

/** The distance from `p` to an open polyline (one point: to that point; none: infinity). */
export function pointPolylineDistance(p: Point2, points: readonly Point2[]): number {
  if (points.length === 1) return distance(p, points[0])
  let best = Infinity
  for (let index = 1; index < points.length; index += 1)
    best = Math.min(best, pointSegmentDistance(p, points[index - 1], points[index]))
  return best
}

export interface LineIntersection {
  point: Point2
  /** Parameter along `a1 → a2`. */
  t: number
  /** Parameter along `b1 → b2`. */
  u: number
}

/**
 * Intersection of two infinite lines, or null when parallel/collinear. The parallel test mirrors the
 * wall Trim/Extend predicate and `isParallel`: |u × v| ≤ tolerance · max(1, |u|, |v|).
 */
export function lineIntersection(
  a1: Point2,
  a2: Point2,
  b1: Point2,
  b2: Point2,
  toleranceMm = NUMERIC_TOLERANCE_MM,
): LineIntersection | null {
  const u = sub(a2, a1),
    v = sub(b2, b1),
    denominator = cross(u, v)
  if (Math.abs(denominator) <= toleranceMm * Math.max(1, length(u), length(v))) return null
  const t = cross(sub(b1, a1), v) / denominator,
    s = cross(sub(b1, a1), u) / denominator
  const point = { x: a1.x + t * u.x, y: a1.y + t * u.y }
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return null
  return { point, t, u: s }
}

export type SegmentRelation =
  | { kind: 'disjoint' }
  /** Proper crossing: interiors intersect at one point that is not within tolerance of an endpoint. */
  | { kind: 'crossing'; point: Point2 }
  /** Contact at isolated point(s): endpoint on the other segment or shared endpoints. */
  | { kind: 'touching'; points: Point2[] }
  /** Collinear contact along a length greater than the tolerance; points are the overlap ends. */
  | { kind: 'overlap'; points: [Point2, Point2] }

function dedupePoints(points: Point2[], toleranceMm: number): Point2[] {
  const result: Point2[] = []
  for (const point of points)
    if (!result.some((kept) => distance(kept, point) <= toleranceMm)) result.push(point)
  return result
}

/** Tolerance-aware classification of two closed segments. */
export function classifySegments(
  a1: Point2,
  a2: Point2,
  b1: Point2,
  b2: Point2,
  toleranceMm = NUMERIC_TOLERANCE_MM,
): SegmentRelation {
  const lengthA = distance(a1, a2),
    lengthB = distance(b1, b2)
  // Degenerate (point-like) segments: contact only.
  if (lengthA <= toleranceMm || lengthB <= toleranceMm) {
    const [point, s1, s2] = lengthA <= toleranceMm ? [a1, b1, b2] : [b1, a1, a2]
    return pointSegmentDistance(point, s1, s2) <= toleranceMm
      ? { kind: 'touching', points: [point] }
      : { kind: 'disjoint' }
  }
  const aOnLineB =
    pointLineDistance(a1, b1, b2) <= toleranceMm && pointLineDistance(a2, b1, b2) <= toleranceMm
  const bOnLineA =
    pointLineDistance(b1, a1, a2) <= toleranceMm && pointLineDistance(b2, a1, a2) <= toleranceMm
  if (aOnLineB || bOnLineA) {
    const [origin, end] = lengthA >= lengthB ? [a1, a2] : [b1, b2]
    const axis = scale(sub(end, origin), 1 / distance(origin, end))
    const along = (p: Point2) => dot(sub(p, origin), axis)
    const [aLow, aHigh] = [along(a1), along(a2)].sort((x, y) => x - y)
    const [bLow, bHigh] = [along(b1), along(b2)].sort((x, y) => x - y)
    const low = Math.max(aLow, bLow),
      high = Math.min(aHigh, bHigh)
    const at = (value: number) => add(origin, scale(axis, value))
    if (high - low > toleranceMm) return { kind: 'overlap', points: [at(low), at(high)] }
    if (high - low >= -toleranceMm) return { kind: 'touching', points: [at((low + high) / 2)] }
    return { kind: 'disjoint' }
  }
  const touches: Point2[] = []
  for (const endpoint of [a1, a2])
    if (pointSegmentDistance(endpoint, b1, b2) <= toleranceMm) touches.push(endpoint)
  for (const endpoint of [b1, b2])
    if (pointSegmentDistance(endpoint, a1, a2) <= toleranceMm) touches.push(endpoint)
  if (touches.length) return { kind: 'touching', points: dedupePoints(touches, toleranceMm) }
  const o1 = orientation(a1, a2, b1, toleranceMm),
    o2 = orientation(a1, a2, b2, toleranceMm),
    o3 = orientation(b1, b2, a1, toleranceMm),
    o4 = orientation(b1, b2, a2, toleranceMm)
  if (o1 * o2 < 0 && o3 * o4 < 0) {
    const hit = lineIntersection(a1, a2, b1, b2, 0)
    if (hit) return { kind: 'crossing', point: hit.point }
  }
  return { kind: 'disjoint' }
}

/** Shoelace signed area; counterclockwise is positive. The closing edge is implicit. */
export function signedArea(points: readonly Point2[]): number {
  let sum = 0
  for (let index = 0; index < points.length; index += 1) {
    const a = points[index],
      b = points[(index + 1) % points.length]
    sum += a.x * b.y - b.x * a.y
  }
  return sum / 2
}

/** Area centroid of a plan polygon (its first point when it has no area). */
export function polygonCentroid(points: readonly Point2[]): Point2 {
  let area = 0,
    x = 0,
    y = 0
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i],
      q = points[(i + 1) % points.length],
      w = p.x * q.y - q.x * p.y
    area += w
    x += (p.x + q.x) * w
    y += (p.y + q.y) * w
  }
  return Math.abs(area) < NUMERIC_TOLERANCE_MM
    ? (points[0] ?? { x: 0, y: 0 })
    : { x: x / (3 * area), y: y / (3 * area) }
}

export function polygonPerimeter(points: readonly Point2[]): number {
  let total = 0
  for (let index = 0; index < points.length; index += 1)
    total += distance(points[index], points[(index + 1) % points.length])
  return total
}

/** Even-odd ray cast. Points exactly on the boundary are unspecified; use `locatePointInPolygon`. */
export function pointInPolygon(p: Point2, polygon: readonly Point2[]): boolean {
  let inside = false
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i],
      b = polygon[j]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x)
      inside = !inside
  }
  return inside
}

export function locatePointInPolygon(
  p: Point2,
  polygon: readonly Point2[],
  toleranceMm = NUMERIC_TOLERANCE_MM,
): 'inside' | 'outside' | 'boundary' {
  for (let index = 0; index < polygon.length; index += 1)
    if (
      pointSegmentDistance(p, polygon[index], polygon[(index + 1) % polygon.length]) <= toleranceMm
    )
      return 'boundary'
  return pointInPolygon(p, polygon) ? 'inside' : 'outside'
}

/** An axis-aligned box by its lower-left corner and size. */
export interface Box2 {
  x: number
  y: number
  width: number
  height: number
}

/** The axis-aligned bounds of `points` (none: an empty box at the origin). */
export function boundsOf(points: readonly Point2[]): Box2 {
  if (!points.length) return { x: 0, y: 0, width: 0, height: 0 }
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity
  for (const p of points) {
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

/** The absolute shoelace area of a ring. */
export const polygonArea = (points: readonly Point2[]): number => Math.abs(signedArea(points))

/** The distance from `p` to the boundary of a closed ring (the closing edge included). */
export function pointRingDistance(p: Point2, ring: readonly Point2[]): number {
  if (ring.length === 1) return distance(p, ring[0])
  let best = Infinity
  for (let index = 0; index < ring.length; index += 1)
    best = Math.min(best, pointSegmentDistance(p, ring[index], ring[(index + 1) % ring.length]))
  return best
}

/** The distance from `p` to the nearest boundary among `rings` (none: infinity). */
export function pointRingsDistance(p: Point2, rings: Iterable<readonly Point2[]>): number {
  let best = Infinity
  for (const ring of rings) best = Math.min(best, pointRingDistance(p, ring))
  return best
}

/** An axis-aligned box by its minimum and maximum corners. */
export interface Extent2 {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** The extent of `points`, or null when there are none. */
export function extentOf(points: Iterable<Point2>): Extent2 | null {
  let out: Extent2 | null = null
  for (const p of points) {
    out = out
      ? {
          minX: Math.min(out.minX, p.x),
          minY: Math.min(out.minY, p.y),
          maxX: Math.max(out.maxX, p.x),
          maxY: Math.max(out.maxY, p.y),
        }
      : { minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }
  }
  return out
}

/** The union of two extents. */
export const unionExtents = (a: Extent2, b: Extent2): Extent2 => ({
  minX: Math.min(a.minX, b.minX),
  minY: Math.min(a.minY, b.minY),
  maxX: Math.max(a.maxX, b.maxX),
  maxY: Math.max(a.maxY, b.maxY),
})

export const extentCenter = (a: Extent2): Point2 => ({
  x: (a.minX + a.maxX) / 2,
  y: (a.minY + a.maxY) / 2,
})

/** Whether two extents come within `reach` of one another; touching counts. */
export const extentsWithin = (a: Extent2, b: Extent2, reach = 0): boolean =>
  a.minX <= b.maxX + reach &&
  a.maxX + reach >= b.minX &&
  a.minY <= b.maxY + reach &&
  a.maxY + reach >= b.minY

/** Whether `p` lies in the extent; the edges count. */
export const extentContains = (a: Extent2, p: Point2): boolean =>
  p.x >= a.minX && p.x <= a.maxX && p.y >= a.minY && p.y <= a.maxY
