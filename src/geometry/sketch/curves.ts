/**
 * Curved sketch segments (conventions in docs/tasks/sketch-curves/CRV-1-note.md): circular arcs
 * stored as a DXF bulge and half-ellipses whose first axis is the chord. Pure, no record or editor
 * knowledge. Every function takes a `CurveSegment` whose `curve` may be absent (a straight line),
 * so callers walk straight and curved segments through one API.
 *
 * Conventions: millimeters, X right / Y up; angles radians counterclockwise from +X.
 * - Arc: bulge = tan(sweep / 4), sweep signed counterclockwise from start to end. A positive
 *   bulge bulges to the right of start → end (start (0, 0), end (10, 0), bulge 1 passes (5, −5)).
 * - Half-ellipse: center at the chord midpoint, first semi-axis a = chord / 2 along the chord,
 *   second semi-axis b = ratio · a; side 1 is the half travelled counterclockwise (bulges right,
 *   like a positive bulge), side −1 bulges left. Ratio 1, side s is the arc of bulge s.
 * - Parameter t ∈ [0, 1] from start to end: linear on a line, proportional to the angle on an arc,
 *   to the eccentric angle on a half-ellipse (t = 0.5 is the apex).
 * - Spline: a clamped cubic B-spline saved in the chord frame (`model/spline.ts`); t is the
 *   spline's own parameter (not proportional to length). The maths lives in `./spline`; this module
 *   dispatches to it.
 * - Reversal moves the curve to the other end vertex and negates it; a reflection negates it. For
 *   arcs and half-ellipses the two are the same change; a spline reverses its knots and points
 *   (`reverseCurve`) and mirrors only its points (`mirrorCurve`).
 */
import {
  NUMERIC_TOLERANCE_MM,
  SKETCH_CURVE_CHORD_TOLERANCE_MM,
  SKETCH_CURVE_LIMITS,
  SKETCH_CURVE_MAX_PIECES,
} from '../../config/editor-policy'
import { SPLINE_DERIVED_TOLERANCE_MM } from '../../config/tolerances'
import type { SketchCurve } from '../../model/sketch'
import { mirrorSplineData, reverseSplineData, splineDataErrors } from '../../model/spline'
import {
  intersectParametric,
  type ParametricCurve,
  splineAreaTerm,
  splineArcRanges,
  splineArcPieceDistance,
  splineClosestPoint,
  splineCurvatureAt,
  splineDerivatives,
  splineHullBox,
  splineLength,
  splineParameterAtFraction,
  splineParametric,
  splinePointAt,
  splineStationaryParameters,
  splineTangentParameters,
  splitSplineData,
  flattenSpline,
  worldFitPoints,
  worldSpline,
  type WorldSpline,
} from './spline'
import {
  add,
  addScaled,
  cross,
  distance,
  dot,
  lerp,
  lineIntersection,
  orientation,
  perpendicular,
  pointLineDistance,
  projectPointOnSegment,
  scale,
  sub,
  type Point2,
} from '../vec2'

/**
 * The curve of the segment that starts at a vertex (saved on that vertex); absent: straight. The
 * saved type lives with the sketch records (`src/model/sketch.ts`, schema 27) and is re-exported here.
 */
export type { SketchCurve }

/** One segment as the curve functions read it: two end points and an optional curve. */
export interface CurveSegment {
  start: Point2
  end: Point2
  curve?: SketchCurve
}

export interface ArcGeometry {
  center: Point2
  radius: number
  /** Angle of the start point about the center. */
  startAngle: number
  /** Angle of the end point about the center (startAngle + sweep, not normalised). */
  endAngle: number
  /** Signed central angle from start to end, counterclockwise positive; |sweep| < 2π. */
  sweep: number
}

export interface HalfEllipseGeometry {
  center: Point2
  /** Unit vector along the chord (start → end): the first axis. */
  axis: Point2
  /** First semi-axis (half the chord). */
  firstSemiAxis: number
  /** Second semi-axis (ratio · first). */
  secondSemiAxis: number
  side: 1 | -1
}

export interface CurveBounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export interface CurvePoint {
  point: Point2
  /** Segment parameter in [0, 1]. */
  t: number
}

export interface CurveClosestPoint extends CurvePoint {
  distance: number
}

export interface CurveExtreme extends CurvePoint {
  /** dot(point, direction). */
  value: number
}

interface CurveIntersection {
  point: Point2
  /** Parameter on the first segment. */
  t: number
  /** Parameter on the second segment. */
  u: number
}

export interface CurveIntersections {
  /** Isolated contact points (crossings, tangencies, shared ends) or the ends of an overlap, by t. */
  hits: CurveIntersection[]
  /** The two segments share a stretch of positive length (collinear, same circle, same ellipse). */
  overlap: boolean
}

export interface CurveSnapPoints {
  /** Arc and half-ellipse: the center of the circle or ellipse; line: null. */
  center: Point2 | null
  /**
   * Arc: points at 0°, 90°, 180°, 270° about the center that lie on the segment; half-ellipse:
   * the apex (the end of the second axis). End points are excluded (vertex snaps own them).
   */
  quadrants: Point2[]
  /** The point halfway along the segment (on the curve). */
  midpoint: Point2
  /** A spline's interior fit points (snap targets, SPL9); absent for other kinds. */
  fitPoints?: Point2[]
}

/** A closed sketch shape as vertices and the curves starting at them (curve i: points i → i + 1). */
export interface ClosedCurveShape {
  points: [Point2, Point2]
  curves: [SketchCurve, SketchCurve]
}

const TAU = 2 * Math.PI

const copy = (p: Point2): Point2 => ({ x: p.x, y: p.y })
const clamp01 = (value: number) => Math.min(1, Math.max(0, value))
const positiveModulo = (value: number, modulus: number) => ((value % modulus) + modulus) % modulus
const polar = (center: Point2, radius: number, angle: number): Point2 => ({
  x: center.x + radius * Math.cos(angle),
  y: center.y + radius * Math.sin(angle),
})

// ----- Resolution -------------------------------------------------------------------------------

type Resolved =
  | { kind: 'line'; start: Point2; end: Point2 }
  | ({ kind: 'arc'; start: Point2; end: Point2 } & ArcGeometry)
  | ({ kind: 'ellipse'; start: Point2; end: Point2; normal: Point2 } & HalfEllipseGeometry)
  | { kind: 'spline'; start: Point2; end: Point2; spline: WorldSpline }

/**
 * Center, radius and angles of the arc from `start` to `end` with `bulge`, or null for a straight
 * segment (bulge 0, non-finite, or a chord no longer than `toleranceMm`).
 */
export function arcGeometry(
  start: Point2,
  end: Point2,
  bulge: number,
  toleranceMm = NUMERIC_TOLERANCE_MM,
): ArcGeometry | null {
  const chordVector = sub(end, start),
    chord = Math.hypot(chordVector.x, chordVector.y)
  if (!Number.isFinite(bulge) || bulge === 0 || !(chord > toleranceMm)) return null
  const sweep = 4 * Math.atan(bulge)
  const radius = (chord * (1 + bulge * bulge)) / (4 * Math.abs(bulge))
  // Signed distance of the center from the chord midpoint along the left normal.
  const offset = (chord * (1 - bulge * bulge)) / (4 * bulge)
  const center = addScaled(
    { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
    perpendicular(chordVector),
    offset / chord,
  )
  const startAngle = Math.atan2(start.y - center.y, start.x - center.x)
  return { center, radius, startAngle, endAngle: startAngle + sweep, sweep }
}

/** Center and axes of the half-ellipse on the chord `start → end`, or null for a degenerate chord. */
export function halfEllipseGeometry(
  start: Point2,
  end: Point2,
  ratio: number,
  side: 1 | -1,
  toleranceMm = NUMERIC_TOLERANCE_MM,
): HalfEllipseGeometry | null {
  const chordVector = sub(end, start),
    chord = Math.hypot(chordVector.x, chordVector.y)
  if (!(chord > toleranceMm) || !(ratio > 0) || !Number.isFinite(ratio)) return null
  return {
    center: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 },
    axis: scale(chordVector, 1 / chord),
    firstSemiAxis: chord / 2,
    secondSemiAxis: (ratio * chord) / 2,
    side,
  }
}

