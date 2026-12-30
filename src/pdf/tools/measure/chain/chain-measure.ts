/**
 * Linear (`LI`; the polylength kind, `measure-polylength`), Area (`DA`) and Perimeter (`DE`) (PDF-3
 * brief, P3-j): a chain drawn with the sketch engine's Line, Arc and Rectangle
 * (`chain-drawing.ts`), with the builder's chain behavior: snapping (M5), the angle increment,
 * typed length and angle badges, closing on the first point or with Enter. Area and Perimeter close
 * the loop; Linear ends open (Enter, a double-click or Escape), a click on its first point closing
 * it.
 *
 * - The markup goes on the page under its first point; later points may lie past its edge (decision 22).
 * - The type of the run (`measure-tool-common.ts`): Create Similar's, else the last used for the
 *   kind in this document, else Default; the bar's Type field changes it.
 * - **Continue** (`+` at a polylength's end, the builder's line Continue): the run starts with that
 *   polylength's points and its finish edits the same markup (`edits`), then the tool draws new
 *   polylengths.
 * - Every tool stays armed for the next measurement; Escape with nothing placed ends it.
 * - **Chain** (Linear only, the builder's wall Chain switch; remembered per browser): on (default),
 *   the clicks continue one path until Enter, a double-click or Escape; off, every two points make
 *   one single-segment Linear and the tool stays for the next (in the session, the second point
 *   ends the line).
 * - **Sketch** (Linear since the owner's request of October 30): every tool draws in the builder's
 *   sketch session (`src/pdf/measure/sketch`), with its tools, modify tools, sketch dimensions and
 *   Draw offset. A Linear drawn as a band shows its width in the session's light fill under the
 *   pink line. Finish creates the measurement with the run's type, and the tool stays armed with a
 *   new session. Closing the first loop of a new Area or Perimeter saves it at once (S6,
 *   `saveOnClose`), as ending the first line of a new Linear does, unless ⇧ is held at the close or
 *   another step came before it; the fresh session keeps the drawing tool. Only Continue draws
 *   click by click.
 * - **Justification** (Linear bands): the bar's Left, Center, Right, shown only while the run's
 *   type draws a band and remembered per condition for the session (`PdfJustificationMemory`; a
 *   condition not chosen before starts at its own). Space steps it Left → Center → Right,
 *   Shift+Space swaps Left and Right (not in the Sketch mode). The path keeps the direction it was
 *   drawn in. Create Similar takes its source's.
 * - **Detect** (a session of a band with a scale): the bar's switch, on by default. `followedBeam`
 *   (`../../detect/detect-beam.ts`) puts the running Line on the pair of lines under the cursor, a
 *   click on the highlighted run saves it whole (`acceptedRun`, here) and a drag along it draws
 *   part of it; see `linear-detect.ts`.
 * - **Detect's helper line** (revision of November 2; since DF33 in `../../detect/`, shared with
 *   every tool that draws a running Line): with Detect on, the drawn line the cursor goes along
 *   from the last placed point is followed out of sight (`routedStep`, its route not shown) and one
 *   line from that point to its next corner or stop shows faint (the helper, `line-look-ahead.ts`,
 *   DF29). Tab takes it as one commit, the drawing point at its end, the view panned to show it,
 *   and the next line from there (`acceptedHelper`, `lookAheadPast`); ⌘/Ctrl-click takes lines on
 *   until the outline closes on the run's first point or a fork or dead end (`walkedLoop`). A plain
 *   click places its point as before Detect.
 * - **Sweep** (the first build, behind `ChainMeasureOptions.sweep`, off by default): the route
 *   the cursor sweeps shows strong and a click commits it; a press that travels a little while it
 *   shows is still a click (`heldPress`, DF26).
 * - **Sweep: Detect on a plain Linear**: after the start click the route grows as the cursor sweeps
 *   the drawn lines and shows as a strong highlight (`routedStep`). It is a filter in front of the
 *   session as `followedBeam` is. A click commits the route's real corners as points of one commit
 *   (`takenRoute`), and the route starts again from the last; a step back takes that commit whole
 *   (`detectStepBack`, DF8). Past the cursor the look-ahead shows faint (`line-look-ahead.ts`) and
 *   a ⌘/Ctrl-click takes it too.
 * - **Detect on an Area and a Perimeter**: the same route in their session. A route or look-ahead
 *   that comes round to the run's first point shows the closed outline, and its commit ends with
 *   the session's own close click there, so save on close, the outline's checks and the Mode apply.
 *   While a look-ahead shows, ⌘/Ctrl is its: the session sees no ⌘ then, and with none it flips the
 *   Mode as ever.
 * - **Detect on a Continue run**: the route, its commit (`takenRoute`), the look-ahead and the
 *   whole-commit step back on the drawing click by click; the added segments take the run's
 *   justification and edge tags (B16, ET7) as clicked ones do.
 * - **A band with no beam pair**: the route follows a single line, the band's path on it, so the
 *   justification puts the band beside it (Left, Right) or on it (Center). A beam pair under the
 *   cursor goes first and its hold (`heldStrip`) is Detect's as before.
 * - **Justification per segment**: the run's justification is that of the segment being drawn and
 *   the ones after it; placed segments keep theirs (`segments`). A finished Linear saves its first
 *   segment's as `overrides.justification` when it differs from the type's, and a vertex value only
 *   where a segment differs from that. Continue keeps the item's own and its segments' sides,
 *   starts at its last segment's, and saves new segments on their vertices. A step back returns to
 *   the value of the segment that is drawn again.
 * - **Edge tags**: the bar's Edge tags chip (`setup.edgeTags`, sticky per document) gives its tags
 *   to every edge drawn, saved on the vertex the edge starts from as the edge's values of the tags
 *   fields (`vertex.fields`; an outline's closing edge on its last vertex). Like the justification,
 *   a change applies from the segment being drawn on; placed segments keep theirs (`segmentTags`).
 *   A step back drops the removed edge's tags with its point (the edge drawn again takes the
 *   chip's); a step forward puts them back. A continued Linear keeps its segments' tags. In the
 *   Sketch mode every edge of the finished sketch takes the chip's tags.
 * - **Step back and forward** (`chain-drawing.ts`): Backspace, Delete and Undo remove the last
 *   pick, Redo puts it back. Removing the first point frees the page and the tool stays; a
 *   continued Linear keeps the points it had. Not in the Sketch mode (the session has its own
 *   undo).
 */
