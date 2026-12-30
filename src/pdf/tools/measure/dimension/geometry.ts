/**
 * The geometry of the DI measure kinds (PDF-3 plan, "Measurement markups" > "Drawing"; the
 * builder's `DI` kinds): what two picks measure, how a Length string continues along its line, an
 * angle from two lines or three points, and the arc of Radius, Diameter and Arc length from a
 * picked arc or three points on it. Pure, page mm, angles in degrees where the saved geometry has
 * degrees.
 *
 * Strings follow the builder's continuous dimensions: one `measure-length` per segment, the string
 * derived from shared witness points on one dimension line (`walkDimensionString` of
 * `src/geometry/sketch/dimensions.ts`, used here unchanged).
 */
import {
  type StringSegment,
  type StringSegmentGeometry,
  walkDimensionString,
} from '../../../../geometry/sketch/dimensions'
import {
  addScaled,
  cross,
  distance,
  dot,
  lineIntersection,
  type Point2,
  perpendicular,
  sub,
  unit,
} from '../../../../geometry/vec2'
import type { PdfDocument } from '../../../model/document'
import type { PdfMarkupOfKind } from '../../../model/markup'
import type {
  PdfMeasureAngleGeometry,
  PdfMeasureArcLengthGeometry,
  PdfMeasureLengthGeometry,
  PdfMeasureRadiusGeometry,
} from '../../../model/measurement'
import type { PdfSnapArc } from '../../../snap/content'

/** Tolerances of the measure tools. */
export const PDF_MEASURE_DIMENSION_POLICY = Object.freeze({
  /** Two references are parallel (or square) within this sine of their angle (about 0.1°). */
  parallelSine: 0.002,
  /** Points closer than this are the same point, paper mm. */
  samePointMm: 1e-6,
  /** The smallest length or radius the tools draw, paper mm. */
  minimumMm: 1e-3,
})

const { parallelSine, samePointMm, minimumMm } = PDF_MEASURE_DIMENSION_POLICY

/** A straight reference: a segment of the PDF's linework, of a markup or of a measurement. */
export interface MeasureLine {
  start: Point2
  end: Point2
}

/** One pick of a measure tool: the (snapped) point and the straight reference it lies on, if any. */
export interface MeasurePick {
  point: Point2
  /** Set when the pick lies on a straight reference (a Nearest snap on a segment). */
  line: MeasureLine | null
}

const direction = (line: MeasureLine): Point2 | null => unit(sub(line.end, line.start), minimumMm)

/** Whether two directions are parallel within the policy's sine. */
export const parallelDirections = (u: Point2, v: Point2): boolean =>
  Math.abs(cross(u, v)) <= parallelSine

/** Whether two straight references are parallel. */
export function parallelLines(p: MeasureLine, q: MeasureLine): boolean {
  const u = direction(p),
    v = direction(q)
  return !!u && !!v && parallelDirections(u, v)
}

/** The foot of `point` on the infinite line of `line`. */
export function footOnLine(point: Point2, line: MeasureLine): Point2 {
  const u = direction(line)
  if (!u) return { ...line.start }
  return addScaled(line.start, u, dot(sub(point, line.start), u))
}

/**
 * The witness points of two Length picks. Two parallel references, a point then a reference and a
 * reference then a point measure square to the reference: `a` is the first pick, and `b` is that
 * far from it across the reference. Two references that are not parallel and two plain points
 * measure from point to point. Null when the witnesses coincide. The second pick's own point may
 * lie off a → b: `stringWitnessMm` is its distance.
 */
export function lengthWitnesses(
  first: MeasurePick,
  second: MeasurePick,
): { a: Point2; b: Point2 } | null {
  const a = { ...first.point }
  const b = secondWitness(first, second)
  return distance(a, b) > minimumMm ? { a, b } : null
}

function secondWitness(first: MeasurePick, second: MeasurePick): Point2 {
  const across = second.line ? direction(second.line) : null
  const along = first.line ? direction(first.line) : null
  if (first.line && second.line)
    return parallelLines(first.line, second.line)
      ? footOnLine(first.point, second.line)
      : { ...second.point }
  if (second.line && across) return footOnLine(first.point, second.line)
  if (first.line && along) {
    const square = perpendicular(along)
    return addScaled(first.point, square, dot(sub(second.point, first.point), square))
  }
  return { ...second.point }
}

