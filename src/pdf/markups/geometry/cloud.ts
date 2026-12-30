/**
 * Cloud outlines (Bluebeam's cloud, PDF `/BE /C`): a closed ring divided into chords of about the
 * markup's arc length, each chord bridged by a circular arc bulging outward. A polygon or a
 * rectangle keeps its corners as chord ends (each edge is divided on its own); an ellipse is
 * divided evenly along its perimeter.
 */
import type { Point2 } from '../../../geometry/vec2'
import { signedArea } from '../../../geometry/vec2'
import { MARKUP_GEOMETRY } from './policy'

/** One scallop: from `start` to `end` about `center`, `sweep` radians (positive: counter-clockwise). */
export interface CloudArc {
  start: Point2
  end: Point2
  center: Point2
  radius: number
  /** Angle of `start` about `center`, radians. */
  startAngle: number
  sweep: number
}

/** A cubic Bézier piece: start, two controls, end. */
export type CubicPiece = [Point2, Point2, Point2, Point2]

/** The angle each scallop sweeps (180°: half circles). */
export const CLOUD_ARC_SWEEP_RAD = Math.PI

const MIN_CHORD_MM = 1e-6

/** The chord ends along `ring` (closed, no repeated first point), ending back on the first. */
function divisionPoints(ring: readonly Point2[], arcLengthMm: number, corners: boolean): Point2[] {
  const arc = Math.max(arcLengthMm, MIN_CHORD_MM * 10)
  const edges: [Point2, Point2, number][] = []
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    if (length > MIN_CHORD_MM) edges.push([a, b, length])
  }
  if (!edges.length) return []
  const points: Point2[] = [edges[0][0]]
  if (corners) {
    for (const [a, b, length] of edges) {
      const n = Math.max(1, Math.round(length / arc))
      for (let k = 1; k <= n; k++)
        points.push(
          k === n ? b : { x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n },
        )
    }
    return points
  }
  const perimeter = edges.reduce((sum, edge) => sum + edge[2], 0)
  const n = Math.max(3, Math.round(perimeter / arc))
  const step = perimeter / n
  let edge = 0
  let walked = 0
  for (let k = 1; k < n; k++) {
    const target = k * step
    while (edge < edges.length - 1 && walked + edges[edge][2] < target) walked += edges[edge++][2]
    const [a, b, length] = edges[edge]
    const t = Math.min(1, Math.max(0, (target - walked) / length))
    points.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
  }
  points.push(edges[0][0])
  return points
}

/**
 * The scallops along a closed `ring` (no repeated first point) with chords of about `arcLengthMm`.
 * `corners`: every ring vertex is a chord end (polygons and rectangles); otherwise the chords are
 * spread evenly over the perimeter (ellipses). Consecutive arcs share their ends and the last ends
 * on the first's start.
 */
export function cloudArcs(
  ring: readonly Point2[],
  arcLengthMm: number,
  corners = true,
): CloudArc[] {
  if (ring.length < 3) return []
  const points = divisionPoints(ring, arcLengthMm, corners)
  const direction = signedArea(ring) >= 0 ? 1 : -1
  const half = CLOUD_ARC_SWEEP_RAD / 2
  const arcs: CloudArc[] = []
  for (let i = 0; i + 1 < points.length; i++) {
    const start = points[i]
    const end = points[i + 1]
    const dx = end.x - start.x
    const dy = end.y - start.y
    const chord = Math.hypot(dx, dy)
    if (chord <= MIN_CHORD_MM) continue
    // Outward: right of the edge on a counter-clockwise ring, left on a clockwise one.
    const outward = { x: (direction * dy) / chord, y: (-direction * dx) / chord }
    const radius = chord / 2 / Math.sin(half)
    const inset = radius * Math.cos(half)
    const center = {
      x: (start.x + end.x) / 2 - outward.x * inset,
      y: (start.y + end.y) / 2 - outward.y * inset,
    }
    arcs.push({
      start,
      end,
      center,
      radius,
      startAngle: Math.atan2(start.y - center.y, start.x - center.x),
      sweep: direction * CLOUD_ARC_SWEEP_RAD,
    })
  }
  return arcs
}

/** The point at angle `angle` on `arc`'s circle. */
const onArc = (arc: CloudArc, angle: number): Point2 => ({
  x: arc.center.x + arc.radius * Math.cos(angle),
  y: arc.center.y + arc.radius * Math.sin(angle),
})

/** Pieces of one arc within the flattening tolerance. */
function arcPieces(arc: CloudArc): number {
  const { curveToleranceMm: tolerance, maxCurvePieces } = MARKUP_GEOMETRY
  if (!(arc.radius > tolerance)) return 2
  const step = 2 * Math.acos(1 - tolerance / arc.radius)
  return Math.min(maxCurvePieces, Math.max(2, Math.ceil(Math.abs(arc.sweep) / step)))
}

/** The arc's points after its start (its end last, exact). */
export function flattenCloudArc(arc: CloudArc): Point2[] {
  const n = arcPieces(arc)
  const points: Point2[] = []
  for (let k = 1; k < n; k++) points.push(onArc(arc, arc.startAngle + (arc.sweep * k) / n))
  points.push(arc.end)
  return points
}

/** The cloud as a closed ring for drawing, filling and picking (no repeated first point). */
export function cloudRing(arcs: readonly CloudArc[]): Point2[] {
  if (!arcs.length) return []
  const ring: Point2[] = [arcs[0].start]
  for (const arc of arcs) ring.push(...flattenCloudArc(arc))
  ring.pop()
  return ring
}

/** The arc as cubic Béziers of at most 90° each (export's appearance streams). */
export function cloudArcBeziers(arc: CloudArc): CubicPiece[] {
  const count = Math.max(1, Math.ceil(Math.abs(arc.sweep) / (Math.PI / 2) - 1e-9))
  const step = arc.sweep / count
  const k = (4 / 3) * Math.tan(step / 4)
  const pieces: CubicPiece[] = []
  for (let i = 0; i < count; i++) {
    const a0 = arc.startAngle + step * i
    const a1 = a0 + step
    const p0 = i === 0 ? arc.start : onArc(arc, a0)
    const p3 = i === count - 1 ? arc.end : onArc(arc, a1)
    const r = arc.radius
    pieces.push([
      p0,
      { x: p0.x - k * r * Math.sin(a0), y: p0.y + k * r * Math.cos(a0) },
      { x: p3.x + k * r * Math.sin(a1), y: p3.y - k * r * Math.cos(a1) },
      p3,
    ])
  }
  return pieces
}
