/**
 * Grip editing of sketch chains: vertex drag with drawing snapping, midpoint grips that insert a
 * vertex, and deletion of a selected vertex or segment. Produces proposed chain changes through the
 * immutable geometry operations; the consumer turns them into its own commands.
 *
 * Curved segments (sketch curves): the grip in the middle of a curve sits on the curve
 * (`sketchSegmentGrip`). Dragging it bends the curve and keeps its ends: an arc passes through the
 * dragged point (bulge clamped to a half circle; on the chord it turns straight), a half-ellipse
 * takes the point's distance from the chord as its second semi-axis. A circle (a closed chain of
 * two arcs of one bulge ±1) has one radius grip instead, which scales both vertices about the
 * center. A click on a curve's grip only selects the curve; Insert vertex is the `insert-vertex`
 * event (the context menu; refused on a half-ellipse with `segmentSplitRefusal`'s message). Hits
 * and marquees measure to the curve.
 *
 * Splines (`./spline-edit.ts`): a selected spline segment has a grip on each interior fit point
 * (`fit-point` hits, offered for the segments named in `hitSketchGrip`'s `fitPoints`); dragging one
 * refits the spline live. A drag of the middle grip of a spline inserts a fit point there and moves
 * it (`fit`); a click only selects the spline. Insert and Delete fit point (the context menu) are
 * the `insert-fit-point` and `delete-fit-point` events. Fit-point edits keep every vertex and its
 * id, so they report as `move-vertex` (the chain's geometry replaced).
 *
 * A press on a selected segment or on a move grip drags the whole selection (`translate`): every
 * selected vertex and both ends of every selected segment move by the pointer offset, and segments
 * with one moved end stretch, so connected lines stay joined (as the session's Move tool, without a
 * base point). An end of another chain lying on a moved vertex (a line drawn separately and joined
 * there) moves too. One straight line alone moves along its normal by default, and its joined lines
 * keep their directions (`./normal-move.ts`, SMG9).
 *
 * Sketch mode grips: a press becomes a drag after `sketchDragStartPx` from the press, and the item
 * moves by the pointer's travel, so a press beside a grip never moves it (SMG8). With `follow`, a
 * click on a node or a move grip leaves it following the free pointer until `place` or `escape`
 * (SMG6). `drag.move` carries the axis and the typed values of such a move.
 */
import { add, cross, distance, midpoint, sub, turn, type Point2 } from '../../geometry/vec2'
import {
  INTERACTION_DEFAULTS,
  NUMERIC_TOLERANCE_MM as EPS,
  SKETCH_CURVE_LIMITS,
} from '../../config/editor-policy'
import {
  arcGeometry,
  bulgeThroughPoint,
  type ChainSegment,
  chainSegments,
  closestPointOnCurve,
  curveMidpoint,
  deleteSegment,
  deleteVertex,
  flattenCurve,
  insertVertex,
  moveVertexWithCleanup,
  projectPointOnSegment,
  segmentSplitRefusal,
  SketchEditError,
  type SketchChain,
  type SketchCurve,
} from '../../geometry/sketch'
import {
  inferSketchPoint,
  EMPTY_SNAP_HOLD,
  type SketchPointInference,
  type SketchSnapHold,
} from './sketch-inference'
import { carriedSnapSettings, resolveSnapSettings } from '../snap/settings'
import { SKETCH_SESSION_POLICY } from '../actions/session-modify-policy'
import { axisLockedDestination, typedDestination } from '../actions/tools/move-destination'
import { translation } from '../actions/transform'
import { affectedVertices, transformAffected } from './modify-tools/selection'
import type { SnapSketchPointer } from './chain-tool'
import { chainSnapTargets, mergeSnapTargets } from './targets'
import { hasTyped, type SketchToolEnv, type SketchTypedValues } from './tool-types'
import type { SketchGripMove, SketchMoveAxis, SketchMoveGrip } from './grip-move'
import { awayFromGrip, sameGripSample, snapAlong, stillTargets } from './grip-snap'
import { applyNormalMove, normalMovePlan } from './normal-move'
import {
  deleteSplineFitPoint,
  insertSplineFitPoint,
  moveSplineFitPoint,
  nearestSplineFitPoint,
  splineFitPointGrips,
  splineSegmentOf,
} from './spline-edit'

export type SketchGripHit =
  | { kind: 'vertex'; chainId: string; vertexId: string; point: Point2 }
  | { kind: 'midpoint'; chainId: string; startVertexId: string; point: Point2 }
  | { kind: 'segment'; chainId: string; startVertexId: string; point: Point2 }
  /** The move grip of a selected line (`sketchMoveGrips`, SMG2). */
  | { kind: 'move'; chainId: string; startVertexId: string; point: Point2 }
  /** Interior fit point `index` of the spline segment starting at `startVertexId` (SPL10). */
  | { kind: 'fit-point'; chainId: string; startVertexId: string; index: number; point: Point2 }

export type SketchSelection =
  | { kind: 'vertex'; chainId: string; vertexId: string }
  | { kind: 'segment'; chainId: string; startVertexId: string }

/** How a pick combines with the current selection (`pickModifier`, the selection keys, UP1). */
export type SketchSelectionModifier = 'replace' | 'add' | 'remove' | 'toggle'

const selectionKey = (item: SketchSelection) =>
  item.kind === 'vertex'
    ? `v:${item.chainId}:${item.vertexId}`
    : `s:${item.chainId}:${item.startVertexId}`

/** Whether `item` is part of `selection`. */
export function sketchSelectionHas(
  selection: readonly SketchSelection[],
  item: SketchSelection,
): boolean {
  const key = selectionKey(item)
  return selection.some((other) => selectionKey(other) === key)
}

/** The one selected item, or null when nothing or several items are selected. */
export function singleSketchSelection(
  selection: readonly SketchSelection[],
): SketchSelection | null {
  return selection.length === 1 ? selection[0] : null
}

/** Combines a pick (one item or a marquee result) with the current selection. */
export function mergeSketchSelection(
  current: readonly SketchSelection[],
  picked: readonly SketchSelection[],
  modifier: SketchSelectionModifier = 'replace',
): SketchSelection[] {
  const unique = picked.filter(
    (item, index) =>
      picked.findIndex((other) => selectionKey(other) === selectionKey(item)) === index,
  )
  if (modifier === 'replace') return unique
  if (modifier === 'add')
    return [...current, ...unique.filter((item) => !sketchSelectionHas(current, item))]
  if (modifier === 'remove') return current.filter((item) => !sketchSelectionHas(unique, item))
  const remove = new Set(
    unique.filter((item) => sketchSelectionHas(current, item)).map(selectionKey),
  )
  return [
    ...current.filter((item) => !remove.has(selectionKey(item))),
    ...unique.filter((item) => !sketchSelectionHas(current, item)),
  ]
}

