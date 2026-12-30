import type { SketchCurve, SketchLoop, SketchVertex } from '../model/sketch'
import { SKETCH_CURVE_LIMITS } from '../config/editor-policy'
import { arcGeometry, bulgeFromCenter } from './sketch/curves'
import { analyzeLoops, loopSignedArea } from './sketch/loops'
import {
  add,
  addScaled,
  cross,
  distance,
  dot,
  length,
  perpendicular,
  scale,
  sub,
  type Point2,
} from './vec2'

// ---- Edge grips contract (`EG-0` owns the bodies) ----

/** Whether an edge's grip can drag (EG4): a circle, an ellipse edge or an edge without an intersection rule cannot. */
export type EdgeGripState = { kind: 'ok' } | { kind: 'disabled'; reason: string }

/** Limits of a grip edit. */
export interface LoopEditOptions {
  /**
   * A neighbour may shorten to this length, never vanish or reverse. Default:
   * `EDGE_GRIP_MIN_SEGMENT_MM`. The edited loop also always keeps its winding (a simple loop cannot
   * turn over without passing through an invalid shape, so a drag cannot jump across one).
   */
  minSegmentMm?: number
  /** The item's loop rule (one loop only, holes allowed …); true = valid. Default: `sketchLoopEditCheck`. */
  valid?: (loops: SketchLoop[]) => boolean
  /**
   * The loops are open chains (a match line): no closing segment, the first and last edges have a
   * neighbour on one side only (their free end stays on the moved edge's line) and there is no
   * winding to keep. Default false (a closed loop).
   */
  open?: boolean
}

/** A grip edit's result: the new loops (vertex ids kept) and how far it went after the limits. */
export interface LoopEditResult {
  loops: SketchLoop[]
  /** The applied offset (edge) or the applied point (vertex), after clamping to the last valid. */
  applied: number | Point2
  /** True when the limits stopped the edit short of what was asked. */
  clamped: boolean
}

/** Tooltip reason of a greyed edge grip: the edge has no intersection rule. */
export const EDGE_GRIP_DISABLED_REASON = 'Edit the sketch to move this edge'

/**
 * Default shortest segment a grip edit leaves (`LoopEditOptions.minSegmentMm`): a neighbour may
 * shorten to it, never vanish or reverse. The sketch format has no minimum of its own beyond the
 * coincidence tolerance, so this is the grip's choice.
 */
export const EDGE_GRIP_MIN_SEGMENT_MM = 1

/** Bisection on a clamped edit stops once the bracket is this short (mm along the drag). */
const CLAMP_RESOLUTION_MM = 1e-3
const CLAMP_MAX_STEPS = 60
/** Relative test for parallel lines and concentric circles (scaled by the lengths involved). */
const PARALLEL_TOLERANCE = 1e-9

/**
 * The shared sketch loop check of `loops` as edited: valid as a loop set (no crossing, touching or
 * overlap within or between loops, area above the minimum) and every loop at the nesting depth it
 * had in `original`. The default `LoopEditOptions.valid`.
 */
export function sketchLoopEditCheck(
  original: readonly SketchLoop[],
): (loops: SketchLoop[]) => boolean {
  let depths: number[] | undefined
  return (loops) => {
    depths ??= analyzeLoops([...original]).loops.map((entry) => entry.depth)
    const analysis = analyzeLoops(loops)
    return analysis.valid && analysis.loops.every((entry, index) => entry.depth === depths![index])
  }
}

type Carrier =
  | { kind: 'line'; point: Point2; direction: Point2 }
  | { kind: 'circle'; center: Point2; radius: number }

/** Index helpers of loop `vertices` around edge `edge`. */
const around = (count: number, edge: number) => ({
  previous: (edge + count - 1) % count,
  start: edge,
  end: (edge + 1) % count,
  next: (edge + 2) % count,
})

/**
 * The carrier of segment `start → end` with `curve` (an arc: its circle), null for a half-ellipse
 * or a spline (no line or circle carries it, so its grips and its neighbors' do not drag).
 */
