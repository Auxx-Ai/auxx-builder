/**
 * Drawing one chain with the sketch engine's Line, Arc and Rectangle tools (P3-j: Polylength, Area
 * and Perimeter draw a chain with Line, Arc and Rectangle). The builder's reducers
 * (`chainToolReducer`, `arcToolReducer`, `rectangleToolReducer`) run unchanged, with their
 * snapping, angle increment, typed values and rubber band; this file switches between them on one
 * chain:
 *
 * - **Line**: the chain tool holds the whole chain, arcs included (a vertex's `curve`), so its
 *   closing click on the first point and its draft snap targets see every placed segment.
 * - **Arc**: the next segment is an arc from the chain's last point: its end, then its height off
 *   the chord (the builder's Arc with `third: 'height'`; Height or Radius typed); without a chain
 *   the Arc tool's first click starts it. After one arc the mode is back to Line to carry on with
 *   the chain (A3); `A` toggles the mode (`chainDrawToggleArc`). An arc ending on the first point
 *   closes the chain.
 * - **Rectangle**: a whole closed outline, only while no chain is started.
 *
 * **Step back and forward**: `chainDrawStepBack` clears a held typed value, else removes the last
 * pick (Line: the last point; Arc: the picked end, then the last arc; Rectangle: the first corner)
 * and holds it in `removed` for `chainDrawStepForward`. The next placed point, a mode change or the
 * end of the run forgets what was removed.
 *
 * Used by the measure tools (`chain-measure.ts`); Edit sketch runs the builder's sketch session
 * (`src/pdf/measure/sketch`). Pure; page mm.
 */
import {
  type ArcToolState,
  arcToolBend,
  arcToolPreview,
  arcToolReducer,
  initialArcTool,
} from '../../../../editor/sketch/arc-tool'
import {
  type ChainToolState,
  chainSegmentMeasure,
  chainToolReducer,
  initialChainTool,
  type SnapSketchPointer,
} from '../../../../editor/sketch/chain-tool'
import {
  initialRectangleTool,
  type RectangleToolState,
  rectangleToolReducer,
} from '../../../../editor/sketch/rectangle-tool'
import type { SketchPointInference } from '../../../../editor/sketch/sketch-inference'
import {
  hasTyped,
  type SketchToolEnv,
  type SketchTypedValues,
} from '../../../../editor/sketch/tool-types'
import type { Point2 } from '../../../../geometry/vec2'
import type { SketchCurve, SketchVertex } from '../../../../model/sketch'
import type { PdfMeasureVertex } from '../../../model/measurement'
import { flattenVertices, POLYGON_EPSILON_MM } from '../../../model/polygon'
import type { PdfToolMeasurement } from '../../common'
import { measureVerticesOf } from './chain-geometry'

export type ChainDrawMode = 'line' | 'arc' | 'rectangle'
export const CHAIN_DRAW_MODES = ['line', 'arc', 'rectangle'] as const

/** What one step back removed, held for the step forward (B3). */
export type ChainDrawRemoved =
  /** Chain points (two for an arc of more than a half circle) and the curve that led to them. */
  | { kind: 'vertices'; vertices: SketchVertex[]; curve?: SketchCurve }
  /** Arc mode: its own start (no chain yet) or its picked end. Rectangle mode: the first corner. */
  | { kind: 'arc-start' | 'arc-end' | 'corner'; point: Point2 }

export interface ChainDrawState {
  mode: ChainDrawMode
  /** The chain tool: the placed chain (in every mode) and the Line mode's live point. */
  line: ChainToolState
  arc: ArcToolState
  rect: RectangleToolState
  /** The last pointer sample (re-applied when the mode or the chain changes). */
  pointer: SnapSketchPointer | null
  /** What the steps back removed, the last one last (B3); empty after the next placed point. */
  removed: ChainDrawRemoved[]
  /**
   * The ids of the points in the middle of an arc of more than a half circle (two segments): a
   * step back removes such an arc whole.
   */
  splits: string[]
  error: string
}

/** A finished chain: its vertices (bulges on the vertices they start from) and whether closed. */
export interface ChainDrawOutput {
  vertices: PdfMeasureVertex[]
  closed: boolean
}

export interface ChainDrawStep {
  state: ChainDrawState
  output?: ChainDrawOutput
}

export const RECTANGLE_NEEDS_EMPTY_MESSAGE = 'Finish the outline before drawing a rectangle.'

