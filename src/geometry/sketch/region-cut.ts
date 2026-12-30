/**
 * Exact region cut and boolean on sketch loops. Pure, in sketch millimetres, shared by the PDF and
 * the builder: it reads only `src/geometry/**` and the sketch types of `src/model/sketch.ts`.
 *
 * ## API
 *
 * - `cutLoopsByPolyline(loops, cut, options?)`: the Knife. Cuts a loop set along an open polyline
 *   (`cut`, at least two points; a point's optional `curve` curves the segment that starts there) into
 *   pieces. Returns `{ ok: true, pieces }`, largest piece first (K3 keeps the record on
 *   `pieces[0]`), or a `RegionRefusal` with a `RegionCutRefusalKey`.
 * - `subtractLoops(loops, shape, options?)`: the loops minus a closed shape (one chain or several,
 *   even-odd). `{ ok: true, loops, … }` or a refusal (`no-overlap` when nothing is removed).
 * - `addLoops(loops, shape, options?)`: the loops merged with the shape (K12). A shape whose outline
 *   meets no loop is appended unchanged, so even-odd keeps today's rule (inside a filled part it is a
 *   hole); `options.noContact: 'union'` merges it instead.
 * - `intersectLoops(loops, shape, options?)`: the loops clipped to the shape (for staying inside a
 *   host).
 *
 * Every loop set (a cut piece, a boolean result) is a `RegionLoopSet`:
 * - `loops`: closed `SketchChain`s, even-odd, ordered by depth (outer outlines first) then area.
 *   Vertex ids are unique within the set, loop ids too.
 * - `vertexSources[vertexId]`: where each output vertex comes from: `{ loopIndex, vertexId }`, an
 *   input vertex kept with its id; or `{ cut: true }`, a new vertex (a crossing, a point of the cut,
 *   a vertex of the shape: then `pointIndex`, and for a shape `shapeIndex` and its own `vertexId`).
 * - `segmentSources[startVertexId]`: where each output segment (keyed by its start vertex, as segment
 *   styles are) comes from: `{ loopIndex, startVertexId, reversed }`, all or part of that input
 *   segment, walked against it when `reversed`; or `{ cut: true, segmentIndex, shapeIndex?, reversed }`,
 *   part of the cut's or the shape's segment.
 * - `inputLoops`: the input loops the set holds, `whole` (kept exactly) or not (cut, rebuilt).
 * - `area`: the net filled area (curves exact).
 *
 * ## Semantics
 *
 * - **Even-odd:** a point is filled when an odd number of input loops contain it. The input loops
 *   must be a valid loop set (`analyzeLoops`), else `invalid-loops` (`invalid-shape` for a shape).
 * - **Exact curves:** crossings by `intersectCurves`; split segments carry their per-segment data
 *   (`splitSegmentData`: an arc splits into arcs of the same circle). A half-ellipse that would
 *   have to split refuses (`half-ellipse`): convert the ellipse to arcs first.
 * - **Kept loops:** a loop the operation leaves whole is returned as the same object (ids, curves,
 *   direction, start vertex, other chain fields); an input `SketchLoop` without `closed` is copied
 *   with `closed: true`. A rebuilt loop takes the id of the input loop most of its segments come
 *   from (a fresh id when taken), starts at that loop's earliest surviving vertex and spreads that
 *   input chain's other fields; outer outlines run counterclockwise and holes clockwise. Segment
 *   styles follow `segmentSources` (both halves of a split segment keep its style; cut edges get
 *   none). Other vertex-keyed data (edge tags, transitions, locks) is the caller's to carry through
 *   the provenance maps.
 * - **New ids** come from `options.newId` (default `rc1`, `rc2`, …), never an id used by an input.
 *   A crossing vertex shared by two pieces has the same id in both. A shape vertex keeps its id
 *   unless an input loop already uses it.
 * - **Knife (K4–K6):** both ends of the cut must lie outside the filled part or on its outline
 *   within the tolerance (`open-end` otherwise); a cut that never enters the filled part is
 *   `misses`; one that runs along a segment for any length is `along-edge`; one that enters but
 *   leaves a single piece (a dead end into a hole, a slit) is `no-separation`. Corners, vertices and
 *   holes may be crossed (a crossed hole is shared by the pieces it touches) and any number of pieces
 *   may result. A hole the cut does not touch goes to the piece that contains it. A filled part the
 *   cut does not touch (an island) goes to the cut piece that contains it, else to the largest piece
 *   (`options.untouched: 'separate'` keeps it as its own piece, `cut: false`).
 * - **Refusals of the result:** a piece or result loop with no area (`analyzeLoops`' zero-area rule,
 *   or at most `options.minAreaMm2`) is `too-small`; one that `analyzeLoops` refuses otherwise (a
 *   hole touching its outline at a point after a cut through its vertex) is `invalid-result`.
 * - **Tolerance:** `options.toleranceMm`, default `SKETCH_TOLERANCE_MM` (`NUMERIC_TOLERANCE_MM`):
 *   points within it are one point, a cut end within it of the outline is on the outline.
 * - Every refusal names `points`, where to mark it in a preview.
 */
import type { LineStyle, SketchCurve, SketchVertex } from '../../model/sketch'
import { SegmentSplitRefusedError, type SketchChain, splitSegmentData } from './chains'
import {
  arcGeometry,
  closestPointOnCurve,
  curveBounds,
  type CurveSegment,
  curvedLoopSignedArea,
  curvePointAt,
  curveTangentAt,
  halfEllipseGeometry,
  intersectCurves,
  curveCurvatureAt,
  reverseCurve,
} from './curves'
import {
  analyzeLoops,
  type LoopAnalysis,
  loopPerimeter,
  loopSignedArea,
  pointInLoop,
} from './loops'
import { distance, type Point2, pointSegmentDistance, SKETCH_TOLERANCE_MM } from './segments'

// ----- Public types -----------------------------------------------------------------------------

/** An input loop: a closed `SketchChain` (or a `SketchLoop`, closed by definition). */
export interface RegionLoopInput {
  id: string
  vertices: readonly SketchVertex[]
  /** Must not be `false`. */
  closed?: boolean
  segmentStyles?: Record<string, LineStyle>
}

/** A point of the cut polyline; `curve` curves the segment that starts here (absent: straight). */
export interface CutPoint {
  x: number
  y: number
  curve?: SketchCurve
}

/** Where an output vertex comes from. */
export type VertexSource =
  /** The input vertex `vertexId` of `loops[loopIndex]`, kept with its id. */
  | { loopIndex: number; vertexId: string }
  /**
   * A new vertex: a crossing (no other field), a point of the cut (`pointIndex`), or a vertex of
   * the shape (`shapeIndex`, `pointIndex` and the shape vertex's own `vertexId`).
   */
  | { cut: true; pointIndex?: number; shapeIndex?: number; vertexId?: string }

