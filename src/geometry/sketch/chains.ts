/**
 * Pure, immutable chain operations shared by detail lines and region loops. Every operation returns
 * new objects and never mutates its input. Invalid edits throw `SketchEditError` without partial
 * results, so callers can reject them "without changing anything".
 *
 * Segment-style rule: a segment is keyed by its start vertex ID (segment i runs from vertex i to
 * vertex i + 1; a closed chain adds last → first). Each operation documents how `segmentStyles`
 * follow their segments; a key that no longer starts a segment is dropped.
 */
import type { Point2 } from '../vec2'
import type { LineStyle, SketchCurve, SketchVertex } from '../../model/sketch'
import {
  closestPointOnCurve,
  curveLength,
  type CurveSegment,
  flattenCurve,
  mirrorCurve,
  reverseCurve,
  splitCurve,
} from './curves'
import { distance, SKETCH_TOLERANCE_MM } from './segments'

export class SketchEditError extends Error {}

/**
 * A vertex cannot be inserted into a segment because of its curve: a half-ellipse cannot be split
 * (its pieces would be partial ellipses, which the saved format cannot hold). Thrown by
 * `insertVertex` and everything that inserts through it (`vertexAtPoint`, `splitChainAtPoint`,
 * `cutChain`); `segmentSplitRefusal` gives the same message before trying.
 */
export class SegmentSplitRefusedError extends SketchEditError {}

/** Message of a refused split of a half-ellipse segment. */
export const HALF_ELLIPSE_SPLIT_MESSAGE = 'A half-ellipse cannot be split'

export type IdGenerator = () => string

export interface SketchChain {
  id: string
  vertices: SketchVertex[]
  closed: boolean
  segmentStyles?: Record<string, LineStyle>
  /**
   * Edit soffit: the soffit region values a closed chain carries in the session (drop, default
   * transition, per-edge transitions keyed by start vertex). Absent: the session's defaults. Spread
   * with the chain, so they move, copy and undo with it.
   */
  soffit?: SketchSoffitValues
}

/** The values of one soffit region drawn as a session chain (`SketchChain.soffit`). */
export interface SketchSoffitValues {
  dropMm: number
  transitionRadians?: number
  edgeTransitions?: Readonly<Record<string, number>>
}

/**
 * One segment of a chain or loop: its index, end vertices and, when curved, the curve saved on its
 * start vertex (`start.curve`, copied here so segment walkers see it). It is a `CurveSegment`, so
 * every function of `./curves` takes it directly.
 */
export interface ChainSegment {
  index: number
  startVertexId: string
  endVertexId: string
  start: SketchVertex
  end: SketchVertex
  /** The segment's curve; absent: straight. */
  curve?: SketchCurve
}

/**
 * Least vertex count of a chain: two when open; three when closed, or two when a segment of the
 * closed chain is curved (a circle is two vertices and two arcs).
 */
export const minimumVertexCount = (closed: boolean, curved = false): number =>
  closed && !curved ? 3 : 2

/** Whether a segment of the chain is curved (a curve on a vertex that starts a segment). */
export const chainHasCurve = (chain: {
  readonly vertices: readonly SketchVertex[]
  readonly closed: boolean
}): boolean =>
  chain.vertices.some(
    (vertex, index) =>
      vertex.curve !== undefined && (chain.closed || index < chain.vertices.length - 1),
  )

/** `minimumVertexCount` of a chain, curved when one of its segments is. */
export const chainMinimumVertexCount = (chain: {
  readonly vertices: readonly SketchVertex[]
  readonly closed: boolean
}): number => minimumVertexCount(chain.closed, chainHasCurve(chain))

export function chainSegments(chain: Pick<SketchChain, 'vertices' | 'closed'>): ChainSegment[] {
  const { vertices, closed } = chain
  const count = closed ? (vertices.length >= 2 ? vertices.length : 0) : vertices.length - 1
  const segments: ChainSegment[] = []
  for (let index = 0; index < count; index += 1) {
    const start = vertices[index],
      end = vertices[(index + 1) % vertices.length]
    const segment: ChainSegment = {
      index,
      startVertexId: start.id,
      endVertexId: end.id,
      start,
      end,
    }
    if (start.curve) segment.curve = start.curve
    segments.push(segment)
  }
  return segments
}

/**
 * Start-vertex IDs of segments whose length is at most the tolerance. The chord decides: a curved
 * segment whose end vertices coincide is zero-length too (the saved format cannot describe a
 * full circle on one vertex).
 */
export function zeroLengthSegments(
  chain: Pick<SketchChain, 'vertices' | 'closed'>,
  toleranceMm = SKETCH_TOLERANCE_MM,
): string[] {
  return chainSegments(chain)
    .filter((segment) => distance(segment.start, segment.end) <= toleranceMm)
    .map((segment) => segment.startVertexId)
}

/**
 * Per-segment data: fields of a vertex that describe the segment starting at it (the curve,
 * `SketchVertex.curve`). Every chain and loop operation keeps them with their segment: a copy keeps
 * them (`copyVertex`), a reversal moves them to the segment's new start vertex and flips them
 * (`reverseSegmentData`), a split hands each half its part (`splitSegmentData`), a reflection
 * flips them (`mirrorSegmentData`) and a merge of two segments (`deleteVertex`) drops them.
 */
const SEGMENT_DATA_KEYS = ['curve'] as const satisfies readonly (keyof SketchVertex)[]
type SegmentDataKey = (typeof SEGMENT_DATA_KEYS)[number]
export type SegmentData = Partial<Pick<SketchVertex, SegmentDataKey>>

