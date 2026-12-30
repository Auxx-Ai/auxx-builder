/**
 * Offset (OF): a parallel copy of a polyline at a distance, with mitred corners. Each segment moves
 * parallel by the distance and its neighbours are extended or trimmed to meet it (segment lengths
 * change). Shared by the editor's Offset tool (detail lines and wall junction polylines) and the
 * sketch sessions' Offset (`modify-tools`). Pure; refusals throw `SketchEditError`.
 *
 * Curves (sketch curves): an arc offsets to the concentric arc (`offsetCurve`); a corner between an
 * arc and a line or another arc joins where the two offset curves, extended along their line or
 * circle, meet (`intersectCurves`); a half-ellipse is refused (its offset is no ellipse). A spline
 * (SPL7) offsets as a chain of arcs within 0.1 mm of its true offset: `offsetChain` replaces each
 * spline segment by arcs first (`splineChainAsArcs`, new vertices between them), so the result has
 * more vertices than the chain; `offsetCurvedChain` (one point per vertex) refuses a spline
 * (`OFFSET_SPLINE_EXPAND_REASON`): expand it first.
 */
import type { LineStyle, SketchCurve, SketchVertex } from '../../model/sketch'
import { SKETCH_CURVE_LIMITS } from '../../config/editor-policy'
import {
  cross,
  dot,
  length,
  lineIntersection,
  perpendicular,
  scale,
  sub,
  add,
  type Point2,
} from '../vec2'
import {
  type ChainSegment,
  chainHasCurve,
  type IdGenerator,
  plainVertex,
  type SketchChain,
  SketchEditError,
  chainSegments,
  withSegmentData,
} from './chains'
import {
  arcGeometry,
  bulgeFromCenter,
  circleShape,
  closestPointOnCurve,
  curveTangentAt,
  type CurveSegment,
  intersectCurves,
  offsetCurve,
  splineArcChain,
} from './curves'
import { SKETCH_TOLERANCE_MM } from './segments'

/** A mitre longer than this many offset distances is refused (a corner sharper than about 30°). */
export const OFFSET_MITRE_LIMIT = 4
export const OFFSET_SHARP_REASON = 'The corner is too sharp to offset by this distance'
export const OFFSET_COLLAPSE_REASON = 'A segment would collapse'
/** A half-ellipse in the chain: the offset of an ellipse is not an ellipse (sketch curves, phase 1). */
export const OFFSET_ELLIPSE_REASON = 'An ellipse cannot be offset'
/** A spline tighter than the offset distance somewhere (an arc of its offset would vanish). */
export const OFFSET_SPLINE_TIGHT_REASON = 'The spline is too tight to offset by this distance'
/** `offsetCurvedChain` keeps one point per vertex, which a spline's offset (arcs) cannot. */
export const OFFSET_SPLINE_EXPAND_REASON = 'Replace the spline by arcs before this offset'
/** A curved corner whose two offset curves, extended, do not meet. */
export const OFFSET_CURVE_JOIN_REASON =
  'The curve cannot be joined to its neighbor at this distance'

/** Which side of the line `start → end` the point is on: 1 left (the left normal), −1 right. */
export function sideOf(start: Point2, end: Point2, point: Point2): 1 | -1 {
  return cross(sub(end, start), sub(point, start)) < 0 ? -1 : 1
}

const leftNormal = (start: Point2, end: Point2): Point2 => {
  const direction = sub(end, start),
    size = length(direction)
  if (!(size > SKETCH_TOLERANCE_MM)) throw new SketchEditError(OFFSET_COLLAPSE_REASON)
  return scale(perpendicular(direction), 1 / size)
}

/**
 * The polyline `points` offset by `distanceMm` along the left normal of each segment (negative:
 * right). One point per input point: open ends take the plain perpendicular offset, every other
 * point the intersection of its two neighbouring offset lines (collinear neighbours share the
 * offset point). Refuses a mitre longer than `mitreLimit` × distance and a segment that would
 * shrink below the sketch tolerance or reverse.
 */
