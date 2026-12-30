/**
 * The Polygon markup tool (`MG`) in the PDF sketch session: a new polygon is drawn as Edit sketch
 * edits one (`../../measure/sketch`, kind `polygon`): Line, Rectangle, Circle, Arc, Ellipse and
 * Pick lines, the session modify tools, sketch dimensions, Draw offset, its own undo. The working
 * chains take the tool's markup style (the bar's style fields after the session's, S8).
 *
 * Closing the first outline saves the polygon at once (S6, `saveOnClose`) and opens a fresh session
 * with the drawing tool kept; with ⇧ held at the close, or after another step of the session (a
 * modify tool, a grip edit, a dimension, a Draw offset result), the session waits for Enter or Save
 * polygon; Escape then saves them too. The tool stays armed for the next polygon; Escape or Enter
 * with nothing drawn ends it.
 *
 * Detect runs in the session's Line through the shared layer (`../detect`): the faint helper line,
 * Tab, ⌘/Ctrl-click and the preview while the key is held. An outline it closes goes through the
 * session's own close, so it saves as above.
 *
 * Kept apart from the chain shapes' reducer (`./chain-shapes.ts`), which Scale region, Link region,
 * Snapshot and Fill area still run in their polygon shape.
 */
import { withTraits } from '../../../shell/tools/hosted-tool-traits'
import type { PdfDisplayUnits } from '../../app/format'
import type { PdfDocument } from '../../model/document'
import type { PdfMarkupGeometry, PdfMarkupStyle } from '../../model/markup'
import { PDF_SKETCH_TOOLS } from '../../measure/sketch/chains'
import {
  beginPdfSketch,
  finishPdfSketch,
  type PdfSketchMode,
  type PdfSketchState,
  pdfSketchBusy,
  pdfSketchEndButtons,
  pdfSketchEnterEnds,
  pdfSketchError,
  pdfSketchEscapeEnds,
  pdfSketchEscapeSaves,
  pdfSketchHoldsOutlines,
  pdfSketchOpenOutline,
  pdfSketchPreview,
  rememberedSketchMode,
  rememberSketchMode,
  pdfSketchPrompt,
  pdfSketchStatusFields,
  pdfSketchTakesNodeClick,
  pdfSketchTakesSpace,
  pdfSketchTypes,
  reducePdfSketch,
  SKETCH_NOT_KEPT_MESSAGE,
} from '../../measure/sketch/sketch-session'
import { pdfSketchMoveSlots } from '../../measure/sketch/sketch-grip-move'
import {
  rememberedDetection,
  type DetectHost,
  detectPrompt,
  detectSessionPreview,
  type DetectState,
  detectSwitchField,
  detectTakesModClick,
  detectTakesTab,
  freshDetection,
  reduceWithDetect,
  sessionDetectHost,
} from '../detect'
import { followPage } from '../measure/chain/line-follow'
import { appLinearDetectMemory } from '../measure/chain/linear-detect'
import {
  appSketchOffsetMemory,
  type PdfSketchOffsetMemory,
  withSketchOffsetMemory,
} from '../../measure/sketch/offset-memory'
import {
  applyStyleField,
  markupFromDraft,
  PDF_DRAWING_TRAITS,
  type PdfHostedTool,
  type PdfMarkupDraft,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPreview,
  type PdfToolStatusRow,
  type PdfToolStep,
  styleStatusFields,
  toolStyleOptions,
} from '../common'

export const PDF_POLYGON_TOOL_ID = 'pdf-polygon'

export interface PolygonSketchState {
  kind: 'polygon'
  /** The run's session (always; a fresh one after each polygon saved). */
  sketch: PdfSketchState
  /** The drawing tool the run started with. */
  start: PdfSketchMode
  /** The polygon's markup style (the bar's style fields; the working chains' pen). */
  style: PdfMarkupStyle
  /** Detect in the session's Line: its slice of the state (`../detect`). */
  detection: DetectState
  error: string
}

/** A new session for the next polygon, Draw at `tool` (Line first). */
const session = (style: PdfMarkupStyle, tool: PdfSketchMode = 'chain'): PdfSketchState =>
  beginPdfSketch({
    kind: 'polygon',
    markupId: null,
    pageId: null,
    original: null,
    style,
    chains: [],
    tool,
    saveOnClose: true,
  })

