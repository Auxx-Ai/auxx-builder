/**
 * Loop assembly, validity, nesting and area for sketch-based records. The checks are performed
 * here, not by jsts, so that every offending segment can be reported by `SketchSegmentRef`. All
 * comparisons use an absolute millimeter tolerance (default `NUMERIC_TOLERANCE_MM`), never screen
 * snap distances.
 *
 * Curved segments are checked on the true curves, not on their flattened pieces: crossings, touches
 * and overlaps through `intersectCurves`, areas through the curve area terms
 * (`curvedLoopSignedArea`), perimeters through `curveLength`, and nesting by an exact point-in-loop
 * test (chord polygon and curve caps). Only `filledPolygons` flattens.
 */
import { SKETCH_CURVE_CHORD_TOLERANCE_MM } from '../../config/editor-policy'
import type { Point2 } from '../vec2'
import type { SketchLoop, SketchSegmentRef, SketchVertex } from '../../model/sketch'
import {
  type ChainSegment,
  chainHasCurve,
  chainSegments,
  flattenLoop,
  flipSegmentData,
  minimumVertexCount,
  type SegmentData,
  segmentDataOf,
  withSegmentData,
} from './chains'
import {
  arcGeometry,
  curveBounds,
  curvedLoopSignedArea,
  curveLength,
  curvePointAt,
  type CurveSegment,
  curveTangentAt,
  flattenCurve,
  halfEllipseGeometry,
  intersectCurves,
} from './curves'
import {
  classifySegments,
  cross,
  distance,
  dot,
  pointInPolygon,
  pointSegmentDistance,
  perpendicular,
  SKETCH_TOLERANCE_MM,
  type SegmentRelation,
  signedArea,
  sub,
} from './segments'

export type SketchErrorKind =
  | 'open-chain'
  | 'branch'
  | 'crossing'
  | 'touching'
  | 'overlap'
  | 'zero-area'
  | 'too-few-vertices'
  | 'empty'

export interface SketchError {
  kind: SketchErrorKind
  /** Every offending segment, deduplicated, in discovery order. */
  segments: SketchSegmentRef[]
  /** Markers: loose ends, branch nodes, crossing/touch points, overlap ends. */
  points: Point2[]
  message: string
}

export interface SketchChainInput {
  id: string
  vertices: SketchVertex[]
  closed: boolean
}

export interface AnalyzedLoop {
  /** The normalized loop (near-coincident consecutive vertices dropped). */
  loop: SketchLoop
  /** Number of loops containing this loop; even fills, odd cuts out. */
  depth: number
  filled: boolean
  /** Absolute area, curves included (`loopSignedArea`). */
  area: number
  /** Directly containing loop (depth − 1), or null at depth 0. */
  parentLoopId: string | null
}

export interface LoopAnalysis {
  valid: boolean
  loops: AnalyzedLoop[]
  /** Filled loop areas minus cutout areas. */
  netArea: number
  errors: SketchError[]
}

export interface AssembleResult {
  loops: SketchLoop[]
  errors: SketchError[]
  /**
   * Per assembled loop: new segment key (loop start vertex ID) → the originating chain segment
   * (input chain ID and that chain's own start vertex ID for the segment). Use it to re-key
   * segment styles: a segment walked against its chain's direction is keyed by its other end.
   */
  segmentSources: Record<string, Record<string, SketchSegmentRef>>
  /** Vertex IDs removed by normalization or node merging → the surviving vertex ID. */
  mergedVertexIds: Record<string, string>
}

export const SKETCH_ERROR_MESSAGES: Record<SketchErrorKind, string> = {
  'open-chain': 'Lines must form closed loops',
  branch: 'Highlighted lines branch; each point may join only two lines',
  crossing: 'Highlighted lines cross',
  touching: 'Highlighted loops touch',
  overlap: 'Highlighted lines overlap',
  'zero-area': 'Highlighted loop has no area',
  'too-few-vertices': 'A loop needs at least three points',
  empty: 'Draw at least one closed loop',
}
/** Used instead of the loop wording when every touching pair lies within one loop. */
export const SELF_TOUCH_MESSAGE = 'Highlighted lines touch'

