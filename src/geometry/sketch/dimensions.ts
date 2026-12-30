/**
 * Pure measuring and reference upkeep of sketch dimensions (`SketchDimension`, saved on a sketch's
 * record). Everything is in sketch-plane millimeters and radians. The functions read no records: a
 * dimension's own references are looked up in the chains they are given, and an outside reference
 * (`external`) through a resolver the consumer supplies, which returns the line already in the
 * sketch plane.
 *
 * Reference rule: a segment is named by its chain and start vertex, as `segmentStyles` are keyed.
 * When a chain is reversed or joined the reference follows its segment to the new start vertex
 * (`carrySketchDimensions`), and what is measured from the segment's direction turns with it.
 */
import { PARALLEL_TOLERANCE } from '../../config/tolerances'
import type { Point2 } from '../vec2'
import {
  isCurveSketchDimensionKind,
  sameSketchDimensionRef,
  type SketchCurve,
  type SketchDimension,
  type SketchDimensionRef,
} from '../../model/sketch'
import {
  angleBetween,
  angleCenter,
  isArcMeasure,
  isCircleChain,
  measureArc,
  radialLeader,
  radialLeaderAngle,
  radialValueMm,
  type ArcMeasure,
} from '../measures'
import { isParallel } from '../predicates'
import { chainSegments, type JoinResult, type SketchChain } from './chains'
import {
  addScaled,
  cross,
  distance,
  dot,
  midpoint,
  perpendicular,
  SKETCH_TOLERANCE_MM,
  sub,
  unit,
} from './segments'

/** What the dimension functions read of a chain; a loop is a closed chain. */
export type DimensionChain = Pick<SketchChain, 'id' | 'vertices' | 'closed'>

/** An outside reference resolved by the consumer: a straight line in the sketch plane. */
export interface OutsideLine {
  start: Point2
  end: Point2
}
/** The consumer's lookup of an `external` reference key; null when it no longer exists. */
export type OutsideLineResolver = (ref: string) => OutsideLine | null | undefined

/**
 * A reference as geometry; `outside` marks a line that is not part of the sketch. A curved segment
 * of the sketch is a `line` from its start to its end with its `curve`: only radius, diameter and
 * arc-length dimensions measure it; the others refuse it (they take its end vertices instead).
 */
export type SketchDimensionRefGeometry =
  | { kind: 'point'; point: Point2 }
  | { kind: 'line'; start: Point2; end: Point2; outside: boolean; curve?: SketchCurve }

/**
 * A measured linear or length dimension. The value is `(to − from) · direction`, never negative.
 * The dimension line runs from `from + offsetDirection · placementMm` along `direction` for
 * `valueMm`; `to` need not lie opposite `from`, its witness line ends at its foot on that line.
 */
export interface SketchDimensionSpan {
  status: 'ok'
  kind: 'linear' | 'length'
  valueMm: number
  /** Witness point of the anchor (`a`; for `length` the anchored end). */
  from: Point2
  /** Witness point of the side that moves (`b`; for `length` the other end). */
  to: Point2
  /** Unit vector measured along, from the anchor towards the moving side. */
  direction: Point2
  /** Unit vector across `direction` that a positive `placementMm` moves the dimension line along. */
  offsetDirection: Point2
}

/**
 * A measured radius or diameter dimension of an arc segment (`ArcMeasure` of the shared
 * `measureArc`). `valueMm` is the radius, or twice it. On a circle (`circle`: the segment's chain
 * is two arcs of bulge ±1 turning the same way) the value is the circle's. The leader of
 * `placementMm` is `sketchRadiusLeader`.
 */
export interface SketchDimensionRadius extends ArcMeasure {
  status: 'ok'
  kind: 'radius' | 'diameter'
  valueMm: number
}

/**
 * A measured arc-length dimension of an arc segment: `valueMm` is the length along the arc, or the
 * circumference on a circle. `placementMm` is the dimension arc's signed offset from the curve
 * (`arcLengthDimensionArc` of the shared measures draws it).
 */
export interface SketchDimensionArcLength extends ArcMeasure {
  status: 'ok'
  kind: 'arc-length'
  valueMm: number
}

/** Whether a measure is a linear or length one (`SketchDimensionSpan`). */
export const isSketchSpanMeasure = (
  measure: SketchDimensionMeasure,
): measure is SketchDimensionSpan =>
  measure.status === 'ok' && (measure.kind === 'linear' || measure.kind === 'length')

/** Whether a measure is a radius or diameter one (`SketchDimensionRadius`). */
export const isSketchRadiusMeasure = (
  measure: SketchDimensionMeasure,
): measure is SketchDimensionRadius =>
  measure.status === 'ok' && (measure.kind === 'radius' || measure.kind === 'diameter')