import type { SketchToolEnv, SketchTypedValues } from '../../../../editor/sketch/tool-types'
import type { Point2 } from '../../../../geometry/vec2'
import type { TypedInput } from '../../../../shell/tools/hosted-tool-traits'
import type { PdfMarkupGeometryEdit } from '../../../commands/markups'
import type { PdfMarkupGeometry, PdfMeasurementMarkup } from '../../../model/markup'
import { scaledBand } from '../../../measure/band'
import { bandSpecOf, swappedBandJustification } from '../../../measure/chain'
import { scaleAt } from '../../../measure/scale'
import type { PdfEdgeTags, PdfMeasureVertex } from '../../../model/measurement'
import type { PdfDocument } from '../../../model/document'
import { liveEdgeTags } from '../../edge-tags/edge-tag-field'
import { edgeTagsOfVertex, withEdgeFields, withEdgeValues } from '../../../model/edge-tags'
import { PDF_BAND_JUSTIFICATIONS, type PdfBandJustification } from '../../../model/measurement-type'
import {
  markupFromDraft,
  OFF_PAGES_MESSAGE,
  PDF_ARC_TOGGLE_FIELD,
  PDF_SPACE_FIELD,
  PDF_TAB_FIELD,
  type PdfMarkupDraft,
  type PdfPagePointer,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPreview,
  type PdfToolStep,
  type PdfToolSteps,
  NO_TOOL_STEPS,
  pagePointer,
  pagePointerOnPage,
} from '../../common'
import { snapRoleOfKind } from '../../../snap/relevance'
import { inferenceMarks, sketchPointerOf } from '../../shapes/sketch-bridge'
import {
  canCloseLoop,
  isLoopKind,
  LOOP_MINIMUM_MESSAGE,
  loopGeometry,
  loopIssue,
  loopVertices,
  type PdfChainMeasureKind,
  POLYLENGTH_MINIMUM_MESSAGE,
  polylengthGeometry,
  reversedChain,
  sketchVerticesOf,
} from './chain-geometry'
import {
  beginChainDraw,
  chainDrawAppend,
  type ChainDrawMode,
  type ChainDrawOutput,
  type ChainDrawState,
  type ChainDrawStep,
  chainDrawBusy,
  chainDrawCanStepForward,
  chainDrawClick,
  chainDrawDrag,
  chainDrawEnterTyped,
  chainDrawEscape,
  chainDrawHasTyped,
  chainDrawMove,
  chainDrawPreview,
  chainDrawReset,
  chainDrawSetMode,
  chainDrawStepBack,
  chainDrawStepForward,
  chainDrawToggleArc,
  chainDrawType,
  chainDrawTyped,
  chainDrawVertices,
  CHAIN_DRAW_MODES,
} from './chain-drawing'
import type { PdfSketchOffsetMemory } from '../../../measure/sketch/offset-memory'
import {
  beginPdfSketch,
  finishPdfSketch,
  type PdfSketchMode,
  type PdfSketchState,
  pdfSketchBusy,
  pdfSketchEnterEnds,
  pdfSketchEscapeEnds,
  pdfSketchEscapeSaves,
  pdfSketchHoldsOutlines,
  pdfSketchOpenOutline,
  pdfSketchPreview,
  reducePdfSketch,
  SKETCH_NOT_KEPT_MESSAGE,
  pdfSketchLineRuns,
  pdfSketchTakesSpace,
  rememberedSketchMode,
  pdfSketchStepExtras,
} from '../../../measure/sketch/sketch-session'
import { PDF_SKETCH_TOOLS } from '../../../measure/sketch/chains'
import { PDF_SKETCH_LOOK } from '../../../../config/editor-policy'
import { PDF_DETECT_FOLLOW, PDF_LINEAR_DETECT } from '../../../../config/pdf-policy'
import { browserStorage, readJson, writeJson } from '../../../../shell/preference-values'
import {
  rememberedDetection,
  clickRunDetectHost,
  type DetectBeam,
  type DetectHost,
  detectClickPointer,
  detectLoopPreview,
  detectOverlays,
  detectPrompt,
  detectSessionPointer,
  detectShownRoute,
  type DetectState,
  detectTakesModClick,
  detectTakesTab,
  freshDetection,
  type DetectView,
  LINEAR_DETECT_FIELD,
  PDF_GHOST_DRAFT,
  PDF_LOOK_AHEAD_DRAFT,
  PDF_ROUTE_DRAFT,
  routeDrafts,
  routeDrawn,
  reduceWithDetect,
  withLoopPreview,
  sessionDetectHost,
  withRouteDrawn,
} from '../../detect'
import {
  detectBeam,
  linearMismatchOf,
  pathPoint,
  type PdfLinearDetect,
  type PdfLinearDetectMemory,
  type PdfLinearMismatch,
  type PdfLinearRequest,
  type PdfLinearSavedRun,
  stripRing,
  stripRun,
} from './linear-detect'
import {
  answeredRun,
  beginLinearContinue,
  continuedLinear,
  keepsGoing,
  type LinearContinue,
  withContinueRing,
} from './linear-continue'
import type { ChainContinuing } from './chain-continuing'
import { followPage, type PdfLineFollow } from './line-follow'
import {
  applyMeasureTypeField,
  beginMeasureSetup,
  measureDraft,
  type PdfMeasureRunSeed,
  type PdfMeasureRunSetup,
  type PdfMeasureTypeMemory,
  rememberMeasureType,
} from './measure-tool-common'

export interface ChainMeasureState {
  kind: PdfChainMeasureKind
  draw: ChainDrawState
  /** The page of the first point; null before it. */
  pageId: string | null
  /** The page a step back freed with the first point (B6): a step forward takes it again. */
  freedPageId?: string | null
  hover: PdfPagePointer | null
  setup: PdfMeasureRunSetup
  continuing: ChainContinuing | null
  /**
   * The run's sketch session; null for a Continue run's drawing click by click (and `plain`).
   */
  sketch: PdfSketchState | null
  /** A Linear drawn click by click at every start (`ChainMeasureOptions.plain`). */
  plain?: boolean
  /** The Draw field a new session starts with (Draw zone: Rectangle); absent: Line. */
  sketchTool?: PdfSketchMode
  /**
   * The Chain switch (A13; Linear only): on, one path until Enter; off, every second point
   * finishes a single-segment Linear.
   */
  chain: boolean
  /**
   * The run's type draws a Linear band: the Justification field shows and Space steps it. Kept in
   * step with the type on every event.
   */
  band?: boolean
  /**
   * The run's justification (J3; B16): that of the segment being drawn and the ones after it.
   * `setup.overrides.justification` holds it while it differs from the type's (kept in step on
   * every event); what a finished Linear saves is resolved per segment (`banded`).
   */
  justification?: PdfBandJustification
  /** The type `justification` was resolved for; another type resolves it again. */
  justificationTypeId?: string
  /** The justification of the run's type itself (kept in step with the type). */
  typeJustification?: PdfBandJustification
  /**
   * The justification of each placed segment, by the id of the chain point it starts from (B16).
   * A point's entry is written when the next point is placed.
   */
  segments?: Readonly<Record<string, PdfBandJustification>>
  /**
   * The edge tags of each placed segment, by the id of the chain point it starts from (ET7); null:
   * drawn untagged. A point's entry is written when the next point is placed.
   */
  segmentTags?: Readonly<Record<string, PdfEdgeTags | null>>
  /**
   * The run's justification before each step back held in `draw.removed`, in the same order: a
   * step forward returns to it.
   */
  stepped?: readonly (PdfBandJustification | undefined)[]
  /** Detect: the bar's switch, the helper line, the ghost, the beam. */
  detection: DetectState
  /** A click just saved a run: the second press of a double-click places nothing. */
  acceptedRun?: boolean
  /** What Tab goes on with after a run taken in one click (`linear-continue.ts`, LD9). */
  goesOn?: LinearContinue | null
  /** The open prompt of a beam of another width. */
  mismatch?: PdfLinearMismatch | null
  /** The last prompt's `seq`. */
  mismatchSeq?: number
  error: string
}

export interface ChainMeasureOptions {
  memory?: PdfMeasureTypeMemory | null
  /** Create Similar's values for this run. */
  seed?: PdfMeasureRunSeed
  /** Start by continuing this polylength from one end. */
  continueFrom?: { markupId: string; end: 'start' | 'end' }
  /** Linear draws click by click, as a Continue run does, for the tests of that drawing. */
  plain?: boolean
  /** Where Linear's Chain switch is remembered; null or absent: on at every start. */
  chainMemory?: PdfChainSwitchMemory | null
  /** Where the bar's Justification is remembered per condition; null or absent: never. */
  justificationMemory?: PdfJustificationMemory | null
  /** Where Detect is remembered; null or absent: on at every start. */
  detectMemory?: PdfLinearDetectMemory | null
  /** Where the sketch's Offset distance is remembered; absent: the app's. Null: only per session. */
  offsetMemory?: PdfSketchOffsetMemory | null
  /** Detect's search: absent, `detectBeam` (the tab's linework); null, none. */
  detect?: PdfLinearDetect | null
  /** The lines Detect follows: absent, `followPage` (the tab's linework); null, none. */
  follow?: PdfLineFollow | null
  /** The route the cursor sweeps shows and a click commits it; absent: `PDF_DETECT_FOLLOW.sweep`. */
  sweep?: boolean
}

/** The Justification of Linear bands per condition, for the session (J3). */
export interface PdfJustificationMemory {
  get(documentId: string, typeId: string): PdfBandJustification | undefined
  set(documentId: string, typeId: string, justification: PdfBandJustification): void
}

/** A justification memory held in memory (the app's lives as long as the page; tests make their own). */
export function memoryJustifications(): PdfJustificationMemory {
  const held = new Map<string, PdfBandJustification>()
  const key = (documentId: string, typeId: string) => `${documentId}\u0000${typeId}`
  return {
    get: (documentId, typeId) => held.get(key(documentId, typeId)),
    set: (documentId, typeId, justification) => {
      held.set(key(documentId, typeId), justification)
    },
  }
}

/** The app's memory: per condition for the session (not saved). */
export const appJustificationMemory: PdfJustificationMemory = memoryJustifications()

/** Linear's Chain switch (A13), remembered per browser. */
export interface PdfChainSwitchMemory {
  get(): boolean
  set(on: boolean): void
}

export const PDF_LINEAR_CHAIN_KEY = 'auxx-pdf-linear-chain'

/** The app's Chain memory: per browser in `localStorage` (`auxx-pdf-linear-chain`); on by default. */
export const appChainSwitchMemory: PdfChainSwitchMemory = {
  get: () =>
    readJson<boolean>(
      browserStorage(),
      PDF_LINEAR_CHAIN_KEY,
      (value) => (typeof value === 'boolean' ? value : true),
      () => true,
    ),
  set: (on) => writeJson(browserStorage(), PDF_LINEAR_CHAIN_KEY, on),
}

/** A Chain memory for tests. */
export function memoryChainSwitch(initial = true) {
  let held = initial
  return {
    get: () => held,
    set: (on: boolean) => {
      held = on
    },
  } satisfies PdfChainSwitchMemory
}

export const MODE_FIELD = 'measure.mode'
/** Linear's Chain switch (A13). */
export const CHAIN_SWITCH_FIELD = 'measure.chain'
/** Linear's Justification field (J3). */
export const JUSTIFICATION_FIELD = 'measure.justification'
/** Linear's Detect switch. */
export const CONTINUE_LOCKED_MESSAGE = 'A locked measurement cannot be continued.'
/** A step back at the points a continued Linear had before Continue (B7). */
export const CONTINUE_FLOOR_MESSAGE =
  'The points placed before Continue stay. Select the Linear to edit them.'