function segmentCarrier(
  start: Point2,
  end: Point2,
  curve: SketchCurve | undefined,
): Carrier | null {
  if (curve?.kind === 'half-ellipse' || curve?.kind === 'spline') return null
  if (curve?.kind === 'arc') {
    const arc = arcGeometry(start, end, curve.bulge)
    if (arc) return { kind: 'circle', center: arc.center, radius: arc.radius }
  }
  return { kind: 'line', point: start, direction: sub(end, start) }
}

/** Intersections of two carriers (none for parallel lines or concentric circles). */
function meetCarriers(a: Carrier, b: Carrier): Point2[] {
  if (a.kind === 'line' && b.kind === 'line') {
    const denominator = cross(a.direction, b.direction)
    if (Math.abs(denominator) <= PARALLEL_TOLERANCE * length(a.direction) * length(b.direction))
      return []
    const t = cross(sub(b.point, a.point), b.direction) / denominator
    return [addScaled(a.point, a.direction, t)]
  }
  if (a.kind === 'circle' && b.kind === 'line') return meetCarriers(b, a)
  if (a.kind === 'line' && b.kind === 'circle') {
    const squared = dot(a.direction, a.direction)
    if (!(squared > 0)) return []
    // |p + t u − c|² = r²
    const offset = sub(a.point, b.center)
    const half = dot(offset, a.direction) / squared
    const rest = (dot(offset, offset) - b.radius * b.radius) / squared
    const discriminant = half * half - rest
    if (discriminant < 0) return []
    const root = Math.sqrt(discriminant)
    return [
      addScaled(a.point, a.direction, -half - root),
      addScaled(a.point, a.direction, -half + root),
    ]
  }
  if (a.kind !== 'circle' || b.kind !== 'circle') return []
  const between = sub(b.center, a.center),
    gap = length(between)
  if (gap <= PARALLEL_TOLERANCE * Math.max(1, a.radius, b.radius)) return []
  const along = (gap * gap + a.radius * a.radius - b.radius * b.radius) / (2 * gap)
  const squaredHeight = a.radius * a.radius - along * along
  if (squaredHeight < 0) return []
  const foot = addScaled(a.center, between, along / gap),
    height = Math.sqrt(squaredHeight),
    across = scale(perpendicular(between), height / gap)
  return [add(foot, across), sub(foot, across)]
}

/**
 * The intersection nearest `old`; on a tie (a tangent neighbour) the one nearer the neighbour's far
 * vertex `far`, so the neighbour shortens rather than wraps.
 */
function nearest(points: readonly Point2[], old: Point2, far: Point2): Point2 | null {
  let best: Point2 | null = null,
    bestDistance = Infinity
  for (const point of points) {
    const d = distance(point, old)
    const tie = Math.abs(d - bestDistance) <= 1e-9 * Math.max(1, d)
    if (d < bestDistance && !tie) {
      best = point
      bestDistance = d
    } else if (tie && best && distance(point, far) < distance(best, far)) best = point
  }
  return best
}

/**
 * The neighbours of edge `edge` in a loop of `count` vertices: closed, both always (wrapping);
 * open, none before the first edge and none after the last.
 */
function neighboursOf(count: number, edge: number, open: boolean) {
  return { previous: !open || edge > 0, next: !open || edge + 2 < count }
}

/**
 * Grip state of edge `edge` (index of its start vertex) in loop `loop`; `open`: the loop is an
 * open chain (`LoopEditOptions.open`), whose edges run from 0 to the second-last vertex.
 */