/**
 * What the grip in the middle of a segment does: `insert` (straight, the rebar tie editor only: a
 * press inserts a vertex and drags it), `bend` (a curve: drag bends it), `radius` (a circle's one
 * radius grip: drag scales the circle about its center), `fit` (a spline: a drag inserts a fit point
 * there and moves it).
 */
type SketchSegmentGripKind = 'insert' | 'bend' | 'radius' | 'fit'

/** A segment's middle grip: where it is drawn and hit, and what it does. */
export interface SketchSegmentGrip {
  point: Point2
  kind: SketchSegmentGripKind
}

/** Tolerance on a circle's bulges (two arcs of bulge 1, or both −1). */
const CIRCLE_BULGE_TOLERANCE = 1e-9

/**
 * The circle a chain is (a closed chain of two vertices whose segments are arcs of the same bulge
 * ±1): its center and radius; null for any other chain.
 */
export function sketchCircle(
  chain: Pick<SketchChain, 'vertices' | 'closed'>,
): { center: Point2; radius: number } | null {
  if (!chain.closed || chain.vertices.length !== 2) return null
  const [a, b] = chain.vertices
  if (a.curve?.kind !== 'arc' || b.curve?.kind !== 'arc') return null
  const bulge = a.curve.bulge
  if (
    Math.abs(Math.abs(bulge) - 1) > CIRCLE_BULGE_TOLERANCE ||
    Math.abs(bulge - b.curve.bulge) > CIRCLE_BULGE_TOLERANCE
  )
    return null
  const geometry = arcGeometry(a, b, bulge)
  return geometry ? { center: geometry.center, radius: geometry.radius } : null
}

/**
 * The middle grip of `segment` of `chain`: a straight segment's midpoint (`insert`), a curve's
 * midpoint on the curve (`bend`), and on a circle the radius grip at the middle of its first arc
 * (`radius`; the second arc has none: null).
 */
export function sketchSegmentGrip(
  chain: Pick<SketchChain, 'vertices' | 'closed'>,
  segment: ChainSegment,
): SketchSegmentGrip | null {
  if (!segment.curve) return { point: midpoint(segment.start, segment.end), kind: 'insert' }
  const point = curveMidpoint(segment)
  if (segment.curve.kind === 'spline') return { point, kind: 'fit' }
  if (sketchCircle(chain)) return segment.index === 0 ? { point, kind: 'radius' } : null
  return { point, kind: 'bend' }
}

/**
 * The base point of a line's move grip (SMG2, SMG4): the middle of a straight line, of a curve's
 * chord (a spline: of the line between its ends), and a circle's center.
 */
export const sketchMoveBase = (
  chain: Pick<SketchChain, 'vertices' | 'closed'>,
  segment: ChainSegment,
): Point2 => sketchCircle(chain)?.center ?? midpoint(segment.start, segment.end)

/** The distance from `point` to a segment: to the curve when it is curved. */
function sketchSegmentDistance(
  segment: ChainSegment,
  point: Point2,
): {
  point: Point2
  distance: number
} {
  if (!segment.curve) return projectPointOnSegment(point, segment.start, segment.end)
  const closest = closestPointOnCurve(segment, point)
  return { point: closest.point, distance: closest.distance }
}

/**
 * The chain with the curve starting at `startVertexId` bent through `point`, its ends kept: an arc
 * through the point (|bulge| at most a half circle; straight when the point is on the chord), a
 * half-ellipse with the point's distance from the chord as its second semi-axis (within the ratio
 * limits) on the point's side. Unchanged for a straight segment and a spline (its fit points
 * reshape it, `moveSplineFitPoint`).
 */
export function bendSketchSegment<T extends SketchChain>(
  chain: T,
  startVertexId: string,
  point: Point2,
): T {
  const segment = chainSegments(chain).find((entry) => entry.startVertexId === startVertexId)
  const curve = segment?.curve
  if (!segment || !curve || curve.kind === 'spline') return chain
  let next: SketchCurve | undefined
  if (curve.kind === 'arc') {
    const bulge = bulgeThroughPoint(segment.start, segment.end, point)
    next =
      bulge && Number.isFinite(bulge) && Math.abs(bulge) > 1e-9
        ? {
            kind: 'arc',
            bulge: Math.sign(bulge) * Math.min(Math.abs(bulge), SKETCH_CURVE_LIMITS.maxAbsBulge),
          }
        : undefined
  } else {
    const chord = sub(segment.end, segment.start)
    const size = distance(segment.end, segment.start)
    const offset = cross(chord, sub(point, segment.start)) / size
    const ratio = Math.min(
      SKETCH_CURVE_LIMITS.maxRatio,
      Math.max(SKETCH_CURVE_LIMITS.minRatio, Math.abs(offset) / (size / 2)),
    )
    // Side 1 bulges to the right of start → end (a negative cross product).
    next = { kind: 'half-ellipse', ratio, side: offset < 0 ? 1 : offset > 0 ? -1 : curve.side }
  }
  return {
    ...chain,
    vertices: chain.vertices.map((vertex) => {
      if (vertex.id !== startVertexId) return vertex
      const { curve: _old, ...rest } = vertex
      return next ? { ...rest, curve: next } : rest
    }),
  }
}

/** A circle chain scaled about its center so its radius reaches `point` (unchanged when not one). */
export function resizeSketchCircle<T extends SketchChain>(chain: T, point: Point2): T {
  const circle = sketchCircle(chain)
  if (!circle) return chain
  const radius = Math.max(distance(point, circle.center), EPS * 10)
  const scale = radius / circle.radius
  return {
    ...chain,
    vertices: chain.vertices.map((vertex) => ({
      ...vertex,
      x: circle.center.x + (vertex.x - circle.center.x) * scale,
      y: circle.center.y + (vertex.y - circle.center.y) * scale,
    })),
  }
}

/** A screen rectangle in canvas pixels; `crossing` when it was dragged right to left. */
export interface SketchSelectionRect {
  left: number
  right: number
  top: number
  bottom: number
  crossing: boolean
}

/**
 * Session items inside a screen rectangle (marquee selection inside an edit session). Window
 * (left to right): vertices inside and segments with both ends inside. Crossing (right to left):
 * vertices inside and every segment that touches the rectangle. `project` maps a sketch point to
 * canvas pixels.
 */