/** The Arc mode's tool: its last step sets the height (A2). */
const freshArc = (): ArcToolState => initialArcTool('height')

export function beginChainDraw(mode: ChainDrawMode = 'line'): ChainDrawState {
  return {
    mode,
    line: initialChainTool(),
    arc: freshArc(),
    rect: initialRectangleTool(),
    pointer: null,
    removed: [],
    splits: [],
    error: '',
  }
}

/** The placed points of the chain (none before the first). */
export const chainDrawVertices = (state: ChainDrawState): PdfMeasureVertex[] =>
  measureVerticesOf(state.line.vertices)

/** Whether a point is placed (a chain started, an arc start or a rectangle corner). */
export const chainDrawBusy = (state: ChainDrawState): boolean =>
  state.line.vertices.length > 0 || !!state.arc.start || !!state.rect.first

const same = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y) <= POLYGON_EPSILON_MM

/** The arc tool from the chain's last point (its start placed), or a fresh one without a chain. */
function seededArc(line: ChainToolState): ArcToolState {
  const last = line.vertices.at(-1)
  return last ? { ...freshArc(), start: { x: last.x, y: last.y } } : freshArc()
}

/** Re-applies the last pointer to the active mode's tool. */
function hovered(state: ChainDrawState, env: SketchToolEnv): ChainDrawState {
  return state.pointer ? chainDrawMove(state, state.pointer, env) : state
}

/** The state with the chain replaced (an arc appended); the arc re-seeded from its new end. */
function withChain(
  state: ChainDrawState,
  vertices: SketchVertex[],
  env: SketchToolEnv,
): ChainDrawState {
  const line: ChainToolState = { ...state.line, vertices, typed: {}, error: '' }
  return hovered({ ...state, line, arc: seededArc(line), removed: [], error: '' }, env)
}

/**
 * The chain with `points` placed after its last point, as one step (Detect's route on a Continue
 * run): a placed pick, so the held steps forward are forgotten (B3).
 */
export function chainDrawAppend(
  state: ChainDrawState,
  points: readonly Point2[],
  env: SketchToolEnv,
): ChainDrawState {
  const added = points.map((point) => ({ id: env.newId(), x: point.x, y: point.y }))
  return withChain(state, [...state.line.vertices, ...added], env)
}

/** Switches the mode; Rectangle only before a chain is started. */
export function chainDrawSetMode(
  state: ChainDrawState,
  mode: ChainDrawMode,
  env: SketchToolEnv,
): ChainDrawState {
  if (mode === state.mode) return state
  if (mode === 'rectangle' && state.line.vertices.length)
    return { ...state, error: RECTANGLE_NEEDS_EMPTY_MESSAGE }
  return hovered(
    {
      ...state,
      mode,
      arc: seededArc(state.line),
      rect: initialRectangleTool(),
      line: { ...state.line, typed: {} },
      removed: [],
      error: '',
    },
    env,
  )
}

/** `A` (A4): Arc from Line or Rectangle, Line from Arc (a picked end is dropped). */
export function chainDrawToggleArc(state: ChainDrawState, env: SketchToolEnv): ChainDrawState {
  return chainDrawSetMode(state, state.mode === 'arc' ? 'line' : 'arc', env)
}

export function chainDrawMove(
  state: ChainDrawState,
  pointer: SnapSketchPointer,
  env: SketchToolEnv,
): ChainDrawState {
  const base = { ...state, pointer, error: '' }
  switch (state.mode) {
    case 'line':
      return { ...base, line: chainToolReducer(state.line, { type: 'move', pointer }, env).state }
    case 'arc':
      return { ...base, arc: arcToolReducer(state.arc, { type: 'move', pointer }, env).state }
    case 'rectangle':
      return {
        ...base,
        rect: rectangleToolReducer(state.rect, { type: 'move', pointer }, env).state,
      }
  }
}

/**
 * Joins an arc's output onto the chain; an arc ending on the first point closes it. Either way the
 * mode is back to Line (A3).
 */
