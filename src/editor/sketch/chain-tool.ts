/**
 * Chained drawing (DL drawing procedure): click points, live segment, typed length/angle,
 * Enter/double-click finish, click-the-first-vertex close, Escape (drops the live segment) and
 * Cancel. A press-drag-release draws one segment from the press (or the last point) to the release.
 * Pure reducer; nothing is saved before the consumer commits the output.
 */
import { addScaled, distance, type Point2 } from '../../geometry/vec2'
import { snapRadius } from '../../config/editor-policy'
import { ZERO_DISTANCE_MM } from '../../config/tolerances'
import type { SketchVertex } from '../../model/sketch'
import { carriedSnapSettings, type SnapSettingsCarrier } from '../snap/settings'
import {
  EMPTY_SNAP_HOLD,
  inferSketchPoint,
  type SketchPointInference,
  type SketchSnapHold,
  typedSnapHold,
} from './sketch-inference'
import { draftChainTargets, mergeSnapTargets } from './targets'
import {
  hasTyped,
  type SketchPointer,
  type SketchToolEnv,
  type SketchToolStep,
  type SketchTypedValues,
} from './tool-types'
import { degToRad, radToNormalizedDeg } from '../../units/angle'

/** A pointer sample that may carry the user's snap settings (default: the sketch tool defaults). */
export type SnapSketchPointer = SketchPointer &
  SnapSettingsCarrier & {
    /**
     * Whether a point of the edited sketch is on screen, for a host whose targets carry no `view`
     * (the PDF app): the grips' own nodes line up only where it is true. Absent: the targets'
     * `view` decides, or every node lines up.
     */
    ownInView?: (point: Point2) => boolean
  }

export interface ChainToolState {
  tool: 'chain'
  vertices: SketchVertex[]
  /** Last pointer sample, kept so typed values can recompute the live point. */
  pointer: SnapSketchPointer | null
  inference: SketchPointInference | null
  /** The live point the next click/Enter would place (after typed constraints). */
  live: Point2 | null
  hold: SketchSnapHold
  typed: SketchTypedValues
  error: string
  /** Axis (a revolve's session): the second point finishes the line as the session's axis. */
  axis?: boolean
  /**
   * A press-drag in progress: `from` is the number of points placed before the press, so Escape
   * during the drag drops only the segment being dragged (and a first point the press placed).
   */
  drag?: { from: number }
}

export type ChainToolEvent =
  | { type: 'move'; pointer: SnapSketchPointer }
  /** `detail` is the DOM click count; repeated clicks on the last point are ignored silently. */
  | { type: 'click'; pointer: SnapSketchPointer; detail?: number }
  /**
   * A press that became a drag (the host's `DRAG_START_PX`; a shorter one stays a click): `pointer`
   * is the press point. With no point placed it places the first one there (snapped); otherwise the
   * segment starts from the last point (a polyline run continues).
   */
  | { type: 'drag-start'; pointer: SnapSketchPointer }
  /** The release of a drag: places the point there, as a click would (snapped, typed values). */
  | { type: 'drag-end'; pointer: SnapSketchPointer }
  | { type: 'double-click' }
  | { type: 'enter' }
  | { type: 'escape' }
  | { type: 'cancel' }
  /** Replaces the held typed values (merge is the caller's choice). */
  | { type: 'type'; values: SketchTypedValues }
  /** Badge Enter: hold the values and place the point. */
  | { type: 'type-and-place'; values: SketchTypedValues }
  /**
   * Removes the last placed point. Sent by the PDF drawing tools; the builder's Line tool does not
   * send it yet.
   */
  | { type: 'step-back' }
  /**
   * Closes the chain onto its first point, as a click on it does (the bar's Close loop); refused
   * below three points. The axis line never closes.
   */
  | { type: 'close' }

export const ZERO_LENGTH_MESSAGE = 'Zero-length segments are not allowed'
export const CLOSE_MINIMUM_MESSAGE = 'A closed line needs at least three points'

export function initialChainTool(axis = false): ChainToolState {
  return {
    tool: 'chain',
    vertices: [],
    pointer: null,
    inference: null,
    live: null,
    hold: EMPTY_SNAP_HOLD,
    typed: {},
    error: '',
    ...(axis ? { axis: true } : {}),
  }
}

/** Reopens a just-closed chain as an active open chain with its vertices intact. */
export function reopenChainTool(
  vertices: readonly SketchVertex[],
  pointer: SnapSketchPointer | null = null,
): ChainToolState {
  const state: ChainToolState = {
    ...initialChainTool(false),
    vertices: vertices.map((v) => ({ ...v })),
    pointer,
  }
  return withPointer(state, pointer)
}