export function offsetPolyline(
  points: readonly Point2[],
  closed: boolean,
  distanceMm: number,
  options: { mitreLimit?: number } = {},
): Point2[] {
  if (!Number.isFinite(distanceMm)) throw new SketchEditError('Offset distance must be finite')
  const count = points.length
  const segmentCount = closed ? count : count - 1
  if (count < 2 || (closed && count < 3)) throw new SketchEditError(OFFSET_COLLAPSE_REASON)
  const normals = Array.from({ length: segmentCount }, (_, index) =>
    leftNormal(points[index], points[(index + 1) % count]),
  )
  const shifted = (index: number) => {
    const offset = scale(normals[index], distanceMm)
    return [add(points[index], offset), add(points[(index + 1) % count], offset)] as const
  }
  const limit = (options.mitreLimit ?? OFFSET_MITRE_LIMIT) * Math.abs(distanceMm)
  const result = points.map((point, index) => {
    const before = closed ? (index + segmentCount - 1) % segmentCount : index - 1
    const after = closed || index < segmentCount ? index : -1
    if (before < 0) return add(point, scale(normals[after], distanceMm))
    if (after < 0) return add(point, scale(normals[before], distanceMm))
    const [a1, a2] = shifted(before),
      [b1, b2] = shifted(after)
    const crossing = lineIntersection(a1, a2, b1, b2, SKETCH_TOLERANCE_MM)
    if (!crossing) {
      // Parallel neighbours: collinear (one shared offset point) or a full turn back (no mitre).
      if (dot(normals[before], normals[after]) <= 0) throw new SketchEditError(OFFSET_SHARP_REASON)
      return add(point, scale(normals[after], distanceMm))
    }
    if (length(sub(crossing.point, point)) > limit + SKETCH_TOLERANCE_MM)
      throw new SketchEditError(OFFSET_SHARP_REASON)
    return crossing.point
  })
  for (let index = 0; index < segmentCount; index += 1) {
    const next = (index + 1) % count
    const original = sub(points[next], points[index]),
      offset = sub(result[next], result[index])
    if (length(offset) <= SKETCH_TOLERANCE_MM || dot(original, offset) <= 0)
      throw new SketchEditError(OFFSET_COLLAPSE_REASON)
  }
  return result
}

/**
 * The signed offset (positive: left of the chain's direction) that puts the result on `point`'s
 * side of the segment starting at `startVertexId`. The editor tool, the session tool and the wall
 * command choose the side this way; the rest of the chain follows the same side consistently.
 */
export function signedOffsetFor(
  chain: Pick<SketchChain, 'vertices' | 'closed'>,
  startVertexId: string,
  point: Point2,
  distanceMm: number,
): number {
  const segment = chainSegments(chain).find((s) => s.startVertexId === startVertexId)
  if (!segment) throw new SketchEditError(`Vertex ${startVertexId} does not start a segment`)
  return curveSideOf(segment, point) * distanceMm
}

/**
 * Which side of the segment `point` is on, along the segment's direction (1 left, −1 right). A
 * straight segment is `sideOf`; a curved one is judged against its tangent at the point of the
 * curve nearest to `point`, so a point between the chord and an arc is on the arc's inner side.
 */
export function curveSideOf(segment: CurveSegment, point: Point2): 1 | -1 {
  if (!segment.curve) return sideOf(segment.start, segment.end, point)
  const nearest = closestPointOnCurve(segment, point)
  const tangent = curveTangentAt(segment, nearest.t)
  if (!tangent) return sideOf(segment.start, segment.end, point)
  return sideOf(nearest.point, add(nearest.point, tangent), point)
}

/** How far a line is extended either way to meet a curve at a corner (millimetres). */
const LINE_REACH_MM = 1e7