/** The signed distance of `point` from the line a → b, positive to its left (the saved offset). */
export function lengthOffsetAt(a: Point2, b: Point2, point: Point2): number {
  const u = unit(sub(b, a), minimumMm)
  return u ? cross(u, sub(point, a)) : 0
}

/** The point the dimension line of a → b passes through at `offsetMm` (beside `a`). */
export function lengthLinePoint(a: Point2, b: Point2, offsetMm: number): Point2 {
  const u = unit(sub(b, a), minimumMm) ?? { x: 1, y: 0 }
  return addScaled(a, perpendicular(u), offsetMm)
}

// ── Strings ──────────────────────────────────────────────────────────────────────────────────

/** A Length string while drawing: witness positions along one line, from `origin` along `direction`. */
export interface MeasureStringLine {
  origin: Point2
  /** Unit vector. */
  direction: Point2
}

/**
 * Where a snapped pick lies along a string's line: a point projects square onto the line, wherever
 * it is, and a straight reference counts where it crosses the line. Null for a reference that is
 * not square to the line: it is no reference of this string.
 */
export function stringPosition(line: MeasureStringLine, pick: MeasurePick): number | null {
  if (!pick.line) return dot(sub(pick.point, line.origin), line.direction)
  const u = direction(pick.line)
  if (!u || Math.abs(dot(u, line.direction)) > parallelSine) return null
  const hit = lineIntersection(
    line.origin,
    addScaled(line.origin, line.direction, 1),
    pick.line.start,
    pick.line.end,
  )
  return hit ? hit.t : null
}

/** The index of `at` in `positions` (the string already holds it), or -1. */
export const stringPositionIndex = (positions: readonly number[], at: number): number =>
  positions.findIndex((p) => Math.abs(p - at) <= minimumMm)

/**
 * The saved witness start of a picked point (DS9): its signed distance from the string's line, on
 * the axis of `offsetMm`.
 */
export const stringWitnessMm = (line: MeasureStringLine, point: Point2): number =>
  cross(line.direction, sub(point, line.origin))

type StringSegmentFields = Pick<
  PdfMeasureLengthGeometry,
  'a' | 'b' | 'offsetMm' | 'witnessAMm' | 'witnessBMm'
>

/**
 * The segments of a string: the positions in order along the line, one length per neighbouring
 * pair, each a → b along `direction`, all at one offset (so they share one dimension line).
 * `witnessesMm[i]` is the witness start of `positions[i]`; a witness start of 0 is not written.
 */
export function stringSegmentGeometries(
  line: MeasureStringLine,
  positions: readonly number[],
  witnessesMm: readonly number[],
  offsetMm: number,
): StringSegmentFields[] {
  const sorted = positions
    .map((at, index) => ({ at, witnessMm: witnessesMm[index] }))
    .sort((p, q) => p.at - q.at)
  const out: StringSegmentFields[] = []
  for (let k = 0; k + 1 < sorted.length; k++) {
    const start = sorted[k],
      end = sorted[k + 1]
    if (end.at - start.at <= minimumMm) continue
    out.push({
      a: addScaled(line.origin, line.direction, start.at),
      b: addScaled(line.origin, line.direction, end.at),
      offsetMm,
      ...(Math.abs(start.witnessMm) > samePointMm ? { witnessAMm: start.witnessMm } : {}),
      ...(Math.abs(end.witnessMm) > samePointMm ? { witnessBMm: end.witnessMm } : {}),
    })
  }
  return out
}

/** One witness of a placed string: a segment end. */
export interface LengthWitnessRef {
  id: string
  end: 'a' | 'b'
  point: Point2
}

/** A placed string: its segments in order along its line, and the witnesses between them. */
export interface PlacedMeasureString {
  /** Markup ids in order along the line. */
  ids: string[]
  /** `points[i]` and `points[i + 1]` are the witnesses of `ids[i]`. */
  points: Point2[]
  /** Unit direction of the string, first witness to last. */
  direction: Point2
  /** The dimension line's signed offset from the witness line, along `perpendicular(direction)`. */
  offsetMm: number
}

type LengthMarkup = PdfMarkupOfKind<'measure-length'>

const lengthSegmentGeometry = (markup: LengthMarkup): StringSegmentGeometry => {
  const { a, b, offsetMm } = markup.geometry
  const u = unit(sub(b, a), minimumMm)
  return {
    points: [a, b],
    line: u ? { point: addScaled(a, perpendicular(u), offsetMm), direction: u } : null,
  }
}

