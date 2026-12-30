/**
 * Offset of selected edges: only the selected segments of a chain move or copy, not the whole
 * chain. Pure; refusals throw `SketchEditError` before any id is taken, and the inputs are never
 * changed.
 *
 * How a caller uses it:
 * 1. `groupSelectedRuns(chains, selected)`: the selection as runs of touching segments, per chain, in
 *    chain direction. A run covering a whole chain has `whole: true`.
 * 2. `nearestOffsetRun(chains, runs, point)`: the run nearest the cursor and the side the cursor is
 *    on. That one side (1 left, −1 right, of each run's own direction, which is its chain's) goes to
 *    every run, so edges of one outline all go outward or all inward.
 * 3. `offsetRunsMove` (Copy off) or `offsetRunsCopy` (Copy on), with a distance above zero. Each
 *    returns the whole working list in `chains` and the moved or copied segments in `selection`.
 *
 * Copy off, at each end of a run:
 * - no neighbour (an open chain's end): the end takes the plain offset.
 * - a straight neighbour at an angle (SOF12): the joint slides along the neighbour's own line to meet
 *   the moved run. A neighbour between two runs slides at both ends.
 * - a straight neighbour in line (SOF11; parallel to the run's end segment, or to a curve's tangent
 *   there, within `PARALLEL_TOLERANCE`): a gap. The run's end takes the plain offset and the neighbour
 *   stays exactly where it is, and the chain splits there.
 * - a curved neighbour: refused (`OFFSET_CURVED_NEIGHBOUR_REASON`).
 * A neighbour or run segment that would collapse or reverse is refused (`OFFSET_COLLAPSE_REASON`); a
 * joint further than the mitre limit × the distance from where it was is refused
 * (`OFFSET_NEIGHBOUR_REACH_REASON`). A run offsets as an open path first (`offsetChain`, plain ends),
 * so that path's own refusals apply before its ends move onto their neighbours.
 *
 * Ids when a gap splits a chain: every vertex id stays with the segment it starts, so `segmentStyles`,
 * curves and any other per-segment key still name the same segment. The piece that ends at the gap
 * takes one new vertex id from `ids.newVertexId` for its last vertex (a plain vertex, which starts
 * nothing); the piece that starts there keeps the original id. Vertex ids therefore stay unique across
 * the pieces. The piece holding the chain's first segment keeps the chain id and comes first; the
 * others take `ids.newChainId`, in chain order. A closed chain with gaps becomes open pieces, each
 * starting at a gap; with no gap it stays closed with its order and ids unchanged.
 *
 * Copy on: each run gives a new open chain from `offsetChain` (new ids, plain ends, styles re-keyed)
 * and the originals stay untouched. A whole run keeps what `offsetChain` gives, so a closed chain's
 * copy is closed; likewise a whole run under Copy off moves as `offsetChain` with `keepIds`.
 */
import { PARALLEL_TOLERANCE } from '../../config/tolerances'
import type { LineStyle, SketchCurve, SketchSegmentRef, SketchVertex } from '../../model/sketch'
import { cross, dot, length, lineIntersection, sub, type Point2 } from '../vec2'
import {
  type ChainSegment,
  chainSegments,
  type IdGenerator,
  plainVertex,
  type SketchChain,
  SketchEditError,
  withoutSegmentData,
  withSegmentData,
} from './chains'
import { closestPointOnCurve, curveTangentAt, intersectCurves, offsetCurve } from './curves'
import {
  curveSideOf,
  extendedCurve,
  OFFSET_COLLAPSE_REASON,
  OFFSET_CURVE_JOIN_REASON,
  OFFSET_MITRE_LIMIT,
  offsetChain,
  rejoinedArc,
} from './offset'
import { SKETCH_TOLERANCE_MM } from './segments'

/** Same wording as the modify tools' `OFFSET_ZERO_REASON` (geometry does not import the editor). */
export const OFFSET_RUN_DISTANCE_REASON = 'Offset by a distance greater than zero.'
export const OFFSET_CURVED_NEIGHBOUR_REASON =
  'A selected edge cannot be offset next to a curved segment'
export const OFFSET_NEIGHBOUR_REACH_REASON =
  'The neighboring line is too close to in line with the edge to meet it at this distance'

