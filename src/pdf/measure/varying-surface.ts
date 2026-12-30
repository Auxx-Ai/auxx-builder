/**
 * What a varying field reads, on the slab surface engine's triangles (`slabShapeTriangles`,
 * `varyingSurfaceInputs`): the exact average over a part, the least and greatest, the value along
 * an edge, and whether the values lie on one plane (VF4). No triangulation here. Pure.
 */
import type { SlabSurfaceInput } from '../../geometry/slab-surface'
import { slabShapeTriangles } from '../../geometry/slab-surface'
import { type Point2, pointRingDistance, signedArea } from '../../geometry/vec2'
import { pointInPolygon } from '../model/polygon'

/** The field's value at each corner of each triangle: the depth from the flat top down to it. */
function valueTriangles(input: SlabSurfaceInput) {
  const top = input.referenceMm + input.thicknessMm
  return slabShapeTriangles(input).map(
    (triangle) => triangle.map(([x, y, z]) => ({ x, y, value: top - z })) as VaryingCorner[],
  )
}

interface VaryingCorner {
  x: number
  y: number
  value: number
}

const planArea = ([a, b, c]: readonly VaryingCorner[]) =>
  Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2

/**
 * The exact average of the field over the whole of `inputs` (one area, one input per filled part):
 * Σ plan area × mean of the corners, over Σ plan area. Null with no surface. The volume is
 * `varyingVolumeMm3`, equal to the engine's `closedMeshVolumeMm3(slabMesh(input))`.
 */
export function varyingAverage(inputs: readonly SlabSurfaceInput[]): number | null {
  let area = 0
  let volume = 0
  for (const input of inputs)
    for (const triangle of valueTriangles(input)) {
      const size = planArea(triangle)
      area += size
      volume += (size * (triangle[0].value + triangle[1].value + triangle[2].value)) / 3
    }
  return area > 0 ? volume / area : null
}

/** The rings of a part with what each adds: an even-odd depth (outer +1, hole -1), counterclockwise. */
function partRings(part: readonly (readonly Point2[])[]) {
  const rings = part.filter((ring) => ring.length >= 3)
  const areas = rings.map(signedArea)
  return rings.map((ring, index) => {
    // A corner off the others' borders says how deep the ring lies; pieces may touch at corners.
    const sample = (other: readonly Point2[]) =>
      ring.map((point) => pointInPolygon(point, other)).find((place) => place !== 'boundary') ??
      pointInPolygon({ x: (ring[0].x + ring[1].x) / 2, y: (ring[0].y + ring[1].y) / 2 }, other)
    const depth = rings.filter(
      (other, at) =>
        at !== index && Math.abs(areas[at]) > Math.abs(areas[index]) && sample(other) === 'inside',
    ).length
    return {
      ring: areas[index] < 0 ? [...ring].reverse() : [...ring],
      sign: depth % 2 === 0 ? 1 : -1,
    }
  })
}

/**
 * `ring` cut by the triangle's three sides (Sutherland-Hodgman). A concave ring leaves zero-width
 * bridges along the triangle's sides, which add nothing to the shoelace sums below.
 */
function clipToTriangle(ring: readonly Point2[], triangle: readonly VaryingCorner[]): Point2[] {
  const turn = signedArea(triangle) >= 0 ? 1 : -1
  let out: Point2[] = [...ring]
  for (let side = 0; side < 3 && out.length; side++) {
    const a = triangle[side]
    const b = triangle[(side + 1) % 3]
    const inside = (p: Point2) => turn * ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x))
    const kept: Point2[] = []
    out.forEach((point, index) => {
      const next = out[(index + 1) % out.length]
      const from = inside(point)
      const to = inside(next)
      if (from >= 0) kept.push(point)
      if ((from > 0 && to < 0) || (from < 0 && to > 0)) {
        const t = from / (from - to)
        kept.push({ x: point.x + (next.x - point.x) * t, y: point.y + (next.y - point.y) * t })
      }
    })
    out = kept
  }
  return out
}