function joinArc(
  state: ChainDrawState,
  arcVertices: SketchVertex[],
  arc: ArcToolState,
  env: SketchToolEnv,
): ChainDrawStep {
  const chain = state.line.vertices.map((v) => ({ ...v }))
  let joined: SketchVertex[]
  if (!chain.length) joined = arcVertices.map((v) => ({ ...v }))
  else {
    const last = chain[chain.length - 1]
    const curve = arcVertices[0]?.curve
    chain[chain.length - 1] = curve ? { ...last, curve: { ...curve } } : last
    joined = [...chain, ...arcVertices.slice(1).map((v) => ({ ...v }))]
  }
  const first = joined[0]
  const end = joined[joined.length - 1]
  if (joined.length >= 3 && first && end && same(first, end)) {
    const vertices = measureVerticesOf(joined.slice(0, -1))
    return { state: reset({ ...state, arc, mode: 'line' }), output: { vertices, closed: true } }
  }
  const splits = [...state.splits, ...arcVertices.slice(1, -1).map((v) => v.id)]
  return { state: withChain({ ...state, arc, splits, mode: 'line' }, joined, env) }
}

/** A fresh drawing in the same mode, keeping the pointer. */
function reset(state: ChainDrawState): ChainDrawState {
  return {
    ...state,
    line: { ...initialChainTool(), pointer: state.line.pointer },
    arc: freshArc(),
    rect: initialRectangleTool(),
    removed: [],
    splits: [],
    error: '',
  }
}

/** Restarts the drawing (after the wrapper committed or dropped the chain). */
export function chainDrawReset(state: ChainDrawState, env: SketchToolEnv): ChainDrawState {
  return hovered(reset(state), env)
}

/** The picks placed so far: chain points, an arc's own start and picked end, a rectangle's corner. */
const pickCount = (state: ChainDrawState): number =>
  state.line.vertices.length +
  (state.arc.start && !state.line.vertices.length ? 1 : 0) +
  (state.arc.end ? 1 : 0) +
  (state.rect.first ? 1 : 0)

/** A step that placed a pick forgets the removed ones (B3). */
function placing(before: ChainDrawState, step: ChainDrawStep): ChainDrawStep {
  if (!step.state.removed.length || pickCount(step.state) === pickCount(before)) return step
  return { ...step, state: { ...step.state, removed: [] } }
}

/** A click (`detail`: the DOM click count). */
export function chainDrawClick(
  state: ChainDrawState,
  pointer: SnapSketchPointer,
  env: SketchToolEnv,
  detail = 1,
): ChainDrawStep {
  return placing(state, clicked(state, pointer, env, detail))
}

function clicked(
  state: ChainDrawState,
  pointer: SnapSketchPointer,
  env: SketchToolEnv,
  detail: number,
): ChainDrawStep {
  switch (state.mode) {
    case 'line': {
      const step = chainToolReducer(state.line, { type: 'click', pointer, detail }, env)
      if (step.output)
        return {
          state: reset({ ...state, pointer }),
          output: { vertices: measureVerticesOf(step.output.vertices), closed: step.output.closed },
        }
      const line = step.done ? initialChainTool() : step.state
      return { state: { ...state, pointer, line, error: line.error } }
    }
    case 'arc': {
      const step = arcToolReducer(state.arc, { type: 'click', pointer }, env)
      if (step.output) return joinArc({ ...state, pointer }, step.output.vertices, step.state, env)
      return { state: { ...state, pointer, arc: step.state, error: step.state.error } }
    }
    case 'rectangle': {
      const step = rectangleToolReducer(state.rect, { type: 'click', pointer }, env)
      if (step.output)
        return {
          state: reset({ ...state, pointer }),
          output: { vertices: measureVerticesOf(step.output.vertices), closed: true },
        }
      return { state: { ...state, pointer, rect: step.state, error: step.state.error } }
    }
  }
}

/**
 * A drag: Rectangle from the press's corner to the release's, Line one segment from the press (or
 * the last point) to the release; Arc takes the release as a click.
 */
export function chainDrawDrag(
  state: ChainDrawState,
  phase: 'drag-start' | 'drag-end',
  pointer: SnapSketchPointer,
  env: SketchToolEnv,
): ChainDrawStep {
  if (state.mode === 'line') {
    const step = chainToolReducer(state.line, { type: phase, pointer }, env)
    if (step.output)
      return {
        state: reset({ ...state, pointer }),
        output: { vertices: measureVerticesOf(step.output.vertices), closed: step.output.closed },
      }
    const line = step.done ? initialChainTool() : step.state
    return placing(state, { state: { ...state, pointer, line, error: line.error } })
  }
  if (state.mode !== 'rectangle')
    return phase === 'drag-end' ? chainDrawClick(state, pointer, env) : { state }
  const step = rectangleToolReducer(state.rect, { type: phase, pointer }, env)
  if (step.output)
    return {
      state: reset({ ...state, pointer }),
      output: { vertices: measureVerticesOf(step.output.vertices), closed: true },
    }
  return placing(state, {
    state: { ...state, pointer, rect: step.state, error: step.state.error },
  })
}