const ERROR_ORDER: SketchErrorKind[] = [
  'empty',
  'open-chain',
  'branch',
  'too-few-vertices',
  'crossing',
  'overlap',
  'touching',
  'zero-area',
]

class ErrorCollector {
  private readonly entries = new Map<
    SketchErrorKind,
    { segments: Map<string, SketchSegmentRef>; points: Point2[]; message: string }
  >()
  add(
    kind: SketchErrorKind,
    segments: SketchSegmentRef[],
    points: Point2[],
    message = SKETCH_ERROR_MESSAGES[kind],
  ) {
    let entry = this.entries.get(kind)
    if (!entry) {
      entry = { segments: new Map(), points: [], message }
      this.entries.set(kind, entry)
    }
    for (const ref of segments) entry.segments.set(`${ref.chainId}\u0000${ref.startVertexId}`, ref)
    entry.points.push(...points.map((point) => ({ x: point.x, y: point.y })))
  }
  setMessage(kind: SketchErrorKind, message: string) {
    const entry = this.entries.get(kind)
    if (entry) entry.message = message
  }
  result(): SketchError[] {
    return ERROR_ORDER.filter((kind) => this.entries.has(kind)).map((kind) => {
      const entry = this.entries.get(kind)!
      return {
        kind,
        segments: [...entry.segments.values()],
        points: entry.points,
        message: entry.message,
      }
    })
  }
}

/** Ordered errors: 'empty', 'open-chain', 'branch', 'too-few-vertices', 'crossing', 'overlap', 'touching', 'zero-area'. */
export const sortSketchErrors = (errors: SketchError[]): SketchError[] =>
  [...errors].sort((a, b) => ERROR_ORDER.indexOf(a.kind) - ERROR_ORDER.indexOf(b.kind))

/**
 * A loop vertex: the point, its id and the per-segment data `data`. Draft-only fields of session
 * vertices (a family vertex's `bind`) stay on the session chains, not on the analysed loops.
 */
const loopVertex = (vertex: SketchVertex, data: SegmentData): SketchVertex =>
  withSegmentData({ id: vertex.id, x: vertex.x, y: vertex.y }, data)

/**
 * Drops consecutive vertices within tolerance of the previously kept vertex; the earlier vertex
 * (and its ID) survives. Closed chains also drop trailing vertices that coincide with the first.
 */
export function dropCoincidentVertices(
  vertices: readonly SketchVertex[],
  closed: boolean,
  toleranceMm = SKETCH_TOLERANCE_MM,
): { vertices: SketchVertex[]; merged: Record<string, string> } {
  const kept: SketchVertex[] = [],
    merged: Record<string, string> = {}
  for (const vertex of vertices) {
    const previous = kept.at(-1)
    if (previous && distance(previous, vertex) <= toleranceMm) {
      merged[vertex.id] = previous.id
      // The kept vertex now starts the dropped vertex's segment (its own is zero length).
      kept[kept.length - 1] = withSegmentData(previous, segmentDataOf(vertex))
    } else kept.push(loopVertex(vertex, segmentDataOf(vertex)))
  }
  while (closed && kept.length > 1 && distance(kept.at(-1)!, kept[0]) <= toleranceMm)
    merged[kept.pop()!.id] = kept[0].id
  return { vertices: kept, merged }
}

/** Least vertex count of a loop: three, or two when one of its segments is curved. */
const loopMinimum = (vertices: readonly SketchVertex[]) =>
  minimumVertexCount(true, chainHasCurve({ vertices, closed: true }))

/** The loop's segments, curves included. */
export const loopSegments = (vertices: readonly SketchVertex[]): ChainSegment[] =>
  chainSegments({ vertices: [...vertices], closed: true })

/** Signed area of a closed loop with its curves; counterclockwise is positive. */
export const loopSignedArea = (vertices: readonly SketchVertex[]): number =>
  curvedLoopSignedArea(loopSegments(vertices))