/** A click on the last or the first point (`RF-GATE-5`: the one zero distance of every tool). */
const same = (a: Point2, b: Point2) => distance(a, b) <= ZERO_DISTANCE_MM

/**
 * Exact typed entry from `start`: the typed angle, else the snapped drawing direction the preview
 * shows (`snapped`: the angle increment, ortho or a previous-segment relation the snap chose, its
 * `SnapPointInference.direction`), else the direction towards `aim` (the snapped point, such as an
 * endpoint); and the typed length, else the projection of `aim` onto that direction. A typed length
 * never follows the raw cursor where the snap shows a direction (Revit's listening dimension).
 */
export function constrainTypedPoint(
  start: Point2,
  aim: Point2,
  typed: SketchTypedValues,
  snapped?: Point2 | null,
): Point2 {
  const angle =
    typed.angleDegrees !== undefined
      ? degToRad(typed.angleDegrees)
      : snapped && (snapped.x !== 0 || snapped.y !== 0)
        ? Math.atan2(snapped.y, snapped.x)
        : Math.atan2(aim.y - start.y, aim.x - start.x)
  const direction = { x: Math.cos(angle), y: Math.sin(angle) }
  // Exact axis directions avoid tiny cross components from cos/sin.
  for (const axis of ['x', 'y'] as const) if (Math.abs(direction[axis]) < 1e-15) direction[axis] = 0
  const length =
    typed.lengthMm ?? Math.max(0, (aim.x - start.x) * direction.x + (aim.y - start.y) * direction.y)
  return addScaled(start, direction, length)
}

/** Live segment measurements for the badge. */
export function chainSegmentMeasure(start: Point2, end: Point2) {
  return {
    lengthMm: distance(end, start),
    angleDegrees: radToNormalizedDeg(Math.atan2(end.y - start.y, end.x - start.x)),
  }
}

function withPointer(state: ChainToolState, pointer: SnapSketchPointer | null): ChainToolState {
  if (!pointer) return { ...state, inference: null, live: null }
  const last = state.vertices.at(-1) ?? null
  const before = state.vertices.at(-2) ?? null
  const inference = inferSketchPoint({
    input: pointer.input,
    mmPerPixel: pointer.mmPerPixel,
    start: last,
    previousSegment: last && before ? { start: before, end: last } : null,
    targets: mergeSnapTargets(pointer.targets, draftChainTargets(state.vertices)),
    hold: state.hold,
    acquired: pointer.acquired,
    settings: carriedSnapSettings('sketch', pointer),
  })
  const typed = last && hasTyped(state.typed)
  const live = typed
    ? constrainTypedPoint(last, inference.point, state.typed, inference.direction)
    : inference.point
  return {
    ...state,
    pointer,
    inference: typed ? { ...inference, guides: [], targetKey: null, connection: false } : inference,
    live,
    hold: typed ? typedSnapHold(inference.hold) : inference.hold,
  }
}

function finishOpen(
  state: ChainToolState,
  vertices = state.vertices,
): SketchToolStep<ChainToolState> {
  if (vertices.length < 2) return { state: initialChainTool(state.axis), done: true }
  return {
    state: initialChainTool(state.axis),
    output: {
      tool: 'chain',
      vertices: vertices.map((v) => ({ ...v })),
      closed: false,
      ...(state.axis ? { axis: true as const } : {}),
    },
    done: true,
  }
}

/**
 * SLP10: a point placed from the pointer lands on a session loose end within the snap distance
 * (`SketchToolEnv.landOnLooseEnd`); a typed point stays exact.
 */
function landed(state: ChainToolState, point: Point2, env: SketchToolEnv): Point2 {
  if (!env.landOnLooseEnd || (state.vertices.length && hasTyped(state.typed))) return point
  return env.landOnLooseEnd(point)
}

