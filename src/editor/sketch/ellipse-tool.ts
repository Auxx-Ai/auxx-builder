/**
 * Ellipse (sketch curves): click the center, then the end of the first axis (its direction and
 * half length; or type that length and angle), then the second semi-axis by a point (its distance
 * from the first axis) or typed. Produces one closed chain of two vertices at the ends of the first
 * axis and two half-ellipses (`ellipseShape`), and stays active for the next ellipse.
 */
import { NUMERIC_TOLERANCE_MM as EPS } from '../../config/editor-policy'
import { ZERO_DISTANCE_MM } from '../../config/tolerances'
import { ellipseShape } from '../../geometry/sketch'
import { cross, distance, sub, type Point2 } from '../../geometry/vec2'
import { constrainTypedPoint, type SnapSketchPointer } from './chain-tool'
import {
  closedShapeVertices,
  type CurveToolPointerState,
  ELLIPSE_LIMITS_MESSAGE,
  inferCurveStep,
  previewIds,
  previewPolyline,
  SAME_POINTS_MESSAGE,
  type SketchCurvePreview,
  ZERO_RADIUS_MESSAGE,
} from './curve-tool-common'
import { EMPTY_SNAP_HOLD } from './sketch-inference'
import {
  hasTyped,
  type SketchToolEnv,
  type SketchToolStep,
  type SketchTypedValues,
} from './tool-types'

export interface EllipseToolState extends CurveToolPointerState {
  tool: 'ellipse'
  center: Point2 | null
  /** The end of the first axis. */
  axisEnd: Point2 | null
  /** The point the next click uses (center, axis end, then a point giving the second axis). */
  live: Point2 | null
  /** Axis step: the first semi-axis `lengthMm` and `angleDegrees`; last step: `secondAxisMm`. */
  typed: Pick<SketchTypedValues, 'lengthMm' | 'angleDegrees' | 'secondAxisMm'>
}

export type EllipseToolEvent =
  | { type: 'move'; pointer: SnapSketchPointer }
  | { type: 'click'; pointer: SnapSketchPointer }
  | { type: 'enter' }
  | { type: 'escape' }
  | { type: 'cancel' }
  | { type: 'type'; values: SketchTypedValues }
  | { type: 'type-and-place'; values: SketchTypedValues }

export function initialEllipseTool(): EllipseToolState {
  return {
    tool: 'ellipse',
    center: null,
    axisEnd: null,
    pointer: null,
    inference: null,
    live: null,
    hold: EMPTY_SNAP_HOLD,
    typed: {},
    error: '',
  }
}

function stepTyped(state: EllipseToolState, values: SketchTypedValues): EllipseToolState['typed'] {
  if (!state.center) return {}
  if (!state.axisEnd) return { lengthMm: values.lengthMm, angleDegrees: values.angleDegrees }
  return { secondAxisMm: values.secondAxisMm }
}

/** The second semi-axis `point` gives: its distance from the first axis line. */
function ellipseSecondAxis(center: Point2, axisEnd: Point2, point: Point2): number {
  const axis = sub(axisEnd, center)
  const size = distance(axisEnd, center)
  return size > EPS ? Math.abs(cross(axis, sub(point, center))) / size : 0
}

/** The second semi-axis of the last step: typed, else from the live point. */
const secondAxis = (state: EllipseToolState): number | null =>
  state.center && state.axisEnd
    ? (state.typed.secondAxisMm ??
      (state.live ? ellipseSecondAxis(state.center, state.axisEnd, state.live) : null))
    : null

function withPointer(state: EllipseToolState, pointer: SnapSketchPointer | null): EllipseToolState {
  const typedAxis = !!state.center && !state.axisEnd && hasTyped(state.typed)
  if (!pointer) {
    const live =
      state.center && typedAxis
        ? constrainTypedPoint(
            state.center,
            { x: state.center.x + 1, y: state.center.y },
            state.typed,
          )
        : null
    return { ...state, inference: null, live }
  }
  const placed = [state.center, state.axisEnd].filter((point): point is Point2 => !!point)
  // The axis step draws from the center; the last step from the center as well (directions
  // square to the axis attract there).
  const step = inferCurveStep(state, pointer, state.center, placed, typedAxis)
  const point = step.inference.point
  return {
    ...state,
    pointer,
    ...step,
    live:
      state.center && typedAxis
        ? constrainTypedPoint(state.center, point, state.typed, step.inference.direction)
        : point,
  }
}