export function sketchItemsInRect(
  chains: readonly SketchChain[],
  project: (point: Point2) => Point2,
  rect: SketchSelectionRect,
): SketchSelection[] {
  const inside = (p: Point2) =>
    p.x >= rect.left && p.x <= rect.right && p.y >= rect.top && p.y <= rect.bottom
  const corners: Point2[] = [
    { x: rect.left, y: rect.top },
    { x: rect.right, y: rect.top },
    { x: rect.right, y: rect.bottom },
    { x: rect.left, y: rect.bottom },
  ]
  const segmentsCross = (a: Point2, b: Point2, c: Point2, d: Point2) =>
    turn(a, b, c) * turn(a, b, d) <= 0 && turn(c, d, a) * turn(c, d, b) <= 0
  const touches = (a: Point2, b: Point2) =>
    inside(a) ||
    inside(b) ||
    corners.some((corner, i) => segmentsCross(a, b, corner, corners[(i + 1) % 4]))
  const result: SketchSelection[] = []
  for (const chain of chains) {
    const screen = new Map(chain.vertices.map((v) => [v.id, project(v)]))
    for (const vertex of chain.vertices)
      if (inside(screen.get(vertex.id)!))
        result.push({ kind: 'vertex', chainId: chain.id, vertexId: vertex.id })
    for (const segment of chainSegments(chain)) {
      // A curve is taken along its flattened pieces (window: all inside; crossing: any touches).
      const points = [segment.start, ...flattenCurve(segment)].map(project)
      const pieces = points.slice(1).map((point, index) => [points[index], point] as const)
      if (
        rect.crossing
          ? pieces.some(([a, b]) => touches(a, b))
          : points.every((point) => inside(point))
      )
        result.push({ kind: 'segment', chainId: chain.id, startVertexId: segment.startVertexId })
    }
  }
  return result
}

/**
 * Grip/segment under the cursor: vertices first, then move grips, fit points and the curves' middle
 * grips, then segments (nearest wins). A straight line's middle is a grip only with `insertGrips`.
 * The chains in `lines` (a revolve's axis, a floor's slope arrow) stay one straight line: their
 * middle is no grip, so a click there picks the segment. `fitPoints`: the segments
 * whose fit-point grips show (the selected spline segments, SPL10); absent: none.
 */
export function hitSketchGrip(
  chains: readonly SketchChain[],
  point: Point2,
  radiusMm: number,
  options: {
    midpoints?: boolean
    segments?: boolean
    lines?: readonly string[]
    fitPoints?: readonly SketchSelection[]
    /** The move grips shown now (`sketchMoveGrips`): hit as `move`, before the other line grips. */
    moveGrips?: readonly SketchMoveGrip[]
    /**
     * A straight line's middle inserts a vertex on a press (the rebar tie editor only; a sketch
     * session inserts from the context menu). Default false.
     */
    insertGrips?: boolean
  } = {},
): SketchGripHit | null {
  let best: { hit: SketchGripHit; rank: number; distance: number } | null = null
  const consider = (hit: SketchGripHit, rank: number, distance: number) => {
    if (distance > radiusMm) return
    if (!best || rank < best.rank || (rank === best.rank && distance < best.distance))
      best = { hit, rank, distance }
  }
  for (const grip of options.moveGrips ?? [])
    consider(
      {
        kind: 'move',
        chainId: grip.chainId,
        startVertexId: grip.startVertexId,
        point: grip.point,
      },
      1,
      distance(point, grip.point),
    )
  for (const chain of chains) {
    for (const vertex of chain.vertices)
      consider(
        {
          kind: 'vertex',
          chainId: chain.id,
          vertexId: vertex.id,
          point: { x: vertex.x, y: vertex.y },
        },
        0,
        distance(point, vertex),
      )
    for (const segment of chainSegments(chain)) {
      if (
        segment.curve?.kind === 'spline' &&
        options.fitPoints?.some(
          (item) =>
            item.kind === 'segment' &&
            item.chainId === chain.id &&
            item.startVertexId === segment.startVertexId,
        )
      )
        splineFitPointGrips(segment).forEach((grip, index) =>
          consider(
            {
              kind: 'fit-point',
              chainId: chain.id,
              startVertexId: segment.startVertexId,
              index,
              point: grip,
            },
            1,
            distance(point, grip),
          ),
        )
      const grip =
        options.midpoints !== false && !options.lines?.includes(chain.id)
          ? sketchSegmentGrip(chain, segment)
          : null
      if (grip && (grip.kind !== 'insert' || options.insertGrips))
        consider(
          {
            kind: 'midpoint',
            chainId: chain.id,
            startVertexId: segment.startVertexId,
            point: grip.point,
          },
          1,
          distance(point, grip.point),
        )
      if (options.segments !== false) {
        const projection = sketchSegmentDistance(segment, point)
        consider(
          {
            kind: 'segment',
            chainId: chain.id,
            startVertexId: segment.startVertexId,
            point: projection.point,
          },
          2,
          projection.distance,
        )
      }
    }
  }
  return (best as { hit: SketchGripHit } | null)?.hit ?? null
}

/** A proposed change: replace `before` chains (by ID) with `after` chains in `chains`. */
export interface SketchChainEdit {
  /** `delete-selection`: several selected vertices and segments deleted together. */
  kind:
    | 'move-vertex'
    | 'move-selection'
    | 'insert-vertex'
    | 'delete-vertex'
    | 'delete-segment'
    | 'delete-selection'
  /** Affected original chains. */
  before: SketchChain[]
  /** Replacements: one chain, two after an open split, or none when a chain is removed. */
  after: SketchChain[]
  /** The full proposed chain list. */
  chains: SketchChain[]
}

export interface GripEditState {
  /** Selected vertices and segments, in pick order (empty: nothing selected). */
  selection: readonly SketchSelection[]
  /**
   * The selected sketch dimension of a session (its id), or null. A dimension is selected alone:
   * selecting one clears `selection`, and selecting a vertex or segment clears it. It is a field of
   * its own and no `SketchSelection` kind, because the modify tools act on the items of
   * `selection`, which are all geometry.
   */
  dimensionId: string | null
  drag: {
    chainId: string
    vertexId: string
    /** Chains at drag start; Escape restores them. */
    original: SketchChain[]
    /** Chains with the inserted vertex for midpoint drags. */
    base: SketchChain[]
    inserted: boolean
    origin: Point2
    /** Where the pointer pressed: the drag distance counts from here (SMG8). */
    press?: Point2
    moved: boolean
    /** Screen travel from the press that starts the drag, px (default `sketchDragStartPx`). */
    dragPx?: number
    /** The last pointer sample, so an axis or a typed value recomputes the move. */
    pointer?: SnapSketchPointer
    /** Where the move has taken `origin` (typed values, the axis and its limits applied). */
    to?: Point2
    /** A release without a drag leaves the grip following (`GripEditEvent` `down`, `follow`). */
    follow?: boolean
    /** Pressed on a line's body: a click selects that line alone. */
    body?: boolean
    /** The move of a line, a node or several items (SMG6, SMG9); absent: another grip's drag. */
    move?: SketchGripMove
    /** A click released the grip: it follows the free pointer until `place` or `escape`. */
    following?: boolean
    hold: SketchSnapHold
    /**
     * A curve's grip (`bend`) or a circle's radius grip (`radius`): the drag reshapes the segment
     * starting at `vertexId` (bend) or the whole circle, and keeps its vertices' ids. `fit`: the
     * drag moves interior fit point `fitIndex` of the spline starting at `vertexId` (SPL10).
     */
    shape?: 'bend' | 'radius' | 'fit'
    /** `fit` drags only: the dragged fit point's index among the spline's interior fit points. */
    fitIndex?: number
    /**
     * A drag of the selection from a press on one of its segments (`vertexId` is that segment's
     * start): chain id → the vertex ids that move with it (`affectedVertices`).
     */
    translate?: ReadonlyMap<string, ReadonlySet<string>>
  } | null
  /** Live proposal while dragging. */
  preview: SketchChain[] | null
  inference: SketchPointInference | null
  error: string
}