/** The offset segment extended along its whole line or circle, as segments `intersectCurves` takes. */
export function extendedCurve(segment: CurveSegment): CurveSegment[] {
  if (segment.curve?.kind === 'arc') {
    const arc = arcGeometry(segment.start, segment.end, segment.curve.bulge)
    const circle = arc && circleShape(arc.center, arc.radius)
    if (circle)
      return [
        { start: circle.points[0], end: circle.points[1], curve: circle.curves[0] },
        { start: circle.points[1], end: circle.points[0], curve: circle.curves[1] },
      ]
  }
  const direction = sub(segment.end, segment.start),
    size = length(direction)
  const reach = scale(direction, LINE_REACH_MM / size)
  return [{ start: sub(segment.start, reach), end: add(segment.end, reach) }]
}

/**
 * The corner point where the offset segments `before` and `after` meet, near the original vertex
 * `at`: their shared end when they still touch (tangent neighbours), the mitre of two lines, or the
 * meeting of the extended line and circle (or two circles) nearest to the offset ends.
 */
function curvedCorner(
  before: CurveSegment,
  after: CurveSegment,
  at: Point2,
  normals: { before: Point2; after: Point2 },
  limit: number,
): Point2 {
  if (length(sub(before.end, after.start)) <= SKETCH_TOLERANCE_MM) return before.end
  let corner: Point2 | null = null
  if (!before.curve && !after.curve) {
    const crossing = lineIntersection(
      before.start,
      before.end,
      after.start,
      after.end,
      SKETCH_TOLERANCE_MM,
    )
    if (!crossing) {
      if (dot(normals.before, normals.after) <= 0) throw new SketchEditError(OFFSET_SHARP_REASON)
      return after.start
    }
    corner = crossing.point
  } else {
    const natural = scale(add(before.end, after.start), 0.5)
    let best = Number.POSITIVE_INFINITY
    for (const a of extendedCurve(before))
      for (const b of extendedCurve(after))
        for (const hit of intersectCurves(a, b, SKETCH_TOLERANCE_MM).hits) {
          const away = length(sub(hit.point, natural))
          if (away < best) {
            best = away
            corner = hit.point
          }
        }
    if (!corner) throw new SketchEditError(OFFSET_CURVE_JOIN_REASON)
  }
  if (length(sub(corner, at)) > limit + SKETCH_TOLERANCE_MM)
    throw new SketchEditError(OFFSET_SHARP_REASON)
  return corner
}

/** Rounding above the bulge limit still taken as the limit (a half circle rejoined). */
const BULGE_ROUNDING = 1e-9

/** The left unit normal of a segment at its start or end (its tangent turned left). */
function normalAt(segment: CurveSegment, t: 0 | 1): Point2 {
  const tangent = segment.curve ? curveTangentAt(segment, t) : null
  if (tangent) return perpendicular(tangent)
  return leftNormal(segment.start, segment.end)
}

/**
 * The arc on the same circle as `original` (an arc) from `start` to `end`, turning the same way:
 * its curve, refused when it would wrap past its other end (collapse) or exceed a half circle.
 */
export function rejoinedArc(
  original: ChainSegment,
  bulge: number,
  offset: CurveSegment,
  start: Point2,
  end: Point2,
): SketchCurve {
  // Both ends where the concentric offset put them (tangent joins, open ends): the same sweep.
  if (
    length(sub(start, offset.start)) <= SKETCH_TOLERANCE_MM &&
    length(sub(end, offset.end)) <= SKETCH_TOLERANCE_MM
  )
    return { kind: 'arc', bulge }
  const arc = arcGeometry(original.start, original.end, bulge)
  if (!arc) throw new SketchEditError(OFFSET_COLLAPSE_REASON)
  const next = bulgeFromCenter(start, end, arc.center, bulge > 0 ? 1 : -1, SKETCH_TOLERANCE_MM)
  if (next === null) throw new SketchEditError(OFFSET_COLLAPSE_REASON)
  // A sweep more than a half turn longer than the original's wrapped round: the ends crossed.
  if (Math.abs(4 * Math.atan(next)) > Math.abs(arc.sweep) + Math.PI)
    throw new SketchEditError(OFFSET_COLLAPSE_REASON)
  const limit = SKETCH_CURVE_LIMITS.maxAbsBulge
  if (Math.abs(next) > limit + BULGE_ROUNDING) throw new SketchEditError(OFFSET_SHARP_REASON)
  return { kind: 'arc', bulge: Math.max(-limit, Math.min(limit, next)) }
}