/** Touching selected segments of one chain, in the chain's direction. */
export interface OffsetRun {
  chainId: string
  /** The start vertex of each segment, in order; a run wrapping a closed chain's start crosses it. */
  startVertexIds: string[]
  /** Every segment of the chain is in the run: the caller may use whole-chain behaviour. */
  whole: boolean
}

/** What an offset of runs produces. */
export interface OffsetRunsResult<T extends SketchChain> {
  /** The whole working list: untouched chains as they were (same objects), split ones in place. */
  chains: T[]
  /** The moved or copied segments, under their current chain ids. */
  selection: SketchSegmentRef[]
}

export interface OffsetRunsIds {
  newChainId: IdGenerator
  newVertexId: IdGenerator
}

type RunChain = Pick<SketchChain, 'id' | 'vertices' | 'closed'>

/**
 * `selected` as runs: per chain in the order of `chains`, then by the index of each run's first
 * segment (so a run that wraps a closed chain's start comes last on its chain, and begins before the
 * start). A reference to a missing chain or to a vertex that starts no segment is ignored, as is a
 * repeated one.
 */
export function groupSelectedRuns(
  chains: readonly RunChain[],
  selected: readonly SketchSegmentRef[],
): OffsetRun[] {
  const runs: OffsetRun[] = []
  for (const chain of chains) {
    const segments = chainSegments(chain)
    const count = segments.length
    const ids = new Set(selected.filter((r) => r.chainId === chain.id).map((r) => r.startVertexId))
    const isSelected = segments.map((segment) => ids.has(segment.startVertexId))
    const selectedCount = isSelected.filter(Boolean).length
    if (!selectedCount) continue
    if (selectedCount === count) {
      runs.push({
        chainId: chain.id,
        startVertexIds: segments.map((segment) => segment.startVertexId),
        whole: true,
      })
      continue
    }
    for (let index = 0; index < count; index += 1) {
      const before = chain.closed ? (index + count - 1) % count : index - 1
      if (!isSelected[index] || isSelected[before]) continue
      const startVertexIds: string[] = []
      for (let at = index; isSelected[at % count] && startVertexIds.length < count; at += 1) {
        if (!chain.closed && at >= count) break
        startVertexIds.push(segments[at % count].startVertexId)
      }
      runs.push({ chainId: chain.id, startVertexIds, whole: false })
    }
  }
  return runs
}

/**
 * The run with the segment nearest `point` (the first on a tie), that segment's start vertex, and
 * which side of the segment's direction `point` is on (`curveSideOf`). Null without runs.
 */
export function nearestOffsetRun(
  chains: readonly RunChain[],
  runs: readonly OffsetRun[],
  point: Point2,
): { run: OffsetRun; startVertexId: string; side: 1 | -1; distanceMm: number } | null {
  let best: { run: OffsetRun; segment: ChainSegment; distanceMm: number } | null = null
  for (const run of runs) {
    for (const segment of runSegments(chainOf(chains, run.chainId), run)) {
      const distanceMm = closestPointOnCurve(segment, point).distance
      if (!best || distanceMm < best.distanceMm) best = { run, segment, distanceMm }
    }
  }
  if (!best) return null
  return {
    run: best.run,
    startVertexId: best.segment.startVertexId,
    side: curveSideOf(best.segment, point),
    distanceMm: best.distanceMm,
  }
}

function chainOf<C extends RunChain>(chains: readonly C[], chainId: string): C {
  const chain = chains.find((entry) => entry.id === chainId)
  if (!chain) throw new SketchEditError(`Line ${chainId} is not in the sketch`)
  return chain
}

function runSegments(chain: RunChain, run: OffsetRun): ChainSegment[] {
  const segments = chainSegments(chain)
  return run.startVertexIds.map((id) => {
    const segment = segments.find((entry) => entry.startVertexId === id)
    if (!segment) throw new SketchEditError(`Vertex ${id} does not start a segment`)
    return segment
  })
}

/** The run alone as an open chain: its own vertices, curves and styles, nothing else changed. */
function runPath<T extends SketchChain>(chain: T, segments: readonly ChainSegment[]): T {
  const last = segments[segments.length - 1]
  const vertices = [
    ...segments.map((segment) => chain.vertices[segment.index]),
    withoutSegmentData(chain.vertices[(last.index + 1) % chain.vertices.length]),
  ]
  const path = { ...chain, vertices, closed: false } as T
  const styles = stylesStarting(chain.segmentStyles, new Set(segments.map((s) => s.startVertexId)))
  if (styles) path.segmentStyles = styles
  else delete path.segmentStyles
  return path
}