export type GripEditEvent =
  | {
      type: 'down'
      hit: SketchGripHit
      pointer: SnapSketchPointer
      /** Add or toggle: the press changes the selection and never starts a drag. */
      modifier?: SketchSelectionModifier
      /** The consumer runs click-to-move: a release without a drag on a node or move grip follows. */
      follow?: boolean
      /**
       * Screen travel that makes the press a drag, px (default `sketchDragStartPx`); a host passes
       * `dragThresholdPx(pointerType, …)`, since a finger needs more and the machine cannot tell.
       */
      dragPx?: number
      /** The move's starting axis instead of its default, when offered (SMG10). */
      axis?: SketchMoveAxis
    }
  | { type: 'move'; pointer: SnapSketchPointer }
  | { type: 'up'; pointer?: SnapSketchPointer }
  /** Places a following grip at the pointer, or at its last point or typed values without one. */
  | { type: 'place'; pointer?: SnapSketchPointer }
  /** The axis chip and its keys (SMG10); an option not offered changes nothing. */
  | { type: 'axis'; axis: SketchMoveAxis }
  /** Typed values of the move under way; `place`: Enter, placing it. */
  | { type: 'type'; values: SketchTypedValues; place?: boolean }
  /** Insert vertex (the context menu): on the line at `startVertexId`, nearest `point`. */
  | {
      type: 'insert-vertex'
      chainId: string
      startVertexId: string
      point: Point2
    }
  | { type: 'escape' }
  | { type: 'delete' }
  | {
      type: 'select'
      selection: readonly SketchSelection[]
      modifier?: SketchSelectionModifier
    }
  /** Selects one sketch dimension of the session (null: none); the geometry selection clears. */
  | { type: 'select-dimension'; id: string | null }
  /** Insert fit point (SPL10): on the spline at `startVertexId`, at the curve point nearest `point`. */
  | { type: 'insert-fit-point'; chainId: string; startVertexId: string; point: Point2 }
  /** Delete fit point (SPL10): the spline's interior fit point nearest `point`. */
  | { type: 'delete-fit-point'; chainId: string; startVertexId: string; point: Point2 }

export interface GripEditStep {
  state: GripEditState
  edit?: SketchChainEdit
}

export function initialGripEdit(): GripEditState {
  return {
    selection: [],
    dimensionId: null,
    drag: null,
    preview: null,
    inference: null,
    error: '',
  }
}

const replace = (chains: readonly SketchChain[], id: string, after: SketchChain[]) =>
  chains.flatMap((chain) => (chain.id === id ? after : [chain]))

type GripDrag = NonNullable<GripEditState['drag']>

/** The snapped point of a curve or radius grip drag (no drawing start: points and edges attract). */
function shapePoint(drag: GripDrag, pointer: SnapSketchPointer): SketchPointInference {
  return inferSketchPoint({
    input: pointer.input,
    mmPerPixel: pointer.mmPerPixel,
    targets: gripTargets(drag, pointer, 'shape'),
    hold: drag.hold,
    acquired: pointer.acquired,
    settings: carriedSnapSettings('sketch', pointer),
  })
}

/**
 * `affected` with every vertex that coincides with an affected one added, in any chain: lines
 * drawn separately and joined end to end stay joined when one of them is dragged.
 */
function withJoinedVertices(
  chains: readonly SketchChain[],
  affected: ReadonlyMap<string, ReadonlySet<string>>,
): Map<string, Set<string>> {
  const moving = chains.flatMap((chain) => {
    const ids = affected.get(chain.id)
    return ids ? chain.vertices.filter((v) => ids.has(v.id)) : []
  })
  const result = new Map<string, Set<string>>()
  for (const chain of chains) {
    const ids = new Set(affected.get(chain.id))
    for (const vertex of chain.vertices)
      if (moving.some((v) => distance(v, vertex) <= EPS)) ids.add(vertex.id)
    if (ids.size) result.set(chain.id, ids)
  }
  return result
}

/**
 * What a move snaps to: the pointer's targets and the sketch's own chains, whose points line up
 * anywhere on screen (SMG11), without anything that moves with it. An own point the host says is
 * off screen (`ownInView`) still attracts but sends no lines.
 */
function moveTargets(drag: GripDrag, pointer: SnapSketchPointer) {
  const moving = drag.translate ?? new Map([[drag.chainId, new Set([drag.vertexId])] as const])
  const own = mergeSnapTargets(
    ...drag.base.map((chain) =>
      chainSnapTargets([chain], {
        prefix: 'edit',
        excludeVertexIds: moving.get(chain.id),
        pickable: false,
        reach: 'view',
      }),
    ),
  )
  const { ownInView } = pointer
  const points = ownInView
    ? own.points.map((target) =>
        target.align && !ownInView(target.point) ? { ...target, align: false } : target,
      )
    : own.points
  return stillTargets(mergeSnapTargets(pointer.targets, { ...own, points }), drag.base, moving)
}

type GripSnapMode = 'free' | 'axis' | 'shape'
type TargetSet = SnapSketchPointer['targets']
const dragTargets = new WeakMap<
  GripDrag['base'],
  {
    mode: GripSnapMode
    source: TargetSet
    filtered: TargetSet
    origin: Point2
    translate: GripDrag['translate']
  }
>()

/**
 * Every press owns a fresh immutable base. Cache the static exclusions only;
 * camera scope and nearby queries are evaluated on every move. A custom
 * visibility test can depend on mutable view state, so bypass it here.
 */
function gripTargets(drag: GripDrag, pointer: SnapSketchPointer, mode: GripSnapMode) {
  const { targets: source } = pointer
  const cacheable = !pointer.ownInView && !source.acceptsPoint
  const known = cacheable && dragTargets.get(drag.base)
  if (
    known &&
    known.mode === mode &&
    known.origin === drag.origin &&
    known.translate === drag.translate &&
    known.source.points === source.points &&
    known.source.segments === source.segments &&
    known.source.nearby === source.nearby &&
    known.source.weightBandMm === source.weightBandMm
  ) {
    const { view: previous, ...targets } = known.filtered
    return previous === source.view
      ? known.filtered
      : source.view
        ? { ...targets, view: source.view }
        : targets
  }
  const merged = mode === 'shape' ? source : moveTargets(drag, pointer)
  const filtered = mode === 'axis' ? merged : awayFromGrip(merged, drag.origin)
  if (cacheable)
    dragTargets.set(drag.base, {
      mode,
      source,
      filtered,
      origin: drag.origin,
      translate: drag.translate,
    })
  return filtered
}