/** The per-segment data of a vertex (the segment that starts at it). */
export function segmentDataOf(vertex: object): SegmentData {
  const data: Record<string, unknown> = {}
  for (const key of SEGMENT_DATA_KEYS as readonly string[])
    if (key in vertex) data[key] = (vertex as Record<string, unknown>)[key]
  return data as SegmentData
}

/** A copy of `vertex` whose per-segment data is replaced by `data` (absent keys are removed). */
export function withSegmentData<V extends object>(vertex: V, data: SegmentData): V {
  const next = { ...vertex } as Record<string, unknown>
  for (const key of SEGMENT_DATA_KEYS as readonly string[]) {
    const value = (data as Record<string, unknown>)[key]
    if (value === undefined) delete next[key]
    else next[key] = value
  }
  return next as V
}

/** A copy of `vertex` without per-segment data (a vertex that no longer starts a segment). */
export const withoutSegmentData = <V extends object>(vertex: V): V => withSegmentData(vertex, {})

/**
 * Per-segment data for the same segment walked the other way (`reverseCurve`): an arc's bulge and
 * a half-ellipse's side are negated (a half-ellipse keeps its ratio); a spline reverses its knots
 * and points.
 */
export const flipSegmentData = (data: SegmentData): SegmentData =>
  data.curve ? { ...data, curve: reverseCurve(data.curve) } : { ...data }

/**
 * `vertex` with its per-segment data reflected (Mirror, a mirrored placement, a frame flip of the
 * sketch plane): the vertex order is kept, so a curve keeps its vertex and flips its direction
 * (`mirrorCurve`: the same negation as `flipSegmentData` for an arc and a half-ellipse; a spline
 * negates its chord-frame `y` and keeps its knot order).
 */
export const mirrorSegmentData = <V extends object>(vertex: V): V => {
  const data = segmentDataOf(vertex)
  return withSegmentData(vertex, data.curve ? { ...data, curve: mirrorCurve(data.curve) } : data)
}

/**
 * Why the segment that starts at `startVertexId` cannot take an inserted vertex (Split, a grip
 * insert, a cut), or null when it can: a half-ellipse cannot be split
 * (`HALF_ELLIPSE_SPLIT_MESSAGE`). An unknown vertex or one that starts no segment gives null; the
 * edit itself reports those.
 */
export function segmentSplitRefusal(
  chain: { readonly vertices: readonly SketchVertex[]; readonly closed: boolean },
  startVertexId: string,
): string | null {
  const segment = chainSegments({ vertices: [...chain.vertices], closed: chain.closed }).find(
    (entry) => entry.startVertexId === startVertexId,
  )
  return segment?.curve?.kind === 'half-ellipse' ? HALF_ELLIPSE_SPLIT_MESSAGE : null
}

/**
 * The point of the segment from `start` (with its curve) to `end` nearest to `point`: the
 * projection onto a straight segment, the nearest point of a curve.
 */
function pointOnChainSegment(start: SketchVertex, end: Point2, point: Point2): Point2 {
  return closestPointOnCurve(segmentOf(start, end), point).point
}

const segmentOf = (start: SketchVertex, end: Point2): CurveSegment =>
  start.curve ? { start, end, curve: start.curve } : { start, end }

/**
 * The per-segment data of the two halves when the segment from `start` to `end` is split at
 * `point` (the inserted vertex, on the segment): `first` stays on `start`, `second` goes to the
 * inserted vertex. A straight segment splits into two straight halves (no data); an arc into two
 * arcs of the same circle and a spline into two splines (`splitCurve` at the point's parameter,
 * knot insertion), so the pieces draw the same curve. A half-ellipse cannot be split: `SegmentSplitRefusedError`. An arc point at an end (no
 * piece longer than the tolerance) throws `SketchEditError`.
 */
export function splitSegmentData(
  start: SketchVertex,
  end: Point2,
  point: Point2,
): { first: SegmentData; second: SegmentData } {
  const curve = start.curve
  if (!curve) return { first: {}, second: {} }
  if (curve.kind === 'half-ellipse') throw new SegmentSplitRefusedError(HALF_ELLIPSE_SPLIT_MESSAGE)
  const segment = segmentOf(start, end)
  const pieces = splitCurve(segment, closestPointOnCurve(segment, point).t)
  if (!pieces) throw new SketchEditError('The edit would create a zero-length segment')
  return {
    first: pieces[0].curve ? { curve: pieces[0].curve } : {},
    second: pieces[1].curve ? { curve: pieces[1].curve } : {},
  }
}

/**
 * Moves per-segment data after a vertex list has been reversed. `reversed` is the list in its new
 * order, its data still on each segment's old start vertex (now the segment's end); the result
 * puts each segment's data, flipped (`flipSegmentData`), on the segment's new start vertex. An
 * open list's new last vertex starts no segment and keeps none. Call it wherever chains or loops
 * are reversed, beside `carryStyles` and `reverseSketchDimensions`.
 */
export function reverseSegmentData<V extends object>(reversed: readonly V[], closed: boolean): V[] {
  const n = reversed.length
  return reversed.map((vertex, index) => {
    if (!closed && index === n - 1) return withoutSegmentData(vertex)
    return withSegmentData(vertex, flipSegmentData(segmentDataOf(reversed[(index + 1) % n])))
  })
}

/** `vertices` in reverse order with their per-segment data carried (`reverseSegmentData`). */
export const reversedVertices = <V extends object>(vertices: readonly V[], closed: boolean): V[] =>
  reverseSegmentData([...vertices].reverse(), closed)

