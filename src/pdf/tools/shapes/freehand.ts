/**
 * Pen and highlighter (PDF-2 brief, P2-h): freehand strokes sampled from pointer moves while the
 * button is held. Strokes on one page make one markup (a stroke run); Enter, Escape or leaving the
 * tool commits the run, as does starting a stroke on another page. A stroke may run past its page's
 * edge (decision 6). The bar's Smoothing slider smooths each stroke (`smoothInk`) and, from
 * `PDF_FREEHAND.stabilizerFrom` up, pulls the ink point behind the cursor on a string while
 * drawing; it is remembered per browser and tool (`./freehand-memory`, PS3). The markup saves the
 * strokes as drawn with the slider's value and the run's mm per px (`PdfInkDrawn`, PS13, PS19), so
 * its Smoothing can be changed later.
 *
 * Shift (PS16 to PS18): while held during a stroke, the part from where it went down is one
 * straight segment from the ink point to the cursor at the user's snap angle increment
 * (`freehandShiftStepDeg`); releasing it goes on freehand from the segment's end; held at the press
 * the stroke is straight from its start. The segments are saved as straight (`PdfInkDrawn.straight`)
 * and smoothing keeps them straight. A Shift pressed or released without moving takes effect on the
 * next pointer move (the host sends no event for a key alone).
 */
import {
  angleIncrementDeg,
  DEFAULT_SNAP_SETTINGS,
  resolveSnapSettings,
} from '../../../editor/snap/settings'
import { PDF_FREEHAND } from '../../../config/pdf-policy'
import type { Point2 } from '../../../geometry/vec2'
import { distance } from '../../../geometry/vec2'
import { freehandStringPx, simplifyDrawnStroke, smoothInk } from '../../markups/geometry/ink'
import type { PdfInkDrawn, PdfMarkupStyle } from '../../model/markup'
import { stackToPageMm } from '../../view/page-layout'
import {
  applyStyleField,
  markupFromDraft,
  OFF_PAGES_MESSAGE,
  type PdfBarValue,
  type PdfMarkupDraft,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPointer,
  type PdfToolPreview,
  type PdfToolStep,
  pagePointer,
  type PdfToolStatusField,
} from '../common'
import {
  appFreehandMemory,
  freehandSmoothingValue,
  type PdfFreehandMemory,
} from './freehand-memory'

export type FreehandKind = 'pen' | 'highlighter'

/** Pointer samples closer than this to the last kept one are skipped, CSS px. */
export const FREEHAND_SAMPLE_PX = 1

/** The bar's Smoothing slider (PS1): typed input of this field sets it, 0 to 100. */
export const FREEHAND_SMOOTHING_FIELD = 'freehand.smoothing'

export interface FreehandState {
  kind: FreehandKind
  /** The run's page; null without strokes. */
  pageId: string | null
  /** Finished strokes of the run as shown (smoothed), page mm; one per `drawn` stroke. */
  strokes: Point2[][]
  /** Finished strokes of the run as drawn, page mm (PS13). */
  drawn: Point2[][]
  /** Per drawn stroke, its straight segments' indices (PS18). */
  straight: number[][]
  /** Page mm per CSS px of the run, its first stroke's (PS19): what the strokes are smoothed at. */
  runMmPerPixel: number
  /** The stroke being drawn, page mm; null while the button is up. */
  current: Point2[] | null
  /** The current stroke's straight segments' indices (PS16). */
  currentStraight: number[]
  /**
   * While Shift is held: the index in `current` where the straight segment starts (its last point is
   * the segment's end, following the cursor); null otherwise (PS16).
   */
  straightFrom: number | null
  /** Page mm per CSS pixel of the current stroke's samples. */
  mmPerPixel: number
  style: PdfMarkupStyle
  /** The Smoothing slider, 0 to 100 (PS1, PS4). */
  smoothing: number
  /** Where the slider is remembered (PS3); null remembers nothing. */
  memory: PdfFreehandMemory | null
  /**
   * The stabilizer (PS7): the ink point the stroke follows, page mm, trailing the cursor by at most
   * `stringMm`; null while the button is up.
   */
  ink: Point2 | null
  /** The cursor of the stroke being drawn, page mm (the string's other end); null while up. */
  cursor: Point2 | null
  /** The current stroke's string length, page mm (PS4, PS10); 0 draws at the cursor. */
  stringMm: number
  error: string
}

export function beginFreehand(
  kind: FreehandKind,
  context: PdfToolContext,
  memory: PdfFreehandMemory | null = appFreehandMemory,
): FreehandState {
  return {
    kind,
    pageId: null,
    strokes: [],
    drawn: [],
    straight: [],
    runMmPerPixel: 1,
    current: null,
    currentStraight: [],
    straightFrom: null,
    mmPerPixel: 1,
    style: context.styles.read(kind),
    smoothing: memory?.read(kind) ?? 0,
    memory,
    ink: null,
    cursor: null,
    stringMm: 0,
    error: '',
  }
}

