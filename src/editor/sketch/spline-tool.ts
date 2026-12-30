/**
 * Spline: click points the curve passes through; the rubber band is the spline through the placed
 * points and the cursor. Enter or a double-click finishes, Backspace removes the last point, Escape
 * finishes with the placed points (as Line), and a click on the first point closes the loop.
 * Snapping as the other curve tools.
 *
 * Output (one per finished spline, then the tool is done and a session re-arms it, as Line):
 * - Open, three or more points: one segment, its start vertex holding the `spline` curve
 *   (`splineFromFitPoints`: the interior points are its fit points), and its end vertex.
 * - Open, two points: a straight line (a spline through two points is straight).
 * - Closed: a loop of **two** vertices, the first point and the middle point, each holding a
 *   spline curve to the other. A saved spline runs between two distinct vertices (its chord frame
 *   needs a chord), and a two-vertex loop of curved segments is what the loop model accepts (a
 *   circle is one), so the closed spline is split at its middle point. The two halves meet with a
 *   common tangent at both vertices (the direction from the previous to the next point), saved as
 *   the halves' tangent flags (SPL5).
 *
 * Pure reducer; nothing is saved before the consumer commits the output.
 */
import { ZERO_DISTANCE_MM } from '../../config/tolerances'
import {
  fitWorldSpline,
  flattenSpline,
  splineFromFitPoints,
  worldSpline,
} from '../../geometry/sketch/spline'
import { distance, type Point2 } from '../../geometry/vec2'
import type { SketchVertex } from '../../model/sketch'
import type { SnapSketchPointer } from './chain-tool'
import {
  type CurveToolPointerState,
  inferCurveStep,
  type SketchCurvePreview,
} from './curve-tool-common'
import { EMPTY_SNAP_HOLD } from './sketch-inference'
import type {
  SketchToolEnv,
  SketchToolOutput,
  SketchToolStep,
  SketchTypedValues,
} from './tool-types'

export const SPLINE_ZERO_LENGTH_MESSAGE = 'Pick a point away from the last one'
export const SPLINE_CLOSE_MINIMUM_MESSAGE = 'A closed spline needs at least three points'

export interface SplineToolState extends CurveToolPointerState {
  tool: 'spline'
  /** The placed points, in order. */
  points: Point2[]
  /** The point the next click places (the snapped cursor). */
  live: Point2 | null
  /** Spline takes no typed values (as every drawing tool, it has the field; always empty). */
  typed: Pick<SketchTypedValues, never>
}

export type SplineToolEvent =
  | { type: 'move'; pointer: SnapSketchPointer }
  /** `detail` is the DOM click count; repeated clicks on the last point are ignored silently. */
  | { type: 'click'; pointer: SnapSketchPointer; detail?: number }
  | { type: 'double-click' }
  | { type: 'enter' }
  | { type: 'escape' }
  | { type: 'cancel' }
  | { type: 'step-back' }
  | { type: 'close' }

export function initialSplineTool(): SplineToolState {
  return {
    tool: 'spline',
    points: [],
    pointer: null,
    inference: null,
    live: null,
    hold: EMPTY_SNAP_HOLD,
    typed: {},
    error: '',
  }
}

const same = (a: Point2, b: Point2) => distance(a, b) <= ZERO_DISTANCE_MM

const unit = (v: Point2): Point2 => {
  const length = Math.hypot(v.x, v.y)
  return length > 0 ? { x: v.x / length, y: v.y / length } : { x: 1, y: 0 }
}

function withPointer(state: SplineToolState, pointer: SnapSketchPointer | null): SplineToolState {
  if (!pointer) return { ...state, inference: null, live: null }
  const step = inferCurveStep(state, pointer, state.points.at(-1) ?? null, state.points, false)
  return { ...state, pointer, ...step, live: step.inference.point }
}

const vertex = (point: Point2, id: string): SketchVertex => ({ id, x: point.x, y: point.y })

/** The output of an open spline through `points` (two or more): a straight line for two. */
export function openSplineOutput(points: readonly Point2[], env: SketchToolEnv): SketchToolOutput {
  const start = vertex(points[0], env.newId())
  const end = vertex(points.at(-1)!, env.newId())
  if (points.length < 3) return { tool: 'spline', vertices: [start, end], closed: false }
  return {
    tool: 'spline',
    vertices: [{ ...start, curve: { kind: 'spline', ...splineFromFitPoints(points) } }, end],
    closed: false,
  }
}

/** The index of the point a closed spline through `count` points splits at (its second vertex). */
const middleIndex = (count: number) => Math.floor(count / 2)

/**
 * The output of a closed spline through `points` (three or more, the first not repeated): two
 * vertices, the first and the middle point, each with the spline half to the other (see the
 * module comment).
 */