function resolve(segment: CurveSegment): Resolved {
  const { start, end, curve } = segment
  if (curve?.kind === 'arc') {
    const arc = arcGeometry(start, end, curve.bulge)
    if (arc) return { kind: 'arc', start, end, ...arc }
  } else if (curve?.kind === 'half-ellipse') {
    const ellipse = halfEllipseGeometry(start, end, curve.ratio, curve.side)
    if (ellipse)
      return { kind: 'ellipse', start, end, normal: perpendicular(ellipse.axis), ...ellipse }
  } else if (curve?.kind === 'spline') {
    if (distance(start, end) > NUMERIC_TOLERANCE_MM)
      return { kind: 'spline', start, end, spline: worldSpline(start, end, curve) }
  }
  return { kind: 'line', start, end }
}

/** Point of a resolved segment at t; t = 0 and 1 return copies of the end points exactly. */
function pointOf(r: Resolved, t: number): Point2 {
  if (t === 0) return copy(r.start)
  if (t === 1) return copy(r.end)
  if (r.kind === 'line') return lerp(r.start, r.end, t)
  if (r.kind === 'arc') return polar(r.center, r.radius, r.startAngle + r.sweep * t)
  if (r.kind === 'spline') return splinePointAt(r.spline, t)
  const s = Math.PI * t
  return add(
    r.center,
    add(
      scale(r.axis, -r.firstSemiAxis * Math.cos(s)),
      scale(r.normal, -r.side * r.secondSemiAxis * Math.sin(s)),
    ),
  )
}

/** dP/dt (not normalised). */
function derivativeOf(r: Resolved, t: number): Point2 {
  if (r.kind === 'line') return sub(r.end, r.start)
  if (r.kind === 'arc') {
    const angle = r.startAngle + r.sweep * t,
      factor = r.sweep * r.radius
    return { x: -factor * Math.sin(angle), y: factor * Math.cos(angle) }
  }
  if (r.kind === 'spline') return splineDerivatives(r.spline, t, 1)[1]
  const s = Math.PI * t
  return scale(
    add(
      scale(r.axis, r.firstSemiAxis * Math.sin(s)),
      scale(r.normal, -r.side * r.secondSemiAxis * Math.cos(s)),
    ),
    Math.PI,
  )
}

/** Arc parameter of a direction angle about the center, or null outside the sweep. */
function arcParameterOfAngle(
  r: Extract<Resolved, { kind: 'arc' }>,
  angle: number,
  slack = 0,
): number | null {
  const span = Math.abs(r.sweep)
  const offset = positiveModulo(Math.sign(r.sweep) * (angle - r.startAngle), TAU)
  if (offset <= span + slack) return Math.min(1, offset / span)
  if (TAU - offset <= slack) return 0
  return null
}

// ----- Evaluation -------------------------------------------------------------------------------

/** Point at parameter t (clamped to [0, 1]). */
export function curvePointAt(segment: CurveSegment, t: number): Point2 {
  return pointOf(resolve(segment), clamp01(t))
}

/** Unit tangent in the direction of travel at t, or null on a zero-length segment. */
export function curveTangentAt(segment: CurveSegment, t: number): Point2 | null {
  const derivative = derivativeOf(resolve(segment), clamp01(t)),
    size = Math.hypot(derivative.x, derivative.y)
  return size > 0 ? scale(derivative, 1 / size) : null
}

/**
 * Signed curvature at t (1/mm, positive turning counterclockwise, as a positive bulge): 0 for a
 * line and where the derivative vanishes.
 */
export function curveCurvatureAt(segment: CurveSegment, t: number): number {
  const r = resolve(segment)
  const at = clamp01(t)
  if (r.kind === 'line') return 0
  if (r.kind === 'arc') return Math.sign(r.sweep) / r.radius
  if (r.kind === 'spline') return splineCurvatureAt(r.spline, at)
  const s = Math.PI * at
  const d1 = derivativeOf(r, at)
  const d2 = scale(
    add(
      scale(r.axis, r.firstSemiAxis * Math.cos(s)),
      scale(r.normal, r.side * r.secondSemiAxis * Math.sin(s)),
    ),
    Math.PI * Math.PI,
  )
  const speed = Math.hypot(d1.x, d1.y)
  return speed > 0 ? cross(d1, d2) / speed ** 3 : 0
}

/**
 * Complete elliptic integral of the second kind E(m), m = k², by the arithmetic-geometric mean
 * (exact to double precision).
 */
function ellipticE(m: number): number {
  let a = 1,
    b = Math.sqrt(1 - m),
    sum = m / 2,
    power = 0.5
  for (let step = 0; step < 40; step += 1) {
    const c = (a - b) / 2
    if (Math.abs(c) < 1e-16) break
    const nextA = (a + b) / 2
    b = Math.sqrt(a * b)
    a = nextA
    power *= 2
    sum += power * c * c
  }
  return (Math.PI / (2 * a)) * (1 - sum)
}

/**
 * Length along the segment (exact for lines, arcs and half-ellipses; adaptive Gauss–Legendre to
 * about 1e-9 mm for a spline).
 */
export function curveLength(segment: CurveSegment): number {
  const r = resolve(segment)
  if (r.kind === 'line') return distance(r.start, r.end)
  if (r.kind === 'arc') return r.radius * Math.abs(r.sweep)
  if (r.kind === 'spline') return splineLength(r.spline)
  const major = Math.max(r.firstSemiAxis, r.secondSemiAxis),
    minor = Math.min(r.firstSemiAxis, r.secondSemiAxis)
  return 2 * major * ellipticE(1 - (minor / major) ** 2)
}

/** The point halfway along the segment (t = 0.5, except a spline: halfway by length). */
export function curveMidpoint(segment: CurveSegment): Point2 {
  return midpointOf(resolve(segment))
}

function midpointOf(r: Resolved): Point2 {
  return r.kind === 'spline'
    ? splinePointAt(r.spline, splineParameterAtFraction(r.spline, 0.5))
    : pointOf(r, 0.5)
}

/**
 * The parameter `fraction` (0 to 1) of the way along the segment by length: the same fraction on a
 * line and an arc, solved by length on a half-ellipse and a spline.
 */
export function curveParameterAtFraction(segment: CurveSegment, fraction: number): number {
  const r = resolve(segment)
  const f = clamp01(fraction)
  if (r.kind === 'line' || r.kind === 'arc' || f === 0 || f === 1) return f
  if (r.kind === 'spline') return splineParameterAtFraction(r.spline, f)
  // Half-ellipse: bisect the length from the start (monotonic in t).
  const total = curveLength(segment)
  const partial = (t: number) => {
    let sum = 0
    const steps = 64
    for (let i = 0; i < steps; i += 1) {
      const a = (t * i) / steps,
        b = (t * (i + 1)) / steps
      for (const [x, w] of [
        [-0.7745966692414834, 0.5555555555555556],
        [0, 0.8888888888888888],
        [0.7745966692414834, 0.5555555555555556],
      ]) {
        const d = derivativeOf(r, (a + b) / 2 + ((b - a) / 2) * x)
        sum += ((w * (b - a)) / 2) * Math.hypot(d.x, d.y)
      }
    }
    return sum
  }
  let low = 0,
    high = 1
  for (let step = 0; step < 50; step += 1) {
    const mid = (low + high) / 2
    if (partial(mid) < f * total) low = mid
    else high = mid
  }
  return (low + high) / 2
}

