/**
 * Sketch dimensions inside an edit session, as pure functions of the working chains: the drive edit
 * (a typed value moves the geometry once; nothing holds it afterwards), Flip, and the creation of a
 * dimension from two picks and the cursor. Measuring and reference upkeep are in
 * `geometry/sketch/dimensions`; the moves are the session's own (`modify-tools/selection`:
 * affected vertices, a rigid transform of them with stretching neighbours), so a driven dimension
 * edits the sketch exactly as Move and Rotate do.
 *
 * Nothing here validates the result against the loop rules, drops locks or bindings, or reads a
 * record: the session applies the returned chains like any other edit (`sessionApply`), and the
 * consumer says which vertices may not move (`SketchVertexFixed`).
 */
import { NUMERIC_TOLERANCE_MM as EPS } from '../../config/editor-policy'
import type { Point2 } from '../../geometry/vec2'
import {
  sameSketchDimensionRef,
  type SketchCurve,
  type SketchDimension,
  type SketchDimensionRef,
} from '../../model/sketch'
import { isParallel } from '../../geometry/predicates'
import {
  addScaled,
  arcWithRadius,
  chainSegments,
  cross,
  distance,
  dot,
  scale,
  SketchEditError,
  sub,
  type SketchChain,
} from '../../geometry/sketch'
import { arcLengthOffsetAt, bulgeForArcLength } from '../../geometry/measures'
import {
  canonicalStringDirection,
  measureSketchDimension,
  sketchDimensionString,
  sketchStringSegment,
  type OutsideLineResolver,
  sketchDimensionRefGeometry,
  isSketchArcLengthMeasure,
  isSketchRadiusMeasure,
  isSketchSpanMeasure,
  type SketchDimensionArcLength,
  type SketchDimensionMeasure,
  type SketchDimensionRadius,
  type SketchDimensionSpan,
  sketchRadiusPlacement,
} from '../../geometry/sketch/dimensions'
import { applyPoint, rotationAbout, translation, type Transform2D } from '../actions/transform'
import { affectedVertices, transformAffected } from './modify-tools/selection'

/** Why a typed value is not applied. */
export type SketchDimensionDriveRefusal =
  /** Not a number; for linear and length also zero or negative. */
  | 'value'
  /** Angular: outside 0 to π exclusive. */
  | 'angle'
  /** The dimension has no value: a reference is missing or the geometry is degenerate. */
  | 'unmeasured'
  /** A vertex that would move is fixed by the consumer (a formula coordinate of a 3D profile). */
  | 'formula'
  /** The moving side shares a vertex with the anchor, which never moves. */
  | 'anchor'
  /** A segment would shrink to nothing. */
  | 'collapse'
  /** Radius: below half the chord of the arc, which keeps both its ends. */
  | 'radius'
  /** Diameter: below the chord of the arc. */
  | 'diameter'
  /** Arc length: not above the chord, or above half a circle on it (π·c/2). */
  | 'arc-length'

/** Why two picks give no dimension. */
export type SketchDimensionPlaceRefusal =
  /** A vertex or an outside line alone, or the same vertex twice. */
  | 'second'
  /** Two outside references. */
  | 'outside'
  /** An outside line and a segment that is not parallel to it. */
  | 'outside-angle'
  /** A linear dimension between references that share a vertex: it could never be driven. */
  | 'shared'
  /** A reference is missing or a picked segment has no length. */
  | 'unmeasured'
  /** Angular: the cursor is on the centre, so the arc has no radius. */
  | 'placement'
  /** A curved segment with another reference: curves take a radius or diameter only. */
  | 'curve'
  /** A radius or diameter of a half-ellipse. */
  | 'ellipse'
  /** An arc length of a half-ellipse. */
  | 'ellipse-length'

/** Why Merge or Split of a string's segments is not done. */
export type SketchDimensionStringRefusal =
  /** Merge: the two are not neighbours of one string (a shared witness on one line). */
  | 'merge'
  /** Split: the pick is not a parallel reference strictly between the two witnesses. */
  | 'split'

/** The texts of every refusal, shown under the badge or in the status bar. */
export const SKETCH_DIMENSION_MESSAGES: Readonly<
  Record<
    SketchDimensionDriveRefusal | SketchDimensionPlaceRefusal | SketchDimensionStringRefusal,
    string
  >