/**
 * A chain with curves offset by `distanceMm` along the left normal (negative: right): one point per
 * vertex, as `offsetPolyline`, and the curve of each segment after the offset (arcs keep their
 * center; undefined: straight). Open ends take the plain offset of their segment; every other
 * vertex the corner of `curvedCorner`. Refuses a half-ellipse, an arc whose radius would reach
 * zero, a join that does not exist or lies beyond the mitre limit, and a segment that would
 * collapse or reverse.
 */
export function offsetCurvedChain(
  chain: Pick<SketchChain, 'vertices' | 'closed'>,
  distanceMm: number,
  options: { mitreLimit?: number } = {},
): { points: Point2[]; curves: (SketchCurve | undefined)[] } {
  if (!Number.isFinite(distanceMm)) throw new SketchEditError('Offset distance must be finite')
  const segments = chainSegments(chain)
  const count = chain.vertices.length
  if (!segments.length) throw new SketchEditError(OFFSET_COLLAPSE_REASON)
  if (segments.some((segment) => segment.curve?.kind === 'half-ellipse'))
    throw new SketchEditError(OFFSET_ELLIPSE_REASON)
  if (segments.some((segment) => segment.curve?.kind === 'spline'))
    throw new SketchEditError(OFFSET_SPLINE_EXPAND_REASON)
  const shifted = segments.map((segment) => {
    const offset = offsetCurve(segment, distanceMm, SKETCH_TOLERANCE_MM)
    if (!offset) throw new SketchEditError(OFFSET_COLLAPSE_REASON)
    return offset
  })
  const limit = (options.mitreLimit ?? OFFSET_MITRE_LIMIT) * Math.abs(distanceMm)
  const segmentCount = segments.length
  const points = chain.vertices.map((vertex, index) => {
    const before = chain.closed ? (index + segmentCount - 1) % segmentCount : index - 1
    const after = chain.closed || index < segmentCount ? index : -1
    if (before < 0) return shifted[after].start
    if (after < 0) return shifted[before].end
    return curvedCorner(
      shifted[before],
      shifted[after],
      vertex,
      { before: normalAt(segments[before], 1), after: normalAt(segments[after], 0) },
      limit,
    )
  })
  const curves = chain.vertices.map((): SketchCurve | undefined => undefined)
  for (const segment of segments) {
    const index = segment.index
    const next = (index + 1) % count
    const start = points[index],
      end = points[next]
    if (segment.curve?.kind === 'arc') {
      curves[index] = rejoinedArc(segment, segment.curve.bulge, shifted[index], start, end)
      continue
    }
    const original = sub(segment.end, segment.start),
      offset = sub(end, start)
    if (length(offset) <= SKETCH_TOLERANCE_MM || dot(original, offset) <= 0)
      throw new SketchEditError(OFFSET_COLLAPSE_REASON)
  }
  return { points, curves }
}

/** Whether a segment of the chain is a spline. */
export const chainHasSpline = (chain: Pick<SketchChain, 'vertices' | 'closed'>): boolean =>
  chainSegments(chain).some((segment) => segment.curve?.kind === 'spline')

/**
 * `chain` with each spline segment replaced by a tangent-continuous chain of arcs (and lines) whose
 * offset by `distanceMm` (positive: left) lies within 0.1 mm of the spline's true offset
 * (`splineArcChain`, SPL7; 0 approximates the spline itself). The spline's start vertex keeps its id
 * and fields; the vertices between the arcs are new, with ids from `newVertexId` or, without one,
 * `<start id>~<n>` (unique in the chain), and the spline's segment style. Refuses a spline tighter
 * than the distance (`OFFSET_SPLINE_TIGHT_REASON`). A chain without splines is returned as it is.
 */