export const freehandBusy = (state: FreehandState) =>
  state.strokes.length > 0 || state.current !== null

/**
 * The draft of a run, or null without a stroke of two points. `drawn`: the strokes as drawn with
 * their smoothing (PS13), one per stroke of `strokes`; absent in the preview.
 */
export function freehandDraft(
  state: Pick<FreehandState, 'kind' | 'style'>,
  pageId: string,
  strokes: readonly (readonly Point2[])[],
  drawn?: PdfInkDrawn,
): PdfMarkupDraft | null {
  const kept = strokes.filter((stroke) => stroke.length >= 2)
  if (!kept.length) return null
  return {
    kind: state.kind,
    pageId,
    style: state.style,
    geometry: {
      strokes: kept.map((stroke) => stroke.map((p) => ({ x: p.x, y: p.y }))),
      ...(drawn && kept.length === strokes.length ? { drawn: structuredClone(drawn) } : {}),
    },
  }
}

/**
 * The stroke as shown: `smoothInk` by the slider with its straight segments kept (PS6, PS14,
 * PS18); at 0 simplified within `MARKUP_GEOMETRY.inkSimplifyPx`, as before smoothing.
 */
export function finishedStroke(
  points: readonly Point2[],
  mmPerPixel: number,
  smoothing = 0,
  straight: readonly number[] = [],
): Point2[] {
  return smoothInk(points, smoothing, mmPerPixel, straight)
}

/**
 * The angle step of Shift's straight segments, degrees (PS17): the user's snap angle increment as
 * the Line tool takes it (`resolveSnapSettings('sketch')`, without Shift's own inversion), 90 for
 * Orthogonal; null (any angle) when the angle snap or snapping is off, or Alt is held.
 */
export function freehandShiftStepDeg(
  pointer: Pick<PdfToolPointer, 'snap' | 'userSnap' | 'alt'>,
): number | null {
  if (pointer.alt) return null
  const settings = pointer.userSnap ?? pointer.snap ?? DEFAULT_SNAP_SETTINGS
  if (!settings.master) return null
  return angleIncrementDeg(resolveSnapSettings('sketch', settings).angle)
}

/**
 * The end of a straight segment from `anchor` towards `cursor` (PS16, PS17): on the nearest ray of
 * `stepDeg` from the page's x axis, as far as the cursor reaches along it; the cursor itself without
 * a step.
 */
export function straightSegmentEnd(anchor: Point2, cursor: Point2, stepDeg: number | null): Point2 {
  const dx = cursor.x - anchor.x
  const dy = cursor.y - anchor.y
  if (!stepDeg || !(stepDeg > 0) || (dx === 0 && dy === 0)) return { x: cursor.x, y: cursor.y }
  const step = (stepDeg * Math.PI) / 180
  const angle = Math.round(Math.atan2(dy, dx) / step) * step
  const along = dx * Math.cos(angle) + dy * Math.sin(angle)
  return { x: anchor.x + Math.cos(angle) * along, y: anchor.y + Math.sin(angle) * along }
}

/**
 * The current stroke with Shift held and the cursor at `cursor` (PS16): the straight segment from
 * where Shift went down (started here when it was not running) to the cursor at the angle step.
 */
function straightTo(state: FreehandState, cursor: Point2, pointer: PdfToolPointer): FreehandState {
  if (!state.current) return state
  let from = state.straightFrom
  let current = state.current
  let straight = state.currentStraight
  if (from === null) {
    from = current.length - 1
    current = [...current, current[from]]
    straight = [...straight, from]
  }
  const end = straightSegmentEnd(current[from], cursor, freehandShiftStepDeg(pointer))
  return {
    ...state,
    current: [...current.slice(0, from + 1), end],
    currentStraight: straight,
    straightFrom: from,
    ink: end,
    cursor,
  }
}

/**
 * Shift released (PS16): the straight segment ends where it is and the stroke goes on freehand from
 * its end; a segment of no length is dropped.
 */
function releaseStraight(state: FreehandState): FreehandState {
  if (state.straightFrom === null || !state.current) return state
  const from = state.straightFrom
  const end = state.current[from + 1]
  if (end && distance(state.current[from], end) > 0)
    return { ...state, straightFrom: null, ink: end }
  return {
    ...state,
    current: state.current.slice(0, from + 1),
    currentStraight: state.currentStraight.filter((index) => index !== from),
    straightFrom: null,
    ink: state.current[from],
  }
}

