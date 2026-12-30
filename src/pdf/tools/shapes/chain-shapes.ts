/**
 * Line, arrow, polyline, polygon and cloud (PDF-2 brief, P2-h) on the sketch engine's Line tool
 * (`chainToolReducer`): clicks place points with the rubber band, the angle increment, snapping
 * to markups and typed length and angle.
 *
 * - Line and arrow: the second point commits (the Line tool's two-point mode). With the Line
 *   tool's Chain switch on (off at each start), the next line starts at that point; Enter, a
 *   double-click or Escape ends the chain.
 * - Polyline: Enter, a double-click or Escape finishes with two or more points; a click on the
 *   first point closes it (the first point is repeated).
 * - Polygon and cloud: Enter, a double-click, Escape or a click on the first point closes it with
 *   three or more points.
 *
 * - Polyline and polygon: `A` makes the next segment an arc from the last point (or from a first
 *   click): its end, then its height off the chord (the builder's Arc with `third: 'height'`,
 *   Height or Radius typed); then Line again. An arc ending on the first point closes the shape.
 *   Arcs are saved as bulges (PDF schema 11).
 *
 * Every tool stays armed for the next markup. The page is the page of the first point; later
 * points may lie past its edge (decision 6).
 *
 * Step back and forward: Backspace, Delete and Undo clear a held typed value, else remove the last
 * point; Redo puts it back. Removing the first point frees the page and the tool stays. The next
 * placed point or the end of the drawing forgets the removed points. Scale region, Link region and
 * Calibrate run on this reducer and take the same steps.
 *
 * Detect: the Polyline and Cloud markup tools alone, through `./chain-shapes-detect.ts` in front of
 * this file's steps. This file holds only the slice, off: Line, Arrow, Calibrate, Scale region,
 * Link region, Snapshot and Fill area (whose Boundary pen is a polyline here too) call it directly
 * and have none. It stays free of Detect's layer, which loads the sketch session: the headless
 * runner loads this file through the link tool.
 */
import {
  type ArcToolState,
  arcToolBend,
  arcToolPreview,
  arcToolReducer,
  initialArcTool,
} from '../../../editor/sketch/arc-tool'
import {
  type ChainToolState,
  chainSegmentMeasure,
  chainToolReducer,
  initialChainTool,
} from '../../../editor/sketch/chain-tool'
import { EMPTY_SNAP_HOLD } from '../../../editor/sketch/sketch-inference'
import { hasTyped, type SketchToolEnv } from '../../../editor/sketch/tool-types'
import type { Point2 } from '../../../geometry/vec2'
import type { SketchVertex } from '../../../model/sketch'
import type { PdfMeasureVertex } from '../../model/measurement'
import { POLYGON_EPSILON_MM } from '../../model/polygon'
import {
  DEFAULT_CLOUD_ARC_LENGTH_MM,
  defaultLineEnds,
  type PdfLineEndSizes,
  type PdfLineEnds,
  type PdfMarkupStyle,
  savedLineEndSizes,
  takesLineEnds,
} from '../../model/markup'
import {
  applyLineEndField,
  applyLineEndSizeField,
  applyStyleField,
  markupFromDraft,
  OFF_PAGES_MESSAGE,
  PDF_ARC_TOGGLE_FIELD,
  type PdfMarkupDraft,
  type PdfPagePointer,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolMeasurement,
  type PdfToolPreview,
  type PdfToolStep,
  type PdfToolSteps,
  pagePointer,
  pagePointerOnPage,
  toolLineEndSizes,
  toolLineEnds,
} from '../common'
import { ANGLE_BADGE_OFFSET_PX, segmentBadges } from '../measure/chain/chain-drawing'
import { beginDetection, type DetectState, freshDetection } from '../detect/detect-host'
import { inferenceMarks, sketchPointerOf, typedValuesWith } from './sketch-bridge'
import { moveTouchBox, startTouchBox, type TouchBox, touchBoxPoints } from './touch-box-cloud'

export type ChainShapeKind = 'line' | 'arrow' | 'polyline' | 'polygon' | 'cloud'