/** The snapped point of a free selection drag: Move's snap settings from the pressed point. */
function translatePoint(drag: GripDrag, pointer: SnapSketchPointer): SketchPointInference {
  return inferSketchPoint({
    input: pointer.input,
    mmPerPixel: pointer.mmPerPixel,
    start: drag.origin,
    targets: gripTargets(drag, pointer, 'free'),
    hold: drag.hold,
    acquired: pointer.acquired,
    settings: carriedSnapSettings('move', pointer) ?? resolveSnapSettings('move'),
  })
}

/**
 * The chains a curve, radius or fit-point grip drag proposes for the point `at`. Throws
 * `SketchEditError` when a fit point would refit onto a neighbor.
 */
function reshaped(drag: GripDrag, at: Point2): SketchChain[] {
  return drag.base.map((chain) =>
    chain.id !== drag.chainId
      ? chain
      : drag.shape === 'radius'
        ? resizeSketchCircle(chain, at)
        : drag.shape === 'fit'
          ? moveSplineFitPoint(chain, drag.vertexId, drag.fitIndex ?? 0, at)
          : bendSketchSegment(chain, drag.vertexId, at),
  )
}

/** The snapped point of a free vertex drag, from its neighbor. */
function dragPoint(drag: GripDrag, pointer: SnapSketchPointer): SketchPointInference {
  const chain = drag.base.find((c) => c.id === drag.chainId)!
  const index = chain.vertices.findIndex((v) => v.id === drag.vertexId)
  const count = chain.vertices.length
  const neighbor =
    index > 0
      ? chain.vertices[index - 1]
      : chain.closed
        ? chain.vertices[count - 1]
        : chain.vertices[1]
  const beyond =
    index > 0
      ? index > 1
        ? chain.vertices[index - 2]
        : chain.closed
          ? chain.vertices[count - 1]
          : null
      : null
  return inferSketchPoint({
    input: pointer.input,
    mmPerPixel: pointer.mmPerPixel,
    start: neighbor ?? null,
    previousSegment:
      neighbor && beyond && beyond.id !== drag.vertexId ? { start: beyond, end: neighbor } : null,
    targets: gripTargets(drag, pointer, 'free'),
    hold: drag.hold,
    acquired: pointer.acquired,
    settings: carriedSnapSettings('sketch', pointer),
  })
}

const AXIS_DIRECTIONS = { x: { x: 1, y: 0 }, y: { x: 0, y: 1 } } as const
const FREE_AXES: readonly SketchMoveAxis[] = ['xy', 'x', 'y']

/** A typed distance the joined lines cannot give (SMG9). */
export const NORMAL_MOVE_TOO_FAR_MESSAGE =
  'A joined line would disappear at this distance. Enter a shorter one, or move it in XY.'

/** The move a press on a node, a line or a move grip carries (SMG9, SMG10). */
function startMove(
  chains: readonly SketchChain[],
  selection: readonly SketchSelection[],
  node: boolean,
  axis: SketchMoveAxis | undefined,
): SketchGripMove {
  const only = singleSketchSelection(selection)
  const chain = only && chains.find((entry) => entry.id === only.chainId)
  const straight =
    !node &&
    only?.kind === 'segment' &&
    chain &&
    chainSegments(chain).some(
      (segment) => segment.startVertexId === only.startVertexId && !segment.curve,
    )
  if (!straight || only.kind !== 'segment')
    return {
      kind: node ? 'node' : 'items',
      axis: axis && axis !== 'normal' ? axis : 'xy',
      axes: FREE_AXES,
      typed: {},
    }
  const plan = normalMovePlan(chains, only.chainId, only.startVertexId)
  const disabled = 'disabled' in plan ? plan.disabled : undefined
  return {
    kind: 'line',
    axis: disabled && (axis ?? 'normal') === 'normal' ? 'xy' : (axis ?? 'normal'),
    axes: ['normal', ...FREE_AXES],
    ...(disabled ? { normalDisabled: disabled } : {}),
    typed: {},
  }
}

/** Where a move takes the pressed point, and the chains it proposes there. */
interface MoveResult {
  inference: SketchPointInference
  to: Point2
  preview: SketchChain[]
  error: string
}

/** The chains of `drag` with its items moved so that its origin lies at `to` (X, Y, XY). */
function movedChains(drag: GripDrag, to: Point2): SketchChain[] {
  if (to.x === drag.origin.x && to.y === drag.origin.y) return drag.base
  if (drag.translate)
    return transformAffected(drag.base, drag.translate, translation(sub(to, drag.origin)))
  const chain = drag.base.find((c) => c.id === drag.chainId)!
  return replace(drag.base, chain.id, [moveVertexWithCleanup(chain, drag.vertexId, to)])
}

/** A typed point is exact: no help lines, and the snap hold starts afresh (as Move). */
const typedInference = (inference: SketchPointInference, point: Point2): SketchPointInference => ({
  point,
  guides: [],
  targetKey: null,
  connection: false,
  provenance: 'none',
  glyph: null,
  hold: EMPTY_SNAP_HOLD,
  direction: inference.direction,
})

