/**
 * Rectangle and ellipse (PDF-2 brief, P2-h) on the sketch engine's Rectangle tool
 * (`rectangleToolReducer`): two clicks at opposite corners or one drag, typed width and height. The
 * ellipse is the one inscribed in the box, as Bluebeam draws it. The box is axis-aligned to the
 * page (`rotationDeg` 0; Rotate and the rotation grip turn it later, decision 4). Stays armed.
 * Shift held (Ortho) keeps the ellipse a circle.
 */
import {
  initialRectangleTool,
  type RectangleToolState,
  rectangleToolReducer,
} from '../../../editor/sketch/rectangle-tool'
import type { SnapSketchPointer } from '../../../editor/sketch/chain-tool'
import { hasTyped, type SketchToolEnv } from '../../../editor/sketch/tool-types'
import { DEFAULT_SNAP_SETTINGS } from '../../../editor/snap/settings'
import type { Point2 } from '../../../geometry/vec2'
import { boxFromCorners } from '../../markups/geometry/box'
import { DEFAULT_CLOUD_ARC_LENGTH_MM, type PdfMarkupStyle } from '../../model/markup'
import {
  applyStyleField,
  markupFromDraft,
  OFF_PAGES_MESSAGE,
  type PdfMarkupDraft,
  type PdfPagePointer,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPreview,
  type PdfToolStep,
  type PdfToolSteps,
  pagePointer,
} from '../common'
import { inferenceMarks, sketchPointerOf, typedValuesWith } from './sketch-bridge'

export type BoxShapeKind = 'rectangle' | 'ellipse'

export interface BoxShapeState {
  kind: BoxShapeKind
  sketch: RectangleToolState
  /** The page of the first corner; null before it. */
  pageId: string | null
  hover: PdfPagePointer | null
  style: PdfMarkupStyle
  error: string
}

export function beginBoxShape(kind: BoxShapeKind, context: PdfToolContext): BoxShapeState {
  return {
    kind,
    sketch: initialRectangleTool(),
    pageId: null,
    hover: null,
    style: context.styles.read(kind),
    error: '',
  }
}

export const boxShapeBusy = (state: BoxShapeState) => !!state.sketch.first

/**
 * What a box drawing takes of Undo and Redo (`PdfHostedTool.steps`): its first corner. A removed
 * corner is not held, so Redo stays the document's.
 */
export const boxShapeSteps = (state: BoxShapeState): PdfToolSteps => ({
  back: boxShapeBusy(state),
  forward: false,
})

let draftCounter = 0
const sketchEnv = (context: PdfToolContext): SketchToolEnv => ({
  newId: context.newId ?? (() => `b${++draftCounter}`),
})

/** The draft of the box with corners `a` and `b`, or null when it has no area. */
export function boxShapeDraft(
  state: Pick<BoxShapeState, 'kind' | 'style'>,
  pageId: string,
  a: Point2,
  b: Point2,
): PdfMarkupDraft | null {
  const box = boxFromCorners(a, b)
  if (!(box.widthMm > 0) || !(box.heightMm > 0)) return null
  return {
    kind: state.kind,
    pageId,
    style: state.style,
    geometry: { box, cloudy: false, arcLengthMm: DEFAULT_CLOUD_ARC_LENGTH_MM },
  }
}

/**
 * The sketch pointer of a sample. Shift on an ellipse with its first corner placed (Ortho): the
 * opposite corner is squared from the first, so the ellipse is a circle. Its side is the longer
 * one of the box to the snapped cursor, or the one typed value; two typed values stay as typed.
 */
function boxPointer(
  state: BoxShapeState,
  sample: PdfPagePointer,
  context: PdfToolContext,
): SnapSketchPointer {
  const pointer = sketchPointerOf(sample)
  const { first, typed } = state.sketch
  if (state.kind !== 'ellipse' || !sample.shift || !first) return pointer
  if (typed.widthMm !== undefined && typed.heightMm !== undefined) return pointer
  const aim = rectangleToolReducer(state.sketch, { type: 'move', pointer }, sketchEnv(context))
    .state.live
  if (!aim) return pointer
  const dx = aim.x - first.x,
    dy = aim.y - first.y
  const side = Math.abs(typed.widthMm ?? typed.heightMm ?? Math.max(Math.abs(dx), Math.abs(dy)))
  return {
    ...pointer,
    input: { x: first.x + (dx < 0 ? -side : side), y: first.y + (dy < 0 ? -side : side) },
    // The squared corner is final: snapping it again would take it off the square.
    snap: { ...(sample.snap ?? DEFAULT_SNAP_SETTINGS), master: false },
  }
}

function withSample(
  state: BoxShapeState,
  sample: PdfPagePointer,
  context: PdfToolContext,
): BoxShapeState {
  const step = rectangleToolReducer(
    state.sketch,
    { type: 'move', pointer: boxPointer(state, sample, context) },
    sketchEnv(context),
  )
  return { ...state, sketch: step.state, hover: sample }
}