/** Length of a closed loop along its curves. */
export const loopPerimeter = (vertices: readonly SketchVertex[]): number =>
  loopSegments(vertices).reduce((sum, segment) => sum + curveLength(segment), 0)

/**
 * Where `point` lies against the cap of a curved segment (the region between its chord and its
 * curve): `in` it, `out` of it, or `edge` when it is inside the circle or ellipse within
 * `toleranceMm` of the chord, where the even-odd count is ambiguous. `out` for a straight segment.
 */
function curveCapState(
  point: Point2,
  segment: CurveSegment,
  toleranceMm: number,
): 'in' | 'out' | 'edge' {
  const { start, end, curve } = segment
  if (!curve) return 'out'
  const chord = sub(end, start)
  const chordLength = Math.hypot(chord.x, chord.y)
  if (!(chordLength > 0)) return 'out'
  // Signed distance from the chord line, positive to the left of start → end.
  const across = cross(chord, sub(point, start)) / chordLength
  let inside: boolean
  let sign: number
  if (curve.kind === 'arc') {
    const arc = arcGeometry(start, end, curve.bulge)
    if (!arc) return 'out'
    inside = distance(point, arc.center) < arc.radius
    sign = Math.sign(curve.bulge)
  } else if (curve.kind === 'spline') {
    return splineCapState(point, segment, across, toleranceMm)
  } else {
    const ellipse = halfEllipseGeometry(start, end, curve.ratio, curve.side)
    if (!ellipse) return 'out'
    const offset = sub(point, ellipse.center)
    const u = dot(offset, ellipse.axis) / ellipse.firstSemiAxis
    const v = dot(offset, perpendicular(ellipse.axis)) / ellipse.secondSemiAxis
    inside = u * u + v * v < 1
    sign = curve.side
  }
  if (!inside) return 'out'
  if (Math.abs(across) <= toleranceMm) return 'edge'
  // A positive bulge or side 1 bulges to the right, where `across` is negative.
  return across * sign < 0 ? 'in' : 'out'
}

/** Chord tolerance of the polygon a spline's cap is tested against (mm). */
const SPLINE_CAP_FLATTEN_MM = 1e-2

/**
 * `curveCapState` of a spline: the cap is the region between the chord and the curve, which may
 * cross its chord (an S-curve), so it is tested even-odd against the curve flattened finely and
 * closed by the chord. `edge` on the chord within `toleranceMm` where the curve's box reaches.
 */
function splineCapState(
  point: Point2,
  segment: CurveSegment,
  across: number,
  toleranceMm: number,
): 'in' | 'out' | 'edge' {
  const bounds = curveBounds(segment)
  const reach = Math.max(0, toleranceMm)
  if (
    point.x < bounds.minX - reach ||
    point.x > bounds.maxX + reach ||
    point.y < bounds.minY - reach ||
    point.y > bounds.maxY + reach
  )
    return 'out'
  if (
    Math.abs(across) <= toleranceMm &&
    pointSegmentDistance(point, segment.start, segment.end) <= toleranceMm
  )
    return 'edge'
  const ring = [
    { x: segment.start.x, y: segment.start.y },
    ...flattenCurve(segment, SPLINE_CAP_FLATTEN_MM, Number.MAX_SAFE_INTEGER),
  ]
  return pointInPolygon(point, ring) ? 'in' : 'out'
}

/**
 * Even-odd containment of `point` in the closed loop `vertices` with its curves: inside the chord
 * polygon, toggled by every curve cap that contains it (exact; no flattening). Null when the point
 * lies on the chord of a curved segment inside its curve, where the count is ambiguous.
 */
function loopContainment(
  point: Point2,
  vertices: readonly SketchVertex[],
  toleranceMm: number,
): boolean | null {
  let inside = vertices.length >= 3 && pointInPolygon(point, vertices)
  for (const segment of loopSegments(vertices)) {
    const state = curveCapState(point, segment, toleranceMm)
    if (state === 'edge') return null
    if (state === 'in') inside = !inside
  }
  return inside
}

/**
 * Whether `point` is inside the closed loop `vertices` with its curves (even-odd): inside the chord
 * polygon, toggled by every curve cap that contains it. Exact for curves (no flattening); a point
 * on the chord of a curved segment counts by the chord polygon alone.
 */
