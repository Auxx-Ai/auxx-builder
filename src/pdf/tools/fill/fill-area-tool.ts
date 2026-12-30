/**
 * Fill area (`FA`): a sketch session on the PDF tool host (F1) that fills rooms from the drawing.
 * Nothing is a markup before Finish.
 *
 * - **The face map** of the view holding the cursor comes from the app through a
 *   `PdfFillAreaSource`: the tool says what it wants (`fillAreaMapRequest`: page, view, gap size,
 *   boundaries) and reads the source's cache at every event; the app fetches the page and the map
 *   (the `pdf.face-map` worker job) and sends `FILL_READY_FIELD` when one arrives. Until the map of
 *   the view is there the bar reads "Reading the drawing…"; a map of the same view (an older gap
 *   size) is used meanwhile. Before the first operation the view follows the cursor; after it the
 *   session stays in its view and on its page.
 * - **The selection** is a list of operations (`./fill-selection.ts`) with its own undo and redo
 *   (⌘Z, ⇧⌘Z as `SKETCH_COMMAND_FIELD`, and `step-back` / `step-forward`). Boundaries are entries
 *   of the same history beside the operations.
 * - **Fill click** (F2): the hovered face is outlined (red with its leak points when it is open); a
 *   click takes it in the next operation's mode (the bar's, or Shift Add, Alt Subtract, Shift+Alt
 *   Intersect; F3). An open face is refused with its leaks shown and the gap field highlighted; a
 *   second click on the same open face takes it anyway. With Split at openings up to the map's
 *   faces are split at their necks, so a room that leaked through a doorway or a storefront is a
 *   closed piece of its own and a click takes the piece under the cursor; its virtual doors are
 *   drawn dotted like chords and keep their place at Finish.
 * - **The bar:** Draw, Mode, Close gaps up to (real units of the page's calibration, live: F7),
 *   Split at openings up to (the door width, live, RM3),
 *   Measure to (the condition's, written back to it as one undo step outside the session, F6),
 *   Columns as holes with its maximum size, Room names, Merge, Output and the condition; the red
 *   and green buttons. The gap size, the switches, the hole size and the Output are remembered per browser
 *   (`./fill-area-memory.ts`).
 * - **Finish** (`./fill-finish.ts`): one undo step. Areas or Perimeters of the condition with its
 *   sticky field values and edge tags (`commit`), or zones that set a field (`mutation`); with an Area selected at the
 *   start (F11) the session opens on its loops and Finish replaces its geometry (one `edit`: every
 *   part in that one Area; hole values carried by the history's reconcile step, edge tags by the
 *   edges that stayed on their lines).
 * - **Fill brush, Pen, Rectangle, Boundary pen** (`reduceRun`): a brush stroke is one `faces`
 *   operation on release (Alt-drag removes; `./fill-brush.ts`); Pen and Boundary pen run on the
 *   shape tools' chain reducer (snapping, rubber band, close on the first point, Enter or a
 *   double-click, Backspace removing the last point), Rectangle on their box reducer (a drag or two
 *   clicks). Pen and Rectangle add a `polygon` operation in the mode held when they close (else the
 *   bar's); Boundary pen adds boundaries (`fillAreaAddBoundary`). Finish (⌘/Ctrl Enter, the bar's
 *   Finish, leaving the tool) closes a running run first.
 * - **Escape** ends a running stroke or run without applying it; else it clears a refusal; else it
 *   saves the filled rooms through Finish (a refusal keeps the session), and with nothing filled
 *   ends the session. Enter with nothing filled ends it too (TF5).
 * - **The bar's buttons** (`fillAreaDraftButtons`): the green names the step (Save area, Close
 *   outline, Finish boundary; Done with nothing to save), the red what it drops (Discard points,
 *   Discard corner; Cancel, which leaves without saving).
 *
 * The reducer is pure but for reading the source and the memory.
 */
import { nearestDesignUnits, unitFamily } from '../../../units/length'
import { Paintbrush, PaintBucket, PencilLine, PenTool, Square } from 'lucide-react'
import { PDF_FILL_AREA, PDF_ROOM_SPLIT } from '../../../config/pdf-policy'
import { withTraits } from '../../../shell/tools/hosted-tool-traits'
import type { HistoryMutation } from '../../../shell/history/document-history'
import type { ToolCursor } from '../../../ui/tool-cursor'
import type { Point2 } from '../../../geometry/vec2'
import type { PdfBox } from '../../../integrations/pdf/page-geometry'
import { editMeasurementTypeMutation } from '../../commands/measurement-types'
import { addFieldMutation } from '../../commands/field-list'
import { addZoneMutation } from '../../commands/zones'
import {
  type FaceMap,
  type FaceSegment,
  faceLeaks,
  faceMapKey,
  faceMapView,
} from '../../drawing/face-map'
import { type FillMeasureTo, type FillOutlineSegment } from '../../drawing/fill-outline'
import type { MaskPart } from '../../drawing/region-raster'
import type { RegionPage } from '../../drawing/regions'
import { edgeSegmentAt } from '../../drawing/edge-overlay'
import { type TextPhrase, textPhrases } from '../../drawing/text-phrases'
import type { FaceMapPageData } from '../../jobs/face-map'
import { faceMapRegionPage } from '../../jobs/face-map'
import { ratioAt as indexRatioAt } from '../../drawing-index/passes'
import { scaleAt } from '../../measure/scale'
import { SKETCH_COMMAND_FIELD } from '../../measure/sketch/sketch-session'
import { newPdfId, type PdfDocument } from '../../model/document'
import { fieldOnObjects, type PdfFieldValues } from '../../model/field'
import { withEdgeFields } from '../../model/edge-tags'
import type { PdfMarkupStyle } from '../../model/markup'
import type { PdfMeasureAreaGeometry, PdfMeasureVertex } from '../../model/measurement'
import { MEASURE_TO_LABELS, PDF_MEASURE_TO } from '../../model/measurement-type'
import { flattenVertices } from '../../model/polygon'
import { regionIssues } from '../../model/region'
import { FIRST_ZONE_SET_NAME } from '../../model/zone'
import { pdfAuthorStore } from '../../settings/author'
import { zoneLengthPreferences } from '../../takeoff/zone-values'
import { nextZoneColor, nextZoneName } from '../../takeoff/zones'
import { stackToPageMm } from '../../view/page-layout'
import {
  cancelButton,
  doneButton,
  dropButton,
  endButtons,
  finishButton,
  greenButton,
  type PdfDraftButtons,
  type PdfHostedTool,
  type PdfMarkupDraft,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPointer,
  type PdfToolPreview,
  type PdfToolStatusField,
  type PdfToolStatusRow,
  type PdfToolStep,
  type PdfToolSteps,
  PDF_DRAWING_TRAITS,
  PDF_FINISH_FIELD,
  pageUnderPoint,
} from '../common'
import {
  type BoxShapeState,
  beginBoxShape,
  boxShapeBusy,
  boxShapePreview,
  boxShapeSteps,
  reduceBoxShape,
} from '../shapes/box-shapes'
import {
  beginChainShape,
  type ChainShapeState,
  chainShapeBusy,
  chainShapePointCount,
  chainShapePreview,
  chainShapeSteps,
  POLYGON_MINIMUM_MESSAGE,
  reduceChainShape,
} from '../shapes/chain-shapes'
import { POLYLINE_MINIMUM_MESSAGE } from '../shapes'
import {
  applyMeasureTypeField,
  beginMeasureSetup,
  MEASURE_EDGE_TAGS_FIELD,
  MEASURE_FIELD_ROW_PREFIX,
  MEASURE_FIELDS_FIELD,
  MEASURE_TYPE_FIELD,
  measureDraft,
  measureEdgeTagsStatusField,
  measureFieldsStatusFields,
  measureSetupOf,
  measureTypeById,
  measureTypeStatusField,
  type PdfMeasureRunSetup,
  runEdgeFields,
} from '../measure/chain/measure-tool-common'
import { rememberedToolMode } from '../tool-mode-memory'
import {
  appFillAreaMemory,
  FILL_AREA_OUTPUTS,
  type FillAreaOptions,
  type FillAreaOutput,
  type PdfFillAreaMemory,
} from './fill-area-memory'
import { beginFillStroke, extendFillStroke, type FillStroke, fillStrokeRemoves } from './fill-brush'
import { type FillFinishResult, fillMaskParts, finishFillParts } from './fill-finish'
import { boxesMeet, lineStyle, previewMarkup, ringDraft, segmentDraft } from './fill-preview-drafts'
import {
  bridgeMaskGaps,
  evaluateFillSelection,
  extendFillEvaluation,
  FILL_MODE_LABELS,
  FILL_MODES,
  type FillEvaluation,
  type FillMode,
  type FillOperation,
  type FillShape,
  faceParts,
  fillOperationMode,
  maskParts,
  seedFace,
} from './fill-selection'
import { oneOpacity } from '../../model/markup'

export const PDF_FILL_AREA_TOOL_ID = 'pdf-fill-area'
export const PDF_FILL_AREA_CHORD = 'FA'

/** The typed field the app sends when a page or a face map it asked for arrived. */
export const FILL_READY_FIELD = 'fill.ready'
export const FILL_DRAW_FIELD = 'fill.draw'
export const FILL_MODE_FIELD = 'fill.mode'
export const FILL_GAP_FIELD = 'fill.gap'
/** Split rooms at openings up to: the door width, real mm; 0 splits none. */
export const FILL_SPLIT_FIELD = 'fill.split'
export const FILL_MEASURE_TO_FIELD = 'fill.measureTo'
export const FILL_COLUMNS_FIELD = 'fill.columnsAsHoles'
export const FILL_MAX_HOLE_FIELD = 'fill.maxHole'
export const FILL_ROOM_NAMES_FIELD = 'fill.roomNames'
export const FILL_MERGE_FIELD = 'fill.merge'
export const FILL_OUTPUT_FIELD = 'fill.output'
/** The Edges overlay switch: the page's lines drawn by class. */
export const FILL_EDGES_FIELD = 'fill.edges'
/**
 * The typed field the app sends when the Set's edge rules changed: the page and its maps are read
 * again (the app forgot them first).
 */