> = Object.freeze({
  /** The field message of the typed distances (`modify-policy` `invalidDistance`). */
  value: 'Enter a valid positive measurement.',
  angle: 'Enter an angle between 0° and 180°.',
  unmeasured: 'This dimension has nothing to measure.',
  formula: 'This point is set by a formula; edit the formula or flip the dimension.',
  anchor: 'The anchor would have to move; pick references that do not share a point.',
  collapse: 'This value would shrink a line to nothing.',
  /** The text of the curve Inspector's radius field (`ARC_RADIUS_MESSAGE`). */
  radius: 'The radius must be at least half the chord.',
  diameter: 'The diameter must be at least the chord.',
  'arc-length': 'The arc length must be between the chord and a half circle.',
  second: 'Pick a second line or point.',
  outside: 'Pick a line or point of the sketch.',
  'outside-angle': 'Pick a line parallel to the reference.',
  shared: 'Pick references that do not share a point.',
  placement: 'Place the dimension away from the corner.',
  curve:
    'A curve takes a radius, diameter or arc length; pick its end points for other dimensions.',
  ellipse: 'A half-ellipse has no radius.',
  'ellipse-length': 'A half-ellipse has no arc length.',
  merge: 'Pick two dimensions that meet on one line.',
  split: 'Pick a parallel line or point between the two witnesses.',
})

export interface SketchDimensionRefused<Reason extends string> {
  status: 'refused'
  reason: Reason
  message: string
}

const refuse = <Reason extends keyof typeof SKETCH_DIMENSION_MESSAGES>(
  reason: Reason,
): SketchDimensionRefused<Reason> => ({
  status: 'refused',
  reason,
  message: SKETCH_DIMENSION_MESSAGES[reason],
})

/** Whether the consumer forbids moving a vertex (a profile coordinate held by a formula). */
export type SketchVertexFixed = (vertexId: string, chainId: string) => boolean

export type SketchDimensionDrive =
  | {
      status: 'ok'
      /** The working chains after the edit: one session undo step. */
      chains: SketchChain[]
      /**
       * Chain id → the vertex ids the edit moved (the shape of `affectedVertices`); empty when the
       * typed value is the value the dimension already has, and `chains` are then the given ones.
       */
      moved: Map<string, Set<string>>
    }
  | SketchDimensionRefused<SketchDimensionDriveRefusal>

/** Chain id → the vertex ids of a reference: a vertex, or both ends of a segment. */
function refVertices(
  chains: readonly SketchChain[],
  ref: SketchDimensionRef,
): Map<string, Set<string>> {
  return ref.kind === 'external' ? new Map() : affectedVertices(chains, [ref])
}

const overlap = (
  a: ReadonlyMap<string, ReadonlySet<string>>,
  b: ReadonlyMap<string, ReadonlySet<string>>,
): boolean => [...a].some(([chainId, ids]) => [...ids].some((id) => b.get(chainId)?.has(id)))

/** The affected vertices with their positions. */
function affectedEntries(
  chains: readonly SketchChain[],
  affected: ReadonlyMap<string, ReadonlySet<string>>,
) {
  return chains.flatMap((chain) =>
    chain.vertices
      .filter((vertex) => affected.get(chain.id)?.has(vertex.id))
      .map((vertex) => ({ chainId: chain.id, vertex })),
  )
}

/**
 * The working chains after `typed` is entered into `dimension`: millimeters for linear and length,
 * radians for angular. The anchor (`a`; for length the `anchorEnd`) never moves.
 *
 * - **Linear:** `b` translates along the measured direction by `typed − value`. A segment moves as
 *   a whole (both its vertices) and its neighbours stretch; a vertex moves alone.
 * - **Length:** the end away from `anchorEnd` moves along the segment.
 * - **Angular:** segment `b` turns about the measure's centre and keeps its length. It stays on
 *   the side of `a` it is on (the sign of the rays' cross product is kept), so a larger value
 *   opens the angle and a smaller one closes it. A vertex of `b` at the centre stays where it is
 *   (the corner shared with `a`); every other vertex of `b` turns, so a segment that meets `a`
 *   only when extended turns as a whole about the intersection.
 *
 * Refused without a result: a value that is no number, or zero or negative (`value`); an angle
 * outside 0 to π exclusive (`angle`); a dimension without a value (`unmeasured`); a moving vertex
 * the consumer fixes (`formula`); a moving side that shares a vertex with the anchor (`anchor`);
 * a segment that would collapse (`collapse`). The result is not checked against the loop rules:
 * the session's own validation shows what it breaks.
 */