function place(
  state: ChainToolState,
  point: Point2,
  env: SketchToolEnv,
  detail = 1,
): SketchToolStep<ChainToolState> {
  const { vertices } = state
  const first = vertices[0],
    last = vertices.at(-1)
  if (last) {
    if (same(point, last)) {
      if (detail >= 2) return { state: { ...state, error: '' } }
      return { state: { ...state, error: ZERO_LENGTH_MESSAGE } }
    }
    // The second release of a double-click may jitter slightly from the first click within snap
    // radius; ignore it silently rather than appending a micro-segment that doubles back.
    if (detail >= 2 && distance(point, last) <= snapRadius(state.pointer?.mmPerPixel ?? 0))
      return { state: { ...state, error: '' } }
  }
  if (first && vertices.length >= 2 && same(point, first)) {
    if (vertices.length < 3) return { state: { ...state, error: CLOSE_MINIMUM_MESSAGE } }
    return {
      state: initialChainTool(state.axis),
      output: { tool: 'chain', vertices: vertices.map((v) => ({ ...v })), closed: true },
      done: true,
    }
  }
  const next: ChainToolState = {
    ...state,
    vertices: [...vertices, { id: env.newId(), x: point.x, y: point.y }],
    typed: {},
    hold: EMPTY_SNAP_HOLD,
    error: '',
  }
  // The axis is one straight line: its second point finishes it.
  if (state.axis && next.vertices.length === 2) return finishOpen(next)
  return { state: withPointer(next, state.pointer) }
}

export function chainToolReducer(
  state: ChainToolState,
  event: ChainToolEvent,
  env: SketchToolEnv,
): SketchToolStep<ChainToolState> {
  switch (event.type) {
    case 'move':
      return { state: withPointer({ ...state, error: '' }, event.pointer) }
    case 'click': {
      const moved = withPointer(state, event.pointer)
      if (!moved.live) return { state: moved }
      return place(moved, landed(moved, moved.live, env), env, event.detail)
    }
    case 'drag-start': {
      const from = state.vertices.length
      if (from)
        return { state: withPointer({ ...state, drag: { from }, error: '' }, event.pointer) }
      const pressed = withPointer({ ...state, error: '' }, event.pointer)
      if (!pressed.live) return { state: pressed }
      const step = place(pressed, landed(pressed, pressed.live, env), env)
      return { ...step, state: { ...step.state, drag: { from } } }
    }
    case 'drag-end': {
      // Escape during the drag dropped it (or no press started one): the release places nothing.
      if (!state.drag) return { state: withPointer(state, event.pointer) }
      const { drag: _released, ...rest } = state
      const moved = withPointer(rest, event.pointer)
      if (!moved.live) return { state: moved }
      // A release back on the point the drag started from places nothing, silently (a click).
      return place(moved, landed(moved, moved.live, env), env, 2)
    }
    case 'double-click':
      return finishOpen(state)
    case 'enter': {
      if (state.vertices.length && hasTyped(state.typed) && state.live)
        return place(state, state.live, env)
      return finishOpen(state)
    }
    case 'type':
      return {
        state: withPointer({ ...state, typed: { ...event.values }, error: '' }, state.pointer),
      }
    case 'type-and-place': {
      const typed = withPointer({ ...state, typed: { ...event.values }, error: '' }, state.pointer)
      const last = typed.vertices.at(-1)
      if (!last) return { state: typed }
      // Without a pointer sample, aim along +x of the sketch plane.
      const live =
        typed.live ?? constrainTypedPoint(last, { x: last.x + 1, y: last.y }, typed.typed)
      return place(typed, live, env)
    }
    case 'escape': {
      if (state.drag) {
        // During a drag: only the segment being dragged goes (with a first point its press
        // placed); the run and its earlier points stay.
        const { drag, ...rest } = state
        const next = { ...rest, vertices: state.vertices.slice(0, drag.from), typed: {}, error: '' }
        return { state: withPointer(next, state.pointer) }
      }
      if (hasTyped(state.typed))
        return { state: withPointer({ ...state, typed: {}, error: '' }, state.pointer) }
      // Drop only the unplaced live segment, like wall drawing: keep every placed point and
      // finish when two or more exist, otherwise cancel.
      return finishOpen(state)
    }
    case 'cancel':
      return { state: initialChainTool(state.axis), done: true }
    case 'close': {
      if (state.axis || !state.vertices.length) return { state }
      if (state.vertices.length < 3) return { state: { ...state, error: CLOSE_MINIMUM_MESSAGE } }
      return {
        state: initialChainTool(state.axis),
        output: {
          tool: 'chain',
          vertices: state.vertices.map((v) => ({ ...v })),
          closed: true,
        },
        done: true,
      }
    }
    case 'step-back': {
      if (!state.vertices.length) return { state }
      // The segment that started at the new last point is gone, and its curve with it.
      const vertices = state.vertices.slice(0, -1).map((vertex, index, kept) => {
        if (index < kept.length - 1 || !vertex.curve) return vertex
        const { curve: _gone, ...straight } = vertex
        return straight
      })
      const next: ChainToolState = {
        ...state,
        vertices,
        typed: {},
        hold: EMPTY_SNAP_HOLD,
        error: '',
      }
      return { state: withPointer(next, state.pointer) }
    }
  }
}