/** Stationary parameters of dot(P(t), direction) inside (0, 1). */
function stationaryParameters(r: Resolved, direction: Point2): number[] {
  if (r.kind === 'line') return []
  if (r.kind === 'spline')
    return direction.x === 0 && direction.y === 0
      ? []
      : splineStationaryParameters(r.spline, direction)
  if (r.kind === 'arc') {
    const base = Math.atan2(direction.y, direction.x),
      result: number[] = []
    if (direction.x === 0 && direction.y === 0) return []
    for (const angle of [base, base + Math.PI]) {
      const t = arcParameterOfAngle(r, angle)
      if (t !== null && t > 0 && t < 1) result.push(t)
    }
    return result
  }
  // f(s) = −a cos s (axis·d) − side b sin s (normal·d); f'(s) = 0 at tan s = side b (n·d) / (a (u·d)).
  const along = dot(r.axis, direction),
    across = dot(r.normal, direction)
  if (along === 0 && across === 0) return []
  const s = positiveModulo(
    Math.atan2(r.side * r.secondSemiAxis * across, r.firstSemiAxis * along),
    Math.PI,
  )
  const t = s / Math.PI
  return t > 0 && t < 1 ? [t] : []
}

/**
 * The lowest and highest points of the segment along `direction` (any length): value =
 * dot(point, direction). For revolve side tests and face extremes.
 */
export function curveExtremesAlong(
  segment: CurveSegment,
  direction: Point2,
): { min: CurveExtreme; max: CurveExtreme } {
  return extremesOf(resolve(segment), direction)
}

function extremesOf(r: Resolved, direction: Point2): { min: CurveExtreme; max: CurveExtreme } {
  const candidates = [0, 1, ...stationaryParameters(r, direction)].map((t) => {
    const point = pointOf(r, t)
    return { point, t, value: dot(point, direction) }
  })
  let min = candidates[0],
    max = candidates[0]
  for (const candidate of candidates) {
    if (candidate.value < min.value) min = candidate
    if (candidate.value > max.value) max = candidate
  }
  return { min, max }
}

/** Exact axis-aligned bounds of the segment. */
export function curveBounds(segment: CurveSegment): CurveBounds {
  const x = curveExtremesAlong(segment, { x: 1, y: 0 }),
    y = curveExtremesAlong(segment, { x: 0, y: 1 })
  return { minX: x.min.value, minY: y.min.value, maxX: x.max.value, maxY: y.max.value }
}

/**
 * Signed area between the chord and the curve: positive when the curve bulges to the right of
 * start → end (a positive bulge or side 1). A loop's signed area is the shoelace sum of its chords
 * plus these terms (`curvedLoopSignedArea`); counterclockwise is positive.
 */
export function curveAreaTerm(segment: CurveSegment): number {
  const r = resolve(segment)
  if (r.kind === 'line') return 0
  if (r.kind === 'arc') return ((r.radius * r.radius) / 2) * (r.sweep - Math.sin(r.sweep))
  if (r.kind === 'spline') return splineAreaTerm(r.spline)
  return (r.side * Math.PI * r.firstSemiAxis * r.secondSemiAxis) / 2
}

/** The segment's share of a loop's signed area: its shoelace chord term plus `curveAreaTerm`. */
function curveSegmentSignedArea(segment: CurveSegment): number {
  return (
    (segment.start.x * segment.end.y - segment.end.x * segment.start.y) / 2 + curveAreaTerm(segment)
  )
}

/** Signed area of a closed loop of segments (each segment's end is the next one's start). */
export function curvedLoopSignedArea(segments: readonly CurveSegment[]): number {
  let sum = 0
  for (const segment of segments) sum += curveSegmentSignedArea(segment)
  return sum
}

// ----- Closest point ----------------------------------------------------------------------------

function closestOnEllipse(r: Extract<Resolved, { kind: 'ellipse' }>, p: Point2): number {
  // Coarse scan of the eccentric angle, then Newton on g(s) = (P − p) · P'(s).
  const samples = 32
  let best = 0,
    bestDistance = Number.POSITIVE_INFINITY
  for (let index = 0; index <= samples; index += 1) {
    const value = distance(pointOf(r, index / samples), p)
    if (value < bestDistance) {
      bestDistance = value
      best = index / samples
    }
  }
  let s = best * Math.PI
  for (let step = 0; step < 30; step += 1) {
    const cos = Math.cos(s),
      sin = Math.sin(s)
    const offset = add(
      scale(r.axis, -r.firstSemiAxis * cos),
      scale(r.normal, -r.side * r.secondSemiAxis * sin),
    )
    const d1 = add(
      scale(r.axis, r.firstSemiAxis * sin),
      scale(r.normal, -r.side * r.secondSemiAxis * cos),
    )
    const toPoint = sub(add(r.center, offset), p)
    const g = dot(toPoint, d1),
      gPrime = dot(d1, d1) - dot(toPoint, offset)
    if (!(gPrime > 0)) break
    const next = Math.min(Math.PI, Math.max(0, s - g / gPrime))
    if (Math.abs(next - s) < 1e-15) break
    s = next
  }
  return s / Math.PI
}

function closestOf(r: Resolved, p: Point2): CurveClosestPoint {
  let t: number
  if (r.kind === 'line') t = projectPointOnSegment(p, r.start, r.end).t
  else if (r.kind === 'arc') {
    const offset = sub(p, r.center)
    const onSweep =
      offset.x === 0 && offset.y === 0 ? 0 : arcParameterOfAngle(r, Math.atan2(offset.y, offset.x))
    t = onSweep !== null ? onSweep : distance(p, r.start) <= distance(p, r.end) ? 0 : 1
  } else if (r.kind === 'spline') t = splineClosestPoint(r.spline, p).u
  else t = closestOnEllipse(r, p)
  const point = pointOf(r, t)
  return { point, t, distance: distance(point, p) }
}

/** Closest point of the segment to `p`, its parameter and distance. */
export function closestPointOnCurve(segment: CurveSegment, p: Point2): CurveClosestPoint {
  return closestOf(resolve(segment), p)
}

/** Whether `p` lies on the segment within `toleranceMm`. */
export function isPointOnCurve(
  segment: CurveSegment,
  p: Point2,
  toleranceMm = NUMERIC_TOLERANCE_MM,
): boolean {
  return closestPointOnCurve(segment, p).distance <= toleranceMm
}

// ----- Intersections ----------------------------------------------------------------------------

/** Parameter of a carrier point on the segment, or null when it is off the segment. */
function parameterOn(r: Resolved, p: Point2, toleranceMm: number): number | null {
  const closest = closestOf(r, p)
  return closest.distance <= toleranceMm ? closest.t : null
}

function addHit(
  hits: CurveIntersection[],
  a: Resolved,
  b: Resolved,
  point: Point2,
  toleranceMm: number,
) {
  const t = parameterOn(a, point, toleranceMm),
    u = parameterOn(b, point, toleranceMm)
  if (t === null || u === null) return
  if (hits.some((hit) => distance(hit.point, point) <= toleranceMm)) return
  hits.push({ point, t, u })
}