let draftCounter = 0
const sketchEnv = (context: PdfToolContext): SketchToolEnv => ({
  newId: context.newId ?? (() => `m${++draftCounter}`),
})

function continuedMarkup(
  context: PdfToolContext,
  markupId: string,
): (PdfMeasurementMarkup & { kind: 'measure-polylength' }) | null {
  const markup = context.document.records.markups.find((m) => m.id === markupId)
  return markup?.kind === 'measure-polylength' && !markup.locked
    ? (markup as PdfMeasurementMarkup & { kind: 'measure-polylength' })
    : null
}

export function beginChainMeasure(
  kind: PdfChainMeasureKind,
  context: PdfToolContext,
  options: ChainMeasureOptions = {},
): ChainMeasureState {
  const sketchTool = rememberedSketchMode(context, kind)
  const base: ChainMeasureState = {
    kind,
    ...(sketchTool ? { sketchTool } : {}),
    draw: beginChainDraw('line'),
    pageId: null,
    hover: null,
    setup: beginMeasureSetup(context.document, kind, options.memory ?? null, options.seed),
    continuing: null,
    sketch: null,
    ...(options.plain ? { plain: true } : {}),
    chain: options.chainMemory ? options.chainMemory.get() : true,
    detection: rememberedDetection(options.detectMemory, {
      sweep: options.sweep ?? PDF_DETECT_FOLLOW.sweep,
    }),
    error: '',
  }
  base.band = runDrawsBand(context, base)
  const from = options.continueFrom
  if (!from || kind !== 'measure-polylength') {
    const started = synced(base, context, options.justificationMemory ?? null, {
      seeded: options.seed?.typeId !== undefined,
    })
    return drawsInSession(started) ? withSketch(started, true) : started
  }
  const markup = continuedMarkup(context, from.markupId)
  if (!markup) return { ...base, error: CONTINUE_LOCKED_MESSAGE }
  const fromStart = from.end === 'start'
  const points = fromStart ? reversedChain(markup.geometry.points) : markup.geometry.points
  const env = sketchEnv(context)
  const vertices = sketchVerticesOf(points, env.newId)
  const continued: ChainMeasureState = {
    ...base,
    draw: { ...base.draw, line: { ...base.draw.line, vertices } },
    pageId: markup.pageId,
    setup: {
      ...base.setup,
      typeId: markup.typeId,
      overrides: {
        ...base.setup.overrides,
        ...(markup.overrides.justification
          ? { justification: markup.overrides.justification }
          : {}),
      },
      similar: true,
    },
    continuing: {
      markupId: markup.id,
      pageId: markup.pageId,
      fromStart,
      before: vertices.length,
      justification: 'center',
      ...(points.some((point) => point.edgeTags)
        ? { edgeTags: points.slice(0, -1).map((point) => point.edgeTags ?? null) }
        : {}),
      ...(points.some((point) => point.fields)
        ? { edgeFields: points.slice(0, -1).map((point) => point.fields ?? null) }
        : {}),
      ...(points.some((point) => point.segment)
        ? { segmentValues: points.slice(0, -1).map((point) => point.segment ?? null) }
        : {}),
    },
  }
  continued.band = runDrawsBand(context, continued)
  // The continued Linear's own justification (J3), seen along the drawn path, and its segments'
  // (B16): the preview draws its band as it is. The run starts at its last segment's.
  const own = synced(continued, context, null, { seeded: true })
  const saved = own.justification ?? 'center'
  const item = fromStart ? swappedBandJustification(saved) : saved
  const segments: Record<string, PdfBandJustification> = {}
  const segmentTags: Record<string, PdfEdgeTags | null> = {}
  points.slice(0, -1).forEach((point, index) => {
    segments[vertices[index].id] = point.justification ?? item
    segmentTags[vertices[index].id] = edgeTagsOfVertex(point) ?? null
  })
  const last = vertices.at(-2)
  return synced(
    {
      ...own,
      continuing: { ...continued.continuing!, justification: item },
      segments,
      segmentTags,
      justification: last ? segments[last.id] : item,
    },
    context,
    null,
  )
}

export const chainMeasureBusy = (state: ChainMeasureState): boolean =>
  state.sketch ? pdfSketchBusy(state.sketch) : chainDrawBusy(state.draw)

/**
 * Whether a run drawn click by click (no sketch session: plain Linear, a Continue run) holds a pick
 * of its own: a point, an arc's end, a rectangle's corner, or a typed value. A continued item's
 * saved points are not the run's.
 */
export function chainDrawOwnDraft(state: ChainMeasureState): boolean {
  const { line, arc, rect } = state.draw
  if (chainDrawHasTyped(state.draw)) return true
  if (!state.continuing) return chainDrawBusy(state.draw)
  return line.vertices.length > state.continuing.before || !!arc.end || !!rect.first
}

/**
 * Whether Enter saves a run drawn click by click now (the bar's Finish ‹kind›): a pick of its own
 * and points enough for the kind, an outline that closes or a path of two points.
 */
export function chainDrawSaveable(state: ChainMeasureState): boolean {
  if (!chainDrawOwnDraft(state)) return false
  const vertices = chainDrawVertices(state.draw)
  return isLoopKind(state.kind) ? canCloseLoop(vertices) : vertices.length >= 2
}

/**
 * What the run takes of Undo and Redo (`PdfHostedTool.steps`): `back` while a point is placed (on
 * a continued Linear at its saved points too, where the step answers with
 * `CONTINUE_FLOOR_MESSAGE`, B7), `forward` while a removed one is held. Neither in the Sketch
 * mode: the session has its own undo.
 */
export const chainMeasureSteps = (state: ChainMeasureState): PdfToolSteps =>
  state.sketch
    ? NO_TOOL_STEPS
    : { back: chainDrawBusy(state.draw), forward: chainDrawCanStepForward(state.draw) }

/** The last placed point (the drawing start of the next segment), or null. */
function lastVertex(state: ChainMeasureState): Point2 | null {
  const last = state.draw.line.vertices.at(-1)
  return last ? { x: last.x, y: last.y } : null
}

/** A fresh drawing on no page, keeping the mode, type and the last sample. */
function restarted(state: ChainMeasureState, context: PdfToolContext): ChainMeasureState {
  return {
    ...state,
    draw: chainDrawReset(state.draw, sketchEnv(context)),
    pageId: null,
    continuing: null,
    segments: {},
    segmentTags: {},
    stepped: [],
    error: '',
  }
}

/** The vertices as plain records; they may lie past the page's edge (decision 22). */
const plainVertices = (vertices: readonly PdfMeasureVertex[]): PdfMeasureVertex[] =>
  vertices.map((v) => (v.bulge ? { x: v.x, y: v.y, bulge: v.bulge } : { x: v.x, y: v.y }))

/**
 * The justification of each segment of a path of `count` points drawn from the run's chain (B16):
 * a placed segment's own, and the run's from the last placed point on.
 */
function segmentJustifications(state: ChainMeasureState, count: number): PdfBandJustification[] {
  const placed = state.draw.line.vertices
  const run = state.justification ?? 'center'
  return Array.from({ length: count }, (_, index) =>
    index < placed.length - 1 ? (state.segments?.[placed[index].id] ?? run) : run,
  )
}

/**
 * A drawn path as a band saves it (B16): the item's justification is the first segment's (a
 * continued Linear keeps its own), in `overrides.justification` when it differs from the type's;
 * a vertex holds a value only where its segment differs from the item's. Without a band: the plain
 * vertices and the setup as it is.
 */
function banded(
  state: ChainMeasureState,
  drawn: readonly PdfMeasureVertex[],
): { setup: PdfMeasureRunSetup; vertices: PdfMeasureVertex[] } {
  const vertices = plainVertices(drawn)
  if (!state.band || !vertices.length) return { setup: state.setup, vertices }
  const values = segmentJustifications(state, vertices.length)
  const item = state.continuing?.justification ?? values[0]
  vertices.forEach((vertex, index) => {
    if (values[index] !== item) vertex.justification = values[index]
  })
  const { justification: _run, ...rest } = state.setup.overrides
  const overrides =
    item !== (state.typeJustification ?? 'center') ? { ...rest, justification: item } : rest
  return { setup: { ...state.setup, overrides }, vertices }
}

/**
 * The edge tags of each segment of a path of `count` points drawn from the run's chain (ET7): a
 * placed segment's own, and the chip's from the last placed point on (an outline's closing edge
 * too). Null: untagged.
 */
export function segmentEdgeTags(
  state: Pick<ChainMeasureState, 'draw' | 'segmentTags' | 'setup'>,
  count: number,
  document: PdfDocument,
): (PdfEdgeTags | null)[] {
  const placed = state.draw.line.vertices
  const run = liveEdgeTags(document, state.setup.edgeTags) ?? null
  return Array.from({ length: count }, (_, index) => {
    const own = index < placed.length - 1 ? state.segmentTags?.[placed[index].id] : undefined
    return own === undefined ? run : (liveEdgeTags(document, own ?? undefined) ?? null)
  })
}