/** Whether a measure is an arc-length one (`SketchDimensionArcLength`). */
export const isSketchArcLengthMeasure = (
  measure: SketchDimensionMeasure,
): measure is SketchDimensionArcLength => measure.status === 'ok' && measure.kind === 'arc-length'

/** A measured angular dimension: the angle between two rays from `center`, 0 to π exclusive. */
export interface SketchDimensionAngle {
  status: 'ok'
  kind: 'angular'
  valueRad: number
  /** The shared end point of the two segments, else the intersection of their lines. */
  center: Point2
  /** Unit direction of the anchor's ray (`a`). */
  fromDirection: Point2
  /** Unit direction of the ray that turns (`b`). */
  toDirection: Point2
}

/**
 * Why a dimension has no value.
 * - `unresolved`: `reference` is a missing chain, vertex or segment of the sketch, or a dimension
 *   whose references do not fit its kind (validation rejects both; such a dimension is removed);
 *   `external` is an outside reference that no longer resolves (kept, "Reference missing").
 * - `degenerate`: the references exist but give no value: a segment shorter than the tolerance,
 *   two parallel segments under an angular dimension, two segments that are not parallel under a
 *   linear one.
 */
export type SketchDimensionFailure =
  | { status: 'unresolved'; reason: 'reference' | 'external' }
  | { status: 'degenerate'; reason: 'zero-length' | 'parallel' | 'not-parallel' }

export type SketchDimensionMeasure =
  | SketchDimensionSpan
  | SketchDimensionAngle
  | SketchDimensionRadius
  | SketchDimensionArcLength
  | SketchDimensionFailure

type LineGeometry = Extract<SketchDimensionRefGeometry, { kind: 'line' }>

const MISSING_REFERENCE: SketchDimensionFailure = { status: 'unresolved', reason: 'reference' }
const MISSING_EXTERNAL: SketchDimensionFailure = { status: 'unresolved', reason: 'external' }
const noOutside: OutsideLineResolver = () => null

function resolveRef(
  ref: SketchDimensionRef,
  chains: readonly DimensionChain[],
  resolveOutside: OutsideLineResolver,
): SketchDimensionRefGeometry | SketchDimensionFailure {
  if (ref.kind === 'external') {
    const line = resolveOutside(ref.ref)
    return line
      ? { kind: 'line', start: line.start, end: line.end, outside: true }
      : MISSING_EXTERNAL
  }
  const chain = chains.find((entry) => entry.id === ref.chainId)
  if (!chain) return MISSING_REFERENCE
  if (ref.kind === 'vertex') {
    const vertex = chain.vertices.find((entry) => entry.id === ref.vertexId)
    return vertex ? { kind: 'point', point: { x: vertex.x, y: vertex.y } } : MISSING_REFERENCE
  }
  const segment = chainSegments(chain).find((entry) => entry.startVertexId === ref.startVertexId)
  if (!segment) return MISSING_REFERENCE
  return {
    kind: 'line',
    start: { x: segment.start.x, y: segment.start.y },
    end: { x: segment.end.x, y: segment.end.y },
    outside: false,
    ...(segment.curve ? { curve: { ...segment.curve } } : {}),
  }
}

/**
 * Whether `chain` is a circle as the Circle tool draws it: closed, two vertices, two arcs of bulge
 * ±1 turning the same way (the shared `isCircleChain`).
 */
export const isSketchCircleChain = (chain: Pick<DimensionChain, 'vertices' | 'closed'>): boolean =>
  isCircleChain(chain)

/**
 * Whether a dimension's own segment references fit its kind: radius, diameter and arc length name
 * an arc;
 * linear, length and angular name only straight segments (a curved segment is a reference for its
 * end vertices only). A reference that does not resolve fits (it is pruned for being missing).
 */
export function sketchDimensionFits(
  dimension: SketchDimension,
  chains: readonly DimensionChain[],
): boolean {
  const curveOf = (ref: SketchDimensionRef | undefined) => {
    if (ref?.kind !== 'segment') return undefined
    const geometry = sketchDimensionRefGeometry(ref, chains)
    return geometry?.kind === 'line' ? (geometry.curve ?? null) : undefined
  }
  if (isCurveSketchDimensionKind(dimension.kind)) {
    const curve = curveOf(dimension.a)
    return dimension.a.kind === 'segment' && (curve === undefined || curve?.kind === 'arc')
  }
  return !curveOf(dimension.a) && !curveOf(dimension.b)
}

/**
 * The geometry of one reference: a vertex as a point, a segment (the closing segment of a closed
 * chain included) or a resolved outside reference as a line. Null when it does not resolve.
 */