export const FILL_RELOAD_FIELD = 'fill.reload'
/** The gap field's class while an open face was refused (highlighted). */
export const FILL_GAP_ATTENTION_CLASS =
  'pdf-fill-area-gap--attention border-destructive ring-2 ring-destructive/40'

export const FILL_READING_MESSAGE = 'Reading the drawing…'
export const FILL_ON_LINE_MESSAGE = 'Click inside a room, not on a line.'
export const FILL_OUTSIDE_MESSAGE = 'Click inside this view, or Finish first.'
export const FILL_OTHER_PAGE_MESSAGE = 'Fill area works on one page: Finish first.'
export const FILL_EMPTY_MESSAGE = 'Fill a room first.'
export const FILL_INVALID_MESSAGE = 'The filled rooms make no valid area.'
export const FILL_OPEN_MESSAGE =
  'This room is open: it leaks out of the view at the red points. Close larger gaps, or click it again to take it anyway.'
/** An open face spreading over most of the view (never taken). */
export const FILL_FLOOD_MESSAGE =
  'This fill runs out over the drawing: a line around the room is missing at the red points. Draw the missing edge with the Boundary pen, or close larger gaps.'
export const FILL_NOT_AREA_MESSAGE = 'Fill area opens on one Area.'
export const FILL_LOCKED_MESSAGE = 'A locked Area cannot be filled again.'

// ── The drawing the session reads ───────────────────────────────────────────────────────────

/** One page as the session reads it (from the app; see the file comment). */
export interface FillAreaPage {
  pageId: string
  /** The page's key of its face maps (document and page). */
  pageKey: string
  /** What the face map worker reads. */
  data: FaceMapPageData
  /** The page read for regions (Finish: outlines onto its lines), read once when first asked. */
  read(): RegionPage | null
  /** The page's text phrases (room names), joined once when first asked. */
  phrases(): readonly TextPhrase[]
  /** Real mm per paper mm by the drawing's scales, null where none. */
  ratioAt(p: Point2): number | null
}

/** A page from its data, its reads made when first asked. */
export function fillAreaPage(pageKey: string, pageId: string, data: FaceMapPageData): FillAreaPage {
  let read: RegionPage | null | undefined
  let phrases: readonly TextPhrase[] | undefined
  return {
    pageId,
    pageKey,
    data,
    read: () => {
      if (read === undefined) read = faceMapRegionPage(data)
      return read
    },
    phrases: () => {
      phrases ??= textPhrases(data.runs)
      return phrases
    },
    ratioAt: (p) => indexRatioAt(data.scales, p),
  }
}

/** The face map the session wants now. */
export interface FillAreaMapRequest {
  pageId: string
  pageKey: string
  /** The view holding this point; null: the page. */
  at: Point2 | null
  gapRealMm: number | null
  boundaries: FaceSegment[]
  /** Split faces at necks up to this, real mm; null: none. */
  maxDoorRealMm: number | null
  /** False: only the boundaries are edges (the Paint bucket's Markups only); absent: true. */
  drawing?: boolean
  /** The page's box the window may reach (the Paint bucket's); absent: the drawing's extent. */
  extent?: PdfBox
  /** The map's key (`faceMapKey`). */
  key: string
}

/** Where the session reads the drawing (the app's cache; tests pass their own). */
export interface PdfFillAreaSource {
  /** The page; null while it loads; `unreadable` when it cannot be filled from. */
  page(documentId: string, pageId: string): FillAreaPage | { unreadable: string } | null
  /** The cached map of a request, or null; `unreadable` when the worker could not read the page. */
  map(request: FillAreaMapRequest): FaceMap | { unreadable: string } | null
}

/** A source that has nothing (the session waits). */
export const NO_FILL_AREA_SOURCE: PdfFillAreaSource = { page: () => null, map: () => null }

// ── State ────────────────────────────────────────────────────────────────────────────────────

/** The session's draw tools (Fill click `FA-2`; Fill brush, Pen, Rectangle, Boundary pen `FA-3`). */
export type FillAreaDrawTool = 'fill-click' | 'fill-brush' | 'pen' | 'rectangle' | 'boundary-pen'
export const FILL_AREA_DRAW_TOOLS: readonly {
  value: FillAreaDrawTool
  label: string
  tooltip: string
  icon: typeof PaintBucket
}[] = [
  {
    value: 'fill-click',
    label: 'Fill click',
    tooltip: 'Fill click: click a room to fill it',
    icon: PaintBucket,
  },
  {
    value: 'fill-brush',
    label: 'Fill brush',
    tooltip: 'Fill brush: drag across rooms to fill them (Alt-drag removes them)',
    icon: Paintbrush,
  },
  {
    value: 'pen',
    label: 'Pen',
    tooltip: 'Pen: click an outline point by point; it is added or cut by the mode',
    icon: PenTool,
  },
  {
    value: 'rectangle',
    label: 'Rectangle',
    tooltip: 'Rectangle: drag a box; it is added or cut by the mode',
    icon: Square,
  },
  {
    value: 'boundary-pen',
    label: 'Boundary pen',
    tooltip: 'Boundary pen: draw a line that rooms stop at',
    icon: PencilLine,
  },
]

export const FILL_PEN_PROMPT =
  'Click the outline point by point; click the first point, press Enter or double-click to close it.'
export const FILL_RECTANGLE_PROMPT = 'Drag a box, or click two corners.'
export const FILL_BOUNDARY_PROMPT =
  'Click the boundary point by point; Enter or a double-click ends it. Rooms stop at it.'
export const FILL_BRUSH_PROMPT = 'Drag across rooms to fill them (Alt-drag removes them).'

/** One step of the session's history: an operation, or boundaries drawn. */
export type FillEntry =
  | { kind: 'operation'; operation: FillOperation }
  | { kind: 'boundary'; segments: FaceSegment[] }

export interface FillAreaHover {
  label: number
  key: string
  open: boolean
  parts: MaskPart[]
  leaks: Point2[]
}

export interface FillAreaState {
  pageId: string | null
  page: FillAreaPage | null
  /** Why the page cannot be filled from. */
  unreadable: string | null
  /** The window's anchor: the view holding it is the face map's window. */
  at: Point2 | null
  /** The latest map of the session's page (perhaps of an older gap size). */
  map: FaceMap | null
  entries: FillEntry[]
  /** Undone entries, the last undone last. */
  redone: FillEntry[]
  evaluation: FillEvaluation | null
  /** The selection's parts as traced on `evaluation`'s map (the preview's tint). */
  parts: MaskPart[]
  hover: FillAreaHover | null
  /** An open face refused (F2): its next click takes it. */
  refused: { label: number; key: string; leaks: Point2[] } | null
  /** A Fill click made before the map was in: taken once it arrives, its page and view kept. */
  waiting: { point: Point2; modifiers: { shift?: boolean; alt?: boolean } } | null
  draw: FillAreaDrawTool
  /** Fill brush: the stroke being dragged. */
  stroke: FillStroke | null
  /** Pen (a polygon run) and Boundary pen (a polyline run) on the shape tools' chain reducer. */
  chain: ChainShapeState | null
  /** Rectangle on the shape tools' box reducer. */
  box: BoxShapeState | null
  /** The modifiers of the last pointer event (the mode of a run closed by Enter or a double-click). */
  modifiers: { shift?: boolean; alt?: boolean }
  /** The bar's mode; null: New first, Add after (F3). */
  mode: FillMode | null
  options: FillAreaOptions
  output: FillAreaOutput
  measureTo: FillMeasureTo
  /** The condition and style the output takes (area or perimeter). */
  setup: PdfMeasureRunSetup
  /** F11: the Area being filled again. */
  target: { markupId: string; geometry: PdfMeasureAreaGeometry; style: PdfMarkupStyle } | null
  /** Rooms Measure to leaves on the inside face (outlined before Finish), with the note. */
  fellBack: { key: string; outlines: Point2[][]; note: string | null } | null
  /** The Edges overlay is on (S10): the app draws the page's lines by class; Alt-click a line: Not an edge. */
  showEdges: boolean
  error: string
}

export interface FillAreaToolOptions {
  /** The condition the session starts with (the active condition), when it is an area condition. */
  conditionId?: string | null
  /** F11: the selected Area the session opens on. */
  markupId?: string | null
  source?: PdfFillAreaSource
  memory?: PdfFillAreaMemory | null
  /** The author of zones (Output Zone); default the saved PDF author, else Guest. */
  author?: () => string
  /**
   * Not an edge: Alt-click on a line with the Edges overlay on hands the line's segment of the
   * page's reading to the app, which saves the ignore in the set.
   */
  notAnEdge?: (pageId: string, segment: number, read: RegionPage) => void
}

const operationsOf = (entries: readonly FillEntry[]): FillOperation[] =>
  entries.flatMap((entry) => (entry.kind === 'operation' ? [entry.operation] : []))

const boundariesOf = (entries: readonly FillEntry[]): FaceSegment[] =>
  entries.flatMap((entry) => (entry.kind === 'boundary' ? entry.segments : []))

const outputKind = (output: FillAreaOutput) =>
  output === 'perimeter' ? ('measure-perimeter' as const) : ('measure-area' as const)

const measureToOf = (document: PdfDocument, setup: PdfMeasureRunSetup): FillMeasureTo =>
  measureTypeById(document, setup.kind, setup.typeId)?.measureTo ?? 'inside'

/** The session's setup for `output`: the condition when it is of that kind, else the remembered or Default one. */
function setupFor(
  document: PdfDocument,
  output: FillAreaOutput,
  conditionId: string | null,
): PdfMeasureRunSetup {
  const kind = outputKind(output)
  const type = measureTypeById(document, kind, conditionId)
  return type
    ? { ...beginMeasureSetup(document, kind, null, { typeId: type.id }), similar: false }
    : beginMeasureSetup(document, kind, null)
}