export function pointInLoop(point: Point2, vertices: readonly SketchVertex[]): boolean {
  return (
    loopContainment(point, vertices, SKETCH_TOLERANCE_MM) ??
    loopContainment(point, vertices, -1) ??
    false
  )
}

/**
 * Whether loop `inner` (disjoint from `outer` or inside it) is inside `outer`: tested at its first
 * vertex, or where that is ambiguous (on a chord of a curve of `outer`) at a segment midpoint.
 */
function loopInside(
  inner: readonly SketchVertex[],
  outer: readonly SketchVertex[],
  toleranceMm: number,
): boolean {
  const candidates: Point2[] = [
    inner[0],
    ...loopSegments(inner).map((segment) => curvePointAt(segment, 0.5)),
  ]
  for (const point of candidates) {
    const inside = loopContainment(point, outer, toleranceMm)
    if (inside !== null) return inside
  }
  return pointInLoop(inner[0], outer)
}

/** Sine below which two tangents at a contact count as parallel (a tangent touch, not a crossing). */
const TANGENT_SINE = 1e-3

/**
 * `classifySegments` for segments that may be curved: two straight segments go through it
 * unchanged; otherwise the true curves are intersected (`intersectCurves`). A contact at an end
 * of either segment or where the tangents are parallel touches; any other contact crosses;
 * coincident stretches overlap (the outermost contacts as the overlap's ends).
 */
function classifySketchSegments(
  a: CurveSegment,
  b: CurveSegment,
  toleranceMm = SKETCH_TOLERANCE_MM,
): SegmentRelation {
  if (!a.curve && !b.curve) return classifySegments(a.start, a.end, b.start, b.end, toleranceMm)
  const { hits, overlap } = intersectCurves(a, b, toleranceMm)
  if (!hits.length) return { kind: 'disjoint' }
  if (overlap) return { kind: 'overlap', points: [hits[0].point, hits[hits.length - 1].point] }
  const ends = [a.start, a.end, b.start, b.end]
  for (const hit of hits) {
    if (ends.some((end) => distance(end, hit.point) <= toleranceMm)) continue
    const ta = curveTangentAt(a, hit.t),
      tb = curveTangentAt(b, hit.u)
    if (ta && tb && Math.abs(cross(ta, tb)) <= TANGENT_SINE) continue
    return { kind: 'crossing', point: hit.point }
  }
  return { kind: 'touching', points: hits.map((hit) => hit.point) }
}

const segmentRefs = (chainId: string, vertices: readonly SketchVertex[], closed: boolean) =>
  (closed ? vertices : vertices.slice(0, -1)).map((vertex) => ({
    chainId,
    startVertexId: vertex.id,
  }))

interface OpenChain {
  index: number
  id: string
  vertices: SketchVertex[]
}
interface ChainEnd {
  chain: number // position in the open-chain list
  which: 0 | 1 // 0 = start, 1 = end
}

/**
 * Normalizes chains, merges open-chain ends within tolerance into nodes, checks node degrees and
 * walks degree-2 components into closed loops (joining separately drawn chains).
 *
 * ID rules: an already-closed chain becomes a loop with the chain's ID. A joined loop takes the ID
 * of its first chain in input order, starts at that chain's first vertex and follows its direction.
 * Original vertex IDs are kept; at a merged node the vertex of the earliest chain end in input
 * order (start before end) survives with its coordinates, and the others are listed in
 * `mergedVertexIds`. Error segment refs use input chain IDs.
 */
