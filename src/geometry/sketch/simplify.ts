/**
 * Simplify geometry: fewer nodes on outlines and lines, shared by the PDF app and the sketch
 * sessions. Pure and free of model, PDF and editor imports, so it loads in the PDF chunk.
 *
 * A chain is its vertices in order, open or closed. Edge i runs from vertex i to vertex i + 1 (a
 * closed chain adds last → first), and its data (curve, tags, style) lives on its start vertex, as
 * in `SketchVertex` and `PdfMeasureVertex`. The functions are generic over the vertex type: they
 * return the surviving vertex objects (a copy with the new `x`/`y` where a node moved), so callers
 * keep ids and edge data. Removing a node merges its two edges into one that keeps the first edge's
 * data (the previous vertex's), as `deleteVertex` does.
 *
 * Rules every function follows (G2, G4):
 * - A curved edge is never merged or reshaped: the nodes at its ends stay where they are.
 * - An open chain keeps both ends.
 * - A node the caller pins (`pinned`), or whose two edges may not become one (`canMerge`), is kept
 *   and reported with its reason; a node a special tool cannot change safely is kept as `refused`.
 * - A chain never drops below its least node count (two open; three closed, two with a curve).
 *
 * `simplifyChain` is the safe cleanup (G2): doubled nodes and nodes on a straight line go, nothing
 * else changes. The special tools (G7) change shape on purpose and finish with the safe cleanup.
 */
import {
  cross,
  distance,
  dot,
  lineIntersection,
  type Point2,
  pointSegmentDistance,
  polygonArea,
  polygonPerimeter,
  sub,
} from '../vec2'

/** A chain to simplify: its vertices in order, open or closed (`SketchChain` fits). */
export interface SimplifyChainInput<V extends Point2> {
  readonly vertices: readonly V[]
  readonly closed: boolean
}

/** A simplified chain: the surviving vertices (originals, or copies with moved `x`/`y`). */
export interface SimplifiedChain<V extends Point2> {
  vertices: V[]
  closed: boolean
}

/** Why a node that would have gone or moved was kept. */
export type SimplifyKeptReason = 'edge-data' | 'pinned' | 'refused'

export interface SimplifyKeptNode {
  /** The node's index in the input chain. */
  index: number
  reason: SimplifyKeptReason
}

export interface SimplifyReport {
  /** Input indices of the nodes that went, ascending. */
  removed: number[]
  /** Input indices of surviving nodes whose position changed, ascending. */
  moved: number[]
  /** Nodes kept by the rules (G4), ascending by index; a node that went in the end is not listed. */
  kept: SimplifyKeptNode[]
  /** Enclosed area (closed chains; 0 when open) and length, before and after. */
  areaBefore: number
  areaAfter: number
  lengthBefore: number
  lengthAfter: number
  /**
   * What a special tool did, as its bar counts it: steps straightened, corners sharpened, spikes
   * removed; Square corners and Fewer nodes count their moved and removed nodes instead. 0 for the
   * safe cleanup.
   */
  changes: number
}

export interface SimplifyResult<V extends Point2> {
  chain: SimplifiedChain<V>
  /** For each output vertex, its index in the input chain. */
  indices: number[]
  report: SimplifyReport
}

/** The safe cleanup's tolerances and the caller's keep rules, shared by every function. */
export interface SimplifyOptions<V extends Point2> {
  /** A node within this distance of the line through its neighbours (and between them) goes. */
  deviationMm: number
  /** A node within this distance of the next one merges into it. */
  mergeDistanceMm: number
  /**
   * Whether the edge starting at input node `before` and the edge starting at input node `node` may
   * become one edge (with `before`'s data), so that `node` can go. Absent: always.
   */
  canMerge?: (before: number, node: number) => boolean
  /** Whether an input node must stay where it is (a dimension or constraint refers to it). */
  pinned?: (node: number) => boolean
  /**
   * Whether the edge starting at a vertex is curved. Absent: a `curve` field, or a non-zero `bulge`.
   */
  isCurved?: (vertex: V, index: number) => boolean
  /**
   * The area and length the report gives. Absent: the straight polygon through the nodes (curves are
   * never changed, so the change is exact either way).
   */
  measure?: (vertices: readonly V[], closed: boolean) => { area: number; length: number }
}