/** The styles of `chain` keyed by a vertex of `starts`; undefined when none is left. */
function stylesStarting(
  styles: Record<string, LineStyle> | undefined,
  starts: ReadonlySet<string>,
): Record<string, LineStyle> | undefined {
  const kept = Object.entries(styles ?? {}).filter(([key]) => starts.has(key))
  return kept.length ? Object.fromEntries(kept.map(([key, s]) => [key, { ...s }])) : undefined
}

/**
 * Where the run's end at `at` (0 its start, 1 its end, of the end segment `segment`) meets `neighbour`
 * after an offset of `signedMm`: on the neighbour's line, or null when the neighbour is in line (a
 * gap). Refuses a curved neighbour, a curve that never meets the line, and a joint beyond `reachMm`.
 */
function jointOnNeighbour(
  segment: ChainSegment,
  at: 0 | 1,
  neighbour: ChainSegment,
  signedMm: number,
  reachMm: number,
): Point2 | null {
  if (neighbour.curve) throw new SketchEditError(OFFSET_CURVED_NEIGHBOUR_REASON)
  const line = sub(neighbour.end, neighbour.start)
  if (!(length(line) > SKETCH_TOLERANCE_MM)) throw new SketchEditError(OFFSET_COLLAPSE_REASON)
  const chord = sub(segment.end, segment.start)
  const tangent = (segment.curve && curveTangentAt(segment, at)) || chord
  const parallel =
    Math.abs(cross(tangent, line)) <= PARALLEL_TOLERANCE * length(tangent) * length(line)
  if (parallel) return null
  const moved = offsetCurve(segment, signedMm, SKETCH_TOLERANCE_MM)
  if (!moved) throw new SketchEditError(OFFSET_COLLAPSE_REASON)
  let joint: Point2 | null = null
  if (!segment.curve) {
    const crossing = lineIntersection(
      moved.start,
      moved.end,
      neighbour.start,
      neighbour.end,
      SKETCH_TOLERANCE_MM,
    )
    // Too short to tell the lines apart: no intersection exists, so it counts as in line.
    if (!crossing) return null
    joint = crossing.point
  } else {
    const natural = at === 1 ? moved.end : moved.start
    const lineSegment = { start: neighbour.start, end: neighbour.end }
    let best = Number.POSITIVE_INFINITY
    for (const circle of extendedCurve(moved))
      for (const stretched of extendedCurve(lineSegment))
        for (const hit of intersectCurves(circle, stretched, SKETCH_TOLERANCE_MM).hits) {
          const away = length(sub(hit.point, natural))
          if (away < best) {
            best = away
            joint = hit.point
          }
        }
    if (!joint) throw new SketchEditError(OFFSET_CURVE_JOIN_REASON)
  }
  const from = at === 1 ? segment.end : segment.start
  if (length(sub(joint, from)) > reachMm + SKETCH_TOLERANCE_MM)
    throw new SketchEditError(OFFSET_NEIGHBOUR_REACH_REASON)
  return joint
}

/** A partly selected chain moved in place (Copy off) with a spline among the moved segments. */
export const OFFSET_SPLINE_RUN_REASON =
  'Offset a spline as a copy, or select its whole line to move it'

const assertKeepsDirection = (from: Point2, to: Point2, nextFrom: Point2, nextTo: Point2) => {
  const original = sub(to, from),
    moved = sub(nextTo, nextFrom)
  if (length(moved) <= SKETCH_TOLERANCE_MM || dot(original, moved) <= 0)
    throw new SketchEditError(OFFSET_COLLAPSE_REASON)
}

/** One partly selected chain worked out, before any id is taken. */
interface ChainPlan {
  /** Each vertex as the end of the segment before it, and as the start of the segment after it. */
  asEnd: Point2[]
  asStart: Point2[]
  /** The new curve of a moved curved segment, by the index of its start vertex. */
  curves: Map<number, SketchCurve>
  /** Indices of the vertices where a gap splits the chain, ascending. */
  gaps: number[]
}