/** Whether a typed value is held in the active mode. */
export function chainDrawHasTyped(state: ChainDrawState): boolean {
  switch (state.mode) {
    case 'line':
      return hasTyped(state.line.typed)
    case 'arc':
      return hasTyped(state.arc.typed)
    case 'rectangle':
      return hasTyped(state.rect.typed)
  }
}

/** The typed values the active mode holds. */
export function chainDrawTyped(state: ChainDrawState): SketchTypedValues {
  switch (state.mode) {
    case 'line':
      return state.line.typed
    case 'arc':
      return state.arc.typed
    case 'rectangle':
      return state.rect.typed
  }
}

/** Typed values (`commit`: the badge's Enter places the point). */
export function chainDrawType(
  state: ChainDrawState,
  values: SketchTypedValues,
  commit: boolean,
  env: SketchToolEnv,
): ChainDrawStep {
  return placing(state, typedStep(state, values, commit, env))
}

function typedStep(
  state: ChainDrawState,
  values: SketchTypedValues,
  commit: boolean,
  env: SketchToolEnv,
): ChainDrawStep {
  const type = commit ? ('type-and-place' as const) : ('type' as const)
  switch (state.mode) {
    case 'line': {
      const step = chainToolReducer(state.line, { type, values }, env)
      if (step.output)
        return {
          state: reset(state),
          output: { vertices: measureVerticesOf(step.output.vertices), closed: step.output.closed },
        }
      return { state: { ...state, line: step.state, error: step.state.error } }
    }
    case 'arc': {
      const step = arcToolReducer(state.arc, { type, values }, env)
      if (step.output) return joinArc(state, step.output.vertices, step.state, env)
      return { state: { ...state, arc: step.state, error: step.state.error } }
    }
    case 'rectangle': {
      const rectValues = { widthMm: values.widthMm, heightMm: values.heightMm }
      const step = rectangleToolReducer(state.rect, { type, values: rectValues }, env)
      if (step.output)
        return {
          state: reset(state),
          output: { vertices: measureVerticesOf(step.output.vertices), closed: true },
        }
      return { state: { ...state, rect: step.state, error: step.state.error } }
    }
  }
}

/** Enter with a typed value held: places the point (the builder's badge Enter). */
export function chainDrawEnterTyped(state: ChainDrawState, env: SketchToolEnv): ChainDrawStep {
  return placing(state, enteredTyped(state, env))
}

function enteredTyped(state: ChainDrawState, env: SketchToolEnv): ChainDrawStep {
  switch (state.mode) {
    case 'line': {
      const step = chainToolReducer(state.line, { type: 'enter' }, env)
      if (step.output)
        return {
          state: reset(state),
          output: { vertices: measureVerticesOf(step.output.vertices), closed: step.output.closed },
        }
      return { state: { ...state, line: step.done ? initialChainTool() : step.state } }
    }
    case 'arc': {
      const step = arcToolReducer(state.arc, { type: 'enter' }, env)
      if (step.output) return joinArc(state, step.output.vertices, step.state, env)
      return { state: { ...state, arc: step.state, error: step.state.error } }
    }
    case 'rectangle': {
      const step = rectangleToolReducer(state.rect, { type: 'enter' }, env)
      if (step.output)
        return {
          state: reset(state),
          output: { vertices: measureVerticesOf(step.output.vertices), closed: true },
        }
      return { state: { ...state, rect: step.state, error: step.state.error } }
    }
  }
}

/**
 * Escape inside the mode: drops typed values, then an arc's picked end or a rectangle's first
 * corner. `handled: false` when there was nothing of the mode's own to drop (the caller decides:
 * finish, or end the tool).
 */
export function chainDrawEscape(
  state: ChainDrawState,
  env: SketchToolEnv,
): { state: ChainDrawState; handled: boolean } {
  if (chainDrawHasTyped(state)) {
    const cleared: ChainDrawState = {
      ...state,
      line: { ...state.line, typed: {} },
      arc: { ...state.arc, typed: {} },
      rect: { ...state.rect, typed: {} },
      error: '',
    }
    return { state: hovered(cleared, env), handled: true }
  }
  if (state.mode === 'arc' && state.arc.end)
    return { state: hovered({ ...state, arc: { ...state.arc, end: null } }, env), handled: true }
  if (state.mode === 'arc' && state.arc.start && !state.line.vertices.length)
    return { state: hovered({ ...state, arc: freshArc() }, env), handled: true }
  if (state.mode === 'rectangle' && state.rect.first)
    return { state: hovered({ ...state, rect: initialRectangleTool() }, env), handled: true }
  // During a Line drag only the segment being dragged goes.
  if (state.mode === 'line' && state.line.drag) {
    const line = chainToolReducer(state.line, { type: 'escape' }, env).state
    return { state: { ...state, line, error: '' }, handled: true }
  }
  return { state, handled: false }
}