export function edgeGripState(
  loops: readonly SketchLoop[],
  loop: number,
  edge: number,
  open = false,
): EdgeGripState {
  const disabled: EdgeGripState = { kind: 'disabled', reason: EDGE_GRIP_DISABLED_REASON }
  const vertices = loops[loop]?.vertices
  if (open) {
    if (!vertices || !Number.isInteger(edge) || edge < 0 || edge + 1 >= vertices.length)
      return disabled
    const has = neighboursOf(vertices.length, edge, true)
    const start = vertices[edge]!,
      end = vertices[edge + 1]!
    const edgeCarrier = segmentCarrier(start, end, start.curve)
    if (!edgeCarrier) return disabled
    const carriers = [
      has.previous ? segmentCarrier(vertices[edge - 1]!, start, vertices[edge - 1]!.curve) : 'none',
      has.next ? segmentCarrier(end, vertices[edge + 2]!, end.curve) : 'none',
    ] as const
    return carriers.every((c) => c === 'none' || (c && carriersMeet(edgeCarrier, c)))
      ? { kind: 'ok' }
      : disabled
  }
  // A two-vertex loop (a circle, or an arc closed by a line) has one neighbour on both sides.
  if (
    !vertices ||
    vertices.length < 3 ||
    !Number.isInteger(edge) ||
    edge < 0 ||
    edge >= vertices.length
  )
    return disabled
  const at = around(vertices.length, edge)
  const [previous, start, end, next] = [at.previous, at.start, at.end, at.next].map(
    (i) => vertices[i],
  )
  const edgeCarrier = segmentCarrier(start, end, start.curve)
  const previousCarrier = segmentCarrier(previous, start, previous.curve)
  const nextCarrier = segmentCarrier(end, next, end.curve)
  if (!edgeCarrier || !previousCarrier || !nextCarrier) return disabled
  return carriersMeet(edgeCarrier, previousCarrier) && carriersMeet(edgeCarrier, nextCarrier)
    ? { kind: 'ok' }
    : disabled
}

/**
 * Whether a moved edge's carrier keeps meeting its neighbour's: at the current position they meet
 * at the shared vertex; parallel lines and concentric circles stay without an intersection once
 * the edge moves.
 */
function carriersMeet(a: Carrier, b: Carrier): boolean {
  if (a.kind === 'line' && b.kind === 'line') return meetCarriers(a, b).length > 0
  if (a.kind === 'circle' && b.kind === 'circle')
    return distance(a.center, b.center) > PARALLEL_TOLERANCE * Math.max(1, a.radius, b.radius)
  return true
}

/** The free end `point` of an open chain's end edge on the moved edge's carrier (its foot there). */
function footOn(carrier: Carrier, point: Point2): Point2 | null {
  if (carrier.kind === 'line') {
    const squared = dot(carrier.direction, carrier.direction)
    if (!(squared > 0)) return null
    return addScaled(
      carrier.point,
      carrier.direction,
      dot(sub(point, carrier.point), carrier.direction) / squared,
    )
  }
  const radial = sub(point, carrier.center),
    reach = length(radial)
  return reach > 0 ? addScaled(carrier.center, radial, carrier.radius / reach) : null
}

