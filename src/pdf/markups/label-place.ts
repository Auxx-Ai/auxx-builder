/**
 * Where a label stands and where its leader goes. Pure: page mm, no document, no drawing.
 *
 * A labelled markup has a **place** (`labelPlaceOf`): its default label point (`home`, where the
 * label stands without a `labelOffset`), the **frame** an offset is read in, the **target** a leader
 * ends on and the leader's end style. An offset is saved in the frame of what it labels (LB17), so
 * the label follows the geometry when the geometry changes:
 *
 * - `axes`: from `home` along and across a direction (a Linear dimension's dimension line, a Radius
 *   or Diameter leader; page x and y for Area, Perimeter, Count and zones; a plain markup's frame).
 * - `arc`: along the dimension arc of an Angle or Arc length (arc length from its middle,
 *   counterclockwise positive) and off it (outward positive).
 * - `path`: a Linear's place along its path (LB6): `alongMm` the distance from the path's start,
 *   `acrossMm` off it (left of the path's direction positive). The only frame whose offset is not
 *   measured from `home`.
 *
 * Text sits at the label point as it sits at `home` today (a dimension's value a gap above the
 * point, an Area's centred on it); this module moves only the point.
 *
 * Leaders go through the engine shared with Auxx Builder (`src/geometry/label-leader.ts`): `away`
 * is its Line without a shoulder (straight from the box's edge, as before), `arc` its Arc, `elbow`
 * its Elbow. Length, Angle and Arc length labels carry the engine's frame (`leaderFrame`), so a
 * label slid along the dimension line past a witness sits on the line extended to it (Extend line,
 * DLB13). When a leader shows stays LB19's `labelIsAway`, passed to the engine as its decision.
 */
import {
  type LabelLeaderBox,
  type LabelLeaderFrame,
  type LabelLeaderResult,
  labelLeader as engineLeader,
  labelLeaderPath,
} from '../../geometry/label-leader'
import {
  add,
  distance as dist,
  dot,
  length as len,
  type Point2,
  scale,
  sub,
} from '../../geometry/vec2'
import type { PdfLabelLeader, PdfLabelOffset } from '../model/label-text'
import type { PdfMarkup } from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'
import { flattenVertices, pointInPolygon, signedArea2 } from '../model/polygon'
import { largestLoopIndex } from '../model/region'

/** Label placing constants, as fractions of the label's text height unless named otherwise. */
export const LABEL_PLACE = Object.freeze({
  /** The gap between a Count's drawing and its label (as `MEASURE_DRAWING.gap`). */
  textGap: 0.4,
  /** A label dropped within this of its default place snaps home (LB18; the offset is cleared). */
  snapHome: 0.75,
  /** ... and at least this many screen pixels, so it snaps when zoomed out too. */
  snapHomeMinPx: 6,
  /** Radius of the dot a takeoff or plain-markup leader ends in (LB7). */
  leaderDot: 0.2,
  /** A leader's line width, paper mm (thin, LB5), drawn at least one pixel wide. */
  leaderWidthMm: 0.18,
})

const DEG = Math.PI / 180
const polar = (center: Point2, radius: number, radians: number): Point2 => ({
  x: center.x + radius * Math.cos(radians),
  y: center.y + radius * Math.sin(radians),
})
/** An angle turned into (-π, π]. */
const wrapAngle = (radians: number): number => Math.atan2(Math.sin(radians), Math.cos(radians))

/** The frame a label offset is read in (see the module comment). */
export type LabelFrame =
  | { kind: 'axes'; origin: Point2; angleRad: number }
  | { kind: 'arc'; center: Point2; radiusMm: number; middleRad: number }
  | { kind: 'path'; points: Point2[] }

/** What a leader ends on: a point, the nearest point of lines (or loops), or a circle's edge. */
export type LabelLeaderTarget =
  | { kind: 'point'; at: Point2 }
  | { kind: 'lines'; lines: Point2[][]; closed: boolean }
  | { kind: 'circle'; center: Point2; radiusMm: number }