export function closedSplineOutput(
  points: readonly Point2[],
  env: SketchToolEnv,
): SketchToolOutput {
  const count = points.length
  const at = (i: number) => points[((i % count) + count) % count]
  const tangent = (i: number) =>
    unit({ x: at(i + 1).x - at(i - 1).x, y: at(i + 1).y - at(i - 1).y })
  const m = middleIndex(count)
  const first = points.slice(0, m + 1)
  const second = [...points.slice(m), points[0]]
  const t0 = tangent(0),
    tm = tangent(m)
  return {
    tool: 'spline',
    vertices: [
      {
        ...vertex(points[0], env.newId()),
        curve: {
          kind: 'spline',
          ...splineFromFitPoints(first, { startTangent: t0, endTangent: tm }),
        },
      },
      {
        ...vertex(points[m], env.newId()),
        curve: {
          kind: 'spline',
          ...splineFromFitPoints(second, { startTangent: tm, endTangent: t0 }),
        },
      },
    ],
    closed: true,
  }
}

function finish(state: SplineToolState, env: SketchToolEnv): SketchToolStep<SplineToolState> {
  if (state.points.length < 2) return { state: initialSplineTool(), done: true }
  return { state: initialSplineTool(), output: openSplineOutput(state.points, env), done: true }
}

function close(state: SplineToolState, env: SketchToolEnv): SketchToolStep<SplineToolState> {
  if (state.points.length < 3) return { state: { ...state, error: SPLINE_CLOSE_MINIMUM_MESSAGE } }
  return { state: initialSplineTool(), output: closedSplineOutput(state.points, env), done: true }
}

function place(
  state: SplineToolState,
  point: Point2,
  env: SketchToolEnv,
  detail = 1,
): SketchToolStep<SplineToolState> {
  const { points } = state
  const first = points[0],
    last = points.at(-1)
  if (last && same(point, last))
    return { state: { ...state, error: detail >= 2 ? '' : SPLINE_ZERO_LENGTH_MESSAGE } }
  if (first && points.length >= 2 && same(point, first)) return close(state, env)
  const next: SplineToolState = {
    ...state,
    points: [...points, { x: point.x, y: point.y }],
    hold: EMPTY_SNAP_HOLD,
    error: '',
  }
  return { state: withPointer(next, state.pointer) }
}

export function splineToolReducer(
  state: SplineToolState,
  event: SplineToolEvent,
  env: SketchToolEnv,
): SketchToolStep<SplineToolState> {
  switch (event.type) {
    case 'move':
      return { state: withPointer({ ...state, error: '' }, event.pointer) }
    case 'click': {
      const moved = withPointer(state, event.pointer)
      if (!moved.live) return { state: moved }
      return place(moved, moved.live, env, event.detail)
    }
    case 'double-click':
    case 'enter':
    case 'escape':
      // Escape drops only the live point, as Line: the placed points finish the spline.
      return finish(state, env)
    case 'cancel':
      return { state: initialSplineTool(), done: true }
    case 'close':
      return state.points.length ? close(state, env) : { state }
    case 'step-back': {
      if (!state.points.length) return { state }
      const next = { ...state, points: state.points.slice(0, -1), hold: EMPTY_SNAP_HOLD, error: '' }
      return { state: withPointer(next, state.pointer) }
    }
  }
}

/** The flattened spline through `points` (world), ends included; a straight line for two. */
function flattenThrough(points: readonly Point2[]): Point2[] {
  if (points.length < 3) return points.map((p) => ({ x: p.x, y: p.y }))
  return flattenSpline(fitWorldSpline(points))
}

/**
 * The output the running Spline tool would hand over if it finished now with the cursor placed
 * (draw offset's preview), or null with fewer than two points. A cursor on the first point closes.
 */
export function splineToolPendingOutput(
  state: SplineToolState,
  env: SketchToolEnv,
): SketchToolOutput | null {
  const { points, live } = state
  if (live && points.length >= 3 && same(live, points[0])) return closedSplineOutput(points, env)
  const through =
    live && !(points.length && same(live, points.at(-1)!)) ? [...points, live] : points
  return through.length >= 2 ? openSplineOutput(through, env) : null
}

/** The spline the next click would draw: through the placed points and the cursor. */
export function splineToolPreview(state: SplineToolState): SketchCurvePreview | null {
  const { points, live } = state
  if (!points.length) return null
  const markers = points.map((p) => ({ ...p }))
  if (live && points.length >= 3 && same(live, points[0])) {
    const [a, b] = closedSplineOutput(points, { newId: () => 'preview' }).vertices
    return {
      curve: [...splineHalfPoints(a, b), ...splineHalfPoints(b, a).slice(1)],
      markers,
      lines: [],
    }
  }
  const through = live && !same(live, points.at(-1)!) ? [...points, live] : points
  return { curve: through.length >= 2 ? flattenThrough(through) : null, markers, lines: [] }
}

/** The flattened points of the spline half from `from` to `to` (closed preview). */
function splineHalfPoints(from: SketchVertex, to: SketchVertex): Point2[] {
  if (from.curve?.kind !== 'spline') return [from, to]
  return flattenSpline(worldSpline(from, to, from.curve))
}

/** The status prompt of the Spline tool's step. */
export const splineToolPrompt = (state: SplineToolState): string =>
  !state.points.length
    ? 'Click the first point of the spline.'
    : state.points.length < 2
      ? 'Click the next point.'
      : 'Click the next point. Enter or double-click finishes; click the first point to close. Backspace removes the last point.'