/** The loop vertices with edge `edge` moved by `distanceMm`, or null when the geometry fails a limit. */
function offsetEdgeVertices(
  vertices: readonly SketchVertex[],
  edge: number,
  distanceMm: number,
  minSegmentMm: number,
  open = false,
): SketchVertex[] | null {
  const at = around(vertices.length, edge)
  const has = neighboursOf(vertices.length, edge, open)
  const previous = vertices[at.previous],
    start = vertices[at.start],
    end = vertices[at.end],
    next = vertices[at.next]
  const previousCarrier = has.previous ? segmentCarrier(previous, start, previous.curve)! : null
  const nextCarrier = has.next ? segmentCarrier(end, next, end.curve)! : null
  const edgeArc = start.curve?.kind === 'arc' ? arcGeometry(start, end, start.curve.bulge) : null
  let edgeCarrier: Carrier
  if (edgeArc) {
    // Counterclockwise travel has the centre on its left: moving left shrinks the radius.
    const radius = edgeArc.radius - Math.sign(edgeArc.sweep) * distanceMm
    if (!(radius > minSegmentMm)) return null
    edgeCarrier = { kind: 'circle', center: edgeArc.center, radius }
  } else {
    const direction = sub(end, start)
    edgeCarrier = {
      kind: 'line',
      point: addScaled(start, perpendicular(direction), distanceMm / length(direction)),
      direction,
    }
  }
  // An open chain's free end has no neighbour to meet: it stays on the moved edge's carrier.
  const newStart = previousCarrier
    ? nearest(meetCarriers(edgeCarrier, previousCarrier), start, previous)
    : footOn(edgeCarrier, start)
  const newEnd = nextCarrier
    ? nearest(meetCarriers(edgeCarrier, nextCarrier), end, next)
    : footOn(edgeCarrier, end)
  if (!newStart || !newEnd) return null
  // Lengths: no segment vanishes; lines keep their direction (never reverse).
  if (
    (previousCarrier && distance(previous, newStart) < minSegmentMm) ||
    distance(newStart, newEnd) < minSegmentMm ||
    (nextCarrier && distance(newEnd, next) < minSegmentMm)
  )
    return null
  if (previousCarrier && !previous.curve && dot(sub(newStart, previous), sub(start, previous)) <= 0)
    return null
  if (nextCarrier && !end.curve && dot(sub(next, newEnd), sub(next, end)) <= 0) return null
  if (!edgeArc && dot(sub(newEnd, newStart), sub(end, start)) <= 0) return null
  // Arcs keep their centre and direction; a sweep past a half circle (or wrapped round) is refused.
  const arcThrough = (
    from: Point2,
    to: Point2,
    curve: SketchCurve | undefined,
    carrier: Carrier,
  ) => {
    if (curve?.kind !== 'arc' || carrier.kind !== 'circle') return curve
    const bulge = bulgeFromCenter(from, to, carrier.center, curve.bulge > 0 ? 1 : -1)
    if (bulge === null || Math.abs(bulge) > SKETCH_CURVE_LIMITS.maxAbsBulge) return null
    return { kind: 'arc', bulge } satisfies SketchCurve
  }
  const previousCurve = previousCarrier
    ? arcThrough(previous, newStart, previous.curve, previousCarrier)
    : previous.curve
  const edgeCurve = arcThrough(newStart, newEnd, start.curve, edgeCarrier)
  // An open chain's last vertex carries no segment (its curve, if any, is left as it is).
  const nextCurve = nextCarrier ? arcThrough(newEnd, next, end.curve, nextCarrier) : end.curve
  if (previousCurve === null || edgeCurve === null || nextCurve === null) return null
  const result = [...vertices]
  const place = (index: number, point: Point2, curve: SketchCurve | undefined) => {
    const { curve: _old, ...rest } = result[index]
    void _old
    result[index] = curve
      ? { ...rest, x: point.x, y: point.y, curve }
      : { ...rest, x: point.x, y: point.y }
  }
  if (previousCarrier && previous.curve) result[at.previous] = { ...previous, curve: previousCurve }
  place(at.start, newStart, edgeCurve)
  place(at.end, newEnd, nextCurve)
  return result
}

/**
 * The largest valid fraction in [0, 1] of an edit (`build(1)` is the full edit, `build(0)` the
 * unchanged loops) by bisection, `span` mm long at fraction 1.
 */
function clampEdit(
  build: (fraction: number) => SketchVertex[] | null,
  accept: (vertices: SketchVertex[]) => boolean,
  span: number,
): { fraction: number; vertices: SketchVertex[] | null } {
  const tryAt = (fraction: number) => {
    const vertices = build(fraction)
    return vertices && accept(vertices) ? vertices : null
  }
  const full = tryAt(1)
  if (full) return { fraction: 1, vertices: full }
  let low = 0,
    high = 1,
    best: SketchVertex[] | null = null
  for (let step = 0; step < CLAMP_MAX_STEPS && (high - low) * span > CLAMP_RESOLUTION_MM; step++) {
    const middle = (low + high) / 2
    const vertices = tryAt(middle)
    if (vertices) {
      low = middle
      best = vertices
    } else high = middle
  }
  return { fraction: low, vertices: best }
}

/** Whether edited vertices wind as `original` does (counterclockwise or clockwise); an open chain has no winding. */
function windingKeeper(
  original: readonly SketchVertex[],
  open = false,
): (vertices: SketchVertex[]) => boolean {
  if (open) return () => true
  const sign = Math.sign(loopSignedArea(original))
  return (vertices) => Math.sign(loopSignedArea(vertices)) === sign
}