/** Where an output segment (keyed by its start vertex id) comes from. */
export type SegmentSource =
  /** All or part of the segment of `loops[loopIndex]` that starts at `startVertexId`. */
  | { loopIndex: number; startVertexId: string; reversed: boolean }
  /** Part of segment `segmentIndex` of the cut, or of shape chain `shapeIndex`. */
  | { cut: true; segmentIndex: number; shapeIndex?: number; reversed: boolean }

/** An input loop held by an output set: kept exactly (`whole`) or in part (cut, rebuilt). */
export interface InputLoopUse {
  loopIndex: number
  whole: boolean
}

/** A set of closed loops (even-odd) with the provenance of every vertex and segment. */
export interface RegionLoopSet {
  loops: SketchChain[]
  vertexSources: Record<string, VertexSource>
  segmentSources: Record<string, SegmentSource>
  /** By input loop index. */
  inputLoops: InputLoopUse[]
  /** Net filled area, curves exact. */
  area: number
}

/** One piece of a Knife cut. */
export interface CutPiece extends RegionLoopSet {
  /** False only for an untouched part kept on its own (`untouched: 'separate'`). */
  cut: boolean
}

export const REGION_CUT_REFUSAL_KEYS = [
  'invalid-loops',
  'misses',
  'open-end',
  'along-edge',
  'half-ellipse',
  'no-separation',
  'too-small',
  'invalid-result',
] as const
export type RegionCutRefusalKey = (typeof REGION_CUT_REFUSAL_KEYS)[number]

export const REGION_BOOLEAN_REFUSAL_KEYS = [
  'invalid-loops',
  'invalid-shape',
  'half-ellipse',
  'no-overlap',
  'too-small',
  'invalid-result',
] as const
export type RegionBooleanRefusalKey = (typeof REGION_BOOLEAN_REFUSAL_KEYS)[number]

export interface RegionRefusal<K extends string> {
  ok: false
  key: K
  /** Where to mark the refusal: an open end, overlap ends, the crossing, a loop's marker. */
  points: Point2[]
}

export type RegionCutOutcome = { ok: true; pieces: CutPiece[] } | RegionRefusal<RegionCutRefusalKey>

export type RegionBooleanOutcome =
  | ({
      ok: true
      /** False when the result holds exactly the input loops. */
      changed: boolean
      /** False when `addLoops` appended a shape that met no loop (`noContact: 'append'`). */
      merged: boolean
    } & RegionLoopSet)
  | RegionRefusal<RegionBooleanRefusalKey>

export interface RegionOperationOptions {
  /** Point equality and on-outline distance; default `SKETCH_TOLERANCE_MM`. */
  toleranceMm?: number
  /** Fresh ids for new vertices and loops; ids used by an input are skipped. */
  newId?: () => string
  /** A result or piece of at most this net area is `too-small` (default 0: the zero-area rule only). */
  minAreaMm2?: number
}

export interface RegionCutOptions extends RegionOperationOptions {
  /** Filled parts the cut does not touch and no cut piece contains: `largest` (default) or `separate`. */
  untouched?: 'largest' | 'separate'
}

export interface RegionAddOptions extends RegionOperationOptions {
  /** A shape whose outline meets no loop: `append` (default, even-odd) or `union`. */
  noContact?: 'append' | 'union'
}

// ----- Public operations ------------------------------------------------------------------------

/**
 * Cuts `loops` along the open polyline `cut` into pieces, largest first. See the module notes for
 * the rules and refusals.
 */
export function cutLoopsByPolyline(
  loops: readonly RegionLoopInput[],
  cut: readonly CutPoint[],
  options: RegionCutOptions = {},
): RegionCutOutcome {
  try {
    return { ok: true, pieces: knife(loops, cut, options) }
  } catch (error) {
    if (error instanceof Refusal) return error.outcome as RegionRefusal<RegionCutRefusalKey>
    throw error
  }
}

/** `loops` minus the closed `shape`; `no-overlap` when it removes no area. */
export function subtractLoops(
  loops: readonly RegionLoopInput[],
  shape: RegionLoopInput | readonly RegionLoopInput[],
  options: RegionOperationOptions = {},
): RegionBooleanOutcome {
  return runBoolean(loops, shape, 'subtract', options)
}

/** `loops` merged with the closed `shape` (K12); see `RegionAddOptions.noContact`. */
export function addLoops(
  loops: readonly RegionLoopInput[],
  shape: RegionLoopInput | readonly RegionLoopInput[],
  options: RegionAddOptions = {},
): RegionBooleanOutcome {
  return runBoolean(loops, shape, 'add', options)
}

/** The part of `loops` inside the closed `shape` (may be empty). */
export function intersectLoops(
  loops: readonly RegionLoopInput[],
  shape: RegionLoopInput | readonly RegionLoopInput[],
  options: RegionOperationOptions = {},
): RegionBooleanOutcome {
  return runBoolean(loops, shape, 'intersect', options)
}

/** Whether a source names an input loop's vertex or segment (not the cut or the shape). */
export const isInputSource = <S extends VertexSource | SegmentSource>(
  source: S,
): source is Extract<S, { loopIndex: number }> => 'loopIndex' in source

// ----- Refusals ---------------------------------------------------------------------------------

class Refusal extends Error {
  readonly outcome: RegionRefusal<string>
  constructor(key: string, points: readonly Point2[]) {
    super(key)
    this.outcome = { ok: false, key, points: points.map(({ x, y }) => ({ x, y })) }
  }
}

function runBoolean(
  loops: readonly RegionLoopInput[],
  shape: RegionLoopInput | readonly RegionLoopInput[],
  op: BooleanOp,
  options: RegionAddOptions,
): RegionBooleanOutcome {
  try {
    return booleanLoops(loops, isLoopList(shape) ? shape : [shape], op, options)
  } catch (error) {
    if (error instanceof Refusal) return error.outcome as RegionRefusal<RegionBooleanRefusalKey>
    throw error
  }
}

const isLoopList = (
  shape: RegionLoopInput | readonly RegionLoopInput[],
): shape is readonly RegionLoopInput[] => Array.isArray(shape)

// ----- Arrangement ------------------------------------------------------------------------------

/** 0: the input loops; 1: the tool (the cut, or the shape). */
type SetId = 0 | 1

interface ArrNode extends Point2 {
  source: VertexSource
}