/**
 * The straight-piece polygon of a chain or loop, for consumers that need straight edges (regions,
 * meshes, clipping, bounds): the first vertex, then each segment's `flattenCurve` points (a
 * straight segment adds its end vertex only; a curve adds pieces within
 * `SKETCH_CURVE_CHORD_TOLERANCE_MM`, at most `SKETCH_CURVE_MAX_PIECES`). A closed chain gives a ring
 * without the closing duplicate. Every vertex point is in the result, exactly. A chain without
 * curves returns its vertices themselves (no copy; do not mutate).
 */
export function flattenChain(chain: {
  readonly vertices: readonly SketchVertex[]
  readonly closed: boolean
}): Point2[] {
  const { vertices, closed } = chain
  if (vertices.length < 2 || !chainHasCurve(chain)) return vertices as SketchVertex[]
  const points: Point2[] = [{ x: vertices[0].x, y: vertices[0].y }]
  for (const segment of chainSegments({ vertices: [...vertices], closed }))
    points.push(...flattenCurve(segment))
  if (closed) points.pop()
  return points
}

/** `flattenChain` of a closed loop. */
export const flattenLoop = (vertices: readonly SketchVertex[]): Point2[] =>
  flattenChain({ vertices, closed: true })

/**
 * A copy of a vertex with every field (per-segment data included). Fields other than the saved
 * ones (a family session's draft `bind`) stay with the vertex id.
 */
const copyVertex = (vertex: SketchVertex): SketchVertex => ({ ...vertex })

/**
 * The saved fields of a sketch vertex: id (`id`, default its own), point and per-segment data.
 * For a vertex under a new id (a copy, a duplicate) and for record writes, where draft-only fields
 * of a session vertex (a family `bind`) must not travel: they belong to the original id.
 */
export const plainVertex = (vertex: SketchVertex, id = vertex.id): SketchVertex =>
  withSegmentData({ id, x: vertex.x, y: vertex.y }, segmentDataOf(vertex))

/** Keeps only style keys that start a segment in `vertices`; optionally re-keys first. */
function carryStyles(
  styles: Record<string, LineStyle> | undefined,
  vertices: readonly SketchVertex[],
  closed: boolean,
  rekey: (key: string) => string | undefined = (key) => key,
): Record<string, LineStyle> | undefined {
  if (!styles) return undefined
  const starts = new Set(
    chainSegments({ vertices: [...vertices], closed }).map((s) => s.startVertexId),
  )
  const result: Record<string, LineStyle> = {}
  for (const [key, style] of Object.entries(styles)) {
    const next = rekey(key)
    if (next !== undefined && starts.has(next)) result[next] = { ...style }
  }
  return Object.keys(result).length ? result : undefined
}

function withGeometry<T extends SketchChain>(
  chain: T,
  vertices: SketchVertex[],
  closed: boolean,
  segmentStyles: Record<string, LineStyle> | undefined,
  id = chain.id,
): T {
  // An open chain's last vertex starts no segment, so it keeps no per-segment data.
  if (!closed && vertices.length)
    vertices = [...vertices.slice(0, -1), withoutSegmentData(vertices[vertices.length - 1])]
  const next = { ...chain, id, vertices, closed } as T
  if (segmentStyles) next.segmentStyles = segmentStyles
  else delete next.segmentStyles
  return next
}

function indexOfVertex(chain: SketchChain, vertexId: string): number {
  const index = chain.vertices.findIndex((vertex) => vertex.id === vertexId)
  if (index < 0) throw new SketchEditError(`Vertex ${vertexId} is not part of this line`)
  return index
}

function segmentIndex(chain: SketchChain, startVertexId: string): number {
  const index = indexOfVertex(chain, startVertexId)
  if (!chain.closed && index === chain.vertices.length - 1)
    throw new SketchEditError(`Vertex ${startVertexId} does not start a segment`)
  return index
}

function assertNoZeroLength(chain: SketchChain, toleranceMm: number) {
  if (zeroLengthSegments(chain, toleranceMm).length)
    throw new SketchEditError('The edit would create a zero-length segment')
}

function assertFinite(point: Point2) {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y))
    throw new SketchEditError('Coordinates must be finite')
}

const resolveId = (id: string | IdGenerator): string => (typeof id === 'function' ? id() : id)

/**
 * Inserts a vertex inside the segment that starts at `startVertexId`.
 * Styles: the original override stays on the first half (still keyed by `startVertexId`); the new
 * second half (keyed by the new vertex) inherits the line style.
 * Curves: an arc splits into two arcs of the same circle and the vertex goes to the curve point
 * nearest `point`; a half-ellipse refuses (`SegmentSplitRefusedError`, `segmentSplitRefusal`).
 */
export function insertVertex<T extends SketchChain>(
  chain: T,
  startVertexId: string,
  point: Point2,
  newVertexId: string | IdGenerator,
  toleranceMm = SKETCH_TOLERANCE_MM,
): T {
  assertFinite(point)
  const index = segmentIndex(chain, startVertexId)
  const id = resolveId(newVertexId)
  if (chain.vertices.some((vertex) => vertex.id === id))
    throw new SketchEditError(`Vertex ID ${id} is already used`)
  const vertices = chain.vertices.map(copyVertex)
  const start = vertices[index],
    end = vertices[(index + 1) % vertices.length]
  // A curved segment takes the vertex on the curve, so both pieces draw the curve they split.
  if (start.curve) point = pointOnChainSegment(start, end, point)
  const halves = splitSegmentData(start, end, point)
  vertices[index] = withSegmentData(start, halves.first)
  vertices.splice(index + 1, 0, withSegmentData({ id, x: point.x, y: point.y }, halves.second))
  const next = withGeometry(
    chain,
    vertices,
    chain.closed,
    carryStyles(chain.segmentStyles, vertices, chain.closed),
  )
  assertNoZeroLength(next, toleranceMm)
  return next
}