/** Whether a step forward has a removed pick to put back (B3). */
export const chainDrawCanStepForward = (state: ChainDrawState): boolean => state.removed.length > 0

/**
 * One step back (B5): a held typed value is cleared first; else Arc drops its picked end and
 * Rectangle its first corner; else the last chain point goes, with the bulge on the point before
 * (an arc of more than a half circle goes whole). The chain keeps its first `floor` points (a
 * continued Linear's, B7). `handled: false` when there was nothing to remove.
 */
export function chainDrawStepBack(
  state: ChainDrawState,
  env: SketchToolEnv,
  floor = 0,
): { state: ChainDrawState; handled: boolean } {
  if (chainDrawHasTyped(state)) return chainDrawEscape(state, env)
  const holding = (entry: ChainDrawRemoved): ChainDrawState => ({
    ...state,
    removed: [...state.removed, entry],
    error: '',
  })
  if (state.mode === 'arc' && state.arc.end) {
    const held = holding({ kind: 'arc-end', point: state.arc.end })
    return { state: hovered({ ...held, arc: { ...state.arc, end: null } }, env), handled: true }
  }
  if (state.mode === 'rectangle' && state.rect.first) {
    const held = holding({ kind: 'corner', point: state.rect.first })
    return { state: hovered({ ...held, rect: initialRectangleTool() }, env), handled: true }
  }
  const { vertices } = state.line
  if (!vertices.length) {
    if (state.mode !== 'arc' || !state.arc.start) return { state, handled: false }
    const held = holding({ kind: 'arc-start', point: state.arc.start })
    return { state: hovered({ ...held, arc: freshArc() }, env), handled: true }
  }
  if (vertices.length <= floor) return { state, handled: false }
  const middle = vertices.at(-2)
  const count = middle && vertices.length - 2 >= floor && state.splits.includes(middle.id) ? 2 : 1
  const curve = vertices.at(-count - 1)?.curve
  let line = state.line
  for (let i = 0; i < count; i++) line = chainToolReducer(line, { type: 'step-back' }, env).state
  const held = holding({
    kind: 'vertices',
    vertices: vertices.slice(-count),
    ...(curve ? { curve } : {}),
  })
  return { state: hovered({ ...held, line, arc: seededArc(line) }, env), handled: true }
}

/** One step forward (B3): the last removed pick is back as it was placed. */
export function chainDrawStepForward(
  state: ChainDrawState,
  env: SketchToolEnv,
): { state: ChainDrawState; handled: boolean } {
  const entry = state.removed.at(-1)
  if (!entry) return { state, handled: false }
  const base: ChainDrawState = { ...state, removed: state.removed.slice(0, -1), error: '' }
  switch (entry.kind) {
    case 'vertices': {
      const chain = [...state.line.vertices]
      const last = chain.at(-1)
      if (last && entry.curve) chain[chain.length - 1] = { ...last, curve: entry.curve }
      const line: ChainToolState = {
        ...state.line,
        vertices: [...chain, ...entry.vertices],
        typed: {},
        error: '',
      }
      return { state: hovered({ ...base, line, arc: seededArc(line) }, env), handled: true }
    }
    case 'arc-start': {
      const arc = { ...freshArc(), start: entry.point }
      return { state: hovered({ ...base, arc }, env), handled: true }
    }
    case 'arc-end': {
      const arc = { ...state.arc, end: entry.point, typed: {} }
      return { state: hovered({ ...base, arc }, env), handled: true }
    }
    case 'corner': {
      const rect = { ...initialRectangleTool(), first: entry.point }
      return { state: hovered({ ...base, rect }, env), handled: true }
    }
  }
}

// ── Preview ──────────────────────────────────────────────────────────────────────────────────