function planChain<T extends SketchChain>(
  chain: T,
  runs: readonly OffsetRun[],
  distanceMm: number,
  side: 1 | -1,
  mitreLimit: number,
): ChainPlan {
  const segments = chainSegments(chain)
  const count = segments.length,
    vertexCount = chain.vertices.length
  const signedMm = distanceMm * side
  const reachMm = mitreLimit * distanceMm
  const asEnd: Point2[] = [...chain.vertices]
  const asStart: Point2[] = [...chain.vertices]
  const curves = new Map<number, SketchCurve>()
  const gaps = new Set<number>()
  const inRun = new Set<number>()

  for (const run of runs) {
    const own = runSegments(chain, run)
    // A spline's offset is arcs with new vertices between them, which a run moved in place cannot
    // hold (one point per vertex): offset it as a copy or as its whole chain.
    if (own.some((segment) => segment.curve?.kind === 'spline'))
      throw new SketchEditError(OFFSET_SPLINE_RUN_REASON)
    for (const segment of own) inRun.add(segment.index)
    const path = offsetChain(
      runPath(chain, own),
      distanceMm,
      side,
      {},
      { mitreLimit, keepIds: true },
    )
    own.forEach((segment, index) => {
      asEnd[segment.index] = asStart[segment.index] = path.vertices[index]
    })
    const first = own[0],
      last = own[own.length - 1]
    const lastVertex = (last.index + 1) % vertexCount
    asEnd[lastVertex] = asStart[lastVertex] = path.vertices[own.length]

    const hasBefore = chain.closed || first.index > 0
    if (hasBefore) {
      const joint = jointOnNeighbour(
        first,
        0,
        segments[(first.index + count - 1) % count],
        signedMm,
        reachMm,
      )
      if (joint) asEnd[first.index] = asStart[first.index] = joint
      else {
        asEnd[first.index] = chain.vertices[first.index]
        gaps.add(first.index)
      }
    }
    const hasAfter = chain.closed || last.index < count - 1
    if (hasAfter) {
      const joint = jointOnNeighbour(last, 1, segments[(last.index + 1) % count], signedMm, reachMm)
      if (joint) asEnd[lastVertex] = asStart[lastVertex] = joint
      else {
        asStart[lastVertex] = chain.vertices[lastVertex]
        gaps.add(lastVertex)
      }
    }
  }

  for (const segment of segments) {
    const start = asStart[segment.index],
      end = asEnd[(segment.index + 1) % vertexCount]
    if (segment.curve?.kind === 'arc') {
      if (!inRun.has(segment.index)) continue
      const moved = offsetCurve(segment, signedMm, SKETCH_TOLERANCE_MM)
      if (!moved) throw new SketchEditError(OFFSET_COLLAPSE_REASON)
      curves.set(segment.index, rejoinedArc(segment, segment.curve.bulge, moved, start, end))
    } else if (!segment.curve && (start !== segment.start || end !== segment.end))
      assertKeepsDirection(segment.start, segment.end, start, end)
  }
  return { asEnd, asStart, curves, gaps: [...gaps].sort((a, b) => a - b) }
}

/** The chain after `plan`: itself, or its open pieces when a gap split it. */
function builtPieces<T extends SketchChain>(chain: T, plan: ChainPlan, ids: OffsetRunsIds): T[] {
  const n = chain.vertices.length
  /** A vertex at `point` as the start of its segment: same id and fields, its curve updated. */
  const placed = (index: number, point: Point2): SketchVertex => {
    const vertex = { ...chain.vertices[index], x: point.x, y: point.y }
    const curve = plan.curves.get(index)
    return curve ? withSegmentData(vertex, { curve }) : vertex
  }
  if (!plan.gaps.length) {
    return [{ ...chain, vertices: chain.vertices.map((_, i) => placed(i, plan.asStart[i])) }]
  }
  // [from, to] in vertex indices along the chain; `to` may pass the end of a closed chain.
  const { gaps } = plan
  let spans: [number, number][] = []
  if (chain.closed) {
    for (let i = 0; i + 1 < gaps.length; i += 1) spans.push([gaps[i], gaps[i + 1]])
    const wrap: [number, number] = [gaps[gaps.length - 1], gaps[0] + n]
    // The piece holding segment 0 comes first: the wrapping one, unless a gap is at vertex 0.
    spans = gaps[0] === 0 ? [...spans, wrap] : [wrap, ...spans]
  } else {
    let from = 0
    for (const gap of gaps) {
      spans.push([from, gap])
      from = gap
    }
    spans.push([from, n - 1])
  }
  return spans.map(([from, to], pieceIndex) => {
    const vertices: SketchVertex[] = []
    for (let at = from; at < to; at += 1) vertices.push(placed(at % n, plan.asStart[at % n]))
    const end = to % n
    const point = plan.asEnd[end]
    // The vertex that ends a piece at a gap starts nothing here: the next piece keeps its id.
    const last = gaps.includes(end)
      ? plainVertex(withoutSegmentData(chain.vertices[end]), ids.newVertexId())
      : withoutSegmentData(chain.vertices[end])
    vertices.push({ ...last, x: point.x, y: point.y })
    const piece = {
      ...chain,
      id: pieceIndex === 0 ? chain.id : ids.newChainId(),
      vertices,
      closed: false,
    } as T
    const styles = stylesStarting(
      chain.segmentStyles,
      new Set(vertices.slice(0, -1).map((v) => v.id)),
    )
    if (styles) piece.segmentStyles = styles
    else delete piece.segmentStyles
    return piece
  })
}