/** A point a step back removed, with the page the drawing was on (B3, B6). */
export interface ChainShapeRemoved {
  vertex: SketchVertex
  pageId: string | null
  /** The arc that led to the point (the bulge the point before lost). */
  curve?: SketchVertex['curve']
}

export interface ChainShapeState {
  kind: ChainShapeKind
  sketch: ChainToolState
  /** What the steps back removed, the last one last; empty after the next placed point. */
  removed: ChainShapeRemoved[]
  /** The page of the first point; null before it. */
  pageId: string | null
  /** The page under the cursor (before the first point) or the markup's page. */
  hover: PdfPagePointer | null
  style: PdfMarkupStyle
  /** Line and arrow: the ends in the bar; no other kind has them. */
  lineEnds?: PdfLineEnds
  /** Line and arrow: the ends' sizes in the bar (ES4); null is Auto. */
  endSizesMm?: PdfLineEndSizes
  /** Line: each line starts at the end of the one before (the bar's Chain switch). */
  chain: boolean
  /** Polyline and polygon: the Arc mode's tool while the next segment is an arc (A1); else null. */
  arc: ArcToolState | null
  /** The points in the middle of an arc of more than a half circle: a step back removes both. */
  splits: string[]
  /** Cloud: the box a finger's drag from nothing is drawing (`./touch-box-cloud.ts`), else null. */
  touchBox: TouchBox | null
  /** Detect: off unless the Polyline or Cloud markup tool began it. */
  detection: DetectState
  error: string
}

/** The bar's Chain switch (`TypedInput.field`). */
export const CHAIN_FIELD = 'chain'
/** Polyline's and polygon's Draw field (`'line' | 'arc'`), beside `A` (A4). */
export const SHAPE_DRAW_FIELD = 'shape.draw'

export const POLYGON_MINIMUM_MESSAGE = 'A polygon needs at least three points.'
export const CLOUD_MINIMUM_MESSAGE = 'A cloud needs at least three points.'

const twoPoint = (kind: ChainShapeKind) => kind === 'line' || kind === 'arrow'
const closedKind = (kind: ChainShapeKind) => kind === 'polygon' || kind === 'cloud'
/** The kinds that take arcs (A1): clouds stay straight, lines and arrows have no bulge. */
export const arcKind = (kind: ChainShapeKind) => kind === 'polyline' || kind === 'polygon'

export function beginChainShape(kind: ChainShapeKind, context: PdfToolContext): ChainShapeState {
  return {
    kind,
    sketch: initialChainTool(twoPoint(kind)),
    removed: [],
    pageId: null,
    hover: null,
    style: context.styles.read(kind),
    ...(takesLineEnds(kind)
      ? {
          lineEnds: toolLineEnds(context.styles, kind),
          endSizesMm: toolLineEndSizes(context.styles, kind),
        }
      : {}),
    chain: false,
    arc: null,
    splits: [],
    touchBox: null,
    detection: beginDetection({ on: false }),
    error: '',
  }
}

export const chainShapeBusy = (state: ChainShapeState) =>
  state.sketch.vertices.length > 0 || !!state.arc?.start

/** The points drawn so far, an Arc's own start counted as the first (polyline, A1). */
export const chainShapePointCount = (state: ChainShapeState): number =>
  state.sketch.vertices.length || (state.arc?.start ? 1 : 0)

/**
 * Whether Enter is the bar's Done now and ends the Line, Arrow, Polyline or Cloud markup tool:
 * nothing drawn, or a line's or arrow's start point alone (with Chain off and nothing typed), which
 * has no step of its own. The other tools on this reducer keep their Enter: the shape tools ask
 * (`./index.ts`).
 */
export function chainShapeEnterEnds(state: ChainShapeState): boolean {
  if (!chainShapeBusy(state)) return true
  return twoPoint(state.kind) && !state.chain && !hasTyped(state.sketch.typed)
}

/** What the drawing takes of Undo and Redo (`PdfHostedTool.steps`). */
export const chainShapeSteps = (state: ChainShapeState): PdfToolSteps => ({
  back: chainShapeBusy(state),
  forward: state.removed.length > 0,
})

let draftCounter = 0
export const sketchEnv = (context: PdfToolContext): SketchToolEnv => ({
  newId: context.newId ?? (() => `v${++draftCounter}`),
})

