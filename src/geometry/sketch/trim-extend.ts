/**
 * Trim/Extend to Corner for sketch segments on the shared corner/retain core
 * (`geometry/trim-extend-core.ts`), which wall `trimExtendToCorner` in src/editor/cad-tools.ts uses
 * as well: each pick identifies the portion to KEEP; the corner is the intersection of the two
 * infinite lines; the endpoint on the far side of the corner from the pick moves to the corner.
 * The moves move a shared vertex, stretching its neighbor; the tools first let go of a neighbor
 * that is not picked (`trimEndsLetGo`), so it stays where it is.
 * A fixed boundary (wall face, object/lift edge, region edge…) only supplies a line and never moves.
 * Curved segments (sketch curves, phase 1) are refused as either pick (`TRIM_CURVE_REASON`).
 * A spline is trimmed by cutting it where it meets a boundary and dropping one side
 * (`trimCurveSegment`, SPL11); it is never extended (as arcs).
 */
import type { Point2 } from '../vec2'
import type { SketchVertex } from '../../model/sketch'
import { trimCorner, trimRetained, type TrimRetainRefusal } from '../trim-extend-core'
import {
  type SketchChain,
  SketchEditError,
  chainSegments,
  cleanupDegenerateSegments,
  zeroLengthSegments,
} from './chains'
import { closestPointOnCurve, type CurveSegment, splitCurve } from './curves'
import { length, SKETCH_TOLERANCE_MM, sub } from './segments'

export interface SketchSegmentPick {
  chain: Pick<SketchChain, 'id' | 'vertices' | 'closed'>
  startVertexId: string
  /** A point on the portion of the segment to keep. */
  point: Point2
}

export interface FixedBoundaryPick {
  start: Point2
  end: Point2
}

export interface SketchVertexMove {
  chainId: string
  vertexId: string
  from: Point2
  to: Point2
}

export interface SketchTrimExtendResult {
  corner: Point2
  /** Vertex moves with non-zero displacement, deduplicated. */
  moves: SketchVertexMove[]
  /** Updated vertex arrays for every chain that changed. */
  vertices: Record<string, SketchVertex[]>
}

/** Trim/Extend on a curved segment, as either pick or as a boundary (sketch curves, phase 1). */
export const TRIM_CURVE_REASON = 'Trim/Extend works on straight lines only'

const RETAIN_ERRORS: Record<TrimRetainRefusal, string> = {
  'non-finite': 'Pick a finite retained portion',
  'off-segment': 'Pick a portion on the segment',
  'at-corner': 'Pick the portion to retain away from the corner',
}

const isSketchPick = (pick: SketchSegmentPick | FixedBoundaryPick): pick is SketchSegmentPick =>
  'chain' in pick

function segmentOf(pick: SketchSegmentPick) {
  const segment = chainSegments(pick.chain).find((s) => s.startVertexId === pick.startVertexId)
  if (!segment) throw new SketchEditError('Pick a segment of the line')
  return segment
}

/**
 * Computes the corner and resulting vertex moves.
 * Errors: same segment twice; parallel/collinear lines; non-finite input; pick outside the segment;
 * pick at the corner; no vertex would move; any resulting zero-length segment.
 */
export function sketchTrimExtendToCorner(
  first: SketchSegmentPick,
  second: SketchSegmentPick | FixedBoundaryPick,
  toleranceMm = SKETCH_TOLERANCE_MM,
  options?: { collapseZeroLength?: boolean },
): SketchTrimExtendResult {
  const a = segmentOf(first)
  const other = isSketchPick(second) ? segmentOf(second) : second
  if (a.curve || ('curve' in other && other.curve)) throw new SketchEditError(TRIM_CURVE_REASON)
  if (
    isSketchPick(second) &&
    second.chain.id === first.chain.id &&
    second.startVertexId === first.startVertexId
  )
    throw new SketchEditError('Choose two different segments')
  for (const point of [a.start, a.end, other.start, other.end, first.point])
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y))
      throw new SketchEditError('Pick finite segments')
  if (length(sub(other.end, other.start)) <= toleranceMm)
    throw new SketchEditError('The boundary has no length')
  const hit = trimCorner(a, other, toleranceMm)
  // An overflowing intersection reads as parallel here, as it always did for sketches.
  if ('refusal' in hit)
    throw new SketchEditError('Parallel or collinear segments have no unambiguous corner')
  const corner = hit.corner

  const picks = isSketchPick(second) ? [first, second] : [first]
  const moves: SketchVertexMove[] = []
  for (const pick of picks) {
    const segment = segmentOf(pick)
    const retained = trimRetained(segment, pick.point, corner, toleranceMm)
    if ('refusal' in retained) throw new SketchEditError(RETAIN_ERRORS[retained.refusal])
    const vertex = retained.moving === 'end' ? segment.end : segment.start
    const existing = moves.find((m) => m.chainId === pick.chain.id && m.vertexId === vertex.id)
    if (existing) continue
    if (length(sub(vertex, corner)) <= toleranceMm) continue
    moves.push({
      chainId: pick.chain.id,
      vertexId: vertex.id,
      from: { x: vertex.x, y: vertex.y },
      to: { x: corner.x, y: corner.y },
    })
  }
  if (!moves.length) throw new SketchEditError('The segments already meet at this corner')

  const chains = new Map(picks.map((pick) => [pick.chain.id, pick.chain]))
  const vertices: Record<string, SketchVertex[]> = {}
  for (const [chainId, chain] of chains) {
    const chainMoves = moves.filter((move) => move.chainId === chainId)
    if (!chainMoves.length) continue
    const updated = chain.vertices.map((vertex) => {
      const move = chainMoves.find((m) => m.vertexId === vertex.id)
      return move ? { ...vertex, ...move.to } : { ...vertex }
    })
    if (zeroLengthSegments({ vertices: updated, closed: chain.closed }, toleranceMm).length) {
      if (!options?.collapseZeroLength)
        throw new SketchEditError('Trim/Extend would create a zero-length segment')
      vertices[chainId] = cleanupDegenerateSegments(
        { id: chain.id, vertices: updated, closed: chain.closed },
        toleranceMm,
      ).vertices
    } else {
      vertices[chainId] = updated
    }
  }
  return { corner, moves, vertices }
}