/** How a leader ends (LB7): a plain line for dimensions, a small dot otherwise. */
export type LabelLeaderEnd = 'line' | 'dot'

/** A range of offsets, frame mm, on each axis (`[min, max]`). */
export interface LabelOffsetRange {
  along: readonly [number, number]
  across: readonly [number, number]
}

/** A labelled markup's place (see the module comment). */
export interface LabelPlace {
  frame: LabelFrame
  /** The default label point, page mm. */
  home: Point2
  /** The direction the label runs along at `home`, radians (drawing turns it readable). */
  homeDirectionRad: number
  target: LabelLeaderTarget
  leaderEnd: LabelLeaderEnd
  /**
   * Dimensions with witness lines (LB19): the offsets between the witness lines (from the measured
   * thing to past the dimension line by the text height), where a moved label draws no leader.
   */
  witness?: LabelOffsetRange
  /**
   * Closed regions (Area, Perimeter, zones, closed shapes): the loops (even-odd); a label inside
   * draws no leader, since it stands in what it labels.
   */
  region?: Point2[][]
  /**
   * Length, Angle and Arc length (DLB13): the shared engine's frame, through which their leader
   * and Extend line go (`labelLeader`). Absent: a leader to `target` by shape only.
   */
  leaderFrame?: LabelLeaderFrame
}

/** The box a label is drawn in, page mm (as `MeasurementLabelBox`). */
export interface LabelBox {
  center: Point2
  halfWidthMm: number
  halfHeightMm: number
  rotationRad: number
}

/** A leader from a moved label to what it labels (LB5, LB7). */
export interface LabelLeader {
  from: Point2
  to: Point2
  /** The drawn line, `from` to `to`: those two, an elbow's three, or an arc's chords. */
  points: Point2[]
  end: LabelLeaderEnd
  /** The end dot's radius, page mm (`end: 'dot'`). */
  dotRadiusMm: number
  /**
   * Extend line (DLB2, DLB13): `points` are the dimension line (arc) run on from its end to the
   * label, drawn in the dimension's line pen instead of a leader; `end` is then `line`.
   */
  extendsLine?: true
}

/** A leader's line as segment pairs, for `BatchItemWriter.segments`. */
export const leaderSegments = (leader: LabelLeader): Point2[] =>
  leader.points.slice(1).flatMap((point, i) => [leader.points[i], point])

/** What a place needs besides the markup's geometry. */
export interface LabelPlaceInput {
  /** The label's text height, page mm (the witness range's margin, a Count's gap). */
  textHeightMm: number
  /**
   * Counts: how far right of the first point its drawing reaches, page mm (a footprint's extent,
   * else half the symbol); the label stands a gap beyond it. Default 0.
   */
  countReachMm?: number
}

// ── Paths ────────────────────────────────────────────────────────────────────────────────────

/** The length of a polyline. */
export function pathLength(points: readonly Point2[]): number {
  let total = 0
  for (let i = 1; i < points.length; i++) total += dist(points[i - 1], points[i])
  return total
}

/** The point at distance `s` along a polyline (clamped to its ends) and its segment's direction. */
export function pointAlongPath(
  points: readonly Point2[],
  s: number,
): { at: Point2; directionRad: number } {
  if (!points.length) return { at: { x: 0, y: 0 }, directionRad: 0 }
  let rest = Math.max(0, s)
  let direction = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const d = sub(points[i], a)
    const length = len(d)
    if (!(length > 0)) continue
    direction = Math.atan2(d.y, d.x)
    if (rest <= length) return { at: add(a, scale(d, rest / length)), directionRad: direction }
    rest -= length
  }
  return { at: points[points.length - 1], directionRad: direction }
}