/** A drawn point as saved: an arc's bulge on the point it starts from (polyline, polygon). */
const savedPoint = (p: Point2 & Pick<Partial<SketchVertex>, 'curve'>): PdfMeasureVertex =>
  p.curve?.kind === 'arc' && p.curve.bulge
    ? { x: p.x, y: p.y, bulge: p.curve.bulge }
    : { x: p.x, y: p.y }

/** The draft of `points` on `pageId`, or null when there are too few points for the kind. */
export function chainShapeDraft(
  state: Pick<ChainShapeState, 'kind' | 'style' | 'lineEnds' | 'endSizesMm'>,
  pageId: string,
  points: readonly (Point2 & Pick<Partial<SketchVertex>, 'curve'>)[],
  closedByClick = false,
): PdfMarkupDraft | null {
  const copy = points.map((p) => ({ x: p.x, y: p.y }))
  const bent = points.map(savedPoint)
  const { kind, style, lineEnds } = state
  switch (kind) {
    case 'line':
    case 'arrow': {
      if (copy.length < 2) return null
      const endSizesMm = savedLineEndSizes(state.endSizesMm)
      return {
        kind,
        pageId,
        style,
        geometry: {
          start: copy[0],
          end: copy.at(-1)!,
          lineEnds: lineEnds ?? defaultLineEnds(kind),
          ...(endSizesMm ? { endSizesMm } : {}),
        },
      }
    }
    case 'polyline':
      if (copy.length < 2) return null
      return {
        kind,
        pageId,
        style,
        geometry: { points: closedByClick ? [...bent, { ...copy[0] }] : bent },
      }
    case 'polygon':
      // Two points joined by an arc and closed by another (a circle) make a polygon too.
      if (copy.length < 3 && !(copy.length === 2 && bent.every((p) => p.bulge))) return null
      return { kind, pageId, style, geometry: { points: bent } }
    case 'cloud':
      if (copy.length < 3) return null
      return {
        kind,
        pageId,
        style,
        geometry: { points: copy, arcLengthMm: DEFAULT_CLOUD_ARC_LENGTH_MM },
      }
  }
}

/** A fresh drawing on no page, keeping the style, line ends and the last sample. */
function restarted(state: ChainShapeState, context: PdfToolContext): ChainShapeState {
  const next: ChainShapeState = {
    ...state,
    sketch: initialChainTool(twoPoint(state.kind)),
    removed: [],
    pageId: null,
    arc: null,
    splits: [],
    touchBox: null,
    detection: freshDetection(state.detection),
    error: '',
  }
  return state.hover ? withSample(next, state.hover, context) : next
}

/** The next line of a chain: a drawing on `pageId` whose first point is `start`. */
function continued(
  state: ChainShapeState,
  pageId: string,
  start: Point2,
  context: PdfToolContext,
): ChainShapeState {
  const next: ChainShapeState = {
    ...state,
    sketch: {
      ...initialChainTool(true),
      vertices: [{ id: sketchEnv(context).newId(), x: start.x, y: start.y }],
    },
    removed: [],
    pageId,
    arc: null,
    splits: [],
    error: '',
  }
  return state.hover ? withSample(next, state.hover, context) : next
}

/** Applies a page sample to the sketch tool, or to the Arc mode's (a hover). */
function withSample(
  state: ChainShapeState,
  sample: PdfPagePointer,
  context: PdfToolContext,
): ChainShapeState {
  if (state.arc) {
    const pointer = sketchPointerOf(sample)
    const arc = arcToolReducer(state.arc, { type: 'move', pointer }, sketchEnv(context)).state
    return { ...state, arc, hover: sample }
  }
  const step = chainToolReducer(
    state.sketch,
    { type: 'move', pointer: sketchPointerOf(sample) },
    sketchEnv(context),
  )
  return { ...state, sketch: step.state, hover: sample }
}

/** The last placed point (the drawing start of the next segment: perpendicular feet), or null. */
function lastVertex(state: ChainShapeState): Point2 | null {
  const last = state.sketch.vertices.at(-1)
  return last ? { x: last.x, y: last.y } : (state.arc?.start ?? null)
}