export function driveSketchDimension(
  chains: readonly SketchChain[],
  dimension: SketchDimension,
  typed: number,
  resolveOutside?: OutsideLineResolver,
  isFixed: SketchVertexFixed = () => false,
): SketchDimensionDrive {
  if (!Number.isFinite(typed)) return refuse('value')
  if (dimension.kind === 'angular') {
    if (typed <= 0 || typed >= Math.PI) return refuse('angle')
  } else if (typed <= EPS) return refuse('value')
  const measure = measureSketchDimension(dimension, chains, resolveOutside)
  if (measure.status !== 'ok') return refuse('unmeasured')
  if (isSketchRadiusMeasure(measure)) return driveRadius(chains, dimension, measure, typed, isFixed)
  if (isSketchArcLengthMeasure(measure))
    return driveArcLength(chains, dimension, measure, typed, isFixed)

  let affected: Map<string, Set<string>>
  let anchor = new Map<string, Set<string>>()
  let transform: Transform2D
  if (measure.kind === 'angular') {
    affected = refVertices(chains, dimension.b!)
    // A vertex at the centre does not move by a turn about it: left out, so the corner shared
    // with the anchor stays bit for bit and keeps its lock and binding.
    for (const { chainId, vertex } of affectedEntries(chains, affected))
      if (distance(vertex, measure.center) <= EPS) affected.get(chainId)!.delete(vertex.id)
    anchor = refVertices(chains, dimension.a)
    const side = cross(measure.fromDirection, measure.toDirection) < 0 ? -1 : 1
    transform = rotationAbout(measure.center, side * (typed - measure.valueRad))
  } else {
    if (measure.kind === 'linear') {
      affected = refVertices(chains, dimension.b!)
      anchor = refVertices(chains, dimension.a)
    } else {
      // Length: the one vertex away from the anchored end.
      const { chainId, startVertexId } = dimension.a as Extract<
        SketchDimensionRef,
        { kind: 'segment' }
      >
      const segment = chainSegments(chains.find((chain) => chain.id === chainId)!).find(
        (entry) => entry.startVertexId === startVertexId,
      )!
      const vertexId = dimension.anchorEnd === 'end' ? segment.startVertexId : segment.endVertexId
      affected = new Map([[chainId, new Set([vertexId])]])
    }
    transform = translation(scale(measure.direction, typed - measure.valueMm))
  }

  const moving = affectedEntries(chains, affected)
  // The value the dimension already has: nothing to move, nothing to refuse.
  if (moving.every(({ vertex }) => distance(applyPoint(transform, vertex), vertex) <= EPS))
    return { status: 'ok', chains: [...chains], moved: new Map() }
  if (overlap(affected, anchor)) return refuse('anchor')
  if (moving.some(({ chainId, vertex }) => isFixed(vertex.id, chainId))) return refuse('formula')
  try {
    return { status: 'ok', chains: transformAffected(chains, affected, transform), moved: affected }
  } catch (error) {
    if (!(error instanceof SketchEditError)) throw error
    return refuse('collapse')
  }
}

/**
 * A typed radius or diameter (`typed`, millimeters; a diameter is halved). On a circle both vertices
 * move away from or towards its centre, so it stays a circle (refused with `formula` when the
 * consumer fixes either). On an arc both end vertices stay and its bulge changes
 * (`arcWithRadius`, the side and the minor arc kept as the curve Inspector does); refused below
 * half the chord (`radius`, `diameter`). `moved` names the arc's start vertex, whose segment
 * changed, so the session takes the edit as a step.
 */
function driveRadius(
  chains: readonly SketchChain[],
  dimension: SketchDimension,
  measure: SketchDimensionRadius,
  typed: number,
  isFixed: SketchVertexFixed,
): SketchDimensionDrive {
  const radius = measure.kind === 'diameter' ? typed / 2 : typed
  if (Math.abs(radius - measure.radiusMm) <= EPS)
    return { status: 'ok', chains: [...chains], moved: new Map() }
  if (measure.circle) return scaleCircle(chains, dimension, measure, radius, isFixed)
  return (
    withArc(chains, dimension, (segment, sign) =>
      arcWithRadius(segment.start, segment.end, radius, sign),
    ) ?? refuse(measure.kind)
  )
}

