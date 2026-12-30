/**
 * Plan polygon helpers of the slab surface (`slab-surface.ts`): its tolerances, convex splitting
 * and clipping, ear clipping with holes, the point welder of its partitions, collinear merging, and
 * the plan boxes it rejects far slabs with. Pure and rendering-independent; it imports nothing of
 * `slab-surface.ts`.
 */
import { DEDUPE_GRID_MM } from '../config/tolerances'
import { earTriangulate } from './ear-triangulate'
import {
  classifySegments,
  cross,
  distance,
  dot,
  lerp,
  samePoint,
  sub,
  turn,
  unit,
  type Point2,
} from './vec2'

/** Weld and on-line distance in plan. */
export const EPS = DEDUPE_GRID_MM
/** Loose "lies on this boundary segment" distance for points that were welded or interpolated. */
export const ON_SEGMENT = 10 * EPS

/**
 * How far (mm) outside a plan box a point or segment must lie before exact work on the slab is
 * skipped. Far above every tolerance the exact tests use here (`EPS`, `ON_SEGMENT`,
 * `NUMERIC_TOLERANCE_MM`) and above rounding at plan coordinates, so a skipped test is one whose
 * result would have been empty: rejection never changes an answer.
 */
export const REJECT_MM = 1e-3

/** A plan box as min x, min y, max x, max y. */
export type PlanBox = [number, number, number, number]

export function boxOf(points: readonly Point2[]): PlanBox {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity
  for (const p of points) {
    if (p.x < minX) minX = p.x
    if (p.y < minY) minY = p.y
    if (p.x > maxX) maxX = p.x
    if (p.y > maxY) maxY = p.y
  }
  return [minX, minY, maxX, maxY]
}

/** The crossing of `p → q` with the zero line, computed from the same end whatever the direction. */
export function crossing(p: Point2, q: Point2, hp: number, hq: number): Point2 {
  const swap = p.x > q.x || (p.x === q.x && p.y > q.y)
  return swap ? lerp(q, p, hq / (hq - hp)) : lerp(p, q, hp / (hp - hq))
}

/**
 * Splits a convex polygon by the zero line of a signed plan distance: the part strictly on the
 * negative side and the rest. Vertices within `EPS` of the line belong to both parts.
 */
export function splitConvex(
  polygon: Point2[],
  signed: (p: Point2) => number,
): [Point2[], Point2[]] {
  const values = polygon.map(signed)
  const sides = values.map((value) => (value < -EPS ? -1 : value > EPS ? 1 : 0))
  if (!sides.includes(-1)) return [[], polygon]
  if (!sides.includes(1)) return [polygon, []]
  const negative: Point2[] = [],
    rest: Point2[] = []
  for (let index = 0; index < polygon.length; index += 1) {
    const next = (index + 1) % polygon.length
    if (sides[index] <= 0) negative.push(polygon[index])
    if (sides[index] >= 0) rest.push(polygon[index])
    if (sides[index] * sides[next] < 0) {
      const point = crossing(polygon[index], polygon[next], values[index], values[next])
      negative.push(point)
      rest.push(point)
    }
  }
  return [negative, rest]
}

/** A convex polygon (counterclockwise) cut to a convex clip polygon (counterclockwise). */
export function clipConvex(polygon: Point2[], clip: readonly Point2[]): Point2[] {
  let result = polygon
  for (let index = 0; index < clip.length && result.length >= 3; index += 1) {
    const a = clip[index],
      direction = unit(sub(clip[(index + 1) % clip.length], a), EPS)
    if (!direction) continue
    result = splitConvex(result, (p) => cross(direction, sub(p, a)))[1]
  }
  return result.length >= 3 ? result : []
}

export function dedupeRing(points: readonly Point2[]): Point2[] {
  const result: Point2[] = []
  for (const point of points)
    if (!result.length || !samePoint(result[result.length - 1], point, EPS)) result.push(point)
  while (result.length > 1 && samePoint(result[0], result[result.length - 1], EPS)) result.pop()
  return result
}

export const AREA_EPS = 1e-9

/** Joins a clockwise hole into a counterclockwise ring through a bridge between visible vertices. */
export function bridgeHole(ring: Point2[], hole: Point2[], others: Point2[][]): Point2[] {
  let m = 0
  for (let index = 1; index < hole.length; index += 1) if (hole[index].x > hole[m].x) m = index
  const from = hole[m]
  const blockedBy = (loop: readonly Point2[], to: Point2): boolean => {
    for (let index = 0; index < loop.length; index += 1) {
      const relation = classifySegments(from, to, loop[index], loop[(index + 1) % loop.length], EPS)
      if (relation.kind === 'disjoint') continue
      if (relation.kind !== 'touching') return true
      if (relation.points.some((p) => !samePoint(p, from, EPS) && !samePoint(p, to, EPS)))
        return true
    }
    return false
  }
  const order = ring
    .map((_, index) => index)
    .sort((p, q) => distance(ring[p], from) - distance(ring[q], from))
  let chosen = order[0]
  for (const index of order) {
    const a = ring[(index - 1 + ring.length) % ring.length],
      b = ring[index],
      c = ring[(index + 1) % ring.length]
    const left = turn(a, b, from) > 0,
      ahead = turn(b, c, from) > 0
    if (!(turn(a, b, c) >= 0 ? left && ahead : left || ahead)) continue
    if (blockedBy(ring, b) || blockedBy(hole, b) || others.some((other) => blockedBy(other, b)))
      continue
    chosen = index
    break
  }
  return [
    ...ring.slice(0, chosen + 1),
    ...hole.slice(m),
    ...hole.slice(0, m),
    from,
    ring[chosen],
    ...ring.slice(chosen + 1),
  ]
}

