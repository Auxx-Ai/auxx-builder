/**
 * Arc (start, end, point on arc; sketch curves): click the start, then the end (or type the chord
 * length and angle), then a point the arc passes through (or type the radius: the arc of at most a
 * half circle on the cursor's side of the chord). Produces one open chain: one arc segment, or two
 * when the arc is more than a half circle (`arcSegments`, a saved bulge is at most 1). Stays active
 * for the next arc.
 *
 * With `third: 'height'` (the PDF's chain drawing) the last step sets the arc's height instead: the
 * cursor's distance from the chord is the sagitta, so moving along the chord changes nothing;
 * Height or Radius may be typed.
 *
 * Inside a session an arc that starts at the open end of a session chain continues it: the output
 * is marked `joins` and the session joins it to that chain (`sessionAddOutput`). DL drawing commits
 * each arc as a line of its own.
 */
import { NUMERIC_TOLERANCE_MM as EPS } from '../../config/editor-policy'
import { ZERO_DISTANCE_MM } from '../../config/tolerances'
import { arcGeometry, arcSegments } from '../../geometry/sketch'
import { distance, type Point2 } from '../../geometry/vec2'
import { type ArcThirdStep, arcStepBulge } from './arc-step'
import { constrainTypedPoint, type SnapSketchPointer } from './chain-tool'
import {
  type CurveToolPointerState,
  inferCurveStep,
  previewIds,
  previewPolyline,
  SAME_POINTS_MESSAGE,
  type SketchCurvePreview,
  segmentVertices,
} from './curve-tool-common'
import { EMPTY_SNAP_HOLD } from './sketch-inference'
import {
  hasTyped,
  type SketchToolEnv,
  type SketchToolStep,
  type SketchTypedValues,
} from './tool-types'

/** How the last step bends the arc (`arc-step.ts`). */
export type { ArcThirdStep } from './arc-step'

export interface ArcToolState extends CurveToolPointerState {
  tool: 'arc'
  third: ArcThirdStep
  start: Point2 | null
  end: Point2 | null
  /** The point the next click uses (start, end, then the point on the arc). */
  live: Point2 | null
  /** End step: the chord's `lengthMm` and `angleDegrees`; last step: `radiusMm` (and `heightMm`). */
  typed: Pick<SketchTypedValues, 'lengthMm' | 'angleDegrees' | 'radiusMm' | 'heightMm'>
}

export type ArcToolEvent =
  | { type: 'move'; pointer: SnapSketchPointer }
  | { type: 'click'; pointer: SnapSketchPointer }
  | { type: 'enter' }
  | { type: 'escape' }
  | { type: 'cancel' }
  | { type: 'type'; values: SketchTypedValues }
  | { type: 'type-and-place'; values: SketchTypedValues }

export function initialArcTool(third: ArcThirdStep = 'through'): ArcToolState {
  return {
    tool: 'arc',
    third,
    start: null,
    end: null,
    pointer: null,
    inference: null,
    live: null,
    hold: EMPTY_SNAP_HOLD,
    typed: {},
    error: '',
  }
}

/** The typed values the current step takes. */
function stepTyped(state: ArcToolState, values: SketchTypedValues): ArcToolState['typed'] {
  if (!state.start) return {}
  if (!state.end) return { lengthMm: values.lengthMm, angleDegrees: values.angleDegrees }
  if (state.third === 'height') return { radiusMm: values.radiusMm, heightMm: values.heightMm }
  return { radiusMm: values.radiusMm }
}

/** The bulge the last step would give with `through` as the cursor, or null. */
function liveBulge(state: ArcToolState): number | null {
  if (!state.start || !state.end || !state.live) return null
  const result = arcStepBulge(state.start, state.end, state.live, state.typed, state.third)
  return 'error' in result ? null : result.bulge
}

function withPointer(state: ArcToolState, pointer: SnapSketchPointer | null): ArcToolState {
  const typed = !!state.start && hasTyped(state.typed)
  if (!pointer) {
    const live =
      state.start && !state.end && typed
        ? constrainTypedPoint(state.start, { x: state.start.x + 1, y: state.start.y }, state.typed)
        : null
    return { ...state, inference: null, live }
  }
  // The end step draws from the start (directions, tangent points); the last step is free.
  const placed = [state.start, state.end].filter((point): point is Point2 => !!point)
  const from = state.start && !state.end ? state.start : null
  const step = inferCurveStep(state, pointer, from, placed, typed && !state.end)
  const point = step.inference.point
  return {
    ...state,
    pointer,
    ...step,
    live:
      state.start && !state.end && typed
        ? constrainTypedPoint(state.start, point, state.typed, step.inference.direction)
        : point,
  }
}

function complete(
  state: ArcToolState,
  through: Point2,
  env: SketchToolEnv,
): SketchToolStep<ArcToolState> {
  const { start, end } = state
  if (!start || !end) return { state }
  const result = arcStepBulge(start, end, through, state.typed, state.third)
  if ('error' in result) return { state: { ...state, error: result.error } }
  return {
    state: withPointer(initialArcTool(state.third), state.pointer),
    output: {
      tool: 'arc',
      vertices: segmentVertices(arcSegments(start, end, result.bulge), env.newId),
      closed: false,
      joins: true,
    },
  }
}

