/**
 * Measures shared by the dimension annotations of views and the sketch dimensions of sketch
 * sessions: radius, diameter and arc length of an arc or circle, and the angle between two lines in
 * a chosen sector. Pure, in the caller's plane millimetres and radians; nothing reads a record. The
 * view resolver (`references/dimension-references`) and the sketch measure
 * (`geometry/sketch/dimensions`) both call these, so a radius drawn in a plan and one drawn in a
 * sketch read the same value.
 */
import { NUMERIC_TOLERANCE_MM as EPS } from '../config/tolerances'
import type { SketchCurve } from '../model/sketch'
import { isParallel } from './predicates'
import { arcGeometry, curveLength } from './sketch/curves'
import {
  addScaled,
  cross,
  distance,
  dot,
  lineIntersection,
  samePoint,
  sub,
  unit,
  type Point2,
} from './vec2'

/** A straight line through two points (the direction runs from `start` to `end`). */
export interface MeasuredLine {
  start: Point2
  end: Point2
}

/** One curved segment: its ends and its saved curve. */
export interface MeasuredCurveSegment {
  start: Point2
  end: Point2
  curve?: SketchCurve
}

/** Bulge tolerance of a circle's two half arcs (as `sketchCircle` of the grips). */
const CIRCLE_BULGE_TOLERANCE = 1e-9

/**
 * Whether a chain is a circle as the Circle tool draws it: closed, two vertices, two arcs of bulge
 * ±1 turning the same way.
 */
export function isCircleChain(chain: {
  vertices: readonly { curve?: SketchCurve }[]
  closed: boolean
}): boolean {
  if (!chain.closed || chain.vertices.length !== 2) return false
  const [a, b] = chain.vertices.map((vertex) => vertex.curve)
  return (
    a?.kind === 'arc' &&
    b?.kind === 'arc' &&
    Math.abs(Math.abs(a.bulge) - 1) <= CIRCLE_BULGE_TOLERANCE &&
    Math.abs(a.bulge - b.bulge) <= CIRCLE_BULGE_TOLERANCE
  )
}

/**
 * An arc (or the circle it is half of) as the radial and arc-length dimensions read it.
 * `circle`: the segment is one half of a circle chain (`isCircleChain`), and the dimension
 * measures the whole circle.
 */
export interface ArcMeasure {
  center: Point2
  radiusMm: number
  circle: boolean
  /** Angle of the segment's start point about `center`. */
  startAngle: number
  /** Signed central angle from start to end, counterclockwise positive. */
  sweep: number
  /** Angle of the arc's midpoint about `center`. */
  midAngle: number
  /** Half the arc's central angle, above zero (π / 2 for a circle's half). */
  halfSweep: number
  /** 1 when the arc runs counterclockwise from its start to its end vertex, else −1. */
  turn: 1 | -1
  /** Length along the arc (`curveLength`), or the circumference of a circle. */
  arcLengthMm: number
}

/** Why a curve has no radial or arc-length measure. */
export type ArcMeasureFailure =
  /** The segment is straight (an arc made straight). */
  | 'straight'
  /** A half-ellipse: no radius and no arc-length dimension ("A half-ellipse has no radius."). */
  | 'half-ellipse'
  /**
   * A spline: no radius (its curvature varies, SPL12) and no arc-length dimension through this
   * measure, whose dimension arc is concentric (a spline's length is `curveLength`).
   */
  | 'spline'
  /** The chord is shorter than the tolerance. */
  | 'zero-length'

/**
 * The arc of `segment` as a measure, or why it has none. `circle` says whether the segment is half
 * of a circle chain (`isCircleChain` of its chain); the radius is the same, the arc length is the
 * circumference.
 */
export function measureArc(
  segment: MeasuredCurveSegment,
  circle: boolean,
): ArcMeasure | { failure: ArcMeasureFailure } {
  if (segment.curve?.kind === 'half-ellipse') return { failure: 'half-ellipse' }
  if (segment.curve?.kind === 'spline') return { failure: 'spline' }
  if (segment.curve?.kind !== 'arc') return { failure: 'straight' }
  const arc = arcGeometry(segment.start, segment.end, segment.curve.bulge)
  if (!arc) return { failure: 'zero-length' }
  return {
    center: arc.center,
    radiusMm: arc.radius,
    circle,
    startAngle: arc.startAngle,
    sweep: arc.sweep,
    midAngle: arc.startAngle + arc.sweep / 2,
    halfSweep: Math.abs(arc.sweep) / 2,
    turn: arc.sweep < 0 ? -1 : 1,
    arcLengthMm: circle ? 2 * Math.PI * arc.radius : curveLength(segment),
  }
}

