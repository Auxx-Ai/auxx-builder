/**
 * Fit-point editing of sketch splines: a selected spline segment shows a grip on each of its
 * interior fit points (its two ends are the vertices' own grips); dragging one refits the spline
 * through the moved point (`refitSplineSegment`), and Insert fit point and Delete fit point add or
 * remove one. A refit keeps the segment's tangent flags, each flagged end taking the neighboring
 * segment's tangent at the shared vertex (a closed spline's two halves stay smooth at both joins).
 * A spline left with no interior fit point is straight (a spline through two points is a line), so
 * its curve goes. A spline saved without fit points (control points edited directly) shows no
 * fit-point grips.
 *
 * Pure: every function returns a new chain (vertex ids kept) or throws `SketchEditError`.
 */
import {
  type ChainSegment,
  chainSegments,
  curveTangentAt,
  SketchEditError,
  type SketchChain,
} from '../../geometry/sketch'
import {
  type SplineFitEnds,
  splineBreakpoints,
  splineDerivativeAt,
  splineFromFitPoints,
  splinePointAt,
  type WorldSpline,
  worldFitPoints,
  worldSpline,
} from '../../geometry/sketch/spline'
import { distance, type Point2 } from '../../geometry/vec2'
import type { SketchSplineCurve } from '../../model/sketch'
import { SPLINE_LIMITS } from '../../model/spline'

export const SPLINE_FIT_POINT_TOO_CLOSE_MESSAGE =
  'Pick a point away from the neighboring points of the spline'
export const SPLINE_NOT_A_SPLINE_MESSAGE = 'Select a spline segment first'
export const SPLINE_NO_FIT_POINT_MESSAGE = 'The spline has no fit point to delete'
export const SPLINE_FIT_POINT_LIMIT_MESSAGE = 'The spline has the most fit points it can hold'
/** Fit points closer than this (mm) to a neighbor refuse a refit (the fit would be singular). */
const FIT_POINT_GAP_MM = 1e-3

type SplineSegment = ChainSegment & { curve: SketchSplineCurve }

/** The spline segment of `chain` starting at `startVertexId`, or null when it is not a spline. */
export function splineSegmentOf(
  chain: Pick<SketchChain, 'vertices' | 'closed'>,
  startVertexId: string,
): SplineSegment | null {
  const segment = chainSegments(chain as SketchChain).find(
    (entry) => entry.startVertexId === startVertexId,
  )
  return segment?.curve?.kind === 'spline' ? (segment as SplineSegment) : null
}

/** The world positions of a spline segment's interior fit points (its grips); empty when none. */
export function splineFitPointGrips(segment: ChainSegment): Point2[] {
  if (segment.curve?.kind !== 'spline' || !segment.curve.fitPoints?.length) return []
  return worldFitPoints(segment.start, segment.end, segment.curve).slice(1, -1)
}

/**
 * The end directions a refit of `segment` holds at its tangent-flagged ends: the neighboring
 * segment's tangent at the shared vertex (the previous segment's end at the start, the next one's
 * start at the end; in a closed two-vertex spline loop, both are the other half), so the join stays
 * smooth whatever the edit; the segment's own current direction where it has no neighbor there.
 */
function refitEnds(chain: SketchChain, segment: SplineSegment): SplineFitEnds {
  const segments = chainSegments(chain)
  const count = segments.length
  const at = segment.index
  const previous = at > 0 || chain.closed ? segments[(at - 1 + count) % count] : undefined
  const next = at < count - 1 || chain.closed ? segments[(at + 1) % count] : undefined
  const own = worldSpline(segment.start, segment.end, segment.curve)
  const neighbor = (other: ChainSegment | undefined, t: 0 | 1) =>
    other && other.index !== at ? curveTangentAt(other, t) : null
  return {
    ...(segment.curve.startTangent
      ? { startTangent: neighbor(previous, 1) ?? splineDerivativeAt(own, 0) }
      : {}),
    ...(segment.curve.endTangent
      ? { endTangent: neighbor(next, 0) ?? splineDerivativeAt(own, 1) }
      : {}),
  }
}

const finitePoint = (p: Point2) => Number.isFinite(p.x) && Number.isFinite(p.y)