/** The move `drag.move` for a pointer sample whose input is already the item's (`carried`). */
function moveResult(drag: GripDrag, move: SketchGripMove, pointer: SnapSketchPointer): MoveResult {
  const { origin } = drag
  const held = hasTyped(move.typed)
  const { axis } = move
  let inference: SketchPointInference | undefined
  // Typed values are refused with a plain error (`TYPED_MOVE_REFUSALS`), edits with a sketch one.
  let refusal = ''
  const typed = (read: () => Point2): Point2 | null => {
    try {
      return read()
    } catch (error) {
      refusal = error instanceof Error ? error.message : String(error)
      return null
    }
  }
  const refused = (point: SketchPointInference): MoveResult => ({
    inference: typedInference(point, point.point),
    to: point.point,
    preview: drag.base,
    error: refusal,
  })
  if (axis === 'xy') {
    inference = drag.translate ? translatePoint(drag, pointer) : dragPoint(drag, pointer)
    if (held) {
      const { point } = inference
      const to = typed(() =>
        typedDestination(origin, point, point, move.typed, SKETCH_SESSION_POLICY),
      )
      if (!to) return refused(inference)
      inference = typedInference(inference, to)
    }
    return proposed(drag, inference)
  }
  const plan =
    axis === 'normal' ? normalMovePlan(drag.base, drag.chainId, drag.vertexId) : undefined
  if (plan && 'disabled' in plan)
    return {
      ...refused(typedInference(noInference(origin), origin)),
      error: plan.disabled,
    }
  const direction = axis === 'normal' ? plan!.normal : AXIS_DIRECTIONS[axis]
  const tool = drag.translate ? 'move' : 'sketch'
  const settings = carriedSnapSettings(tool, pointer) ?? resolveSnapSettings(tool)
  const snap = (on: boolean) =>
    snapAlong({
      origin,
      direction,
      line: axis === 'normal',
      pointer,
      targets: gripTargets(drag, pointer, 'axis'),
      settings: on ? settings : { ...settings, master: false },
      hold: drag.hold,
    })
  let snapped = snap(true)
  if (held && move.typed.lengthMm !== undefined) {
    const { value } = snapped
    // The sign of the live move; the distance as X and Y of the Move tool.
    const along = typed(() =>
      axisLockedDestination(
        { x: 0, y: 0 },
        { x: value, y: 0 },
        'x',
        { lengthMm: move.typed.lengthMm },
        SKETCH_SESSION_POLICY,
      ),
    )
    if (!along) return refused(snapped.inference)
    const to = {
      x: origin.x + direction.x * along.x,
      y: origin.y + direction.y * along.x,
    }
    snapped = {
      value: along.x,
      on: null,
      inference: typedInference(snapped.inference, to),
    }
    if (plan) {
      const result = applyNormalMove(drag.base, plan, along.x)
      if (result.clamped) {
        refusal = NORMAL_MOVE_TOO_FAR_MESSAGE
        return refused(snapped.inference)
      }
      return {
        inference: snapped.inference,
        to,
        preview: result.chains,
        error: '',
      }
    }
  }
  if (!plan) return proposed(drag, snapped.inference)
  let result = applyNormalMove(drag.base, plan, snapped.value, snapped.on)
  // A target past the limit of the joined lines is no target: the line stops at the limit.
  if (result.clamped && snapped.on) {
    snapped = snap(false)
    result = applyNormalMove(drag.base, plan, snapped.value)
  }
  const to = result.clamped
    ? {
        x: origin.x + direction.x * result.applied,
        y: origin.y + direction.y * result.applied,
      }
    : snapped.inference.point
  return {
    inference: { ...snapped.inference, point: to },
    to,
    preview: result.chains,
    error: '',
  }
}

const noInference = (point: Point2): SketchPointInference => ({
  point,
  guides: [],
  targetKey: null,
  connection: false,
  provenance: 'none',
  glyph: null,
  hold: EMPTY_SNAP_HOLD,
  direction: null,
})

/** `movedChains` at the inferred point; a collapse is reported and proposes nothing. */
function proposed(drag: GripDrag, inference: SketchPointInference): MoveResult {
  const to = inference.point
  try {
    return { inference, to, preview: movedChains(drag, to), error: '' }
  } catch (error) {
    if (!(error instanceof SketchEditError)) throw error
    return { inference, to, preview: drag.base, error: error.message }
  }
}

/** The drag carried to `pointer`: by the pointer's travel from the press, never by its offset. */
function carried(state: GripEditState, drag: GripDrag, pointer: SnapSketchPointer): GripEditState {
  const input = add(drag.origin, sub(pointer.input, drag.press ?? drag.origin))
  const sample = { ...pointer, input }
  const moved = { ...drag, moved: true, pointer }
  if (drag.move) {
    const { inference, to, preview, error } = moveResult(drag, drag.move, sample)
    return {
      ...state,
      drag: { ...moved, to, hold: inference.hold },
      inference,
      preview,
      error,
    }
  }
  const inference = drag.shape ? shapePoint(drag, sample) : dragPoint(drag, sample)
  const next = {
    ...state,
    drag: { ...moved, hold: inference.hold },
    inference,
  }
  try {
    return {
      ...next,
      preview: drag.shape ? reshaped(drag, inference.point) : movedChains(drag, inference.point),
      error: '',
    }
  } catch (error) {
    if (!(error instanceof SketchEditError)) throw error
    return { ...next, preview: drag.base, error: error.message }
  }
}

/** Ends the drag with its proposal as one edit; the selection stays. No change, no edit. */
function committed(state: GripEditState, drag: GripDrag): GripEditStep {
  const settled = { ...state, drag: null, preview: null, inference: null }
  const proposal = state.preview ?? (drag.inserted ? drag.base : null)
  if (!proposal || state.error) return { state: settled }
  const edited = (c: SketchChain) =>
    drag.translate ? drag.translate.has(c.id) : c.id === drag.chainId
  const before = drag.original.filter(edited)
  const after = proposal.filter(edited)
  if (JSON.stringify(before) === JSON.stringify(after)) return { state: settled }
  return {
    state: settled,
    edit: {
      kind: drag.translate
        ? 'move-selection'
        : drag.inserted && drag.shape !== 'fit'
          ? 'insert-vertex'
          : 'move-vertex',
      before,
      after,
      chains: proposal,
    },
  }
}

/**
 * Places a move under way (a click while following, Enter in the badge). A refused one stays under
 * way with its error, so the pointer or another value can still place it.
 */
function placed(state: GripEditState, pointer?: SnapSketchPointer): GripEditStep {
  const { drag } = state
  if (!drag || !(drag.following || drag.moved)) return { state }
  const current =
    pointer && !(drag.moved && sameGripSample(drag.pointer, pointer))
      ? carried(state, drag, pointer)
      : state
  return current.error ? { state: current } : committed(current, drag)
}