/** Whether `measureArc` gave a measure. */
export const isArcMeasure = (m: ArcMeasure | { failure: ArcMeasureFailure }): m is ArcMeasure =>
  !('failure' in m)

/** The value of a radial dimension: the radius, or twice it for a diameter. */
export const radialValueMm = (arc: ArcMeasure, kind: 'radius' | 'diameter'): number =>
  kind === 'diameter' ? 2 * arc.radiusMm : arc.radiusMm

/**
 * The leader of a radial dimension at `angle` (radians from the arc's midpoint, positive towards
 * the segment's end vertex): its unit direction from the centre and the point on the arc or circle
 * it ends at. An arc's leader stays within the arc; a circle's goes all round. `angle` is the
 * clamped angle drawn.
 */
export function radialLeader(
  arc: Pick<ArcMeasure, 'center' | 'radiusMm' | 'circle' | 'midAngle' | 'halfSweep' | 'turn'>,
  angle: number,
): { direction: Point2; point: Point2; angle: number } {
  const limit = arc.circle ? Math.PI : arc.halfSweep
  const placed = Math.min(limit, Math.max(-limit, Number.isFinite(angle) ? angle : 0))
  const at = arc.midAngle + arc.turn * placed
  const direction = { x: Math.cos(at), y: Math.sin(at) }
  return { direction, point: addScaled(arc.center, direction, arc.radiusMm), angle: placed }
}

/**
 * The leader angle of a radial dimension whose leader points at `cursor` (clamped to the arc,
 * wrapped on a circle). The midpoint (0) when the cursor is on the centre.
 */
export function radialLeaderAngle(
  arc: Pick<ArcMeasure, 'center' | 'circle' | 'midAngle' | 'halfSweep' | 'turn'>,
  cursor: Point2,
): number {
  const offset = sub(cursor, arc.center)
  if (Math.hypot(offset.x, offset.y) <= EPS) return 0
  let angle = arc.turn * (Math.atan2(offset.y, offset.x) - arc.midAngle)
  angle = Math.atan2(Math.sin(angle), Math.cos(angle))
  const limit = arc.circle ? Math.PI : arc.halfSweep
  return Math.min(limit, Math.max(-limit, angle))
}

/**
 * The signed offset of an arc-length dimension's arc through `cursor`: its distance from the
 * centre less the radius, positive away from the centre.
 */
export const arcLengthOffsetAt = (arc: Pick<ArcMeasure, 'center' | 'radiusMm'>, cursor: Point2) =>
  distance(cursor, arc.center) - arc.radiusMm

/**
 * The dimension arc of an arc-length dimension at `offsetMm`: concentric with the measured arc, at
 * radius `radiusMm + offsetMm` (null when that is not above zero), over the arc's angles (the full
 * circle for a circle), with its two end points. A circle's ends are both at its start angle.
 */
export function arcLengthDimensionArc(
  arc: ArcMeasure,
  offsetMm: number,
): { radiusMm: number; startAngle: number; sweep: number; start: Point2; end: Point2 } | null {
  const radiusMm = arc.radiusMm + offsetMm
  if (!(radiusMm > EPS)) return null
  const sweep = arc.circle ? arc.turn * 2 * Math.PI : arc.sweep
  const at = (angle: number) =>
    addScaled(arc.center, { x: Math.cos(angle), y: Math.sin(angle) }, radiusMm)
  return {
    radiusMm,
    startAngle: arc.startAngle,
    sweep,
    start: at(arc.startAngle),
    end: at(arc.startAngle + sweep),
  }
}