/** The plane through a triangle's corners, as the value at a point of its plan. */
function valueOnTriangle([a, b, c]: readonly VaryingCorner[]): (p: Point2) => number {
  const det = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)
  if (!det) return () => a.value
  const dx = ((b.value - a.value) * (c.y - a.y) - (c.value - a.value) * (b.y - a.y)) / det
  const dy = ((c.value - a.value) * (b.x - a.x) - (b.value - a.value) * (c.x - a.x)) / det
  return (p) => a.value + dx * (p.x - a.x) + dy * (p.y - a.y)
}

/** A clipped polygon's area and the integral of `value` over it; exact, as the value is linear. */
function integrate(polygon: readonly Point2[], value: (p: Point2) => number) {
  let area = 0
  let moment = 0
  const base = value({ x: 0, y: 0 })
  const dx = value({ x: 1, y: 0 }) - base
  const dy = value({ x: 0, y: 1 }) - base
  polygon.forEach((point, index) => {
    const next = polygon[(index + 1) % polygon.length]
    const cross = point.x * next.y - next.x * point.y
    area += cross / 2
    moment += (cross * (dx * (point.x + next.x) + dy * (point.y + next.y))) / 6
  })
  return { area, integral: moment + base * area }
}

/** The plan area of `part` inside each triangle of `inputs`, with the integral of its value. */
function overPart(
  inputs: readonly SlabSurfaceInput[],
  part: readonly (readonly Point2[])[],
  each: (triangle: readonly VaryingCorner[], area: number, integral: number) => void,
): void {
  const rings = partRings(part)
  for (const input of inputs)
    for (const triangle of valueTriangles(input)) {
      const value = valueOnTriangle(triangle)
      let area = 0
      let integral = 0
      for (const { ring, sign } of rings) {
        const piece = integrate(clipToTriangle(ring, triangle), value)
        area += sign * piece.area
        integral += sign * piece.integral
      }
      if (area > 0) each(triangle, area, integral)
    }
}

/**
 * The exact average over a part: `inputs` clipped to `part`'s rings (real mm, even-odd, outer and
 * holes, as a zone or pour cuts the object), by the same sum; the object's holes stay out. Null where
 * the part misses the object.
 */
export function varyingAverageOverPart(
  inputs: readonly SlabSurfaceInput[],
  part: readonly (readonly Point2[])[],
): number | null {
  let area = 0
  let volume = 0
  overPart(inputs, part, (_, size, integral) => {
    area += size
    volume += integral
  })
  return area > 1e-9 ? volume / area : null
}

/** `[Bottom area]` (VF12): the true area of the surface, over `part` when given (real mm, mm²). */
export function varyingBottomArea(
  inputs: readonly SlabSurfaceInput[],
  part?: readonly (readonly Point2[])[],
): number | null {
  const factor = ([a, b, c]: readonly VaryingCorner[]) => {
    const u = [b.x - a.x, b.y - a.y, b.value - a.value]
    const v = [c.x - a.x, c.y - a.y, c.value - a.value]
    const true3d = Math.hypot(
      u[1] * v[2] - u[2] * v[1],
      u[2] * v[0] - u[0] * v[2],
      u[0] * v[1] - u[1] * v[0],
    )
    const plan = Math.abs(u[0] * v[1] - u[1] * v[0])
    return plan > 0 ? true3d / plan : 1
  }
  let sum = 0
  let any = false
  if (part)
    overPart(inputs, part, (triangle, size) => {
      sum += size * factor(triangle)
      any = true
    })
  else
    for (const input of inputs)
      for (const triangle of valueTriangles(input)) {
        sum += planArea(triangle) * factor(triangle)
        any = true
      }
  return any ? sum : null
}

/** A straight or flattened edge with the field's value at each of its points. */
export interface VaryingEdgePath {
  points: readonly Point2[]
  values: readonly number[]
}