export function beginPolygonSketch(context: PdfToolContext): PolygonSketchState {
  const style = context.styles.read('polygon')
  const start = rememberedSketchMode(context, PDF_POLYGON_TOOL_ID) ?? 'chain'
  return {
    kind: 'polygon',
    sketch: session(style, start),
    start,
    style,
    detection: rememberedDetection(appLinearDetectMemory),
    error: '',
  }
}

/** The run with a new session: what Detect held of the last running line goes with it. */
const withFreshSession = (state: PolygonSketchState, tool?: PdfSketchMode): PolygonSketchState => ({
  ...state,
  sketch: session(state.style, tool),
  detection: freshDetection(state.detection),
  error: '',
})

/** The polygon draft of a finished session's geometry. */
const polygonDraft = (
  style: PdfMarkupStyle,
  pageId: string,
  geometry: PdfMarkupGeometry,
): PdfMarkupDraft =>
  ({ kind: 'polygon', pageId, style, geometry: structuredClone(geometry) }) as PdfMarkupDraft

/** The drawing tool a fresh session keeps after a save on close (S6); else the run's start. */
const keptTool = (state: PolygonSketchState, sketch: PdfSketchState): PdfSketchMode =>
  (PDF_SKETCH_TOOLS as readonly string[]).includes(sketch.machine.tool)
    ? (sketch.machine.tool as PdfSketchMode)
    : state.start

/** A finished session as a new polygon; the tool stays armed with a fresh session. */
function committed(
  state: PolygonSketchState,
  sketch: PdfSketchState,
  geometry: PdfMarkupGeometry,
  tool: PdfSketchMode = 'chain',
): PdfToolStep<PolygonSketchState> {
  const pageId = sketch.pageId ?? sketch.hover?.page.pageId ?? null
  const next = withFreshSession(state, tool)
  return pageId
    ? { state: next, commit: [polygonDraft(state.style, pageId, geometry)] }
    : { state: next }
}

/** The tool's own step with Detect left out (`DetectHost.reduce`). */
function reducePolygonSession(
  state: PolygonSketchState,
  event: PdfToolEvent,
  context: PdfToolContext,
): PdfToolStep<PolygonSketchState> {
  const { sketch } = state
  if (event.type === 'typed') {
    const style = applyStyleField(state.style, event.input.field, event.input.value)
    if (style) return { state: { ...state, style, sketch: { ...sketch, style } } }
  }
  if (event.type === 'cancel') return { state: withFreshSession(state), done: true }
  if (event.type === 'finish') {
    const step = finishPdfSketch(sketch)
    if (step.finished) return { ...committed(state, step.state, step.finished), done: true }
    // Nothing drawn: nothing to say. Otherwise the host tells why it was not kept.
    const drawn = !!sketch.machine.session?.chains.length
    return {
      state: withFreshSession(state),
      ...(drawn ? { error: `${SKETCH_NOT_KEPT_MESSAGE} ${step.error ?? ''}`.trim() } : {}),
      done: true,
    }
  }
  // Escape with closed outlines and nothing to step back saves them; a refused check keeps the
  // session with its reason.
  if (event.type === 'escape' && pdfSketchEscapeSaves(sketch)) {
    const step = finishPdfSketch(sketch)
    if (step.finished) return committed(state, step.state, step.finished, keptTool(state, sketch))
    return { state: { ...state, sketch: step.state, error: step.error ?? '' }, error: step.error }
  }
  // Escape with nothing drawn ends the tool, as the shape tools do; Enter too (TF5, Done).
  if (
    (event.type === 'escape' && pdfSketchEscapeEnds(sketch)) ||
    (event.type === 'enter' && pdfSketchEnterEnds(sketch))
  )
    return { state: withFreshSession(state), done: true }
  // Discard outlines (TF6): the closed outlines go unsaved, a fresh session with the tool kept.
  if (
    event.type === 'drop-draft' &&
    !pdfSketchOpenOutline(sketch) &&
    pdfSketchHoldsOutlines(sketch)
  )
    return { state: withFreshSession(state, keptTool(state, sketch)) }
  const step = reducePdfSketch(sketch, event, context)
  // Enter's Finish, or the first outline closed (S6).
  if (step.finished) return committed(state, step.state, step.finished, keptTool(state, step.state))
  return {
    state: { ...state, sketch: step.state, error: step.error ?? '' },
    ...(step.error ? { error: step.error } : {}),
  }
}