interface Box {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

interface Split {
  t: number
  node: number
}

/** One input segment, between two nodes, with the nodes where it is crossed. */
interface RawSegment {
  set: SetId
  chain: number
  index: number
  startVertexId: string | undefined
  from: number
  to: number
  curve: SketchCurve | undefined
  box: Box
  splits: Split[]
}

interface EdgeSource {
  set: SetId
  chain: number
  index: number
  startVertexId: string | undefined
  /** The edge runs against the source segment. */
  reversed: boolean
}

/** An edge of the noded arrangement: a whole input segment or a piece of one. */
interface Edge {
  from: number
  to: number
  curve: SketchCurve | undefined
  sources: EdgeSource[]
}

const TAU = 2 * Math.PI
/** Directions at a node closer than this (radians) are ordered by curvature. */
const ANGLE_TOLERANCE = 1e-6
/** Two edges between the same nodes whose midpoints are this many tolerances apart are one. */
const MERGE_FACTOR = 1000

const growBox = (box: Box, by: number): Box => ({
  minX: box.minX - by,
  minY: box.minY - by,
  maxX: box.maxX + by,
  maxY: box.maxY + by,
})
const boxesOverlap = (a: Box, b: Box) =>
  a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY
const inBox = (box: Box, p: Point2) =>
  p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY

function loopBox(vertices: readonly SketchVertex[], tol: number): Box {
  let box: Box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  vertices.forEach((start, index) => {
    const end = vertices[(index + 1) % vertices.length]
    const bounds = curveBounds({ start, end, curve: start.curve })
    box = {
      minX: Math.min(box.minX, bounds.minX),
      minY: Math.min(box.minY, bounds.minY),
      maxX: Math.max(box.maxX, bounds.maxX),
      maxY: Math.max(box.maxY, bounds.maxY),
    }
  })
  return growBox(box, tol)
}

/** Nodes (points merged within the tolerance) and the segments of the loops and the tool. */
class Arrangement {
  readonly nodes: ArrNode[] = []
  readonly segments: RawSegment[] = []
  /** Whether a segment of the loops meets one of the tool. */
  contact = false
  private readonly cells = new Map<string, number[]>()
  private readonly cell: number

  constructor(readonly tol: number) {
    this.cell = 2 * Math.max(tol, 1e-12)
  }

  /** The node within the tolerance of `p`, or a new one with `source`. */
  node(p: Point2, source: VertexSource): number {
    const ix = Math.floor(p.x / this.cell),
      iy = Math.floor(p.y / this.cell)
    let best = -1,
      bestDistance = Infinity
    for (let dx = -1; dx <= 1; dx += 1)
      for (let dy = -1; dy <= 1; dy += 1)
        for (const index of this.cells.get(`${ix + dx},${iy + dy}`) ?? []) {
          const gap = distance(this.nodes[index], p)
          if (gap <= this.tol && gap < bestDistance) {
            best = index
            bestDistance = gap
          }
        }
    if (best >= 0) return best
    const index = this.nodes.length
    this.nodes.push({ x: p.x, y: p.y, source })
    const key = `${ix},${iy}`
    const list = this.cells.get(key)
    if (list) list.push(index)
    else this.cells.set(key, [index])
    return index
  }

  addChain(
    set: SetId,
    chain: number,
    vertices: readonly (CutPoint & { id?: string })[],
    closed: boolean,
    source: (index: number) => VertexSource,
  ): void {
    const ids = vertices.map((vertex, index) => this.node(vertex, source(index)))
    const count = closed ? (vertices.length >= 2 ? vertices.length : 0) : vertices.length - 1
    for (let index = 0; index < count; index += 1) {
      const from = ids[index],
        to = ids[(index + 1) % vertices.length]
      if (from === to) continue
      const curve = vertices[index].curve
      const box = growBox(
        curveBounds({ start: this.nodes[from], end: this.nodes[to], curve }),
        this.tol,
      )
      this.segments.push({
        set,
        chain,
        index,
        startVertexId: vertices[index].id,
        from,
        to,
        curve,
        box,
        splits: [],
      })
    }
  }

  segmentOf(segment: RawSegment): CurveSegment {
    return { start: this.nodes[segment.from], end: this.nodes[segment.to], curve: segment.curve }
  }

  /** Records the crossings of two segments on both; returns the overlap's ends, if any. */
  intersect(a: RawSegment, b: RawSegment): Point2[] | null {
    if (!boxesOverlap(a.box, b.box)) return null
    const result = intersectCurves(this.segmentOf(a), this.segmentOf(b), this.tol)
    if (!result.hits.length) return null
    if (a.set !== b.set) this.contact = true
    for (const hit of result.hits) {
      const node = this.node(hit.point, { cut: true })
      a.splits.push({ t: hit.t, node })
      b.splits.push({ t: hit.u, node })
    }
    return result.overlap ? result.hits.map((hit) => hit.point) : null
  }

  /** Interior crossing nodes of every segment, once each, by parameter. */
  finish(): void {
    for (const segment of this.segments) {
      const seen = new Set([segment.from, segment.to])
      segment.splits = segment.splits
        .sort((p, q) => p.t - q.t)
        .filter((split) => {
          if (seen.has(split.node)) return false
          seen.add(split.node)
          return true
        })
    }
  }

  /**
   * The edges of `segment` split at `splits` (in parameter order). Per-segment data goes to each
   * piece (`splitSegmentData`); a half-ellipse refuses.
   */
  split(segment: RawSegment, splits: readonly Split[]): Edge[] {
    const edges: Edge[] = []
    const whole = (): EdgeSource[] => [
      {
        set: segment.set,
        chain: segment.chain,
        index: segment.index,
        startVertexId: segment.startVertexId,
        reversed: false,
      },
    ]
    const end = this.nodes[segment.to]
    let fromNode = segment.from
    let curve = segment.curve
    for (const split of splits) {
      const at = this.nodes[split.node]
      const start = this.nodes[fromNode]
      let halves: ReturnType<typeof splitSegmentData>
      try {
        halves = splitSegmentData({ id: '', x: start.x, y: start.y, curve }, end, at)
      } catch (error) {
        if (error instanceof SegmentSplitRefusedError) throw new Refusal('half-ellipse', [at])
        throw new Refusal('too-small', [at])
      }
      edges.push({ from: fromNode, to: split.node, curve: halves.first.curve, sources: whole() })
      fromNode = split.node
      curve = halves.second.curve
    }
    edges.push({ from: fromNode, to: segment.to, curve, sources: whole() })
    return edges
  }
}

/** Joins edges that run between the same nodes along the same curve, keeping every source. */
function mergeEdges(nodes: readonly ArrNode[], edges: readonly Edge[], tol: number): Edge[] {
  const merged: Edge[] = []
  const middles: Point2[] = []
  const byPair = new Map<string, number[]>()
  for (const edge of edges) {
    const key = edge.from < edge.to ? `${edge.from}:${edge.to}` : `${edge.to}:${edge.from}`
    const middle = curvePointAt(
      { start: nodes[edge.from], end: nodes[edge.to], curve: edge.curve },
      0.5,
    )
    const list = byPair.get(key) ?? []
    const same = list.find((index) => distance(middles[index], middle) <= MERGE_FACTOR * tol)
    if (same !== undefined) {
      const target = merged[same]
      const reversed = target.from !== edge.from
      target.sources.push(
        ...edge.sources.map((source) => ({ ...source, reversed: source.reversed !== reversed })),
      )
      continue
    }
    list.push(merged.length)
    byPair.set(key, list)
    middles.push(middle)
    merged.push({ ...edge, sources: [...edge.sources] })
  }
  return merged
}

/** Signed curvature where a segment leaves its start: positive turning left (counterclockwise). */
function startCurvature(segment: CurveSegment): number {
  const curve = segment.curve
  if (!curve) return 0
  if (curve.kind === 'arc') {
    const arc = arcGeometry(segment.start, segment.end, curve.bulge)
    return arc ? Math.sign(curve.bulge) / arc.radius : 0
  }
  if (curve.kind === 'spline') return curveCurvatureAt(segment, 0)
  const ellipse = halfEllipseGeometry(segment.start, segment.end, curve.ratio, curve.side)
  return ellipse ? (curve.side * ellipse.firstSemiAxis) / ellipse.secondSemiAxis ** 2 : 0
}

/**
 * The planar graph of an arrangement's edges: half-edge `2e` runs along edge `e`, `2e + 1` against
 * it. Outgoing half-edges are sorted counterclockwise at each node (ties by curvature), so walking
 * `next` traces faces with the face on the left.
 */
class Graph {
  private readonly outgoing = new Map<number, number[]>()
  private readonly position: number[]