/** Ends of either segment lying on the other, and whether they bound a shared stretch. */
function overlapOrTouch(a: Resolved, b: Resolved, toleranceMm: number): CurveIntersections {
  const hits: CurveIntersection[] = []
  for (const point of [a.start, a.end, b.start, b.end]) addHit(hits, a, b, copy(point), toleranceMm)
  hits.sort((x, y) => x.t - y.t)
  let overlap = false
  for (let index = 1; index < hits.length && !overlap; index += 1) {
    const between = pointOf(a, (hits[index - 1].t + hits[index].t) / 2)
    if (
      distance(hits[index - 1].point, hits[index].point) > toleranceMm &&
      parameterOn(b, between, toleranceMm) !== null
    )
      overlap = true
  }
  return { hits, overlap }
}

function lineLine(
  a: Extract<Resolved, { kind: 'line' }>,
  b: Extract<Resolved, { kind: 'line' }>,
  toleranceMm: number,
): CurveIntersections {
  const lengthA = distance(a.start, a.end),
    lengthB = distance(b.start, b.end)
  if (lengthA <= toleranceMm || lengthB <= toleranceMm) return overlapOrTouch(a, b, toleranceMm)
  const hit = lineIntersection(a.start, a.end, b.start, b.end, toleranceMm)
  if (!hit) {
    const collinear =
      pointLineDistance(b.start, a.start, a.end) <= toleranceMm &&
      pointLineDistance(b.end, a.start, a.end) <= toleranceMm
    return collinear ? overlapOrTouch(a, b, toleranceMm) : { hits: [], overlap: false }
  }
  const hits: CurveIntersection[] = []
  addHit(hits, a, b, hit.point, toleranceMm)
  return { hits, overlap: false }
}

/** Points where the infinite line through `a` meets the circle of `b` (one point when tangent). */
function lineCircle(
  a: Extract<Resolved, { kind: 'line' }>,
  b: Extract<Resolved, { kind: 'arc' }>,
  toleranceMm: number,
): CurveIntersections {
  if (distance(a.start, a.end) <= toleranceMm) return overlapOrTouch(a, b, toleranceMm)
  const foot = projectPointOnSegment(b.center, a.start, a.end)
  const footPoint = lerp(a.start, a.end, foot.lineT)
  const height = distance(footPoint, b.center)
  const hits: CurveIntersection[] = []
  if (height > b.radius + toleranceMm) return { hits, overlap: false }
  if (height >= b.radius - toleranceMm) {
    // Tangent: the touching point on the circle above the foot of the perpendicular.
    const away = sub(footPoint, b.center),
      size = Math.hypot(away.x, away.y)
    addHit(
      hits,
      a,
      b,
      size > 0 ? addScaled(b.center, away, b.radius / size) : footPoint,
      toleranceMm,
    )
  } else {
    const half = Math.sqrt(b.radius * b.radius - height * height)
    const direction = scale(sub(a.end, a.start), 1 / distance(a.start, a.end))
    addHit(hits, a, b, addScaled(footPoint, direction, -half), toleranceMm)
    addHit(hits, a, b, addScaled(footPoint, direction, half), toleranceMm)
  }
  return { hits, overlap: false }
}

function circleCircle(
  a: Extract<Resolved, { kind: 'arc' }>,
  b: Extract<Resolved, { kind: 'arc' }>,
  toleranceMm: number,
): CurveIntersections {
  const between = sub(b.center, a.center),
    gap = Math.hypot(between.x, between.y)
  const hits: CurveIntersection[] = []
  if (gap <= toleranceMm && Math.abs(a.radius - b.radius) <= toleranceMm)
    return overlapOrTouch(a, b, toleranceMm)
  if (gap <= toleranceMm) return { hits, overlap: false }
  if (gap > a.radius + b.radius + toleranceMm || gap < Math.abs(a.radius - b.radius) - toleranceMm)
    return { hits, overlap: false }
  const axis = scale(between, 1 / gap)
  // Distance from a's center along the axis to the chord through the two points.
  const along = (gap * gap + a.radius * a.radius - b.radius * b.radius) / (2 * gap)
  const halfSquared = a.radius * a.radius - along * along
  const base = addScaled(a.center, axis, along)
  if (
    Math.abs(gap - (a.radius + b.radius)) <= toleranceMm ||
    Math.abs(gap - Math.abs(a.radius - b.radius)) <= toleranceMm ||
    halfSquared <= 0
  )
    addHit(hits, a, b, base, toleranceMm)
  else {
    const half = Math.sqrt(halfSquared),
      normal = perpendicular(axis)
    addHit(hits, a, b, addScaled(base, normal, half), toleranceMm)
    addHit(hits, a, b, addScaled(base, normal, -half), toleranceMm)
  }
  return { hits, overlap: false }
}

/** An upper bound on how far the curve departs from its chord pieces at `pieces` equal steps. */
function pieceDeviation(r: Resolved, pieces: number): number {
  if (r.kind === 'line') return 0
  if (r.kind === 'arc') return r.radius * (1 - Math.cos(Math.abs(r.sweep) / pieces / 2))
  if (r.kind === 'spline') return Number.POSITIVE_INFINITY
  const step = Math.PI / pieces
  return ((step * step) / 8) * Math.max(r.firstSemiAxis, r.secondSemiAxis)
}

const NUMERIC_PIECES = 48

/** Refines P_a(t) = P_b(u) by damped Gauss-Newton (Levenberg-Marquardt), clamped to [0, 1]². */
function refine(a: Resolved, b: Resolved, t0: number, u0: number) {
  let t = t0,
    u = u0
  let residual = sub(pointOf(a, t), pointOf(b, u))
  let error = Math.hypot(residual.x, residual.y)
  let damping = 1e-9
  for (let step = 0; step < 100 && error > 1e-12; step += 1) {
    const da = derivativeOf(a, t),
      db = derivativeOf(b, u)
    // J = [da, −db]; normal equations (JᵀJ + λ diag) δ = −Jᵀ F.
    const h11 = dot(da, da),
      h22 = dot(db, db),
      h12 = -dot(da, db)
    const g1 = dot(da, residual),
      g2 = -dot(db, residual)
    const scaleH = Math.max(h11, h22, 1e-30)
    const m11 = h11 + damping * scaleH,
      m22 = h22 + damping * scaleH
    const det = m11 * m22 - h12 * h12
    if (!(Math.abs(det) > 0)) {
      damping *= 10
      continue
    }
    const nextT = clamp01(t + (-g1 * m22 + g2 * h12) / det),
      nextU = clamp01(u + (-g2 * m11 + g1 * h12) / det)
    const nextResidual = sub(pointOf(a, nextT), pointOf(b, nextU))
    const nextError = Math.hypot(nextResidual.x, nextResidual.y)
    if (nextError < error) {
      const moved = Math.abs(nextT - t) + Math.abs(nextU - u)
      t = nextT
      u = nextU
      residual = nextResidual
      error = nextError
      damping = Math.max(damping / 10, 1e-15)
      if (moved < 1e-15) break
    } else {
      damping *= 10
      if (damping > 1e12) break
    }
  }
  return { t, u, error }
}

/** Intersections by subdivision into chord pieces and Newton refinement (any pair of kinds). */
function numericIntersections(a: Resolved, b: Resolved, toleranceMm: number): CurveIntersections {
  // Coincident curves (same ellipse, or an ellipse of ratio 1 on an arc's circle).
  const samples = [0.1, 0.3, 0.5, 0.7, 0.9]
  const onB = samples.filter((t) => parameterOn(b, pointOf(a, t), toleranceMm) !== null).length,
    onA = samples.filter((t) => parameterOn(a, pointOf(b, t), toleranceMm) !== null).length
  if (onB >= 2 || onA >= 2) return overlapOrTouch(a, b, toleranceMm)

  const found =
    a.kind === 'spline' || b.kind === 'spline'
      ? intersectParametric(parametricOf(a), parametricOf(b), toleranceMm)
      : pieceCandidates(a, b, toleranceMm)
  return mergeCandidates(a, b, found, toleranceMm)
}