/**
 * Deletes a vertex and merges its neighboring segments. Returns null when the chain would fall
 * below its minimum vertex count (2 open; 3 closed, 2 when a remaining segment is curved); the
 * caller then deletes the record.
 * Styles: the merged segment keeps the override of the first (incoming) segment, keyed by the
 * previous vertex; the deleted vertex's own key is dropped. Deleting an open end drops the end
 * segment and its key.
 * Curves: the merged segment is straight (the previous vertex's curve is dropped): two curves
 * joined at a vertex are not one curve of either kind.
 */
export function deleteVertex<T extends SketchChain>(
  chain: T,
  vertexId: string,
  toleranceMm = SKETCH_TOLERANCE_MM,
): T | null {
  const index = indexOfVertex(chain, vertexId)
  const n = chain.vertices.length
  // The previous vertex starts the merged segment (none when an open chain loses its first vertex).
  const previous = chain.closed || index > 0 ? (index - 1 + n) % n : -1
  const vertices = chain.vertices
    .map((vertex, i) => (i === previous ? withoutSegmentData(vertex) : copyVertex(vertex)))
    .filter((_, i) => i !== index)
  if (vertices.length < chainMinimumVertexCount({ vertices, closed: chain.closed })) return null
  const next = withGeometry(
    chain,
    vertices,
    chain.closed,
    carryStyles(chain.segmentStyles, vertices, chain.closed, (key) =>
      key === vertexId ? undefined : key,
    ),
  )
  assertNoZeroLength(next, toleranceMm)
  return next
}

/**
 * Deletes one segment. An open chain splits into up to two chains: the first piece keeps the
 * chain ID, the second receives `newChainId` (pieces with fewer than two vertices are discarded; a
 * single survivor keeps the original ID). A closed chain opens at that segment and starts at the
 * segment's end vertex. Both pieces keep their vertex IDs and overrides; the deleted segment's key
 * and keys of vertices that become open ends are dropped.
 */
export function deleteSegment<T extends SketchChain>(
  chain: T,
  startVertexId: string,
  newChainId: string | IdGenerator,
): T[] {
  const index = segmentIndex(chain, startVertexId)
  const vertices = chain.vertices.map(copyVertex)
  const drop = (key: string) => (key === startVertexId ? undefined : key)
  if (chain.closed) {
    const rotated = [...vertices.slice(index + 1), ...vertices.slice(0, index + 1)]
    return [
      withGeometry(chain, rotated, false, carryStyles(chain.segmentStyles, rotated, false, drop)),
    ]
  }
  const pieces = [vertices.slice(0, index + 1), vertices.slice(index + 1)].filter(
    (piece) => piece.length >= 2,
  )
  return pieces.map((piece, pieceIndex) =>
    withGeometry(
      chain,
      piece,
      false,
      carryStyles(chain.segmentStyles, piece, false, drop),
      pieceIndex === 0 ? chain.id : resolveId(newChainId),
    ),
  )
}

/**
 * Splits at a vertex.
 * - Open chain (interior vertex only): returns two chains sharing the split point. The second
 *   receives `newChainId`; its first vertex keeps the split vertex ID unless `newVertexId` is given
 *   (vertex IDs need only be unique within each record). Overrides go with their segments; the
 *   split vertex's own override moves to the second chain (re-keyed to `newVertexId` if supplied).
 * - Closed chain: opens at the vertex, returning one open chain that starts at the vertex and ends
 *   at a duplicate of it with `newVertexId` (required, because both ends live in one record).
 *   All overrides keep their keys.
 */
export function splitAtVertex<T extends SketchChain>(
  chain: T,
  vertexId: string,
  newChainId: string | IdGenerator,
  newVertexId?: string | IdGenerator,
): T[] {
  const index = indexOfVertex(chain, vertexId)
  const vertices = chain.vertices.map(copyVertex)
  if (chain.closed) {
    if (newVertexId === undefined)
      throw new SketchEditError('Opening a closed line at a vertex needs a new vertex ID')
    const duplicateId = resolveId(newVertexId)
    if (vertices.some((vertex) => vertex.id === duplicateId))
      throw new SketchEditError(`Vertex ID ${duplicateId} is already used`)
    const rotated = [
      ...vertices.slice(index),
      ...vertices.slice(0, index),
      plainVertex(vertices[index], duplicateId),
    ]
    return [withGeometry(chain, rotated, false, carryStyles(chain.segmentStyles, rotated, false))]
  }
  if (index === 0 || index === vertices.length - 1)
    throw new SketchEditError('Choose an interior vertex to split the line')
  const splitId = newVertexId === undefined ? vertexId : resolveId(newVertexId)
  const first = vertices.slice(0, index + 1)
  const second = [
    splitId === vertexId ? vertices[index] : plainVertex(vertices[index], splitId),
    ...vertices.slice(index + 1),
  ]
  return [
    withGeometry(chain, first, false, carryStyles(chain.segmentStyles, first, false)),
    withGeometry(
      chain,
      second,
      false,
      carryStyles(chain.segmentStyles, second, false, (key) => (key === vertexId ? splitId : key)),
      resolveId(newChainId),
    ),
  ]
}

/**
 * Reverses direction. Styles re-key to the segment's new start vertex, i.e. the override of
 * segment (vᵢ → vᵢ₊₁) moves to key vᵢ₊₁; per-segment data moves the same way
 * (`reverseSegmentData`). Vertex IDs are unchanged.
 */
