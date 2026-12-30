/**
 * One reducer over the drawing tools so hooks and tests drive them uniformly. Events a tool does
 * not understand are ignored.
 */
import {
  type ArcToolState,
  arcToolPreview,
  arcToolPrompt,
  arcToolReducer,
  initialArcTool,
} from './arc-tool'
import { type ChainToolState, chainToolReducer, initialChainTool } from './chain-tool'
import {
  type CircleToolState,
  circleToolPreview,
  circleToolPrompt,
  circleToolReducer,
  initialCircleTool,
} from './circle-tool'
import type { SketchCurvePreview } from './curve-tool-common'
import {
  type EllipseToolState,
  ellipseToolPreview,
  ellipseToolPrompt,
  ellipseToolReducer,
  initialEllipseTool,
} from './ellipse-tool'
import { initialPickTool, type PickToolState, pickToolReducer } from './pick-tool'
import {
  initialRectangleTool,
  type RectangleToolState,
  rectangleToolReducer,
} from './rectangle-tool'
import type { SketchToolKind } from './policy'
import {
  initialSplineTool,
  type SplineToolState,
  splineToolPreview,
  splineToolPrompt,
  splineToolReducer,
} from './spline-tool'
import type { SketchPointer, SketchToolEnv, SketchToolStep, SketchTypedValues } from './tool-types'

export type SketchToolState =
  | ChainToolState
  | RectangleToolState
  | CircleToolState
  | ArcToolState
  | EllipseToolState
  | SplineToolState
  | PickToolState

/** The state of a curve drawing tool (Circle, Arc, Ellipse, Spline). */
export type SketchCurveToolState =
  | CircleToolState
  | ArcToolState
  | EllipseToolState
  | SplineToolState

/** Whether `state` is a curve drawing tool's (Circle, Arc, Ellipse, Spline). */
export const isCurveToolState = (
  state: { tool: string } | null | undefined,
): state is SketchCurveToolState =>
  state?.tool === 'circle' ||
  state?.tool === 'arc' ||
  state?.tool === 'ellipse' ||
  state?.tool === 'spline'

export type SketchToolEvent =
  | { type: 'move'; pointer: SketchPointer }
  | { type: 'click'; pointer: SketchPointer; detail?: number }
  /**
   * A press-drag-release (Rectangle: corner to corner; Line: one segment from the press to the
   * release); the other tools take the release as a click.
   */
  | { type: 'drag-start'; pointer: SketchPointer }
  | { type: 'drag-end'; pointer: SketchPointer }
  | { type: 'double-click' }
  | { type: 'enter' }
  | { type: 'escape' }
  | { type: 'cancel' }
  | { type: 'cycle'; reverse: boolean }
  | { type: 'type'; values: SketchTypedValues }
  | { type: 'type-and-place'; values: SketchTypedValues }
  /** Line and Spline: removes the last placed point (Backspace, Delete); the others ignore it. */
  | { type: 'step-back' }
  /** Line and Spline: closes onto the first point (the bar's Close loop, CL12). */
  | { type: 'close' }

/**
 * The idle state of a drawing tool; `walls` opens the pick tool as Pick walls, `axis` the Line or
 * Pick tool in its axis mode (a revolve's Axis and Pick axis).
 */
export function initialSketchTool(
  kind: SketchToolKind,
  options: { walls?: boolean; axis?: boolean } = {},
): SketchToolState {
  switch (kind) {
    case 'chain':
      return initialChainTool(!!options.axis)
    case 'rectangle':
      return initialRectangleTool()
    case 'circle':
      return initialCircleTool()
    case 'arc':
      return initialArcTool()
    case 'ellipse':
      return initialEllipseTool()
    case 'spline':
      return initialSplineTool()
    case 'pick':
      return initialPickTool(!!options.walls, !!options.axis)
  }
}

/**
 * A curve tool's event: a drag is one click where it was released, cycling, double-clicks and
 * `step-back` do nothing (Enter places with typed values). Spline takes double-clicks, `step-back`
 * and `close` (it places points as Line does) and no typed values.
 */