  constructor(
    readonly nodes: readonly ArrNode[],
    readonly edges: readonly Edge[],
  ) {
    const count = edges.length * 2
    this.position = new Array<number>(count)
    for (let half = 0; half < count; half += 1) {
      const from = this.from(half)
      const list = this.outgoing.get(from)
      if (list) list.push(half)
      else this.outgoing.set(from, [half])
    }
    for (const [node, list] of this.outgoing) {
      const keyed = list.map((half) => {
        const segment = this.segment(half)
        const tangent = curveTangentAt(segment, 0) ?? { x: 1, y: 0 }
        let angle = Math.atan2(tangent.y, tangent.x)
        if (angle < 0) angle += TAU
        if (angle >= TAU - ANGLE_TOLERANCE) angle -= TAU
        return { half, angle, curvature: startCurvature(segment) }
      })
      keyed.sort((p, q) =>
        Math.abs(p.angle - q.angle) > ANGLE_TOLERANCE
          ? p.angle - q.angle
          : p.curvature - q.curvature,
      )
      const sorted = keyed.map((entry) => entry.half)
      this.outgoing.set(node, sorted)
      sorted.forEach((half, index) => {
        this.position[half] = index
      })
    }
  }

  get halfCount(): number {
    return this.edges.length * 2
  }

  from(half: number): number {
    const edge = this.edges[half >> 1]
    return half & 1 ? edge.to : edge.from
  }

  to(half: number): number {
    const edge = this.edges[half >> 1]
    return half & 1 ? edge.from : edge.to
  }

  /** The half-edge's curve in its own direction. */
  curve(half: number): SketchCurve | undefined {
    const curve = this.edges[half >> 1].curve
    return curve && half & 1 ? reverseCurve(curve) : curve
  }

  segment(half: number): CurveSegment {
    return {
      start: this.nodes[this.from(half)],
      end: this.nodes[this.to(half)],
      curve: this.curve(half),
    }
  }

  /** The half-edge after `half` on the face to its left, among those `include` accepts. */
  next(half: number, include?: (half: number) => boolean): number {
    const list = this.outgoing.get(this.to(half))!
    const at = this.position[half ^ 1]
    for (let step = 1; step <= list.length; step += 1) {
      const candidate = list[(at - step + list.length) % list.length]
      if (!include || include(candidate)) return candidate
    }
    return -1
  }

  /** Every face boundary (or, with `include`, every boundary cycle of the accepted half-edges). */
  cycles(include?: (half: number) => boolean): number[][] {
    const seen = new Uint8Array(this.halfCount)
    const cycles: number[][] = []
    for (let start = 0; start < this.halfCount; start += 1) {
      if (seen[start] || (include && !include(start))) continue
      const cycle: number[] = []
      let half = start
      while (half >= 0 && !seen[half]) {
        seen[half] = 1
        cycle.push(half)
        half = this.next(half, include)
      }
      if (half !== start) throw new Refusal('invalid-result', [this.nodes[this.from(start)]])
      cycles.push(cycle)
    }
    return cycles
  }

  area(cycle: readonly number[]): number {
    return curvedLoopSignedArea(cycle.map((half) => this.segment(half)))
  }

  vertices(cycle: readonly number[]): SketchVertex[] {
    return cycle.map((half) => {
      const node = this.nodes[this.from(half)]
      const curve = this.curve(half)
      return curve ? { id: '', x: node.x, y: node.y, curve } : { id: '', x: node.x, y: node.y }
    })
  }
}

// ----- Shared helpers ---------------------------------------------------------------------------

/** Points this close to the chord of a curved segment are not used to test containment. */
const CHORD_FACTOR = 1000
/** Parameters tried, in order, for a point that tests which side of a loop an edge lies on. */
const SAMPLE_PARAMETERS = [0.5, 0.382, 0.618, 0.25, 0.75, 0.125, 0.875]
/** Directions a probe steps off a chord in (unit vectors at unremarkable angles). */
const PROBE_DIRECTIONS = [0.37, 1.91, 3.53, 5.11, 1.13, 2.71, 4.29, 5.87].map((angle) => ({
  x: Math.cos(angle),
  y: Math.sin(angle),
}))

/**
 * Even-odd containment in a set of loops, optionally without one of them (`exclude`, a loop
 * index). `pointInLoop` is ambiguous on the chord of a curved segment (the centre of a two-arc
 * circle lies on both chords, a straight edge may run along one), so the robust tests use points
 * clear of every chord, stepping off the chord by less than the distance to the boundary.
 */
class Parity {
  private readonly boxes: Box[]
  private readonly chords: [Point2, Point2][][]

  constructor(
    private readonly loops: readonly RegionLoopInput[],
    private readonly tol: number,
  ) {
    this.boxes = loops.map((loop) => loopBox(loop.vertices, tol))
    this.chords = loops.map((loop) =>
      loop.vertices.flatMap((start, index): [Point2, Point2][] =>
        start.curve ? [[start, loop.vertices[(index + 1) % loop.vertices.length]]] : [],
      ),
    )
  }

  /** `pointInLoop` parity; exact away from chords of curves (see `clear`). */
  inside(point: Point2, exclude = -1): boolean {
    let inside = false
    this.loops.forEach((loop, index) => {
      if (index !== exclude && inBox(this.boxes[index], point) && pointInLoop(point, loop.vertices))
        inside = !inside
    })
    return inside
  }