/** The nearest point of a polyline (or a loop, `closed`) to `p`, its distance along it and side. */
export function nearestOnPath(
  points: readonly Point2[],
  p: Point2,
  closed = false,
): { at: Point2; alongMm: number; acrossMm: number } {
  let best = { at: points[0] ?? p, alongMm: 0, acrossMm: 0, distance: Number.POSITIVE_INFINITY }
  let walked = 0
  const count = closed ? points.length : points.length - 1
  for (let i = 0; i < count; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    const d = sub(b, a)
    const length = len(d)
    const t = length > 0 ? Math.min(1, Math.max(0, dot(sub(p, a), d) / (length * length))) : 0
    const at = add(a, scale(d, t))
    const distance = dist(p, at)
    if (distance < best.distance - 1e-12) {
      // Left of the segment's direction is positive.
      const side = length > 0 ? Math.sign(d.x * (p.y - a.y) - d.y * (p.x - a.x)) : 0
      best = { at, alongMm: walked + t * length, acrossMm: side * distance, distance }
    }
    walked += length
  }
  if (points.length === 1) best = { at: points[0], alongMm: 0, acrossMm: 0, distance: 0 }
  return { at: best.at, alongMm: best.alongMm, acrossMm: best.acrossMm }
}

// ── Default places ───────────────────────────────────────────────────────────────────────────

/** The area centroid of a ring (its vertex mean when degenerate): an Area's label point. */
export function ringCentroid(ring: readonly Point2[]): Point2 {
  const twice = signedArea2(ring)
  if (Math.abs(twice) < 1e-12) {
    const sum = ring.reduce((acc, p) => add(acc, p), { x: 0, y: 0 })
    return ring.length ? scale(sum, 1 / ring.length) : { x: 0, y: 0 }
  }
  let cx = 0
  let cy = 0
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]
    const q = ring[(i + 1) % ring.length]
    const c = p.x * q.y - q.x * p.y
    cx += (p.x + q.x) * c
    cy += (p.y + q.y) * c
  }
  return { x: cx / (3 * twice), y: cy / (3 * twice) }
}

/** A loop's name point: its centroid, or its vertex mean when the centroid is outside it. */
function loopLabelPoint(ring: readonly Point2[]): Point2 {
  if (!ring.length) return { x: 0, y: 0 }
  const centroid = ringCentroid(ring)
  if (pointInPolygon(centroid, ring) !== 'outside') return centroid
  const sum = ring.reduce((acc, p) => add(acc, p), { x: 0, y: 0 })
  return scale(sum, 1 / ring.length)
}

/** Where a zone's name stands (A8): the name point of its largest loop. */
export const zoneLabelPoint = (loops: readonly (readonly PdfMeasureVertex[])[]): Point2 =>
  loopLabelPoint(flattenVertices(loops[largestLoopIndex(loops)] ?? [], true))

/** A text rotation turned to read from left to right or bottom to top: in (-π/2, π/2]. */
export function readableRotation(radians: number): number {
  let t = Math.atan2(Math.sin(radians), Math.cos(radians))
  if (t > Math.PI / 2 + 1e-9) t -= Math.PI
  else if (t <= -Math.PI / 2 + 1e-9) t += Math.PI
  return t
}

/** Degrees in (-180, 180], the range `labelRotationDeg` is saved in. */
export function normalizeLabelRotation(degrees: number): number {
  const turn = ((degrees % 360) + 360) % 360
  return turn > 180 ? turn - 360 : turn
}

/** The direction of text level on a page shown at `pageRotationDeg` (clockwise), radians. */
export const pageLevelRad = (pageRotationDeg = 0): number => (pageRotationDeg * Math.PI) / 180

/**
 * The turn of a label's text, page radians: `ownDeg` from level on the page as shown, else Auto:
 * along `directionRad`, readable on the page as shown (a page turned by its rotation draws page mm
 * turned back, so "readable" is judged there, not on the raw page).
 */