/** The Arc mode's tool from the last point (its start placed), or a fresh one without a point. */
function seededArc(sketch: ChainToolState): ArcToolState {
  const last = sketch.vertices.at(-1)
  const arc = initialArcTool('height')
  return last ? { ...arc, start: { x: last.x, y: last.y } } : arc
}

/** `A` (A4): Arc from Line, Line from Arc (a picked end is dropped); polylines and polygons only. */
function toggledArc(state: ChainShapeState, context: PdfToolContext): ChainShapeState {
  if (!arcKind(state.kind)) return state
  const next: ChainShapeState = {
    ...state,
    arc: state.arc ? null : seededArc(state.sketch),
    sketch: { ...state.sketch, typed: {} },
    error: '',
  }
  return state.hover ? withSample(next, state.hover, context) : next
}

const samePoint = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y) <= POLYGON_EPSILON_MM

/**
 * Joins an arc onto the drawing and goes back to Line (A3). An arc ending on the first point closes
 * the shape and commits it (a polyline repeats its first point, as a closing click does).
 */
function joinArc(
  state: ChainShapeState,
  arcVertices: SketchVertex[],
  context: PdfToolContext,
): PdfToolStep<ChainShapeState> {
  const chain = state.sketch.vertices.map((v) => ({ ...v }))
  let joined: SketchVertex[]
  if (!chain.length) joined = arcVertices.map((v) => ({ ...v }))
  else {
    const last = chain[chain.length - 1]
    const curve = arcVertices[0]?.curve
    chain[chain.length - 1] = curve ? { ...last, curve: { ...curve } } : last
    joined = [...chain, ...arcVertices.slice(1).map((v) => ({ ...v }))]
  }
  const first = joined[0]
  const end = joined.at(-1)
  const pageId = state.pageId ?? state.hover?.page.pageId ?? null
  if (pageId && first && end && joined.length >= 3 && samePoint(first, end)) {
    const points = state.kind === 'polygon' ? joined.slice(0, -1) : joined
    const draft = chainShapeDraft(state, pageId, points)
    if (draft) return { state: restarted(state, context), commit: [draft] }
  }
  const splits = [...state.splits, ...arcVertices.slice(1, -1).map((v) => v.id)]
  const next: ChainShapeState = {
    ...state,
    sketch: { ...state.sketch, vertices: joined, typed: {}, hold: EMPTY_SNAP_HOLD, error: '' },
    arc: null,
    splits,
    removed: [],
    pageId,
    error: '',
  }
  return { state: state.hover ? withSample(next, state.hover, context) : next }
}

/** A click (or typed Enter) in the Arc mode: places its start or end, or bends and joins it. */
function arcStep(
  state: ChainShapeState,
  arcStep: ReturnType<typeof arcToolReducer>,
  context: PdfToolContext,
  pageId: string | null,
): PdfToolStep<ChainShapeState> {
  if (arcStep.output) return joinArc({ ...state, pageId }, arcStep.output.vertices, context)
  const arc = arcStep.state
  // The arc's own start is the drawing's first point: it fixes the page (B6 frees it again).
  const placedStart = !state.arc?.start && !!arc.start
  const placedEnd = !state.arc?.end && !!arc.end
  const error = arc.error
  return {
    state: {
      ...state,
      arc,
      pageId: arc.start || state.sketch.vertices.length ? pageId : null,
      removed: placedStart || placedEnd ? [] : state.removed,
      error,
    },
    ...(error ? { error } : {}),
  }
}