/** Places the start or the end; the last point completes the arc. */
function place(
  state: ArcToolState,
  point: Point2,
  env: SketchToolEnv,
): SketchToolStep<ArcToolState> {
  if (!state.start)
    return {
      state: withPointer(
        { ...state, start: point, typed: {}, hold: EMPTY_SNAP_HOLD, error: '' },
        state.pointer,
      ),
    }
  if (!state.end) {
    if (distance(point, state.start) <= ZERO_DISTANCE_MM)
      return { state: { ...state, error: SAME_POINTS_MESSAGE } }
    return {
      state: withPointer(
        { ...state, end: point, typed: {}, hold: EMPTY_SNAP_HOLD, error: '' },
        state.pointer,
      ),
    }
  }
  return complete(state, point, env)
}

export function arcToolReducer(
  state: ArcToolState,
  event: ArcToolEvent,
  env: SketchToolEnv,
): SketchToolStep<ArcToolState> {
  switch (event.type) {
    case 'move':
      return { state: withPointer({ ...state, error: '' }, event.pointer) }
    case 'click': {
      const moved = withPointer(state, event.pointer)
      if (!moved.live) return { state: moved }
      return place(moved, moved.live, env)
    }
    case 'enter':
      if (state.start && hasTyped(state.typed) && state.live) return place(state, state.live, env)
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
      if (!next.start || !hasTyped(next.typed)) return { state: next }
      // Without a pointer sample the last step bulges to the right of the chord.
      const live =
        next.live ??
        (next.end
          ? {
              x: (next.start.x + next.end.x) / 2 + (next.end.y - next.start.y),
              y: (next.start.y + next.end.y) / 2 - (next.end.x - next.start.x),
            }
          : null)
      return live ? place(next, live, env) : { state: next }
    }
    case 'escape':
      if (hasTyped(state.typed))
        return { state: withPointer({ ...state, typed: {}, error: '' }, state.pointer) }
      if (state.end)
        return { state: withPointer({ ...state, end: null, error: '' }, state.pointer) }
      if (state.start)
        return { state: withPointer({ ...state, start: null, error: '' }, state.pointer) }
      return { state: initialArcTool(state.third), done: true }
    case 'cancel':
      return { state: initialArcTool(state.third), done: true }
  }
}

/** The arc the next click would draw (or the chord while the end is picked) and its points. */
export function arcToolPreview(state: ArcToolState): SketchCurvePreview | null {
  if (!state.start) return null
  const markers = [state.start, ...(state.end ? [state.end] : [])]
  if (!state.end)
    return {
      curve: null,
      markers,
      lines:
        state.live && distance(state.live, state.start) > EPS ? [[state.start, state.live]] : [],
    }
  const bulge = liveBulge(state)
  if (bulge === null) return { curve: null, markers, lines: [[state.start, state.end]] }
  return {
    curve: previewPolyline(
      segmentVertices(arcSegments(state.start, state.end, bulge), previewIds()),
      false,
    ),
    markers,
    lines: [],
  }
}

/** The radius of the arc the next click would draw, or null. */
export function arcToolRadius(state: ArcToolState): number | null {
  const bulge = liveBulge(state)
  if (bulge === null || !state.start || !state.end) return null
  return arcGeometry(state.start, state.end, bulge)?.radius ?? null
}

/**
 * The arc the next click would draw: its height off the chord (sagitta), its radius and the middle
 * of the arc (where the Height badge stands); null before the end is picked or without an arc.
 */
export function arcToolBend(
  state: ArcToolState,
): { heightMm: number; radiusMm: number; middle: Point2 } | null {
  const bulge = liveBulge(state)
  if (bulge === null || !state.start || !state.end) return null
  const chord = distance(state.start, state.end)
  const height = (bulge * chord) / 2
  const dx = (state.end.x - state.start.x) / chord
  const dy = (state.end.y - state.start.y) / chord
  // Right of start → end is (dy, -dx); a positive bulge lies there.
  const middle = {
    x: (state.start.x + state.end.x) / 2 + dy * height,
    y: (state.start.y + state.end.y) / 2 - dx * height,
  }
  const radiusMm = arcGeometry(state.start, state.end, bulge)?.radius ?? 0
  return { heightMm: Math.abs(height), radiusMm, middle }
}

/** The status prompt of the Arc tool's step. */
export const arcToolPrompt = (state: ArcToolState): string =>
  !state.start
    ? 'Click the start of the arc.'
    : !state.end
      ? 'Click the end of the arc, or type the chord length and angle.'
      : state.third === 'height'
        ? 'Click to set the arc height, or type the height or radius. Escape picks another end.'
        : 'Click a point on the arc, or type the radius. Escape picks another end.'