export function labelTextRotation(
  directionRad: number,
  pageRotationDeg = 0,
  ownDeg?: number,
): number {
  const level = pageLevelRad(pageRotationDeg)
  if (ownDeg !== undefined) return level + (ownDeg * Math.PI) / 180
  return level + readableRotation(directionRad - level)
}

/**
 * The midpoint of the segment from vertex `a` to `b` (on the arc for a bulge) and its chord's
 * direction: a Linear's label point (its middle segment's).
 */
export function segmentMiddle(
  a: PdfMeasureVertex,
  b: Point2,
): { at: Point2; directionRad: number } {
  const chord = sub(b, a)
  const mid = scale(add(a, b), 0.5)
  const bulge = a.bulge ?? 0
  const directionRad = Math.atan2(chord.y, chord.x)
  const length = len(chord)
  if (!bulge || !(length > 0)) return { at: mid, directionRad }
  // The arc lies to the right of a → b for a counterclockwise (positive) bulge: sagitta = bulge × chord / 2.
  const sagitta = (bulge * length) / 2
  return {
    at: sub(mid, scale({ x: -chord.y / length, y: chord.x / length }, sagitta)),
    directionRad,
  }
}

/** The middle angle of an arc from `start` sweeping `sweep`, radians. */
const arcMiddle = (start: number, sweep: number) => start + sweep / 2

/** The witness range of an arc dimension (references: the measured things' radii). */
function arcWitness(
  radius: number,
  sweep: number,
  references: readonly number[],
  h: number,
): LabelOffsetRange {
  const half = (Math.abs(sweep) * radius) / 2
  const inner = Math.min(0, ...references.map((r) => r - radius))
  const outer = Math.max(0, ...references.map((r) => r - radius))
  return { along: [-half, half], across: [inner - h, outer + h] }
}

/** An `axes` place whose leader ends at `home` with a plain line (dimensions). */
function dimensionAxes(
  home: Point2,
  angleRad: number,
  witness?: LabelOffsetRange,
  leaderFrame?: LabelLeaderFrame,
): LabelPlace {
  return {
    frame: { kind: 'axes', origin: home, angleRad },
    home,
    homeDirectionRad: angleRad,
    target: { kind: 'point', at: home },
    leaderEnd: 'line',
    ...(witness ? { witness } : {}),
    ...(leaderFrame ? { leaderFrame } : {}),
  }
}

function arcPlace(
  center: Point2,
  radius: number,
  start: number,
  sweep: number,
  references: readonly number[],
  h: number,
): LabelPlace | null {
  if (!(radius > 0) || !sweep) return null
  const middle = arcMiddle(start, sweep)
  const home = polar(center, radius, middle)
  const halfSweepRad = Math.abs(sweep) / 2
  return {
    frame: { kind: 'arc', center, radiusMm: radius, middleRad: middle },
    home,
    homeDirectionRad: middle + Math.PI / 2,
    target: { kind: 'point', at: home },
    leaderEnd: 'line',
    witness: arcWitness(radius, sweep, references, h),
    leaderFrame: {
      kind: 'arc',
      home,
      center,
      radiusMm: radius,
      middleRad: middle,
      halfSweepRad,
      fullCircle: halfSweepRad >= Math.PI - 1e-9,
    },
  }
}

/** A closed region's place: `home` in page axes, the leader to the nearest loop edge (LB7). */
export function regionLabelPlace(rings: Point2[][], home: Point2): LabelPlace {
  return {
    frame: { kind: 'axes', origin: home, angleRad: 0 },
    home,
    homeDirectionRad: 0,
    target: { kind: 'lines', lines: rings, closed: true },
    leaderEnd: 'dot',
    region: rings,
  }
}