export interface StraightenStepsOptions<V extends Point2> extends SimplifyOptions<V> {
  /** A step is an edge shorter than this between two parallel edges running the same way. */
  stepMm: number
}

export interface SharpenCornersOptions<V extends Point2> extends SimplifyOptions<V> {
  /** An edge shorter than this between two longer, non-parallel edges becomes their corner. */
  edgeMm: number
}

export interface SquareCornersOptions<V extends Point2> extends SimplifyOptions<V> {
  /** Edges within this angle of the reference direction or square to it are made exact. */
  angleRadians: number
  /** The reference direction; absent: the direction of the chain's longest straight edge. */
  referenceRadians?: number
}

export interface FewerNodesOptions<V extends Point2> extends SimplifyOptions<V> {
  /** Ramer–Douglas–Peucker tolerance: kept nodes stay within this distance of the original. */
  toleranceMm: number
}

/** The safe cleanup (G2): doubled nodes merge, nodes on a straight line go, until nothing changes. */
export function simplifyChain<V extends Point2>(
  chain: SimplifyChainInput<V>,
  options: SimplifyOptions<V>,
): SimplifyResult<V> {
  const work = new Work(chain, options)
  cleanup(work)
  return work.result()
}

/**
 * Straighten steps (G7): a step is a short edge whose two neighbours are parallel and run the same
 * way. The shorter neighbour moves onto the longer one's line (its far node slides along its other
 * edge where that is close, else moves with it), the step's edge and a node go, and the result is
 * cleaned. Repeats, shortest step first, until stable, so a tab or notch of two steps goes too.
 */
export function straightenSteps<V extends Point2>(
  chain: SimplifyChainInput<V>,
  options: StraightenStepsOptions<V>,
): SimplifyResult<V> {
  const work = new Work(chain, options)
  cleanup(work)
  if (options.stepMm > 0) {
    for (;;) {
      const steps: { node: Node<V>; length: number }[] = []
      for (let k = 0; k < work.n; k++) {
        if (!work.hasEdge(k) || work.edgeCurved(k)) continue
        const length = distance(work.at(k), work.at(k + 1))
        if (length < options.stepMm) steps.push({ node: work.at(k), length })
      }
      steps.sort((a, b) => a.length - b.length)
      if (!steps.some((step) => straightenStep(work, work.position(step.node), options))) break
      cleanup(work)
    }
  }
  return work.result()
}

/**
 * Sharpen corners (G7): an edge shorter than the value between two longer, non-parallel straight
 * edges is replaced by the corner where those edges' lines meet. Refused for that edge when the
 * corner is farther than three times the value from it, or would turn an edge back.
 */
export function sharpenCorners<V extends Point2>(
  chain: SimplifyChainInput<V>,
  options: SharpenCornersOptions<V>,
): SimplifyResult<V> {
  const work = new Work(chain, options)
  cleanup(work)
  if (options.edgeMm > 0) {
    for (let changed = true; changed; ) {
      changed = false
      for (let k = 0; k < work.n; k++) {
        if (sharpenEdge(work, k, options.edgeMm)) {
          changed = true
          cleanup(work)
          break
        }
      }
    }
  }
  return work.result()
}

/**
 * Square corners (G7): each straight edge within the value of the reference direction (the longest
 * straight edge's, unless given) or square to it is turned to exactly that, and the nodes move to
 * where the edges' lines meet. Edges in a row at one direction share one line (a near-180° corner
 * becomes straight and goes in the cleanup). The longest edge stays on its line. A node that cannot
 * move (pinned, an open end, next to a curve) or would move implausibly far stays.
 */
export function squareCorners<V extends Point2>(
  chain: SimplifyChainInput<V>,
  options: SquareCornersOptions<V>,
): SimplifyResult<V> {
  const work = new Work(chain, options)
  cleanup(work)
  if (options.angleRadians > 0) squareEdges(work, options)
  cleanup(work)
  return work.result()
}