/** The resolved segment as the kernel's intersection search reads it (boxes per parameter range). */
function parametricOf(r: Resolved): ParametricCurve {
  if (r.kind === 'spline') return splineParametric(r.spline)
  const point = (t: number) => pointOf(r, t),
    derivative = (t: number) => derivativeOf(r, t)
  // Chord box grown by the chord deviation bound h²/8 · max|P''| over the parameter step h.
  const bend =
    r.kind === 'line'
      ? 0
      : r.kind === 'arc'
        ? r.radius * r.sweep * r.sweep
        : Math.PI * Math.PI * Math.max(r.firstSemiAxis, r.secondSemiAxis)
  return {
    point,
    derivative,
    box: (t0, t1) => {
      const p = point(t0),
        q = point(t1)
      const grow = (bend * (t1 - t0) * (t1 - t0)) / 8
      return {
        minX: Math.min(p.x, q.x) - grow,
        minY: Math.min(p.y, q.y) - grow,
        maxX: Math.max(p.x, q.x) + grow,
        maxY: Math.max(p.y, q.y) + grow,
      }
    },
    breaks: r.kind === 'line' ? [0, 1] : [0, 0.25, 0.5, 0.75, 1],
  }
}

/** Candidate contacts by chord pieces and Newton refinement (lines, arcs, half-ellipses). */
function pieceCandidates(a: Resolved, b: Resolved, toleranceMm: number) {
  const pieces = NUMERIC_PIECES
  const pointsA = Array.from({ length: pieces + 1 }, (_, index) => pointOf(a, index / pieces)),
    pointsB = Array.from({ length: pieces + 1 }, (_, index) => pointOf(b, index / pieces))
  const reach = pieceDeviation(a, pieces) + pieceDeviation(b, pieces) + toleranceMm
  const found: { t: number; u: number; error: number; point: Point2 }[] = []
  for (let i = 0; i < pieces; i += 1) {
    const a1 = pointsA[i],
      a2 = pointsA[i + 1]
    for (let j = 0; j < pieces; j += 1) {
      const b1 = pointsB[j],
        b2 = pointsB[j + 1]
      if (
        Math.min(a1.x, a2.x) - reach > Math.max(b1.x, b2.x) ||
        Math.min(b1.x, b2.x) - reach > Math.max(a1.x, a2.x) ||
        Math.min(a1.y, a2.y) - reach > Math.max(b1.y, b2.y) ||
        Math.min(b1.y, b2.y) - reach > Math.max(a1.y, a2.y)
      )
        continue
      // Start from the pieces' crossing, else from their closest pair of points.
      let pieceT = 0.5,
        pieceU = 0.5,
        gap = 0
      const crossing = lineIntersection(a1, a2, b1, b2, 0)
      if (crossing && crossing.t >= 0 && crossing.t <= 1 && crossing.u >= 0 && crossing.u <= 1) {
        pieceT = crossing.t
        pieceU = crossing.u
      } else {
        const options = [
          { ...projectPointOnSegment(a1, b1, b2), side: 'a' as const, at: 0 },
          { ...projectPointOnSegment(a2, b1, b2), side: 'a' as const, at: 1 },
          { ...projectPointOnSegment(b1, a1, a2), side: 'b' as const, at: 0 },
          { ...projectPointOnSegment(b2, a1, a2), side: 'b' as const, at: 1 },
        ]
        const best = options.reduce((x, y) => (y.distance < x.distance ? y : x))
        gap = best.distance
        pieceT = best.side === 'a' ? best.at : best.t
        pieceU = best.side === 'a' ? best.t : best.at
      }
      if (gap > reach) continue
      const refined = refine(a, b, (i + pieceT) / pieces, (j + pieceU) / pieces)
      if (refined.error > toleranceMm) continue
      const point = scale(add(pointOf(a, refined.t), pointOf(b, refined.u)), 0.5)
      found.push({ ...refined, point })
    }
  }
  return found
}

/** Candidates merged into contacts (one per touching stretch), in `t` order. */
function mergeCandidates(
  a: Resolved,
  b: Resolved,
  candidates: readonly { t: number; u: number; error: number; point: Point2 }[],
  toleranceMm: number,
): CurveIntersections {
  const found = [...candidates]
  // Merge candidates of one contact: same point, or the curve between them stays on the other
  // (a tangency converges only to within the tolerance band along the common tangent).
  found.sort((x, y) => x.t - y.t)
  const hits: (CurveIntersection & { error: number })[] = []
  for (const candidate of found) {
    const previous = hits.find(
      (hit) =>
        distance(hit.point, candidate.point) <= toleranceMm ||
        (parameterOn(b, pointOf(a, (hit.t + candidate.t) / 2), toleranceMm) !== null &&
          parameterOn(a, pointOf(b, (hit.u + candidate.u) / 2), toleranceMm) !== null),
    )
    if (!previous)
      hits.push({ point: candidate.point, t: candidate.t, u: candidate.u, error: candidate.error })
    else if (candidate.error < previous.error) Object.assign(previous, candidate)
  }
  return { hits: hits.map(({ point, t, u }) => ({ point, t, u })), overlap: false }
}

/** Whether the cheap boxes of two resolved segments (a spline's control polygon) come within `tol`. */
function boxesMeet(a: Resolved, b: Resolved, toleranceMm: number): boolean {
  const box = (r: Resolved) => {
    if (r.kind === 'spline') return splineHullBox(r.spline)
    const bounds = curveBounds({ start: r.start, end: r.end, curve: undefined })
    if (r.kind === 'line') return bounds
    // Arcs and half-ellipses: their exact bounds.
    const x = extremesOf(r, { x: 1, y: 0 }),
      y = extremesOf(r, { x: 0, y: 1 })
    return { minX: x.min.value, minY: y.min.value, maxX: x.max.value, maxY: y.max.value }
  }
  const p = box(a),
    q = box(b)
  return (
    p.minX - toleranceMm <= q.maxX &&
    q.minX - toleranceMm <= p.maxX &&
    p.minY - toleranceMm <= q.maxY &&
    q.minY - toleranceMm <= p.maxY
  )
}

/**
 * Intersections of two segments of any kinds, with their parameters on both. Tangent contact
 * gives one hit; coincident stretches (collinear lines, arcs of one circle, halves of one ellipse)
 * give `overlap: true` with the stretch ends as hits; segments meeting only at shared ends give
 * those ends. Line–line, line–arc and arc–arc are closed-form; any pair with a half-ellipse is
 * found by subdivision and Newton refinement, any pair with a spline by the kernel's recursive
 * box subdivision and Newton refinement (`intersectParametric`).
 */
export function intersectCurves(
  first: CurveSegment,
  second: CurveSegment,
  toleranceMm = NUMERIC_TOLERANCE_MM,
): CurveIntersections {
  const a = resolve(first),
    b = resolve(second)
  let result: CurveIntersections
  if ((a.kind === 'spline' || b.kind === 'spline') && !boxesMeet(a, b, toleranceMm))
    return { hits: [], overlap: false }
  if (a.kind === 'line' && b.kind === 'line') result = lineLine(a, b, toleranceMm)
  else if (a.kind === 'line' && b.kind === 'arc') result = lineCircle(a, b, toleranceMm)
  else if (a.kind === 'arc' && b.kind === 'line') {
    const swapped = lineCircle(b, a, toleranceMm)
    result = {
      overlap: swapped.overlap,
      hits: swapped.hits.map((hit) => ({ point: hit.point, t: hit.u, u: hit.t })),
    }
  } else if (a.kind === 'arc' && b.kind === 'arc') result = circleCircle(a, b, toleranceMm)
  else result = numericIntersections(a, b, toleranceMm)
  result.hits.sort((x, y) => x.t - y.t)
  return result
}