export function reverseChain<T extends SketchChain>(chain: T): T {
  const nextOf = new Map(
    chainSegments(chain).map((segment) => [segment.startVertexId, segment.endVertexId]),
  )
  const vertices = reversedVertices(chain.vertices, chain.closed)
  return withGeometry(
    chain,
    vertices,
    chain.closed,
    carryStyles(chain.segmentStyles, vertices, chain.closed, (key) => nextOf.get(key)),
  )
}

/**
 * Closes or opens a chain.
 * - Close: needs at least three distinct vertices. If the ends coincide within tolerance, the last
 *   vertex merges into the first (its ID is dropped); otherwise a new closing segment keyed by the
 *   last vertex is added with no override.
 * - Open: removes the closing segment (last → first) and drops its key.
 */
export function setChainClosed<T extends SketchChain>(
  chain: T,
  closed: boolean,
  toleranceMm = SKETCH_TOLERANCE_MM,
): T {
  if (chain.closed === closed)
    return withGeometry(
      chain,
      chain.vertices.map(copyVertex),
      closed,
      carryStyles(chain.segmentStyles, chain.vertices, closed),
    )
  let vertices = chain.vertices.map(copyVertex)
  if (closed && vertices.length > 1 && distance(vertices[0], vertices.at(-1)!) <= toleranceMm)
    vertices = vertices.slice(0, -1)
  if (closed && vertices.length < minimumVertexCount(true, chainHasCurve({ vertices, closed })))
    throw new SketchEditError('A closed line needs at least three points')
  const lastId = vertices.at(-1)!.id
  const next = withGeometry(
    chain,
    vertices,
    closed,
    carryStyles(chain.segmentStyles, vertices, closed, (key) =>
      !closed && key === lastId ? undefined : key,
    ),
  )
  assertNoZeroLength(next, toleranceMm)
  return next
}

export interface JoinResult<T extends SketchChain> {
  chain: T
  /** IDs of `b`'s vertices → their IDs in the joined chain (the merged end maps to `a`'s vertex). */
  vertexIdMap: Record<string, string>
}

/**
 * Joins two open chains at coincident ends. The result keeps `a`'s ID, direction and properties;
 * `b` is attached at the first coincident pair in the order a.end–b.start, a.end–b.end,
 * a.start–b.end, a.start–b.start (reversing `b` when needed). At the merged point `a`'s vertex
 * survives. `b`'s vertex IDs are kept unless they collide with `a`'s, in which case
 * `newVertexId` supplies replacements. Styles: `a`'s keys stay; `b`'s keys follow `b`'s segments
 * (reverse re-keying when `b` is reversed, and the merged vertex's ID where `b`'s first segment
 * started at the merged end). Does not auto-close when both pairs of ends coincide.
 */
export function joinChains<T extends SketchChain>(
  a: T,
  b: SketchChain,
  newVertexId?: IdGenerator,
  toleranceMm = SKETCH_TOLERANCE_MM,
): JoinResult<T> {
  if (a.closed || b.closed) throw new SketchEditError('Only open lines can be joined')
  if (a.vertices.length < 2 || b.vertices.length < 2)
    throw new SketchEditError('Each line needs at least two points')
  const aFirst = a.vertices[0],
    aLast = a.vertices.at(-1)!,
    bFirst = b.vertices[0],
    bLast = b.vertices.at(-1)!
  const near = (p: Point2, q: Point2) => distance(p, q) <= toleranceMm
  let mode: 'append' | 'prepend', reverseB: boolean
  if (near(aLast, bFirst)) [mode, reverseB] = ['append', false]
  else if (near(aLast, bLast)) [mode, reverseB] = ['append', true]
  else if (near(aFirst, bLast)) [mode, reverseB] = ['prepend', false]
  else if (near(aFirst, bFirst)) [mode, reverseB] = ['prepend', true]
  else throw new SketchEditError('The lines must share an end point to join')

  const orientedB = reverseB ? reverseChain(b) : { ...b, vertices: b.vertices.map(copyVertex) }
  const used = new Set(a.vertices.map((vertex) => vertex.id))
  const vertexIdMap: Record<string, string> = {}
  const mergedB = mode === 'append' ? orientedB.vertices[0] : orientedB.vertices.at(-1)!
  const mergedA = mode === 'append' ? aLast : aFirst
  for (const vertex of orientedB.vertices) {
    if (vertex === mergedB) {
      vertexIdMap[vertex.id] = mergedA.id
      continue
    }
    let id = vertex.id
    if (used.has(id)) {
      if (!newVertexId) throw new SketchEditError(`Vertex ID ${id} is used by both lines`)
      do id = newVertexId()
      while (used.has(id))
    }
    used.add(id)
    vertexIdMap[vertex.id] = id
  }
  const renamedB = orientedB.vertices.map((vertex) =>
    vertexIdMap[vertex.id] === vertex.id ? vertex : plainVertex(vertex, vertexIdMap[vertex.id]),
  )
  // Appending: `a`'s last vertex now starts `b`'s first segment and takes its data.
  const aVertices = a.vertices.map(copyVertex)
  if (mode === 'append')
    aVertices[aVertices.length - 1] = withSegmentData(aLast, segmentDataOf(mergedB))
  const vertices =
    mode === 'append'
      ? [...aVertices, ...renamedB.slice(1)]
      : [...renamedB.slice(0, -1), ...aVertices]
  const styles: Record<string, LineStyle> = { ...(a.segmentStyles ?? {}) }
  for (const [key, style] of Object.entries(orientedB.segmentStyles ?? {}))
    styles[vertexIdMap[key]] = { ...style }
  const joined = withGeometry(
    a,
    vertices,
    false,
    carryStyles(Object.keys(styles).length ? styles : undefined, vertices, false),
  )
  assertNoZeroLength(joined, toleranceMm)
  return { chain: joined, vertexIdMap }
}