function editResult(
  loops: readonly SketchLoop[],
  loop: number,
  vertices: SketchVertex[] | null,
): SketchLoop[] {
  return loops.map((l, index) => ({
    ...l,
    vertices: index === loop && vertices ? vertices : [...l.vertices],
  }))
}

/**
 * Moves edge `edge` of loop `loop` parallel by `distanceMm` along its left normal
 * (start→end rotated +90°), each neighbour keeping its carrier (a line its direction through its
 * far vertex, an arc its centre and radius); an arc edge changes its radius about its centre
 * (EG3, EG4). Vertex ids and every other vertex are kept. Clamps to the last valid offset; an edge
 * whose grip is disabled (`edgeGripState`) does not move. In an open chain (`options.open`) an end
 * edge's free end moves with the edge, along its normal.
 */
export function offsetLoopEdge(
  loops: readonly SketchLoop[],
  loop: number,
  edge: number,
  distanceMm: number,
  options?: LoopEditOptions,
): LoopEditResult {
  if (!Number.isFinite(distanceMm)) throw new Error('A finite edge offset is required.')
  const open = options?.open ?? false
  if (distanceMm === 0 || edgeGripState(loops, loop, edge, open).kind !== 'ok')
    return { loops: editResult(loops, loop, null), applied: 0, clamped: distanceMm !== 0 }
  const minSegmentMm = options?.minSegmentMm ?? EDGE_GRIP_MIN_SEGMENT_MM
  const valid = options?.valid ?? sketchLoopEditCheck(loops)
  const keepsWinding = windingKeeper(loops[loop].vertices, open)
  const vertices = loops[loop].vertices
  const { fraction, vertices: moved } = clampEdit(
    (f) => offsetEdgeVertices(vertices, edge, f * distanceMm, minSegmentMm, open),
    (candidate) => keepsWinding(candidate) && valid(editResult(loops, loop, candidate)),
    Math.abs(distanceMm),
  )
  return {
    loops: editResult(loops, loop, moved),
    applied: moved ? fraction * distanceMm : 0,
    clamped: fraction < 1,
  }
}

/** Moves vertex `vertex` of loop `loop` to `point` (arc bulges kept), clamped to the last valid point. */
export function moveLoopVertex(
  loops: readonly SketchLoop[],
  loop: number,
  vertex: number,
  point: Point2,
  options?: LoopEditOptions,
): LoopEditResult {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y))
    throw new Error('A finite vertex point is required.')
  const vertices = loops[loop]?.vertices
  if (!vertices || !Number.isInteger(vertex) || vertex < 0 || vertex >= vertices.length)
    throw new Error('Select a vertex of the outline.')
  const old = vertices[vertex]
  const span = distance(old, point)
  if (span === 0)
    return { loops: editResult(loops, loop, null), applied: { x: old.x, y: old.y }, clamped: false }
  const minSegmentMm = options?.minSegmentMm ?? EDGE_GRIP_MIN_SEGMENT_MM
  const valid = options?.valid ?? sketchLoopEditCheck(loops)
  const open = options?.open ?? false
  const keepsWinding = windingKeeper(loops[loop].vertices, open)
  const count = vertices.length
  // An open chain's ends have one neighbour.
  const near = (other: number) =>
    !open || (other >= 0 && other < count)
      ? (p: Point2) => distance(p, vertices[(other + count) % count]) < minSegmentMm
      : () => false
  const at = (fraction: number): Point2 =>
    fraction === 1 ? { x: point.x, y: point.y } : addScaled(old, sub(point, old), fraction)
  const { fraction, vertices: moved } = clampEdit(
    (f) => {
      const p = at(f)
      if (near(vertex - 1)(p) || near(vertex + 1)(p)) return null
      const result = [...vertices]
      result[vertex] = { ...old, x: p.x, y: p.y }
      return result
    },
    (candidate) => keepsWinding(candidate) && valid(editResult(loops, loop, candidate)),
    span,
  )
  const applied = moved ? at(fraction) : { x: old.x, y: old.y }
  return { loops: editResult(loops, loop, moved), applied, clamped: fraction < 1 }
}