// ----- Flattening -------------------------------------------------------------------------------

/**
 * The largest central angle of a chord of a circle of `radiusMm` whose sagitta stays within the
 * chord tolerance (π when the tolerance reaches the radius). Renderers use it to pick a smoothing
 * threshold above the flattening's step.
 */
function curveStepAngle(
  radiusMm: number,
  chordToleranceMm = SKETCH_CURVE_CHORD_TOLERANCE_MM,
): number {
  if (!(radiusMm > chordToleranceMm)) return Math.PI
  return Math.min(Math.PI, 2 * Math.acos(1 - chordToleranceMm / radiusMm))
}

/**
 * The adaptive flattening of a spline: points after the start, the end copied exactly. The cap is
 * `maxPieces` per polynomial piece (a spline through many points needs more than one arc does);
 * past it, equal parameter steps.
 */
function splineFlatPoints(
  r: Extract<Resolved, { kind: 'spline' }>,
  chordToleranceMm: number,
  maxPieces: number,
): Point2[] {
  const spans = Math.max(1, r.spline.knots.length - 2 * 4 + 1)
  const cap = Math.max(2, Math.floor(maxPieces)) * spans
  let points = flattenSpline(r.spline, Math.max(chordToleranceMm, 1e-6)).slice(1)
  if (points.length > cap)
    points = Array.from({ length: cap }, (_, index) => splinePointAt(r.spline, (index + 1) / cap))
  if (points.length < 2) points = [splinePointAt(r.spline, 0.5), points[points.length - 1]]
  points[points.length - 1] = copy(r.end)
  return points
}

/**
 * Number of straight pieces `flattenCurve` uses: 1 for a line, at least 2 for a curve (a spline:
 * adaptive, at most `maxPieces` per polynomial piece).
 */
export function flattenPieceCount(
  segment: CurveSegment,
  chordToleranceMm = SKETCH_CURVE_CHORD_TOLERANCE_MM,
  maxPieces = SKETCH_CURVE_MAX_PIECES,
): number {
  const r = resolve(segment)
  const cap = Math.max(2, Math.floor(maxPieces))
  if (r.kind === 'line') return 1
  if (r.kind === 'spline') return splineFlatPoints(r, chordToleranceMm, maxPieces).length
  if (r.kind === 'arc')
    return Math.min(
      cap,
      Math.max(2, Math.ceil(Math.abs(r.sweep) / curveStepAngle(r.radius, chordToleranceMm))),
    )
  // Chord deviation over an eccentric-angle step Δs is at most Δs² / 8 · max(a, b).
  const step = Math.sqrt((8 * chordToleranceMm) / Math.max(r.firstSemiAxis, r.secondSemiAxis))
  return Math.min(cap, Math.max(2, Math.ceil(Math.PI / step)))
}

/**
 * The segment as straight pieces: the points after the start, ending with an exact copy of the
 * end (so a chain's pieces concatenate after its first vertex). A line gives `[end]`. Pieces are
 * equal steps of t (a spline: adaptive steps); their deviation from the curve is at most
 * `chordToleranceMm` unless `maxPieces` caps them.
 */
export function flattenCurve(
  segment: CurveSegment,
  chordToleranceMm = SKETCH_CURVE_CHORD_TOLERANCE_MM,
  maxPieces = SKETCH_CURVE_MAX_PIECES,
): Point2[] {
  const r = resolve(segment)
  if (r.kind === 'spline') return splineFlatPoints(r, chordToleranceMm, maxPieces)
  const pieces = flattenPieceCount(segment, chordToleranceMm, maxPieces)
  const points: Point2[] = []
  for (let index = 1; index <= pieces; index += 1) points.push(pointOf(r, index / pieces))
  return points
}

/**
 * Upper bound of the turn between consecutive pieces of `flattenCurve` (radians): exact for an
 * arc, a curvature bound for a half-ellipse, 0 for a line. A smoothing threshold above it hides
 * the facet edges between pieces.
 */
export function flattenTurnAngle(
  segment: CurveSegment,
  chordToleranceMm = SKETCH_CURVE_CHORD_TOLERANCE_MM,
  maxPieces = SKETCH_CURVE_MAX_PIECES,
): number {
  const r = resolve(segment)
  if (r.kind === 'line') return 0
  if (r.kind === 'spline') {
    // The largest turn between consecutive pieces, measured.
    const points = [r.start, ...splineFlatPoints(r, chordToleranceMm, maxPieces)]
    let turn = 0
    for (let index = 2; index < points.length; index += 1) {
      const u = sub(points[index - 1], points[index - 2]),
        v = sub(points[index], points[index - 1])
      turn = Math.max(turn, Math.abs(Math.atan2(cross(u, v), dot(u, v))))
    }
    return turn
  }
  const pieces = flattenPieceCount(segment, chordToleranceMm, maxPieces)
  if (r.kind === 'arc') return Math.abs(r.sweep) / pieces
  const major = Math.max(r.firstSemiAxis, r.secondSemiAxis),
    minor = Math.min(r.firstSemiAxis, r.secondSemiAxis)
  return Math.min(Math.PI, (Math.PI / pieces) * (major / minor))
}

// ----- Construction -----------------------------------------------------------------------------

/**
 * Mirror-image curve (a reflection of the vertices, kept in order): the sign flips (a spline's
 * points negate their chord-frame `y`, SPL6).
 */
export function mirrorCurve<T extends SketchCurve | undefined>(curve: T): T {
  if (!curve) return curve
  if (curve.kind === 'arc') return { kind: 'arc', bulge: -curve.bulge } as T
  if (curve.kind === 'spline') return mirrorSplineData(curve) as T
  return { ...curve, side: -curve.side } as T
}

/**
 * The curve of the same segment walked from its end to its start (it moves to the other end
 * vertex): the sign flips, as for a mirror, for an arc and a half-ellipse; a spline reverses its
 * knots and points (`reverseSplineData`).
 */
export function reverseCurve<T extends SketchCurve | undefined>(curve: T): T {
  if (curve?.kind === 'spline') return reverseSplineData(curve) as T
  return mirrorCurve(curve)
}

/**
 * Whether a saved curve's values are finite and within `SKETCH_CURVE_LIMITS` (a spline: its saved
 * data is valid, `splineDataErrors`).
 */
export function curveWithinLimits(curve: SketchCurve): boolean {
  if (curve.kind === 'arc')
    return (
      Number.isFinite(curve.bulge) &&
      curve.bulge !== 0 &&
      Math.abs(curve.bulge) <= SKETCH_CURVE_LIMITS.maxAbsBulge
    )
  if (curve.kind === 'spline') return splineDataErrors({ ...curve }, 'spline').length === 0
  return (
    Number.isFinite(curve.ratio) &&
    curve.ratio >= SKETCH_CURVE_LIMITS.minRatio &&
    curve.ratio <= SKETCH_CURVE_LIMITS.maxRatio &&
    (curve.side === 1 || curve.side === -1)
  )
}

/**
 * The arc of radius `radiusMm` from `start` to `end` on the side of `sign` (1: counterclockwise,
 * bulging right; −1 bulging left). At most a half circle; null when the radius is below half the
 * chord (beyond `toleranceMm`) or the chord is degenerate. For the radius badge and drive edit.
 */