/** Translates every vertex by `delta`. Styles unchanged. */
export function translateChain<T extends SketchChain>(chain: T, delta: Point2): T {
  assertFinite(delta)
  return withGeometry(
    chain,
    chain.vertices.map((vertex) => ({
      ...vertex,
      x: vertex.x + delta.x,
      y: vertex.y + delta.y,
    })),
    chain.closed,
    carryStyles(chain.segmentStyles, chain.vertices, chain.closed),
  )
}

/** Moves vertices to new positions; neighbors stretch. Rejects zero-length results. */
export function moveVertices<T extends SketchChain>(
  chain: T,
  positions: Record<string, Point2>,
  toleranceMm = SKETCH_TOLERANCE_MM,
): T {
  for (const [id, point] of Object.entries(positions)) {
    indexOfVertex(chain, id)
    assertFinite(point)
  }
  const vertices = chain.vertices.map((vertex) =>
    positions[vertex.id]
      ? { ...vertex, x: positions[vertex.id].x, y: positions[vertex.id].y }
      : copyVertex(vertex),
  )
  const next = withGeometry(
    chain,
    vertices,
    chain.closed,
    carryStyles(chain.segmentStyles, vertices, chain.closed),
  )
  assertNoZeroLength(next, toleranceMm)
  return next
}

/** Sine of the largest angle between two consecutive straight segments still merged as collinear. */
const COLLINEAR_MERGE_SINE = Math.sin((0.01 * Math.PI) / 180)

function sameSegmentStyle(a: LineStyle | undefined, b: LineStyle | undefined): boolean {
  if (!a && !b) return true
  if (!a || !b) return false
  return a.color === b.color && a.weightMm === b.weightMm && a.patternId === b.patternId
}

/**
 * Drops zero-length segments (merging coincident vertices while preserving surviving segment data
 * and styles) and merges consecutive same-direction collinear straight segments when their styles
 * match. Refuses with `SketchEditError` if the chain collapses below its minimum vertex count (3
 * closed, 2 open) or a closed loop collapses to zero area.
 */
export function cleanupDegenerateSegments<T extends SketchChain>(
  chain: T,
  toleranceMm = SKETCH_TOLERANCE_MM,
): T {
  const minCount = chain.closed ? 3 : 2
  let vertices = chain.vertices.map(copyVertex)
  const styles = chain.segmentStyles

  // Pass 1: drop zero-length segments iteratively.
  while (vertices.length >= 2) {
    const segCount = chain.closed ? vertices.length : vertices.length - 1
    let dropIndex = -1
    for (let i = 0; i < segCount; i++) {
      const a = vertices[i]
      const nextIdx = (i + 1) % vertices.length
      const b = vertices[nextIdx]
      const segLen = a.curve
        ? curveLength({ start: a, end: b, curve: a.curve })
        : Math.hypot(b.x - a.x, b.y - a.y)
      if (segLen <= toleranceMm) {
        // In an open chain, dropping the trailing endpoint keeps the surviving predecessor's id.
        // Otherwise drop the start of the zero-length segment so the surviving outgoing segment
        // on `nextIdx` keeps its id, curve, and style.
        dropIndex = !chain.closed && nextIdx === vertices.length - 1 ? nextIdx : i
        break
      }
    }
    if (dropIndex < 0) break
    vertices.splice(dropIndex, 1)
    if (vertices.length < minCount) throw new SketchEditError('The edit would collapse the sketch')
  }

  // Pass 2: merge consecutive same-direction collinear straight segments with matching styles.
  let merged = true
  while (merged && vertices.length > minCount) {
    merged = false
    const startIdx = chain.closed ? 0 : 1
    const endIdx = chain.closed ? vertices.length : vertices.length - 1
    for (let i = startIdx; i < endIdx; i++) {
      const prevIdx = (i - 1 + vertices.length) % vertices.length
      const nextIdx = (i + 1) % vertices.length
      const prev = vertices[prevIdx]
      const curr = vertices[i]
      const next = vertices[nextIdx]
      if (prev.curve || curr.curve) continue
      if (!sameSegmentStyle(styles?.[prev.id], styles?.[curr.id])) continue
      const dx1 = curr.x - prev.x
      const dy1 = curr.y - prev.y
      const dx2 = next.x - curr.x
      const dy2 = next.y - curr.y
      const l1 = Math.hypot(dx1, dy1)
      const l2 = Math.hypot(dx2, dy2)
      if (l1 <= toleranceMm || l2 <= toleranceMm) continue
      const crossNorm = Math.abs(dx1 * dy2 - dy1 * dx2) / (l1 * l2)
      const dotNorm = (dx1 * dx2 + dy1 * dy2) / (l1 * l2)
      if (crossNorm > COLLINEAR_MERGE_SINE || dotNorm <= 0) continue
      const span = Math.hypot(next.x - prev.x, next.y - prev.y)
      const perp =
        span > toleranceMm
          ? Math.abs(
              (next.x - prev.x) * (curr.y - prev.y) - (next.y - prev.y) * (curr.x - prev.x),
            ) / span
          : 0
      if (perp > toleranceMm) continue
      vertices.splice(i, 1)
      merged = true
      break
    }
  }

  if (vertices.length < minCount) throw new SketchEditError('The edit would collapse the sketch')
  if (chain.closed) {
    let doubleArea = 0
    for (let i = 0; i < vertices.length; i++) {
      const a = vertices[i]
      const b = vertices[(i + 1) % vertices.length]
      doubleArea += a.x * b.y - b.x * a.y
    }
    if (Math.abs(doubleArea) / 2 <= toleranceMm * toleranceMm && !vertices.some((v) => v.curve))
      throw new SketchEditError('The edit would collapse the sketch')
  }

  const next = withGeometry(
    chain,
    vertices,
    chain.closed,
    carryStyles(styles, vertices, chain.closed),
  )
  assertNoZeroLength(next, toleranceMm)
  return next
}