  /** Whether `point` keeps away from the chord of every curved segment (outside `exclude`). */
  clear(point: Point2, exclude = -1): boolean {
    const reach = CHORD_FACTOR * this.tol
    return this.chords.every(
      (chords, index) =>
        index === exclude ||
        !inBox(this.boxes[index], point) ||
        chords.every(([a, b]) => pointSegmentDistance(point, a, b) > reach),
    )
  }

  /** Distance from `point` to the loops' boundary (outside `exclude`). */
  private boundaryDistance(point: Point2, exclude: number): number {
    let least = Infinity
    this.loops.forEach((loop, index) => {
      if (index === exclude) return
      loop.vertices.forEach((start, at) => {
        const end = loop.vertices[(at + 1) % loop.vertices.length]
        least = Math.min(
          least,
          closestPointOnCurve({ start, end, curve: start.curve }, point).distance,
        )
      })
    })
    return least
  }

  /** Robust containment of a point off the boundary, or null when no clear probe is found. */
  insideAt(point: Point2, exclude = -1): boolean | null {
    if (this.clear(point, exclude)) return this.inside(point, exclude)
    const room = this.boundaryDistance(point, exclude)
    for (const factor of [0.5, 0.1]) {
      const step = room * factor
      if (!(step > this.tol) || !Number.isFinite(step)) break
      for (const direction of PROBE_DIRECTIONS) {
        const probe = { x: point.x + step * direction.x, y: point.y + step * direction.y }
        if (this.clear(probe, exclude)) return this.inside(probe, exclude)
      }
    }
    return null
  }

  /** Whether a segment that does not meet the boundary (outside `exclude`) lies inside. */
  insideAlong(segment: CurveSegment, exclude = -1): boolean {
    for (const t of SAMPLE_PARAMETERS) {
      const inside = this.insideAt(curvePointAt(segment, t), exclude)
      if (inside !== null) return inside
    }
    return this.inside(curvePointAt(segment, 0.5), exclude)
  }
}

/** Refuses with `key` unless `loops` is a valid loop set of closed loops; returns its analysis. */
function checkedLoops(loops: readonly RegionLoopInput[], key: string, tol: number): LoopAnalysis {
  for (const loop of loops)
    if (loop.closed === false || loop.vertices.length < 2)
      throw new Refusal(key, loop.vertices.slice(0, 1))
  const analysis = analyzeLoops(
    loops.map((loop) => ({ id: loop.id, vertices: [...loop.vertices] })),
    tol,
  )
  if (!analysis.valid) throw new Refusal(key, analysis.errors[0]?.points ?? [])
  return analysis
}

/** A fresh-id source that never returns an id in `used` (and records what it returns). */
function idSource(used: Set<string>, newId?: () => string): () => string {
  let counter = 0
  return () => {
    for (let attempt = 0; attempt < 100_000; attempt += 1) {
      counter += 1
      const id = newId ? newId() : `rc${counter}`
      if (!used.has(id)) {
        used.add(id)
        return id
      }
    }
    throw new Error('region-cut: the id source keeps returning ids that are in use')
  }
}

/** A loop spec of an output set: an input chain kept whole, or a traced cycle of half-edges. */
type LoopSpec = { input: SetId; chain: number } | { cycle: number[] }

interface Draft {
  loops: SketchChain[]
  vertexSources: Record<string, VertexSource>
  segmentSources: Record<string, SegmentSource>
  inputLoops: InputLoopUse[]
}

/** Builds output loop sets with ids and provenance from loop specs. */
class Emitter {
  private readonly nodeIds = new Map<number, string>()
  private readonly shapeIds: string[][]
  readonly freshId: () => string

  constructor(
    private readonly nodes: readonly ArrNode[],
    private readonly graph: Graph | null,
    private readonly loops: readonly RegionLoopInput[],
    private readonly tools: readonly RegionLoopInput[],
    newId: (() => string) | undefined,
  ) {
    const used = new Set<string>()
    for (const chain of [...loops, ...tools]) {
      used.add(chain.id)
      for (const vertex of chain.vertices) used.add(vertex.id)
    }
    this.freshId = idSource(used, newId)
    // A shape vertex keeps its id unless a loop (or an earlier shape vertex) uses it.
    const taken = new Set(loops.flatMap((loop) => loop.vertices.map((vertex) => vertex.id)))
    this.shapeIds = tools.map((tool) =>
      tool.vertices.map((vertex) => {
        const id = taken.has(vertex.id) ? this.freshId() : vertex.id
        taken.add(id)
        return id
      }),
    )
  }

  private nodeId(node: number): string {
    const source = this.nodes[node].source
    if ('loopIndex' in source) return source.vertexId
    if (source.shapeIndex !== undefined && source.pointIndex !== undefined)
      return this.shapeIds[source.shapeIndex][source.pointIndex]
    let id = this.nodeIds.get(node)
    if (id === undefined) {
      id = this.freshId()
      this.nodeIds.set(node, id)
    }
    return id
  }

  /** A cycle cut into simple loops at nodes it visits twice. */
  private simpleLoops(cycle: readonly number[]): number[][] {
    const graph = this.graph!
    const loops: number[][] = []
    const path: number[] = []
    const at = new Map<number, number>()
    for (const half of cycle) {
      const from = graph.from(half)
      const index = at.get(from)
      if (index !== undefined) {
        const loop = path.splice(index)
        for (const entry of loop) at.delete(graph.from(entry))
        loops.push(loop)
      }
      at.set(from, path.length)
      path.push(half)
    }
    if (path.length) loops.push(path)
    return loops
  }

  /** The input chain every edge of `loop` lies on (it then is that whole chain), or null. */
  private wholeInput(loop: readonly number[]): { input: SetId; chain: number } | null {
    const edges = this.graph!.edges
    // The Knife's cut is open: a loop of cut edges only is rebuilt, never "the whole cut".
    let candidates = edges[loop[0] >> 1].sources.filter(
      (source) => source.set === 0 || this.tools.length > 0,
    )
    for (const half of loop)
      candidates = candidates.filter((candidate) =>
        edges[half >> 1].sources.some(
          (source) => source.set === candidate.set && source.chain === candidate.chain,
        ),
      )
    const best = candidates.find((candidate) => candidate.set === 0) ?? candidates[0]
    return best ? { input: best.set, chain: best.chain } : null
  }