/**
 * A typed arc length (`typed`, millimeters). On an arc both end vertices stay and its bulge changes
 * to meet the length (`bulgeForArcLength`, on the side it bulges to); accepted above the chord up
 * to half a circle on it, else refused with `arc-length`. On a circle the typed circumference
 * scales the circle about its centre, as a typed radius does.
 */
function driveArcLength(
  chains: readonly SketchChain[],
  dimension: SketchDimension,
  measure: SketchDimensionArcLength,
  typed: number,
  isFixed: SketchVertexFixed,
): SketchDimensionDrive {
  if (Math.abs(typed - measure.valueMm) <= EPS)
    return { status: 'ok', chains: [...chains], moved: new Map() }
  if (measure.circle) return scaleCircle(chains, dimension, measure, typed / (2 * Math.PI), isFixed)
  return (
    withArc(chains, dimension, (segment, sign) => {
      const bulge = bulgeForArcLength(segment.start, segment.end, typed, sign)
      return bulge === null ? null : { kind: 'arc', bulge }
    }) ?? refuse('arc-length')
  )
}

/** The circle of `dimension`'s segment scaled about its centre to `radius`. */
function scaleCircle(
  chains: readonly SketchChain[],
  dimension: SketchDimension,
  measure: { center: Point2; radiusMm: number },
  radius: number,
  isFixed: SketchVertexFixed,
): SketchDimensionDrive {
  const { chainId } = dimension.a as Extract<SketchDimensionRef, { kind: 'segment' }>
  const chain = chains.find((entry) => entry.id === chainId)!
  const ids = new Set(chain.vertices.map((vertex) => vertex.id))
  if ([...ids].some((id) => isFixed(id, chainId))) return refuse('formula')
  const factor = radius / measure.radiusMm,
    { center } = measure
  const transform: Transform2D = {
    a: factor,
    b: 0,
    c: 0,
    d: factor,
    tx: center.x * (1 - factor),
    ty: center.y * (1 - factor),
  }
  const affected = new Map([[chainId, ids]])
  try {
    return {
      status: 'ok',
      chains: transformAffected(chains, affected, transform),
      moved: affected,
    }
  } catch (error) {
    if (!(error instanceof SketchEditError)) throw error
    return refuse('collapse')
  }
}

/**
 * The chains with the curve of `dimension`'s arc segment replaced by `next(segment, sign)` (`sign`:
 * the side its bulge is on); null when `next` gives none. Both end vertices stay; `moved` names the
 * arc's start vertex, whose segment changed.
 */
function withArc(
  chains: readonly SketchChain[],
  dimension: SketchDimension,
  next: (segment: { start: Point2; end: Point2 }, sign: 1 | -1) => SketchCurve | null,
): SketchDimensionDrive | null {
  const { chainId, startVertexId } = dimension.a as Extract<SketchDimensionRef, { kind: 'segment' }>
  const chain = chains.find((entry) => entry.id === chainId)!
  const segment = chainSegments(chain).find((entry) => entry.startVertexId === startVertexId)!
  const bulge = segment.curve?.kind === 'arc' ? segment.curve.bulge : 0
  const curve = next(segment, bulge < 0 ? -1 : 1)
  if (!curve) return null
  return {
    status: 'ok',
    chains: chains.map((entry) =>
      entry === chain
        ? {
            ...chain,
            vertices: chain.vertices.map((vertex) =>
              vertex.id === startVertexId ? { ...vertex, curve } : vertex,
            ),
          }
        : entry,
    ),
    moved: new Map([[chainId, new Set([startVertexId])]]),
  }
}

/**
 * The dimension line of a measured linear or length dimension as it is laid out: from the anchor's
 * witness point offset by `placementMm`, along the measured direction for the value.
 */
export function sketchDimensionLine(
  span: SketchDimensionSpan,
  placementMm: number,
): { start: Point2; end: Point2 } {
  const start = addScaled(span.from, span.offsetDirection, placementMm)
  return { start, end: addScaled(start, span.direction, span.valueMm) }
}

/**
 * Flip: the anchor and the moving side swapped. Linear and angular swap `a` and `b`; length swaps
 * `anchorEnd`. The dimension line stays where it was drawn: a linear dimension's `placementMm` is
 * measured from the anchor's witness point along an offset direction that may follow the anchor,
 * so it is read again from the new anchor (which is why the chains are needed); a length
 * dimension's offset direction does not depend on `anchorEnd` and an angular one's radius is
 * about the same centre, so theirs are kept. Null when there is nothing to flip: an outside
 * reference is always the anchor, and a dimension without its second reference is not valid.
 */