/**
 * Moves vertices to new positions; neighbors stretch, and any collapsed zero-length segments are
 * dropped with consecutive collinear straight segments merged (`cleanupDegenerateSegments`).
 */
export function moveVerticesWithCleanup<T extends SketchChain>(
  chain: T,
  positions: Record<string, Point2>,
  toleranceMm = SKETCH_TOLERANCE_MM,
): T {
  for (const [id, point] of Object.entries(positions)) {
    indexOfVertex(chain, id)
    assertFinite(point)
  }
  const vertices = chain.vertices.map((vertex) =>
    positions[vertex.id]
      ? { ...vertex, x: positions[vertex.id].x, y: positions[vertex.id].y }
      : copyVertex(vertex),
  )
  const next = withGeometry(
    chain,
    vertices,
    chain.closed,
    carryStyles(chain.segmentStyles, vertices, chain.closed),
  )
  return cleanupDegenerateSegments(next, toleranceMm)
}

/** Moves one vertex (grip drag); adjacent segments stretch. */
export const moveVertex = <T extends SketchChain>(
  chain: T,
  vertexId: string,
  point: Point2,
  toleranceMm = SKETCH_TOLERANCE_MM,
): T => moveVertices(chain, { [vertexId]: point }, toleranceMm)

/** Moves one vertex and cleans up any collapsed zero-length / collinear straight segments. */
export const moveVertexWithCleanup = <T extends SketchChain>(
  chain: T,
  vertexId: string,
  point: Point2,
  toleranceMm = SKETCH_TOLERANCE_MM,
): T => moveVerticesWithCleanup(chain, { [vertexId]: point }, toleranceMm)

/** Translates one segment's two vertices by `delta`; adjacent segments stretch. */
export function translateSegment<T extends SketchChain>(
  chain: T,
  startVertexId: string,
  delta: Point2,
  toleranceMm = SKETCH_TOLERANCE_MM,
): T {
  assertFinite(delta)
  const index = segmentIndex(chain, startVertexId)
  const start = chain.vertices[index],
    end = chain.vertices[(index + 1) % chain.vertices.length]
  return moveVertices(
    chain,
    {
      [start.id]: { x: start.x + delta.x, y: start.y + delta.y },
      [end.id]: { x: end.x + delta.x, y: end.y + delta.y },
    },
    toleranceMm,
  )
}

/**
 * Translates one segment's two vertices by `delta`; adjacent segments stretch, and collapsed
 * zero-length jogs are cleaned up (`cleanupDegenerateSegments`).
 */
export function translateSegmentWithCleanup<T extends SketchChain>(
  chain: T,
  startVertexId: string,
  delta: Point2,
  toleranceMm = SKETCH_TOLERANCE_MM,
): T {
  assertFinite(delta)
  const index = segmentIndex(chain, startVertexId)
  const start = chain.vertices[index],
    end = chain.vertices[(index + 1) % chain.vertices.length]
  return moveVerticesWithCleanup(
    chain,
    {
      [start.id]: { x: start.x + delta.x, y: start.y + delta.y },
      [end.id]: { x: end.x + delta.x, y: end.y + delta.y },
    },
    toleranceMm,
  )
}

/** A point on a chain, on the segment that starts at `startVertexId` (a Split pick). */
export interface ChainPoint {
  startVertexId: string
  point: Point2
}

/** New IDs a split or cut may need: the second piece's chain ID and inserted or duplicate vertices. */
export interface ChainSplitIds {
  newChainId: string | IdGenerator
  newVertexId: IdGenerator
}

/**
 * The vertex at a point on a chain: the segment's start or end vertex when the point lies within
 * the tolerance of it, else a new vertex inserted at the point's projection onto the segment
 * (`insertVertex`, so styles follow its rule).
 */
export function vertexAtPoint<T extends SketchChain>(
  chain: T,
  at: ChainPoint,
  newVertexId: string | IdGenerator,
  toleranceMm = SKETCH_TOLERANCE_MM,
): { chain: T; vertexId: string; inserted: boolean } {
  assertFinite(at.point)
  const index = segmentIndex(chain, at.startVertexId)
  const start = chain.vertices[index],
    end = chain.vertices[(index + 1) % chain.vertices.length]
  const point = pointOnChainSegment(start, end, at.point)
  if (distance(point, start) <= toleranceMm) return { chain, vertexId: start.id, inserted: false }
  if (distance(point, end) <= toleranceMm) return { chain, vertexId: end.id, inserted: false }
  const id = resolveId(newVertexId)
  return {
    chain: insertVertex(chain, at.startVertexId, point, id, toleranceMm),
    vertexId: id,
    inserted: true,
  }
}

/**
 * Splits at a point (Split with one pick). Open chain: an interior point gives two chains sharing
 * it (`splitAtVertex`; the second receives `newChainId`); a point at an open end is refused. Closed
 * chain: opens there, one open chain that starts and ends at the point. A point inside a segment
 * first inserts a vertex (`vertexAtPoint`).
 */