/** Detect's adapter of the run: every outline closes, no beam pair (`../detect`, DF33, DF37). */
const POLYGON_DETECT_HOST: DetectHost<PolygonSketchState> = sessionDetectHost<PolygonSketchState>({
  detection: (state) => state.detection,
  withDetection: (state, detection) => ({ ...state, detection }),
  outline: () => true,
  style: (state) => state.style,
  follow: followPage,
  memory: appLinearDetectMemory,
  session: (state) => state.sketch,
  withSession: (state, sketch, error) => ({
    ...state,
    sketch,
    ...(error === undefined ? {} : { error }),
  }),
  reduce: reducePolygonSession,
})

export function reducePolygonSketch(
  state: PolygonSketchState,
  event: PdfToolEvent,
  context: PdfToolContext,
): PdfToolStep<PolygonSketchState> {
  return reduceWithDetect(POLYGON_DETECT_HOST, state, event, context)
}

export function polygonSketchPreview(
  state: PolygonSketchState,
  context: PdfToolContext,
): PdfToolPreview | null {
  return detectSessionPreview(POLYGON_DETECT_HOST, state, state.sketch, context, (sketch) =>
    pdfSketchPreview(sketch, context, (geometry, pageId) =>
      markupFromDraft(polygonDraft(state.style, pageId, geometry), {
        id: 'pdf-tool-draft',
        author: '',
        now: '',
      }),
    ),
  )
}

/**
 * The bar (S8): the session's fields, Detect's switch, the polygon's style; the red and green
 * buttons named for their step.
 */
export function polygonSketchStatusRow(
  state: PolygonSketchState,
  document: PdfDocument,
  paperUnits?: PdfDisplayUnits,
): PdfToolStatusRow {
  const prompt = pdfSketchPrompt(state.sketch)
  const detect = detectPrompt(POLYGON_DETECT_HOST, state)
  return {
    label: 'Active markup tool',
    className: 'pdf-markup-tool-status',
    slot: 'after',
    title: 'Polygon',
    keys: 'MG',
    prompt: detect ? `${detect} ${prompt}`.trim() : prompt,
    error: state.error || pdfSketchError(state.sketch) || null,
    row: {
      fields: [
        ...pdfSketchStatusFields(state.sketch, document, paperUnits),
        detectSwitchField(state.detection),
        ...styleStatusFields(state.style, toolStyleOptions('polygon')),
      ],
    },
    // Save polygon, Close outline or Done; Discard points, Discard outlines or Cancel.
    ...pdfSketchEndButtons(state.sketch, { tool: 'polygon', item: 'polygon' }),
  }
}

/** The Polygon tool as a hosted tool. */
export function createPolygonSketchTool(
  offsetMemory: PdfSketchOffsetMemory | null = appSketchOffsetMemory,
): PdfHostedTool<PolygonSketchState> {
  return withTraits(
    {
      id: PDF_POLYGON_TOOL_ID,
      kind: 'polygon',
      label: 'Polygon',
      begin: beginPolygonSketch,
      reduce: (state, event, context) => {
        const step = withSketchOffsetMemory(
          offsetMemory,
          (held: PolygonSketchState) => held.sketch,
          (held, sketch) => ({ ...held, sketch }),
          state,
          (held) => reducePolygonSketch(held, event, context),
        )
        rememberSketchMode(context, PDF_POLYGON_TOOL_ID, event, step.state.sketch)
        return step
      },
      preview: polygonSketchPreview,
      busy: (state) => pdfSketchBusy(state.sketch),
      statusRow: (state, context) =>
        polygonSketchStatusRow(state, context.document, context.paperUnits),
      typing: (state) => (pdfSketchTypes(state.sketch) ? { to: 'badge', chars: 'digits' } : null),
      space: (state) => pdfSketchTakesSpace(state.sketch),
      // ⌘/Ctrl click adds or removes a node in the session, or takes Detect's helper (DF22).
      modClick: (state) =>
        pdfSketchTakesNodeClick(state.sketch) || detectTakesModClick(POLYGON_DETECT_HOST, state),
      // Tab takes Detect's helper line while one shows (DF20); else it cycles the snaps.
      tab: (state) => detectTakesTab(POLYGON_DETECT_HOST, state),
      // While ⌘/Ctrl is held with a helper showing, the preview of what its click takes (DF39).
      modKey: () => true,
      // X, Y and the right-click while a clicked grip follows the pointer.
      ...pdfSketchMoveSlots((state: PolygonSketchState) => state.sketch),
    } satisfies Omit<PdfHostedTool<PolygonSketchState>, 'traits'>,
    PDF_DRAWING_TRAITS,
  )
}