  emit(specs: readonly LoopSpec[]): Draft {
    const inputs: { input: SetId; chain: number }[] = []
    const cycles: number[][] = []
    for (const spec of specs) {
      if ('input' in spec) inputs.push(spec)
      else
        for (const loop of this.simpleLoops(spec.cycle)) {
          const whole = this.wholeInput(loop)
          if (whole) inputs.push(whole)
          else cycles.push(loop)
        }
    }
    const draft: Draft = { loops: [], vertexSources: {}, segmentSources: {}, inputLoops: [] }
    const loopIds = new Set<string>()
    const vertexIds = new Set<string>()
    const uses = new Map<number, boolean>()
    const uniqueLoopId = (candidate: string | undefined) => {
      const chosen = candidate !== undefined && !loopIds.has(candidate) ? candidate : this.freshId()
      loopIds.add(chosen)
      return chosen
    }
    inputs.sort((p, q) => p.input - q.input || p.chain - q.chain)
    for (const { input, chain } of inputs) {
      if (input === 0) {
        const loop = this.loops[chain]
        const id = uniqueLoopId(loop.id)
        draft.loops.push(
          loop.closed === true && id === loop.id
            ? (loop as SketchChain)
            : ({ ...loop, id, vertices: [...loop.vertices], closed: true } as SketchChain),
        )
        uses.set(chain, true)
        for (const vertex of loop.vertices) {
          vertexIds.add(vertex.id)
          draft.vertexSources[vertex.id] = { loopIndex: chain, vertexId: vertex.id }
          draft.segmentSources[vertex.id] = {
            loopIndex: chain,
            startVertexId: vertex.id,
            reversed: false,
          }
        }
        continue
      }
      const tool = this.tools[chain]
      const ids = this.shapeIds[chain]
      const renamed = tool.vertices.some((vertex, index) => vertex.id !== ids[index])
      const id = uniqueLoopId(tool.id)
      const vertices = renamed
        ? tool.vertices.map((vertex, index) => ({ ...vertex, id: ids[index] }))
        : [...tool.vertices]
      const styles = tool.segmentStyles
        ? Object.fromEntries(
            Object.entries(tool.segmentStyles).flatMap(([key, style]) => {
              const index = tool.vertices.findIndex((vertex) => vertex.id === key)
              return index < 0 ? [] : [[ids[index], { ...style }]]
            }),
          )
        : undefined
      const chainOut =
        !renamed && id === tool.id && tool.closed === true
          ? (tool as SketchChain)
          : ({ ...tool, id, vertices, closed: true } as SketchChain)
      if (renamed) {
        if (styles && Object.keys(styles).length) chainOut.segmentStyles = styles
        else delete chainOut.segmentStyles
      }
      draft.loops.push(chainOut)
      vertices.forEach((vertex, index) => {
        vertexIds.add(vertex.id)
        draft.vertexSources[vertex.id] = {
          cut: true,
          shapeIndex: chain,
          pointIndex: index,
          vertexId: tool.vertices[index].id,
        }
        draft.segmentSources[vertex.id] = {
          cut: true,
          segmentIndex: index,
          shapeIndex: chain,
          reversed: false,
        }
      })
    }
    for (const cycle of cycles)
      draft.loops.push(this.cycleLoop(cycle, draft, vertexIds, uses, uniqueLoopId))
    draft.inputLoops = [...uses.entries()]
      .sort((p, q) => p[0] - q[0])
      .map(([loopIndex, whole]) => ({ loopIndex, whole }))
    return draft
  }