export function splitChainAtPoint<T extends SketchChain>(
  chain: T,
  at: ChainPoint,
  ids: ChainSplitIds,
  toleranceMm = SKETCH_TOLERANCE_MM,
): T[] {
  const resolved = vertexAtPoint(chain, at, ids.newVertexId, toleranceMm)
  const vertices = resolved.chain.vertices
  if (
    !chain.closed &&
    (resolved.vertexId === vertices[0].id || resolved.vertexId === vertices.at(-1)!.id)
  )
    throw new SketchEditError('Pick a point inside the line')
  return splitAtVertex(
    resolved.chain,
    resolved.vertexId,
    ids.newChainId,
    chain.closed ? ids.newVertexId : undefined,
  )
}

/**
 * Both cut points as vertices of one chain and the stretch between them: the segments from vertex
 * index `from` forward to `to`. Open chain: the stretch between the points. Closed chain: the
 * shorter way round; with equal lengths the way that follows the chain direction from `a`.
 */
function resolveCut<T extends SketchChain>(
  chain: T,
  a: ChainPoint,
  b: ChainPoint,
  newVertexId: IdGenerator,
  toleranceMm: number,
): { chain: T; from: number; to: number } {
  const first = vertexAtPoint(chain, a, newVertexId, toleranceMm)
  // A first point inserted into the second point's segment splits it: take the nearer half.
  let startVertexId = b.startVertexId
  if (first.inserted && b.startVertexId === a.startVertexId) {
    const halves = chainSegments(first.chain).filter(
      (s) => s.startVertexId === b.startVertexId || s.startVertexId === first.vertexId,
    )
    const gap = (s: ChainSegment) => closestPointOnCurve(s, b.point).distance
    startVertexId = halves.reduce((best, s) => (gap(s) < gap(best) ? s : best)).startVertexId
  }
  const second = vertexAtPoint(
    first.chain,
    { startVertexId, point: b.point },
    newVertexId,
    toleranceMm,
  )
  if (second.vertexId === first.vertexId) throw new SketchEditError('Pick two different points')
  const next = second.chain,
    i = indexOfVertex(next, first.vertexId),
    j = indexOfVertex(next, second.vertexId)
  if (!next.closed) return { chain: next, from: Math.min(i, j), to: Math.max(i, j) }
  const n = next.vertices.length
  let forward = 0,
    total = 0
  for (const segment of chainSegments(next)) {
    const size = curveLength(segment)
    total += size
    if ((segment.index - i + n) % n < (j - i + n) % n) forward += size
  }
  return forward <= total - forward + toleranceMm
    ? { chain: next, from: i, to: j }
    : { chain: next, from: j, to: i }
}

/**
 * Cuts out the stretch between two points (Split with two picks); both points may lie on different
 * segments. Open chain: up to two chains remain, the first keeping the chain ID and the second
 * receiving `newChainId`; a piece with fewer than two vertices is dropped (a single survivor keeps
 * the ID), and nothing left returns []. Closed chain: the shorter way round between the points is
 * removed (equal ways: the one following the chain direction from `a`), leaving one open chain from
 * the stretch's far end round to its near end. Styles stay with their segments; keys of removed
 * segments are dropped. The same point twice is refused.
 */
export function cutChain<T extends SketchChain>(
  chain: T,
  a: ChainPoint,
  b: ChainPoint,
  ids: ChainSplitIds,
  toleranceMm = SKETCH_TOLERANCE_MM,
): T[] {
  const { chain: next, from, to } = resolveCut(chain, a, b, ids.newVertexId, toleranceMm)
  const vertices = next.vertices.map(copyVertex)
  if (next.closed) {
    const kept =
      to > from
        ? [...vertices.slice(to), ...vertices.slice(0, from + 1)]
        : vertices.slice(to, from + 1)
    return [withGeometry(next, kept, false, carryStyles(next.segmentStyles, kept, false))]
  }
  const pieces = [vertices.slice(0, from + 1), vertices.slice(to)].filter(
    (piece) => piece.length >= 2,
  )
  return pieces.map((piece, index) =>
    withGeometry(
      next,
      piece,
      false,
      carryStyles(next.segmentStyles, piece, false),
      index === 0 ? chain.id : resolveId(ids.newChainId),
    ),
  )
}

/**
 * The points of the stretch `cutChain` would remove between `a` and `b` (Split's preview); a
 * curved segment of the stretch adds its flattened pieces (`flattenChain`).
 */
export function cutStretch(
  chain: SketchChain,
  a: ChainPoint,
  b: ChainPoint,
  toleranceMm = SKETCH_TOLERANCE_MM,
): Point2[] {
  let count = 0
  const used = new Set(chain.vertices.map((vertex) => vertex.id))
  const scratchId = () => {
    let id: string
    do id = `stretch-${count++}`
    while (used.has(id))
    return id
  }
  const { chain: next, from, to } = resolveCut(chain, a, b, scratchId, toleranceMm)
  const n = next.vertices.length
  const stretch: SketchVertex[] = []
  for (let index = from; ; index = (index + 1) % n) {
    stretch.push(next.vertices[index])
    if (index === to) break
  }
  // Curved segments of the stretch as their flattened pieces; the last vertex starts none of it.
  const open = [...stretch.slice(0, -1), withoutSegmentData(stretch[stretch.length - 1])]
  return flattenChain({ vertices: open, closed: false }).map(({ x, y }) => ({ x, y }))
}