export function sketchDimensionRefGeometry(
  ref: SketchDimensionRef,
  chains: readonly DimensionChain[],
  resolveOutside: OutsideLineResolver = noOutside,
): SketchDimensionRefGeometry | null {
  const geometry = resolveRef(ref, chains, resolveOutside)
  return 'status' in geometry ? null : geometry
}

const negate = (a: Point2): Point2 => ({ x: 0 - a.x, y: 0 - a.y })
const isZeroLength = (line: LineGeometry) => distance(line.start, line.end) <= SKETCH_TOLERANCE_MM
const lineUnit = (line: LineGeometry): Point2 => unit(sub(line.end, line.start))!
const witness = (geometry: SketchDimensionRefGeometry): Point2 =>
  geometry.kind === 'point' ? geometry.point : midpoint(geometry.start, geometry.end)

function span(
  kind: SketchDimensionSpan['kind'],
  from: Point2,
  to: Point2,
  normal: Point2,
  offsetDirection: Point2,
): SketchDimensionSpan {
  const separation = dot(sub(to, from), normal)
  return {
    status: 'ok',
    kind,
    valueMm: Math.abs(separation),
    from,
    to,
    // No separation leaves the side open: keep the normal, so a typed value has a direction.
    direction: separation < -SKETCH_TOLERANCE_MM ? negate(normal) : normal,
    offsetDirection,
  }
}

function measureLinear(
  dimension: SketchDimension,
  a: SketchDimensionRefGeometry,
  b: SketchDimensionRefGeometry,
): SketchDimensionMeasure {
  // An outside line is the anchor; two outside lines (two planes of a family) measure each other.
  if (b.kind === 'line' && b.outside && !(a.kind === 'line' && a.outside)) return MISSING_REFERENCE
  if (a.kind === 'point' && b.kind === 'point') {
    if (dimension.axis === 'x')
      return span('linear', a.point, b.point, { x: 1, y: 0 }, { x: 0, y: 1 })
    if (dimension.axis === 'y')
      return span('linear', a.point, b.point, { x: 0, y: 1 }, { x: 1, y: 0 })
    return MISSING_REFERENCE
  }
  const lines = [a, b].filter((geometry) => geometry.kind === 'line')
  if (lines.some(isZeroLength)) return { status: 'degenerate', reason: 'zero-length' }
  if (
    lines.length === 2 &&
    !isParallel(sub(lines[0].end, lines[0].start), sub(lines[1].end, lines[1].start))
  )
    return { status: 'degenerate', reason: 'not-parallel' }
  // The dimension line is offset along the sketch's own segment (the anchor's when both are), so
  // the placement turns with the sketch. An outside line alone is read towards +x, or +y when it
  // runs along y, whichever way its consumer hands it over.
  const own = lines.find((line) => !line.outside)
  let along = lineUnit(own ?? lines[0])
  if (!own && (along.x < -SKETCH_TOLERANCE_MM || (along.x <= SKETCH_TOLERANCE_MM && along.y < 0)))
    along = negate(along)
  const to = witness(b)
  // An outside line has no stable extent: its witness is the foot of the moving side on it.
  const from =
    a.kind === 'line' && a.outside
      ? addScaled(a.start, lineUnit(a), dot(sub(to, a.start), lineUnit(a)))
      : witness(a)
  return span('linear', from, to, perpendicular(along), along)
}

function measureLength(
  dimension: SketchDimension,
  a: SketchDimensionRefGeometry,
): SketchDimensionMeasure {
  if (a.kind !== 'line' || a.outside || !dimension.anchorEnd) return MISSING_REFERENCE
  if (isZeroLength(a)) return { status: 'degenerate', reason: 'zero-length' }
  const along = lineUnit(a)
  const fromEnd = dimension.anchorEnd === 'end'
  return {
    status: 'ok',
    kind: 'length',
    valueMm: distance(a.start, a.end),
    from: fromEnd ? a.end : a.start,
    to: fromEnd ? a.start : a.end,
    direction: fromEnd ? negate(along) : along,
    // Taken from the segment's own direction, so Flip leaves the dimension line where it is.
    offsetDirection: perpendicular(along),
  }
}