/**
 * `vertices` with each segment's edge tags (ET7) on the vertex it starts from, held as its edge's
 * values of the tags fields (`fields`, by field id).
 */
function withSegmentTags(
  state: ChainMeasureState,
  vertices: readonly PdfMeasureVertex[],
  document: PdfDocument,
): PdfMeasureVertex[] {
  const tags = segmentEdgeTags(state, vertices.length, document)
  return vertices.map((vertex, index) => {
    const { edgeTags: _old, ...rest } = vertex
    return withEdgeFields(rest, tags[index] ?? undefined)
  })
}

/**
 * Every edge of a finished sketch's geometry with the chip's tags (ET7, the Sketch mode), as its
 * edge's field values (F10; the chip's ids are tags fields).
 */
function sketchWithEdgeTags(
  geometry: PdfMarkupGeometry,
  tags: PdfEdgeTags | undefined,
): PdfMarkupGeometry {
  if (!tags) return geometry
  const tag = (vertices: readonly PdfMeasureVertex[], open: boolean) =>
    vertices.map((vertex, index) =>
      open && index === vertices.length - 1 ? vertex : withEdgeFields(vertex, tags),
    )
  if ('loops' in geometry && Array.isArray(geometry.loops))
    return {
      ...geometry,
      loops: geometry.loops.map((loop) => tag(loop, false)),
    } as PdfMarkupGeometry
  if ('points' in geometry && Array.isArray(geometry.points))
    return {
      ...geometry,
      points: tag(geometry.points as PdfMeasureVertex[], true),
    } as PdfMarkupGeometry
  return geometry
}

/** The run with the segments a step placed at the run's justification (B16) and edge tags (ET7). */
function withPlacedSegments(state: ChainMeasureState, draw: ChainDrawState): ChainMeasureState {
  const before = state.draw.line.vertices.length
  const placed = draw.line.vertices
  if (placed.length <= before) return { ...state, draw }
  const segments = { ...state.segments }
  const segmentTags = { ...state.segmentTags }
  const run = state.setup.edgeTags ? structuredClone(state.setup.edgeTags) : null
  for (let index = Math.max(before - 1, 0); index < placed.length - 1; index++) {
    segments[placed[index].id] = state.justification ?? 'center'
    segmentTags[placed[index].id] = run
  }
  return { ...state, draw, segments, segmentTags }
}

/** The draft (or the edit of a continued polylength) of a finished chain, or a refusal. */
export function chainMeasureResult(
  state: ChainMeasureState,
  pageId: string,
  output: ChainDrawOutput,
): { draft: PdfMarkupDraft } | { edit: PdfMarkupGeometryEdit } | { error: string } {
  if (isLoopKind(state.kind)) {
    const outer = loopVertices(output.vertices)
    const issue = loopIssue(outer)
    if (issue) return { error: issue }
    return { draft: measureDraft(state.setup, pageId, loopGeometry(outer)) }
  }
  const drawn = polylengthGeometry(output.vertices, output.closed)
  if (!drawn) return { error: POLYLENGTH_MINIMUM_MESSAGE }
  if (state.continuing) {
    // The segments it had keep their edge tags and field values (ET6, F10); the drawn ones have
    // none.
    const tags = state.continuing.edgeTags ?? []
    const fields = state.continuing.edgeFields ?? []
    const segments = state.continuing.segmentValues ?? []
    const along = drawn.points.map((point, index) => {
      if (index >= drawn.points.length - 1) return point
      const edgeTags = tags[index] ?? undefined
      const own = fields[index] ?? undefined
      const segment = segments[index] ?? undefined
      return edgeTags || own || segment
        ? withEdgeValues(point, {
            ...(edgeTags ? { edgeTags } : {}),
            ...(own ? { fields: own } : {}),
            ...(segment ? { segment } : {}),
          })
        : point
    })
    const points = state.continuing.fromStart ? reversedChain(along) : along
    return { edit: { id: state.continuing.markupId, geometry: { points } } }
  }
  return { draft: measureDraft(state.setup, pageId, drawn) }
}

/** Whether every second point finishes a single-segment Linear (the Chain switch off, A13). */
const singleSegments = (state: ChainMeasureState): boolean =>
  state.kind === 'measure-polylength' && !state.chain && !state.continuing

/** Takes a finished chain as a commit (or edit) and restarts; a refusal keeps the points. */
function settle(
  state: ChainMeasureState,
  drawn: ChainDrawStep,
  context: PdfToolContext,
  memory: PdfMeasureTypeMemory | null,
): PdfToolStep<ChainMeasureState> {
  let step = drawn
  if (!step.output && singleSegments(state)) {
    const vertices = chainDrawVertices(step.state)
    if (vertices.length >= 2)
      step = { state: step.state, output: { vertices: vertices.slice(0, 2), closed: false } }
  }
  const pageId = state.pageId ?? state.hover?.page.pageId ?? null
  if (step.output && pageId) {
    const { setup, vertices: sided } = banded(state, step.output.vertices)
    const vertices = withSegmentTags(state, sided, context.document)
    const output = { ...step.output, vertices }
    const result = chainMeasureResult({ ...state, setup }, pageId, output)
    if ('error' in result) {
      // Keep what was drawn so the user can fix it (a crossing outline is drawn again), each
      // segment with its justification.
      const kept = sketchVerticesOf(output.vertices, sketchEnv(context).newId)
      const values = segmentJustifications(state, kept.length)
      const segments = Object.fromEntries(kept.slice(0, -1).map((v, i) => [v.id, values[i]]))
      const segmentTags = Object.fromEntries(
        kept.slice(0, -1).map((v, i) => [v.id, edgeTagsOfVertex(output.vertices[i]) ?? null]),
      )
      return {
        state: {
          ...state,
          draw: { ...step.state, line: { ...step.state.line, vertices: kept } },
          segments,
          segmentTags,
          error: result.error,
        },
        error: result.error,
      }
    }
    rememberMeasureType(memory, context.document, state.setup)
    const next = restarted({ ...state, draw: step.state }, context)
    return 'draft' in result
      ? { state: next, commit: [result.draft] }
      : { state: next, edits: [result.edit] }
  }
  const error = step.state.error
  return {
    state: { ...withPlacedSegments(state, step.state), error },
    ...(error ? { error } : {}),
  }
}

/** Enter (or double-click): closes a loop, or finishes an open polylength. */
function finish(
  state: ChainMeasureState,
  context: PdfToolContext,
  memory: PdfMeasureTypeMemory | null,
): PdfToolStep<ChainMeasureState> {
  const vertices = chainDrawVertices(state.draw)
  if (!vertices.length) return { state }
  if (isLoopKind(state.kind)) {
    if (!canCloseLoop(vertices))
      return { state: { ...state, error: LOOP_MINIMUM_MESSAGE }, error: LOOP_MINIMUM_MESSAGE }
    return settle(state, { state: state.draw, output: { vertices, closed: true } }, context, memory)
  }
  if (vertices.length < 2)
    return {
      state: { ...state, error: POLYLENGTH_MINIMUM_MESSAGE },
      error: POLYLENGTH_MINIMUM_MESSAGE,
    }
  return settle(state, { state: state.draw, output: { vertices, closed: false } }, context, memory)
}

/** Typed badge fields of the chain tools (`PdfToolMeasurement.field`, and `radius` of Arc). */
const TYPED_FIELDS: Readonly<Record<string, keyof SketchTypedValues>> = Object.freeze({
  length: 'lengthMm',
  angle: 'angleDegrees',
  width: 'widthMm',
  height: 'heightMm',
  radius: 'radiusMm',
})

/** Held typed values with `input` applied; null when `input` is not a badge value. */
export function chainTypedValuesWith(
  held: SketchTypedValues,
  input: TypedInput,
): SketchTypedValues | null {
  if (input.field === null) return {}
  const key = TYPED_FIELDS[input.field]
  if (!key) return null
  const next = { ...held }
  if (input.value === null) delete next[key]
  else {
    const value = Number(input.value)
    if (!Number.isFinite(value)) return null
    next[key] = value
  }
  return next
}

/** Whether the run draws in a sketch session now: all but a Continue run (and `plain`). */
const drawsInSession = (state: ChainMeasureState): boolean =>
  !state.sketch && !state.continuing && !state.plain

/**
 * A new sketch session for the run, or none: Draw at `tool` (else the run's `sketchTool`, else
 * Line); it saves on its first closed loop or ended line (S6).
 */
export function withSketch(
  state: ChainMeasureState,
  on: boolean,
  tool: PdfSketchMode = state.sketchTool ?? 'chain',
): ChainMeasureState {
  return {
    ...state,
    draw: { ...state.draw, line: { ...state.draw.line, vertices: [] } },
    pageId: null,
    continuing: null,
    detection: freshDetection(state.detection),
    error: '',
    sketch: on
      ? beginPdfSketch({
          kind: state.kind,
          markupId: null,
          pageId: null,
          original: null,
          style: state.setup.style,
          chains: [],
          tool,
          saveOnClose: true,
        })
      : null,
  }
}