export function splineChainAsArcs<T extends SketchChain>(
  chain: T,
  distanceMm = 0,
  newVertexId?: IdGenerator,
): T {
  if (!chainHasSpline(chain)) return chain
  const used = new Set(chain.vertices.map((vertex) => vertex.id))
  const freshId = (base: string): string => {
    if (newVertexId) return newVertexId()
    let n = 1
    while (used.has(`${base}~${n}`)) n += 1
    used.add(`${base}~${n}`)
    return `${base}~${n}`
  }
  const styles: Record<string, LineStyle> = { ...(chain.segmentStyles ?? {}) }
  const vertices: SketchVertex[] = []
  const segments = chainSegments(chain)
  chain.vertices.forEach((vertex, index) => {
    const segment = segments[index]
    if (segment?.curve?.kind !== 'spline') {
      vertices.push(vertex)
      return
    }
    const pieces = splineArcChain(segment, distanceMm)
    if (!pieces) throw new SketchEditError(OFFSET_SPLINE_TIGHT_REASON)
    pieces.forEach((piece, at) => {
      const data = piece.curve ? { curve: piece.curve } : {}
      if (at === 0) {
        vertices.push(withSegmentData(vertex, data))
        return
      }
      const id = freshId(vertex.id)
      vertices.push(withSegmentData({ id, x: piece.start.x, y: piece.start.y }, data))
      const style = chain.segmentStyles?.[vertex.id]
      if (style) styles[id] = { ...style }
    })
  })
  const next = { ...chain, vertices } as T
  if (Object.keys(styles).length) next.segmentStyles = styles
  return next
}

/**
 * `chain` offset by `distanceMm` on `side` (1 left of its direction, −1 right) with mitred corners
 * (`offsetPolyline`). `keepIds` keeps the chain id, the vertex ids and the segment styles (a moved
 * chain); otherwise the result takes `ids.newChainId` and fresh vertex ids from `ids.newVertexId`,
 * with segment styles re-keyed to the new vertices (a copy). A spline segment offsets as arcs
 * (`splineChainAsArcs`): the result has a vertex between each two of them, new in both cases (with
 * `keepIds`, from `ids.newVertexId` when given, else `<start id>~<n>`).
 */
export function offsetChain<T extends SketchChain>(
  source: T,
  distanceMm: number,
  side: 1 | -1,
  ids: { newChainId?: string | IdGenerator; newVertexId?: IdGenerator },
  options: { mitreLimit?: number; keepIds?: boolean } = {},
): T {
  const chain = splineChainAsArcs(
    source,
    distanceMm * side,
    options.keepIds ? ids.newVertexId : undefined,
  )
  // A chain with curves offsets curve-aware; a straight one exactly as before.
  const curved = chainHasCurve(chain) ? offsetCurvedChain(chain, distanceMm * side, options) : null
  const points =
    curved?.points ?? offsetPolyline(chain.vertices, chain.closed, distanceMm * side, options)
  const shaped = <V extends SketchVertex>(vertex: V, index: number): V =>
    curved
      ? withSegmentData(vertex, curved.curves[index] ? { curve: curved.curves[index] } : {})
      : vertex
  if (options.keepIds) {
    const vertices = chain.vertices.map((vertex, index) =>
      shaped({ ...vertex, ...points[index] }, index),
    )
    return { ...chain, vertices }
  }
  if (!ids.newChainId || !ids.newVertexId)
    throw new SketchEditError('An offset copy needs new chain and vertex ids')
  const newVertexId = ids.newVertexId
  const vertices: SketchVertex[] = points.map((point, index) =>
    shaped({ ...plainVertex(chain.vertices[index], newVertexId()), ...point }, index),
  )
  const rekey = new Map(chain.vertices.map((vertex, index) => [vertex.id, vertices[index].id]))
  const segmentStyles: Record<string, LineStyle> = {}
  for (const [key, style] of Object.entries(chain.segmentStyles ?? {})) {
    const next = rekey.get(key)
    if (next) segmentStyles[next] = { ...style }
  }
  const id = typeof ids.newChainId === 'function' ? ids.newChainId() : ids.newChainId
  const next = { ...chain, id, vertices } as T
  if (Object.keys(segmentStyles).length) next.segmentStyles = segmentStyles
  else delete next.segmentStyles
  return next
}