export function assembleLoops(
  chains: SketchChainInput[],
  toleranceMm = SKETCH_TOLERANCE_MM,
): AssembleResult {
  const errors = new ErrorCollector()
  const loops: SketchLoop[] = []
  const segmentSources: AssembleResult['segmentSources'] = {}
  const mergedVertexIds: Record<string, string> = {}
  const open: OpenChain[] = []
  chains.forEach((chain, index) => {
    const normalized = dropCoincidentVertices(chain.vertices, chain.closed, toleranceMm)
    Object.assign(mergedVertexIds, normalized.merged)
    const { vertices } = normalized
    if (chain.closed) {
      if (vertices.length < loopMinimum(vertices)) {
        errors.add('too-few-vertices', segmentRefs(chain.id, vertices, true), vertices.slice(0, 1))
        return
      }
      loops.push({ id: chain.id, vertices })
      segmentSources[chain.id] = Object.fromEntries(
        vertices.map((vertex) => [vertex.id, { chainId: chain.id, startVertexId: vertex.id }]),
      )
    } else if (vertices.length < 2) errors.add('too-few-vertices', [], vertices.slice(0, 1))
    else open.push({ index, id: chain.id, vertices })
  })

  // Merge open-chain ends into nodes (union-find over a sweep sorted by x).
  const ends: ChainEnd[] = open.flatMap((_, chain) => [
    { chain, which: 0 as const },
    { chain, which: 1 as const },
  ])
  const endPoint = (end: ChainEnd) => {
    const vertices = open[end.chain].vertices
    return end.which === 0 ? vertices[0] : vertices[vertices.length - 1]
  }
  const parent = ends.map((_, index) => index)
  const find = (index: number): number => {
    while (parent[index] !== index) {
      parent[index] = parent[parent[index]]
      index = parent[index]
    }
    return index
  }
  const order = ends
    .map((_, index) => index)
    .sort((a, b) => endPoint(ends[a]).x - endPoint(ends[b]).x)
  for (let i = 0; i < order.length; i += 1)
    for (let j = i + 1; j < order.length; j += 1) {
      const a = endPoint(ends[order[i]]),
        b = endPoint(ends[order[j]])
      if (b.x - a.x > toleranceMm) break
      if (distance(a, b) <= toleranceMm) {
        const rootA = find(order[i]),
          rootB = find(order[j])
        // The lowest end index (earliest chain, start before end) is the representative.
        if (rootA !== rootB) parent[Math.max(rootA, rootB)] = Math.min(rootA, rootB)
      }
    }
  const nodeEnds = new Map<number, number[]>()
  ends.forEach((_, index) => {
    const root = find(index)
    nodeEnds.set(root, [...(nodeEnds.get(root) ?? []), index])
  })
  // Representative = smallest end index in the node, which is the root.
  for (const [root, members] of nodeEnds)
    for (const member of members)
      if (member !== root) {
        const removed = endPoint(ends[member]).id,
          kept = endPoint(ends[root]).id
        if (removed !== kept) mergedVertexIds[removed] = kept
      }

  // Components of chains connected through nodes.
  const chainParent = open.map((_, index) => index)
  const findChain = (index: number): number => {
    while (chainParent[index] !== index) {
      chainParent[index] = chainParent[chainParent[index]]
      index = chainParent[index]
    }
    return index
  }
  for (const members of nodeEnds.values())
    for (const member of members.slice(1)) {
      const a = findChain(ends[members[0]].chain),
        b = findChain(ends[member].chain)
      if (a !== b) chainParent[Math.max(a, b)] = Math.min(a, b)
    }
  const components = new Map<number, number[]>()
  open.forEach((_, index) => {
    const root = findChain(index)
    components.set(root, [...(components.get(root) ?? []), index])
  })

  const otherEnd = (endIndex: number) => (endIndex % 2 === 0 ? endIndex + 1 : endIndex - 1)
  for (const members of components.values()) {
    const componentNodes = new Set(
      members.flatMap((chain) => [find(chain * 2), find(chain * 2 + 1)]),
    )
    let closed = true
    for (const node of componentNodes) {
      const degree = nodeEnds.get(node)!.length
      if (degree === 2) continue
      closed = false
      const atNode = nodeEnds.get(node)!.map((endIndex) => {
        const end = ends[endIndex],
          vertices = open[end.chain].vertices
        return {
          chainId: open[end.chain].id,
          startVertexId: (end.which === 0 ? vertices[0] : vertices[vertices.length - 2]).id,
        }
      })
      if (degree === 1) {
        // The whole loose component is highlighted; the loose end gets a marker.
        errors.add(
          'open-chain',
          members.flatMap((chain) => segmentRefs(open[chain].id, open[chain].vertices, false)),
          [endPoint(ends[node])],
        )
      } else errors.add('branch', atNode, [endPoint(ends[node])])
    }
    if (!closed) continue

    // Walk the cycle starting from the earliest chain in its own direction.
    const first = members[0]
    const loopId = open[first].id
    const loopVertices: SketchVertex[] = [],
      sources: Record<string, SketchSegmentRef> = {}
    let entry = first * 2 // entering chain `first` at its start
    do {
      const chain = open[Math.floor(entry / 2)],
        forward = entry % 2 === 0
      const walked = forward ? chain.vertices : [...chain.vertices].reverse()
      const nodeVertex = endPoint(ends[find(entry)])
      const piece = [nodeVertex, ...walked.slice(1, -1)]
      piece.forEach((vertex, index) => {
        // The original segment from walked[index] to walked[index + 1]; reversed pieces start
        // the original segment at walked[index + 1].
        const original = forward ? walked[index] : walked[index + 1]
        sources[vertex.id] = { chainId: chain.id, startVertexId: original.id }
        // Per-segment data follows the original segment, flipped when it is walked backwards.
        const data = segmentDataOf(original)
        loopVertices.push(loopVertex(vertex, forward ? data : flipSegmentData(data)))
      })
      const exit = otherEnd(entry)
      const next = nodeEnds.get(find(exit))!.find((endIndex) => endIndex !== exit)!
      entry = next
    } while (entry !== first * 2)
    if (loopVertices.length < loopMinimum(loopVertices)) {
      errors.add(
        'too-few-vertices',
        members.flatMap((chain) => segmentRefs(open[chain].id, open[chain].vertices, false)),
        loopVertices.slice(0, 1),
      )
      continue
    }
    loops.push({ id: loopId, vertices: loopVertices })
    segmentSources[loopId] = sources
  }
  return { loops, errors: errors.result(), segmentSources, mergedVertexIds }
}