export function gripEditReducer(
  state: GripEditState,
  event: GripEditEvent,
  chains: readonly SketchChain[],
  env: SketchToolEnv,
): GripEditStep {
  switch (event.type) {
    case 'select':
      return {
        state: {
          ...initialGripEdit(),
          selection: mergeSketchSelection(state.selection, event.selection, event.modifier),
        },
      }
    case 'select-dimension':
      return { state: { ...initialGripEdit(), dimensionId: event.id } }
    case 'insert-fit-point':
    case 'delete-fit-point':
      return fitPointCommand(state, event, chains)
    case 'down': {
      // The next press of a following grip places it.
      if (state.drag?.following) return placed(state, event.pointer)
      const { hit } = event
      const chain = chains.find((c) => c.id === hit.chainId)
      if (!chain) return { state }
      const modifier = event.modifier ?? 'replace'
      const started = {
        press: { ...event.pointer.input },
        pointer: event.pointer,
        moved: false,
        hold: EMPTY_SNAP_HOLD,
        ...(event.dragPx === undefined ? {} : { dragPx: event.dragPx }),
      }
      // A plain press on a segment drags it: on a selected one the whole selection, on any other
      // that segment alone, selected. A release without a drag only selects it (`up`). The move
      // grip does the same from its base point; a release without a drag keeps the selection, and
      // with `follow` leaves the grip following the pointer (SMG6).
      if ((hit.kind === 'segment' || hit.kind === 'move') && modifier === 'replace') {
        const segment = chainSegments(chain).find(
          (entry) => entry.startVertexId === hit.startVertexId,
        )
        if (!segment) return { state }
        const pressed: SketchSelection = {
          kind: 'segment',
          chainId: hit.chainId,
          startVertexId: hit.startVertexId,
        }
        const selection = sketchSelectionHas(state.selection, pressed) ? state.selection : [pressed]
        return {
          state: {
            ...state,
            selection,
            dimensionId: null,
            drag: {
              chainId: chain.id,
              vertexId: hit.startVertexId,
              original: [...chains],
              base: [...chains],
              inserted: false,
              ...started,
              origin: hit.kind === 'move' ? sketchMoveBase(chain, segment) : { ...hit.point },
              ...(hit.kind === 'segment' ? { body: true } : event.follow ? { follow: true } : {}),
              move: startMove(chains, selection, false, event.axis),
              translate: withJoinedVertices(chains, affectedVertices(chains, selection)),
            },
            preview: null,
            inference: null,
            error: '',
          },
        }
      }
      // A fit point's grip drags it (SPL10); the segment stays selected.
      if (hit.kind === 'fit-point' && modifier === 'replace')
        return {
          state: {
            selection: [{ kind: 'segment', chainId: chain.id, startVertexId: hit.startVertexId }],
            dimensionId: null,
            drag: {
              chainId: chain.id,
              vertexId: hit.startVertexId,
              original: [...chains],
              base: [...chains],
              inserted: false,
              origin: { ...hit.point },
              ...started,
              shape: 'fit',
              fitIndex: hit.index,
            },
            preview: null,
            inference: null,
            error: '',
          },
        }
      if (
        hit.kind === 'segment' ||
        hit.kind === 'fit-point' ||
        hit.kind === 'move' ||
        (hit.kind === 'vertex' && modifier !== 'replace')
      ) {
        const picked: SketchSelection =
          hit.kind !== 'vertex'
            ? {
                kind: 'segment',
                chainId: hit.chainId,
                startVertexId: hit.startVertexId,
              }
            : { kind: 'vertex', chainId: hit.chainId, vertexId: hit.vertexId }
        return {
          state: {
            ...initialGripEdit(),
            selection: mergeSketchSelection(state.selection, [picked], modifier),
          },
        }
      }
      // A curve's grip bends it and a circle's radius grip scales it.
      const segmentGrip =
        hit.kind === 'midpoint'
          ? (() => {
              const segment = chainSegments(chain).find(
                (entry) => entry.startVertexId === hit.startVertexId,
              )
              return segment ? sketchSegmentGrip(chain, segment) : null
            })()
          : null
      // A drag of a spline's middle grip inserts a fit point there and moves it (SPL10).
      if (hit.kind === 'midpoint' && segmentGrip?.kind === 'fit') {
        let base: SketchChain[]
        try {
          base = replace(chains, chain.id, [
            insertSplineFitPoint(chain, hit.startVertexId, hit.point),
          ])
        } catch (error) {
          if (!(error instanceof SketchEditError)) throw error
          return { state: { ...state, error: error.message } }
        }
        const inserted = base.find((c) => c.id === chain.id)!
        const segment = splineSegmentOf(inserted, hit.startVertexId)
        return {
          state: {
            selection: [{ kind: 'segment', chainId: chain.id, startVertexId: hit.startVertexId }],
            dimensionId: null,
            drag: {
              chainId: chain.id,
              vertexId: hit.startVertexId,
              original: [...chains],
              base,
              inserted: true,
              origin: { ...hit.point },
              ...started,
              shape: 'fit',
              fitIndex: segment ? nearestSplineFitPoint(segment, hit.point) : 0,
            },
            preview: null,
            inference: null,
            error: '',
          },
        }
      }
      if (hit.kind === 'midpoint' && segmentGrip && segmentGrip.kind !== 'insert')
        return {
          state: {
            selection: [{ kind: 'segment', chainId: chain.id, startVertexId: hit.startVertexId }],
            dimensionId: null,
            drag: {
              chainId: chain.id,
              vertexId: hit.startVertexId,
              original: [...chains],
              base: [...chains],
              inserted: false,
              origin: { ...hit.point },
              ...started,
              shape: segmentGrip.kind as 'bend' | 'radius',
            },
            preview: null,
            inference: null,
            error: '',
          },
        }
      let base = [...chains],
        vertexId: string,
        inserted = false
      if (hit.kind === 'midpoint') {
        try {
          vertexId = env.newId()
          base = replace(chains, chain.id, [
            insertVertex(chain, hit.startVertexId, hit.point, vertexId),
          ])
          inserted = true
        } catch (error) {
          if (!(error instanceof SketchEditError)) throw error
          return { state: { ...state, error: error.message } }
        }
      } else vertexId = hit.vertexId
      return {
        state: {
          selection: [{ kind: 'vertex', chainId: chain.id, vertexId }],
          dimensionId: null,
          drag: {
            chainId: chain.id,
            vertexId,
            original: [...chains],
            base,
            inserted,
            origin: { ...hit.point },
            ...started,
            ...(inserted
              ? {}
              : {
                  ...(event.follow ? { follow: true } : {}),
                  move: startMove(chains, [], true, event.axis),
                }),
          },
          preview: inserted ? base : null,
          inference: null,
          error: '',
        },
      }
    }
    case 'move': {
      const { drag } = state
      if (!drag) return { state }
      const threshold =
        (drag.dragPx ?? INTERACTION_DEFAULTS.sketchDragStartPx) * event.pointer.mmPerPixel
      const moved =
        drag.moved ||
        drag.following ||
        distance(event.pointer.input, drag.press ?? drag.origin) > threshold
      return { state: moved ? carried(state, drag, event.pointer) : state }
    }
    case 'up': {
      const { drag } = state
      // The release of the click that left the grip following, or of the press that placed it.
      if (!drag || drag.following) return { state }
      const current =
        event.pointer && !(drag.moved && sameGripSample(drag.pointer, event.pointer))
          ? gripEditReducer(state, { type: 'move', pointer: event.pointer }, chains, env).state
          : state
      if (!current.drag?.moved) {
        if (drag.follow) return { state: { ...current, drag: { ...drag, following: true } } }
        const settled = {
          ...current,
          drag: null,
          preview: null,
          inference: null,
        }
        // A click on a selected line's body selects that line alone.
        if (drag.body)
          return {
            state: {
              ...settled,
              selection: [
                {
                  kind: 'segment',
                  chainId: drag.chainId,
                  startVertexId: drag.vertexId,
                },
              ],
            },
          }
        // Any other click only selects (`down` did); the insert grip keeps its vertex.
        if (!drag.inserted || drag.shape) return { state: settled }
      }
      return committed(current, drag)
    }
    case 'place':
      return placed(state, event.pointer)
    case 'axis': {
      const { drag } = state
      const move = drag?.move
      if (
        !drag ||
        !move ||
        move.axis === event.axis ||
        !move.axes.includes(event.axis) ||
        (event.axis === 'normal' && move.normalDisabled)
      )
        return { state }
      // Only a free move has a typed direction.
      const { angleDegrees, ...typed } = move.typed
      const next: GripDrag = {
        ...drag,
        hold: EMPTY_SNAP_HOLD,
        move: {
          ...move,
          axis: event.axis,
          typed: event.axis === 'xy' && angleDegrees !== undefined ? move.typed : typed,
        },
      }
      return {
        state:
          drag.moved && drag.pointer
            ? carried(state, next, drag.pointer)
            : { ...state, drag: next },
      }
    }
    case 'type': {
      const { drag } = state
      if (!drag?.move || !drag.pointer || !(drag.following || drag.moved)) return { state }
      const next = {
        ...drag,
        move: { ...drag.move, typed: { ...event.values } },
      }
      const typed = carried(state, next, drag.pointer)
      return event.place ? placed(typed) : { state: typed }
    }
    case 'insert-vertex':
      return insertVertexCommand(state, event, chains, env)
    case 'escape':
      if (state.drag)
        return { state: { ...state, drag: null, preview: null, inference: null, error: '' } }
      return { state: initialGripEdit() }
    case 'delete': {
      if (!state.selection.length) return { state }
      try {
        const edit = deleteSketchSelection(chains, state.selection, env.newId)
        return edit ? { state: initialGripEdit(), edit } : { state: initialGripEdit() }
      } catch (error) {
        if (!(error instanceof SketchEditError)) throw error
        return { state: { ...state, error: error.message } }
      }
    }
  }
}