/**
 * A place from a precomputed default point and frame: the generic entry for the plain markups
 * (their default points and frames are `plain-label-place.ts`'s). `home` and the direction of the
 * markup's frame (a turned box's), the leader ending in a dot on `outline` (closed for shapes, open
 * for lines and polylines; a label inside a closed outline draws none).
 */
export function plainLabelPlace(
  home: Point2,
  angleRad: number,
  outline: Point2[],
  closed: boolean,
): LabelPlace {
  return {
    frame: { kind: 'axes', origin: home, angleRad },
    home,
    homeDirectionRad: angleRad,
    target: { kind: 'lines', lines: [outline], closed },
    leaderEnd: 'dot',
    ...(closed ? { region: [outline] } : {}),
  }
}

/**
 * The place of `markup`'s label: the DI dimensions, Area, Perimeter, Linear, Count and zones;
 * null for other kinds and for geometry that draws no label (an arc of no sweep, no points).
 */
export function labelPlaceOf(markup: PdfMarkup, input: LabelPlaceInput): LabelPlace | null {
  const h = input.textHeightMm
  switch (markup.kind) {
    case 'measure-length': {
      const { a, b, offsetMm, witnessAMm = 0, witnessBMm = 0 } = markup.geometry
      const ab = sub(b, a)
      const length = len(ab)
      const d = length > 0 ? scale(ab, 1 / length) : { x: 1, y: 0 }
      const n = { x: -d.y, y: d.x }
      const home = scale(add(add(a, scale(n, offsetMm)), add(b, scale(n, offsetMm))), 0.5)
      // The witness lines start `offsetMm` less their own distance behind the dimension line.
      const startA = witnessAMm - offsetMm
      const startB = witnessBMm - offsetMm
      const angleRad = Math.atan2(d.y, d.x)
      const along = { x: Math.cos(angleRad), y: Math.sin(angleRad) }
      return dimensionAxes(
        home,
        angleRad,
        {
          along: [-length / 2, length / 2],
          across: [Math.min(0, startA, startB) - h, Math.max(0, startA, startB) + h],
        },
        {
          kind: 'linear',
          home,
          along,
          across: { x: -along.y, y: along.x },
          witness: [add(home, scale(along, -length / 2)), add(home, scale(along, length / 2))],
        },
      )
    }
    case 'measure-radius':
    case 'measure-diameter': {
      const { center, radiusMm, angleDeg } = markup.geometry
      const t = angleDeg * DEG
      const tip = polar(center, radiusMm, t)
      const from =
        markup.kind === 'measure-diameter' ? polar(center, radiusMm, t + Math.PI) : center
      return dimensionAxes(scale(add(from, tip), 0.5), t)
    }
    case 'measure-angle': {
      const { vertex, a, b, radiusMm } = markup.geometry
      const ta = Math.atan2(a.y - vertex.y, a.x - vertex.x)
      const tb = Math.atan2(b.y - vertex.y, b.x - vertex.x)
      return arcPlace(
        vertex,
        radiusMm,
        ta,
        wrapAngle(tb - ta),
        [dist(a, vertex), dist(b, vertex)],
        h,
      )
    }
    case 'measure-arc-length': {
      const { center, radiusMm, startDeg, sweepDeg, offsetMm } = markup.geometry
      return arcPlace(
        center,
        radiusMm + offsetMm,
        startDeg * DEG,
        sweepDeg * DEG,
        [radiusMm, radiusMm],
        h,
      )
    }
    case 'measure-polylength': {
      const vertices = markup.geometry.points
      if (vertices.length < 2) return null
      const points = flattenVertices(vertices, false)
      const middle = Math.floor((vertices.length - 2) / 2)
      const near = nearestOnPath(points, segmentMiddle(vertices[middle], vertices[middle + 1]).at)
      const { at, directionRad } = pointAlongPath(points, near.alongMm)
      return {
        frame: { kind: 'path', points },
        home: at,
        homeDirectionRad: directionRad,
        target: { kind: 'lines', lines: [points], closed: false },
        leaderEnd: 'dot',
      }
    }
    case 'measure-area':
    case 'measure-perimeter':
    case 'zone': {
      const loops = markup.geometry.loops
      if (!loops.length) return null
      const rings = loops.map((loop) => flattenVertices(loop, true))
      const largest = rings[largestLoopIndex(loops)]
      return regionLabelPlace(
        rings,
        markup.kind === 'zone' ? loopLabelPoint(largest) : ringCentroid(largest),
      )
    }
    case 'measure-count': {
      const first = markup.geometry.points[0]
      if (!first) return null
      const reach = Math.max(0, input.countReachMm ?? 0)
      const home = { x: first.x + reach + LABEL_PLACE.textGap * h, y: first.y }
      return {
        frame: { kind: 'axes', origin: home, angleRad: 0 },
        home,
        homeDirectionRad: 0,
        target: { kind: 'circle', center: first, radiusMm: reach },
        leaderEnd: 'dot',
      }
    }
    default:
      return null
  }
}