/**
 * The edge's value integrated along it over its own length (so its average; `[Side area]`, VF21, is
 * this × the edge's real length). With `part` (rings in the units of `points`), only what lies in the
 * part, on its border included: a part's rings run along the object's edges.
 */
export function varyingEdgeMean(
  edge: VaryingEdgePath,
  part?: readonly (readonly Point2[])[],
  toleranceMm = 1e-6,
): number {
  let total = 0
  let sum = 0
  const holds = (point: Point2) => {
    if (!part) return true
    let inside = false
    for (const ring of part) {
      const place = pointInPolygon(point, ring)
      if (place === 'boundary') return true
      if (place === 'inside') inside = !inside
      if (pointRingDistance(point, ring) <= toleranceMm) return true
    }
    return inside
  }
  for (let at = 0; at + 1 < edge.points.length; at++) {
    const a = edge.points[at]
    const b = edge.points[at + 1]
    const span = Math.hypot(b.x - a.x, b.y - a.y)
    if (span <= 0) continue
    total += span
    const cuts = [0, 1]
    for (const ring of part ?? [])
      for (const corner of ring) {
        const t = ((corner.x - a.x) * (b.x - a.x) + (corner.y - a.y) * (b.y - a.y)) / span / span
        if (t > 0 && t < 1) cuts.push(t)
      }
    if (part)
      for (const ring of part)
        for (let k = 0; k < ring.length; k++) {
          const t = crossingAt(a, b, ring[k], ring[(k + 1) % ring.length])
          if (t !== null) cuts.push(t)
        }
    cuts.sort((x, y) => x - y)
    for (let k = 1; k < cuts.length; k++) {
      const from = cuts[k - 1]
      const to = cuts[k]
      if (to <= from) continue
      const t = (from + to) / 2
      if (!holds({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })) continue
      sum += span * (to - from) * (edge.values[at] + (edge.values[at + 1] - edge.values[at]) * t)
    }
  }
  return total > 0 ? sum / total : 0
}

/** Where segment ab crosses segment pq, as a share of ab; null when it does not. */
function crossingAt(a: Point2, b: Point2, p: Point2, q: Point2): number | null {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const ex = q.x - p.x
  const ey = q.y - p.y
  const denominator = dx * ey - dy * ex
  if (Math.abs(denominator) < 1e-15) return null
  const t = ((p.x - a.x) * ey - (p.y - a.y) * ex) / denominator
  const u = ((p.x - a.x) * dy - (p.y - a.y) * dx) / denominator
  return t > 0 && t < 1 && u >= 0 && u <= 1 ? t : null
}

/** `[<field> min]` and `[<field> max]` (VF12): the least and greatest corner. Null with no surface. */
export function varyingRange(
  inputs: readonly SlabSurfaceInput[],
): { minMm: number; maxMm: number } | null {
  const values = inputs.flatMap((input) =>
    valueTriangles(input).flatMap((triangle) => triangle.map((corner) => corner.value)),
  )
  return values.length ? { minMm: Math.min(...values), maxMm: Math.max(...values) } : null
}

/** As `varyingRange`, over a part (`varyingAverageOverPart`'s rings). */
export function varyingRangeOverPart(
  inputs: readonly SlabSurfaceInput[],
  part: readonly (readonly Point2[])[],
): { minMm: number; maxMm: number } | null {
  const rings = partRings(part)
  const holds = (point: Point2) => {
    let inside = false
    for (const { ring } of rings) {
      const place = pointInPolygon(point, ring)
      if (place === 'boundary') return true
      if (place === 'inside') inside = !inside
    }
    return inside
  }
  let minMm = Infinity
  let maxMm = -Infinity
  overPart(inputs, part, (triangle) => {
    const value = valueOnTriangle(triangle)
    const corners = rings.flatMap(({ ring }) => clipToTriangle(ring, triangle))
    for (const point of [...corners, ...triangle].filter(holds)) {
      minMm = Math.min(minMm, value(point))
      maxMm = Math.max(maxMm, value(point))
    }
  })
  return minMm <= maxMm ? { minMm, maxMm } : null
}