/** Takes the sketch tool's output (or end) as a commit and restarts. */
function settle(
  state: ChainShapeState,
  sketchStep: ReturnType<typeof chainToolReducer>,
  context: PdfToolContext,
  options: { endIfEmpty?: boolean } = {},
): PdfToolStep<ChainShapeState> {
  const pageId = state.pageId ?? state.hover?.page.pageId ?? null
  if (sketchStep.output && pageId) {
    const { vertices, closed } = sketchStep.output
    const draft = chainShapeDraft(state, pageId, vertices, closed)
    if (!draft) {
      const message = state.kind === 'cloud' ? CLOUD_MINIMUM_MESSAGE : POLYGON_MINIMUM_MESSAGE
      return { state: { ...state, error: message }, error: message }
    }
    const end = vertices.at(-1)
    const next =
      state.chain && state.kind === 'line' && end
        ? continued(state, pageId, end, context)
        : restarted(state, context)
    return { state: next, commit: [draft] }
  }
  if (sketchStep.done) {
    // The sketch tool ended without output (Escape with too few points, Cancel).
    if (options.endIfEmpty) return { state: restarted(state, context), done: true }
    return { state: restarted(state, context) }
  }
  const sketch = sketchStep.state
  const error = sketch.error
  // A placed point forgets the removed ones (B3).
  const placed = sketch.vertices.length !== state.sketch.vertices.length
  const removed = placed ? [] : state.removed
  return { state: { ...state, sketch, removed, error }, ...(error ? { error } : {}) }
}

/** Ends a closed kind with fewer than three points: keeps them and says why. */
function refuseShortClosed(state: ChainShapeState): PdfToolStep<ChainShapeState> | null {
  if (!closedKind(state.kind) || state.sketch.vertices.length >= 3) return null
  const message = state.kind === 'cloud' ? CLOUD_MINIMUM_MESSAGE : POLYGON_MINIMUM_MESSAGE
  return { state: { ...state, error: message }, error: message }
}

/** Finishes what can be kept: an open polyline of two points, a closed shape of three. */
function finishDrawing(
  state: ChainShapeState,
  context: PdfToolContext,
): { commit?: PdfMarkupDraft[]; state: ChainShapeState } {
  const pageId = state.pageId
  const draft =
    pageId && !twoPoint(state.kind) ? chainShapeDraft(state, pageId, state.sketch.vertices) : null
  return { state: restarted(state, context), ...(draft ? { commit: [draft] } : {}) }
}