/** Ends the stroke being drawn and adds it to the run, as drawn and as shown (PS13). */
function endStroke(state: FreehandState): FreehandState {
  if (!state.current) return state
  const ended = releaseStraight(state)
  const run = state.runMmPerPixel
  const drawn = simplifyDrawnStroke(
    ended.current ?? [],
    ended.currentStraight,
    PDF_FREEHAND.drawnSimplifyPx * run,
  )
  const shown =
    drawn.points.length >= 2
      ? finishedStroke(drawn.points, run, state.smoothing, drawn.straight)
      : []
  const kept = shown.length >= 2
  const strokes = kept ? [...state.strokes, shown] : state.strokes
  return {
    ...ended,
    current: null,
    currentStraight: [],
    straightFrom: null,
    ink: null,
    cursor: null,
    strokes,
    drawn: kept ? [...state.drawn, drawn.points] : state.drawn,
    straight: kept ? [...state.straight, drawn.straight] : state.straight,
    pageId: strokes.length ? state.pageId : null,
  }
}

/**
 * Where the ink point goes when the cursor moves to `to` (PS7): it stays while the cursor is within
 * the string's length, else follows by the excess, the string pulled straight behind the cursor.
 */
export function pullInk(ink: Point2, to: Point2, stringMm: number): Point2 {
  const gap = distance(ink, to)
  if (gap <= stringMm) return ink
  if (!(stringMm > 0)) return { x: to.x, y: to.y }
  const keep = stringMm / gap
  return { x: to.x + (ink.x - to.x) * keep, y: to.y + (ink.y - to.y) * keep }
}

/**
 * The stroke after the cursor passed through `samples` (page mm, oldest first): each pulls the ink
 * point on its string (PS7), and the ink point is added where it is a sample's distance
 * (`FREEHAND_SAMPLE_PX`) from the last kept point.
 */
function pullStroke(
  state: FreehandState,
  samples: readonly Point2[],
  mmPerPixel: number,
): FreehandState {
  if (!state.current || !samples.length) return state
  let ink = state.ink ?? state.current.at(-1)!
  let current = state.current
  for (const sample of samples) {
    ink = pullInk(ink, sample, state.stringMm)
    if (distance(current.at(-1)!, ink) >= FREEHAND_SAMPLE_PX * mmPerPixel)
      current = [...current, ink]
  }
  return { ...state, current, ink, cursor: samples.at(-1)! }
}

/** The run's strokes as drawn with the slider's value and the run's mm per px (PS13, PS19). */
const runDrawn = (state: FreehandState): PdfInkDrawn => ({
  strokes: state.drawn,
  straight: state.straight,
  smoothing: state.smoothing,
  mmPerPixel: state.runMmPerPixel,
})

/** Commits the run (after ending its stroke) and empties it. */
function commitRun(state: FreehandState): PdfToolStep<FreehandState> {
  const ended = endStroke(state)
  const draft = ended.pageId
    ? freehandDraft(ended, ended.pageId, ended.strokes, runDrawn(ended))
    : null
  const next: FreehandState = {
    ...ended,
    strokes: [],
    drawn: [],
    straight: [],
    current: null,
    pageId: null,
    error: '',
  }
  return draft ? { state: next, commit: [draft] } : { state: next }
}

/** The state without its run: no strokes, no stroke under way. */
const droppedRun = (state: FreehandState): FreehandState => ({
  ...state,
  strokes: [],
  drawn: [],
  straight: [],
  current: null,
  currentStraight: [],
  straightFrom: null,
  pageId: null,
  error: '',
})