/** The state a session starts in (see the file comment). */
export function beginFillArea(
  context: PdfToolContext,
  options: FillAreaToolOptions = {},
): FillAreaState {
  const document = context.document
  const remembered = (options.memory === undefined ? appFillAreaMemory : options.memory)?.read()
  const opts: FillAreaOptions = remembered ?? {
    gapRealMm: 1200,
    maxDoorRealMm: PDF_ROOM_SPLIT.maxDoorRealMm,
    columnsAsHoles: true,
    maxHoleRealMm2: 1_000_000,
    roomNames: true,
    merge: false,
    output: null,
  }
  const condition = options.conditionId
    ? document.records.measurementTypes.find((type) => type.id === options.conditionId)
    : undefined
  const conditionOutput: FillAreaOutput | null =
    condition?.kind === 'measure-area'
      ? 'area'
      : condition?.kind === 'measure-perimeter'
        ? 'perimeter'
        : null
  let output: FillAreaOutput = conditionOutput ?? opts.output ?? 'area'
  const base = {
    pageId: null,
    page: null,
    unreadable: null,
    at: null,
    map: null,
    entries: [],
    redone: [],
    evaluation: null,
    parts: [],
    hover: null,
    refused: null,
    waiting: null,
    draw: 'fill-click' as const,
    stroke: null,
    chain: null,
    box: null,
    modifiers: {},
    mode: null,
    options: opts,
    fellBack: null,
    showEdges: false,
    error: '',
  }
  const markup = options.markupId
    ? document.records.markups.find((item) => item.id === options.markupId)
    : undefined
  if (options.markupId) {
    const refusal =
      !markup || markup.kind !== 'measure-area'
        ? FILL_NOT_AREA_MESSAGE
        : markup.locked
          ? FILL_LOCKED_MESSAGE
          : null
    if (refusal || markup?.kind !== 'measure-area') {
      const setup = setupFor(document, 'area', null)
      return {
        ...base,
        output: 'area',
        setup,
        measureTo: measureToOf(document, setup),
        target: null,
        error: refusal ?? FILL_NOT_AREA_MESSAGE,
      }
    }
    // F11: the Area's loops are the first operation; Finish replaces its geometry.
    output = 'area'
    const type = measureTypeById(document, 'measure-area', markup.typeId)
    const setup = type
      ? measureSetupOf('measure-area', type, markup.overrides ?? {})
      : setupFor(document, 'area', null)
    const loops = markup.geometry.loops.map((loop) => flattenVertices(loop, true))
    const operation: FillOperation = {
      mode: 'new',
      shape: { kind: 'polygon', points: loops[0] ?? [], holes: loops.slice(1) },
    }
    return {
      ...base,
      pageId: markup.pageId,
      at: loops[0]?.[0] ?? null,
      entries: [{ kind: 'operation', operation }],
      output,
      setup: { ...setup, style: structuredClone(markup.style) },
      measureTo: measureToOf(document, setup),
      target: {
        markupId: markup.id,
        geometry: structuredClone(markup.geometry),
        style: structuredClone(markup.style),
      },
    }
  }
  const setup = setupFor(document, output, conditionOutput ? (condition?.id ?? null) : null)
  return { ...base, output, setup, measureTo: measureToOf(document, setup), target: null }
}

// ── The map ──────────────────────────────────────────────────────────────────────────────────

const gapOf = (options: FillAreaOptions): number | null =>
  options.gapRealMm > 0 ? options.gapRealMm : null

const doorOf = (options: FillAreaOptions): number | null =>
  options.maxDoorRealMm > 0 ? options.maxDoorRealMm : null

const viewOf = (page: FillAreaPage, at: Point2 | null) => faceMapView(page.data.views, at)

/** The face map the session wants now, or null (no page yet). */
export function fillAreaMapRequest(state: FillAreaState): FillAreaMapRequest | null {
  if (!state.pageId || !state.page) return null
  const boundaries = boundariesOf(state.entries)
  const gapRealMm = gapOf(state.options)
  const maxDoorRealMm = doorOf(state.options)
  return {
    pageId: state.pageId,
    pageKey: state.page.pageKey,
    at: state.at,
    gapRealMm,
    boundaries,
    maxDoorRealMm,
    key: faceMapKey({
      pageKey: state.page.pageKey,
      view: viewOf(state.page, state.at),
      gapRealMm,
      ...(boundaries.length ? { boundaries } : {}),
      maxDoorRealMm,
    }),
  }
}

/** Whether `map` is of the session's page and view (any gap size or boundaries). */
const sameView = (state: FillAreaState, map: FaceMap | null): map is FaceMap =>
  !!map &&
  !!state.page &&
  map.key.startsWith(`${state.page.pageKey}|v${viewOf(state.page, state.at)}|`)

/** The map clicks and hovers use now: the wanted one, else one of the same view, else null. */
export const fillAreaUsableMap = (state: FillAreaState): FaceMap | null =>
  sameView(state, state.map) ? state.map : null

/** Whether the map of the wanted request is in (false: "Reading the drawing…"). */
export function fillAreaReady(state: FillAreaState): boolean {
  const request = fillAreaMapRequest(state)
  return !!request && state.map?.key === request.key
}

/** The selection evaluated on the usable map, with its traced parts (only when out of date). */
function evaluated(state: FillAreaState): FillAreaState {
  const map = fillAreaUsableMap(state)
  if (!map) return state
  const operations = operationsOf(state.entries)
  if (state.evaluation?.key === map.key && state.evaluation.resolved.length === operations.length)
    return state
  const evaluation = evaluateFillSelection(map, operations)
  return withEvaluation(state, map, evaluation)
}

function withEvaluation(
  state: FillAreaState,
  map: FaceMap,
  evaluation: FillEvaluation,
): FillAreaState {
  const parts = evaluation.cells ? maskParts(map, evaluation.mask) : []
  return { ...state, evaluation, parts, fellBack: null }
}

/**
 * The state with the source read again: the page once it arrived, the wanted map once it is
 * cached, the selection evaluated on it.
 */
export function refreshFillArea(
  state: FillAreaState,
  context: PdfToolContext,
  source: PdfFillAreaSource,
): FillAreaState {
  let next = state
  if (next.pageId && !next.page && !next.unreadable) {
    const page = source.page(context.document.documentId, next.pageId)
    if (page && 'unreadable' in page) next = { ...next, unreadable: page.unreadable }
    else if (page) next = { ...next, page }
  }
  const request = fillAreaMapRequest(next)
  if (request && next.map?.key !== request.key) {
    const map = source.map(request)
    if (map && 'unreadable' in map) next = { ...next, unreadable: map.unreadable }
    else if (map) next = { ...next, map, hover: null }
  }
  return evaluated(next)
}

// ── Pointer ──────────────────────────────────────────────────────────────────────────────────

/** The cursor on the session's page (or the page under it before one is chosen), page mm. */
function pointOf(
  state: FillAreaState,
  pointer: PdfToolPointer,
  context: PdfToolContext,
): { pageId: string; point: Point2; onPage: boolean } | null {
  const under = pageUnderPoint(context.stack, pointer.stack)
  if (state.pageId && (state.entries.length || state.target)) {
    const slot = context.stack.byId.get(state.pageId)
    if (!slot) return null
    return {
      pageId: state.pageId,
      point: stackToPageMm(slot, pointer.stack),
      onPage: under?.pageId === state.pageId,
    }
  }
  if (!under) return null
  return { pageId: under.pageId, point: stackToPageMm(under.slot, pointer.stack), onPage: true }
}

/** The page and view follow the cursor until the first operation, or the click waiting to be one. */
function followCursor(
  state: FillAreaState,
  at: { pageId: string; point: Point2 },
  context: PdfToolContext,
  source: PdfFillAreaSource,
): FillAreaState {
  if (state.entries.length || state.target || state.waiting) return state
  if (at.pageId !== state.pageId)
    return refreshFillArea(
      {
        ...state,
        pageId: at.pageId,
        page: null,
        unreadable: null,
        at: at.point,
        map: null,
        evaluation: null,
        parts: [],
        hover: null,
        refused: null,
      },
      context,
      source,
    )
  if (state.page && viewOf(state.page, state.at) !== viewOf(state.page, at.point))
    return refreshFillArea({ ...state, at: at.point, hover: null, refused: null }, context, source)
  if (!state.at) return refreshFillArea({ ...state, at: at.point }, context, source)
  return state
}

/** A face above this share of the map's cells is outlined by its leaks only (the hover stays cheap). */
const HOVER_OUTLINE_MAX_SHARE = 0.25

function hovered(state: FillAreaState, point: Point2): FillAreaState {
  const map = fillAreaUsableMap(state)
  const picks = state.draw === 'fill-click' || (state.draw === 'fill-brush' && !state.stroke)
  if (!map || !picks) return state.hover ? { ...state, hover: null } : state
  const label = seedFace(map, point)
  if (label < 0) return state.hover ? { ...state, hover: null } : state
  if (state.hover?.label === label && state.hover.key === map.key) return state
  const face = map.faces[label]
  const big = face.cellCount > HOVER_OUTLINE_MAX_SHARE * map.labels.length
  return {
    ...state,
    hover: {
      label,
      key: map.key,
      open: face.open,
      parts: big ? [] : faceParts(map, label),
      leaks: faceLeaks(map, label),
    },
  }
}

// ── Operations (the API `FA-3` adds its tools through) ───────────────────────────────────────

/**
 * The session with one more operation of `shape` in the next mode (`fillOperationMode` with the
 * held modifiers): the history's redo cleared, the selection extended on the usable map.
 */
export function fillAreaAddOperation(
  state: FillAreaState,
  shape: FillShape,
  modifiers: { shift?: boolean; alt?: boolean } = {},
  mode?: FillMode,
): FillAreaState {
  const operations = operationsOf(state.entries)
  const operation: FillOperation = {
    mode: mode ?? fillOperationMode(operations.length, state.mode, modifiers),
    shape,
  }
  const next: FillAreaState = {
    ...state,
    entries: [...state.entries, { kind: 'operation', operation }],
    redone: [],
    refused: null,
    error: '',
  }
  const map = fillAreaUsableMap(next)
  if (
    map &&
    state.evaluation?.key === map.key &&
    state.evaluation.resolved.length === operations.length
  )
    return withEvaluation(next, map, extendFillEvaluation(map, state.evaluation, operation))
  return evaluated({ ...next, evaluation: null })
}