function measureAngular(
  a: SketchDimensionRefGeometry,
  b: SketchDimensionRefGeometry,
): SketchDimensionMeasure {
  if (a.kind !== 'line' || b.kind !== 'line' || a.outside || b.outside) return MISSING_REFERENCE
  if (isZeroLength(a) || isZeroLength(b)) return { status: 'degenerate', reason: 'zero-length' }
  if (isParallel(sub(a.end, a.start), sub(b.end, b.start)))
    return { status: 'degenerate', reason: 'parallel' }
  // The shared end point, else the lines' intersection (the view angular dimension's centre too).
  const center = angleCenter(a, b)
  if (!center) return { status: 'degenerate', reason: 'parallel' }
  // Each ray runs from the centre to its segment's farther end (the end vertex on a tie), which
  // picks one of the four angles at a crossing and the inside angle at a shared vertex.
  const ray = (line: LineGeometry): Point2 =>
    unit(
      sub(
        distance(center, line.end) >= distance(center, line.start) ? line.end : line.start,
        center,
      ),
    )!
  const fromDirection = ray(a),
    toDirection = ray(b)
  return {
    status: 'ok',
    kind: 'angular',
    valueRad: angleBetween(fromDirection, toDirection),
    center,
    fromDirection,
    toDirection,
  }
}

/**
 * The value of a dimension, measured from `chains` and the resolved outside references, with the
 * geometry a drawer and the drive edit need.
 * - `linear`: the separation perpendicular to the referenced line (two parallel segments; a vertex
 *   and a segment), or along `axis` between two vertices. A segment's witness point is its
 *   midpoint, an outside line's the foot of the moving side on it.
 * - `length`: the length of segment `a`, measured from its `anchorEnd`.
 * - `angular`: the angle between the two segments' rays from their shared end point or the
 *   intersection of their lines.
 * - `radius`, `diameter`, `arc-length`: the arc of segment `a` (`measureArc`, shared with the
 *   view dimensions); on a circle the circle's radius, diameter or circumference.
 */
export function measureSketchDimension(
  dimension: SketchDimension,
  chains: readonly DimensionChain[],
  resolveOutside: OutsideLineResolver = noOutside,
): SketchDimensionMeasure {
  const a = resolveRef(dimension.a, chains, resolveOutside)
  if ('status' in a) return a
  if (isCurveSketchDimensionKind(dimension.kind)) return measureCurve(dimension, a, chains)
  // A curved segment is a reference for its end vertices only.
  if (a.kind === 'line' && a.curve) return MISSING_REFERENCE
  if (dimension.kind === 'length') return measureLength(dimension, a)
  if (!dimension.b) return MISSING_REFERENCE
  const b = resolveRef(dimension.b, chains, resolveOutside)
  if ('status' in b) return b
  if (b.kind === 'line' && b.curve) return MISSING_REFERENCE
  return dimension.kind === 'angular' ? measureAngular(a, b) : measureLinear(dimension, a, b)
}

/** The radius, diameter or arc length of the arc segment `a` (the shared `measureArc`). */
function measureCurve(
  dimension: SketchDimension,
  a: SketchDimensionRefGeometry,
  chains: readonly DimensionChain[],
): SketchDimensionMeasure {
  if (dimension.b || dimension.a.kind !== 'segment' || a.kind !== 'line' || a.curve?.kind !== 'arc')
    return MISSING_REFERENCE
  const { chainId } = dimension.a
  const chain = chains.find((entry) => entry.id === chainId)!
  const arc = measureArc(a, isSketchCircleChain(chain))
  if (!isArcMeasure(arc)) return { status: 'degenerate', reason: 'zero-length' }
  if (dimension.kind === 'arc-length')
    return { ...arc, status: 'ok', kind: 'arc-length', valueMm: arc.arcLengthMm }
  const kind = dimension.kind as SketchDimensionRadius['kind']
  return { ...arc, status: 'ok', kind, valueMm: radialValueMm(arc, kind) }
}

/**
 * The leader of a measured radius or diameter dimension placed at `placementMm` (an angle, see
 * `SketchDimension.placementMm`): the shared `radialLeader`. An arc's leader stays within the arc;
 * a circle's goes all round.
 */
export function sketchRadiusLeader(
  measure: SketchDimensionRadius,
  placementMm: number,
): { direction: Point2; point: Point2; placementMm: number } {
  const { direction, point, angle } = radialLeader(measure, placementMm)
  return { direction, point, placementMm: angle }
}

/**
 * The `placementMm` of a radius or diameter dimension whose leader points at `cursor`: the shared
 * `radialLeaderAngle` (clamped to the arc, wrapped on a circle; the midpoint on the centre).
 */
export const sketchRadiusPlacement = (measure: SketchDimensionRadius, cursor: Point2): number =>
  radialLeaderAngle(measure, cursor)

/**
 * Carries the references on chain `from` to chain `to`, which holds the same vertices and segments
 * after an edit (reversed, joined into another chain, split off): a vertex reference takes the new
 * chain id and vertex id (`vertexIdMap`: old id → new id; an id not in it is unchanged), a segment
 * reference the vertex its segment now starts at. A segment that now runs the other way turns what
 * is read from its direction: a length dimension's `anchorEnd` swaps and its placement changes
 * sign, as does a linear dimension's when the segment gives its offset direction (`a`, else `b`),
 * so every dimension stays where it was drawn. A reference whose vertex or segment is not in `to`
 * is left as it is. Dimensions without a reference on `from` are returned unchanged.
 */