// ── Offsets and page points ──────────────────────────────────────────────────────────────────

/** The page point of the label at `offset` (absent: `home`). */
export function labelPoint(place: LabelPlace, offset?: PdfLabelOffset): Point2 {
  if (!offset) return place.home
  const { frame } = place
  switch (frame.kind) {
    case 'axes': {
      const cos = Math.cos(frame.angleRad)
      const sin = Math.sin(frame.angleRad)
      return {
        x: frame.origin.x + offset.alongMm * cos - offset.acrossMm * sin,
        y: frame.origin.y + offset.alongMm * sin + offset.acrossMm * cos,
      }
    }
    case 'arc':
      return polar(
        frame.center,
        frame.radiusMm + offset.acrossMm,
        frame.middleRad + offset.alongMm / frame.radiusMm,
      )
    case 'path': {
      const { at, directionRad } = pointAlongPath(frame.points, offset.alongMm)
      return add(
        at,
        scale({ x: -Math.sin(directionRad), y: Math.cos(directionRad) }, offset.acrossMm),
      )
    }
  }
}

/** The offset that puts the label at page point `point`. */
export function labelOffsetAt(place: LabelPlace, point: Point2): PdfLabelOffset {
  const { frame } = place
  switch (frame.kind) {
    case 'axes': {
      const d = sub(point, frame.origin)
      const cos = Math.cos(frame.angleRad)
      const sin = Math.sin(frame.angleRad)
      return { alongMm: d.x * cos + d.y * sin, acrossMm: -d.x * sin + d.y * cos }
    }
    case 'arc': {
      const d = sub(point, frame.center)
      const turn = wrapAngle(Math.atan2(d.y, d.x) - frame.middleRad)
      return { alongMm: turn * frame.radiusMm, acrossMm: len(d) - frame.radiusMm }
    }
    case 'path': {
      const near = nearestOnPath(frame.points, point)
      // Past an end the label stands beyond it: measured from the end along the last direction.
      const total = pathLength(frame.points)
      const end = near.alongMm <= 0 ? 0 : near.alongMm >= total ? total : null
      if (end === null) return { alongMm: near.alongMm, acrossMm: near.acrossMm }
      const { at, directionRad } = pointAlongPath(frame.points, end)
      const n = { x: -Math.sin(directionRad), y: Math.cos(directionRad) }
      return { alongMm: end, acrossMm: dot(sub(point, at), n) }
    }
  }
}

/** The direction the label runs along at `offset`: a Linear's follows its path (LB6). */
export function labelDirection(place: LabelPlace, offset?: PdfLabelOffset): number {
  if (offset && place.frame.kind === 'path')
    return pointAlongPath(place.frame.points, offset.alongMm).directionRad
  return place.homeDirectionRad
}