interface IndexedSegment {
  loop: number
  index: number
  a: SketchVertex
  b: SketchVertex
  segment: CurveSegment
  minX: number
  maxX: number
  minY: number
  maxY: number
}

/**
 * Validity, nesting and net area for closed loops (any order, any winding). Errors aggregate per
 * kind and list every offending segment (chainId = loop ID, startVertexId = the segment's start).
 * Depth/area are computed best-effort even when invalid; rely on them only when `valid`.
 */
export function analyzeLoops(
  inputLoops: SketchLoop[],
  toleranceMm = SKETCH_TOLERANCE_MM,
): LoopAnalysis {
  const errors = new ErrorCollector()
  if (!inputLoops.length) errors.add('empty', [], [])
  const loops = inputLoops.map((loop) => ({
    id: loop.id,
    vertices: dropCoincidentVertices(loop.vertices, true, toleranceMm).vertices,
  }))
  const usable = loops.map((loop) => loop.vertices.length >= loopMinimum(loop.vertices))
  loops.forEach((loop, index) => {
    if (!usable[index])
      errors.add(
        'too-few-vertices',
        segmentRefs(loop.id, loop.vertices, true),
        loop.vertices.slice(0, 1),
      )
  })

  // Pairwise segment tests with an x-sorted sweep and bbox prefilter.
  const segments: IndexedSegment[] = []
  loops.forEach((loop, loopIndex) => {
    if (!usable[loopIndex]) return
    for (const segment of loopSegments(loop.vertices)) {
      const { start: a, end: b } = segment
      const box = segment.curve
        ? curveBounds(segment)
        : {
            minX: Math.min(a.x, b.x),
            maxX: Math.max(a.x, b.x),
            minY: Math.min(a.y, b.y),
            maxY: Math.max(a.y, b.y),
          }
      segments.push({
        loop: loopIndex,
        index: segment.index,
        a,
        b,
        segment,
        minX: box.minX - toleranceMm,
        maxX: box.maxX + toleranceMm,
        minY: box.minY - toleranceMm,
        maxY: box.maxY + toleranceMm,
      })
    }
  })
  segments.sort((s, t) => s.minX - t.minX)
  const ref = (segment: IndexedSegment): SketchSegmentRef => ({
    chainId: loops[segment.loop].id,
    startVertexId: segment.a.id,
  })
  const touches: { pair: SketchSegmentRef[]; points: Point2[]; crossLoop: boolean }[] = []
  const overlaps: [Point2, Point2][] = []
  for (let i = 0; i < segments.length; i += 1) {
    const s = segments[i]
    for (let j = i + 1; j < segments.length; j += 1) {
      const t = segments[j]
      if (t.minX > s.maxX) break
      if (t.minY > s.maxY || t.maxY < s.minY) continue
      const relation = classifySketchSegments(s.segment, t.segment, toleranceMm)
      if (relation.kind === 'disjoint') continue
      const sameLoop = s.loop === t.loop
      // Common vertices of adjacent segments; both ends in a two-vertex loop (a circle's arcs).
      const shared: SketchVertex[] = []
      if (sameLoop) {
        const count = loops[s.loop].vertices.length
        if ((s.index + 1) % count === t.index) shared.push(t.a)
        if ((t.index + 1) % count === s.index) shared.push(s.a)
      }
      const pair = [ref(s), ref(t)]
      if (shared.length) {
        // Adjacent segments may share only their common vertices.
        const onShared = (point: Point2) =>
          shared.some((vertex) => distance(point, vertex) <= toleranceMm)
        if (relation.kind === 'touching' && relation.points.every(onShared)) continue
        // A curve may cross or touch its neighbour away from their common vertex.
        if (s.segment.curve || t.segment.curve) {
          if (relation.kind === 'crossing') {
            errors.add('crossing', pair, [relation.point])
            continue
          }
          if (relation.kind === 'touching') {
            touches.push({
              pair,
              points: relation.points.filter((point) => !onShared(point)),
              crossLoop: false,
            })
            continue
          }
        }
        errors.add('overlap', pair, relation.kind === 'overlap' ? relation.points : [shared[0]])
        if (relation.kind === 'overlap') overlaps.push(relation.points)
        continue
      }
      if (relation.kind === 'crossing') errors.add('crossing', pair, [relation.point])
      else if (relation.kind === 'overlap') {
        errors.add('overlap', pair, relation.points)
        overlaps.push(relation.points)
      } else touches.push({ pair, points: relation.points, crossLoop: !sameLoop })
    }
  }
  // Contacts that lie on a reported overlap (for example the corners of a shared edge) are
  // already explained by it and are not reported again as touching.
  let crossLoopTouch = false
  for (const touch of touches) {
    const explained = touch.points.every((point) =>
      overlaps.some(([p, q]) => pointSegmentDistance(point, p, q) <= toleranceMm),
    )
    if (explained) continue
    errors.add('touching', touch.pair, touch.points)
    crossLoopTouch ||= touch.crossLoop
  }
  errors.setMessage(
    'touching',
    crossLoopTouch ? SKETCH_ERROR_MESSAGES.touching : SELF_TOUCH_MESSAGE,
  )

  // Area: reject loops whose area is at or below tolerance × perimeter (mean width ≤ tolerance).
  // Curves count with their true area and length.
  const areas = loops.map((loop, index) =>
    usable[index] ? Math.abs(loopSignedArea(loop.vertices)) : 0,
  )
  loops.forEach((loop, index) => {
    if (!usable[index]) return
    if (areas[index] <= toleranceMm * loopPerimeter(loop.vertices))
      errors.add('zero-area', segmentRefs(loop.id, loop.vertices, true), [loop.vertices[0]])
  })

  // Nesting: one point-in-loop test per pair (valid loops are disjoint or strictly nested).
  const rings = loops.map((loop) => flattenLoop(loop.vertices))
  const containers = loops.map((loop, i) =>
    usable[i]
      ? loops
          .map((_, j) => j)
          .filter(
            (j) =>
              j !== i &&
              usable[j] &&
              boxContains(
                rings[j],
                loop.vertices[0],
                toleranceMm + SKETCH_CURVE_CHORD_TOLERANCE_MM,
              ) &&
              loopInside(loop.vertices, loops[j].vertices, toleranceMm),
          )
      : [],
  )
  const depths = containers.map((list) => list.length)
  const analyzed: AnalyzedLoop[] = loops.map((loop, index) => {
    const depth = depths[index]
    const parentIndex = containers[index].find((j) => depths[j] === depth - 1)
    return {
      loop,
      depth,
      filled: usable[index] && depth % 2 === 0,
      area: areas[index],
      parentLoopId: parentIndex === undefined ? null : loops[parentIndex].id,
    }
  })
  const netArea = analyzed.reduce(
    (sum, entry, index) => (usable[index] ? sum + (entry.filled ? entry.area : -entry.area) : sum),
    0,
  )
  const result = errors.result()
  // Built by assignment, not as a literal: Chrome's optimizing compiler kept deoptimizing this
  // function when a literal's `netArea` turned from a whole number to a fraction (88k times on
  // opening an imported building, DFC), reoptimizing each time.
  const analysis = {} as LoopAnalysis
  analysis.valid = result.length === 0
  analysis.loops = analyzed
  analysis.netArea = netArea
  analysis.errors = result
  return analysis
}