/**
 * Insert fit point or Delete fit point on the spline segment the event names (SPL10): one proposed
 * change (`move-vertex`: the vertices and their ids stay), the segment selected. A segment that is
 * no spline, or a spline without fit points to delete, changes nothing.
 */
function fitPointCommand(
  state: GripEditState,
  event: Extract<GripEditEvent, { type: 'insert-fit-point' | 'delete-fit-point' }>,
  chains: readonly SketchChain[],
): GripEditStep {
  const chain = chains.find((c) => c.id === event.chainId)
  const segment = chain ? splineSegmentOf(chain, event.startVertexId) : null
  if (!chain || !segment) return { state }
  try {
    let after: SketchChain
    if (event.type === 'insert-fit-point')
      after = insertSplineFitPoint(chain, event.startVertexId, event.point)
    else {
      const index = nearestSplineFitPoint(segment, event.point)
      if (index < 0) return { state }
      after = deleteSplineFitPoint(chain, event.startVertexId, index)
    }
    return {
      state: {
        ...initialGripEdit(),
        selection: [{ kind: 'segment', chainId: chain.id, startVertexId: event.startVertexId }],
      },
      edit: {
        kind: 'move-vertex',
        before: [chain],
        after: [after],
        chains: replace(chains, chain.id, [after]),
      },
    }
  } catch (error) {
    if (!(error instanceof SketchEditError)) throw error
    return { state: { ...state, error: error.message } }
  }
}

/**
 * Insert vertex (the context menu): on the line the event names, at its point nearest `point`; one
 * proposed change with the new vertex selected. A half-ellipse refuses.
 */
function insertVertexCommand(
  state: GripEditState,
  event: Extract<GripEditEvent, { type: 'insert-vertex' }>,
  chains: readonly SketchChain[],
  env: SketchToolEnv,
): GripEditStep {
  const chain = chains.find((c) => c.id === event.chainId)
  const segment = chain && chainSegments(chain).find((s) => s.startVertexId === event.startVertexId)
  if (!chain || !segment) return { state }
  const refusal = segmentSplitRefusal(chain, event.startVertexId)
  if (refusal) return { state: { ...state, error: refusal } }
  try {
    const vertexId = env.newId()
    const { point } = sketchSegmentDistance(segment, event.point)
    const after = insertVertex(chain, event.startVertexId, point, vertexId)
    return {
      state: {
        ...initialGripEdit(),
        selection: [{ kind: 'vertex', chainId: chain.id, vertexId }],
      },
      edit: {
        kind: 'insert-vertex',
        before: [chain],
        after: [after],
        chains: replace(chains, chain.id, [after]),
      },
    }
  } catch (error) {
    if (!(error instanceof SketchEditError)) throw error
    return { state: { ...state, error: error.message } }
  }
}

/**
 * Deletes every selected segment, then every selected vertex that is not an end of a selected
 * segment, as one proposed change. Items are
 * found by vertex ID, because deleting a segment can split or reopen its chain. Items already gone
 * (a vertex of a chain that a deletion removed) are skipped. Null when nothing selected exists.
 */
export function deleteSketchSelection(
  chains: readonly SketchChain[],
  selection: readonly SketchSelection[],
  newId: () => string,
): SketchChainEdit | null {
  let current = [...chains]
  const touched = new Set<string>()
  // A marquee selects a segment together with the vertices at its ends. Those vertices go with
  // the segment: deleting them as well would also take the neighbouring segments.
  const segmentEnds = new Set<string>()
  for (const item of selection) {
    if (item.kind !== 'segment') continue
    const chain = chains.find((c) => c.id === item.chainId)
    const segment =
      chain && chainSegments(chain).find((s) => s.startVertexId === item.startVertexId)
    if (!segment) continue
    segmentEnds.add(segment.startVertexId)
    segmentEnds.add(segment.endVertexId)
  }
  const ordered = [
    ...selection.filter((item) => item.kind === 'segment'),
    ...selection.filter((item) => item.kind === 'vertex' && !segmentEnds.has(item.vertexId)),
  ]
  let deleted = 0
  for (const item of ordered) {
    if (item.kind === 'segment') {
      const chain = current.find((c) => {
        const index = c.vertices.findIndex((v) => v.id === item.startVertexId)
        return index >= 0 && (c.closed || index < c.vertices.length - 1)
      })
      if (!chain) continue
      touched.add(chain.id)
      const after = deleteSegment(chain, item.startVertexId, newId)
      after.forEach((piece) => touched.add(piece.id))
      current = replace(current, chain.id, after)
    } else {
      const chain = current.find((c) => c.vertices.some((v) => v.id === item.vertexId))
      if (!chain) continue
      touched.add(chain.id)
      const next = deleteVertex(chain, item.vertexId)
      current = replace(current, chain.id, next ? [next] : [])
    }
    deleted++
  }
  if (!deleted) return null
  const single = selection.length === 1 ? selection[0] : null
  return {
    kind: single
      ? single.kind === 'vertex'
        ? 'delete-vertex'
        : 'delete-segment'
      : 'delete-selection',
    before: chains.filter((c) => touched.has(c.id)),
    after: current.filter((c) => touched.has(c.id)),
    chains: current,
  }
}