/**
 * Fewer nodes (G7): Ramer–Douglas–Peucker (as `simplifyStroke`) on each run between nodes that must
 * stay: open ends, nodes next to a curve, pinned nodes and nodes whose edges carry different data.
 * A closed chain with fewer than two such nodes is split at two far-apart nodes.
 */
export function fewerNodes<V extends Point2>(
  chain: SimplifyChainInput<V>,
  options: FewerNodesOptions<V>,
): SimplifyResult<V> {
  const work = new Work(chain, options)
  cleanup(work)
  if (options.toleranceMm > 0) reduceNodes(work, options.toleranceMm)
  cleanup(work)
  return work.result()
}

/**
 * Remove spikes (G7): a node whose two edges fold back on each other (an out-and-back no wider than
 * the deviation) goes, with the part of the spike beyond the outline; repeated until none is left.
 */
export function removeSpikes<V extends Point2>(
  chain: SimplifyChainInput<V>,
  options: SimplifyOptions<V>,
): SimplifyResult<V> {
  const work = new Work(chain, options)
  for (let changed = true; changed; ) {
    changed = cleanup(work)
    for (let k = 0; k < work.n && work.n > work.minimum; ) {
      if (
        !work.fixed(k) &&
        isSpike(work.at(k - 1), work.at(k), work.at(k + 1), options.deviationMm)
      ) {
        const removal = work.removal(k)
        if (removal === true) {
          work.remove(k)
          work.changes += 1
          changed = true
          continue
        }
        work.keep(k, removal)
      }
      k++
    }
  }
  return work.result()
}

/** The special tools (G7), in the ▾ menu's order. */
export type SimplifyToolId = 'steps' | 'sharpen' | 'square' | 'fewer' | 'spikes'

export const SIMPLIFY_TOOL_IDS: readonly SimplifyToolId[] = [
  'steps',
  'sharpen',
  'square',
  'fewer',
  'spikes',
]

/**
 * A special tool with its value: a length in the chain's units (Straighten steps' Steps under,
 * Sharpen corners' Edges under, Fewer nodes' Within), radians (Square corners' Within), or none
 * (Remove spikes).
 */
export interface SimplifyToolRun {
  tool: SimplifyToolId
  value: number
}

/** The special tool `run` on `chain`, or the safe cleanup with none. */
export function runSimplifyTool<V extends Point2>(
  run: SimplifyToolRun | null | undefined,
  chain: SimplifyChainInput<V>,
  options: SimplifyOptions<V>,
): SimplifyResult<V> {
  if (!run) return simplifyChain(chain, options)
  switch (run.tool) {
    case 'steps':
      return straightenSteps(chain, { ...options, stepMm: run.value })
    case 'sharpen':
      return sharpenCorners(chain, { ...options, edgeMm: run.value })
    case 'square': {
      const result = squareCorners(chain, { ...options, angleRadians: run.value })
      result.report.changes = result.report.moved.length
      return result
    }
    case 'fewer': {
      const result = fewerNodes(chain, { ...options, toleranceMm: run.value })
      result.report.changes = result.report.removed.length
      return result
    }
    case 'spikes':
      return removeSpikes(chain, options)
  }
}

/**
 * Whether `p` lies within `deviationMm` of the line through `a` and `b` and strictly between them
 * (a spike back is not straight). The arithmetic is region repair's (`withoutCollinear`).
 */
export function isStraightNode(a: Point2, p: Point2, b: Point2, deviationMm: number): boolean {
  const span = Math.hypot(b.x - a.x, b.y - a.y)
  if (span === 0) return false
  const turn = (p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)
  const along = (p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)
  return Math.abs(turn) / span <= deviationMm && along > 0 && along < span * span
}

// ── The working chain ───────────────────────────────────────────────────────────────────────

interface Node<V> {
  vertex: V
  /** Index in the input chain. */
  index: number
  x: number
  y: number
}

const defaultIsCurved = (vertex: Point2): boolean => {
  const fields = vertex as { curve?: unknown; bulge?: unknown }
  return fields.curve != null || (typeof fields.bulge === 'number' && fields.bulge !== 0)
}