export function reduceChainShape(
  state: ChainShapeState,
  event: PdfToolEvent,
  context: PdfToolContext,
): PdfToolStep<ChainShapeState> {
  const env = sketchEnv(context)
  switch (event.type) {
    case 'move':
    case 'drag': {
      const sample = pagePointer(event.pointer, context, state.pageId, lastVertex(state))
      if (!sample) return { state: { ...state, hover: null, error: '' } }
      const touchBox =
        event.type === 'drag' && state.touchBox
          ? moveTouchBox(state.touchBox, sample, env)
          : state.touchBox
      return { state: withSample({ ...state, touchBox, error: '' }, sample, context) }
    }
    case 'drag-start': {
      // A press-drag-release draws one segment: from the press, or from the last point of a run.
      // Arc mode takes only the release, as a click.
      if (state.arc) return { state }
      const sample = pagePointer(event.pointer, context, state.pageId, lastVertex(state))
      if (!sample) return { state }
      const hovered = withSample(state, sample, context)
      const first = hovered.sketch.vertices.length === 0
      const sketchStep = chainToolReducer(
        hovered.sketch,
        { type: 'drag-start', pointer: sketchPointerOf(sample) },
        env,
      )
      const placed = first && sketchStep.state.vertices.length > 0
      const boxes = placed && state.kind === 'cloud' && event.pointer.pointerType === 'touch'
      const touchBox = boxes ? startTouchBox(sample, env) : null
      return settle(
        placed ? { ...hovered, touchBox, pageId: sample.page.pageId } : { ...hovered, touchBox },
        sketchStep,
        context,
      )
    }
    case 'click':
    case 'drag-end': {
      // The second press of a double-click places nothing (B9): `double-click` follows and ends
      // the drawing (its point is rarely the first press's to the last digit).
      if (event.type === 'click' && (event.presses ?? 1) >= 2) return { state }
      const sample = pagePointer(event.pointer, context, state.pageId, lastVertex(state))
      if (!sample)
        return { state: { ...state, error: OFF_PAGES_MESSAGE }, error: OFF_PAGES_MESSAGE }
      if (event.type === 'drag-end' && state.touchBox && state.sketch.drag && state.pageId) {
        const box = moveTouchBox(state.touchBox, sample, env)
        const points = touchBoxPoints(box, sample.mmPerPixel)
        const draft = points && chainShapeDraft(state, state.pageId, points)
        if (draft)
          return { state: restarted({ ...state, hover: sample }, context), commit: [draft] }
      }
      const hovered = withSample(state, sample, context)
      if (hovered.arc) {
        if (!hovered.arc.live) return { state: hovered }
        const step = arcToolReducer(
          hovered.arc,
          { type: 'click', pointer: sketchPointerOf(sample) },
          env,
        )
        return arcStep(hovered, step, context, hovered.pageId ?? sample.page.pageId)
      }
      const first = hovered.sketch.vertices.length === 0
      const live = hovered.sketch.live
      if (!live) return { state: hovered }
      const sketchStep = chainToolReducer(
        hovered.sketch,
        event.type === 'drag-end'
          ? { type: 'drag-end', pointer: sketchPointerOf(sample) }
          : { type: 'click', pointer: sketchPointerOf(sample), detail: event.detail ?? 1 },
        env,
      )
      const placed = first && sketchStep.state.vertices.length > 0
      const next = placed ? { ...hovered, pageId: sample.page.pageId } : hovered
      return settle(next, sketchStep, context)
    }
    case 'step-back': {
      // B5: a held typed value is cleared first.
      if (state.arc && hasTyped(state.arc.typed))
        return { state: { ...state, arc: { ...state.arc, typed: {} }, error: '' } }
      if (hasTyped(state.sketch.typed))
        return settle(state, chainToolReducer(state.sketch, { type: 'escape' }, env), context)
      // Arc mode (B5): its picked end, then its own start (no point placed yet).
      if (state.arc?.end)
        return { state: { ...state, arc: { ...state.arc, end: null }, error: '' } }
      if (state.arc?.start && !state.sketch.vertices.length)
        return { state: { ...state, arc: initialArcTool('height'), pageId: null, error: '' } }
      const vertex = state.sketch.vertices.at(-1)
      if (!vertex) return { state }
      // An arc of more than a half circle (two segments) goes whole.
      const middle = state.sketch.vertices.at(-2)
      const count = middle && state.splits.includes(middle.id) ? 2 : 1
      let sketch = state.sketch
      const removed = [...state.removed]
      for (let i = 0; i < count; i++) {
        const gone = sketch.vertices.at(-1)!
        const curve = sketch.vertices.at(-2)?.curve
        sketch = chainToolReducer(sketch, { type: 'step-back' }, env).state
        // The point before loses the arc that led to `gone`.
        const before = sketch.vertices.at(-1)
        if (before?.curve) {
          const { curve: _curve, ...plain } = before
          sketch = { ...sketch, vertices: [...sketch.vertices.slice(0, -1), plain] }
        }
        removed.push({ vertex: gone, pageId: state.pageId, ...(curve ? { curve } : {}) })
      }
      // B6: without its first point the drawing is on no page, and the tool stays armed.
      const pageId = sketch.vertices.length ? state.pageId : null
      const arc = state.arc ? seededArc(sketch) : null
      return { state: { ...state, sketch, arc, removed, pageId, error: '' } }
    }
    case 'step-forward': {
      const back = state.removed.at(-1)
      if (!back) return { state }
      const chain = [...state.sketch.vertices]
      const last = chain.at(-1)
      if (last && back.curve) chain[chain.length - 1] = { ...last, curve: back.curve }
      const next: ChainShapeState = {
        ...state,
        arc: state.arc ? seededArc({ ...state.sketch, vertices: [...chain, back.vertex] }) : null,
        sketch: {
          ...state.sketch,
          vertices: [...chain, back.vertex],
          typed: {},
          hold: EMPTY_SNAP_HOLD,
          error: '',
        },
        removed: state.removed.slice(0, -1),
        pageId: state.pageId ?? back.pageId,
        error: '',
      }
      // The cursor read on the page the point is back on (it may have moved to another, B6).
      const hover =
        state.hover && next.pageId
          ? pagePointerOnPage(state.hover, context, next.pageId, lastVertex(next))
          : state.hover
      return { state: hover ? withSample(next, hover, context) : next }
    }
    case 'double-click':
    case 'enter': {
      if (event.type === 'enter' && state.arc && hasTyped(state.arc.typed))
        return arcStep(
          state,
          arcToolReducer(state.arc, { type: 'enter' }, env),
          context,
          state.pageId ?? state.hover?.page.pageId ?? null,
        )
      if (event.type === 'enter' && hasTyped(state.sketch.typed) && state.sketch.vertices.length)
        return settle(state, chainToolReducer(state.sketch, { type: 'enter' }, env), context)
      if (!chainShapeBusy(state)) return { state }
      const short = refuseShortClosed(state)
      if (short) return short
      // A chained line waiting for its end: the chain ends there.
      if (twoPoint(state.kind))
        return state.chain ? { state: restarted(state, context) } : { state }
      const finished = finishDrawing(state, context)
      return { state: finished.state, ...(finished.commit ? { commit: finished.commit } : {}) }
    }
    case 'escape': {
      // Arc mode: typed values, then the picked end, then its own start; else as Line.
      if (
        state.arc &&
        (hasTyped(state.arc.typed) || state.arc.end || !state.sketch.vertices.length)
      ) {
        const step = arcToolReducer(state.arc, { type: 'escape' }, env)
        if (!step.done) {
          const pageId = step.state.start || state.sketch.vertices.length ? state.pageId : null
          return { state: { ...state, arc: step.state, pageId, error: '' } }
        }
        if (!state.arc.start) return { state: restarted(state, context), done: true }
        return { state: { ...state, arc: initialArcTool('height'), pageId: null, error: '' } }
      }
      if (state.sketch.drag) {
        // During a drag only the dragged segment goes; without a point the drawing is on no page.
        const step = settle(state, chainToolReducer(state.sketch, { type: 'escape' }, env), context)
        return step.state.sketch.vertices.length
          ? step
          : { ...step, state: { ...step.state, pageId: null } }
      }
      if (hasTyped(state.sketch.typed))
        return settle(state, chainToolReducer(state.sketch, { type: 'escape' }, env), context)
      if (!chainShapeBusy(state)) return { state: restarted(state, context), done: true }
      // Keep what can be kept; too few points are dropped.
      const finished = finishDrawing(state, context)
      return { state: finished.state, ...(finished.commit ? { commit: finished.commit } : {}) }
    }
    case 'finish': {
      const finished = finishDrawing(state, context)
      return { ...finished, done: true }
    }
    case 'cancel':
      return { state: restarted(state, context), done: true }
    // The bar's red Drop: the points go unsaved, the tool stays.
    case 'drop-draft':
      return { state: restarted(state, context) }
    case 'typed': {
      if (event.input.field === CHAIN_FIELD)
        return { state: { ...state, chain: event.input.value === true } }
      if (event.input.field === PDF_ARC_TOGGLE_FIELD) return { state: toggledArc(state, context) }
      if (event.input.field === SHAPE_DRAW_FIELD)
        return {
          state: (event.input.value === 'arc') === !!state.arc ? state : toggledArc(state, context),
        }
      const style = applyStyleField(state.style, event.input.field, event.input.value)
      if (style) return { state: { ...state, style } }
      const lineEnds =
        state.lineEnds && applyLineEndField(state.lineEnds, event.input.field, event.input.value)
      if (lineEnds) return { state: { ...state, lineEnds } }
      const endSizesMm =
        state.endSizesMm &&
        applyLineEndSizeField(state.endSizesMm, event.input.field, event.input.value)
      if (endSizesMm) return { state: { ...state, endSizesMm } }
      if (state.arc) {
        const held = typedValuesWith(state.arc.typed, event.input)
        if (!held) return { state }
        const step = arcToolReducer(
          state.arc,
          { type: event.input.commit ? 'type-and-place' : 'type', values: held },
          env,
        )
        return arcStep(state, step, context, state.pageId ?? state.hover?.page.pageId ?? null)
      }
      const typed = typedValuesWith(state.sketch.typed, event.input)
      if (!typed) return { state }
      const sketchStep = chainToolReducer(
        state.sketch,
        { type: event.input.commit ? 'type-and-place' : 'type', values: typed },
        env,
      )
      return settle(state, sketchStep, context)
    }
  }
}