export function carrySketchDimensions(
  dimensions: readonly SketchDimension[],
  from: DimensionChain,
  to: DimensionChain,
  vertexIdMap: Readonly<Record<string, string>> = {},
): SketchDimension[] {
  const idOf = (id: string) => (Object.hasOwn(vertexIdMap, id) ? vertexIdMap[id] : id)
  const before = chainSegments(from),
    after = chainSegments(to)
  const carry = (ref: SketchDimensionRef): { ref: SketchDimensionRef; reversed: boolean } => {
    const kept = { ref, reversed: false }
    if (ref.kind === 'external' || ref.chainId !== from.id) return kept
    if (ref.kind === 'vertex') {
      const vertexId = idOf(ref.vertexId)
      if (to.id === from.id && vertexId === ref.vertexId) return kept
      return to.vertices.some((vertex) => vertex.id === vertexId)
        ? { ref: { kind: 'vertex', chainId: to.id, vertexId }, reversed: false }
        : kept
    }
    const old = before.find((segment) => segment.startVertexId === ref.startVertexId)
    if (!old) return kept
    const start = idOf(old.startVertexId),
      end = idOf(old.endVertexId)
    const same = after.find((s) => s.startVertexId === start && s.endVertexId === end)
    const now = same ?? after.find((s) => s.startVertexId === end && s.endVertexId === start)
    if (same && to.id === from.id && same.startVertexId === ref.startVertexId) return kept
    return now
      ? {
          ref: { kind: 'segment', chainId: to.id, startVertexId: now.startVertexId },
          reversed: !same,
        }
      : kept
  }
  return dimensions.map((dimension) => {
    const a = carry(dimension.a),
      b = dimension.b ? carry(dimension.b) : undefined
    if (a.ref === dimension.a && b?.ref === dimension.b) return dimension
    const next: SketchDimension = { ...dimension, a: a.ref }
    if (b) next.b = b.ref
    const lead =
      dimension.a.kind === 'segment' ? a : dimension.b?.kind === 'segment' ? b : undefined
    if (dimension.kind === 'length' && a.reversed && dimension.anchorEnd)
      next.anchorEnd = dimension.anchorEnd === 'start' ? 'end' : 'start'
    // An angle's radius and an arc length's offset from the curve do not depend on direction.
    if (dimension.kind !== 'angular' && dimension.kind !== 'arc-length' && lead?.reversed)
      next.placementMm = 0 - dimension.placementMm
    return next
  })
}

/** The dimensions after `chain` (as it was) is reversed with `reverseChain`. */
export function reverseSketchDimensions(
  dimensions: readonly SketchDimension[],
  chain: DimensionChain,
): SketchDimension[] {
  return carrySketchDimensions(dimensions, chain, {
    ...chain,
    vertices: [...chain.vertices].reverse(),
  })
}

/**
 * The dimensions after `joinChains(a, b)`: the references on `b` move to the joined chain, with
 * `b`'s renamed vertices and its reversal when it was attached the other way round. References on
 * `a` already name the joined chain.
 */
export function joinSketchDimensions(
  dimensions: readonly SketchDimension[],
  b: DimensionChain,
  joined: JoinResult<SketchChain>,
): SketchDimension[] {
  return carrySketchDimensions(dimensions, b, joined.chain, joined.vertexIdMap)
}

/**
 * Drops every dimension with a reference to a chain, vertex or segment that is not in `chains` (a
 * deleted vertex or segment takes its dimensions with it), and every dimension whose segment no
 * longer fits its kind (`sketchDimensionFits`: an arc made straight takes its radius dimension, a
 * straight segment bent into a curve its length, linear and angular dimensions). Outside
 * references are not looked at.
 *
 * With `before` (the chains before the edit), two linear dimensions of a string (read in `before`,
 * `sketchDimensionString`) that shared the lost vertex or segment merge into one across it instead
 * (decision 7 of continuous dimensions): the first along the string keeps its id and the side of
 * its anchor, spanning the nearest witnesses that remain, on the string's line. A span whose merged
 * dimension does not measure in `chains` merges nothing.
 * `removed` lists the ids dropped, in order.
 */