/** A move shorter than this is float noise, not a move. */
const MOVE_EPSILON_MM = 1e-9

class Work<V extends Point2> {
  nodes: Node<V>[]
  readonly closed: boolean
  readonly minimum: number
  private readonly input: readonly V[]
  readonly options: SimplifyOptions<V>
  private readonly kept = new Map<number, SimplifyKeptReason>()
  private readonly curved: boolean[]
  /** A special tool's own count (`SimplifyReport.changes`). */
  changes = 0

  constructor(chain: SimplifyChainInput<V>, options: SimplifyOptions<V>) {
    this.input = chain.vertices
    this.closed = chain.closed
    this.options = options
    const isCurved = options.isCurved ?? defaultIsCurved
    const count = chain.vertices.length
    this.curved = chain.vertices.map(
      (vertex, index) => (chain.closed || index < count - 1) && isCurved(vertex, index),
    )
    this.nodes = chain.vertices.map((vertex, index) => ({
      vertex,
      index,
      x: vertex.x,
      y: vertex.y,
    }))
    this.minimum = chain.closed && !this.curved.some(Boolean) ? 3 : 2
  }

  get n(): number {
    return this.nodes.length
  }

  /** The node at `k`, wrapping on a closed chain (an open chain's out-of-range nodes are absent). */
  at(k: number): Node<V> {
    const n = this.nodes.length
    return this.nodes[this.closed ? ((k % n) + n) % n : k]
  }

  position(node: Node<V>): number {
    return this.nodes.indexOf(node)
  }

  /** Whether a node is at `k` (always on a closed chain). */
  exists(k: number): boolean {
    return this.closed || (k >= 0 && k < this.nodes.length)
  }

  hasEdge(k: number): boolean {
    return this.closed ? this.nodes.length >= 2 : k >= 0 && k < this.nodes.length - 1
  }

  edgeCurved(k: number): boolean {
    return this.hasEdge(k) && this.curved[this.at(k).index]
  }

  /** An open end, or a node at a curve's end: never removed or moved. */
  fixed(k: number): boolean {
    if (!this.closed && (k <= 0 || k >= this.nodes.length - 1)) return true
    return this.edgeCurved(k - 1) || this.edgeCurved(k)
  }

  pinned(k: number): boolean {
    return this.options.pinned?.(this.at(k).index) ?? false
  }

  /** Whether the node at `k` may move: not fixed and not pinned, else why not. */
  movable(k: number): true | SimplifyKeptReason {
    if (this.fixed(k)) return 'refused'
    return this.pinned(k) ? 'pinned' : true
  }

  /** Whether the node at `k` may go (merging its two edges), else why not. */
  removal(k: number): true | SimplifyKeptReason {
    if (this.fixed(k) || this.nodes.length <= this.minimum) return 'refused'
    if (this.pinned(k)) return 'pinned'
    const canMerge = this.options.canMerge
    if (canMerge && !canMerge(this.at(k - 1).index, this.at(k).index)) return 'edge-data'
    return true
  }

  remove(k: number): void {
    const n = this.nodes.length
    this.nodes.splice(this.closed ? ((k % n) + n) % n : k, 1)
  }

  move(k: number, p: Point2): void {
    const node = this.at(k)
    node.x = p.x
    node.y = p.y
  }

  keep(k: number, reason: SimplifyKeptReason): void {
    this.kept.set(this.at(k).index, reason)
  }

  result(): SimplifyResult<V> {
    const vertices = this.nodes.map((node) =>
      node.x === node.vertex.x && node.y === node.vertex.y
        ? node.vertex
        : { ...node.vertex, x: node.x, y: node.y },
    )
    const indices = this.nodes.map((node) => node.index)
    const surviving = new Set(indices)
    const removed = this.input.map((_, index) => index).filter((index) => !surviving.has(index))
    const moved = this.nodes
      .filter((node) => node.x !== node.vertex.x || node.y !== node.vertex.y)
      .map((node) => node.index)
      .sort((a, b) => a - b)
    const kept = [...this.kept]
      .filter(([index]) => surviving.has(index))
      .map(([index, reason]) => ({ index, reason }))
      .sort((a, b) => a.index - b.index)
    const measure = this.options.measure ?? straightMeasure
    const before = measure(this.input, this.closed)
    const after = measure(vertices, this.closed)
    return {
      chain: { vertices, closed: this.closed },
      indices,
      report: {
        removed,
        moved,
        kept,
        areaBefore: before.area,
        areaAfter: after.area,
        lengthBefore: before.length,
        lengthAfter: after.length,
        changes: this.changes,
      },
    }
  }
}