/**
 * The value along a straight edge at `along` (0 at its start, 1 at its end), from its end values: a
 * value on the surface varies linearly along the boundary between points. `[Side area]` (VF21) takes
 * each edge's average, `along` 0.5.
 */
export const varyingValueAlongEdge = (startMm: number, endMm: number, along: number): number =>
  startMm + (endMm - startMm) * along

/** A value over the plan: `a x + b y + c`. */
export interface ValuePlane {
  a: number
  b: number
  c: number
}

interface ValuePoint {
  x: number
  y: number
  value: number
}

/**
 * The plane through the widest three of the points: the two farthest apart, near enough, and the one
 * farthest from their line. A thin first triple cannot tip it, and the points' order does not matter.
 * Null when all lie on one line.
 */
export function planeOfValues(points: readonly ValuePoint[]): ValuePlane | null {
  if (points.length < 3) return null
  const sorted = [...points].sort((p, q) => p.x - q.x || p.y - q.y || p.value - q.value)
  const farthestFrom = (from: ValuePoint) =>
    sorted.reduce((best, point) =>
      Math.hypot(point.x - from.x, point.y - from.y) > Math.hypot(best.x - from.x, best.y - from.y)
        ? point
        : best,
    )
  const p = farthestFrom(sorted[0])
  const q = farthestFrom(p)
  const turn = (r: ValuePoint) => (q.x - p.x) * (r.y - p.y) - (r.x - p.x) * (q.y - p.y)
  const r = sorted.reduce((best, point) =>
    Math.abs(turn(point)) > Math.abs(turn(best)) ? point : best,
  )
  const det = turn(r)
  if (Math.abs(det) < 1e-9) return null
  const a = ((q.value - p.value) * (r.y - p.y) - (r.value - p.value) * (q.y - p.y)) / det
  const b = ((r.value - p.value) * (q.x - p.x) - (q.value - p.value) * (r.x - p.x)) / det
  return { a, b, c: p.value - a * p.x - b * p.y }
}

/** How far off the plane still counts as on it (VF4): this share of the points' range of values. */
const PLANAR_SHARE_OF_RANGE = 0.01
/** And never less than this, mm: a level object has no range. */
const PLANAR_LEAST_MM = 0.01

/**
 * How far a worked-out value may miss and still count: 1 % of the range of `values`, and never less
 * than 0.01 mm. An outline's small error is neither a fold nor below zero.
 */
export function varyingTolerance(values: readonly number[]): number {
  const range = Math.max(...values) - Math.min(...values)
  return Math.max(PLANAR_LEAST_MM, range * PLANAR_SHARE_OF_RANGE)
}

/**
 * A worked-out value as it reads (VF36): 0 when below zero by no more than `tolerance`, and when above
 * it by plane arithmetic's dust. Past `tolerance` it stays below zero, which flags the field.
 */
export const settledValue = (value: number, tolerance: number): number =>
  (value < 0 ? -value <= tolerance : value <= PLANAR_LEAST_MM) ? 0 : value

/**
 * Whether the points' values lie on one plane, so no fold is needed (VF4): each within 1 % of the
 * values' range of `planeOfValues`, and never less than 0.01 mm. An outline's small error is not a
 * fold. Fewer than four points always do, as do points on one line.
 */
export function isPlanarValues(points: readonly ValuePoint[]): boolean {
  if (points.length < 4) return true
  const plane = planeOfValues(points)
  if (!plane) return true
  const tolerance = varyingTolerance(points.map((point) => point.value))
  return points.every(
    (point) => Math.abs(plane.a * point.x + plane.b * point.y + plane.c - point.value) <= tolerance,
  )
}
