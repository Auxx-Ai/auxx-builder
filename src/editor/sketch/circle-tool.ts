/**
 * Circle (sketch curves): click the center, then a point on the circle or type the radius. Produces
 * one closed chain of two vertices and two half-circle arcs (`circleShape`), the first vertex
 * where the radius was picked (so a snapped rim point is a vertex), and stays active for the next
 * circle. Pure reducer; nothing is saved before the consumer commits the output.
 */
import { NUMERIC_TOLERANCE_MM as EPS } from '../../config/editor-policy'
import { ZERO_DISTANCE_MM } from '../../config/tolerances'
import { circleShape } from '../../geometry/sketch'
import { distance, type Point2 } from '../../geometry/vec2'
import type { SnapSketchPointer } from './chain-tool'
import {
  closedShapeVertices,
  type CurveToolPointerState,
  inferCurveStep,
  previewIds,
  previewPolyline,
  type SketchCurvePreview,
  ZERO_RADIUS_MESSAGE,
} from './curve-tool-common'
import { EMPTY_SNAP_HOLD } from './sketch-inference'
import type { SketchToolEnv, SketchToolStep, SketchTypedValues } from './tool-types'

export interface CircleToolState extends CurveToolPointerState {
  tool: 'circle'
  center: Point2 | null
  /** The point the next click uses: the center, then a point on the circle (after a typed radius). */
  live: Point2 | null
  typed: Pick<SketchTypedValues, 'radiusMm'>
}

export type CircleToolEvent =
  | { type: 'move'; pointer: SnapSketchPointer }
  | { type: 'click'; pointer: SnapSketchPointer }
  | { type: 'enter' }
  | { type: 'escape' }
  | { type: 'cancel' }
  | { type: 'type'; values: Pick<SketchTypedValues, 'radiusMm'> }
  | { type: 'type-and-place'; values: Pick<SketchTypedValues, 'radiusMm'> }

export function initialCircleTool(): CircleToolState {
  return {
    tool: 'circle',
    center: null,
    pointer: null,
    inference: null,
    live: null,
    hold: EMPTY_SNAP_HOLD,
    typed: {},
    error: '',
  }
}

/** The rim point at the typed radius towards `aim` (+x of the sketch when `aim` is the center). */
function circleRimPoint(center: Point2, aim: Point2, radiusMm: number): Point2 {
  const reach = distance(aim, center)
  const ux = reach > EPS ? (aim.x - center.x) / reach : 1,
    uy = reach > EPS ? (aim.y - center.y) / reach : 0
  return { x: center.x + ux * radiusMm, y: center.y + uy * radiusMm }
}

function withPointer(state: CircleToolState, pointer: SnapSketchPointer | null): CircleToolState {
  const radius = state.typed.radiusMm
  if (!pointer)
    return {
      ...state,
      inference: null,
      live:
        state.center && radius !== undefined
          ? circleRimPoint(state.center, state.center, radius)
          : null,
    }
  const typed = !!state.center && radius !== undefined
  const step = inferCurveStep(
    state,
    pointer,
    state.center,
    state.center ? [state.center] : [],
    typed,
  )
  const point = step.inference.point
  return {
    ...state,
    pointer,
    ...step,
    live: state.center && typed ? circleRimPoint(state.center, point, radius) : point,
  }
}

function complete(
  state: CircleToolState,
  rim: Point2,
  env: SketchToolEnv,
): SketchToolStep<CircleToolState> {
  if (!state.center) return { state }
  const radius = distance(rim, state.center)
  const shape =
    radius > ZERO_DISTANCE_MM
      ? circleShape(
          state.center,
          radius,
          Math.atan2(rim.y - state.center.y, rim.x - state.center.x),
        )
      : null
  if (!shape) return { state: { ...state, error: ZERO_RADIUS_MESSAGE } }
  return {
    state: withPointer(initialCircleTool(), state.pointer),
    output: { tool: 'circle', vertices: closedShapeVertices(shape, env.newId), closed: true },
  }
}

export function circleToolReducer(
  state: CircleToolState,
  event: CircleToolEvent,
  env: SketchToolEnv,
): SketchToolStep<CircleToolState> {
  switch (event.type) {
    case 'move':
      return { state: withPointer({ ...state, error: '' }, event.pointer) }
    case 'click': {
      const moved = withPointer(state, event.pointer)
      if (!moved.live) return { state: moved }
      if (!moved.center)
        return {
          state: withPointer(
            { ...moved, center: moved.live, typed: {}, hold: EMPTY_SNAP_HOLD, error: '' },
            event.pointer,
          ),
        }
      return complete(moved, moved.live, env)
    }
    case 'enter':
      if (state.center && state.typed.radiusMm !== undefined && state.live)
        return complete(state, state.live, env)
      return { state }
    case 'type':
      return {
        state: withPointer(
          { ...state, typed: { radiusMm: event.values.radiusMm }, error: '' },
          state.pointer,
        ),
      }
    case 'type-and-place': {
      const next = withPointer(
        { ...state, typed: { radiusMm: event.values.radiusMm }, error: '' },
        state.pointer,
      )
      if (!next.center || next.typed.radiusMm === undefined || !next.live) return { state: next }
      return complete(next, next.live, env)
    }
    case 'escape':
      if (state.typed.radiusMm !== undefined)
        return { state: withPointer({ ...state, typed: {}, error: '' }, state.pointer) }
      if (state.center)
        return { state: withPointer({ ...state, center: null, error: '' }, state.pointer) }
      return { state: initialCircleTool(), done: true }
    case 'cancel':
      return { state: initialCircleTool(), done: true }
  }
}

/** The circle the next click would draw, its center and radius line. */
export function circleToolPreview(state: CircleToolState): SketchCurvePreview | null {
  if (!state.center) return null
  const lines: [Point2, Point2][] = state.live ? [[state.center, state.live]] : []
  const radius = state.live ? distance(state.live, state.center) : 0
  const shape =
    state.live && radius > ZERO_DISTANCE_MM
      ? circleShape(
          state.center,
          radius,
          Math.atan2(state.live.y - state.center.y, state.live.x - state.center.x),
        )
      : null
  return {
    curve: shape ? previewPolyline(closedShapeVertices(shape, previewIds()), true) : null,
    markers: [state.center],
    lines,
  }
}

/** The status prompt of the Circle tool's step. */
export const circleToolPrompt = (state: CircleToolState): string =>
  state.center
    ? 'Click a point on the circle or type the radius. Escape picks another center.'
    : 'Click the center of the circle.'