/** The snap-home distance (LB18), page mm: a share of the text height, at least a few pixels. */
export const labelSnapHomeMm = (textHeightMm: number, mmPerPixel = 0): number =>
  Math.max(LABEL_PLACE.snapHome * textHeightMm, LABEL_PLACE.snapHomeMinPx * mmPerPixel)

/**
 * The offset a label dragged to `point` saves (LB18): undefined (no offset, the default place)
 * within `snapMm` of `home`, else the offset there.
 */
export function snappedLabelOffset(
  place: LabelPlace,
  point: Point2,
  snapMm: number,
): PdfLabelOffset | undefined {
  if (dist(point, place.home) <= snapMm) return undefined
  return labelOffsetAt(place, point)
}

/** Whether `offset` lies in `range` (frame mm). */
const inRange = (range: LabelOffsetRange, offset: PdfLabelOffset): boolean =>
  offset.alongMm >= range.along[0] &&
  offset.alongMm <= range.along[1] &&
  offset.acrossMm >= range.across[0] &&
  offset.acrossMm <= range.across[1]

/** Whether `point` lies in the filled part of `rings` (even-odd) or on a ring. */
function inRegion(rings: readonly Point2[][], point: Point2): boolean {
  let inside = false
  for (const ring of rings) {
    const place = pointInPolygon(point, ring)
    if (place === 'boundary') return true
    if (place === 'inside') inside = !inside
  }
  return inside
}

/** The point of `target` a leader from `from` ends at. */
export function leaderTargetPoint(target: LabelLeaderTarget, from: Point2): Point2 {
  switch (target.kind) {
    case 'point':
      return target.at
    case 'circle': {
      const d = sub(from, target.center)
      const length = len(d)
      return length > 0 ? add(target.center, scale(d, target.radiusMm / length)) : target.center
    }
    case 'lines': {
      let best: Point2 = target.lines[0]?.[0] ?? from
      let bestDistance = Number.POSITIVE_INFINITY
      for (const line of target.lines) {
        if (!line.length) continue
        const { at } = nearestOnPath(line, from, target.closed)
        const distance = dist(at, from)
        if (distance < bestDistance) {
          best = at
          bestDistance = distance
        }
      }
      return best
    }
  }
}

/** The engine's box of a label's `box` (a point at `at` without one). */
function leaderBoxOf(box: LabelBox | undefined, at: Point2): LabelLeaderBox {
  if (!box) return { center: at, direction: { x: 1, y: 0 }, halfWidthMm: 0, halfHeightMm: 0 }
  return {
    center: box.center,
    direction: { x: Math.cos(box.rotationRad), y: Math.sin(box.rotationRad) },
    halfWidthMm: box.halfWidthMm,
    halfHeightMm: box.halfHeightMm,
  }
}

/** The engine's shape of a saved `labelLeader` (`away` is Line, DLB17). */
const leaderShapeOf = (leader: PdfLabelLeader | undefined) =>
  leader === 'arc' ? 'arc' : leader === 'elbow' ? 'elbow' : 'line'

/**
 * Whether a label at `offset` is away from its default place (LB19): past its own height
 * (`heightMm`, the whole label's) from `home`, and for a dimension outside its witness lines.
 */
export function labelIsAway(
  place: LabelPlace,
  offset: PdfLabelOffset | undefined,
  heightMm: number,
): boolean {
  if (!offset) return false
  if (!(dist(labelPoint(place, offset), place.home) > heightMm)) return false
  return !(place.witness && inRange(place.witness, offset))
}

/**
 * The leader of a label at `offset` (LB5, LB7, LB19, DLB13), or null: no offset, `leader: 'never'`,
 * not away, standing in the region it labels, or its box already touching the target. It runs from
 * the edge of the label's `box` (its point without one) to the target's point nearest the label,
 * by the shared engine's shapes: straight (`away`), an arc (`arc`, LB32) or an elbow (`elbow`).
 * A Length, Angle or Arc length label slid along its dimension line past a witness answers the
 * line extended to it instead (`extendsLine`, whether away or not).
 */