export function flipSketchDimension(
  dimension: SketchDimension,
  chains: readonly SketchChain[],
): SketchDimension | null {
  if (dimension.kind === 'length') {
    if (!dimension.anchorEnd) return null
    const flipped: SketchDimension = {
      ...dimension,
      anchorEnd: dimension.anchorEnd === 'start' ? 'end' : 'start',
    }
    return withTextKept(flipped, measureSketchDimension(dimension, chains), chains)
  }
  if (!dimension.b || dimension.a.kind === 'external' || dimension.b.kind === 'external')
    return null
  const flipped: SketchDimension = { ...dimension, a: dimension.b, b: dimension.a }
  if (dimension.kind === 'angular') return flipped
  const before = measureSketchDimension(dimension, chains),
    after = measureSketchDimension(flipped, chains)
  // Without a value there is no drawn line to keep.
  if (!isSketchSpanMeasure(before) || !isSketchSpanMeasure(after)) return flipped
  const { start } = sketchDimensionLine(before, dimension.placementMm)
  return withTextKept(
    { ...flipped, placementMm: dot(sub(start, after.from), after.offsetDirection) },
    before,
    chains,
  )
}

/**
 * A flipped linear or length dimension with its moved text where it was: the text frame runs along
 * the measured direction and its left normal, so a flip that reverses the direction turns both
 * components of `textOffset` around. Unchanged when the direction stays or either side has no
 * value.
 */
function withTextKept(
  flipped: SketchDimension,
  before: SketchDimensionMeasure,
  chains: readonly SketchChain[],
): SketchDimension {
  if (!flipped.textOffset || !isSketchSpanMeasure(before)) return flipped
  const after = measureSketchDimension(flipped, chains)
  if (!isSketchSpanMeasure(after) || dot(before.direction, after.direction) >= 0) return flipped
  const { alongMm, acrossMm } = flipped.textOffset
  return { ...flipped, textOffset: { alongMm: -alongMm + 0, acrossMm: -acrossMm + 0 } }
}

/**
 * The `placementMm` that puts the dimension line (linear, length) or the arc (angular) through
 * `cursor`, or points a radius or diameter leader at it, or puts an arc length's dimension arc
 * through it: the creation and the dimension line drag. Null when the dimension has no value, or
 * when the cursor is on an angular or arc-length dimension's centre (the radius must be above
 * zero).
 */
export function sketchDimensionPlacement(
  dimension: SketchDimension,
  chains: readonly SketchChain[],
  cursor: Point2,
  resolveOutside?: OutsideLineResolver,
): number | null {
  const measure = measureSketchDimension(dimension, chains, resolveOutside)
  if (measure.status !== 'ok') return null
  if (isSketchRadiusMeasure(measure)) return sketchRadiusPlacement(measure, cursor)
  if (isSketchArcLengthMeasure(measure)) {
    // The dimension arc needs a radius above zero: not on the centre.
    const offsetMm = arcLengthOffsetAt(measure, cursor)
    return measure.radiusMm + offsetMm > EPS ? offsetMm : null
  }
  if (measure.kind !== 'angular') return dot(sub(cursor, measure.from), measure.offsetDirection)
  const radius = distance(cursor, measure.center)
  return radius > EPS ? radius : null
}

/** What the dimension tool picked before the dimension line is placed. */
export interface SketchDimensionPicks {
  /** The first pick: the anchor, unless the second is an outside reference. */
  first: SketchDimensionRef
  /** Where the first pick was clicked: a length dimension anchors the nearer end. */
  firstAt: Point2
  /** The second pick; null (Enter), or the first segment again, for its length. */
  second: SketchDimensionRef | null
  /** What a curved first pick (an arc) gives: a radius (the default), a diameter or an arc length. */
  curveKind?: 'radius' | 'diameter' | 'arc-length'
}

export type SketchDimensionPlaced =
  | { status: 'ok'; dimension: SketchDimension }
  | SketchDimensionRefused<SketchDimensionPlaceRefusal>

/**
 * The sketch axis a dimension between two vertices measures along, by where its line is placed:
 * beside the pair across y it measures x, and the reverse; inside the pair's bounds, or equally
 * far out both ways, the axis they are farther apart along. Vertices with no separation along one
 * axis are measured along the other wherever the cursor is.
 */