/** The drawing tool a fresh session keeps after a save on close (S6), else the run's start. */
const keptTool = (state: ChainMeasureState, sketch: PdfSketchState): PdfSketchMode =>
  sketch.machine.tool !== 'modify' &&
  (PDF_SKETCH_TOOLS as readonly string[]).includes(sketch.machine.tool)
    ? (sketch.machine.tool as PdfSketchMode)
    : (state.sketchTool ?? 'chain')

/**
 * A step of the run. `unsaved`: the run as it stood with the sketch the step committed, for a
 * caller that refuses the commit (Draw zone: the sketch stays to be fixed).
 */
export interface ChainMeasureStep extends PdfToolStep<ChainMeasureState> {
  unsaved?: ChainMeasureState
  linearRequest?: PdfLinearRequest
}

/** A finished sketch as a new measurement; the tool stays armed with a new session. */
function sketchCommitted(
  state: ChainMeasureState,
  sketch: PdfSketchState,
  geometry: PdfMarkupGeometry,
  memory: PdfMeasureTypeMemory | null,
  context: PdfToolContext,
  tool?: PdfSketchMode,
): ChainMeasureStep {
  const pageId = sketch.pageId ?? sketch.hover?.page.pageId ?? null
  const next = withSketch({ ...state, sketch }, true, tool)
  if (!pageId) return { state: next }
  rememberMeasureType(memory, context.document, state.setup)
  const tagged = sketchWithEdgeTags(geometry, liveEdgeTags(context.document, state.setup.edgeTags))
  const measured = tagged as Parameters<typeof measureDraft>[2]
  return {
    state: next,
    commit: [measureDraft(state.setup, pageId, measured)],
    unsaved: { ...state, sketch },
  }
}

/** Chain off (A13): the Line tool's second point ends the line, as Enter would. */
function linearSegmentEnded(
  state: ChainMeasureState,
  event: PdfToolEvent,
  step: ReturnType<typeof reducePdfSketch>,
  context: PdfToolContext,
): ReturnType<typeof reducePdfSketch> {
  const tool = step.state.machine.toolState
  // Chain off: the second click. Detect: the end of a drag along a beam.
  const ends =
    (!state.chain && event.type === 'click') ||
    (event.type === 'drag-end' && !!state.detection.beam?.strip)
  if (
    state.kind !== 'measure-polylength' ||
    !ends ||
    step.finished ||
    tool?.tool !== 'chain' ||
    tool.vertices.length < 2
  )
    return step
  return reducePdfSketch(step.state, { type: 'enter' }, context)
}

/** What the bar says while a route shows (DF13, DF11): `detectPrompt`. */
export const chainMeasureRoutePrompt = (state: ChainMeasureState): string | null =>
  detectPrompt(CHAIN_DETECT_VIEW, state)

/** Whether a ⌘/Ctrl-click takes the route and its look-ahead now. */
export const chainMeasureTakesLookAhead = (state: ChainMeasureState): boolean =>
  detectTakesModClick(CHAIN_DETECT_VIEW, state)

/** Whether Tab takes the helper line now (`PdfHostedTool.tab`, DF20): one shows. */
export const chainMeasureTakesTab = (state: ChainMeasureState): boolean =>
  !!state.goesOn?.next || detectTakesTab(CHAIN_DETECT_VIEW, state)

/** The preview while it still belongs to the helper shown (DF31); null otherwise. */
export const chainMeasureLoopPreview = (state: ChainMeasureState) =>
  detectLoopPreview(CHAIN_DETECT_VIEW, state)

/** A move (or drag) of a run drawn click by click: the sample on its page, the live point there. */
function movedDraw(
  state: ChainMeasureState,
  event: Extract<PdfToolEvent, { type: 'move' | 'drag' }>,
  context: PdfToolContext,
): ChainMeasureState {
  const sample = pagePointer(
    event.pointer,
    context,
    state.pageId,
    lastVertex(state),
    snapRoleOfKind(state.kind),
  )
  if (!sample) return { ...state, hover: null, error: '' }
  const draw = chainDrawMove(state.draw, sketchPointerOf(sample), sketchEnv(context))
  return { ...state, draw, hover: sample, error: '' }
}

/** A press, click or release of a run drawn click by click: a point placed, or the run finished. */
function placedDraw(
  state: ChainMeasureState,
  event: Extract<PdfToolEvent, { type: 'drag-start' | 'click' | 'drag-end' }>,
  context: PdfToolContext,
  memory: PdfMeasureTypeMemory | null,
): PdfToolStep<ChainMeasureState> {
  const env = sketchEnv(context)
  // The second press of a double-click places nothing (B9): `double-click` follows and
  // finishes. Its point is rarely the first press's to the last digit (the snap reads it from
  // the point just placed), so the reducer's own test for the same point does not catch it.
  if (event.type === 'click' && (event.presses ?? 1) >= 2) return { state }
  const sample = pagePointer(
    event.pointer,
    context,
    state.pageId,
    lastVertex(state),
    snapRoleOfKind(state.kind),
  )
  if (!sample) return { state: { ...state, error: OFF_PAGES_MESSAGE }, error: OFF_PAGES_MESSAGE }
  const pointer = sketchPointerOf(sample)
  const moved = chainDrawMove(state.draw, pointer, env)
  const wasBusy = chainDrawBusy(moved)
  const step =
    event.type === 'click'
      ? chainDrawClick(moved, pointer, env, event.detail ?? 1)
      : chainDrawDrag(moved, event.type, pointer, env)
  const started = !wasBusy && (chainDrawBusy(step.state) || !!step.output)
  const next: ChainMeasureState = {
    ...state,
    hover: sample,
    pageId: started ? sample.page.pageId : state.pageId,
  }
  return settle(next, step, context, memory)
}

/**
 * One step back of a run drawn click by click (B5, B7, B16): the last point, the segment drawn
 * again at the justification it was placed with.
 */
function steppedBackDraw(
  state: ChainMeasureState,
  context: PdfToolContext,
): PdfToolStep<ChainMeasureState> {
  const own = chainDrawStepBack(state.draw, sketchEnv(context), state.continuing?.before ?? 0)
  if (!own.handled) {
    if (!state.continuing) return { state }
    // B7: the saved points are the item's, not the run's.
    return {
      state: { ...state, error: CONTINUE_FLOOR_MESSAGE },
      error: CONTINUE_FLOOR_MESSAGE,
    }
  }
  // B16: the segment drawn again has the justification it was placed with; the run's own is
  // held for the step forward.
  const held = own.state.removed.length > state.draw.removed.length
  const last = own.state.line.vertices.at(-1)
  const shorter = own.state.line.vertices.length < state.draw.line.vertices.length
  const next: ChainMeasureState = {
    ...state,
    draw: own.state,
    justification: (shorter && last ? state.segments?.[last.id] : undefined) ?? state.justification,
    stepped: held
      ? [...(state.stepped ?? []).slice(0, state.draw.removed.length), state.justification]
      : state.stepped,
    error: '',
  }
  // B6: without its first point the run is on no page, and the tool stays armed.
  if (state.pageId && !chainDrawBusy(own.state))
    return { state: { ...next, pageId: null, freedPageId: state.pageId } }
  return { state: next }
}