/** A segment by the ids of its two vertices, in its chain. */
interface PickedSegment {
  chainId: string
  start: string
  end: string
}

const isSegment = (s: { startVertexId: string; endVertexId: string }, segment: PickedSegment) =>
  s.startVertexId === segment.start && s.endVertexId === segment.end

/**
 * Trim/Extend lets go of connections: a moving end that a picked segment shares with a segment
 * that is not picked is split off first (`split`: an open chain into two, a closed chain opened),
 * so the neighbor stays where it is. `chainOf` reads a chain as it is now (after earlier splits).
 * Returns `moves` on the chains and vertex ids that hold the picked segments after the splits.
 */
export function trimEndsLetGo<C extends SketchChain>(
  picks: readonly SketchSegmentPick[],
  moves: readonly SketchVertexMove[],
  chainOf: (id: string) => C | undefined,
  split: (chain: C, vertexId: string) => readonly C[],
): SketchVertexMove[] {
  const segments: PickedSegment[] = picks.map((pick) => {
    const segment = segmentOf(pick)
    return { chainId: pick.chain.id, start: segment.startVertexId, end: segment.endVertexId }
  })
  // The chains each picked chain is now made of.
  const lineage = new Map<string, string[]>()
  const piecesOf = (chainId: string) => lineage.get(chainId) ?? [chainId]
  return moves.map((move) => {
    const segment = segments.find(
      (s) => s.chainId === move.chainId && (s.start === move.vertexId || s.end === move.vertexId),
    )!
    const chain = piecesOf(segment.chainId)
      .map(chainOf)
      .find((c) => c && chainSegments(c).some((s) => isSegment(s, segment)))
    if (!chain) return move
    const neighbors = chainSegments(chain).filter(
      (s) =>
        !isSegment(s, segment) &&
        (s.startVertexId === move.vertexId || s.endVertexId === move.vertexId),
    )
    if (neighbors.every((s) => segments.some((p) => isSegment(s, p))))
      return { ...move, chainId: chain.id }
    const pieces = split(chain, move.vertexId)
    lineage.set(segment.chainId, [
      ...piecesOf(segment.chainId).filter((id) => id !== chain.id),
      ...pieces.map((piece) => piece.id),
    ])
    // The segment's moving end is the split vertex or its copy (a new id).
    const known = new Set(chain.vertices.map((vertex) => vertex.id))
    const isMoving = (id: string) => id === move.vertexId || !known.has(id)
    for (const piece of pieces)
      for (const s of chainSegments(piece)) {
        if (
          segment.start === move.vertexId &&
          s.endVertexId === segment.end &&
          isMoving(s.startVertexId)
        )
          return { ...move, chainId: piece.id, vertexId: s.startVertexId }
        if (
          segment.end === move.vertexId &&
          s.startVertexId === segment.start &&
          isMoving(s.endVertexId)
        )
          return { ...move, chainId: piece.id, vertexId: s.endVertexId }
      }
    throw new SketchEditError('Pick a segment of the line')
  })
}

/**
 * The part of a curved or straight segment kept when it is cut at `cut` (a point on it, such as a
 * crossing with a boundary) and the side holding `keep` is retained (SPL11: trim a spline by
 * splitting it and dropping the other side; exact, `splitCurve`). Null when the cut is at an end
 * (nothing to trim), the segment cannot be split (a half-ellipse), or `keep` is on neither side.
 */
export function trimCurveSegment(
  segment: CurveSegment,
  cut: Point2,
  keep: Point2,
  toleranceMm = SKETCH_TOLERANCE_MM,
): CurveSegment | null {
  const at = closestPointOnCurve(segment, cut).t
  const kept = closestPointOnCurve(segment, keep).t
  if (Math.abs(kept - at) <= 0) return null
  const pieces = splitCurve(segment, at, toleranceMm)
  if (!pieces) return null
  return kept < at ? pieces[0] : pieces[1]
}