export function arcWithRadius(
  start: Point2,
  end: Point2,
  radiusMm: number,
  sign: 1 | -1,
  toleranceMm = NUMERIC_TOLERANCE_MM,
): SketchCurve | null {
  const chord = distance(start, end)
  if (!(chord > toleranceMm) || !Number.isFinite(radiusMm) || radiusMm < chord / 2 - toleranceMm)
    return null
  const sine = chord / (2 * radiusMm)
  if (sine >= 1) return { kind: 'arc', bulge: sign }
  return { kind: 'arc', bulge: sign * Math.tan(Math.asin(sine) / 2) }
}

/**
 * Bulge of the arc from `start` to `end` through `through` (Arc tool): 0 when `through` lies on the
 * chord between them, null when it coincides with an end or lies on the chord's line outside it.
 * The value may exceed 1 (more than a half circle); `arcSegments` splits such an arc.
 */
export function bulgeThroughPoint(
  start: Point2,
  end: Point2,
  through: Point2,
  toleranceMm = NUMERIC_TOLERANCE_MM,
): number | null {
  if (
    distance(start, end) <= toleranceMm ||
    distance(start, through) <= toleranceMm ||
    distance(end, through) <= toleranceMm
  )
    return null
  const toStart = sub(start, through),
    toEnd = sub(end, through)
  const side = orientation(start, end, through, toleranceMm)
  if (side === 0) return dot(toStart, toEnd) < 0 ? 0 : null
  // Inscribed angle: the arc through the point spans 2π − 2·∠(start, through, end).
  const inscribed = Math.atan2(Math.abs(cross(toStart, toEnd)), dot(toStart, toEnd))
  return -side * Math.tan((Math.PI - inscribed) / 2)
}

/**
 * Bulge of the arc about `center` from the angle of `start` to the angle of `end`, travelling
 * counterclockwise (`direction` 1) or clockwise (−1). The radius is the start's; the end's angle
 * only is used. Null when an end coincides with the center or the angles coincide (a full circle).
 * May exceed 1; see `arcSegments`.
 */
export function bulgeFromCenter(
  start: Point2,
  end: Point2,
  center: Point2,
  direction: 1 | -1,
  toleranceMm = NUMERIC_TOLERANCE_MM,
): number | null {
  if (distance(start, center) <= toleranceMm || distance(end, center) <= toleranceMm) return null
  const from = Math.atan2(start.y - center.y, start.x - center.x),
    to = Math.atan2(end.y - center.y, end.x - center.x)
  const sweep = positiveModulo(direction * (to - from), TAU)
  if (sweep * distance(start, center) <= toleranceMm) return null
  return direction * Math.tan(sweep / 4)
}

/**
 * The arc from `start` to `end` with `bulge` as savable segments: one segment while |bulge| ≤
 * `SKETCH_CURVE_LIMITS.maxAbsBulge`, else two halves split at the arc's midpoint. Bulge 0 gives
 * one straight segment.
 */
export function arcSegments(start: Point2, end: Point2, bulge: number): CurveSegment[] {
  if (bulge === 0 || !Number.isFinite(bulge)) return [{ start: copy(start), end: copy(end) }]
  if (Math.abs(bulge) <= SKETCH_CURVE_LIMITS.maxAbsBulge)
    return [{ start: copy(start), end: copy(end), curve: { kind: 'arc', bulge } }]
  const middle = curvePointAt({ start, end, curve: { kind: 'arc', bulge } }, 0.5)
  const half = Math.tan(Math.atan(bulge) / 2)
  return [
    { start: copy(start), end: middle, curve: { kind: 'arc', bulge: half } },
    { start: copy(middle), end: copy(end), curve: { kind: 'arc', bulge: half } },
  ]
}

/**
 * A circle as two vertices on a diameter (the first at `startAngle`) and two counterclockwise
 * half-circle arcs (bulge 1). Null when the radius is not above `toleranceMm`.
 */
export function circleShape(
  center: Point2,
  radiusMm: number,
  startAngle = 0,
  toleranceMm = NUMERIC_TOLERANCE_MM,
): ClosedCurveShape | null {
  if (!(radiusMm > toleranceMm) || !Number.isFinite(radiusMm)) return null
  return {
    points: [polar(center, radiusMm, startAngle), polar(center, radiusMm, startAngle + Math.PI)],
    curves: [
      { kind: 'arc', bulge: 1 },
      { kind: 'arc', bulge: 1 },
    ],
  }
}

/**
 * An ellipse as two vertices at the ends of its first axis (`axisEnd` and its opposite about
 * `center`) and two counterclockwise half-ellipses. Null when the first axis is degenerate or the
 * ratio of `secondSemiAxisMm` to the first semi-axis is outside `SKETCH_CURVE_LIMITS`.
 */
export function ellipseShape(
  center: Point2,
  axisEnd: Point2,
  secondSemiAxisMm: number,
  toleranceMm = NUMERIC_TOLERANCE_MM,
): ClosedCurveShape | null {
  const first = distance(center, axisEnd)
  if (!(first > toleranceMm)) return null
  const ratio = secondSemiAxisMm / first
  if (
    !Number.isFinite(ratio) ||
    ratio < SKETCH_CURVE_LIMITS.minRatio ||
    ratio > SKETCH_CURVE_LIMITS.maxRatio
  )
    return null
  const curve: SketchCurve = { kind: 'half-ellipse', ratio, side: 1 }
  return {
    points: [copy(axisEnd), { x: 2 * center.x - axisEnd.x, y: 2 * center.y - axisEnd.y }],
    curves: [curve, { ...curve }],
  }
}

// ----- Editing ----------------------------------------------------------------------------------

/**
 * The segment cut at parameter t into two segments of the same kind (lines into lines, arcs into
 * arcs of the same circle, splines into splines by knot insertion, exact: SPL11). Null when t is
 * not inside (0, 1), a piece would be no longer than `toleranceMm`, or the segment is a
 * half-ellipse: its pieces are partial ellipses, which the saved format cannot hold, so Split
 * refuses it.
 */
export function splitCurve(
  segment: CurveSegment,
  t: number,
  toleranceMm = NUMERIC_TOLERANCE_MM,
): [CurveSegment, CurveSegment] | null {
  if (!(t > 0 && t < 1)) return null
  const r = resolve(segment)
  if (r.kind === 'ellipse') return null
  const point = pointOf(r, t)
  if (distance(point, segment.start) <= toleranceMm || distance(point, segment.end) <= toleranceMm)
    return null
  if (r.kind === 'line')
    return [
      { start: copy(segment.start), end: point },
      { start: copy(point), end: copy(segment.end) },
    ]
  if (r.kind === 'spline') {
    const split = splitSplineData(segment.start, segment.end, segment.curve as SplineCurve, t)
    if (!split) return null
    return [
      {
        start: copy(segment.start),
        end: copy(split.point),
        curve: { kind: 'spline', ...split.first },
      },
      {
        start: copy(split.point),
        end: copy(segment.end),
        curve: { kind: 'spline', ...split.second },
      },
    ]
  }
  return [
    {
      start: copy(segment.start),
      end: point,
      curve: { kind: 'arc', bulge: Math.tan((r.sweep * t) / 4) },
    },
    {
      start: copy(point),
      end: copy(segment.end),
      curve: { kind: 'arc', bulge: Math.tan((r.sweep * (1 - t)) / 4) },
    },
  ]
}

/**
 * The segment moved `distanceMm` to its left (negative: right) as seen along start → end, same
 * kind: a line moves parallel; an arc keeps its center and sweep and changes its radius (null when
 * the radius would not stay above `toleranceMm`). A half-ellipse and a spline refuse (null): an
 * offset ellipse is not an ellipse, an offset spline not a spline (`offsetCurveChain` gives arcs).
 */