function settle(
  state: BoxShapeState,
  sketchStep: ReturnType<typeof rectangleToolReducer>,
): PdfToolStep<BoxShapeState> {
  const pageId = state.pageId ?? state.hover?.page.pageId ?? null
  if (sketchStep.output && pageId) {
    const { vertices } = sketchStep.output
    const draft = boxShapeDraft(state, pageId, { ...vertices[0] }, { ...vertices[2] })
    const next: BoxShapeState = { ...state, sketch: sketchStep.state, pageId: null, error: '' }
    return draft ? { state: next, commit: [draft] } : { state: next }
  }
  const sketch = sketchStep.state
  const next: BoxShapeState = {
    ...state,
    sketch,
    pageId: sketch.first ? state.pageId : null,
    error: sketch.error,
  }
  if (sketchStep.done) return { state: next, done: true }
  return { state: next, ...(sketch.error ? { error: sketch.error } : {}) }
}

/**
 * The state without its corner and typed values, as two Escapes leave it (the cursor kept), and
 * without its page.
 */
function dropped(state: BoxShapeState, env: SketchToolEnv): BoxShapeState {
  let sketch = state.sketch
  if (hasTyped(sketch.typed)) sketch = rectangleToolReducer(sketch, { type: 'escape' }, env).state
  if (sketch.first) sketch = rectangleToolReducer(sketch, { type: 'escape' }, env).state
  return { ...state, sketch, pageId: null, error: '' }
}

export function reduceBoxShape(
  state: BoxShapeState,
  event: PdfToolEvent,
  context: PdfToolContext,
): PdfToolStep<BoxShapeState> {
  const env = sketchEnv(context)
  switch (event.type) {
    case 'move':
    case 'drag': {
      const sample = pagePointer(event.pointer, context, state.pageId)
      if (!sample) return { state: { ...state, hover: null, error: '' } }
      return { state: withSample({ ...state, error: '' }, sample, context) }
    }
    case 'click':
    case 'drag-start':
    case 'drag-end': {
      const sample = pagePointer(event.pointer, context, state.pageId)
      if (!sample)
        return { state: { ...state, error: OFF_PAGES_MESSAGE }, error: OFF_PAGES_MESSAGE }
      const hovered = withSample(state, sample, context)
      const step = rectangleToolReducer(
        hovered.sketch,
        { type: event.type, pointer: boxPointer(state, sample, context) },
        env,
      )
      const placed = !hovered.sketch.first && !!step.state.first
      return settle(placed ? { ...hovered, pageId: sample.page.pageId } : hovered, step)
    }
    case 'step-back':
      // The first corner goes, a held typed value first, as on Escape; with none placed nothing.
      // Sent only to the tools that give `boxShapeSteps`.
      if (!boxShapeBusy(state)) return { state }
      return settle(state, rectangleToolReducer(state.sketch, { type: 'escape' }, env))
    case 'step-forward':
    case 'double-click':
      return { state }
    case 'enter': {
      // A typed width and height place the box; otherwise Enter is the bar's Done, which leaves the
      // tool, a placed corner with it.
      const step = rectangleToolReducer(state.sketch, { type: 'enter' }, env)
      if (step.output) return settle(state, step)
      return { state: dropped(state, env), done: true }
    }
    // The bar's Discard corner (TF6): the corner goes with any typed value; the tool stays.
    case 'drop-draft':
      return { state: dropped(state, env) }
    case 'escape':
      return settle(state, rectangleToolReducer(state.sketch, { type: 'escape' }, env))
    case 'finish':
    case 'cancel':
      return {
        state: { ...state, sketch: initialRectangleTool(), pageId: null, error: '' },
        done: true,
      }
    case 'typed': {
      const style = applyStyleField(state.style, event.input.field, event.input.value)
      if (style) return { state: { ...state, style } }
      const typed = typedValuesWith(state.sketch.typed, event.input)
      if (!typed) return { state }
      const values = { widthMm: typed.widthMm, heightMm: typed.heightMm }
      return settle(
        state,
        rectangleToolReducer(
          state.sketch,
          { type: event.input.commit ? 'type-and-place' : 'type', values },
          env,
        ),
      )
    }
  }
}

export function boxShapePreview(state: BoxShapeState): PdfToolPreview | null {
  const sample = state.hover
  const pageId = state.pageId ?? sample?.page.pageId ?? null
  if (!pageId) return null
  const { first, live, inference, typed } = state.sketch
  const draft = first && live ? boxShapeDraft(state, pageId, first, live) : null
  const marks = inferenceMarks(hasTyped(typed) ? null : inference, live)
  const measurements: PdfToolPreview['measurements'] = []
  if (first && live) {
    measurements.push(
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
    )
  }
  return {
    pageId,
    drafts: draft ? [markupFromDraft(draft, { id: 'pdf-tool-draft', author: '', now: '' })] : [],
    markers: [
      ...(first ? [{ at: first, role: 'vertex' as const }] : []),
      ...(marks.cursor ? [marks.cursor] : []),
    ],
    guides: marks.guides,
    measurements,
  }
}