/**
 * `chain` with the spline starting at `startVertexId` refitted through `interior` (world, its ends
 * excluded), its tangent flags kept; with no interior point the segment turns straight. Throws
 * `SketchEditError` when the segment is no spline or two consecutive points coincide.
 */
export function refitSplineSegment<T extends SketchChain>(
  chain: T,
  startVertexId: string,
  interior: readonly Point2[],
): T {
  const segment = splineSegmentOf(chain, startVertexId)
  if (!segment) throw new SketchEditError(SPLINE_NOT_A_SPLINE_MESSAGE)
  if (interior.length > SPLINE_LIMITS.maxFitPoints)
    throw new SketchEditError(SPLINE_FIT_POINT_LIMIT_MESSAGE)
  const points = [segment.start, ...interior, segment.end].map((p) => ({ x: p.x, y: p.y }))
  if (points.some((p, i) => i > 0 && distance(p, points[i - 1]) <= FIT_POINT_GAP_MM))
    throw new SketchEditError(SPLINE_FIT_POINT_TOO_CLOSE_MESSAGE)
  let curve: SketchSplineCurve | undefined
  if (interior.length) {
    curve = { kind: 'spline', ...splineFromFitPoints(points, refitEnds(chain, segment)) }
    if (!curve.controlPoints.every(finitePoint))
      throw new SketchEditError(SPLINE_FIT_POINT_TOO_CLOSE_MESSAGE)
  }
  return {
    ...chain,
    vertices: chain.vertices.map((vertex) => {
      if (vertex.id !== startVertexId) return vertex
      const { curve: _old, ...rest } = vertex
      return curve ? { ...rest, curve } : rest
    }),
  }
}

/** `chain` with interior fit point `index` of the spline at `startVertexId` moved to `point`. */
export function moveSplineFitPoint<T extends SketchChain>(
  chain: T,
  startVertexId: string,
  index: number,
  point: Point2,
): T {
  const segment = splineSegmentOf(chain, startVertexId)
  if (!segment) throw new SketchEditError(SPLINE_NOT_A_SPLINE_MESSAGE)
  const interior = splineFitPointGrips(segment)
  if (index < 0 || index >= interior.length) return chain
  interior[index] = { x: point.x, y: point.y }
  return refitSplineSegment(chain, startVertexId, interior)
}

/** The parameter of the point of `spline` closest to `p` (sampled per span, then refined). */
export function closestSplineParameter(spline: WorldSpline, p: Point2): number {
  const breaks = splineBreakpoints(spline)
  const samples = 32
  let best = 0,
    bestDistance = Infinity
  for (let i = 1; i < breaks.length; i++)
    for (let k = 0; k <= samples; k++) {
      const u = breaks[i - 1] + ((breaks[i] - breaks[i - 1]) * k) / samples
      const d = distance(splinePointAt(spline, u), p)
      if (d < bestDistance) {
        bestDistance = d
        best = u
      }
    }
  // Golden-section refinement in the neighboring sample interval.
  const step = 1 / (samples * Math.max(1, breaks.length - 1))
  let lo = Math.max(0, best - step),
    hi = Math.min(1, best + step)
  const ratio = (Math.sqrt(5) - 1) / 2
  for (let n = 0; n < 40; n++) {
    const a = hi - ratio * (hi - lo),
      b = lo + ratio * (hi - lo)
    if (distance(splinePointAt(spline, a), p) < distance(splinePointAt(spline, b), p)) hi = b
    else lo = a
  }
  return (lo + hi) / 2
}

/**
 * `chain` with a fit point inserted on the spline at `startVertexId`, at the point of the curve
 * nearest `near`, between the fit points around it; the spline is refitted through it.
 */
export function insertSplineFitPoint<T extends SketchChain>(
  chain: T,
  startVertexId: string,
  near: Point2,
): T {
  const segment = splineSegmentOf(chain, startVertexId)
  if (!segment) throw new SketchEditError(SPLINE_NOT_A_SPLINE_MESSAGE)
  const spline = worldSpline(segment.start, segment.end, segment.curve)
  const u = closestSplineParameter(spline, near)
  const at = splinePointAt(spline, u)
  const interior = splineFitPointGrips(segment)
  const before = interior.filter((p) => closestSplineParameter(spline, p) < u).length
  interior.splice(before, 0, at)
  return refitSplineSegment(chain, startVertexId, interior)
}