export function offsetCurve(
  segment: CurveSegment,
  distanceMm: number,
  toleranceMm = NUMERIC_TOLERANCE_MM,
): CurveSegment | null {
  const r = resolve(segment)
  if (r.kind === 'ellipse' || r.kind === 'spline') return null
  if (r.kind === 'line') {
    const chord = distance(r.start, r.end)
    if (!(chord > toleranceMm)) return null
    const shift = scale(perpendicular(sub(r.end, r.start)), distanceMm / chord)
    return { start: add(r.start, shift), end: add(r.end, shift) }
  }
  // Counterclockwise travel has the center on its left: moving left shrinks the radius.
  const radius = r.radius - Math.sign(r.sweep) * distanceMm
  if (!(radius > toleranceMm)) return null
  return {
    start: polar(r.center, radius, r.startAngle),
    end: polar(r.center, radius, r.endAngle),
    curve: segment.curve && { ...segment.curve },
  }
}

type SplineCurve = Extract<SketchCurve, { kind: 'spline' }>

/** The arc chain of a spline piece range as savable segments (each |bulge| within the limit). */
const arcPieceSegments = (piece: { start: Point2; end: Point2; bulge: number }): CurveSegment[] =>
  arcSegments(piece.start, piece.end, piece.bulge)

/**
 * A spline segment as a tangent-continuous chain of arcs (and lines) whose offset by `distanceMm`
 * (positive: left) stays within `toleranceMm` of the true offset of the spline: biarcs per knot
 * span, refined until 8 samples of the true offset per biarc lie within the tolerance of the offset
 * arcs. Null when an arc of the chain cannot be offset (its radius would not stay above
 * `NUMERIC_TOLERANCE_MM`: the spline is tighter than the distance there). For a line, an arc or a
 * half-ellipse: the segment itself, as one piece. The ends are the spline's own.
 */
export function splineArcChain(
  segment: CurveSegment,
  distanceMm = 0,
  toleranceMm = SPLINE_DERIVED_TOLERANCE_MM,
): CurveSegment[] | null {
  const r = resolve(segment)
  if (r.kind !== 'spline')
    return [{ ...segment, start: copy(segment.start), end: copy(segment.end) }]
  let tolerance = toleranceMm
  let result: CurveSegment[] | null = null
  for (let round = 0; round < 6; round += 1) {
    const ranges = splineArcRanges(r.spline, tolerance)
    let worst = 0
    let refused = false
    const pieces: CurveSegment[] = []
    for (const range of ranges) {
      const own = range.pieces.flatMap(arcPieceSegments)
      const moved = own.map((piece) => offsetCurve(piece, distanceMm, NUMERIC_TOLERANCE_MM))
      if (moved.some((piece) => !piece)) {
        refused = true
        break
      }
      for (let index = 1; index < 8 && distanceMm !== 0; index += 1) {
        const u = range.u0 + ((range.u1 - range.u0) * index) / 8
        const [point, derivative] = splineDerivatives(r.spline, u, 1)
        const size = Math.hypot(derivative.x, derivative.y)
        if (!(size > 0)) continue
        const target = addScaled(point, perpendicular(derivative), distanceMm / size)
        const gap = Math.min(
          ...moved.map((piece) =>
            piece!.curve?.kind === 'arc'
              ? splineArcPieceDistance(
                  { start: piece!.start, end: piece!.end, bulge: piece!.curve.bulge },
                  target,
                )
              : splineArcPieceDistance({ start: piece!.start, end: piece!.end, bulge: 0 }, target),
          ),
        )
        worst = Math.max(worst, gap)
      }
      pieces.push(...own)
    }
    if (refused) return null
    result = pieces
    if (worst <= toleranceMm) break
    tolerance /= 4
  }
  if (!result || !result.length) return null
  result[0] = { ...result[0], start: copy(segment.start) }
  const last = result.length - 1
  result[last] = { ...result[last], end: copy(segment.end) }
  return result
}

/**
 * The segment moved `distanceMm` to its left (negative: right) as a chain of segments: a line or an
 * arc as `offsetCurve` (one piece); a spline as arcs within `toleranceMm` of its true offset
 * (`splineArcChain`, SPL7), consecutive pieces sharing their end points exactly. Null when any piece
 * refuses (an arc whose radius would reach zero, a spline tighter than the distance somewhere) and
 * for a half-ellipse.
 */
export function offsetCurveChain(
  segment: CurveSegment,
  distanceMm: number,
  toleranceMm = SPLINE_DERIVED_TOLERANCE_MM,
): CurveSegment[] | null {
  const r = resolve(segment)
  if (r.kind !== 'spline') {
    const one = offsetCurve(segment, distanceMm)
    return one ? [one] : null
  }
  const chain = splineArcChain(segment, distanceMm, toleranceMm)
  if (!chain) return null
  const out: CurveSegment[] = []
  for (const piece of chain) {
    const moved = offsetCurve(piece, distanceMm)
    if (!moved) return null
    if (out.length) moved.start = copy(out[out.length - 1].end)
    out.push(moved)
  }
  return out
}

// ----- Snap points ------------------------------------------------------------------------------

/** Center, quadrant points and midpoint of the segment for snapping. */
export function curveSnapPoints(
  segment: CurveSegment,
  toleranceMm = NUMERIC_TOLERANCE_MM,
): CurveSnapPoints {
  const r = resolve(segment)
  const midpoint = midpointOf(r)
  if (r.kind === 'line') return { center: null, quadrants: [], midpoint }
  if (r.kind === 'spline') {
    const fits = worldFitPoints(r.start, r.end, segment.curve as SplineCurve).slice(1, -1)
    return { center: null, quadrants: [], midpoint, fitPoints: fits }
  }
  const interior = (point: Point2) =>
    distance(point, r.start) > toleranceMm && distance(point, r.end) > toleranceMm
  if (r.kind === 'ellipse') return { center: copy(r.center), quadrants: [midpoint], midpoint }
  const quadrants: Point2[] = []
  for (let quarter = 0; quarter < 4; quarter += 1) {
    const angle = (quarter * Math.PI) / 2
    if (arcParameterOfAngle(r, angle) === null) continue
    const point = polar(r.center, r.radius, angle)
    if (interior(point)) quadrants.push(point)
  }
  return { center: copy(r.center), quadrants, midpoint }
}

/**
 * Points of an arc or a spline where a line from `from` touches it (tangent points), ordered by
 * parameter. Empty for a line, a half-ellipse, or a point on or inside an arc's circle.
 */
export function curveTangentPoints(
  segment: CurveSegment,
  from: Point2,
  toleranceMm = NUMERIC_TOLERANCE_MM,
): CurvePoint[] {
  const r = resolve(segment)
  if (r.kind === 'spline')
    return splineTangentParameters(r.spline, from)
      .map((t) => ({ point: splinePointAt(r.spline, t), t }))
      .filter((hit) => distance(hit.point, from) > toleranceMm)
  if (r.kind !== 'arc') return []
  const gap = distance(from, r.center)
  if (gap <= r.radius + toleranceMm) return []
  const base = Math.atan2(from.y - r.center.y, from.x - r.center.x),
    spread = Math.acos(r.radius / gap)
  const result: CurvePoint[] = []
  for (const angle of [base - spread, base + spread]) {
    const t = arcParameterOfAngle(r, angle, toleranceMm / r.radius)
    if (t !== null) result.push({ point: polar(r.center, r.radius, angle), t })
  }
  return result.sort((x, y) => x.t - y.t)
}