function curveToolEvent(
  state: SketchCurveToolState,
  event: SketchToolEvent,
  env: SketchToolEnv,
): SketchToolStep<SketchToolState> {
  if (state.tool === 'spline') {
    if (
      event.type === 'drag-start' ||
      event.type === 'cycle' ||
      event.type === 'type' ||
      event.type === 'type-and-place'
    )
      return { state }
    if (event.type === 'drag-end')
      return splineToolReducer(state, { type: 'click', pointer: event.pointer }, env)
    return splineToolReducer(state, event, env)
  }
  if (
    event.type === 'drag-start' ||
    event.type === 'cycle' ||
    event.type === 'double-click' ||
    event.type === 'step-back' ||
    event.type === 'close'
  )
    return { state }
  const own =
    event.type === 'drag-end' || event.type === 'click'
      ? ({ type: 'click', pointer: event.pointer } as const)
      : event
  if (state.tool === 'circle')
    return circleToolReducer(
      state,
      own.type === 'type' || own.type === 'type-and-place'
        ? { type: own.type, values: { radiusMm: own.values.radiusMm } }
        : own,
      env,
    )
  if (state.tool === 'arc') return arcToolReducer(state, own, env)
  return ellipseToolReducer(state, own, env)
}

export function sketchToolReducer(
  state: SketchToolState,
  event: SketchToolEvent,
  env: SketchToolEnv,
): SketchToolStep<SketchToolState> {
  if (isCurveToolState(state)) return curveToolEvent(state, event, env)
  if (event.type === 'drag-start' || event.type === 'drag-end') {
    if (state.tool === 'rectangle') return rectangleToolReducer(state, event, env)
    // Line draws one segment from the press to the release.
    if (state.tool === 'chain') return chainToolReducer(state, event, env)
    // Elsewhere (Pick) a drag is one click where it was released.
    if (event.type === 'drag-start') return { state }
    return sketchToolReducer(state, { type: 'click', pointer: event.pointer }, env)
  }
  if (state.tool === 'chain') {
    if (event.type === 'cycle') return { state }
    return chainToolReducer(state, event, env)
  }
  if (event.type === 'step-back' || event.type === 'close') return { state }
  if (state.tool === 'rectangle') {
    if (event.type === 'cycle' || event.type === 'double-click') return { state }
    if (event.type === 'click')
      return rectangleToolReducer(state, { type: 'click', pointer: event.pointer }, env)
    if (event.type === 'type' || event.type === 'type-and-place')
      return rectangleToolReducer(
        state,
        {
          type: event.type,
          values: { widthMm: event.values.widthMm, heightMm: event.values.heightMm },
        },
        env,
      )
    return rectangleToolReducer(state, event, env)
  }
  if (
    event.type === 'double-click' ||
    event.type === 'enter' ||
    event.type === 'type' ||
    event.type === 'type-and-place'
  )
    return { state }
  if (event.type === 'click')
    return pickToolReducer(state, { type: 'click', pointer: event.pointer }, env)
  return pickToolReducer(state, event, env)
}

/** True while a tool holds unfinished input (a placed point, a first corner or a pick chain). */
export function sketchToolBusy(state: SketchToolState): boolean {
  if (state.tool === 'chain') return state.vertices.length > 0
  if (state.tool === 'rectangle') return !!state.first
  if (state.tool === 'circle') return !!state.center
  if (state.tool === 'arc') return !!state.start
  if (state.tool === 'ellipse') return !!state.center
  if (state.tool === 'spline') return state.points.length > 0
  return !!state.chain
}

/** What the overlay draws for a running curve tool (`SketchCurvePreview`), or null. */
export function sketchCurvePreview(state: { tool: string } | null): SketchCurvePreview | null {
  if (!isCurveToolState(state)) return null
  if (state.tool === 'circle') return circleToolPreview(state)
  if (state.tool === 'arc') return arcToolPreview(state)
  if (state.tool === 'spline') return splineToolPreview(state)
  return ellipseToolPreview(state)
}

/** The step prompt of a running curve tool, or null for the other tools (their prompts are fixed). */
export function sketchCurvePrompt(state: { tool: string } | null): string | null {
  if (!isCurveToolState(state)) return null
  if (state.tool === 'circle') return circleToolPrompt(state)
  if (state.tool === 'arc') return arcToolPrompt(state)
  if (state.tool === 'spline') return splineToolPrompt(state)
  return ellipseToolPrompt(state)
}
