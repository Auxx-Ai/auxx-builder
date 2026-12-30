/**
 * Rectangle: two clicks at opposite corners aligned to the sketch plane's axes, or one press-drag-
 * release from corner to corner, with typed width and height. Produces one closed four-segment
 * chain and stays active for the next rectangle.
 */
import { NUMERIC_TOLERANCE_MM as EPS } from '../../config/editor-policy'
import type { Point2 } from '../../geometry/vec2'
import { rectangleFromCorners, SketchEditError } from '../../geometry/sketch'
import { carriedSnapSettings } from '../snap/settings'
import type { SnapSketchPointer } from './chain-tool'
import {
  EMPTY_SNAP_HOLD,
  inferSketchPoint,
  type SketchPointInference,
  type SketchSnapHold,
} from './sketch-inference'
import {
  hasTyped,
  type SketchToolEnv,
  type SketchToolStep,
  type SketchTypedValues,
} from './tool-types'

export interface RectangleToolState {
  tool: 'rectangle'
  first: Point2 | null
  pointer: SnapSketchPointer | null
  inference: SketchPointInference | null
  /** Opposite corner the next click/Enter would use (after typed width/height). */
  live: Point2 | null
  hold: SketchSnapHold
  typed: Pick<SketchTypedValues, 'widthMm' | 'heightMm'>
  error: string
}

export type RectangleToolEvent =
  | { type: 'move'; pointer: SnapSketchPointer }
  | { type: 'click'; pointer: SnapSketchPointer }
  /** A press that became a drag: `pointer` is the press point (the first corner). */
  | { type: 'drag-start'; pointer: SnapSketchPointer }
  /** The release of a drag: the opposite corner. */
  | { type: 'drag-end'; pointer: SnapSketchPointer }
  | { type: 'enter' }
  | { type: 'escape' }
  | { type: 'cancel' }
  | { type: 'type'; values: Pick<SketchTypedValues, 'widthMm' | 'heightMm'> }
  | { type: 'type-and-place'; values: Pick<SketchTypedValues, 'widthMm' | 'heightMm'> }

export function initialRectangleTool(): RectangleToolState {
  return {
    tool: 'rectangle',
    first: null,
    pointer: null,
    inference: null,
    live: null,
    hold: EMPTY_SNAP_HOLD,
    typed: {},
    error: '',
  }
}

/** Opposite corner from typed magnitudes; signs follow the cursor quadrant (default +x/+y). */
export function rectangleCorner(
  first: Point2,
  aim: Point2,
  typed: Pick<SketchTypedValues, 'widthMm' | 'heightMm'>,
): Point2 {
  const sx = aim.x - first.x < -EPS ? -1 : 1,
    sy = aim.y - first.y < -EPS ? -1 : 1
  return {
    x: typed.widthMm !== undefined ? first.x + sx * Math.abs(typed.widthMm) : aim.x,
    y: typed.heightMm !== undefined ? first.y + sy * Math.abs(typed.heightMm) : aim.y,
  }
}

function withPointer(
  state: RectangleToolState,
  pointer: SnapSketchPointer | null,
): RectangleToolState {
  if (!pointer)
    return {
      ...state,
      inference: null,
      live:
        state.first && hasTyped(state.typed)
          ? rectangleCorner(state.first, state.first, state.typed)
          : null,
    }
  const inference = inferSketchPoint({
    input: pointer.input,
    mmPerPixel: pointer.mmPerPixel,
    targets: pointer.targets,
    hold: state.hold,
    acquired: pointer.acquired,
    settings: carriedSnapSettings('sketch', pointer),
  })
  const typed = !!state.first && hasTyped(state.typed)
  return {
    ...state,
    pointer,
    inference: typed ? { ...inference, guides: [], targetKey: null, connection: false } : inference,
    live: state.first
      ? rectangleCorner(state.first, inference.point, state.typed)
      : inference.point,
    hold: typed ? EMPTY_SNAP_HOLD : inference.hold,
  }
}

function complete(
  state: RectangleToolState,
  corner: Point2,
  env: SketchToolEnv,
): SketchToolStep<RectangleToolState> {
  if (!state.first) return { state }
  try {
    const vertices = rectangleFromCorners(state.first, corner, env.newId)
    return {
      state: withPointer({ ...initialRectangleTool() }, state.pointer),
      output: { tool: 'rectangle', vertices, closed: true },
    }
  } catch (error) {
    if (!(error instanceof SketchEditError)) throw error
    return { state: { ...state, error: error.message } }
  }
}

export function rectangleToolReducer(
  state: RectangleToolState,
  event: RectangleToolEvent,
  env: SketchToolEnv,
): SketchToolStep<RectangleToolState> {
  switch (event.type) {
    case 'move':
      return { state: withPointer({ ...state, error: '' }, event.pointer) }
    case 'click': {
      const moved = withPointer(state, event.pointer)
      if (!moved.live) return { state: moved }
      if (!moved.first)
        return {
          state: withPointer(
            { ...moved, first: moved.live, typed: {}, hold: EMPTY_SNAP_HOLD, error: '' },
            event.pointer,
          ),
        }
      return complete(moved, moved.live, env)
    }
    case 'drag-start': {
      // With a first corner already placed (click, then drag) the drag only completes.
      if (state.first) return { state }
      const pressed = withPointer(state, event.pointer)
      if (!pressed.live) return { state: pressed }
      return {
        state: withPointer(
          { ...pressed, first: pressed.live, typed: {}, hold: EMPTY_SNAP_HOLD, error: '' },
          event.pointer,
        ),
      }
    }
    case 'drag-end': {
      const moved = withPointer(state, event.pointer)
      // Escape during the drag cleared the first corner: the release starts nothing.
      if (!moved.first || !moved.live) return { state: moved }
      return complete(moved, moved.live, env)
    }
    case 'enter':
      if (state.first && state.typed.widthMm !== undefined && state.typed.heightMm !== undefined)
        return complete(
          state,
          rectangleCorner(state.first, state.live ?? state.first, state.typed),
          env,
        )
      return { state }
    case 'type':
      return {
        state: withPointer({ ...state, typed: { ...event.values }, error: '' }, state.pointer),
      }
    case 'type-and-place': {
      const next = withPointer({ ...state, typed: { ...event.values }, error: '' }, state.pointer)
      if (!next.first || next.typed.widthMm === undefined || next.typed.heightMm === undefined)
        return { state: next }
      return complete(next, rectangleCorner(next.first, next.live ?? next.first, next.typed), env)
    }
    case 'escape':
      if (hasTyped(state.typed))
        return { state: withPointer({ ...state, typed: {}, error: '' }, state.pointer) }
      if (state.first)
        return { state: withPointer({ ...state, first: null, error: '' }, state.pointer) }
      return { state: initialRectangleTool(), done: true }
    case 'cancel':
      return { state: initialRectangleTool(), done: true }
  }
}