/** A run's own step of a drawing click by click, behind Detect (`detectClickPointer`). */
function reduceDrawEvent(
  state: ChainMeasureState,
  event: PdfToolEvent,
  context: PdfToolContext,
  memory: PdfMeasureTypeMemory | null,
): PdfToolStep<ChainMeasureState> {
  const env = sketchEnv(context)
  switch (event.type) {
    case 'move':
    case 'drag':
      return { state: movedDraw(state, event, context) }
    case 'drag-start':
    case 'click':
    case 'drag-end':
      return placedDraw(state, event, context, memory)
    case 'step-back':
      return steppedBackDraw(state, context)
    case 'step-forward': {
      const own = chainDrawStepForward(state.draw, env)
      if (!own.handled) return { state }
      const pageId = state.pageId ?? state.freedPageId ?? null
      const at = state.draw.removed.length - 1
      // The cursor moved to another page while the run was on none (B6): read it on the page the
      // point comes back to, so the rubber band runs to the cursor at once.
      const strayed = pageId !== null && state.hover && state.hover.page.pageId !== pageId
      const from = own.state.line.vertices.at(-1)
      const hover = strayed
        ? pagePointerOnPage(
            state.hover!,
            context,
            pageId,
            from ? { x: from.x, y: from.y } : null,
            snapRoleOfKind(state.kind),
          )
        : null
      return {
        state: {
          ...state,
          draw: hover ? chainDrawMove(own.state, sketchPointerOf(hover), env) : own.state,
          ...(hover ? { hover } : {}),
          pageId,
          justification: state.stepped?.[at] ?? state.justification,
          stepped: (state.stepped ?? []).slice(0, at),
          error: '',
        },
      }
    }
    case 'double-click':
      return chainMeasureBusy(state) ? finish(state, context, memory) : { state }
    case 'enter':
      if (chainDrawHasTyped(state.draw))
        return settle(state, chainDrawEnterTyped(state.draw, env), context, memory)
      // Enter does what the bar's green button says: Finish ‹kind› saves the run; Done, with
      // nothing that can be saved yet, ends the tool.
      if (!chainDrawSaveable(state)) return { state: restarted(state, context), done: true }
      return finish(state, context, memory)
    case 'escape': {
      const own = chainDrawEscape(state.draw, env)
      if (own.handled) return { state: { ...state, draw: own.state, error: '' } }
      if (!chainMeasureBusy(state)) return { state: restarted(state, context), done: true }
      // Keep what can be kept: close a loop of three points, end a polylength of two.
      const vertices = chainDrawVertices(state.draw)
      const keepable = isLoopKind(state.kind) ? canCloseLoop(vertices) : vertices.length >= 2
      if (!keepable) return { state: restarted(state, context) }
      const step = finish(state, context, memory)
      return step.error ? { state: restarted(state, context) } : step
    }
    case 'finish': {
      const vertices = chainDrawVertices(state.draw)
      const keepable = isLoopKind(state.kind) ? canCloseLoop(vertices) : vertices.length >= 2
      const step = keepable ? finish(state, context, memory) : { state }
      return {
        state: restarted(step.state, context),
        ...(step.commit ? { commit: step.commit } : {}),
        ...(step.edits ? { edits: step.edits } : {}),
        done: true,
      }
    }
    // The bar's Discard corner or Discard points: the run's own points go unsaved, where Escape
    // would keep them, and the tool stays armed.
    case 'drop-draft':
      return chainDrawOwnDraft(state) ? { state: restarted(state, context) } : { state }
    case 'cancel':
      return { state: restarted(state, context), done: true }
    case 'typed': {
      const { field, value } = event.input
      const setup = applyMeasureTypeField(context.document, state.setup, field, value)
      if (setup) return { state: { ...state, setup } }
      if (field === PDF_ARC_TOGGLE_FIELD) {
        if (state.sketch) return { state }
        const draw = chainDrawToggleArc(state.draw, env)
        return {
          state: { ...state, draw, error: draw.error },
          ...(draw.error ? { error: draw.error } : {}),
        }
      }
      if (field === MODE_FIELD) {
        if (!(CHAIN_DRAW_MODES as readonly string[]).includes(String(value))) return { state }
        const draw = chainDrawSetMode(state.draw, value as ChainDrawMode, env)
        return {
          state: { ...state, draw, error: draw.error },
          ...(draw.error ? { error: draw.error } : {}),
        }
      }
      const typed = chainTypedValuesWith(chainDrawTyped(state.draw), event.input)
      if (!typed) return { state }
      return settle(
        state,
        chainDrawType(state.draw, typed, !!event.input.commit, env),
        context,
        memory,
      )
    }
  }
}

/** The prompt of a point just placed on a beam of another width (one per width). */
function withBeamMismatch(
  state: ChainMeasureState,
  beam: DetectBeam | null,
  context: PdfToolContext,
  saved?: PdfLinearSavedRun,
): ChainMeasureState {
  const type = runType(context, state)
  if (!beam?.strip || !beam.hit || beam.hit.matches || !type) return state
  const widthMm = (beam.strip.t1 - beam.strip.t0) * beam.ratio
  if (!saved && state.mismatch?.widthMm === widthMm) return state
  const seq = (state.mismatchSeq ?? 0) + 1
  const mismatch = linearMismatchOf({
    document: context.document,
    pageId: state.sketch?.pageId ?? state.hover?.page.pageId ?? '',
    at: beam.strip.o,
    active: type,
    widthMm,
    ratio: beam.ratio,
    seq,
  })
  return mismatch
    ? { ...state, mismatch: saved ? { ...mismatch, saved } : mismatch, mismatchSeq: seq }
    : state
}

/**
 * A click on the highlighted run: saved whole, column face to column face, and the tool stays for
 * the next beam. Null: no run under the click, a line is under way, or the run is too short.
 */
function acceptedRun(
  state: ChainMeasureState,
  sketch: PdfSketchState,
  beam: DetectBeam | null,
  context: PdfToolContext,
  memory: PdfMeasureTypeMemory | null,
  detect: PdfLinearDetect | null,
): ChainMeasureStep | null {
  if (!beam?.strip || !beam.hit || lineVertexCount(sketch) || sketch.machine.session?.chains.length)
    return null
  const { strip, along, widthMm } = beam
  const { from, to } = stripRun(strip, along)
  if (to - from < (strip.t1 - strip.t0) * PDF_LINEAR_DETECT.minRunWidths) return null
  const justification = state.justification ?? 'center'
  const points = [from, to].map((s) => pathPoint(strip, s, widthMm, justification, 1))
  const step = sketchCommitted(
    state,
    { ...sketch, pageId: beam.pageId },
    { points },
    memory,
    context,
    keptTool(state, sketch),
  )
  const saved = { pageId: beam.pageId, points, strip, from, to, justification, ratio: beam.ratio }
  return {
    ...step,
    state: {
      ...withBeamMismatch(step.state, beam, context, saved),
      acceptedRun: true,
      goesOn:
        detect && beam.hit.matches
          ? beginLinearContinue(saved, state.setup.typeId, widthMm, along, context, detect)
          : null,
    },
  }
}

const lineVertexCount = (sketch: PdfSketchState | null | undefined): number => {
  const tool = sketch?.machine.toolState
  return tool?.tool === 'chain' ? tool.vertices.length : 0
}

/**
 * Detect's adapter of the run (`../../detect`): in a session or, on a Continue run, click by click;
 * the session's steps save with `memory`, Linear's beam search is `detect`, its lines `follow`.
 */
function chainDetectHost(
  memory: PdfMeasureTypeMemory | null,
  detectMemory: PdfLinearDetectMemory | null,
  detect: PdfLinearDetect | null,
  follow: PdfLineFollow | null,
  rehearsal?: DetectHost<ChainMeasureState>,
): DetectHost<ChainMeasureState> {
  const shared = {
    detection: (state: ChainMeasureState) => state.detection,
    withDetection: (state: ChainMeasureState, detection: DetectState): ChainMeasureState => ({
      ...state,
      detection,
    }),
    outline: (state: ChainMeasureState) => isLoopKind(state.kind),
    style: (state: ChainMeasureState) => state.setup.style,
    follow,
    memory: detectMemory,
  }
  const session = sessionDetectHost<ChainMeasureState>({
    ...shared,
    session: (state) => state.sketch,
    withSession: (state, sketch, error) => ({
      ...state,
      sketch,
      ...(error === undefined ? {} : { error }),
    }),
    reduce: (state, event, context) =>
      reduceSketchEvent(
        event.type === 'click' ? { ...state, acceptedRun: false } : state,
        state.sketch!,
        event,
        context,
        memory,
      ),
    beam: {
      detect,
      band: (state, context) => {
        const type = runType(context, state)
        const spec = state.band && type ? bandSpecOf(type) : null
        return spec
          ? { thicknessMm: spec.thicknessMm, justification: state.justification ?? 'center' }
          : null
      },
    },
    // Chain off (A13): a Linear's only. An Area's or a Perimeter's outline goes on.
    endsAfterTake: (state) => state.kind === 'measure-polylength' && !state.chain,
  })
  const click = clickRunDetectHost<ChainMeasureState>({
    ...shared,
    chain: (state) => state.draw.line,
    pageId: (state) => state.pageId,
    drawsLine: (state) => state.draw.mode === 'line',
    place: (state, points, context) => ({
      ...withPlacedSegments(state, chainDrawAppend(state.draw, points, sketchEnv(context))),
      error: '',
    }),
    reduce: (state, event, context) => reduceDrawEvent(state, event, context, memory),
    stepBack: steppedBackDraw,
  })
  const of = (state: ChainMeasureState) => (state.sketch ? session : click)
  const host: DetectHost<ChainMeasureState> = {
    ...shared,
    ...(rehearsal ? { rehearsal } : {}),
    beam: session.beam,
    line: (state) => of(state).line(state),
    follows: (state) => of(state).follows(state),
    closesByClick: (state) => !!state.sketch,
    place: (state, points, context) =>
      state.sketch
        ? { ...session.place(state, points, context), acceptedRun: false }
        : click.place(state, points, context),
    reduce: (state, event, context) => of(state).reduce(state, event, context),
    pointer: (state, event, context) => reducePointerEvent(host, state, event, context, memory),
    stepBack: (state, context) => of(state).stepBack(state, context),
    moveLast: (state, point) => session.moveLast!(state, point),
    endsAfterTake: (state) => !!state.sketch && session.endsAfterTake!(state),
    takeEnded: (step) => of(step.state).takeEnded(step),
  }
  return host
}

/** Detect's view of a run for the bar, the keys and the preview. */
const CHAIN_DETECT_VIEW: DetectView<ChainMeasureState> = chainDetectHost(null, null, null, null)

/**
 * An event of a run behind Detect's filter: a session's, with Linear's one click on a beam and its
 * prompt of another width around `detectSessionPointer`; or a Continue run's drawing click by click.
 */