function straightMeasure(vertices: readonly Point2[], closed: boolean) {
  if (closed) return { area: polygonArea(vertices), length: polygonPerimeter(vertices) }
  let length = 0
  for (let i = 1; i < vertices.length; i++) length += distance(vertices[i - 1], vertices[i])
  return { area: 0, length }
}

// ── The safe cleanup ────────────────────────────────────────────────────────────────────────

/** The two passes of G2 until nothing changes; whether anything did. */
function cleanup<V extends Point2>(work: Work<V>): boolean {
  const { deviationMm, mergeDistanceMm } = work.options
  let any = false
  for (;;) {
    let changed = false
    // Doubled nodes: the first merges into the next (or the next into it), the short edge goes.
    for (let k = 0; k < work.n && work.n > work.minimum; ) {
      if (
        work.hasEdge(k) &&
        !work.edgeCurved(k) &&
        distance(work.at(k), work.at(k + 1)) <= mergeDistanceMm &&
        removeOneOf(work, k, k + 1)
      ) {
        changed = true
        continue
      }
      k++
    }
    // Straight-line nodes.
    for (let k = 0; k < work.n && work.n > work.minimum; ) {
      if (
        !work.fixed(k) &&
        isStraightNode(work.at(k - 1), work.at(k), work.at(k + 1), deviationMm)
      ) {
        const removal = work.removal(k)
        if (removal === true) {
          work.remove(k)
          changed = true
          continue
        }
        work.keep(k, removal)
      }
      k++
    }
    if (!changed) return any
    any = true
  }
}

/** Removes the node at `k`, else the one at `j`; when neither may go, `k` is kept with a reason. */
function removeOneOf<V extends Point2>(work: Work<V>, k: number, j: number): boolean {
  const first = work.removal(k)
  if (first === true) {
    work.remove(k)
    return true
  }
  const second = work.removal(j)
  if (second === true) {
    work.remove(j)
    return true
  }
  const reason = first !== 'refused' ? first : second
  if (reason !== 'refused') work.keep(k, reason)
  return false
}

// ── Special tools ───────────────────────────────────────────────────────────────────────────