/**
 * The Arc mode's rubber band: the shape so far with the arc the next click would draw (flattened),
 * the chord while its end is picked; Length and Angle of the chord, then Height and Radius (A2).
 */
function arcPreview(
  state: ChainShapeState,
  arc: ArcToolState,
  pageId: string,
  mmPerPixel: number,
): PdfToolPreview {
  const { vertices } = state.sketch
  const placed = vertices.map((v) => ({ x: v.x, y: v.y }))
  const preview = arcToolPreview(arc)
  const curve = preview?.curve ?? preview?.lines[0] ?? []
  const points = vertices.length ? [...vertices, ...curve.slice(1)] : curve
  const draft = points.length >= 2 ? chainShapeDraft(state, pageId, points) : null
  const marks = inferenceMarks(arc.inference, arc.live)
  const own = arc.start && !vertices.length ? [arc.start] : []
  const end = arc.end ? [arc.end] : []
  const bend = arcToolBend(arc)
  const measurements: PdfToolMeasurement[] =
    arc.start && !arc.end && arc.live
      ? segmentBadges(arc.start, arc.live, mmPerPixel)
      : bend && arc.start && arc.end
        ? [
            {
              field: 'height',
              label: 'Height',
              kind: 'length',
              value: bend.heightMm,
              at: bend.middle,
            },
            {
              field: 'radius',
              label: 'Radius',
              kind: 'length',
              value: bend.radiusMm,
              at: { x: (arc.start.x + arc.end.x) / 2, y: (arc.start.y + arc.end.y) / 2 },
            },
          ]
        : []
  return {
    pageId,
    drafts: draft ? [markupFromDraft(draft, { id: 'pdf-tool-draft', author: '', now: '' })] : [],
    markers: [
      ...[...placed, ...own, ...end].map((at) => ({ at, role: 'vertex' as const })),
      ...(marks.cursor ? [marks.cursor] : []),
    ],
    guides: marks.guides,
    measurements,
  }
}