/**
 * The string of the Length markup `id` (Select string, Continue, shared witness grips): the Length
 * markups of its page walked through shared witness points on one dimension line
 * (`walkDimensionString`), whatever they saved. Null when `id` is no Length markup.
 */
export function measureLengthString(
  document: Pick<PdfDocument, 'records'>,
  id: string,
): PlacedMeasureString | null {
  const markup = document.records.markups.find(
    (m): m is LengthMarkup => m.id === id && m.kind === 'measure-length',
  )
  if (!markup) return null
  const members = document.records.markups.filter(
    (m): m is LengthMarkup => m.kind === 'measure-length' && m.pageId === markup.pageId,
  )
  const byId = new Map(members.map((m) => [m.id, m]))
  const segments: StringSegment<LengthWitnessRef>[] = members.map((m) => ({
    id: m.id,
    refs: [
      { id: m.id, end: 'a', point: m.geometry.a },
      { id: m.id, end: 'b', point: m.geometry.b },
    ],
  }))
  const same = (p: Point2, q: Point2) => distance(p, q) <= samePointMm
  const walked = walkDimensionString(segments, id, {
    related: (r, s) => same(r.point, s.point),
    sameWitness: (_r, p, _s, q) => !!p && !!q && same(p, q),
    geometry: (segment) => lengthSegmentGeometry(byId.get(segment.id)!),
    toleranceMm: 1e-4,
  })
  if (!walked?.line) return null
  const points = walked.points.map((p) => ({ ...(p as Point2) }))
  const dir = walked.line.direction
  return {
    ids: walked.ids,
    points,
    direction: { ...dir },
    offsetMm: cross(dir, sub(walked.line.point, points[0])),
  }
}

/**
 * The ends of its string that the Length markup `id` can be continued from (DS7): both for a string
 * of one, the matching end for the first or last segment, none in the middle or for anything else.
 */
export function lengthContinueEnds(
  document: Pick<PdfDocument, 'records'>,
  id: string,
): ('start' | 'end')[] {
  const string = measureLengthString(document, id)
  if (!string) return []
  return [
    ...(string.ids[0] === id ? (['start'] as const) : []),
    ...(string.ids[string.ids.length - 1] === id ? (['end'] as const) : []),
  ]
}

// ── Angle ────────────────────────────────────────────────────────────────────────────────────

/**
 * The angle between two rays from `vertex` along `u` and `v` that holds the cursor (the builder's
 * "the side the cursor is on is measured"): each ray may be reversed, so one of the four sectors
 * two crossing lines make is measured. `armMm` are the arm lengths of the unreversed rays.
 */
export function angleTowardCursor(
  vertex: Point2,
  u: Point2,
  v: Point2,
  arms: { a: number; b: number },
  cursor: Point2,
): PdfMeasureAngleGeometry | null {
  const radiusMm = distance(vertex, cursor)
  if (!(radiusMm > minimumMm)) return null
  const c = sub(cursor, vertex)
  let best: { su: number; sv: number } | null = null
  for (const su of [1, -1])
    for (const sv of [1, -1]) {
      const p = { x: u.x * su, y: u.y * su },
        q = { x: v.x * sv, y: v.y * sv }
      // The cursor lies in the sector from p to q (the smaller one) when it is on q's side of p
      // and on p's side of q.
      const turn = Math.sign(cross(p, q))
      if (turn === 0) continue
      if (cross(p, c) * turn >= 0 && cross(c, q) * turn >= 0) best = { su, sv }
    }
  if (!best) return null
  const armA = best.su > 0 && arms.a > minimumMm ? arms.a : radiusMm
  const armB = best.sv > 0 && arms.b > minimumMm ? arms.b : radiusMm
  return {
    vertex: { ...vertex },
    a: addScaled(vertex, { x: u.x * best.su, y: u.y * best.su }, armA),
    b: addScaled(vertex, { x: v.x * best.sv, y: v.y * best.sv }, armB),
    radiusMm,
  }
}

/**
 * The vertex and rays of the angle between two straight references picked at `p1` and `p2`: the
 * crossing of their lines, and each ray towards its pick. Null for parallel lines.
 */