/** The step from node `k` to `k + 1`: moves the shorter neighbour onto the longer one's line. */
function straightenStep<V extends Point2>(
  work: Work<V>,
  k: number,
  options: StraightenStepsOptions<V>,
): boolean {
  if (k < 0 || !work.exists(k - 1) || !work.exists(k + 2) || work.n < 4) return false
  if (work.edgeCurved(k - 1) || work.edgeCurved(k + 1)) return false
  const p = work.at(k - 1),
    a = work.at(k),
    b = work.at(k + 1),
    c = work.at(k + 2)
  const before = sub(a, p),
    after = sub(c, b),
    step = sub(b, a)
  const beforeLength = Math.hypot(before.x, before.y),
    afterLength = Math.hypot(after.x, after.y),
    stepLength = Math.hypot(step.x, step.y)
  if (beforeLength === 0 || afterLength === 0) return false
  const u = { x: before.x / beforeLength, y: before.y / beforeLength }
  // A step: the neighbours run the same way on parallel lines, and the step leaves the line.
  if (dot(u, after) <= 0 || Math.abs(cross(u, after)) > options.deviationMm) return false
  if (Math.abs(cross(u, step)) <= options.deviationMm) return false
  // The shorter neighbour moves: its near node onto the step's other end, its far node with it, or
  // along its other edge onto the longer neighbour's line.
  const moveNext = afterLength <= beforeLength
  const near = moveNext ? k + 1 : k,
    far = moveNext ? k + 2 : k - 1,
    beyond = moveNext ? k + 3 : k - 2
  const shift = moveNext ? sub(a, b) : sub(b, a)
  const lineA = moveNext ? p : b,
    lineB = moveNext ? a : c
  const farNode = work.at(far)
  let farTarget: Point2 = { x: farNode.x + shift.x, y: farNode.y + shift.y }
  if (work.exists(beyond) && !work.edgeCurved(moveNext ? far : beyond)) {
    const other = work.at(beyond)
    const hit = lineIntersection(farNode, other, lineA, lineB)
    if (
      hit &&
      distance(hit.point, farNode) <= 3 * stepLength &&
      dot(sub(other, hit.point), sub(other, farNode)) > 0
    )
      farTarget = hit.point
  }
  const nearTarget = moveNext ? { x: a.x, y: a.y } : { x: b.x, y: b.y }
  // The moved edge keeps its direction.
  const movedEdge = moveNext ? sub(farTarget, nearTarget) : sub(nearTarget, farTarget)
  if (dot(movedEdge, u) <= 0) return keepStep(work, k, 'refused')
  const nearMovable = work.movable(near)
  if (nearMovable !== true) return keepStep(work, k, nearMovable)
  if (distance(farTarget, farNode) > MOVE_EPSILON_MM) {
    const farMovable = work.movable(far)
    if (farMovable !== true) return keepStep(work, k, farMovable)
  }
  // The step's edge becomes zero length and goes with one of its nodes.
  const first = work.removal(k),
    second = work.removal(k + 1)
  if (first !== true && second !== true)
    return keepStep(work, k, first !== 'refused' ? first : second)
  work.move(near, nearTarget)
  work.move(far, farTarget)
  work.remove(first === true ? k : k + 1)
  work.changes += 1
  return true
}

function keepStep<V extends Point2>(work: Work<V>, k: number, reason: SimplifyKeptReason): false {
  work.keep(k, reason)
  return false
}

/** The edge from node `k` to `k + 1`, when short between two longer edges: their corner. */
function sharpenEdge<V extends Point2>(work: Work<V>, k: number, edgeMm: number): boolean {
  if (!work.hasEdge(k) || !work.exists(k - 1) || !work.exists(k + 2) || work.n < 4) return false
  if (work.edgeCurved(k) || work.edgeCurved(k - 1) || work.edgeCurved(k + 1)) return false
  const p = work.at(k - 1),
    a = work.at(k),
    b = work.at(k + 1),
    c = work.at(k + 2)
  const edge = distance(a, b)
  if (!(edge < edgeMm) || distance(p, a) <= edge || distance(b, c) <= edge) return false
  const hit = lineIntersection(p, a, b, c)
  if (!hit) return false
  const corner = hit.point
  if (
    Math.max(distance(corner, a), distance(corner, b)) > 3 * edgeMm ||
    dot(sub(corner, p), sub(a, p)) <= 0 ||
    dot(sub(c, corner), sub(c, b)) <= 0
  )
    return keepStep(work, k, 'refused')
  for (const node of [k, k + 1]) {
    const movable = work.movable(node)
    if (movable !== true) return keepStep(work, k, movable)
  }
  // The edge before keeps its data where it can (the start node goes); else the short edge's.
  const first = work.removal(k)
  if (first === true) {
    work.move(k + 1, corner)
    work.remove(k)
    work.changes += 1
    return true
  }
  const second = work.removal(k + 1)
  if (second === true) {
    work.move(k, corner)
    work.remove(k + 1)
    work.changes += 1
    return true
  }
  return keepStep(work, k, first !== 'refused' ? first : second)
}

interface EdgeLine {
  point: Point2
  direction: Point2
  /** The run of edges at one direction it belongs to (an index into `runs`), or -1. */
  run: number
}