/** The rubber band: the markup with the live point, the placed points, guides and badges. */
export function chainShapePreview(
  state: ChainShapeState,
  context: PdfToolContext,
): PdfToolPreview | null {
  const sample = state.hover
  const pageId = state.pageId ?? sample?.page.pageId ?? null
  if (!pageId) return null
  if (state.arc) return arcPreview(state, state.arc, pageId, sample?.mmPerPixel ?? 0)
  const { vertices, live, inference } = state.sketch
  const placed = vertices.map((v) => ({ x: v.x, y: v.y }))
  const box =
    state.touchBox && state.sketch.drag
      ? touchBoxPoints(state.touchBox, sample?.mmPerPixel ?? 0)
      : null
  const draft = chainShapeDraft(state, pageId, box ?? (live ? [...vertices, live] : vertices))
  const marks = inferenceMarks(inference, live)
  const measurements: PdfToolMeasurement[] = []
  const last = placed.at(-1)
  if (last && live && !box) {
    const measure = chainSegmentMeasure(last, live)
    const at = { x: (last.x + live.x) / 2, y: (last.y + live.y) / 2 }
    // The angle beside the segment's start, as the building editor's sketch badges: never under
    // the cursor, where it would take the click that places the next point.
    const dx = live.x - last.x,
      dy = live.y - last.y
    const span = Math.hypot(dx, dy) || 1
    const off = ANGLE_BADGE_OFFSET_PX * (sample?.mmPerPixel ?? 0)
    const angleAt = { x: last.x - (dy / span) * off, y: last.y + (dx / span) * off }
    measurements.push(
      { field: 'length', label: 'Length', kind: 'length', value: measure.lengthMm, at },
      { field: 'angle', label: 'Angle', kind: 'angle', value: measure.angleDegrees, at: angleAt },
    )
  }
  void context
  return {
    pageId,
    drafts: draft ? [markupFromDraft(draft, { id: 'pdf-tool-draft', author: '', now: '' })] : [],
    markers: [
      ...placed.map((at) => ({ at, role: 'vertex' as const })),
      ...(marks.cursor ? [marks.cursor] : []),
    ],
    guides: box ? [] : marks.guides,
    measurements,
  }
}