/**
 * The session with boundaries drawn (Boundary pen): edges of the face map from now on; faces picked
 * so far are found again once the new map arrives.
 */
export function fillAreaAddBoundary(state: FillAreaState, segments: FaceSegment[]): FillAreaState {
  if (!segments.length) return state
  return {
    ...state,
    entries: [
      ...state.entries,
      { kind: 'boundary', segments: segments.map((s) => ({ a: s.a, b: s.b })) },
    ],
    redone: [],
    refused: null,
    hover: null,
    error: '',
  }
}

/** What the running Pen, Boundary pen or Rectangle takes of Undo and Redo (its points). */
const runSteps = (state: FillAreaState): PdfToolSteps =>
  state.chain && runsChain(state.draw)
    ? chainShapeSteps(state.chain)
    : state.box && state.draw === 'rectangle'
      ? boxShapeSteps(state.box)
      : { back: false, forward: false }

/** What the session's undo and redo can do now: a running run's points first. */
export const fillAreaSteps = (state: FillAreaState | null | undefined): PdfToolSteps => {
  if (!state) return { back: false, forward: false }
  const run = runSteps(state)
  return {
    back: run.back || state.entries.length > (state.target ? 1 : 0),
    forward: run.forward || state.redone.length > 0,
  }
}

function undo(state: FillAreaState): FillAreaState {
  if (!fillAreaSteps(state).back) return state
  const last = state.entries[state.entries.length - 1]
  return {
    ...state,
    entries: state.entries.slice(0, -1),
    redone: [...state.redone, last],
    evaluation: null,
    refused: null,
    error: '',
  }
}

function redo(state: FillAreaState): FillAreaState {
  const last = state.redone[state.redone.length - 1]
  if (!last) return state
  return {
    ...state,
    entries: [...state.entries, last],
    redone: state.redone.slice(0, -1),
    evaluation: null,
    refused: null,
    error: '',
  }
}

/** Fill click at `point` (see the file comment). */
function fillClick(
  state: FillAreaState,
  point: Point2,
  modifiers: { shift?: boolean; alt?: boolean },
): FillAreaState {
  const map = fillAreaUsableMap(state)
  if (!map)
    return state.unreadable
      ? { ...state, error: state.unreadable }
      : { ...state, waiting: { point, modifiers }, error: FILL_READING_MESSAGE }
  const label = seedFace(map, point)
  if (label < 0) {
    const inside =
      point.x >= map.window.minX &&
      point.x <= map.window.maxX &&
      point.y >= map.window.minY &&
      point.y <= map.window.maxY
    return { ...state, error: inside ? FILL_ON_LINE_MESSAGE : FILL_OUTSIDE_MESSAGE }
  }
  const face = map.faces[label]
  const open = face.open
  // An open face that floods most of the window is the drawing's outside, never a room: it stays
  // refused however often it is clicked.
  const flood = open && face.cellCount > PDF_FILL_AREA.maxOpenShare * map.cols * map.rows
  if (open && (flood || !(state.refused?.label === label && state.refused.key === map.key)))
    return {
      ...state,
      refused: { label, key: map.key, leaks: faceLeaks(map, label) },
      error: flood ? FILL_FLOOD_MESSAGE : FILL_OPEN_MESSAGE,
    }
  return fillAreaAddOperation(
    state,
    { kind: 'face', seed: point, ...(open ? { takeOpen: true } : {}) },
    modifiers,
  )
}

/** The source sent a page or a map: a waiting click taken, the reading message gone. */
function sourceReady(state: FillAreaState): FillAreaState {
  if (!fillAreaUsableMap(state) && !state.unreadable) return state
  const read = state.error === FILL_READING_MESSAGE ? { ...state, error: '' } : state
  if (!read.waiting) return read
  const { point, modifiers } = read.waiting
  return fillClick({ ...read, waiting: null }, point, modifiers)
}

// ── Fill brush, Pen, Rectangle and Boundary pen ─────────────────────────────────────

const runsChain = (draw: FillAreaDrawTool) => draw === 'pen' || draw === 'boundary-pen'

const modifiersOf = (pointer: PdfToolPointer): { shift?: boolean; alt?: boolean } => ({
  ...(pointer.shift ? { shift: true } : {}),
  ...(pointer.alt ? { alt: true } : {}),
})

/** The run's rubber band in the condition's color (Boundary pen dashed, as boundaries are drawn). */
function runStyle(state: FillAreaState, draw: FillAreaDrawTool): PdfMarkupStyle {
  const style = state.setup.style
  const stroke = style.strokeColor ?? style.fillColor ?? '#1e6fd9'
  return lineStyle(stroke, 0.35, draw === 'boundary-pen' ? 'dashed' : 'solid')
}

/** The session with `draw` chosen: its run started fresh, any other run and stroke dropped. */
function withDrawTool(
  state: FillAreaState,
  draw: FillAreaDrawTool,
  context: PdfToolContext,
): FillAreaState {
  const chain = runsChain(draw)
    ? {
        ...beginChainShape(draw === 'pen' ? 'polygon' : 'polyline', context),
        style: runStyle(state, draw),
      }
    : null
  const box =
    draw === 'rectangle'
      ? { ...beginBoxShape('rectangle', context), style: runStyle(state, draw) }
      : null
  return {
    ...state,
    draw,
    chain,
    box,
    stroke: null,
    hover: null,
    refused: null,
    waiting: null,
    error: '',
  }
}

/** A run's state on the session's page once the session holds one (later points may lie past it). */
function lockedRun<T extends { pageId: string | null }>(run: T, state: FillAreaState): T {
  const locked = state.entries.length || state.target ? state.pageId : null
  return locked && run.pageId !== locked ? { ...run, pageId: locked } : run
}

/** The outline of a run's finished draft, page mm (a polygon, a polyline, a box's corners). */
function draftPoints(draft: PdfMarkupDraft): Point2[] | null {
  const geometry = draft.geometry as {
    points?: Point2[]
    box?: { center: Point2; widthMm: number; heightMm: number }
  }
  if (geometry.points) return geometry.points.map((p) => ({ x: p.x, y: p.y }))
  if (geometry.box) {
    const { center, widthMm, heightMm } = geometry.box
    const w = widthMm / 2
    const h = heightMm / 2
    return [
      { x: center.x - w, y: center.y - h },
      { x: center.x + w, y: center.y - h },
      { x: center.x + w, y: center.y + h },
      { x: center.x - w, y: center.y + h },
    ]
  }
  return null
}

/**
 * A finished run applied: Pen and Rectangle add their polygon as one operation in the mode of
 * `modifiers` (or the bar's); Boundary pen adds its polyline as boundaries. Before the first entry
 * the session takes the run's page and view.
 */
function applyRunDraft(
  state: FillAreaState,
  draft: PdfMarkupDraft,
  modifiers: { shift?: boolean; alt?: boolean },
  context: PdfToolContext,
  source: PdfFillAreaSource,
): FillAreaState {
  const points = draftPoints(draft)
  if (!points || points.length < 2) return state
  if ((state.entries.length || state.target) && draft.pageId !== state.pageId)
    return { ...state, error: FILL_OTHER_PAGE_MESSAGE }
  const next = followCursor(state, { pageId: draft.pageId, point: points[0] }, context, source)
  if (state.draw === 'boundary-pen')
    return fillAreaAddBoundary(
      next,
      points.slice(1).map((b, i) => ({ a: points[i], b })),
    )
  if (points.length < 3) return next
  return fillAreaAddOperation(next, { kind: 'polygon', points }, modifiers)
}

/** One step of the running Pen, Boundary pen or Rectangle taken into the session. */
function runStepped(
  state: FillAreaState,
  step: PdfToolStep<ChainShapeState | BoxShapeState>,
  modifiers: { shift?: boolean; alt?: boolean },
  context: PdfToolContext,
  source: PdfFillAreaSource,
): FillAreaState {
  let next: FillAreaState =
    state.draw === 'rectangle'
      ? { ...state, box: step.state as BoxShapeState }
      : { ...state, chain: step.state as ChainShapeState }
  next = { ...next, error: step.error ?? '' }
  for (const draft of step.commit ?? [])
    next = applyRunDraft(next, draft, modifiers, context, source)
  return next
}

/**
 * Whether the session holds filled rooms not saved yet: rooms filled, and with an Area opened on
 * (F11) something changed since. Escape saves them and the bar's green button reads Save area;
 * without them Enter and the green button are Done.
 */
export const fillAreaUnsaved = (state: FillAreaState): boolean =>
  !!state.evaluation?.cells && state.entries.length > (state.target ? 1 : 0)

const runBusy = (state: FillAreaState): boolean =>
  !!state.stroke ||
  (runsChain(state.draw) && !!state.chain && chainShapeBusy(state.chain)) ||
  (state.draw === 'rectangle' && !!state.box && boxShapeBusy(state.box))

/** The running run dropped (Escape): its points go, the session stays. */
function dropRun(state: FillAreaState, context: PdfToolContext): FillAreaState {
  return {
    ...state,
    stroke: null,
    chain: state.chain ? reduceChainShape(state.chain, { type: 'cancel' }, context).state : null,
    box: state.box ? reduceBoxShape(state.box, { type: 'cancel' }, context).state : null,
    error: '',
  }
}

/** The running run closed as Enter closes it (Finish while drawing): applied when it can be. */
function closeRun(
  state: FillAreaState,
  context: PdfToolContext,
  source: PdfFillAreaSource,
): FillAreaState {
  if (!runBusy(state) || state.stroke) return dropRun(state, context)
  const step =
    state.draw === 'rectangle' && state.box
      ? reduceBoxShape(lockedRun(state.box, state), { type: 'enter' }, context)
      : state.chain
        ? reduceChainShape(lockedRun(state.chain, state), { type: 'enter' }, context)
        : null
  if (!step) return state
  const next = runStepped(state, step, state.modifiers, context, source)
  return runBusy(next) ? dropRun(next, context) : next
}