function squareEdges<V extends Point2>(work: Work<V>, options: SquareCornersOptions<V>): void {
  const n = work.n
  const edgeCount = work.closed ? n : n - 1
  if (edgeCount < 2) return
  const straight = (e: number) => !work.edgeCurved(e) && distance(work.at(e), work.at(e + 1)) > 0
  let longest = -1
  for (let e = 0; e < edgeCount; e++)
    if (
      straight(e) &&
      (longest < 0 ||
        distance(work.at(e), work.at(e + 1)) > distance(work.at(longest), work.at(longest + 1)))
    )
      longest = e
  if (longest < 0) return
  const reference =
    options.referenceRadians ??
    Math.atan2(
      work.at(longest + 1).y - work.at(longest).y,
      work.at(longest + 1).x - work.at(longest).x,
    )
  // Each straight edge's quarter turn from the reference when within the angle, else null.
  const quarter: (number | null)[] = []
  for (let e = 0; e < edgeCount; e++) {
    if (!straight(e)) {
      quarter.push(null)
      continue
    }
    const a = work.at(e),
      b = work.at(e + 1)
    const turn = Math.atan2(b.y - a.y, b.x - a.x) - reference
    const m = Math.round(turn / (Math.PI / 2))
    const off = turn - m * (Math.PI / 2)
    quarter.push(Math.abs(off) <= options.angleRadians ? ((m % 4) + 4) % 4 : null)
  }
  // Runs: consecutive squared edges at the same direction share one line.
  const runOf = new Array<number>(edgeCount).fill(-1)
  const runs: number[][] = []
  for (let e = 0; e < edgeCount; e++) {
    if (quarter[e] === null) continue
    if (e > 0 && quarter[e - 1] === quarter[e]) runs[runOf[e - 1]].push(e)
    else runs.push([e])
    runOf[e] = runs.length - 1
  }
  if (work.closed && runs.length > 1 && runOf[0] >= 0 && quarter[edgeCount - 1] === quarter[0]) {
    const last = runOf[edgeCount - 1]
    if (last !== runOf[0]) {
      for (const e of runs[last]) runOf[e] = runOf[0]
      runs[runOf[0]].unshift(...runs[last])
      runs[last] = []
    }
  }
  const stays = (k: number) => work.movable(k) !== true
  const lines: EdgeLine[] = []
  for (let e = 0; e < edgeCount; e++) {
    const a = work.at(e),
      b = work.at(e + 1)
    lines.push({ point: { x: a.x, y: a.y }, direction: sub(b, a), run: -1 })
  }
  runs.forEach((run, r) => {
    if (!run.length) return
    const angle = reference + (quarter[run[0]]! * Math.PI) / 2
    const direction = { x: Math.cos(angle), y: Math.sin(angle) }
    let point: Point2 | null = null
    if (run.includes(longest)) point = { x: work.at(longest).x, y: work.at(longest).y }
    for (const e of run) {
      if (point) break
      for (const k of [e, e + 1])
        if (!point && stays(k)) point = { x: work.at(k).x, y: work.at(k).y }
    }
    if (!point) {
      let total = 0,
        x = 0,
        y = 0
      for (const e of run) {
        const a = work.at(e),
          b = work.at(e + 1),
          weight = distance(a, b)
        total += weight
        x += ((a.x + b.x) / 2) * weight
        y += ((a.y + b.y) / 2) * weight
      }
      point = { x: x / total, y: y / total }
    }
    for (const e of run) lines[e] = { point, direction, run: r }
  })
  const points: Point2[] = work.nodes.map((node) => ({ x: node.x, y: node.y }))
  const extent = boundsDiagonal(points)
  const limit = 2 * extent * Math.sin(options.angleRadians) + MOVE_EPSILON_MM
  const targets: (Point2 | null)[] = points.map((p, k) => {
    if (!work.exists(k - 1) || !work.hasEdge(k - 1) || !work.hasEdge(k)) return null
    const before = lines[(k - 1 + edgeCount) % edgeCount],
      after = lines[k % edgeCount]
    if (before.run < 0 && after.run < 0) return null
    if (before.run >= 0 && before.run === after.run) return foot(p, before)
    const hit = lineIntersection(
      before.point,
      { x: before.point.x + before.direction.x, y: before.point.y + before.direction.y },
      after.point,
      { x: after.point.x + after.direction.x, y: after.point.y + after.direction.y },
    )
    return hit ? hit.point : { x: Number.NaN, y: Number.NaN }
  })
  const plan: (Point2 | null)[] = targets.map((target, k) => {
    if (!target || distance(target, points[k]) <= MOVE_EPSILON_MM) return null
    const movable = work.movable(k)
    if (movable !== true) {
      work.keep(k, movable)
      return null
    }
    if (!Number.isFinite(target.x) || distance(target, points[k]) > limit) {
      work.keep(k, 'refused')
      return null
    }
    return target
  })
  // No edge may turn back.
  const final = (k: number) => plan[(k + n) % n] ?? points[(k + n) % n]
  plan.forEach((target, k) => {
    if (!target) return
    const reverses = [k - 1, k].some(
      (e) =>
        work.hasEdge(e) &&
        dot(sub(final(e + 1), final(e)), sub(points[(e + 1 + n) % n], points[(e + n) % n])) <= 0,
    )
    if (reverses) {
      plan[k] = null
      work.keep(k, 'refused')
    }
  })
  plan.forEach((target, k) => {
    if (target) work.move(k, target)
  })
}