const assertDistance = (distanceMm: number) => {
  if (!(distanceMm > SKETCH_TOLERANCE_MM)) throw new SketchEditError(OFFSET_RUN_DISTANCE_REASON)
}

/**
 * Copy off: `runs` (from `groupSelectedRuns`) moved by `distanceMm` (above zero) on `side` of each
 * run's own direction, one result for every run. See the file header for joints, gaps and ids.
 */
export function offsetRunsMove<T extends SketchChain>(
  chains: readonly T[],
  runs: readonly OffsetRun[],
  distanceMm: number,
  side: 1 | -1,
  ids: OffsetRunsIds,
  options: { mitreLimit?: number } = {},
): OffsetRunsResult<T> {
  assertDistance(distanceMm)
  const mitreLimit = options.mitreLimit ?? OFFSET_MITRE_LIMIT
  for (const run of runs) chainOf(chains, run.chainId)
  // Everything refusable first, so a refusal takes no ids (the preview runs this on every move).
  const whole = new Map<string, T>()
  const plans = new Map<string, ChainPlan>()
  for (const chain of chains) {
    const own = runs.filter((run) => run.chainId === chain.id)
    if (!own.length) continue
    if (own.some((run) => run.whole))
      whole.set(chain.id, offsetChain(chain, distanceMm, side, {}, { mitreLimit, keepIds: true }))
    else plans.set(chain.id, planChain(chain, own, distanceMm, side, mitreLimit))
  }
  const built = new Map<string, T[]>()
  const next = chains.flatMap((chain) => {
    const moved = whole.get(chain.id)
    const plan = plans.get(chain.id)
    if (!moved && !plan) return [chain]
    const pieces = moved ? [moved] : builtPieces(chain, plan as ChainPlan, ids)
    built.set(chain.id, pieces)
    return pieces
  })
  const selection = runs.flatMap((run) =>
    run.startVertexIds.map((startVertexId) => {
      const piece = built
        .get(run.chainId)
        ?.find((entry) =>
          chainSegments(entry).some((segment) => segment.startVertexId === startVertexId),
        )
      return { chainId: piece?.id ?? run.chainId, startVertexId }
    }),
  )
  return { chains: next, selection }
}

/**
 * Copy on: the originals untouched, with each run's offset added after them, in run order: an open
 * chain with new ids, or `offsetChain`'s copy for a whole run (closed when the chain is).
 */
export function offsetRunsCopy<T extends SketchChain>(
  chains: readonly T[],
  runs: readonly OffsetRun[],
  distanceMm: number,
  side: 1 | -1,
  ids: OffsetRunsIds,
  options: { mitreLimit?: number } = {},
): OffsetRunsResult<T> {
  assertDistance(distanceMm)
  const mitreLimit = options.mitreLimit ?? OFFSET_MITRE_LIMIT
  // Refused first with throwaway ids, so a refusal takes none of the caller's.
  const planned = runs.map((run) => {
    const chain = chainOf(chains, run.chainId)
    const source = run.whole ? chain : runPath(chain, runSegments(chain, run))
    offsetChain(source, distanceMm, side, {}, { mitreLimit, keepIds: true })
    return source
  })
  const copies = planned.map((source) => offsetChain(source, distanceMm, side, ids, { mitreLimit }))
  return {
    chains: [...chains, ...copies],
    selection: copies.flatMap((copy) =>
      chainSegments(copy).map((segment) => ({
        chainId: copy.id,
        startVertexId: segment.startVertexId,
      })),
    ),
  }
}