export function pruneSketchDimensions(
  dimensions: readonly SketchDimension[],
  chains: readonly DimensionChain[],
  before?: readonly DimensionChain[],
  resolveOutside: OutsideLineResolver = noOutside,
): { dimensions: SketchDimension[]; removed: string[] } {
  const exists = (ref: SketchDimensionRef | undefined) =>
    !ref || ref.kind === 'external' || !!sketchDimensionRefGeometry(ref, chains)
  const missing = dimensions.filter((dimension) => !exists(dimension.a) || !exists(dimension.b))
  const merged =
    before && missing.some((dimension) => dimension.kind === 'linear')
      ? mergeSketchAcrossLost(dimensions, missing, chains, before, resolveOutside, exists)
      : new Map<string, SketchDimension>()
  const kept = dimensions.flatMap((dimension) => {
    const replaced = merged.get(dimension.id)
    if (replaced) return [replaced]
    return exists(dimension.a) && exists(dimension.b) && sketchDimensionFits(dimension, chains)
      ? [dimension]
      : []
  })
  const keptIds = new Set(kept.map((dimension) => dimension.id))
  return {
    dimensions: kept,
    removed: dimensions.filter((d) => !keptIds.has(d.id)).map((d) => d.id),
  }
}

/** The merges across lost witnesses of `pruneSketchDimensions`: kept id → its merged dimension. */
function mergeSketchAcrossLost(
  dimensions: readonly SketchDimension[],
  missing: readonly SketchDimension[],
  chains: readonly DimensionChain[],
  before: readonly DimensionChain[],
  resolveOutside: OutsideLineResolver,
  exists: (ref: SketchDimensionRef) => boolean,
): Map<string, SketchDimension> {
  const merged = new Map<string, SketchDimension>(),
    seen = new Set<string>()
  const byId = new Map(dimensions.map((dimension) => [dimension.id, dimension]))
  const measure = (dimension: SketchDimension) =>
    measureSketchDimension(dimension, before, resolveOutside)
  for (const lost of missing) {
    if (lost.kind !== 'linear' || seen.has(lost.id)) continue
    const string = sketchDimensionString(dimensions, lost.id, measure)
    if (!string?.line) continue
    for (const id of string.ids) seen.add(id)
    const surviving = string.references.flatMap((ref, index) => (exists(ref) ? [index] : []))
    for (let k = 0; k + 1 < surviving.length; k++) {
      const from = surviving[k],
        to = surviving[k + 1]
      if (to === from + 1) continue
      const record = byId.get(string.ids[from])!
      // The anchor stays on the side it was: at the span's start when `a` was its start witness.
      const anchorAtStart = sameSketchDimensionRef(record.a, string.references[from])
      const [a, b] = anchorAtStart
        ? [string.references[from], string.references[to]]
        : [string.references[to], string.references[from]]
      const next = sketchStringSegment(record.id, a, b, string.line, chains, resolveOutside)
      if (next) merged.set(record.id, next)
    }
  }
  return merged
}

/**
 * The dimensions after an edit turned the chains `before` into `after` with the vertex ids kept (a
 * session step, the loops assembled on Accept): every reference follows its vertex or segment. On
 * the chain of the same id it is carried as by `carrySketchDimensions`, so a reversal turns what is
 * read from the segment's direction. A reference that chain no longer holds moves to the chain that
 * holds its vertex or segment now (the second piece of a split, the loop a chain was joined into).
 * With `mergeToleranceMm`, a vertex that is gone from the target chain is the vertex at its place
 * there (ends merged while loops assemble). References found nowhere are left for
 * `pruneSketchDimensions`.
 */
export function followSketchDimensions(
  dimensions: readonly SketchDimension[],
  before: readonly DimensionChain[],
  after: readonly DimensionChain[],
  mergeToleranceMm?: number,
): SketchDimension[] {
  const own = (dimension: SketchDimension) =>
    [dimension.a, dimension.b].filter(
      (ref): ref is Exclude<SketchDimensionRef, { kind: 'external' }> =>
        !!ref && ref.kind !== 'external',
    )
  const merged = (from: DimensionChain, to: DimensionChain): Record<string, string> => {
    const map: Record<string, string> = {}
    if (mergeToleranceMm === undefined) return map
    for (const vertex of from.vertices) {
      if (to.vertices.some((other) => other.id === vertex.id)) continue
      const at = to.vertices.find((other) => distance(other, vertex) <= mergeToleranceMm)
      if (at) map[vertex.id] = at.id
    }
    return map
  }
  let current = [...dimensions]
  for (const from of before) {
    if (!current.some((dimension) => own(dimension).some((ref) => ref.chainId === from.id)))
      continue
    const same = after.find((chain) => chain.id === from.id)
    if (same) current = carrySketchDimensions(current, from, same, merged(from, same))
    const others = after.filter((chain) => chain.id !== from.id)
    const lost = (dimension: SketchDimension) =>
      own(dimension).some(
        (ref) => ref.chainId === from.id && !sketchDimensionRefGeometry(ref, after),
      )
    current = current.map((dimension) => {
      for (const to of others) {
        if (!lost(dimension)) break
        dimension = carrySketchDimensions([dimension], from, to, merged(from, to))[0]
      }
      return dimension
    })
  }
  return current
}