/** The faces stroke released: one operation (one undo step); nothing when it crossed no face. */
function strokeReleased(state: FillAreaState, stroke: FillStroke): FillAreaState {
  const next = { ...state, stroke: null }
  if (!stroke.faces.length) return next
  const removes = fillStrokeRemoves(stroke)
  // Removing from nothing changes nothing: no undo step for it.
  if (removes && !operationsOf(state.entries).length) return next
  return fillAreaAddOperation(
    next,
    { kind: 'faces', path: stroke.path },
    { ...(stroke.shift ? { shift: true } : {}), ...(stroke.alt ? { alt: true } : {}) },
    removes ? 'subtract' : undefined,
  )
}

/**
 * The events of Fill brush, Pen, Rectangle and Boundary pen, or null for the session's own
 * handling (Fill click, Escape with nothing running, Finish, the bar's fields).
 */
function reduceRun(
  state: FillAreaState,
  event: PdfToolEvent,
  context: PdfToolContext,
  source: PdfFillAreaSource,
  settle: (next: FillAreaState) => PdfToolStep<FillAreaState>,
): PdfToolStep<FillAreaState> | null {
  if (state.draw === 'fill-click') return null
  const pointer = 'pointer' in event ? event.pointer : null
  const modifiers = pointer ? modifiersOf(pointer) : state.modifiers
  const base: FillAreaState = pointer ? { ...state, modifiers } : state
  // The page and view follow the cursor until the first entry (the map of the view loads).
  const followed = (): FillAreaState => {
    if (!pointer) return base
    const at = pointOf(base, pointer, context)
    if (!at) return base
    const next = followCursor(base, at, context, source)
    return at.onPage ? hovered(next, at.point) : next
  }

  if (state.draw === 'fill-brush') {
    const at = pointer ? pointOf(base, pointer, context) : null
    switch (event.type) {
      case 'move': {
        const next = followed()
        return next === state ? { state } : { state: next }
      }
      case 'drag-start':
      case 'click': {
        if (event.type === 'click' && (event.presses ?? 1) >= 2) return { state }
        if (!at) return { state: { ...base, error: FILL_OTHER_PAGE_MESSAGE } }
        const next = refreshFillArea(followed(), context, source)
        const map = fillAreaUsableMap(next)
        if (!map) return settle({ ...next, error: next.unreadable ?? FILL_READING_MESSAGE })
        const stroke = beginFillStroke(map, at.point, modifiers)
        if (event.type === 'click') return settle(strokeReleased({ ...next, hover: null }, stroke))
        return { state: { ...next, stroke, hover: null, error: '' } }
      }
      case 'drag':
      case 'drag-end': {
        if (!state.stroke) return { state: base }
        const map = fillAreaUsableMap(base)
        const stroke = map && at ? extendFillStroke(state.stroke, map, at.point) : state.stroke
        if (event.type === 'drag') return { state: { ...base, stroke } }
        return settle(strokeReleased(base, stroke))
      }
      case 'escape':
        return state.stroke ? { state: { ...state, stroke: null } } : null
      default:
        return null
    }
  }

  const chain = runsChain(state.draw)
  if (chain && !state.chain) return null
  if (state.draw === 'rectangle' && !state.box) return null
  const send = (e: PdfToolEvent): PdfToolStep<FillAreaState> => {
    const from = followed()
    const step = chain
      ? reduceChainShape(lockedRun(from.chain!, from), e, context)
      : reduceBoxShape(lockedRun(from.box!, from), e, context)
    const next = runStepped(from, step, modifiers, context, source)
    // A hover changes no selection: no refresh needed unless something was applied.
    return step.commit?.length
      ? settle(next)
      : { state: next, ...(next.error ? { error: next.error } : {}) }
  }
  const steps = runSteps(state)
  switch (event.type) {
    case 'move':
    case 'drag':
    case 'drag-start':
    case 'drag-end':
    case 'click':
    case 'double-click':
      return send(event)
    case 'enter': {
      if (!runBusy(state)) return null
      // A Rectangle corner with no typed size has no step of its own: Enter is the session's, as
      // the bar's green button says (Save area or Done).
      if (state.draw === 'rectangle' && state.box) {
        const step = reduceBoxShape(lockedRun(state.box, state), event, context)
        if (!step.commit?.length) return null
      }
      return send(event)
    }
    case 'escape':
      return runBusy(state) ? { state: dropRun(state, context) } : null
    case 'step-back':
      return steps.back && runBusy(state) ? send(event) : null
    case 'step-forward':
      return steps.forward && !state.redone.length ? send(event) : null
    case 'typed': {
      const field = event.input.field
      if (field === SKETCH_COMMAND_FIELD) {
        if (event.input.value === 'undo' && runBusy(state)) return send({ type: 'step-back' })
        if (event.input.value === 'redo' && steps.forward && !state.redone.length)
          return send({ type: 'step-forward' })
        return null
      }
      // The run's badges (length, angle; width, height) go to it.
      return field === null || RUN_BADGE_FIELDS.has(field) ? send(event) : null
    }
    default:
      return null
  }
}

const RUN_BADGE_FIELDS: ReadonlySet<string> = new Set(['length', 'angle', 'width', 'height'])

// ── Finish ───────────────────────────────────────────────────────────────────────────────────

/** Real mm per paper mm at a point: the document's calibration there, else the drawing's scale. */
function realRatioAt(state: FillAreaState, document: PdfDocument) {
  return (p: Point2): number | null => {
    const calibration = state.pageId ? scaleAt(document, state.pageId, p) : null
    return calibration?.ratio ?? state.page?.ratioAt(p) ?? state.map?.ratio ?? null
  }
}

/** The edges that keep their place at Finish: chords, virtual doors, boundaries, polygon edges. */
function keptSegments(state: FillAreaState, map: FaceMap): FillOutlineSegment[] {
  const out: FillOutlineSegment[] = [
    ...map.chords,
    ...map.virtualDoors,
    ...boundariesOf(state.entries),
  ]
  for (const operation of operationsOf(state.entries)) {
    if (operation.shape.kind !== 'polygon') continue
    for (const ring of [operation.shape.points, ...(operation.shape.holes ?? [])])
      ring.forEach((a, i) => out.push({ a, b: ring[(i + 1) % ring.length] }))
  }
  return out
}

/** The regions Finish makes now, or why there are none. */
export function fillAreaResult(
  state: FillAreaState,
  context: PdfToolContext,
): { result: FillFinishResult; map: FaceMap } | { error: string } {
  const map = fillAreaUsableMap(state)
  const evaluation = state.evaluation
  if (!map || !evaluation || evaluation.key !== map.key)
    return { error: state.unreadable ?? FILL_READING_MESSAGE }
  if (!evaluation.cells) return { error: FILL_EMPTY_MESSAGE }
  const read = state.page?.read() ?? null
  const merge = state.options.merge || !!state.target
  // Merge: rooms touching across one wall line become one part (one outline).
  const mask = merge
    ? bridgeMaskGaps(map, evaluation.mask, PDF_FILL_AREA.mergeBridgeCells)
    : evaluation.mask
  const result = finishFillParts(
    fillMaskParts(map, mask),
    {
      ...(read ? { edges: read.edges, skip: read.excluded } : {}),
      // The phrases also tell annotation islands (a tag's box) from holes.
      ...(state.page ? { phrases: state.page.phrases() } : {}),
      marks: map.marks,
      ratioAt: realRatioAt(state, context.document),
    },
    {
      columnsAsHoles: state.options.columnsAsHoles,
      maxHoleRealMm2: state.options.maxHoleRealMm2,
      roomNames: state.options.roomNames && !state.target,
      merge,
      measureTo: state.output === 'zone' ? 'inside' : state.measureTo,
      cellMm: map.cell,
      keep: keptSegments(state, map),
    },
  )
  if (!result.regions.length) return { error: FILL_INVALID_MESSAGE }
  return { result, map }
}

/**
 * Every edge of `loops` with `tags` (the sticky edge tags, ET7): its values of the tags fields that
 * apply to edges, held on the edge as `fields`.
 */
function taggedLoops(
  loops: readonly PdfMeasureVertex[][],
  tags: PdfFieldValues | undefined,
): PdfMeasureVertex[][] {
  return loops.map((loop) => loop.map((v) => withEdgeFields({ ...v }, tags)))
}

/**
 * The edge values of an Area filled again (its edges' `fields`) carried onto the edges that stayed
 * on a valued edge's line: a new edge whose middle lies within `tolerance` of an old valued edge
 * running along it.
 */
export function carriedEdgeTags(
  before: readonly (readonly PdfMeasureVertex[])[],
  loops: readonly PdfMeasureVertex[][],
  tolerance: number,
): PdfMeasureVertex[][] {
  const tagged: { a: Point2; b: Point2; tags: PdfFieldValues }[] = []
  for (const loop of before)
    loop.forEach((v, i) => {
      if (v.fields) tagged.push({ a: v, b: loop[(i + 1) % loop.length], tags: v.fields })
    })
  if (!tagged.length) return loops.map((loop) => loop.map((v) => ({ ...v })))
  return loops.map((loop) =>
    loop.map((v, i) => {
      const w = loop[(i + 1) % loop.length]
      const mid = { x: (v.x + w.x) / 2, y: (v.y + w.y) / 2 }
      const len = Math.hypot(w.x - v.x, w.y - v.y) || 1
      const found = tagged.find((edge) => {
        const ex = edge.b.x - edge.a.x
        const ey = edge.b.y - edge.a.y
        const el = Math.hypot(ex, ey) || 1
        const parallel = Math.abs(((w.x - v.x) * ey - (w.y - v.y) * ex) / (len * el)) < 0.1
        const t = Math.max(
          0,
          Math.min(1, ((mid.x - edge.a.x) * ex + (mid.y - edge.a.y) * ey) / (el * el)),
        )
        const d = Math.hypot(mid.x - (edge.a.x + t * ex), mid.y - (edge.a.y + t * ey))
        return parallel && d <= tolerance
      })
      const { fields: _old, ...rest } = v
      return found ? { ...rest, fields: structuredClone(found.tags) } : rest
    }),
  )
}