function foot(p: Point2, line: EdgeLine): Point2 {
  const d = line.direction,
    t = dot(sub(p, line.point), d) / dot(d, d)
  return { x: line.point.x + d.x * t, y: line.point.y + d.y * t }
}

function boundsDiagonal(points: readonly Point2[]): number {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity
  for (const p of points) {
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  return Math.hypot(maxX - minX, maxY - minY)
}

function reduceNodes<V extends Point2>(work: Work<V>, toleranceMm: number): void {
  const n = work.n
  const canMerge = work.options.canMerge
  const anchors: number[] = []
  for (let k = 0; k < n; k++) {
    const mergeable = !canMerge || canMerge(work.at(k - 1)?.index ?? -1, work.at(k).index)
    if (work.fixed(k) || work.pinned(k) || !mergeable) anchors.push(k)
  }
  if (work.closed && anchors.length < 2) {
    const from = anchors[0] ?? farthestFrom(work.nodes, 0)
    const to = farthestFrom(work.nodes, from)
    if (!anchors.includes(from)) anchors.push(from)
    if (to !== from) anchors.push(to)
    anchors.sort((a, b) => a - b)
  }
  if (anchors.length < 2) return
  const keep = new Uint8Array(n)
  for (const k of anchors) keep[k] = 1
  const runCount = work.closed ? anchors.length : anchors.length - 1
  for (let r = 0; r < runCount; r++) {
    const first = anchors[r]
    let last = anchors[(r + 1) % anchors.length]
    if (last <= first) last += n
    const stack: [number, number][] = [[first, last]]
    while (stack.length) {
      const [i, j] = stack.pop()!
      let worst = -1,
        index = -1
      for (let m = i + 1; m < j; m++) {
        const d = pointSegmentDistance(work.at(m), work.at(i), work.at(j))
        if (d > worst) {
          worst = d
          index = m
        }
      }
      if (index >= 0 && worst > toleranceMm) {
        keep[index % n] = 1
        stack.push([i, index], [index, j])
      }
    }
  }
  const going = work.nodes.filter((_, k) => !keep[k])
  for (const node of going) {
    const k = work.position(node)
    const removal = work.removal(k)
    if (removal === true) work.remove(k)
    else work.keep(k, removal)
  }
}

function farthestFrom(points: readonly Point2[], from: number): number {
  let best = from,
    bestDistance = -1
  points.forEach((p, k) => {
    const d = distance(p, points[from])
    if (d > bestDistance) {
      bestDistance = d
      best = k
    }
  })
  return best
}

/** Whether `p`'s edges fold back on each other with no more than `widthMm` between them. */
function isSpike(a: Point2, p: Point2, b: Point2, widthMm: number): boolean {
  const out = sub(p, a),
    back = sub(b, p)
  const outLength = Math.hypot(out.x, out.y),
    backLength = Math.hypot(back.x, back.y)
  if (outLength === 0 || backLength === 0 || dot(out, back) >= 0) return false
  const width =
    outLength >= backLength
      ? Math.abs(cross(out, sub(b, a))) / outLength
      : Math.abs(cross(back, sub(a, b))) / backLength
  return width <= widthMm
}