function vertexPairAxis(a: Point2, b: Point2, cursor: Point2): 'x' | 'y' {
  const apart = { x: Math.abs(b.x - a.x), y: Math.abs(b.y - a.y) }
  if (apart.x <= EPS !== apart.y <= EPS) return apart.x <= EPS ? 'y' : 'x'
  const outside = (axis: 'x' | 'y') =>
    Math.max(
      Math.min(a[axis], b[axis]) - cursor[axis],
      cursor[axis] - Math.max(a[axis], b[axis]),
      0,
    )
  const out = { x: outside('x'), y: outside('y') }
  if (Math.abs(out.x - out.y) > EPS) return out.y > out.x ? 'x' : 'y'
  return apart.x >= apart.y ? 'x' : 'y'
}

/**
 * The dimension two picks and the cursor give, with id `id` and its line through `cursor`:
 *
 * - one segment (no second pick, or the same segment again): `length`, anchored at the end nearer
 *   the first click (the start on a tie);
 * - two parallel segments, or a vertex and a segment: `linear`;
 * - two vertices: `linear` along the sketch axis the cursor chooses (`vertexPairAxis`);
 * - two segments that are not parallel: `angular`;
 * - an outside reference and a vertex or a parallel segment: `linear` with the outside reference
 *   as `a`, whichever was picked first.
 *
 * - an arc alone (no second pick, or the same arc again): `radius`, or `diameter` or `arc-length`
 *   with `curveKind`, its leader (an arc length's dimension arc) at the cursor.
 *
 * The first pick is the anchor `a` otherwise. Refused: a curved segment with any other reference
 * (`curve`: other dimensions take its end points); a half-ellipse alone (`ellipse`); a vertex or
 * an outside line alone; two outside references; an outside line with a segment that is not
 * parallel; a linear pair that shares a vertex (it measures zero and could not be driven);
 * references that do not resolve or have no length; an arc placed on its centre.
 */
export function placeSketchDimension(
  chains: readonly SketchChain[],
  picks: SketchDimensionPicks,
  cursor: Point2,
  id: string,
  resolveOutside?: OutsideLineResolver,
): SketchDimensionPlaced {
  const { first, second } = picks
  const curveOf = (ref: SketchDimensionRef | null) => {
    if (ref?.kind !== 'segment') return undefined
    const geometry = sketchDimensionRefGeometry(ref, chains)
    return geometry?.kind === 'line' ? geometry.curve : undefined
  }
  const firstCurve = curveOf(first)
  let draft: SketchDimension
  if (firstCurve || curveOf(second)) {
    // A curve takes a radius or diameter of its own; other dimensions take its end points.
    if (second && !sameSketchDimensionRef(first, second)) return refuse('curve')
    if (firstCurve?.kind !== 'arc')
      return refuse(picks.curveKind === 'arc-length' ? 'ellipse-length' : 'ellipse')
    draft = { id, kind: picks.curveKind ?? 'radius', a: first, placementMm: 0 }
  } else if (!second || sameSketchDimensionRef(first, second)) {
    if (first.kind !== 'segment') return refuse('second')
    const line = sketchDimensionRefGeometry(first, chains)
    if (line?.kind !== 'line') return refuse('unmeasured')
    const anchorEnd =
      distance(picks.firstAt, line.end) < distance(picks.firstAt, line.start) ? 'end' : 'start'
    draft = { id, kind: 'length', a: first, anchorEnd, placementMm: 0 }
  } else {
    if (first.kind === 'external' && second.kind === 'external') return refuse('outside')
    // An outside reference is always the anchor.
    const [a, b] = second.kind === 'external' ? [second, first] : [first, second]
    const from = sketchDimensionRefGeometry(a, chains, resolveOutside),
      to = sketchDimensionRefGeometry(b, chains, resolveOutside)
    if (!from || !to) return refuse('unmeasured')
    if (
      from.kind === 'line' &&
      to.kind === 'line' &&
      !isParallel(sub(from.end, from.start), sub(to.end, to.start))
    ) {
      if (from.outside) return refuse('outside-angle')
      // The radius is set below; validation wants it above zero.
      draft = { id, kind: 'angular', a, b, placementMm: 1 }
    } else {
      if (overlap(refVertices(chains, a), refVertices(chains, b))) return refuse('shared')
      draft = { id, kind: 'linear', a, b, placementMm: 0 }
      if (from.kind === 'point' && to.kind === 'point')
        draft.axis = vertexPairAxis(from.point, to.point, cursor)
    }
  }
  const measure = measureSketchDimension(draft, chains, resolveOutside)
  if (measure.status !== 'ok') return refuse('unmeasured')
  const placementMm = sketchDimensionPlacement(draft, chains, cursor, resolveOutside)
  if (placementMm === null) return refuse('placement')
  return { status: 'ok', dimension: { ...draft, placementMm } }
}