  private cycleLoop(
    cycle: readonly number[],
    draft: Draft,
    vertexIds: Set<string>,
    uses: Map<number, boolean>,
    uniqueLoopId: (candidate: string | undefined) => string,
  ): SketchChain {
    const graph = this.graph!
    const preferred = (half: number) => {
      const sources = graph.edges[half >> 1].sources
      return sources.find((source) => source.set === 0) ?? sources[0]
    }
    // The loop's identity: the input loop most of its segments come from (lowest index on a tie).
    const counts = new Map<number, number>()
    const toolCounts = new Map<number, number>()
    for (const half of cycle) {
      const source = preferred(half)
      const map = source.set === 0 ? counts : toolCounts
      map.set(source.chain, (map.get(source.chain) ?? 0) + 1)
    }
    const best = (map: Map<number, number>) =>
      [...map.entries()].sort((p, q) => q[1] - p[1] || p[0] - q[0])[0]?.[0]
    const loopIndex = best(counts)
    const toolIndex = this.tools.length ? best(toolCounts) : undefined
    for (const chain of counts.keys()) if (!uses.has(chain)) uses.set(chain, false)
    // Start at the identity loop's earliest surviving vertex.
    let rotated = [...cycle]
    if (loopIndex !== undefined) {
      const order = new Map(
        this.loops[loopIndex].vertices.map((vertex, index) => [vertex.id, index]),
      )
      let start = -1,
        least = Infinity
      cycle.forEach((half, index) => {
        const source = this.nodes[graph.from(half)].source
        if ('loopIndex' in source && source.loopIndex === loopIndex) {
          const rank = order.get(source.vertexId) ?? Infinity
          if (rank < least) {
            least = rank
            start = index
          }
        }
      })
      if (start > 0) rotated = [...cycle.slice(start), ...cycle.slice(0, start)]
    }
    const vertices: SketchVertex[] = []
    const styles: Record<string, LineStyle> = {}
    for (const half of rotated) {
      const node = graph.from(half)
      let id = this.nodeId(node)
      if (vertexIds.has(id)) id = this.freshId()
      vertexIds.add(id)
      const point = this.nodes[node]
      const curve = graph.curve(half)
      vertices.push(
        curve
          ? { id, x: point.x, y: point.y, curve: { ...curve } }
          : { id, x: point.x, y: point.y },
      )
      draft.vertexSources[id] = point.source
      const source = preferred(half)
      const reversed = source.reversed !== ((half & 1) === 1)
      draft.segmentSources[id] =
        source.set === 0
          ? { loopIndex: source.chain, startVertexId: source.startVertexId!, reversed }
          : this.tools.length
            ? { cut: true, segmentIndex: source.index, shapeIndex: source.chain, reversed }
            : { cut: true, segmentIndex: source.index, reversed }
      const owner = source.set === 0 ? this.loops[source.chain] : this.tools[source.chain]
      const style =
        source.startVertexId !== undefined
          ? owner?.segmentStyles?.[source.startVertexId]
          : undefined
      if (style) styles[id] = { ...style }
    }
    const base =
      loopIndex !== undefined
        ? this.loops[loopIndex]
        : toolIndex !== undefined
          ? this.tools[toolIndex]
          : undefined
    // A loop with no input segment (all from the shape) takes the shape's id.
    const id = uniqueLoopId(
      loopIndex !== undefined
        ? this.loops[loopIndex].id
        : toolIndex !== undefined
          ? this.tools[toolIndex].id
          : undefined,
    )
    const chain = { ...(base ?? {}), id, vertices, closed: true } as SketchChain
    if (Object.keys(styles).length) chain.segmentStyles = styles
    else delete chain.segmentStyles
    return chain
  }
}

/** Validates an output set (`too-small`, `invalid-result`) and orders its loops; adds its area. */
function finishSet(draft: Draft, tol: number, minArea: number): RegionLoopSet {
  if (!draft.loops.length) return { ...draft, area: 0 }
  const analysis = analyzeLoops(
    draft.loops.map((loop) => ({ id: loop.id, vertices: loop.vertices })),
    tol,
  )
  if (!analysis.valid) {
    const other = analysis.errors.find((error) => error.kind !== 'zero-area')
    throw new Refusal(other ? 'invalid-result' : 'too-small', (other ?? analysis.errors[0]).points)
  }
  if (analysis.netArea <= minArea)
    throw new Refusal('too-small', draft.loops[0].vertices.slice(0, 1))
  const order = analysis.loops
    .map((entry, index) => ({ index, depth: entry.depth, area: entry.area }))
    .sort((p, q) => p.depth - q.depth || q.area - p.area)
  return { ...draft, loops: order.map((entry) => draft.loops[entry.index]), area: analysis.netArea }
}

// ----- Knife ------------------------------------------------------------------------------------

interface Region {
  vertices: readonly SketchVertex[]
  box: Box
  area: number
  filled: boolean
  component: number
  piece: number
}

interface PieceDraft {
  specs: LoopSpec[]
  region: Region
  cut: boolean
  area: number
  merged: boolean
}

function knife(
  loops: readonly RegionLoopInput[],
  cutInput: readonly CutPoint[],
  options: RegionCutOptions,
): CutPiece[] {
  const tol = options.toleranceMm ?? SKETCH_TOLERANCE_MM
  const analysis = checkedLoops(loops, 'invalid-loops', tol)
  const cut = cutInput.filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
  if (cut.length < 2) throw new Refusal('misses', cut)

  const arrangement = new Arrangement(tol)
  loops.forEach((loop, chain) =>
    arrangement.addChain(0, chain, loop.vertices, true, (index) => ({
      loopIndex: chain,
      vertexId: loop.vertices[index].id,
    })),
  )
  arrangement.addChain(1, 0, cut, false, (index) => ({ cut: true, pointIndex: index }))
  const loopSegments = arrangement.segments.filter((segment) => segment.set === 0)
  const cutSegments = arrangement.segments.filter((segment) => segment.set === 1)
  if (!cutSegments.length) throw new Refusal('misses', cut)
  const overlaps: Point2[] = []
  for (const a of loopSegments)
    for (const b of cutSegments) overlaps.push(...(arrangement.intersect(a, b) ?? []))
  if (overlaps.length) throw new Refusal('along-edge', overlaps)
  for (let i = 0; i < cutSegments.length; i += 1)
    for (let j = i + 1; j < cutSegments.length; j += 1)
      arrangement.intersect(cutSegments[i], cutSegments[j])
  arrangement.finish()

  const nodes = arrangement.nodes
  const parity = new Parity(loops, tol)
  const onOutline = (point: Point2) =>
    loopSegments.some(
      (segment) => closestPointOnCurve(arrangement.segmentOf(segment), point).distance <= tol,
    )
  for (const end of [cut[0], cut[cut.length - 1]])
    if (!onOutline(end) && (parity.insideAt(end) ?? parity.inside(end)))
      throw new Refusal('open-end', [end])

  const inFilledPart = (edge: Edge) =>
    parity.insideAlong({ start: nodes[edge.from], end: nodes[edge.to], curve: edge.curve })
  const cutEdges = mergeEdges(
    nodes,
    cutSegments.flatMap((segment) => arrangement.split(segment, segment.splits)),
    tol,
  )
  let kept = cutEdges.filter(inFilledPart)
  if (!kept.length) throw new Refusal('misses', cut)

  // The graph of the touched loops (split where kept cut edges meet them) and the kept cut edges;
  // cut edges with the same face on both sides (dead ends, slits) are dropped until none is left.
  const build = (cutKept: readonly Edge[]) => {
    const needed = new Set(cutKept.flatMap((edge) => [edge.from, edge.to]))
    const touched = loops.map(() => false)
    for (const segment of loopSegments)
      if (
        needed.has(segment.from) ||
        needed.has(segment.to) ||
        segment.splits.some((split) => needed.has(split.node))
      )
        touched[segment.chain] = true
    const loopEdges = loopSegments
      .filter((segment) => touched[segment.chain])
      .flatMap((segment) =>
        arrangement.split(
          segment,
          segment.splits.filter((split) => needed.has(split.node)),
        ),
      )
    const graph = new Graph(nodes, [...loopEdges, ...cutKept])
    return { graph, cycles: graph.cycles(), touched, cutFrom: loopEdges.length }
  }
  let built = build(kept)
  for (;;) {
    const faceOf = new Int32Array(built.graph.halfCount)
    built.cycles.forEach((cycle, face) => {
      for (const half of cycle) faceOf[half] = face
    })
    const bridges = new Set<Edge>()
    built.graph.edges.forEach((edge, index) => {
      if (index >= built.cutFrom && faceOf[2 * index] === faceOf[2 * index + 1]) bridges.add(edge)
    })
    if (!bridges.size) break
    kept = kept.filter((edge) => !bridges.has(edge))
    if (!kept.length) throw new Refusal('no-separation', cut)
    built = build(kept)
  }
  const { graph, cycles, touched, cutFrom } = built

  // Components of the graph, so a component's outer boundary is placed in another one's face.
  const parent = nodes.map((_, index) => index)
  const find = (index: number): number => {
    while (parent[index] !== index) {
      parent[index] = parent[parent[index]]
      index = parent[index]
    }
    return index
  }
  for (const edge of graph.edges) parent[find(edge.from)] = find(edge.to)

  const loopCounterclockwise = loops.map((loop) => loopSignedArea(loop.vertices) > 0)
  /** Whether the filled part lies left of a half-edge on an input loop. */
  const filledLeft = (half: number) => {
    const source = graph.edges[half >> 1].sources.find((entry) => entry.set === 0)!
    const reversed = source.reversed !== ((half & 1) === 1)
    const others = parity.insideAlong(graph.segment(half), source.chain)
    return others !== (loopCounterclockwise[source.chain] !== reversed)
  }

  const regions: Region[] = []
  const pieces: PieceDraft[] = []
  const holes: { spec: LoopSpec; point: Point2; component: number; area: number }[] = []
  for (const cycle of cycles) {
    const area = graph.area(cycle)
    const component = find(graph.from(cycle[0]))
    if (area > 0) {
      const vertices = graph.vertices(cycle)
      const hasCut = cycle.some((half) => half >> 1 >= cutFrom)
      const onLoop = cycle.find((half) => half >> 1 < cutFrom)
      const filled = hasCut || (onLoop !== undefined && filledLeft(onLoop))
      const region: Region = {
        vertices,
        box: loopBox(vertices, tol),
        area,
        filled,
        component,
        piece: -1,
      }
      if (filled) {
        region.piece = pieces.length
        pieces.push({ specs: [{ cycle }], region, cut: hasCut, area, merged: false })
      }
      regions.push(region)
    } else
      holes.push({ spec: { cycle }, point: nodes[graph.from(cycle[0])], component, area: -area })
  }
  loops.forEach((loop, chain) => {
    if (touched[chain]) return
    const area = Math.abs(loopSignedArea(loop.vertices))
    const filled = analysis.loops[chain].filled
    const component = -1 - chain
    const region: Region = {
      vertices: loop.vertices,
      box: loopBox(loop.vertices, tol),
      area,
      filled,
      component,
      piece: -1,
    }
    const spec: LoopSpec = { input: 0, chain }
    if (filled) {
      region.piece = pieces.length
      pieces.push({ specs: [spec], region, cut: false, area, merged: false })
    } else holes.push({ spec, point: loop.vertices[0], component, area })
    regions.push(region)
  })
  const container = (point: Point2, component: number, among: readonly Region[]) => {
    let best: Region | null = null
    for (const region of among)
      if (
        region.component !== component &&
        inBox(region.box, point) &&
        (!best || region.area < best.area) &&
        pointInLoop(point, region.vertices)
      )
        best = region
    return best
  }
  for (const hole of holes) {
    const region = container(hole.point, hole.component, regions)
    if (!region?.filled) continue
    pieces[region.piece].specs.push(hole.spec)
    pieces[region.piece].area -= hole.area
  }

  const cutPieces = pieces.filter((piece) => piece.cut)
  if (cutPieces.length < 2) throw new Refusal('no-separation', cut)
  const largest = cutPieces.reduce((best, piece) => (piece.area > best.area ? piece : best))
  const cutRegions = cutPieces.map((piece) => piece.region)
  for (const piece of pieces) {
    if (piece.cut) continue
    const region = container(piece.region.vertices[0], piece.region.component, cutRegions)
    const target = region ? pieces[region.piece] : options.untouched === 'separate' ? null : largest
    if (!target) continue
    target.specs.push(...piece.specs)
    target.area += piece.area
    piece.merged = true
  }

  const emitter = new Emitter(nodes, graph, loops, [], options.newId)
  const minArea = options.minAreaMm2 ?? 0
  return pieces
    .filter((piece) => !piece.merged)
    .map((piece) => ({ ...finishSet(emitter.emit(piece.specs), tol, minArea), cut: piece.cut }))
    .sort((p, q) => q.area - p.area)
}

// ----- Add, subtract, intersect -----------------------------------------------------------------

type BooleanOp = 'add' | 'subtract' | 'intersect'

const COMBINE: Record<BooleanOp, (a: boolean, b: boolean) => boolean> = {
  add: (a, b) => a || b,
  subtract: (a, b) => a && !b,
  intersect: (a, b) => a && b,
}

function booleanLoops(
  loops: readonly RegionLoopInput[],
  shape: readonly RegionLoopInput[],
  op: BooleanOp,
  options: RegionAddOptions,
): Extract<RegionBooleanOutcome, { ok: true }> {
  const tol = options.toleranceMm ?? SKETCH_TOLERANCE_MM
  const minArea = options.minAreaMm2 ?? 0
  const loopAnalysis = loops.length ? checkedLoops(loops, 'invalid-loops', tol) : null
  checkedLoops(shape, 'invalid-shape', tol)

  const arrangement = new Arrangement(tol)
  loops.forEach((loop, chain) =>
    arrangement.addChain(0, chain, loop.vertices, true, (index) => ({
      loopIndex: chain,
      vertexId: loop.vertices[index].id,
    })),
  )
  shape.forEach((tool, chain) =>
    arrangement.addChain(1, chain, tool.vertices, true, (index) => ({
      cut: true,
      shapeIndex: chain,
      pointIndex: index,
      vertexId: tool.vertices[index].id,
    })),
  )
  const loopSegments = arrangement.segments.filter((segment) => segment.set === 0)
  const shapeSegments = arrangement.segments.filter((segment) => segment.set === 1)
  for (const a of loopSegments) for (const b of shapeSegments) arrangement.intersect(a, b)
  arrangement.finish()
  const nodes = arrangement.nodes

  if (op === 'add' && !arrangement.contact && (options.noContact ?? 'append') === 'append') {
    const emitter = new Emitter(nodes, null, loops, shape, options.newId)
    const specs: LoopSpec[] = [
      ...loops.map((_, chain) => ({ input: 0 as const, chain })),
      ...shape.map((_, chain) => ({ input: 1 as const, chain })),
    ]
    return {
      ok: true,
      changed: true,
      merged: false,
      ...finishSet(emitter.emit(specs), tol, minArea),
    }
  }

  const edges = mergeEdges(
    nodes,
    arrangement.segments.flatMap((segment) => arrangement.split(segment, segment.splits)),
    tol,
  )
  const graph = new Graph(nodes, edges)
  const parity = [new Parity(loops, tol), new Parity(shape, tol)]
  const counterclockwise = [loops, shape].map((list) =>
    list.map((chain) => loopSignedArea(chain.vertices) > 0),
  )
  /** Whether set `set` is filled left and right of edge `index`. */
  const sides = (set: SetId, index: number): [boolean, boolean] => {
    const source = edges[index].sources.find((entry) => entry.set === set)
    const segment = graph.segment(2 * index)
    if (!source) {
      const inside = parity[set].insideAlong(segment)
      return [inside, inside]
    }
    const others = parity[set].insideAlong(segment, source.chain)
    const leftInside = counterclockwise[set][source.chain] !== source.reversed
    return [others !== leftInside, others === leftInside]
  }
  const combine = COMBINE[op]
  const kept = new Uint8Array(graph.halfCount)
  edges.forEach((_, index) => {
    const [aLeft, aRight] = sides(0, index)
    const [bLeft, bRight] = sides(1, index)
    const left = combine(aLeft, bLeft),
      right = combine(aRight, bRight)
    if (left !== right) kept[left ? 2 * index : 2 * index + 1] = 1
  })
  const cycles = graph.cycles((half) => kept[half] === 1)
  const emitter = new Emitter(nodes, graph, loops, shape, options.newId)
  const result = finishSet(emitter.emit(cycles.map((cycle) => ({ cycle }))), tol, minArea)
  const changed = !(
    result.loops.length === loops.length &&
    result.inputLoops.length === loops.length &&
    result.inputLoops.every((use) => use.whole)
  )
  if (op === 'subtract') {
    const removed = (loopAnalysis?.netArea ?? 0) - result.area
    const perimeter = shape.reduce((sum, tool) => sum + loopPerimeter(tool.vertices), 0)
    if (removed <= tol * perimeter)
      throw new Refusal('no-overlap', shape[0]?.vertices.slice(0, 1) ?? [])
  }
  return { ok: true, changed, merged: true, ...result }
}