export function angleFromLines(
  first: { line: MeasureLine; at: Point2 },
  second: { line: MeasureLine; at: Point2 },
): { vertex: Point2; u: Point2; v: Point2; arms: { a: number; b: number } } | null {
  if (parallelLines(first.line, second.line)) return null
  const hit = lineIntersection(first.line.start, first.line.end, second.line.start, second.line.end)
  if (!hit) return null
  const vertex = hit.point
  const ray = (line: MeasureLine, at: Point2) => {
    const along = direction(line)!
    const toward = sub(at, vertex)
    return dot(toward, along) >= 0 ? along : { x: -along.x, y: -along.y }
  }
  return {
    vertex,
    u: ray(first.line, first.at),
    v: ray(second.line, second.at),
    arms: { a: distance(vertex, first.at), b: distance(vertex, second.at) },
  }
}

/** The angle of three points (start, vertex, end) with its arc through the cursor. */
export function angleFromPoints(
  a: Point2,
  vertex: Point2,
  b: Point2,
  cursor: Point2,
): PdfMeasureAngleGeometry | null {
  if (distance(a, vertex) <= minimumMm || distance(b, vertex) <= minimumMm) return null
  const radiusMm = distance(vertex, cursor)
  return radiusMm > minimumMm ? { vertex: { ...vertex }, a: { ...a }, b: { ...b }, radiusMm } : null
}

// ── Arcs ─────────────────────────────────────────────────────────────────────────────────────

const DEG = 180 / Math.PI

/** Degrees in [0, 360). */
export function normalizeDegrees(degrees: number): number {
  const turned = ((degrees % 360) + 360) % 360
  return turned >= 360 - 1e-9 ? 0 : turned
}

/** The direction of `point` from `center`, degrees in [0, 360). */
export const degreesToward = (center: Point2, point: Point2): number =>
  normalizeDegrees(Math.atan2(point.y - center.y, point.x - center.x) * DEG)

/**
 * The circle through three points, as the arc from the first through the second to the third.
 * Null when the points lie on one line or two coincide.
 */
export function arcThroughPoints(p1: Point2, p2: Point2, p3: Point2): PdfSnapArc | null {
  const d = 2 * cross(sub(p2, p1), sub(p3, p1))
  if (Math.abs(d) <= minimumMm * minimumMm) return null
  const b = sub(p2, p1),
    c = sub(p3, p1)
  const b2 = dot(b, b),
    c2 = dot(c, c)
  const center = { x: p1.x + (c.y * b2 - b.y * c2) / d, y: p1.y + (b.x * c2 - c.x * b2) / d }
  const radiusMm = distance(center, p1)
  if (!(radiusMm > minimumMm) || !Number.isFinite(radiusMm)) return null
  const angle = (p: Point2) => Math.atan2(p.y - center.y, p.x - center.x)
  const startAngle = angle(p1)
  // Counterclockwise when p1 → p2 → p3 turns left.
  const ccw = d > 0
  const turnTo = (p: Point2) => {
    const raw = angle(p) - startAngle
    const t = ((raw % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)
    return ccw ? t : t - 2 * Math.PI
  }
  return { center, radiusMm, startAngle, sweep: turnTo(p3) }
}

/** The arc in the saved form of Arc length: start and a positive sweep, degrees. */
export function arcDegrees(arc: PdfSnapArc): { startDeg: number; sweepDeg: number } {
  const sweep = Math.max(-2 * Math.PI, Math.min(2 * Math.PI, arc.sweep))
  const start = sweep >= 0 ? arc.startAngle : arc.startAngle + sweep
  const sweepDeg = Math.min(360, Math.abs(sweep) * DEG)
  return { startDeg: normalizeDegrees(start * DEG), sweepDeg }
}

/** A Radius or Diameter of `arc` with its leader toward the cursor. */
export function radiusGeometry(arc: PdfSnapArc, cursor: Point2): PdfMeasureRadiusGeometry {
  return {
    center: { ...arc.center },
    radiusMm: arc.radiusMm,
    angleDeg: distance(arc.center, cursor) > minimumMm ? degreesToward(arc.center, cursor) : 0,
  }
}

/** An Arc length of `arc` with its dimension arc through the cursor (outside or inside). */
export function arcLengthGeometry(arc: PdfSnapArc, cursor: Point2): PdfMeasureArcLengthGeometry {
  return {
    center: { ...arc.center },
    radiusMm: arc.radiusMm,
    ...arcDegrees(arc),
    offsetMm: distance(arc.center, cursor) - arc.radiusMm,
  }
}

/** The point at `degrees` on a circle. */
export function polarPoint(center: Point2, radiusMm: number, degrees: number): Point2 {
  const t = degrees / DEG
  return { x: center.x + radiusMm * Math.cos(t), y: center.y + radiusMm * Math.sin(t) }
}