/**
 * The bulge that keeps `start` and `end` and gives the arc length `lengthMm`, bulging to the side
 * of `sign` (the sign of the arc's present bulge). Accepted from the chord (exclusive) up to half a
 * circle on that chord (π·c/2); null outside, or for a degenerate chord. The arc stays a minor arc
 * or a half circle, as `arcWithRadius` keeps it.
 */
export function bulgeForArcLength(
  start: Point2,
  end: Point2,
  lengthMm: number,
  sign: 1 | -1,
): number | null {
  const chord = distance(start, end)
  if (!(chord > EPS) || !Number.isFinite(lengthMm)) return null
  const half = (Math.PI * chord) / 2
  if (lengthMm <= chord + EPS || lengthMm > half + EPS) return null
  if (lengthMm >= half) return sign
  // L / c = (θ / 2) / sin(θ / 2), increasing in the sweep θ on (0, π]: bisect θ.
  const ratio = lengthMm / chord
  let low = 0,
    high = Math.PI
  for (let step = 0; step < 100; step++) {
    const theta = (low + high) / 2
    if (theta / 2 / Math.sin(theta / 2) < ratio) low = theta
    else high = theta
  }
  return sign * Math.tan((low + high) / 8)
}

/** Which of the four angles two crossing lines make: the sign along each line's direction. */
export interface AngleSector {
  first: 1 | -1
  second: 1 | -1
}

/** A measured angle between two rays from `center`, 0 to π exclusive. */
export interface AngleMeasure {
  center: Point2
  /** Unit direction of the first ray. */
  fromDirection: Point2
  /** Unit direction of the second ray. */
  toDirection: Point2
  valueRad: number
}

/** The unsigned angle between two unit directions, 0 to π. */
export const angleBetween = (u: Point2, v: Point2): number =>
  Math.atan2(Math.abs(cross(u, v)), dot(u, v))

/**
 * The centre of the angle two lines make: their shared end point exactly when they have one, else
 * the intersection of the lines. Null when either has no length or they are parallel.
 */
export function angleCenter(a: MeasuredLine, b: MeasuredLine): Point2 | null {
  if (distance(a.start, a.end) <= EPS || distance(b.start, b.end) <= EPS) return null
  if (isParallel(sub(a.end, a.start), sub(b.end, b.start))) return null
  // A shared end point is the centre exactly; the intersection would only be near it.
  const shared = [a.start, a.end].find(
    (point) => samePoint(point, b.start) || samePoint(point, b.end),
  )
  return shared ?? lineIntersection(a.start, a.end, b.start, b.end)?.point ?? null
}

/**
 * The angle of the sector `sector` between lines `a` and `b`: the rays from their intersection
 * along `sector.first` times `a`'s direction and `sector.second` times `b`'s. A sector covering θ
 * gives θ; its neighbour gives π − θ. Null when the lines are parallel or have no length.
 */
export function measureSectorAngle(
  a: MeasuredLine,
  b: MeasuredLine,
  sector: AngleSector,
): AngleMeasure | null {
  const center = angleCenter(a, b)
  if (!center) return null
  const ua = unit(sub(a.end, a.start))!,
    ub = unit(sub(b.end, b.start))!
  const fromDirection = { x: sector.first * ua.x, y: sector.first * ua.y }
  const toDirection = { x: sector.second * ub.x, y: sector.second * ub.y }
  return { center, fromDirection, toDirection, valueRad: angleBetween(fromDirection, toDirection) }
}

/**
 * The sector of lines `a` and `b` that `cursor` lies in (Revit's angular placement): the signs of
 * the cursor's offset from the intersection written in the two lines' directions. On a line the
 * sign is positive. Null when the lines are parallel or have no length.
 */
export function angleSectorAt(
  a: MeasuredLine,
  b: MeasuredLine,
  cursor: Point2,
): AngleSector | null {
  const center = angleCenter(a, b)
  if (!center) return null
  const ua = unit(sub(a.end, a.start))!,
    ub = unit(sub(b.end, b.start))!
  const v = sub(cursor, center)
  const det = cross(ua, ub)
  // v = α·ua + β·ub (Cramer's rule).
  const alpha = cross(v, ub) / det,
    beta = cross(ua, v) / det
  return { first: alpha < 0 ? -1 : 1, second: beta < 0 ? -1 : 1 }
}