function boxContains(polygon: readonly Point2[], point: Point2, slack = 0): boolean {
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity
  for (const vertex of polygon) {
    minX = Math.min(minX, vertex.x)
    maxX = Math.max(maxX, vertex.x)
    minY = Math.min(minY, vertex.y)
    maxY = Math.max(maxY, vertex.y)
  }
  return (
    point.x >= minX - slack &&
    point.x <= maxX + slack &&
    point.y >= minY - slack &&
    point.y <= maxY + slack
  )
}

/**
 * Assembles chains into loops and analyzes them in one pass. Error segment refs are mapped back
 * to the input chains (chainId = input chain ID, startVertexId = that chain's own segment start).
 */
export function analyzeChains(
  chains: SketchChainInput[],
  toleranceMm = SKETCH_TOLERANCE_MM,
): LoopAnalysis & Omit<AssembleResult, 'errors' | 'loops'> {
  const assembled = assembleLoops(chains, toleranceMm)
  const analysis = analyzeLoops(assembled.loops, toleranceMm)
  const mapped = analysis.errors
    .filter((error) => !(error.kind === 'empty' && assembled.errors.length))
    .map((error) => ({
      ...error,
      segments: error.segments.map(
        (segment) => assembled.segmentSources[segment.chainId]?.[segment.startVertexId] ?? segment,
      ),
    }))
  const errors = sortSketchErrors([...assembled.errors, ...mapped])
  return {
    ...analysis,
    valid: errors.length === 0,
    errors,
    segmentSources: assembled.segmentSources,
    mergedVertexIds: assembled.mergedVertexIds,
  }
}

/**
 * Fill polygons for triangulation: each filled loop (even depth) with its direct odd-depth
 * children as holes, curved segments flattened by `flatten` (default `flattenLoop`; families pass
 * their own piece count, `familyFlattenLoop`). Shells are returned
 * counterclockwise and holes clockwise. Returns [] for an invalid analysis, whose nesting is not
 * trustworthy.
 */
export function filledPolygons(
  analysis: LoopAnalysis,
  flatten: (vertices: readonly SketchVertex[]) => Point2[] = flattenLoop,
): { shell: Point2[]; holes: Point2[][] }[] {
  if (!analysis.valid) return []
  const oriented = (points: Point2[], counterclockwise: boolean) => {
    const copy = points.map((point) => ({ x: point.x, y: point.y }))
    return signedArea(copy) > 0 === counterclockwise ? copy : copy.reverse()
  }
  return analysis.loops
    .filter((entry) => entry.filled)
    .map((entry) => ({
      shell: oriented(flatten(entry.loop.vertices), true),
      holes: analysis.loops
        .filter((child) => child.parentLoopId === entry.loop.id && !child.filled)
        .map((child) => oriented(flatten(child.loop.vertices), false)),
    }))
}