export interface ChainDrawPreview {
  /** The chain through the live point, flattened (the rubber band); empty before a point. */
  rubber: Point2[]
  /** Whether `rubber` is a closed shape (a rectangle). */
  closed: boolean
  /** The chain's vertices with the next segment as the next click would make it (for drafts). */
  vertices: PdfMeasureVertex[]
  /** Placed points (round handles). */
  placed: Point2[]
  /** The live point the next click would place, and its inference. */
  live: Point2 | null
  inference: SketchPointInference | null
  measurements: PdfToolMeasurement[]
}

/** How far the angle badge sits from the segment's start, square to it (CSS px). */
export const ANGLE_BADGE_OFFSET_PX = 28

/** Length and angle badges of the segment `from` → `to`, the angle beside its start. */
export function segmentBadges(from: Point2, to: Point2, mmPerPixel: number): PdfToolMeasurement[] {
  const measure = chainSegmentMeasure(from, to)
  const dx = to.x - from.x
  const dy = to.y - from.y
  const span = Math.hypot(dx, dy) || 1
  const off = ANGLE_BADGE_OFFSET_PX * mmPerPixel
  return [
    {
      field: 'length',
      label: 'Length',
      kind: 'length',
      value: measure.lengthMm,
      at: { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 },
    },
    {
      field: 'angle',
      label: 'Angle',
      kind: 'angle',
      value: measure.angleDegrees,
      // Beside the segment's start, never under the cursor (the builder's sketch badges).
      at: { x: from.x - (dy / span) * off, y: from.y + (dx / span) * off },
    },
  ]
}

/** The height step's badges (A2): Height at the arc's middle, Radius at the chord's. */
function bendBadges(arc: ArcToolState): PdfToolMeasurement[] {
  const bend = arcToolBend(arc)
  if (!bend || !arc.start || !arc.end) return []
  return [
    { field: 'height', label: 'Height', kind: 'length', value: bend.heightMm, at: bend.middle },
    {
      field: 'radius',
      label: 'Radius',
      kind: 'length',
      value: bend.radiusMm,
      at: { x: (arc.start.x + arc.end.x) / 2, y: (arc.start.y + arc.end.y) / 2 },
    },
  ]
}

export function chainDrawPreview(state: ChainDrawState): ChainDrawPreview {
  const placedVertices = chainDrawVertices(state)
  const placed = placedVertices.map((v) => ({ x: v.x, y: v.y }))
  const mmPerPixel = state.pointer?.mmPerPixel ?? 0
  const flatPlaced = placedVertices.length ? flattenVertices(placedVertices, false) : []
  switch (state.mode) {
    case 'line': {
      const { live, inference } = state.line
      const last = placed.at(-1)
      const vertices = live ? [...placedVertices, { x: live.x, y: live.y }] : placedVertices
      return {
        rubber: live && flatPlaced.length ? [...flatPlaced, live] : flatPlaced,
        closed: false,
        vertices,
        placed,
        live,
        inference,
        measurements: last && live ? segmentBadges(last, live, mmPerPixel) : [],
      }
    }
    case 'arc': {
      const preview = arcToolPreview(state.arc)
      const { live, inference } = state.arc
      const curve = preview?.curve ?? preview?.lines[0] ?? []
      const rubber = flatPlaced.length
        ? [...flatPlaced, ...curve.slice(1)]
        : curve.length
          ? [...curve]
          : []
      const start = state.arc.start
      const own = start && !state.line.vertices.length ? [start] : []
      const end = state.arc.end ? [state.arc.end] : []
      return {
        rubber,
        closed: false,
        vertices: placedVertices,
        placed: [...placed, ...own, ...end],
        live,
        inference,
        measurements:
          start && !state.arc.end && live
            ? segmentBadges(start, live, mmPerPixel)
            : bendBadges(state.arc),
      }
    }
    case 'rectangle': {
      const { first, live, inference } = state.rect
      const ring =
        first && live ? [first, { x: live.x, y: first.y }, live, { x: first.x, y: live.y }] : []
      const measurements: PdfToolMeasurement[] =
        first && live
          ? [
              {
                field: 'width',
                label: 'Width',
                kind: 'length',
                value: Math.abs(live.x - first.x),
                at: { x: (first.x + live.x) / 2, y: first.y },
              },
              {
                field: 'height',
                label: 'Height',
                kind: 'length',
                value: Math.abs(live.y - first.y),
                at: { x: live.x, y: (first.y + live.y) / 2 },
              },
            ]
          : []
      return {
        rubber: ring,
        closed: true,
        vertices: ring.map((p) => ({ ...p })),
        placed: first ? [first] : [],
        live,
        inference,
        measurements,
      }
    }
  }
}