/**
 * The dimension line of a measured linear dimension, or of a string: a point on it and the unit
 * direction measured along. A string's direction runs from its first witness to its last.
 */
export interface DimensionLine {
  point: Point2
  direction: Point2
}

/** One segment of a possible string: its id and its two witnesses as saved, first then second. */
export interface StringSegment<R> {
  id: string
  refs: readonly [R, R]
}

/** A segment as measured: its witness points (null when unresolved) and its line. */
export interface StringSegmentGeometry {
  points: readonly [Point2 | null, Point2 | null]
  /** Direction from the first witness towards the second; null when the segment has no value. */
  line: DimensionLine | null
}

/** A walked string: segments in order along the line, and the witnesses between them. */
export interface WalkedDimensionString<R> {
  ids: string[]
  /** `references[i]` and `references[i + 1]` are the witnesses of `ids[i]`. */
  references: R[]
  points: (Point2 | null)[]
  /** Null when no segment of the string has a value. */
  line: DimensionLine | null
}

const negated = (p: Point2): Point2 => ({ x: 0 - p.x, y: 0 - p.y })

/**
 * The sense a string reads in, whichever segment it is walked from: towards +x, or +y when it runs
 * along y, so the "first" segment of a string is the same for every caller.
 */
export function canonicalStringDirection(direction: Point2): Point2 {
  return direction.x < -PARALLEL_TOLERANCE || (direction.x <= PARALLEL_TOLERANCE && direction.y < 0)
    ? negated(direction)
    : direction
}

/** Two dimension lines coincide: parallel directions and no distance across them. */
export function sameDimensionLine(
  a: DimensionLine,
  b: DimensionLine,
  toleranceMm: number,
): boolean {
  return (
    Math.abs(cross(a.direction, b.direction)) <= PARALLEL_TOLERANCE &&
    Math.abs(cross(a.direction, sub(b.point, a.point))) <= toleranceMm
  )
}

/** `items` ordered along `direction` by their points (stable for equal positions). */
export function orderAlongDirection<T extends { point: Point2 }>(
  items: readonly T[],
  direction: Point2,
): T[] {
  return items
    .map((item, index) => ({ item, index, at: dot(item.point, direction) }))
    .sort((p, q) => p.at - q.at || p.index - q.index)
    .map(({ item }) => item)
}

/**
 * The string through `startId` (as `wallChain` walks junctions): from each end it steps to the one
 * other segment that shares that witness (`sameWitness`) and lies on the string's line, and stops
 * at a free end. A witness shared by more than one other segment on the line (a branch), or a
 * neighbour reaching back over the string, stops it there. Segments that share the witness on
 * another line are not part of the string and do not stop it (a stacked overall dimension). A
 * segment without a value joins on its shared witness alone: the string is read from saved
 * references, so an unresolved segment stays in it. `related` is a cheap filter on saved
 * references before anything is measured. Null when `startId` is not among `segments`.
 */
export function walkDimensionString<R>(
  segments: readonly StringSegment<R>[],
  startId: string,
  options: {
    related: (a: R, b: R) => boolean
    sameWitness: (a: R, aPoint: Point2 | null, b: R, bPoint: Point2 | null) => boolean
    geometry: (segment: StringSegment<R>) => StringSegmentGeometry
    toleranceMm: number
  },
): WalkedDimensionString<R> | null {
  const start = segments.find((segment) => segment.id === startId)
  if (!start) return null
  const measured = new Map<string, StringSegmentGeometry>()
  const geometry = (segment: StringSegment<R>) => {
    let g = measured.get(segment.id)
    if (!g) measured.set(segment.id, (g = options.geometry(segment)))
    return g
  }
  const first = geometry(start)
  let line = first.line
  // The sense of the walk: the start's own, until a resolved segment gives one.
  const used = new Set([start.id])
  const ids = [start.id],
    references = [...start.refs],
    points = [...first.points]
  const extend = (forward: boolean) => {
    for (;;) {
      const end = forward ? references.length - 1 : 0
      const ref = references[end],
        point = points[end]
      const next = segments.flatMap((segment) => {
        if (used.has(segment.id)) return []
        const index = segment.refs.findIndex((r) => options.related(r, ref))
        if (index < 0) return []
        const g = geometry(segment)
        if (!options.sameWitness(segment.refs[index], g.points[index], ref, point)) return []
        if (g.line && line && !sameDimensionLine(g.line, line, options.toleranceMm)) return []
        return [{ segment, index, g }]
      })
      if (next.length !== 1) return
      const { segment, index, g } = next[0]
      const otherRef = segment.refs[1 - index],
        otherPoint = g.points[1 - index]
      // The far witness must lie beyond this end, else the neighbour overlaps the string.
      if (line && point && otherPoint) {
        const step = dot(sub(otherPoint, point), line.direction)
        if (forward ? step <= options.toleranceMm : step >= -options.toleranceMm) return
      }
      used.add(segment.id)
      if (forward) {
        ids.push(segment.id)
        references.push(otherRef)
        points.push(otherPoint)
      } else {
        ids.unshift(segment.id)
        references.unshift(otherRef)
        points.unshift(otherPoint)
      }
      if (!line && g.line)
        line = {
          point: g.line.point,
          direction: index === (forward ? 0 : 1) ? g.line.direction : negated(g.line.direction),
        }
    }
  }
  extend(true)
  extend(false)
  if (line) {
    const direction = canonicalStringDirection(line.direction)
    if (direction !== line.direction) {
      ids.reverse()
      references.reverse()
      points.reverse()
      line = { point: line.point, direction }
    }
  }
  return { ids, references, points, line }
}