function reducePointerEvent(
  host: DetectHost<ChainMeasureState>,
  state: ChainMeasureState,
  event: PdfToolEvent,
  context: PdfToolContext,
  memory: PdfMeasureTypeMemory | null,
): ChainMeasureStep {
  if (!state.sketch) return detectClickPointer(host, state, event, context)
  // The bar's Type field still sets the run's type.
  if (event.type === 'typed') {
    const setup = applyMeasureTypeField(
      context.document,
      state.setup,
      event.input.field,
      event.input.value,
    )
    if (setup) return { state: { ...state, setup } }
  }
  // The second press of a double-click adds no point: nothing for Detect to do.
  const second = event.type === 'click' && (event.presses ?? 1) > 1
  if (second && state.acceptedRun) return { state }
  const step = detectSessionPointer(host, state, event, context, (filtered) =>
    event.type === 'click' && !second && filtered.event !== event
      ? acceptedRun(
          state,
          filtered.state.sketch!,
          filtered.beam,
          context,
          memory,
          host.beam?.detect ?? null,
        )
      : null,
  )
  return lineVertexCount(step.state.sketch) > lineVertexCount(state.sketch)
    ? { ...step, state: withBeamMismatch(step.state, step.state.detection.beam ?? null, context) }
    : step
}

function reduceSketchEvent(
  state: ChainMeasureState,
  sketch: PdfSketchState,
  event: PdfToolEvent,
  context: PdfToolContext,
  memory: PdfMeasureTypeMemory | null,
): ChainMeasureStep {
  if (event.type === 'cancel') return { state: withSketch(state, true), done: true }
  if (event.type === 'finish') {
    const step = finishPdfSketch(sketch, context)
    if (step.finished)
      return {
        ...sketchCommitted(state, step.state, step.finished, memory, context),
        ...pdfSketchStepExtras(step),
        done: true,
      }
    // Nothing drawn: nothing to say. Otherwise the host tells why it was not kept.
    const drawn = !!sketch.machine.session?.chains.length
    return {
      state: withSketch(state, true),
      ...(drawn ? { error: `${SKETCH_NOT_KEPT_MESSAGE} ${step.error ?? ''}`.trim() } : {}),
      done: true,
    }
  }
  // Escape with closed outlines and nothing to step back saves them; a refused check keeps the
  // session with its reason.
  if (event.type === 'escape' && pdfSketchEscapeSaves(sketch)) {
    const step = finishPdfSketch(sketch, context)
    if (step.finished)
      return {
        ...sketchCommitted(
          state,
          step.state,
          step.finished,
          memory,
          context,
          keptTool(state, sketch),
        ),
        ...pdfSketchStepExtras(step),
      }
    return { state: { ...state, sketch: step.state, error: step.error ?? '' }, error: step.error }
  }
  // Escape with nothing drawn ends the tool, an armed drawing tool too; Enter too (TF5, Done).
  if (
    (event.type === 'escape' && pdfSketchEscapeEnds(sketch)) ||
    (event.type === 'enter' && pdfSketchEnterEnds(sketch))
  )
    return { state: withSketch(state, true), done: true }
  // Discard outlines (TF6): the closed outlines go unsaved, a fresh session with the tool kept.
  if (
    event.type === 'drop-draft' &&
    !pdfSketchOpenOutline(sketch) &&
    pdfSketchHoldsOutlines(sketch)
  )
    return { state: withSketch(state, true, keptTool(state, sketch)) }
  // A double-click's second press adds no point: the `double-click` after it ends the line (B9).
  if (event.type === 'click' && (event.presses ?? 1) > 1 && pdfSketchLineRuns(sketch))
    return { state }
  const step = linearSegmentEnded(state, event, reducePdfSketch(sketch, event, context), context)
  // Enter's Finish, or a first loop closed (S6): saved, and a fresh session with the tool armed.
  if (step.finished)
    return {
      ...sketchCommitted(
        state,
        step.state,
        step.finished,
        memory,
        context,
        keptTool(state, step.state),
      ),
      ...pdfSketchStepExtras(step),
    }
  return {
    state: { ...state, sketch: step.state, error: step.error ?? '' },
    ...(step.error ? { error: step.error } : {}),
    // Show issue's frame, Simplify's and Fix's notices.
    ...pdfSketchStepExtras(step),
  }
}

export function reduceChainMeasure(
  current: ChainMeasureState,
  event: PdfToolEvent,
  context: PdfToolContext,
  memory: PdfMeasureTypeMemory | null = null,
  chainMemory: PdfChainSwitchMemory | null = null,
  justificationMemory: PdfJustificationMemory | null = null,
  detectMemory: PdfLinearDetectMemory | null = null,
  detect: PdfLinearDetect | null = detectBeam,
  follow: PdfLineFollow | null = followPage,
): ChainMeasureStep {
  const step = reduceChainMeasureEvent(
    current,
    event,
    context,
    memory,
    chainMemory,
    justificationMemory,
    detectMemory,
    detect,
    follow,
  )
  // The band flag and the justification follow the run's type (the bar's Type field, a type edit).
  const band = runDrawsBand(context, step.state)
  // A finished Continue goes on with new Linears, in a session.
  const after = drawsInSession(step.state) ? withSketch(step.state, true) : step.state
  const state = synced({ ...after, band }, context, justificationMemory)
  const answer =
    current.mismatch && state.setup.typeId !== current.mismatch.activeTypeId
      ? answeredRun(current.mismatch, state.setup.typeId, context)
      : {}
  // The app's prompt follows the run's mismatch; another condition answers it.
  const open =
    state.mismatch && state.mismatch.activeTypeId === state.setup.typeId && !step.done
      ? state.mismatch
      : null
  const request: PdfLinearRequest | null =
    open && open !== current.mismatch
      ? { kind: 'mismatch', mismatch: open }
      : current.mismatch && !open
        ? { kind: 'mismatch-gone' }
        : null
  return {
    ...step,
    ...answer,
    state: { ...state, mismatch: open },
    ...(request ? { linearRequest: request } : {}),
    // A run saved with a question open is finished by its answer (Repeat off ends then, TF11).
    ...(request?.kind === 'mismatch' ? { saved: false } : {}),
  }
}

const runType = (context: PdfToolContext, state: ChainMeasureState) =>
  context.document.records.measurementTypes.find(
    (candidate) => candidate.id === state.setup.typeId,
  ) ?? null

/** Whether the run draws a Linear band (its type's Draw as): the Justification field shows. */
function runDrawsBand(context: PdfToolContext, state: ChainMeasureState): boolean {
  if (state.kind !== 'measure-polylength') return false
  const type = runType(context, state)
  return !!type && !!bandSpecOf(type)
}

/**
 * The run with its justification in step with its type (J3): a type not resolved before starts
 * at the justification remembered for it, else (or for a seeded run, `seeded`) the setup's own
 * override, else the type's; `setup.overrides.justification` holds it only while the run draws a
 * band and it differs from the type's.
 */
function synced(
  state: ChainMeasureState,
  context: PdfToolContext,
  justificationMemory: PdfJustificationMemory | null,
  options: { seeded?: boolean } = {},
): ChainMeasureState {
  const type = runType(context, state)
  const own: PdfBandJustification = type?.justification ?? 'center'
  let justification = state.justification
  if (justification === undefined || state.justificationTypeId !== state.setup.typeId) {
    const remembered = options.seeded
      ? undefined
      : justificationMemory?.get(context.document.documentId, state.setup.typeId)
    // The setup's own override counts only at the start (a seed, a continued Linear): another
    // condition chosen later starts at its remembered or own justification.
    const initial =
      state.justification === undefined ? state.setup.overrides.justification : undefined
    justification = remembered ?? initial ?? own
  }
  const saved = state.band && justification !== own ? justification : undefined
  const overrides = state.setup.overrides
  const unchanged =
    justification === state.justification &&
    state.justificationTypeId === state.setup.typeId &&
    state.typeJustification === own &&
    overrides.justification === saved
  if (unchanged) return state
  const { justification: _dropped, ...rest } = overrides
  return {
    ...state,
    justification,
    justificationTypeId: state.setup.typeId,
    typeJustification: own,
    setup: { ...state.setup, overrides: saved ? { ...rest, justification: saved } : rest },
  }
}

/** Left → Center → Right → Left (Space, J4). */
const nextJustification = (current: PdfBandJustification): PdfBandJustification =>
  JUSTIFICATION_ORDER[(JUSTIFICATION_ORDER.indexOf(current) + 1) % JUSTIFICATION_ORDER.length]

/** Left and Right swapped, Center kept (Shift+Space, J4). */
const swappedJustification = (current: PdfBandJustification): PdfBandJustification =>
  current === 'left' ? 'right' : current === 'right' ? 'left' : current

/** The bar's and Space's order. */
export const JUSTIFICATION_ORDER: readonly PdfBandJustification[] = ['left', 'center', 'right']