/** A string edit of the session's dimensions: the new list, and the id kept (Merge) or added (Split). */
export type SketchDimensionStringEdit =
  | { status: 'ok'; dimensions: SketchDimension[]; id: string }
  | SketchDimensionRefused<SketchDimensionStringRefusal>

/**
 * Merge: two linear dimensions that are neighbours in a string (`sketchDimensionString`) become one
 * between their outer witnesses, on the same line. The first along the string keeps its id and the
 * side of its anchor (an anchor at the shared witness moves to the other's far witness); the other
 * is removed. Refused with `merge` otherwise.
 */
export function mergeSketchDimensions(
  dimensions: readonly SketchDimension[],
  chains: readonly SketchChain[],
  idA: string,
  idB: string,
  resolveOutside?: OutsideLineResolver,
): SketchDimensionStringEdit {
  const string = sketchDimensionString(dimensions, idA, (dimension) =>
    measureSketchDimension(dimension, chains, resolveOutside),
  )
  const i = string?.ids.indexOf(idA) ?? -1,
    j = idA === idB ? -1 : (string?.ids.indexOf(idB) ?? -1)
  if (!string?.line || j < 0 || Math.abs(i - j) !== 1) return refuse('merge')
  const at = Math.min(i, j)
  const kept = dimensions.find((dimension) => dimension.id === string.ids[at])!
  const start = string.references[at],
    end = string.references[at + 2]
  const [a, b] = sameSketchDimensionRef(kept.a, start) ? [start, end] : [end, start]
  const merged = sketchStringSegment(kept.id, a, b, string.line, chains, resolveOutside)
  if (!merged) return refuse('merge')
  const other = string.ids[at + 1]
  return {
    status: 'ok',
    dimensions: dimensions.flatMap((dimension) =>
      dimension.id === kept.id ? [merged] : dimension.id === other ? [] : [dimension],
    ),
    id: kept.id,
  }
}

/**
 * Split: a session reference strictly between a linear dimension's two witnesses (along the
 * measured direction) and parallel to them makes two dimensions sharing it, on the same line. Both
 * keep the anchor's side: `(a, reference)` and `(reference, b)` (an outside reference is always
 * the anchor). The piece first along the string keeps the id; the other is added as `newId` right
 * after it. Refused with `split` otherwise.
 */
export function splitSketchDimension(
  dimensions: readonly SketchDimension[],
  chains: readonly SketchChain[],
  id: string,
  reference: SketchDimensionRef,
  newId: string,
  resolveOutside?: OutsideLineResolver,
): SketchDimensionStringEdit {
  const dimension = dimensions.find((entry) => entry.id === id)
  if (dimension?.kind !== 'linear' || !dimension.b) return refuse('split')
  const measure = measureSketchDimension(dimension, chains, resolveOutside)
  const at = sketchDimensionRefGeometry(reference, chains, resolveOutside)
  if (!isSketchSpanMeasure(measure) || !at) return refuse('split')
  // A line across the direction is at one place along it, wherever on the line it is read.
  const along = dot(sub(at.kind === 'point' ? at.point : at.start, measure.from), measure.direction)
  if (along <= EPS || along >= measure.valueMm - EPS) return refuse('split')
  const line = {
    point: addScaled(measure.from, measure.offsetDirection, dimension.placementMm),
    direction: measure.direction,
  }
  const forward = canonicalStringDirection(measure.direction) === measure.direction
  const near = sketchStringSegment(
      forward ? id : newId,
      dimension.a,
      reference,
      line,
      chains,
      resolveOutside,
    ),
    far = sketchStringSegment(
      forward ? newId : id,
      reference,
      dimension.b,
      line,
      chains,
      resolveOutside,
    )
  if (!near || !far) return refuse('split')
  const [first, second] = forward ? [near, far] : [far, near]
  return {
    status: 'ok',
    dimensions: dimensions.flatMap((entry) => (entry.id === id ? [first, second] : [entry])),
    id: newId,
  }
}