/**
 * The linear sketch dimensions connected to `id` through shared witnesses on one line, ordered
 * along the line (`walkDimensionString`). A witness is shared when the references are the same
 * (`sameSketchDimensionRef`: a segment's `a` may be its neighbour's `b` or `a`); the line is each
 * dimension's `from + offsetDirection · placementMm` along `direction`. `measure` is the session's
 * measuring (`measureSketchDimension` with its chains and outside resolver). Null when `id` is not
 * a linear dimension among `dimensions`.
 */
export function sketchDimensionString(
  dimensions: readonly SketchDimension[],
  id: string,
  measure: (dimension: SketchDimension) => SketchDimensionMeasure,
): WalkedDimensionString<SketchDimensionRef> | null {
  const linear = dimensions.filter((dimension) => dimension.kind === 'linear' && dimension.b)
  const byId = new Map(linear.map((dimension) => [dimension.id, dimension]))
  return walkDimensionString(
    linear.map((dimension) => ({ id: dimension.id, refs: [dimension.a, dimension.b!] as const })),
    id,
    {
      related: sameSketchDimensionRef,
      sameWitness: () => true,
      geometry: (segment) => sketchSpanGeometry(byId.get(segment.id)!, measure),
      toleranceMm: SKETCH_TOLERANCE_MM,
    },
  )
}

/** A linear sketch dimension's witness points and line, as `walkDimensionString` reads them. */
function sketchSpanGeometry(
  dimension: SketchDimension,
  measure: (dimension: SketchDimension) => SketchDimensionMeasure,
): StringSegmentGeometry {
  const m = measure(dimension)
  if (!isSketchSpanMeasure(m) || m.kind !== 'linear' || m.valueMm <= SKETCH_TOLERANCE_MM)
    return { points: [null, null], line: null }
  // The witness of `b` is read on the measured direction only: a segment's midpoint and a vertex
  // count by their position along the line.
  return {
    points: [m.from, m.to],
    line: {
      point: addScaled(m.from, m.offsetDirection, dimension.placementMm),
      direction: m.direction,
    },
  }
}

/**
 * A linear sketch dimension from `a` to `b` whose line is `line`: the placement puts it on the
 * line, two vertices measure along the sketch axis nearer the line's direction, and an outside
 * reference becomes the anchor whichever side it is on. Null when the pair gives no linear value
 * across `line` (not parallel to it, no separation, two outside references, a missing reference).
 * The writer of a string's segments, of Merge and Split, and of a merge across a lost witness.
 */
export function sketchStringSegment(
  id: string,
  a: SketchDimensionRef,
  b: SketchDimensionRef,
  line: DimensionLine,
  chains: readonly DimensionChain[],
  resolveOutside: OutsideLineResolver = noOutside,
): SketchDimension | null {
  if (a.kind === 'external' && b.kind === 'external') return null
  const [anchor, moving] = b.kind === 'external' ? [b, a] : [a, b]
  const draft: SketchDimension = { id, kind: 'linear', a: anchor, b: moving, placementMm: 0 }
  if (anchor.kind === 'vertex' && moving.kind === 'vertex')
    draft.axis = Math.abs(line.direction.x) >= Math.abs(line.direction.y) ? 'x' : 'y'
  const m = measureSketchDimension(draft, chains, resolveOutside)
  if (!isSketchSpanMeasure(m) || m.valueMm <= SKETCH_TOLERANCE_MM) return null
  if (Math.abs(cross(m.direction, line.direction)) > PARALLEL_TOLERANCE) return null
  return { ...draft, placementMm: dot(sub(line.point, m.from), m.offsetDirection) }
}
