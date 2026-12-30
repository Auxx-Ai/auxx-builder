/**
 * Loops of a clip's region and masks: every region kind as closed loops, arcs from their bulges,
 * flattened rings for hit tests and drawing, exact bounds, and point-in-region with the even-odd
 * rule (a point in a hole is outside). Pure; page mm, Y up.
 *
 * Bulges follow the PDF sketch (`src/pdf/measure/sketch/chains.ts`): `bulge = tan(sweep / 4)` on
 * the vertex that starts the segment, positive counterclockwise; a loop's last vertex holds the
 * closing segment's.
 */
import type { Box2, Point2 } from '../geometry/vec2'
import { boundsOf, pointInPolygon } from '../geometry/vec2'
import type { BoardBox, BoardLoop, BoardLoopVertex, BoardPoint, BoardRegion } from './model'

/** How far a flattened arc may lie from the true one, page mm (hit tests, outlines, validation). */
export const BOARD_ARC_TOLERANCE_MM = 0.05
/** The most chords one arc is flattened into. */
export const BOARD_ARC_MAX_CHORDS = 256

/** An arc between two points by its bulge: centre, radius, start angle and signed sweep (rad). */
export interface BulgeArc {
  center: Point2
  radius: number
  startAngle: number
  sweep: number
}

/** The arc from `start` to `end` with `bulge` (`tan(sweep / 4)`), or null for a straight one. */
export function arcOfBulge(start: Point2, end: Point2, bulge: number | undefined): BulgeArc | null {
  if (!bulge) return null
  const dx = end.x - start.x
  const dy = end.y - start.y
  const chord = Math.hypot(dx, dy)
  if (!(chord > 0) || !Number.isFinite(bulge)) return null
  // The centre lies off the chord's middle along its left normal (counterclockwise arcs).
  const offset = (chord * (1 - bulge * bulge)) / (4 * bulge)
  const center = {
    x: (start.x + end.x) / 2 - (dy / chord) * offset,
    y: (start.y + end.y) / 2 + (dx / chord) * offset,
  }
  return {
    center,
    radius: (chord * (1 + bulge * bulge)) / (4 * Math.abs(bulge)),
    startAngle: Math.atan2(start.y - center.y, start.x - center.x),
    sweep: 4 * Math.atan(bulge),
  }
}

/** The loops of any region: a box as its four corners (counterclockwise from lower left). */
export function regionLoops(region: BoardRegion): BoardLoop[] {
  if (region.kind === 'loops') return region.loops.map((loop) => loop.map((v) => ({ ...v })))
  if (region.kind === 'polygon') return [region.points.map((p) => ({ x: p.x, y: p.y }))]
  const { x, y, width, height } = region.box
  return [
    [
      { x, y },
      { x: x + width, y },
      { x: x + width, y: y + height },
      { x, y: y + height },
    ],
  ]
}

/** Whether a region or a loop list has an arc. */
export const loopsHaveArcs = (loops: readonly BoardLoop[]) =>
  loops.some((loop) => loop.some((v) => v.bulge !== undefined))

/** The points of an arc after its start, to its end (flattened within `toleranceMm`). */
function arcPoints(arc: BulgeArc, end: Point2, toleranceMm: number): Point2[] {
  const { center, radius, startAngle, sweep } = arc
  // The largest step whose chord stays within the tolerance of the arc.
  const step =
    toleranceMm >= radius ? Math.PI / 2 : 2 * Math.acos(Math.max(-1, 1 - toleranceMm / radius))
  const count = Math.min(
    BOARD_ARC_MAX_CHORDS,
    Math.max(2, Math.ceil(Math.abs(sweep) / Math.max(step, 1e-6))),
  )
  const points: Point2[] = []
  for (let i = 1; i < count; i++) {
    const angle = startAngle + (sweep * i) / count
    points.push({ x: center.x + radius * Math.cos(angle), y: center.y + radius * Math.sin(angle) })
  }
  points.push({ x: end.x, y: end.y })
  return points
}