export function labelLeader(
  place: LabelPlace,
  offset: PdfLabelOffset | undefined,
  options: { heightMm: number; leader?: PdfLabelLeader; box?: LabelBox; textHeightMm?: number },
): LabelLeader | null {
  if (!offset || options.leader === 'never') return null
  const textHeightMm = options.textHeightMm ?? options.heightMm
  const dotRadiusMm = LABEL_PLACE.leaderDot * textHeightMm
  const point = labelPoint(place, offset)
  const box = leaderBoxOf(options.box, point)
  const shape = leaderShapeOf(options.leader)
  const drawn = (points: Point2[], to: Point2, extendsLine = false): LabelLeader => ({
    from: points[0],
    to,
    points,
    end: extendsLine ? 'line' : place.leaderEnd,
    dotRadiusMm,
    ...(extendsLine ? { extendsLine: true as const } : {}),
  })
  if (place.leaderFrame) {
    const result: LabelLeaderResult = engineLeader({
      frame: place.leaderFrame,
      at: point,
      box,
      textHeightMm,
      shape,
      show: { shown: labelIsAway(place, offset, options.heightMm) },
      shoulder: 0,
    })
    if (result.kind === 'none') return null
    if (result.kind === 'extend-line')
      return drawn(result.points, result.points[result.points.length - 1], true)
    return drawn(result.points, result.to)
  }
  if (!labelIsAway(place, offset, options.heightMm)) return null
  if (place.region && inRegion(place.region, box.center)) return null
  const to = leaderTargetPoint(place.target, box.center)
  const points = labelLeaderPath(box, to, shape, {
    textHeightMm,
    shoulder: 0,
    // A dimension's leader lands along its line (LB32); an outline's meets it square.
    ...(place.target.kind === 'point'
      ? {
          landing: { x: Math.cos(place.homeDirectionRad), y: Math.sin(place.homeDirectionRad) },
        }
      : {}),
  })
  return points.length ? drawn(points, to) : null
}

// ── Transforms ───────────────────────────────────────────────────────────────────────────────

/** The linear part of a transform (`x' = a·x + c·y`, `y' = b·x + d·y`, as `Transform2D`). */
export interface LabelLinearMap {
  a: number
  b: number
  c: number
  d: number
}

/**
 * The offset of a markup of `kind` after its geometry was moved by a transform of linear part
 * `map` (Move, Rotate, Scale, Mirror): a page-axes offset (Area, Perimeter, Count, zones) turns,
 * mirrors and scales with it; a frame's offset keeps its place in the frame, scaled with the
 * geometry, with its side flipped by a mirror (across for lines and paths, along for arcs, whose
 * along runs counterclockwise).
 */
export function transformedLabelOffset(
  kind: PdfMarkup['kind'],
  offset: PdfLabelOffset,
  map: LabelLinearMap,
): PdfLabelOffset {
  const det = map.a * map.d - map.b * map.c
  const factor = Math.sqrt(Math.abs(det))
  const mirrored = det < 0
  switch (kind) {
    case 'measure-area':
    case 'measure-perimeter':
    case 'measure-count':
    case 'zone':
    // Plain shapes with a horizontal frame (LB21): page axes too.
    case 'polygon':
    case 'cloud':
      return {
        alongMm: map.a * offset.alongMm + map.c * offset.acrossMm,
        acrossMm: map.b * offset.alongMm + map.d * offset.acrossMm,
      }
    case 'measure-angle':
    case 'measure-arc-length':
      return {
        alongMm: (mirrored ? -1 : 1) * offset.alongMm * factor,
        acrossMm: offset.acrossMm * factor,
      }
    default:
      return {
        alongMm: offset.alongMm * factor,
        acrossMm: (mirrored ? -1 : 1) * offset.acrossMm * factor,
      }
  }
}