/**
 * `chain` with interior fit point `index` of the spline at `startVertexId` removed and the spline
 * refitted; removing the last one leaves the segment straight.
 */
export function deleteSplineFitPoint<T extends SketchChain>(
  chain: T,
  startVertexId: string,
  index: number,
): T {
  const segment = splineSegmentOf(chain, startVertexId)
  if (!segment) throw new SketchEditError(SPLINE_NOT_A_SPLINE_MESSAGE)
  const interior = splineFitPointGrips(segment)
  if (index < 0 || index >= interior.length) return chain
  interior.splice(index, 1)
  return refitSplineSegment(chain, startVertexId, interior)
}

/** The index of the interior fit point of a spline segment nearest `point`, or -1 when none. */
export function nearestSplineFitPoint(segment: ChainSegment, point: Point2): number {
  const grips = splineFitPointGrips(segment)
  let best = -1,
    bestDistance = Infinity
  grips.forEach((grip, index) => {
    const d = distance(grip, point)
    if (d < bestDistance) {
      bestDistance = d
      best = index
    }
  })
  return best
}

// ----- Insert and Delete fit point from the right-click menu ------------------------------------

/**
 * Where the last right-click in a sketch session landed, in sketch millimeters (the overlay writes
 * it on `contextmenu`, `src/scene/sketch-overlay.tsx`); Insert and Delete fit point read it. Null
 * before any right-click. Never saved.
 */
let contextPoint: Point2 | null = null
export const setSketchContextPoint = (point: Point2 | null): void => {
  contextPoint = point ? { x: point.x, y: point.y } : null
}
export const sketchContextPoint = (): Point2 | null => contextPoint

/** The one selected segment of `selection` when it is a spline, with its chain; else null. */
export function selectedSplineSegment(
  chains: readonly SketchChain[] | null | undefined,
  selection: readonly { kind: string; chainId: string; startVertexId?: string }[],
): { chain: SketchChain; segment: ChainSegment } | null {
  if (selection.length !== 1 || selection[0].kind !== 'segment') return null
  const { chainId, startVertexId } = selection[0]
  const chain = chains?.find((c) => c.id === chainId)
  const segment = chain && startVertexId ? splineSegmentOf(chain, startVertexId) : null
  return chain && segment ? { chain, segment } : null
}

/**
 * Whether Insert and Delete fit point can run on `selection` (the action state's
 * `sketchFitPoints`): undefined unless one spline segment is selected; Delete needs a fit point.
 */
export function sketchFitPointsState(
  chains: readonly SketchChain[] | null | undefined,
  selection: readonly { kind: string; chainId: string; startVertexId?: string }[],
): { insert: boolean; delete: boolean } | undefined {
  const target = selectedSplineSegment(chains, selection)
  if (!target) return undefined
  return { insert: true, delete: splineFitPointGrips(target.segment).length > 0 }
}

/**
 * The session chains after Insert or Delete fit point on the selected spline segment at `point`
 * (the right-click; absent: the segment's middle), or the reason it cannot run.
 */
export function sketchFitPointEdit(
  chains: readonly SketchChain[] | null | undefined,
  selection: readonly { kind: string; chainId: string; startVertexId?: string }[],
  op: 'insert' | 'delete',
  point: Point2 | null,
): { chains: SketchChain[] } | { error: string } {
  const target = selectedSplineSegment(chains, selection)
  if (!chains || !target) return { error: SPLINE_NOT_A_SPLINE_MESSAGE }
  const { chain, segment } = target
  const spline = worldSpline(segment.start, segment.end, segment.curve as SketchSplineCurve)
  const at = point ?? splinePointAt(spline, 0.5)
  try {
    let after: SketchChain
    if (op === 'insert') after = insertSplineFitPoint(chain, segment.startVertexId, at)
    else {
      const index = nearestSplineFitPoint(segment, at)
      if (index < 0) return { error: SPLINE_NO_FIT_POINT_MESSAGE }
      after = deleteSplineFitPoint(chain, segment.startVertexId, index)
    }
    return { chains: chains.map((c) => (c.id === chain.id ? after : c)) }
  } catch (error) {
    if (!(error instanceof SketchEditError)) throw error
    return { error: error.message }
  }
}