/** Finish as this tool's step: one undo step, the session ends; a refusal keeps it. */
function finish(
  state: FillAreaState,
  context: PdfToolContext,
  author: () => string,
): PdfToolStep<FillAreaState> {
  const made = fillAreaResult(state, context)
  if ('error' in made) return { state: { ...state, error: made.error }, error: made.error }
  const { result, map } = made
  const pageId = state.pageId!
  const document = context.document
  if (state.target) {
    const loops = result.regions.flatMap((region) => region.geometry.loops)
    const issues = regionIssues(loops)
    if (issues.length) return { state: { ...state, error: issues[0] }, error: issues[0] }
    const geometry: PdfMeasureAreaGeometry = {
      loops: carriedEdgeTags(state.target.geometry.loops, loops, map.cell * 2),
    }
    return { state, edits: [{ id: state.target.markupId, geometry }], done: true }
  }
  if (state.output === 'zone') {
    const regions = result.regions
    // Zones set fields: each room's zone gives its name as the value of the first choice field
    // zones can set, a "Zones" field made when there is none.
    const mutation: HistoryMutation<PdfDocument> = (candidate, base) => {
      let fieldId: string | null =
        (candidate.records.fields ?? [])
          .filter(
            (field) => field.kind === 'choice' && !field.drawingReads && fieldOnObjects(field),
          )
          .sort((a, b) => a.order - b.order)[0]?.id ?? null
      if (!fieldId) {
        fieldId = newPdfId()
        const taken = new Set(
          (candidate.records.fields ?? []).map((field) => field.name.trim().toLowerCase()),
        )
        let name = FIRST_ZONE_SET_NAME
        for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${FIRST_ZONE_SET_NAME} ${n}`
        addFieldMutation({
          id: fieldId,
          name,
          kind: 'choice',
          choices: [],
          splitRows: true,
        })(candidate, base)
      }
      for (const region of regions) {
        const name = nextZoneName(candidate, fieldId, pageId, region.name ?? 'Zone 1')
        addZoneMutation(
          {
            zoneFields: { [fieldId]: name },
            pageId,
            loops: region.geometry.loops,
            color: nextZoneColor(candidate, fieldId, name),
          },
          { author: author() },
        )(candidate, base)
      }
    }
    return { state, mutation, done: true }
  }
  const tags = runEdgeFields(document, state.setup)
  const drafts: PdfMarkupDraft[] = result.regions.map((region) => {
    const loops = taggedLoops(region.geometry.loops, tags)
    const geometry = state.output === 'perimeter' ? { loops } : { ...region.geometry, loops }
    const draft = measureDraft(state.setup, pageId, geometry)
    return region.name ? { ...draft, subject: region.name } : draft
  })
  return { state, commit: drafts, done: true }
}

/** The rooms Measure to would leave on the inside face, outlined before Finish (F6). */
function withFellBack(state: FillAreaState, context: PdfToolContext): FillAreaState {
  if (state.output === 'zone' || state.measureTo === 'inside' || !state.evaluation?.cells)
    return state.fellBack ? { ...state, fellBack: null } : state
  const key = `${state.evaluation.key}|${state.entries.length}|${state.measureTo}`
  if (state.fellBack?.key === key) return state
  const made = fillAreaResult({ ...state, options: { ...state.options, merge: false } }, context)
  if ('error' in made) return { ...state, fellBack: null }
  const outlines = made.result.regions
    .filter((region) => region.fellBack)
    .map((region) => region.geometry.loops[0].map((v) => ({ x: v.x, y: v.y })))
  return { ...state, fellBack: { key, outlines, note: made.result.note } }
}

// ── The reducer ──────────────────────────────────────────────────────────────────────────────

/** A session's start in the Draw tool last chosen, if any. */
function withRememberedDraw(state: FillAreaState, context: PdfToolContext): FillAreaState {
  const draw = rememberedToolMode(
    context.toolModes,
    PDF_FILL_AREA_TOOL_ID,
    FILL_AREA_DRAW_TOOLS.map((tool) => tool.value),
  )
  return draw ? withDrawTool(state, draw, context) : state
}

function remember(memory: PdfFillAreaMemory | null, options: FillAreaOptions): void {
  memory?.write(options)
}

function typed(
  state: FillAreaState,
  field: string | null,
  value: unknown,
  context: PdfToolContext,
  memory: PdfFillAreaMemory | null,
): FillAreaState | PdfToolStep<FillAreaState> {
  const option = (patch: Partial<FillAreaOptions>): FillAreaState => {
    const options = { ...state.options, ...patch }
    remember(memory, options)
    return { ...state, options, refused: null, error: '', fellBack: null }
  }
  switch (field) {
    case FILL_EDGES_FIELD:
      return typeof value === 'boolean' ? { ...state, showEdges: value } : state
    case FILL_RELOAD_FIELD:
      // The edge rules changed: the page and its maps are read again (the selection stays).
      return {
        ...state,
        page: null,
        unreadable: null,
        map: null,
        evaluation: null,
        parts: [],
        hover: null,
        refused: null,
      }
    case FILL_DRAW_FIELD:
      if (!FILL_AREA_DRAW_TOOLS.some((tool) => tool.value === value)) return state
      context.toolModes?.set(PDF_FILL_AREA_TOOL_ID, value as FillAreaDrawTool)
      return withDrawTool(state, value as FillAreaDrawTool, context)
    case FILL_MODE_FIELD:
      return (FILL_MODES as readonly unknown[]).includes(value)
        ? { ...state, mode: value as FillMode }
        : state
    case FILL_GAP_FIELD:
      return typeof value === 'number' && Number.isFinite(value) && value >= 0
        ? { ...option({ gapRealMm: value }), hover: null }
        : state
    case FILL_SPLIT_FIELD:
      return typeof value === 'number' && Number.isFinite(value) && value >= 0
        ? { ...option({ maxDoorRealMm: value }), hover: null }
        : state
    case FILL_COLUMNS_FIELD:
      return typeof value === 'boolean' ? option({ columnsAsHoles: value }) : state
    case FILL_MAX_HOLE_FIELD: {
      const mm2 = Number(value)
      return Number.isFinite(mm2) && mm2 > 0 ? option({ maxHoleRealMm2: mm2 }) : state
    }
    case FILL_ROOM_NAMES_FIELD:
      return typeof value === 'boolean' ? option({ roomNames: value }) : state
    case FILL_MERGE_FIELD:
      return typeof value === 'boolean' ? option({ merge: value }) : state
    case FILL_OUTPUT_FIELD: {
      if (state.target || !FILL_AREA_OUTPUTS.includes(value as FillAreaOutput)) return state
      const output = value as FillAreaOutput
      const next = option({ output })
      if (outputKind(output) === state.setup.kind) return { ...next, output }
      const setup = setupFor(context.document, output, null)
      return { ...next, output, setup, measureTo: measureToOf(context.document, setup) }
    }
    case FILL_MEASURE_TO_FIELD: {
      if (!(PDF_MEASURE_TO as readonly unknown[]).includes(value)) return state
      const measureTo = value as FillMeasureTo
      const next = { ...state, measureTo, fellBack: null }
      // Saved on the condition (F6): one undo step outside the session.
      const type = measureTypeById(context.document, state.setup.kind, state.setup.typeId)
      if (!type || (type.measureTo ?? 'inside') === measureTo) return next
      return { state: next, mutation: editMeasurementTypeMutation(type.id, { measureTo }) }
    }
    case MEASURE_FIELDS_FIELD:
    case MEASURE_EDGE_TAGS_FIELD:
    case MEASURE_TYPE_FIELD: {
      const setup = applyMeasureTypeField(context.document, state.setup, field, value)
      return setup
        ? { ...state, setup, measureTo: measureToOf(context.document, setup), fellBack: null }
        : state
    }
    case SKETCH_COMMAND_FIELD:
      return value === 'undo' ? undo(state) : value === 'redo' ? redo(state) : state
    default: {
      // The Fields chip's number rows (F19), each its own field name.
      if (!field?.startsWith(MEASURE_FIELD_ROW_PREFIX)) return state
      const setup = applyMeasureTypeField(context.document, state.setup, field, value)
      return setup ? { ...state, setup } : state
    }
  }
}

/** One event of the session (see the file comment). */
export function reduceFillArea(
  state: FillAreaState,
  event: PdfToolEvent,
  context: PdfToolContext,
  options: {
    source?: PdfFillAreaSource
    memory?: PdfFillAreaMemory | null
    author?: () => string
    notAnEdge?: FillAreaToolOptions['notAnEdge']
  } = {},
): PdfToolStep<FillAreaState> {
  const source = options.source ?? NO_FILL_AREA_SOURCE
  const memory = options.memory === undefined ? appFillAreaMemory : options.memory
  const author = options.author ?? (() => pdfAuthorStore().current())
  const settle = (next: FillAreaState): PdfToolStep<FillAreaState> => {
    const refreshed = withFellBack(refreshFillArea(next, context, source), context)
    return { state: refreshed, ...(refreshed.error ? { error: refreshed.error } : {}) }
  }
  // F11 refused at the start (not an Area, locked): the tool ends at its first event.
  if (!state.target && isOpeningRefusal(state.error))
    return { state, error: state.error, done: true }
  const run = reduceRun(state, event, context, source, settle)
  if (run) return run
  switch (event.type) {
    case 'cancel':
      return { state, done: true }
    case 'finish': {
      // The session is being left: what is filled is kept (a running Pen closed first); nothing
      // filled ends it.
      const closed = refreshFillArea(closeRun(state, context, source), context, source)
      if (!closed.evaluation?.cells) return { state: closed, done: true }
      const step = finish(closed, context, author)
      return step.done ? step : { ...step, done: true }
    }
    case 'enter': {
      // Nothing filled to save: Enter is the bar's Done and the tool ends; a Rectangle corner goes
      // with it.
      const refreshed = refreshFillArea(state, context, source)
      if (!fillAreaUnsaved(refreshed)) return { state: refreshed, done: true }
      return finish(refreshed, context, author)
    }
    case 'escape': {
      if (state.refused || state.error)
        return settle({ ...state, refused: null, waiting: null, error: '' })
      // Q2 (as TF8): the filled rooms are saved through Finish; a refusal keeps the session and
      // says why. Nothing filled: the tool ends.
      const refreshed = refreshFillArea(state, context, source)
      if (!fillAreaUnsaved(refreshed)) return { state, done: true }
      return finish(refreshed, context, author)
    }
    // The bar's Discard points or Discard corner (TF6): the running run goes unapplied, the session stays.
    case 'drop-draft':
      return { state: runBusy(state) ? dropRun(state, context) : state }
    case 'step-back':
      return settle(undo(state))
    case 'step-forward':
      return settle(redo(state))
    case 'move': {
      const at = pointOf(state, event.pointer, context)
      if (!at) return state.hover ? { state: { ...state, hover: null } } : { state }
      const followed = followCursor(state, at, context, source)
      const next = at.onPage
        ? hovered(followed, at.point)
        : followed.hover
          ? { ...followed, hover: null }
          : followed
      return next === state
        ? { state }
        : { state: next, ...(next.error ? { error: next.error } : {}) }
    }
    case 'click': {
      const at = pointOf(state, event.pointer, context)
      if (!at)
        return {
          state: { ...state, error: FILL_OTHER_PAGE_MESSAGE },
          error: FILL_OTHER_PAGE_MESSAGE,
        }
      if (
        !at.onPage &&
        state.pageId &&
        at.pageId === state.pageId &&
        (state.entries.length || state.target)
      ) {
        const under = pageUnderPoint(context.stack, event.pointer.stack)
        if (under && under.pageId !== state.pageId)
          return {
            state: { ...state, error: FILL_OTHER_PAGE_MESSAGE },
            error: FILL_OTHER_PAGE_MESSAGE,
          }
      }
      const followed = followCursor(state, at, context, source)
      // Not an edge (S9): with the Edges overlay on, Alt-click on a line ignores it.
      if (followed.showEdges && event.pointer.alt && !event.pointer.shift && options.notAnEdge) {
        const read = followed.page?.read() ?? null
        const segment = read
          ? edgeSegmentAt(read, at.point, NOT_AN_EDGE_PX * event.pointer.mmPerPixel)
          : null
        if (read && segment !== null && followed.pageId) {
          options.notAnEdge(followed.pageId, segment, read)
          return { state: followed }
        }
      }
      const modifiers = {
        ...(event.pointer.shift ? { shift: true } : {}),
        ...(event.pointer.alt ? { alt: true } : {}),
      }
      return settle(fillClick({ ...followed, waiting: null, error: '' }, at.point, modifiers))
    }
    case 'typed': {
      if (event.input.field === FILL_READY_FIELD)
        return settle(sourceReady(refreshFillArea(state, context, source)))
      if (event.input.field === PDF_FINISH_FIELD)
        return finish(
          refreshFillArea(closeRun(state, context, source), context, source),
          context,
          author,
        )
      const result = typed(state, event.input.field, event.input.value, context, memory)
      if ('state' in result && 'mutation' in result) {
        const settled = settle(result.state)
        // A bar field's change of the condition, not an item (Repeat).
        return {
          ...settled,
          ...(result.mutation ? { mutation: result.mutation, saved: false } : {}),
        }
      }
      return settle(result as FillAreaState)
    }
    default:
      return { state }
  }
}

/** How near a line Alt-click takes it for Not an edge, CSS pixels. */
export const NOT_AN_EDGE_PX = 5

const isOpeningRefusal = (error: string) =>
  error === FILL_NOT_AREA_MESSAGE || error === FILL_LOCKED_MESSAGE

// ── Preview ──────────────────────────────────────────────────────────────────────────────────

const OPEN_COLOR = '#d32f2f'
const NOTE_COLOR = '#e8a317'

/**
 * The preview: the selection as a tint in the condition's color (drawn as the Area it would make),
 * the hovered face outlined (red with its leak points when it is open), the rooms Measure to
 * leaves on the inside face in amber, boundaries dashed and the chords near the hover or the
 * selection dotted.
 */
export function fillAreaPreview(
  state: FillAreaState,
  context?: PdfToolContext,
): PdfToolPreview | null {
  const pageId = state.pageId
  if (!pageId) return null
  const drafts: PdfMarkupDraft[] = []
  const style = state.setup.style
  const stroke = style.strokeColor ?? style.fillColor ?? '#1e6fd9'
  if (state.parts.length) {
    const loops = state.parts
      .flatMap((part) => [part.outer, ...part.holes])
      .map((ring) => ring.map((p) => ({ x: p.x, y: p.y })))
    // Drawn as an Area of the Default type in the condition's color, see through (a Perimeter
    // condition has no fill of its own).
    drafts.push({
      kind: 'measure-area',
      pageId,
      geometry: { loops },
      style: {
        ...structuredClone(style),
        strokeColor: stroke,
        fillColor: style.fillColor ?? stroke,
        fillOpacity: Math.min(style.fillOpacity, 0.4),
      },
    })
  }
  for (const outline of state.fellBack?.outlines ?? [])
    drafts.push(ringDraft(pageId, outline, lineStyle(NOTE_COLOR, 0.5, 'dashed')))
  const hover = state.hover
  if (hover)
    for (const part of hover.parts)
      for (const ring of [part.outer, ...part.holes])
        drafts.push(
          ringDraft(pageId, ring, lineStyle(hover.open ? OPEN_COLOR : stroke, 0.4, 'solid')),
        )
  for (const entry of state.entries)
    if (entry.kind === 'boundary')
      for (const segment of entry.segments)
        drafts.push(segmentDraft(pageId, segment, lineStyle(stroke, 0.35, 'dashed')))
  const map = fillAreaUsableMap(state)
  // Chords and virtual doors alike: dotted where they meet the hover or the selection.
  const bridges = map ? [...map.chords, ...map.virtualDoors] : []
  if (map && bridges.length) {
    const boxes = [
      ...(hover ? [map.faces[hover.label]?.box].filter((b) => !!b) : []),
      ...state.parts.map((part) => {
        const xs = part.outer.map((p) => p.x)
        const ys = part.outer.map((p) => p.y)
        return {
          minX: Math.min(...xs),
          minY: Math.min(...ys),
          maxX: Math.max(...xs),
          maxY: Math.max(...ys),
        }
      }),
    ]
    const grow = map.cell * 2
    for (const chord of bridges)
      if (
        boxes.some((b) =>
          boxesMeet(
            { minX: b.minX - grow, minY: b.minY - grow, maxX: b.maxX + grow, maxY: b.maxY + grow },
            chord,
          ),
        )
      )
        drafts.push(segmentDraft(pageId, chord, lineStyle(stroke, 0.3, 'dotted')))
  }
  const brush = state.stroke
  if (brush) {
    // The faces crossed so far: tinted in the condition's color, red when the stroke removes.
    const color = fillStrokeRemoves(brush) ? OPEN_COLOR : stroke
    for (const part of brush.parts)
      for (const ring of [part.outer, ...part.holes])
        drafts.push(
          ringDraft(pageId, ring, {
            ...lineStyle(color, 0.4, 'solid'),
            fillColor: color,
            ...oneOpacity(0.25),
          }),
        )
    if (brush.path.length > 1)
      drafts.push({
        kind: 'polyline',
        pageId,
        geometry: { points: brush.path.map((p) => ({ x: p.x, y: p.y })) },
        style: lineStyle(color, 0.25, 'dotted'),
      })
  }
  const leaks = state.refused?.leaks ?? (hover?.open ? hover.leaks : [])
  const preview: PdfToolPreview = {
    pageId,
    drafts: drafts.map(previewMarkup),
    markers: leaks.map((at) => ({ at, role: 'invalid' as const })),
    guides: [],
    measurements: [],
  }
  // The running Pen, Boundary pen or Rectangle: its rubber band, points, snap marks and badges.
  const run =
    context && runsChain(state.draw) && state.chain
      ? chainShapePreview(state.chain, context)
      : state.draw === 'rectangle' && state.box
        ? boxShapePreview(state.box)
        : null
  if (run && run.pageId === pageId) {
    preview.drafts.push(...run.drafts)
    preview.markers.push(...run.markers)
    preview.guides.push(...run.guides)
    preview.measurements.push(...run.measurements)
  }
  return preview
}

// ── The bar ──────────────────────────────────────────────────────────────────────────────────

const M2 = 1_000_000
const SF = 92_903.04
const METRIC_HOLES = [0.25, 0.5, 1, 2, 4].map((m2) => ({ mm2: m2 * M2, label: `${m2} m²` }))
const IMPERIAL_HOLES = [4, 9, 16, 25, 36].map((sf) => ({ mm2: sf * SF, label: `${sf} SF` }))

function holeSizeOptions(state: FillAreaState, imperial: boolean) {
  const presets = imperial ? IMPERIAL_HOLES : METRIC_HOLES
  const current = state.options.maxHoleRealMm2
  const known = presets.some((preset) => Math.abs(preset.mm2 - current) < 1)
  const extra = known
    ? []
    : [
        {
          mm2: current,
          label: imperial
            ? `${Math.round((current / SF) * 10) / 10} SF`
            : `${Math.round((current / M2) * 100) / 100} m²`,
        },
      ]
  return [...presets, ...extra]
    .sort((a, b) => a.mm2 - b.mm2)
    .map((preset) => ({
      value: String(preset.mm2),
      label: preset.label,
      tooltip: `Up to ${preset.label}`,
    }))
}

const OUTPUT_LABELS: Readonly<Record<FillAreaOutput, string>> = {
  area: 'Area',
  perimeter: 'Perimeter',
  zone: 'Zone',
}

/** The bar's fields (see "The bar" of the plan). */
export function fillAreaStatusFields(
  state: FillAreaState,
  document: PdfDocument,
): PdfToolStatusField[] {
  const pageId = state.pageId ?? document.pages[0]?.id ?? ''
  const length = zoneLengthPreferences(document, pageId)
  const units = nearestDesignUnits(length.displayUnits)
  const imperial = unitFamily(length.displayUnits) === 'imperial'
  const nextMode = fillOperationMode(operationsOf(state.entries).length, state.mode)
  const fields: PdfToolStatusField[] = [
    // Condition and Fields first, as every measure tool's bar (Edge tags only off takeoff kinds).
    ...(state.output !== 'zone' && !state.target
      ? [
          measureTypeStatusField(document, state.setup) as PdfToolStatusField,
          ...measureFieldsStatusFields(document, state.setup),
          ...measureEdgeTagsStatusField(document, state.setup),
        ]
      : []),
    {
      kind: 'choice',
      field: FILL_DRAW_FIELD,
      label: 'Draw',
      as: 'buttons',
      value: state.draw,
      options: FILL_AREA_DRAW_TOOLS,
      iconOnly: true,
    },
    {
      kind: 'choice',
      field: FILL_MODE_FIELD,
      label: 'Mode',
      as: 'buttons',
      value: nextMode,
      options: FILL_MODES.map((mode) => ({
        value: mode,
        label: FILL_MODE_LABELS[mode],
        tooltip:
          mode === 'add'
            ? 'Add (Shift)'
            : mode === 'subtract'
              ? 'Subtract (Alt)'
              : mode === 'intersect'
                ? 'Intersect (Shift+Alt)'
                : 'New selection',
      })),
    },
    {
      kind: 'length',
      field: FILL_GAP_FIELD,
      label: 'Close gaps up to',
      name: 'Close gaps up to',
      valueMm: state.options.gapRealMm,
      units,
      preferences: length,
      ...(state.refused ? { className: FILL_GAP_ATTENTION_CLASS } : {}),
    },
    {
      kind: 'length',
      field: FILL_SPLIT_FIELD,
      label: 'Split at openings up to',
      name: 'Split at openings up to',
      valueMm: state.options.maxDoorRealMm,
      units,
      preferences: length,
    },
  ]
  if (state.output !== 'zone')
    fields.push({
      kind: 'choice',
      field: FILL_MEASURE_TO_FIELD,
      label: 'Measure to',
      // A gallery of the walls' faces (Tier 2).
      as: 'gallery',
      value: state.measureTo,
      options: PDF_MEASURE_TO.map((value) => ({
        value,
        label: MEASURE_TO_LABELS[value],
        tooltip: MEASURE_TO_LABELS[value],
        picture: `measure-to/${value}`,
      })),
    })
  fields.push(
    {
      kind: 'switch',
      field: FILL_COLUMNS_FIELD,
      label: 'Columns as holes',
      tooltip: 'Cut small islands (columns, shafts) out as holes',
      on: state.options.columnsAsHoles,
    },
    {
      kind: 'choice',
      field: FILL_MAX_HOLE_FIELD,
      label: 'Up to',
      as: 'select',
      value: String(
        holeSizeOptions(state, imperial).find(
          (option) => Math.abs(Number(option.value) - state.options.maxHoleRealMm2) < 1,
        )?.value ?? state.options.maxHoleRealMm2,
      ),
      options: holeSizeOptions(state, imperial),
      disabled: !state.options.columnsAsHoles,
    },
  )
  if (!state.target)
    fields.push(
      {
        kind: 'switch',
        field: FILL_ROOM_NAMES_FIELD,
        label: 'Room names',
        tooltip: 'Name each Area after the room name inside it',
        on: state.options.roomNames,
      },
      {
        kind: 'switch',
        field: FILL_MERGE_FIELD,
        label: 'Merge',
        tooltip: 'One Area of everything filled',
        on: state.options.merge,
      },
      {
        kind: 'choice',
        field: FILL_OUTPUT_FIELD,
        label: 'Output',
        as: 'select',
        value: state.output,
        options: FILL_AREA_OUTPUTS.map((value) => ({
          value,
          label: OUTPUT_LABELS[value],
          tooltip: `Finish creates ${value === 'area' ? 'Areas' : value === 'perimeter' ? 'Perimeters' : 'zones'}`,
        })),
      },
    )
  fields.push({
    kind: 'switch',
    field: FILL_EDGES_FIELD,
    label: 'Edges',
    tooltip: 'Show each line by its class (Alt-click a line: Not an edge)',
    on: state.showEdges,
  })
  return fields
}

/** The bar's prompt now. */
export function fillAreaPrompt(state: FillAreaState): string {
  if (state.unreadable) return state.unreadable
  if (!state.pageId) return 'Point at a room on a page.'
  if (!fillAreaUsableMap(state) || !fillAreaReady(state)) return FILL_READING_MESSAGE
  if (state.fellBack?.note) return state.fellBack.note
  if (state.draw === 'fill-brush') return FILL_BRUSH_PROMPT
  if (state.draw === 'pen') return FILL_PEN_PROMPT
  if (state.draw === 'rectangle') return FILL_RECTANGLE_PROMPT
  if (state.draw === 'boundary-pen') return FILL_BOUNDARY_PROMPT
  return state.evaluation?.cells
    ? 'Click more rooms (Shift adds, Alt subtracts, Shift+Alt intersects), then Finish.'
    : 'Click a room to fill it.'
}

/** The green button's word for saving the filled rooms (TF3): the Area refilled or the Output. */
function fillAreaSaveText(state: FillAreaState): string {
  if (state.target || state.output === 'area') return 'Save area'
  return state.output === 'perimeter' ? 'Save perimeter' : 'Save zone'
}

/**
 * What the session makes of the bar's red and green buttons; null with nothing to save or drop
 * (Cancel and Done).
 *
 * - A Pen run's points: Close outline (refused below three points) and Discard points; a Boundary
 *   pen's: Finish boundary (refused below two) and Discard points. A Rectangle's corner: Discard corner,
 *   and the green as without it (Enter has no step of the corner's own).
 * - Filled rooms not saved: Save area (Save perimeter, Save zone) runs the session's Finish; the red
 *   Cancel leaves without them (Escape saves them now, Q2, so its tooltip names no key).
 */
export function fillAreaDraftButtons(state: FillAreaState): PdfDraftButtons | null {
  const unsaved = fillAreaUnsaved(state)
  const save = (): PdfDraftButtons['green'] =>
    greenButton(fillAreaSaveText(state), { command: { run: 'finish' } })
  if (runsChain(state.draw) && state.chain && chainShapeBusy(state.chain)) {
    const points = chainShapePointCount(state.chain)
    const green =
      state.draw === 'pen'
        ? greenButton(
            'Close outline',
            points < 3 ? { disabledReason: POLYGON_MINIMUM_MESSAGE } : {},
          )
        : finishButton('boundary', points < 2 ? POLYLINE_MINIMUM_MESSAGE : undefined)
    return { green, red: dropButton('points') }
  }
  if (state.draw === 'rectangle' && state.box && boxShapeBusy(state.box)) {
    return {
      green: unsaved ? save() : doneButton('fill area'),
      red: dropButton('corner'),
    }
  }
  if (!unsaved) return null
  return {
    green: save(),
    red: {
      ...cancelButton('fill area'),
      label: 'Cancel: leave the fill area tool without saving the filled rooms',
      shortcut: null,
    },
  }
}

export function fillAreaStatusRow(state: FillAreaState, document: PdfDocument): PdfToolStatusRow {
  return {
    label: 'Fill area',
    className: 'pdf-measure-tool-status',
    slot: 'after',
    title: state.target ? 'Fill area: refill the Area' : 'Fill area',
    keys: PDF_FILL_AREA_CHORD,
    prompt: fillAreaPrompt(state),
    error: state.error || null,
    row: { fields: fillAreaStatusFields(state, document) },
    ...endButtons({ tool: 'fill area', draft: fillAreaDraftButtons(state) }),
  }
}

// ── The hosted tool ──────────────────────────────────────────────────────────────────────────

/**
 * The canvas cursor: the paint bucket while Fill click or Fill brush pick rooms; Pen, Rectangle and
 * Boundary pen pick points and keep the crosshair.
 */
export const fillAreaCursor = (state: Pick<FillAreaState, 'draw'>): ToolCursor | undefined =>
  state.draw === 'fill-click' || state.draw === 'fill-brush' ? 'fill' : undefined

/** Fill area as a hosted tool (`FA`, Measure › Fill area, the toolbar beside Area). */
export function createPdfFillAreaTool(
  options: FillAreaToolOptions = {},
): PdfHostedTool<FillAreaState> {
  const source = options.source ?? NO_FILL_AREA_SOURCE
  const memory = options.memory === undefined ? appFillAreaMemory : options.memory
  const run = {
    source,
    memory,
    ...(options.author ? { author: options.author } : {}),
    ...(options.notAnEdge ? { notAnEdge: options.notAnEdge } : {}),
  }
  return withTraits(
    {
      id: PDF_FILL_AREA_TOOL_ID,
      kind: 'measure-area',
      label: 'Fill area',
      begin: (context) =>
        refreshFillArea(
          withRememberedDraw(beginFillArea(context, { ...options, memory }), context),
          context,
          source,
        ),
      reduce: (state, event, context) => reduceFillArea(state, event, context, run),
      preview: (state, context) => fillAreaPreview(state, context),
      busy: (state) => state.entries.length > 0 || !!state.target || runBusy(state),
      statusRow: (state, context) => fillAreaStatusRow(state, context.document),
      steps: fillAreaSteps,
      toolCursor: fillAreaCursor,
      // A takeoff tool: its Pen, Boundary pen and Rectangle leave dimension lines out, through the
      // host's pointers.
      snapRole: () => 'takeoff',
    } satisfies Omit<PdfHostedTool<FillAreaState>, 'traits'>,
    PDF_DRAWING_TRAITS,
  )
}