export function reduceFreehand(
  state: FreehandState,
  event: PdfToolEvent,
  context: PdfToolContext,
): PdfToolStep<FreehandState> {
  switch (event.type) {
    case 'move':
    case 'click':
    case 'double-click':
      return { state: state.error ? { ...state, error: '' } : state }
    case 'step-back':
    case 'step-forward':
      return { state }
    case 'drag-start': {
      // A stroke on another page commits the run first.
      const underCursor = pagePointer(event.pointer, context, null)
      if (!underCursor)
        return { state: { ...state, error: OFF_PAGES_MESSAGE }, error: OFF_PAGES_MESSAGE }
      const switching = state.pageId !== null && underCursor.page.pageId !== state.pageId
      const before = switching ? commitRun(state) : { state: endStroke(state) }
      const stringPx = freehandStringPx(state.smoothing, event.pointer.pointerType)
      const started: FreehandState = {
        ...before.state,
        pageId: underCursor.page.pageId,
        current: [underCursor.point],
        currentStraight: [],
        straightFrom: null,
        ink: underCursor.point,
        cursor: underCursor.point,
        mmPerPixel: event.pointer.mmPerPixel,
        // The run is smoothed at its first stroke's zoom (PS19).
        runMmPerPixel: before.state.strokes.length
          ? before.state.runMmPerPixel
          : event.pointer.mmPerPixel,
        stringMm: stringPx * event.pointer.mmPerPixel,
        error: '',
      }
      // Shift at the press: straight from the start (PS16).
      return {
        ...before,
        state: event.pointer.shift
          ? straightTo(started, underCursor.point, event.pointer)
          : started,
      }
    }
    case 'drag': {
      if (!state.current || !state.pageId) return { state }
      const sample = pagePointer(event.pointer, context, state.pageId)
      if (!sample) return { state }
      if (event.pointer.shift) return { state: straightTo(state, sample.point, event.pointer) }
      // The coalesced samples before the event's own (PS8), on the stroke's page.
      const trail = (event.pointer.trail ?? []).map((p) => stackToPageMm(sample.page.slot, p))
      return {
        state: pullStroke(
          releaseStraight(state),
          [...trail, sample.point],
          event.pointer.mmPerPixel,
        ),
      }
    }
    case 'drag-end': {
      if (!state.current || !state.pageId) return { state }
      const sample = pagePointer(event.pointer, context, state.pageId)
      if (!sample) return { state: endStroke(state) }
      if (event.pointer.shift)
        return { state: endStroke(straightTo(state, sample.point, event.pointer)) }
      // The release pulls the string once more, then the stroke runs on to it (PS7).
      const pulled = pullStroke(releaseStraight(state), [sample.point], event.pointer.mmPerPixel)
      const current =
        pulled.current && distance(pulled.current.at(-1)!, sample.point) > 0
          ? [...pulled.current, sample.point]
          : pulled.current
      return { state: endStroke({ ...pulled, current }) }
    }
    case 'enter':
      // With no run, Enter is the bar's Done: the tool ends.
      if (!freehandBusy(state)) return { state, done: true }
      return commitRun(state)
    case 'escape': {
      if (!freehandBusy(state)) return { state, done: true }
      return commitRun(state)
    }
    case 'finish':
      return { ...commitRun(state), done: true }
    // The bar's Discard points (TF6): the run goes unsaved and the pen stays.
    case 'drop-draft':
      return { state: droppedRun(state) }
    case 'cancel':
      return { state: droppedRun(state), done: true }
    case 'typed': {
      if (event.input.field === FREEHAND_SMOOTHING_FIELD) {
        const smoothing = freehandSmoothingValue(event.input.value)
        if (smoothing === null || smoothing === state.smoothing) return { state }
        state.memory?.write(state.kind, smoothing)
        // The run's finished strokes re-smoothed from their points as drawn (PS13).
        const strokes = state.drawn.map((points, i) =>
          finishedStroke(points, state.runMmPerPixel, smoothing, state.straight[i]),
        )
        return { state: { ...state, smoothing, strokes } }
      }
      const style = applyStyleField(state.style, event.input.field, event.input.value)
      return { state: style ? { ...state, style } : state }
    }
  }
}

export function freehandPreview(state: FreehandState): PdfToolPreview | null {
  if (!state.pageId) return null
  const strokes = state.current ? [...state.strokes, state.current] : state.strokes
  const draft = freehandDraft(state, state.pageId, strokes)
  // The stabilizer's string from the ink point to the cursor (PS7).
  const string =
    state.ink && state.cursor && distance(state.ink, state.cursor) > 0
      ? [{ start: state.ink, end: state.cursor }]
      : []
  return {
    pageId: state.pageId,
    drafts: draft ? [markupFromDraft(draft, { id: 'pdf-tool-draft', author: '', now: '' })] : [],
    markers: [],
    guides: string,
    measurements: [],
  }
}

/**
 * The selection bar's Smoothing slider of selected pen and highlighter strokes (PS13): their value,
 * or Mixed; the same field as the tool's.
 */
export function strokeSmoothingStatusField(
  smoothing: PdfBarValue<number>,
  disabled = false,
): PdfToolStatusField {
  return {
    ...freehandSmoothingField({ smoothing: smoothing.value ?? 0 }),
    ...(smoothing.mixed ? { mixed: true } : {}),
    ...(disabled ? { disabled: true } : {}),
  }
}

/** The bar's Smoothing slider (PS1), 0 to 100. */
export function freehandSmoothingField(
  state: Pick<FreehandState, 'smoothing'>,
): PdfToolStatusField {
  return {
    kind: 'slider',
    field: FREEHAND_SMOOTHING_FIELD,
    label: 'Smoothing',
    value: state.smoothing,
    min: 0,
    max: 100,
  }
}