/** A loop as a closed ring of points (not repeating the first), arcs flattened. */
export function flattenLoop(
  loop: readonly BoardLoopVertex[],
  toleranceMm = BOARD_ARC_TOLERANCE_MM,
): BoardPoint[] {
  const ring: BoardPoint[] = []
  for (let i = 0; i < loop.length; i++) {
    const start = loop[i]
    const end = loop[(i + 1) % loop.length]
    ring.push({ x: start.x, y: start.y })
    const arc = arcOfBulge(start, end, start.bulge)
    if (arc) ring.push(...arcPoints(arc, end, toleranceMm).slice(0, -1))
  }
  return ring
}

/** Every loop of `region` as a flattened ring. */
export const regionRings = (
  region: BoardRegion,
  toleranceMm = BOARD_ARC_TOLERANCE_MM,
): BoardPoint[][] => regionLoops(region).map((loop) => flattenLoop(loop, toleranceMm))

/** The exact bounds of loops (arcs by their extreme points). */
export function loopsBounds(loops: readonly BoardLoop[]): Box2 {
  const points: Point2[] = []
  for (const loop of loops)
    for (let i = 0; i < loop.length; i++) {
      const start = loop[i]
      points.push(start)
      const arc = arcOfBulge(start, loop[(i + 1) % loop.length], start.bulge)
      if (!arc) continue
      // The arc's points at the quarter angles it passes.
      for (let k = -8; k <= 8; k++) {
        const angle = (k * Math.PI) / 2
        const t = (angle - arc.startAngle) / arc.sweep
        if (t > 0 && t < 1)
          points.push({
            x: arc.center.x + arc.radius * Math.cos(angle),
            y: arc.center.y + arc.radius * Math.sin(angle),
          })
      }
    }
  return boundsOf(points)
}

/** The bounds of a region, page mm (arcs exact). */
export const regionBounds = (region: BoardRegion): BoardBox =>
  region.kind === 'box'
    ? { ...region.box }
    : region.kind === 'polygon'
      ? boundsOf(region.points)
      : loopsBounds(region.loops)

/** Whether `p` is inside rings combined even-odd (inside an odd number of them). */
export function ringsContain(rings: readonly (readonly Point2[])[], p: Point2): boolean {
  let inside = false
  for (const ring of rings) if (ring.length >= 3 && pointInPolygon(p, ring)) inside = !inside
  return inside
}

/** Whether page point `p` is inside `region` (even-odd: a point in a hole is outside). */
export function regionContains(
  region: BoardRegion,
  p: Point2,
  toleranceMm = BOARD_ARC_TOLERANCE_MM,
): boolean {
  if (region.kind === 'box') {
    const { x, y, width, height } = region.box
    return p.x >= x && p.x <= x + width && p.y >= y && p.y <= y + height
  }
  if (region.kind === 'polygon') return pointInPolygon(p, region.points)
  return ringsContain(regionRings(region, toleranceMm), p)
}

/** Signed area of a flattened ring (counterclockwise positive). */
function ringArea(ring: readonly Point2[]): number {
  let sum = 0
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    sum += a.x * b.y - b.x * a.y
  }
  return sum / 2
}

/**
 * The outer rings of a region (depth 0: inside no other loop), largest first. A connector meets a
 * clip at these; a box or polygon has one.
 */
export function regionOuterRings(
  region: BoardRegion,
  toleranceMm = BOARD_ARC_TOLERANCE_MM,
): BoardPoint[][] {
  const rings = regionRings(region, toleranceMm)
  if (rings.length === 1) return rings
  const outer = rings.filter(
    (ring, index) =>
      !ring.length ||
      !rings.some((other, j) => j !== index && other.length >= 3 && pointInPolygon(ring[0], other)),
  )
  return outer.sort((a, b) => Math.abs(ringArea(b)) - Math.abs(ringArea(a)))
}

/** The area a region covers, even-odd (holes deducted), page mm². */
export function regionArea(region: BoardRegion, toleranceMm = BOARD_ARC_TOLERANCE_MM): number {
  const rings = regionRings(region, toleranceMm)
  let total = 0
  rings.forEach((ring, index) => {
    const depth = rings.filter(
      (other, j) =>
        j !== index && ring.length && other.length >= 3 && pointInPolygon(ring[0], other),
    ).length
    total += (depth % 2 === 0 ? 1 : -1) * Math.abs(ringArea(ring))
  })
  return total
}