/** The run with the user's justification, remembered for its condition. */
function withChosenJustification(
  state: ChainMeasureState,
  context: PdfToolContext,
  justification: PdfBandJustification,
  justificationMemory: PdfJustificationMemory | null,
): ChainMeasureState {
  justificationMemory?.set(context.document.documentId, state.setup.typeId, justification)
  return synced(
    { ...state, justification, justificationTypeId: state.setup.typeId },
    context,
    justificationMemory,
  )
}

/** Tab after a run taken in one click: on along the next one (LD9). Null: another event. */
function wentOn(
  state: ChainMeasureState,
  event: PdfToolEvent,
  context: PdfToolContext,
  memory: PdfMeasureTypeMemory | null,
  detect: PdfLinearDetect | null,
): ChainMeasureStep | null {
  const { goesOn, sketch } = state
  if (event.type !== 'typed' || event.input.field !== PDF_TAB_FIELD) return null
  if (!goesOn?.next || !sketch || !detect || !(Number(event.input.value) > 0)) return null
  const further = continuedLinear(goesOn, sketch.hover?.point ?? null, context, detect)
  if (!further) return { state: { ...state, goesOn: null } }
  const next = { ...state, goesOn: further.walk }
  const reveal = { pageId: goesOn.pageId, point: further.reveal }
  if ('edit' in further) return { state: next, edits: [further.edit], reveal }
  const step = sketchCommitted(
    next,
    { ...sketch, pageId: goesOn.pageId },
    { points: further.points },
    memory,
    context,
    keptTool(state, sketch),
  )
  return { ...step, reveal }
}

function reduceChainMeasureEvent(
  given: ChainMeasureState,
  event: PdfToolEvent,
  context: PdfToolContext,
  memory: PdfMeasureTypeMemory | null,
  chainMemory: PdfChainSwitchMemory | null,
  justificationMemory: PdfJustificationMemory | null,
  detectMemory: PdfLinearDetectMemory | null,
  detect: PdfLinearDetect | null,
  follow: PdfLineFollow | null,
): ChainMeasureStep {
  const on = wentOn(given, event, context, memory, detect)
  if (on) return on
  const state = given.goesOn && !keepsGoing(event) ? { ...given, goesOn: null } : given
  // DF31: the preview walks with nothing remembered.
  const rehearsal = memory ? chainDetectHost(null, detectMemory, detect, follow) : undefined
  const host = chainDetectHost(memory, detectMemory, detect, follow, rehearsal)
  const bar = reduceBarField(state, event, context, chainMemory, justificationMemory)
  if (bar) return { ...bar, state: withLoopPreview(host, bar.state, context) }
  return reduceWithDetect(host, state, event, context)
}

/** The bar's own fields of the run (not Detect's, nor the Type field); null: another event. */
function reduceBarField(
  state: ChainMeasureState,
  event: PdfToolEvent,
  context: PdfToolContext,
  chainMemory: PdfChainSwitchMemory | null,
  justificationMemory: PdfJustificationMemory | null,
): ChainMeasureStep | null {
  if (
    event.type === 'typed' &&
    event.input.field === PDF_SPACE_FIELD &&
    !(state.sketch && pdfSketchTakesSpace(state.sketch))
  ) {
    // J4: Space steps the band's justification, Shift+Space swaps Left and Right; B16: for the
    // segment being drawn and the ones after it, on a continued Linear too; in a session, for the
    // whole Linear (Draw offset's flip goes first).
    if (!state.band) return { state }
    const current = state.justification ?? 'center'
    const next = event.shift ? swappedJustification(current) : nextJustification(current)
    return { state: withChosenJustification(state, context, next, justificationMemory) }
  }
  if (event.type === 'typed' && event.input.field === JUSTIFICATION_FIELD) {
    const value = event.input.value
    if (!state.band) return { state }
    if (!(PDF_BAND_JUSTIFICATIONS as readonly unknown[]).includes(value)) return { state }
    return {
      state: withChosenJustification(
        state,
        context,
        value as PdfBandJustification,
        justificationMemory,
      ),
    }
  }
  if (event.type === 'typed' && event.input.field === CHAIN_SWITCH_FIELD) {
    if (state.kind !== 'measure-polylength' || state.continuing) return { state }
    const on = !!event.input.value
    chainMemory?.set(on)
    return { state: { ...(state.sketch ? state : restarted(state, context)), chain: on } }
  }
  return null
}

/**
 * The pieces of the band a line of the run would draw, or null: the type draws a line, or no scale
 * under its first point (A17, as a saved band). Pure, unlike `paperBand`, which notes the band for
 * picking.
 */
function runBandPieces(
  state: ChainMeasureState,
  context: PdfToolContext,
  line: readonly Point2[],
  pageId: string,
): readonly Point2[][] | null {
  const type = runType(context, state)
  if (!state.band || !type || !line.length) return null
  const ratio = scaleAt(context.document, pageId, line[0])?.ratio ?? null
  return scaledBand(line, type, ratio, state.setup.overrides)?.pieces ?? null
}

export { LINEAR_DETECT_FIELD, PDF_GHOST_DRAFT, PDF_LOOK_AHEAD_DRAFT, PDF_ROUTE_DRAFT }

/** The preview: the rubber band, the measurement as it would be committed, points and badges. */
export function chainMeasurePreview(
  state: ChainMeasureState,
  context: PdfToolContext,
): PdfToolPreview | null {
  const run = withContinueRing(state.goesOn, runPreview(state, context))
  return run && detectOverlays(CHAIN_DETECT_VIEW, state, run, context)
}

function runPreview(state: ChainMeasureState, context: PdfToolContext): PdfToolPreview | null {
  // A swept route (Sweep), or the helper line alone.
  const route = detectShownRoute(CHAIN_DETECT_VIEW, state)
  if (state.sketch) {
    const preview = pdfSketchPreview(
      route ? withRouteDrawn(state.sketch, route) : state.sketch,
      context,
      (geometry, pageId) =>
        markupFromDraft(measureDraft(state.setup, pageId, geometry as never), {
          id: 'pdf-tool-draft',
          author: '',
          now: '',
        }),
      { bandOf: (line, pageId) => runBandPieces(state, context, line, pageId) },
    )
    if (!preview) return preview
    if (route) {
      const tool = state.sketch.machine.toolState
      const placed = tool?.tool === 'chain' ? tool.vertices : []
      return {
        ...preview,
        drafts: [...preview.drafts, ...routeDrafts(CHAIN_DETECT_VIEW, state, route, placed)],
      }
    }
    const beam = state.detection.beam
    if (!beam?.strip || lineVertexCount(state.sketch)) return preview
    // The beam under the cursor before the first point: the run a click would start on.
    return {
      ...preview,
      fills: [
        ...(preview.fills ?? []),
        {
          rings: [stripRing(beam.strip, beam.along, beam.widthMm)],
          color: PDF_SKETCH_LOOK.fill,
          opacity: PDF_SKETCH_LOOK.fillOpacity,
        },
      ],
    }
  }
  const sample = state.hover
  const pageId = state.pageId ?? sample?.page.pageId ?? null
  if (!pageId) return null
  // A Continue run's route drawn as a click would place it; the added segments take the run's
  // justification and edge tags (`banded`, `withSegmentTags` read the placed ones).
  const drawn = route ? routeDrawn(state.draw.line.vertices, state.draw.line.live, route) : null
  const preview = chainDrawPreview(
    drawn ? { ...state.draw, line: { ...state.draw.line, ...drawn } } : state.draw,
  )
  const drafts: PdfToolPreview['drafts'] = []
  const identity = { id: 'pdf-tool-draft', author: '', now: '' }
  // The rubber band as a plain polyline (or polygon) in the measurement's style: the chain stays
  // visible however the measurement kind is drawn.
  if (preview.rubber.length >= 2)
    drafts.push(
      markupFromDraft(
        preview.closed
          ? {
              kind: 'polygon',
              pageId,
              style: state.setup.style,
              geometry: { points: preview.rubber },
            }
          : {
              kind: 'polyline',
              pageId,
              style: state.setup.style,
              geometry: { points: preview.rubber },
            },
        identity,
      ),
    )
  // Each segment on its side (B16).
  const { setup, vertices: sided } = banded(state, preview.vertices)
  const vertices = withSegmentTags(state, sided, context.document)
  const geometry = isLoopKind(state.kind)
    ? canCloseLoop(vertices) && !loopIssue(loopVertices(vertices))
      ? loopGeometry(vertices)
      : null
    : polylengthGeometry(vertices)
  if (geometry) drafts.push(markupFromDraft(measureDraft(setup, pageId, geometry), identity))
  if (route) drafts.push(...routeDrafts(CHAIN_DETECT_VIEW, state, route, state.draw.line.vertices))
  const marks = inferenceMarks(
    chainDrawHasTyped(state.draw) ? null : preview.inference,
    preview.live,
  )
  return {
    pageId,
    drafts,
    markers: [
      ...preview.placed.map((at) => ({ at, role: 'vertex' as const })),
      ...(marks.cursor ? [marks.cursor] : []),
    ],
    guides: marks.guides,
    measurements: preview.measurements,
  }
}