/** Ear clipping of a counterclockwise loop with clockwise holes into counterclockwise triangles. */
export function triangulate(outer: readonly Point2[], holes: readonly Point2[][]): Point2[][] {
  const cleanOuter = dedupeRing(outer)
  if (cleanOuter.length < 3) return []
  const cleanHoles = holes.map(dedupeRing).filter((hole) => hole.length >= 3)
  return earTriangulate(cleanOuter, cleanHoles, EPS, AREA_EPS)
}

export class Welder {
  readonly points: Point2[] = []
  /** Point indexes by cell column, then cell row. */
  private readonly columns = new Map<number, Map<number, number[]>>()
  id(p: Point2): number {
    // Only the cells a point within EPS can lie in (twice that, past any rounding): the point's own
    // and, near a cell's border, the next.
    const size = 4 * EPS,
      reach = 2 * EPS,
      toX = Math.round((p.x + reach) / size),
      fromY = Math.round((p.y - reach) / size),
      toY = Math.round((p.y + reach) / size)
    for (let x = Math.round((p.x - reach) / size); x <= toX; x += 1) {
      const column = this.columns.get(x)
      if (!column) continue
      for (let y = fromY; y <= toY; y += 1)
        for (const index of column.get(y) ?? [])
          if (distance(this.points[index], p) <= EPS) return index
    }
    const index = this.points.length
    this.points.push(p)
    const cx = Math.round(p.x / size),
      cy = Math.round(p.y / size)
    let column = this.columns.get(cx)
    if (!column) this.columns.set(cx, (column = new Map()))
    const cell = column.get(cy)
    if (cell) cell.push(index)
    else column.set(cy, [index])
    return index
  }
}

export const ringPoints = (points: Point2[], ring: number[]): Point2[] =>
  ring.map((id) => points[id])

export function ringPerimeter(points: Point2[]): number {
  let total = 0
  for (let index = 0; index < points.length; index += 1)
    total += distance(points[index], points[(index + 1) % points.length])
  return total
}

/** Joins collinear plan segments that touch or overlap; the ends keep their coordinates. */
export function mergeCollinear(segments: { a: Point2; b: Point2 }[]): { a: Point2; b: Point2 }[] {
  if (segments.length < 2) return segments
  let longest = segments[0]
  for (const segment of segments)
    if (distance(segment.a, segment.b) > distance(longest.a, longest.b)) longest = segment
  const raw = unit(sub(longest.b, longest.a))
  if (!raw) return segments
  // Along +X (or +Y for a line along Y), so the order of the pieces does not depend on the cells.
  const flip = Math.abs(raw.x) > 1e-12 ? raw.x < 0 : raw.y < 0
  const direction = flip ? { x: -raw.x, y: -raw.y } : raw
  const spans = segments
    .map((segment) => {
      const s = dot(sub(segment.a, longest.a), direction),
        t = dot(sub(segment.b, longest.a), direction)
      return s <= t
        ? { low: s, high: t, a: segment.a, b: segment.b }
        : { low: t, high: s, a: segment.b, b: segment.a }
    })
    .sort((p, q) => p.low - q.low)
  const merged = [spans[0]]
  for (const span of spans.slice(1)) {
    const last = merged[merged.length - 1]
    if (span.low > last.high + ON_SEGMENT) merged.push(span)
    else if (span.high > last.high) {
      last.high = span.high
      last.b = span.b
    }
  }
  return merged.map((span) => ({ a: span.a, b: span.b }))
}

/** The part of the level line `signed = 0` inside a convex polygon. */
export function lineInConvex(
  polygon: Point2[],
  signed: (p: Point2) => number,
): [Point2, Point2] | null {
  const values = polygon.map(signed),
    hits: Point2[] = []
  for (let index = 0; index < polygon.length; index += 1) {
    const next = (index + 1) % polygon.length
    if (Math.abs(values[index]) <= EPS) hits.push(polygon[index])
    else if (Math.abs(values[next]) > EPS && values[index] * values[next] < 0)
      hits.push(crossing(polygon[index], polygon[next], values[index], values[next]))
  }
  let best: [Point2, Point2] | null = null,
    bestLength = EPS
  for (let i = 0; i < hits.length; i += 1)
    for (let j = i + 1; j < hits.length; j += 1) {
      const length = distance(hits[i], hits[j])
      if (length > bestLength) {
        best = [hits[i], hits[j]]
        bestLength = length
      }
    }
  return best
}

/** Whether box `a` (at `i` in its array) and box `b` (at `j`) are more than `REJECT_MM` apart. */
export const boxesApart = (
  a: ArrayLike<number>,
  i: number,
  b: ArrayLike<number>,
  j: number,
): boolean =>
  a[4 * i] > b[4 * j + 2] + REJECT_MM ||
  a[4 * i + 1] > b[4 * j + 3] + REJECT_MM ||
  a[4 * i + 2] < b[4 * j] - REJECT_MM ||
  a[4 * i + 3] < b[4 * j + 1] - REJECT_MM