function complete(state: EllipseToolState, env: SketchToolEnv): SketchToolStep<EllipseToolState> {
  const { center, axisEnd } = state
  const second = secondAxis(state)
  if (!center || !axisEnd || second === null) return { state }
  if (second <= ZERO_DISTANCE_MM) return { state: { ...state, error: ZERO_RADIUS_MESSAGE } }
  const shape = ellipseShape(center, axisEnd, second)
  if (!shape) return { state: { ...state, error: ELLIPSE_LIMITS_MESSAGE } }
  return {
    state: withPointer(initialEllipseTool(), state.pointer),
    output: { tool: 'ellipse', vertices: closedShapeVertices(shape, env.newId), closed: true },
  }
}

function place(
  state: EllipseToolState,
  point: Point2,
  env: SketchToolEnv,
): SketchToolStep<EllipseToolState> {
  if (!state.center)
    return {
      state: withPointer(
        { ...state, center: point, typed: {}, hold: EMPTY_SNAP_HOLD, error: '' },
        state.pointer,
      ),
    }
  if (!state.axisEnd) {
    if (distance(point, state.center) <= ZERO_DISTANCE_MM)
      return { state: { ...state, error: SAME_POINTS_MESSAGE } }
    return {
      state: withPointer(
        { ...state, axisEnd: point, typed: {}, hold: EMPTY_SNAP_HOLD, error: '' },
        state.pointer,
      ),
    }
  }
  return complete({ ...state, live: point }, env)
}

export function ellipseToolReducer(
  state: EllipseToolState,
  event: EllipseToolEvent,
  env: SketchToolEnv,
): SketchToolStep<EllipseToolState> {
  switch (event.type) {
    case 'move':
      return { state: withPointer({ ...state, error: '' }, event.pointer) }
    case 'click': {
      const moved = withPointer(state, event.pointer)
      if (!moved.live) return { state: moved }
      return place(moved, moved.live, env)
    }
    case 'enter':
      if (state.center && state.axisEnd && state.typed.secondAxisMm !== undefined)
        return complete(state, env)
      if (state.center && !state.axisEnd && hasTyped(state.typed) && state.live)
        return place(state, state.live, env)
      return { state }
    case 'type':
      return {
        state: withPointer(
          { ...state, typed: stepTyped(state, event.values), error: '' },
          state.pointer,
        ),
      }
    case 'type-and-place': {
      const next = withPointer(
        { ...state, typed: stepTyped(state, event.values), error: '' },
        state.pointer,
      )
      if (!next.center || !hasTyped(next.typed)) return { state: next }
      if (next.axisEnd) return complete(next, env)
      return next.live ? place(next, next.live, env) : { state: next }
    }
    case 'escape':
      if (hasTyped(state.typed))
        return { state: withPointer({ ...state, typed: {}, error: '' }, state.pointer) }
      if (state.axisEnd)
        return { state: withPointer({ ...state, axisEnd: null, error: '' }, state.pointer) }
      if (state.center)
        return { state: withPointer({ ...state, center: null, error: '' }, state.pointer) }
      return { state: initialEllipseTool(), done: true }
    case 'cancel':
      return { state: initialEllipseTool(), done: true }
  }
}

/** The ellipse the next click would draw, its center, first axis and second semi-axis. */
export function ellipseToolPreview(state: EllipseToolState): SketchCurvePreview | null {
  const { center, axisEnd, live } = state
  if (!center) return null
  if (!axisEnd)
    return {
      curve: null,
      markers: [center],
      lines: live && distance(live, center) > EPS ? [[center, live]] : [],
    }
  const opposite = { x: 2 * center.x - axisEnd.x, y: 2 * center.y - axisEnd.y }
  const lines: [Point2, Point2][] = [[opposite, axisEnd]]
  const second = secondAxis(state)
  const shape = second && second > EPS ? ellipseShape(center, axisEnd, second) : null
  if (shape && second) {
    const size = distance(axisEnd, center)
    // The second semi-axis on the cursor's side (counterclockwise of the axis when typed alone).
    const side = live && cross(sub(axisEnd, center), sub(live, center)) < 0 ? -1 : 1
    lines.push([
      center,
      {
        x: center.x - (side * (axisEnd.y - center.y) * second) / size,
        y: center.y + (side * (axisEnd.x - center.x) * second) / size,
      },
    ])
  }
  return {
    curve: shape ? previewPolyline(closedShapeVertices(shape, previewIds()), true) : null,
    markers: [center, axisEnd],
    lines,
  }
}

/** The second semi-axis the next click would use, or null before the first axis is set. */
export const ellipseToolSecondAxis = (state: EllipseToolState): number | null => secondAxis(state)

/** The status prompt of the Ellipse tool's step. */
export const ellipseToolPrompt = (state: EllipseToolState): string =>
  !state.center
    ? 'Click the center of the ellipse.'
    : !state.axisEnd
      ? 'Click the end of the first axis, or type its half length and angle.'
      : 'Click a point for the second axis, or type its half length. Escape picks another axis end.'
