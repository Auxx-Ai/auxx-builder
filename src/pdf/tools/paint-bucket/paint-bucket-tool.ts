/**
 * The Paint bucket (`PB`): a markup tool that fills closed shapes of the drawing and the markups
 * with a polygon, as Paint's bucket. No condition, no session: the tool stays armed and every fill
 * is one undo step.
 *
 * - **The face map** is Fill area's (the app's `PdfFillAreaSource`, the `pdf.face-map` worker job)
 *   with the page's visible markups as boundaries (`./bucket-edges.ts`, PB13), Fill from (PB2) and
 *   the gap in paper mm (PB12). The tool reads the source's cache at every event; the app sends
 *   `FILL_READY_FIELD` when a page or a map arrives. Until the wanted map is in, a map of the same
 *   page, view and Fill from is used (an older gap or older markups); a page that cannot be read is
 *   filled from its markups alone with Markups only (a map made here).
 * - **Hover:** the face under the cursor tinted in the bucket's color; an open face outlined red
 *   with its leak points; inside a closed markup (rectangle, polygon, ellipse, cloud) its outline
 *   (PB3), unless Alt is held.
 * - **Click** (PB1, PB4, PB11): inside a closed markup its fill takes the bucket's color and
 *   opacity (one undo step; a locked one refuses). Elsewhere, and with Alt (the face behind the
 *   markup under the cursor, from a map without it), the face is traced, its islands filled over,
 *   moved onto the lines bounding it (the drawing's and the markups', `faceOutlineRings`) and
 *   created as a `polygon` with the bucket's style. An open face is refused with its leaks and the
 *   gap field highlighted (PB5); never a whole-sheet fill.
 * - **Separate and Merged**: in both a click picks the face under the cursor and a drag every
 *   closed face it crosses (open faces, faces under a closed markup already and very small faces, a
 *   pen loop's crossings, skipped). Separate fills at once, one polygon per face, one undo step per
 *   click or drag. Merged keeps the picks pending, tinted at the fill's own strength: a click on a
 *   picked face removes it (as a pick of its own), a drag only adds; Backspace, Delete and ⌘/Ctrl Z
 *   step back a pick and ⇧⌘/Ctrl Z brings it back (`steps`); Enter, double-click or the bar's Fill
 *   picks fills them as one polygon per touching group (single lines between bridged, Fill area's
 *   Merge), one undo step. The second click of a double-click is no pick, and a double-click whose
 *   first click removed a face takes it back before filling. A click on another page or view,
 *   switching to Separate, and leaving the tool (`finishesOnLeave`) finish the picks first. When
 *   the map changes under them (a markup edited, another gap) each picked face is found again by a
 *   point inside it; one no longer closed drops out with a message. `M` toggles the mode (`keys`).
 *   A recolor (PB20) is immediate in both modes and never a pick; Alt-click in Merged picks the
 *   faces the face behind the markup covers.
 * - **Escape** drops a running drag, then the picks pending (the tool stays armed), else clears a
 *   refusal, else leaves the tool. The bar's Discard picks drops them too; Enter with nothing
 *   picked is the bar's Done and leaves the tool.
 *
 * The bar: Separate | Merged (PB21), Fill from, Close gaps up to (paper), Type (PB8, polygon markup
 * types, "None" first), and the style row (fill, opacity, line) while Type is None. With a type
 * picked the fills follow it (`markupTypeId`, the funnel writes the rest) and a click on a polygon
 * makes it follow the type; a click on another closed markup takes the type's fill and opacity as
 * its own values. The type is remembered per document apart from the Polygon tool's
 * (`appPaintBucketTypeMemory`, MT9).
 */
import { PDF_FILL_AREA, PDF_PAINT_BUCKET } from '../../../config/pdf-policy'
import type { Point2 } from '../../../geometry/vec2'
import {
  type HostedToolTraits,
  NO_TOUCH_KEYS,
  withTraits,
} from '../../../shell/tools/hosted-tool-traits'
import type { ToolCursor } from '../../../ui/tool-cursor'
import {
  markupStyleForType,
  resetMarkupsToTypeMutation,
  setMarkupsTypeMutation,
} from '../../commands/markup-types'
import { updateMarkupsMutation } from '../../commands/markups'
import {
  buildFaceMap,
  cellAt,
  cellCentre,
  type FaceMap,
  faceLeaks,
  faceMask,
  faceMapView,
  faceParts,
} from '../../drawing/face-map'
import {
  beginFaceStroke,
  bridgeMaskGaps,
  extendFaceStroke,
  type FaceStroke,
  faceCell,
  faceOutlineRings,
  seedFace,
  tracedFaces,
} from '../../drawing/face-pick'
import { type MaskPart, ringHolds } from '../../drawing/region-raster'
import type { RegionPage } from '../../drawing/regions'
import { emptyFaceMapRegionPage, type FaceMapPageData } from '../../jobs/face-map'
import { markupDrawing } from '../../markups/geometry/drawing'
import {
  markupTypeOfFieldValue,
  markupTypeStatusField,
  type PdfMarkupTypeMemory,
} from '../../markup-types/tool-type'
import { cleanGeneratedLoop } from '../../model/generated-outline'
import { markupTypeById, type PdfMarkupType } from '../../model/markup-type'
import type { PdfDocument } from '../../model/document'
import {
  type PdfMarkup,
  type PdfMarkupStyle,
  takesFillPattern,
  oneOpacity,
} from '../../model/markup'
import { sameFillPattern } from '../../model/fill-pattern-edit'
import { stackToPageMm } from '../../view/page-layout'
import {
  dropButton,
  endButtons,
  greenButton,
  applyStyleField,
  markupFromDraft,
  PDF_DRAWING_TRAITS,
  PDF_FINISH_FIELD,
  PDF_KEY_FIELD,
  pageUnderPoint,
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
  styleStatusFields,
} from '../common'
import {
  FILL_READY_FIELD,
  FILL_RELOAD_FIELD,
  type FillAreaMapRequest,
  type FillAreaPage,
  fillAreaPage,
  NO_FILL_AREA_SOURCE,
  type PdfFillAreaSource,
} from '../fill/fill-area-tool'
import {
  bucketMapRequest,
  bucketMarkupEdges,
  markupSplitAcross,
  PAINT_BUCKET_FILL_FROM,
  PAINT_BUCKET_FILL_FROM_LABELS,
  type PaintBucketEdgeFilter,
  type PaintBucketFillFrom,
} from './bucket-edges'
import {
  appPaintBucketMemory,
  appPaintBucketTypeMemory,
  PAINT_BUCKET_MODE_LABELS,
  PAINT_BUCKET_MODES,
  type PaintBucketMode,
  type PaintBucketOptions,
  type PdfPaintBucketMemory,
} from './paint-bucket-memory'

export const PDF_PAINT_BUCKET_TOOL_ID = 'pdf-paint-bucket'
export const PDF_PAINT_BUCKET_CHORD = 'PB'

export const PAINT_BUCKET_MODE_FIELD = 'bucket.mode'
export const PAINT_BUCKET_FILL_FROM_FIELD = 'bucket.fillFrom'
export const PAINT_BUCKET_GAP_FIELD = 'bucket.gap'
/** The Type field (PB8): a polygon markup type's id, or `NO_MARKUP_TYPE` (or `''`) for None. */
export const PAINT_BUCKET_TYPE_FIELD = 'bucket.type'
/** The gap field's class while an open face was refused (highlighted, PB5). */
export const PAINT_BUCKET_GAP_ATTENTION_CLASS =
  'pdf-paint-bucket-gap--attention border-destructive ring-2 ring-destructive/40'

export const BUCKET_READING_MESSAGE = 'Reading the drawing…'
export const BUCKET_ON_LINE_MESSAGE = 'Click inside a shape, not on a line.'
export const BUCKET_OUTSIDE_MESSAGE = 'Click inside the drawing.'
export const BUCKET_OPEN_MESSAGE =
  'This shape is not closed: it leaks out at the red points. Close larger gaps, or draw the missing edge.'
export const BUCKET_LOCKED_MESSAGE = 'A locked markup cannot be recolored.'
export const BUCKET_NOTHING_MESSAGE = 'The stroke crossed no closed shape.'
export const BUCKET_INVALID_MESSAGE = 'This shape makes no valid polygon.'
/** Picked faces (Merged) the map no longer holds closed: dropped. */
export const bucketDroppedMessage = (n: number): string =>
  n === 1
    ? 'A picked shape is no longer closed and was dropped.'
    : `${n} picked shapes are no longer closed and were dropped.`

/** The key that toggles Separate and Merged while the bucket runs (PB22). */
export const PAINT_BUCKET_MODE_KEY = 'm'

/** The closed markups a click recolors (PB3). */
const RECOLOR_KINDS = new Set(['rectangle', 'polygon', 'ellipse', 'cloud'])

// ── State ────────────────────────────────────────────────────────────────────────────────────

export type PaintBucketHover =
  | { kind: 'face'; label: number; key: string; open: boolean; parts: MaskPart[]; leaks: Point2[] }
  | { kind: 'markup'; markupId: string; ring: Point2[] }

/** One face of a pick (Merged): its label on the pending map and a point inside it (re-seeding). */
export interface PaintBucketPickFace {
  label: number
  at: Point2
}

/** What one click or drag did to the pending set (Merged): faces added, or one face removed. */
export interface PaintBucketPick {
  faces: PaintBucketPickFace[]
  remove?: true
}

/**
 * Merged's picks (PB17), of one page and view: the map they are labels of, with the page they are
 * filled on, the picks in order (step back pops the last into `undone`), the faces picked now and
 * their traced outline (the tint).
 */
export interface PaintBucketPending {
  pageId: string
  page: FillAreaPage | null
  unreadable: string | null
  at: Point2
  map: FaceMap
  picks: PaintBucketPick[]
  undone: PaintBucketPick[]
  labels: number[]
  parts: MaskPart[]
}

export interface PaintBucketState {
  pageId: string | null
  page: FillAreaPage | null
  /** Why the page cannot be filled from (Fill from with the drawing). */
  unreadable: string | null
  /** The window's anchor: the view holding it is the map's window. */
  at: Point2 | null
  /** The latest map of the page (perhaps of an older gap or older markups). */
  map: FaceMap | null
  /**
   * Alt-click: the face behind this markup at `point`, once the map without it is in (PB3). `front`:
   * the map with it (Merged picks that map's faces the face behind covers).
   */
  behind: { markupId: string; point: Point2; front?: FaceMap } | null
  hover: PaintBucketHover | null
  /** An open face refused (PB5). */
  refused: { label: number; key: string; leaks: Point2[] } | null
  stroke: FaceStroke | null
  /** Alt held at the last pointer event. */
  alt: boolean
  options: PaintBucketOptions
  /** The Type field's polygon markup type (PB8); null: None. A type no longer there reads as None. */
  typeId: string | null
  /** Merged's picks waiting for Enter (PB17); null: none. */
  pending: PaintBucketPending | null
  /** A click made before the page was read: taken once it is, while the reading message stands. */
  waiting: { pageId: string | null; point: Point2 } | null
  error: string
}

export interface PaintBucketToolOptions {
  source?: PdfFillAreaSource
  memory?: PdfPaintBucketMemory | null
  /** The markups hidden in the view now (Hide in view, isolate): no edges (PB13). */
  hiddenMarkupIds?: () => ReadonlySet<string> | null | undefined
  /** The type the Type field starts with (PB8, MT9's last type per document). */
  typeId?: string | null
  /** Where the Type field's choice is remembered per document; null: nowhere (tests). */
  typeMemory?: PdfMarkupTypeMemory | null
}

interface Run {
  source: PdfFillAreaSource
  memory: PdfPaintBucketMemory | null
  typeMemory: PdfMarkupTypeMemory | null
  hiddenMarkupIds: () => ReadonlySet<string> | null | undefined
  /** Maps made here (a page that cannot be read, filled from its markups). */
  local: Map<string, FaceMap>
}

export function beginPaintBucket(
  options: PaintBucketToolOptions = {},
  memory: PdfPaintBucketMemory | null = appPaintBucketMemory,
): PaintBucketState {
  const remembered = memory?.read()
  return {
    pageId: null,
    page: null,
    unreadable: null,
    at: null,
    map: null,
    behind: null,
    waiting: null,
    hover: null,
    refused: null,
    stroke: null,
    alt: false,
    options: remembered ?? {
      mode: 'separate',
      fillFrom: 'both',
      gapPaperMm: PDF_PAINT_BUCKET.defaultGapPaperMm,
      style: {
        strokeColor: null,
        fillColor: PDF_PAINT_BUCKET.defaultColor,
        opacity: PDF_PAINT_BUCKET.defaultOpacity,
        fillOpacity: PDF_PAINT_BUCKET.defaultOpacity,
        lineWidthMm: 0.35,
        linePattern: 'solid',
      },
    },
    typeId: options.typeId ?? null,
    pending: null,
    error: '',
  }
}

// ── The map ──────────────────────────────────────────────────────────────────────────────────

const filterOf = (
  state: PaintBucketState,
  context: PdfToolContext,
  run: Run,
): PaintBucketEdgeFilter => {
  const hidden = run.hiddenMarkupIds()
  return {
    hiddenLayerIds: context.hiddenLayerIds,
    ...(hidden?.size ? { hiddenMarkupIds: hidden } : {}),
    ...(state.behind ? { exceptIds: new Set([state.behind.markupId]) } : {}),
  }
}

/** A page that could not be read: its markups only, in the page's frame. */
const blankPageData = (): FaceMapPageData => ({
  runs: [],
  linework: null,
  titleBlockMm: null,
  views: [],
})

/** The page the map is of: the source's, or a blank one where only markups are filled from. */
function pageFor(state: PaintBucketState, context: PdfToolContext): FillAreaPage | null {
  if (state.page) return state.page
  if (state.pageId && state.unreadable && state.options.fillFrom === 'markups')
    return fillAreaPage(
      `${context.document.documentId}|${state.pageId}|blank`,
      state.pageId,
      blankPageData(),
    )
  return null
}

/** The face map the bucket wants now, or null (no page yet). */
export function paintBucketMapRequest(
  state: PaintBucketState,
  context: PdfToolContext,
  run: Run,
): FillAreaMapRequest | null {
  const page = pageFor(state, context)
  if (!state.pageId || !page || !state.at) return null
  return bucketMapRequest({
    document: context.document,
    pageId: state.pageId,
    page,
    at: state.at,
    fillFrom: state.options.fillFrom,
    gapPaperMm: state.options.gapPaperMm,
    filter: filterOf(state, context, run),
  })
}

/** Whether `map` is of the page, view and Fill from wanted (any gap, any markups). */
function sameView(state: PaintBucketState, context: PdfToolContext, map: FaceMap | null) {
  const page = pageFor(state, context)
  if (!map || !page) return false
  const drawing = state.options.fillFrom !== 'markups'
  return (
    map.key.startsWith(`${page.pageKey}|v${faceMapView(page.data.views, state.at)}|`) &&
    map.key.includes('|d0') === !drawing
  )
}

/** The map clicks and hovers use now. */
export const paintBucketUsableMap = (
  state: PaintBucketState,
  context: PdfToolContext,
): FaceMap | null => (sameView(state, context, state.map) ? state.map : null)

/** A map made here for a page that cannot be read (Markups only), cached by key. */
function localMap(request: FillAreaMapRequest, page: FillAreaPage, run: Run): FaceMap {
  const known = run.local.get(request.key)
  if (known) return known
  const map = buildFaceMap({
    read: emptyFaceMapRegionPage(page.data),
    at: request.at,
    gapRealMm: null,
    boundaries: request.boundaries,
    pageKey: request.pageKey,
    drawing: false,
    ...(request.extent ? { extent: request.extent } : {}),
  })
  run.local.clear()
  run.local.set(request.key, map)
  return map
}

/** The state with the source read again: the page once it arrived, the wanted map once cached. */
export function refreshPaintBucket(
  state: PaintBucketState,
  context: PdfToolContext,
  run: Run,
): PaintBucketState {
  let next = state
  if (next.pageId && !next.page && !next.unreadable) {
    const page = run.source.page(context.document.documentId, next.pageId)
    if (page && 'unreadable' in page) next = { ...next, unreadable: page.unreadable }
    else if (page) next = { ...next, page }
  }
  const request = paintBucketMapRequest(next, context, run)
  if (request && next.map?.key !== request.key) {
    if (!next.page) {
      const page = pageFor(next, context)
      if (page) next = { ...next, map: localMap(request, page, run) }
    } else {
      const map = run.source.map(request)
      if (map && 'unreadable' in map) next = { ...next, unreadable: map.unreadable }
      else if (map) next = { ...next, map }
    }
  }
  return next
}

/** Whether the wanted map is in. */
function ready(state: PaintBucketState, context: PdfToolContext, run: Run): boolean {
  const request = paintBucketMapRequest(state, context, run)
  return !!request && state.map?.key === request.key
}

// ── Pointer ──────────────────────────────────────────────────────────────────────────────────

/** The cursor's page and point (the stroke's page while dragging). */
function pointOf(
  state: PaintBucketState,
  pointer: PdfToolPointer,
  context: PdfToolContext,
): { pageId: string; point: Point2 } | null {
  if (state.stroke && state.pageId) {
    const slot = context.stack.byId.get(state.pageId)
    return slot ? { pageId: state.pageId, point: stackToPageMm(slot, pointer.stack) } : null
  }
  const under = pageUnderPoint(context.stack, pointer.stack)
  return under ? { pageId: under.pageId, point: stackToPageMm(under.slot, pointer.stack) } : null
}

/** The page and view follow the cursor. */
function follow(
  state: PaintBucketState,
  at: { pageId: string; point: Point2 },
  context: PdfToolContext,
  run: Run,
): PaintBucketState {
  if (at.pageId !== state.pageId)
    return refreshPaintBucket(
      {
        ...state,
        pageId: at.pageId,
        page: null,
        unreadable: null,
        at: at.point,
        map: null,
        hover: null,
        refused: null,
        behind: null,
      },
      context,
      run,
    )
  const page = pageFor(state, context)
  const sameWindow =
    !!page &&
    !!state.at &&
    faceMapView(page.data.views, state.at) === faceMapView(page.data.views, at.point)
  return refreshPaintBucket(sameWindow ? state : { ...state, at: at.point }, context, run)
}

/**
 * The topmost closed markup (PB3) holding `point` on `pageId`, not hidden; null when, with
 * `splits`, another markup's lines cut across it (`markupSplitAcross`: the markups are edges and a
 * click fills the face under it instead).
 */
export function closedMarkupAt(
  document: PdfDocument,
  pageId: string,
  point: Point2,
  filter: PaintBucketEdgeFilter = {},
  splits = true,
): { markup: PdfMarkup; ring: Point2[] } | null {
  const markups = document.records.markups
  for (let i = markups.length - 1; i >= 0; i--) {
    const markup = markups[i]
    if (markup.pageId !== pageId || !RECOLOR_KINDS.has(markup.kind)) continue
    if (filter.hiddenLayerIds?.has(markup.layerId) || filter.hiddenMarkupIds?.has(markup.id))
      continue
    const ring = markupDrawing(markup).fills[0]?.ring
    if (ring && ring.length >= 3 && ringHolds(ring, point))
      return splits && markupSplitAcross(document, markup, ring, filter) ? null : { markup, ring }
  }
  return null
}

const HOVER_OUTLINE_MAX_SHARE = 0.25

function hovered(
  state: PaintBucketState,
  point: Point2,
  context: PdfToolContext,
  run: Run,
): PaintBucketState {
  if (state.stroke) return state
  if (!state.alt && state.pageId) {
    const hit = closedMarkupAt(
      context.document,
      state.pageId,
      point,
      filterOf(state, context, run),
      state.options.fillFrom !== 'drawing',
    )
    if (hit)
      return state.hover?.kind === 'markup' && state.hover.markupId === hit.markup.id
        ? state
        : { ...state, hover: { kind: 'markup', markupId: hit.markup.id, ring: hit.ring } }
  }
  const map = paintBucketUsableMap(state, context)
  if (!map) return state.hover ? { ...state, hover: null } : state
  const label = seedFace(map, point)
  if (label < 0) return state.hover ? { ...state, hover: null } : state
  if (state.hover?.kind === 'face' && state.hover.label === label && state.hover.key === map.key)
    return state
  const face = map.faces[label]
  const big = face.cellCount > HOVER_OUTLINE_MAX_SHARE * map.labels.length
  return {
    ...state,
    hover: {
      kind: 'face',
      label,
      key: map.key,
      open: face.open,
      parts: big ? [] : faceParts(map, label),
      leaks: faceLeaks(map, label),
    },
  }
}

// ── Fills ────────────────────────────────────────────────────────────────────────────────────

/** The empty read Markups only refines on (no drawing lines to move onto), per page. */
const emptyReads = new WeakMap<FillAreaPage, RegionPage>()

/** The polygons of `mask` on `map`, on the lines bounding them (PB4, PB11). */
function polygonsOf(
  state: PaintBucketState,
  context: PdfToolContext,
  run: Run,
  map: FaceMap,
  mask: Uint8Array,
): Point2[][] {
  const page = pageFor(state, context)
  if (!page || !state.pageId) return []
  const drawing = state.options.fillFrom !== 'markups' && !!state.page
  let read: RegionPage | null = drawing ? page.read() : null
  if (!read) {
    read = emptyReads.get(page) ?? emptyFaceMapRegionPage(page.data)
    emptyReads.set(page, read)
  }
  const markups =
    state.options.fillFrom === 'drawing'
      ? []
      : bucketMarkupEdges(context.document, state.pageId, filterOf(state, context, run))
  return faceOutlineRings(map, mask, {
    edges: read.edges,
    ...(drawing ? { skip: read.excluded } : {}),
    keep: [...markups, ...map.chords],
  })
}

/** The polygon type the bucket fills with (PB8), or undefined: None, or a type no longer there. */
export const paintBucketType = (
  state: Pick<PaintBucketState, 'typeId'>,
  document: Pick<PdfDocument, 'records'>,
): PdfMarkupType | undefined =>
  state.typeId ? markupTypeById(document.records, state.typeId, 'polygon') : undefined

/** The style a fill takes: the type's (PB8), else the bucket's own (PB9). */
export const paintBucketStyle = (
  state: Pick<PaintBucketState, 'typeId' | 'options'>,
  document: Pick<PdfDocument, 'records'>,
): PdfMarkupStyle =>
  markupStyleForType(document, 'polygon', paintBucketType(state, document)?.id, state.options.style)

function drafts(
  state: PaintBucketState,
  rings: readonly Point2[][],
  document: PdfDocument,
): PdfMarkupDraft[] {
  const pageId = state.pageId!
  const type = paintBucketType(state, document)
  const style = paintBucketStyle(state, document)
  // With a type the polygon follows it; the funnel writes its subject (PB8, MT3).
  return rings.map((ring) => ({
    kind: 'polygon',
    pageId,
    geometry: { points: cleanGeneratedLoop(ring.map((p) => ({ x: p.x, y: p.y }))) },
    style: structuredClone(style),
    ...(type ? { markupTypeId: type.id } : {}),
  }))
}

const commitStep = (
  state: PaintBucketState,
  rings: readonly Point2[][],
  context: PdfToolContext,
): PdfToolStep<PaintBucketState> =>
  rings.length
    ? {
        state: { ...state, hover: null, refused: null, error: '' },
        commit: drafts(state, rings, context.document),
        // The bucket's style is its own, not the Polygon tool's (PB9).
        commitOptions: { rememberStyles: false },
      }
    : { state: { ...state, error: BUCKET_INVALID_MESSAGE }, error: BUCKET_INVALID_MESSAGE }

/**
 * Recolors a closed markup's fill (PB3): one undo step. With a type (PB8) a polygon follows it,
 * its own fill and opacity given up; another closed kind takes the type's fill and opacity as its
 * own values (it has no polygon type).
 */
function recolor(
  state: PaintBucketState,
  markup: PdfMarkup,
  document: PdfDocument,
): PdfToolStep<PaintBucketState> {
  if (markup.locked)
    return { state: { ...state, error: BUCKET_LOCKED_MESSAGE }, error: BUCKET_LOCKED_MESSAGE }
  const type = paintBucketType(state, document)
  const { fillColor, fillOpacity } = paintBucketStyle(state, document)
  if (type && markup.kind === 'polygon') {
    const own = markup.ownStyle ?? []
    if (
      markup.markupTypeId === type.id &&
      !own.includes('fillColor') &&
      !own.includes('fillOpacity')
    )
      return { state: { ...state, error: '' } }
    const follow = setMarkupsTypeMutation([markup.id], type.id)
    const reset = resetMarkupsToTypeMutation([markup.id], ['fillColor', 'fillOpacity'])
    return {
      state: { ...state, error: '', refused: null },
      mutation: (candidate, base) => {
        follow(candidate, base)
        reset(candidate, base)
      },
    }
  }
  // The bucket's pattern goes with its color when it has one; without, a hatch stays.
  const { fillPattern } = paintBucketStyle(state, document)
  const patterned = !!fillPattern && takesFillPattern(markup.kind)
  if (
    markup.style.fillColor === fillColor &&
    markup.style.fillOpacity === fillOpacity &&
    (!patterned || sameFillPattern(markup.style.fillPattern, fillPattern))
  )
    return { state: { ...state, error: '' } }
  return {
    state: { ...state, error: '', refused: null },
    mutation: updateMarkupsMutation([markup.id], {
      style: { fillColor, fillOpacity, ...(patterned ? { fillPattern } : {}) },
    }),
  }
}

/** The closed face at `point` on the map used now, or the step refusing it (PB5). */
function closedFaceAt(
  state: PaintBucketState,
  point: Point2,
  context: PdfToolContext,
): { map: FaceMap; label: number } | { refusal: PdfToolStep<PaintBucketState> } {
  const map = paintBucketUsableMap(state, context)
  if (!map) {
    const error = state.unreadable ?? BUCKET_READING_MESSAGE
    const waiting = state.unreadable ? null : { pageId: state.pageId, point }
    return { refusal: { state: { ...state, waiting, error }, error } }
  }
  const label = seedFace(map, point)
  if (label < 0) {
    const w = map.window
    const inside = point.x >= w.minX && point.x <= w.maxX && point.y >= w.minY && point.y <= w.maxY
    const error = inside ? BUCKET_ON_LINE_MESSAGE : BUCKET_OUTSIDE_MESSAGE
    return { refusal: { state: { ...state, error }, error } }
  }
  // An open face is never filled (PB5): no whole-sheet fill.
  if (map.faces[label].open)
    return {
      refusal: {
        state: { ...state, refused: { label, key: map.key, leaks: faceLeaks(map, label) } },
        error: BUCKET_OPEN_MESSAGE,
      },
    }
  return { map, label }
}

/** Fills the face at `point` (Separate; see the file comment). */
function fillFace(
  state: PaintBucketState,
  point: Point2,
  context: PdfToolContext,
  run: Run,
): PdfToolStep<PaintBucketState> {
  const hit = closedFaceAt(state, point, context)
  if ('refusal' in hit) return hit.refusal
  return commitStep(
    state,
    polygonsOf(state, context, run, hit.map, faceMask(hit.map, hit.label)),
    context,
  )
}

// ── Merged's picks ──────────────────────────────────────────────────────────────────

const pickedLabels = (picks: readonly PaintBucketPick[]): number[] => {
  const labels = new Set<number>()
  for (const pick of picks)
    for (const face of pick.faces)
      if (pick.remove) labels.delete(face.label)
      else labels.add(face.label)
  return [...labels]
}

/** `pending` with these picks: the faces picked now traced again; null when nothing is left. */
function withPicks(
  pending: PaintBucketPending,
  picks: PaintBucketPick[],
  undone: PaintBucketPick[],
): PaintBucketPending | null {
  if (!picks.length && !undone.length) return null
  const labels = pickedLabels(picks)
  return { ...pending, picks, undone, labels, parts: tracedFaces(pending.map, labels) }
}

/** Whether faces are picked and waiting for Enter (Merged). */
export const paintBucketHasPicks = (state: Pick<PaintBucketState, 'pending'>): boolean =>
  !!state.pending?.labels.length

/** A point inside face `label` of `map` (a pick's seed when the map changes). */
function insideFace(map: FaceMap, label: number): Point2 {
  const cell = faceCell(map, label)
  return cell < 0 ? { x: map.box.minX, y: map.box.minY } : cellCentre(map, cell)
}

/**
 * `pending` on `map` (the map changed under it: a markup edited, another gap): each face found again
 * by its point; faces no longer closed drop out, with the number of picked ones lost.
 */
export function reseedPending(
  pending: PaintBucketPending,
  map: FaceMap,
): { pending: PaintBucketPending | null; dropped: number } {
  const picked = new Set(pending.labels)
  let dropped = 0
  const again = (pick: PaintBucketPick, counts: boolean): PaintBucketPick | null => {
    const faces: PaintBucketPickFace[] = []
    for (const face of pick.faces) {
      const label = seedFace(map, face.at)
      if (label >= 0 && !map.faces[label].open) faces.push({ label, at: face.at })
      else if (counts && !pick.remove && picked.has(face.label)) {
        picked.delete(face.label)
        dropped++
      }
    }
    return faces.length ? { faces, ...(pick.remove ? { remove: true as const } : {}) } : null
  }
  const picks = pending.picks.map((pick) => again(pick, true)).filter((p) => p !== null)
  const undone = pending.undone.map((pick) => again(pick, false)).filter((p) => p !== null)
  return { pending: withPicks({ ...pending, map }, picks, undone), dropped }
}

/** The pending picks on the map used now, where it is of their page and view but has changed. */
function reconcilePending(state: PaintBucketState, context: PdfToolContext): PaintBucketState {
  const pending = state.pending
  if (!pending || state.behind || state.stroke || state.pageId !== pending.pageId) return state
  const map = paintBucketUsableMap(state, context)
  if (!map || map.key === pending.map.key) return state
  const page = pageFor(state, context)
  if (!page || faceMapView(page.data.views, state.at) !== faceMapView(page.data.views, pending.at))
    return state
  const next = reseedPending(pending, map)
  return {
    ...state,
    pending: next.pending && { ...next.pending, page: state.page, unreadable: state.unreadable },
    ...(next.dropped ? { error: bucketDroppedMessage(next.dropped) } : {}),
  }
}

/** Whether a press at `at` is on another page or view than the picks pending. */
function awayFromPicks(state: PaintBucketState, at: { pageId: string; point: Point2 }): boolean {
  const pending = state.pending
  if (!pending?.labels.length) return false
  if (at.pageId !== pending.pageId) return true
  const views = pending.page?.data.views ?? []
  return faceMapView(views, at.point) !== faceMapView(views, pending.at)
}

/** `pick` added to the pending set (a new set on `map` when none is pending). */
function addPick(
  state: PaintBucketState,
  map: FaceMap,
  pick: PaintBucketPick,
): PdfToolStep<PaintBucketState> {
  let pending: PaintBucketPending | null =
    state.pending && state.pending.pageId === state.pageId ? state.pending : null
  if (pending && pending.map.key !== map.key) pending = reseedPending(pending, map).pending
  const base: PaintBucketPending = pending ?? {
    pageId: state.pageId!,
    page: state.page,
    unreadable: state.unreadable,
    at: state.at!,
    map,
    picks: [],
    undone: [],
    labels: [],
    parts: [],
  }
  return {
    state: {
      ...state,
      pending: withPicks(base, [...base.picks, pick], []),
      refused: null,
      error: '',
    },
  }
}

/** The faces picked now, on `map` (empty when the pending set is of another map). */
const pickedOn = (state: PaintBucketState, map: FaceMap): Set<number> =>
  new Set(state.pending?.map.key === map.key ? state.pending.labels : [])

/** A click in Merged: the face picked, or removed when it is picked already (PB17). */
function pickFace(
  state: PaintBucketState,
  point: Point2,
  context: PdfToolContext,
): PdfToolStep<PaintBucketState> {
  const hit = closedFaceAt(state, point, context)
  if ('refusal' in hit) return hit.refusal
  const face = { label: hit.label, at: { x: point.x, y: point.y } }
  return addPick(
    state,
    hit.map,
    pickedOn(state, hit.map).has(hit.label) ? { faces: [face], remove: true } : { faces: [face] },
  )
}

/** Faces of `labels` not picked yet, as an adding pick; null when none is new. */
function addingPick(
  state: PaintBucketState,
  map: FaceMap,
  labels: readonly number[],
): PaintBucketPick | null {
  const picked = pickedOn(state, map)
  const faces = labels
    .filter((label) => !picked.has(label))
    .map((label) => ({ label, at: insideFace(map, label) }))
  return faces.length ? { faces } : null
}

/**
 * Alt-click in Merged (PB20): the faces of the map with the markup (`front`) that the face behind
 * it covers (at least half of each), picked; the face itself is of a map without the markup.
 */
function pickBehind(
  state: PaintBucketState,
  point: Point2,
  context: PdfToolContext,
): PdfToolStep<PaintBucketState> {
  const front = state.behind?.front
  const hit = closedFaceAt(state, point, context)
  const done = { ...state, behind: null }
  if ('refusal' in hit) return { ...hit.refusal, state: { ...hit.refusal.state, behind: null } }
  if (!front)
    return { state: { ...done, error: BUCKET_READING_MESSAGE }, error: BUCKET_READING_MESSAGE }
  const counts = new Map<number, number>()
  const { map, label } = hit
  for (let i = 0; i < map.labels.length; i++) {
    if (map.labels[i] !== label) continue
    const cell = cellAt(front, cellCentre(map, i))
    const under = cell < 0 ? -1 : front.labels[cell]
    if (under >= 0) counts.set(under, (counts.get(under) ?? 0) + 1)
  }
  const covered = [...counts]
    .filter(([face, n]) => !front.faces[face].open && n * 2 >= front.faces[face].cellCount)
    .map(([face]) => face)
  if (!covered.length) return { state: { ...done, error: BUCKET_NOTHING_MESSAGE } }
  const pick = addingPick(done, front, covered)
  return pick ? addPick(done, front, pick) : { state: done }
}

/**
 * The picks filled (PB19): one polygon per touching group, single lines between bridged
 * (`bridgeMaskGaps`), one undo step, on the page and map they were picked on.
 */
function finishPicks(
  state: PaintBucketState,
  context: PdfToolContext,
  run: Run,
): PdfToolStep<PaintBucketState> {
  const pending = state.pending
  if (!pending?.labels.length) return { state: { ...state, pending: null } }
  const at: PaintBucketState = {
    ...state,
    pageId: pending.pageId,
    page: pending.page,
    unreadable: pending.unreadable,
    at: pending.at,
    map: pending.map,
    behind: null,
  }
  const map = pending.map
  const mask = bridgeMaskGaps(map, faceMask(map, pending.labels), PDF_FILL_AREA.mergeBridgeCells)
  const rings = polygonsOf(at, context, run, map, mask)
  if (!rings.length)
    return { state: { ...state, error: BUCKET_INVALID_MESSAGE }, error: BUCKET_INVALID_MESSAGE }
  const step = commitStep(at, rings, context)
  return { ...step, state: { ...state, pending: null, hover: null, refused: null, error: '' } }
}

/** `second` after `first`'s commit (picks finished before a press elsewhere, a mode switch). */
const after = (
  first: PdfToolStep<PaintBucketState>,
  second: (state: PaintBucketState) => PdfToolStep<PaintBucketState>,
): PdfToolStep<PaintBucketState> => {
  if (first.error) return first
  const next = second(first.state)
  if (!first.commit) return next
  return { ...next, commit: first.commit, commitOptions: first.commitOptions }
}

/** The mode switched (the bar, `M`): switching to Separate finishes the picks first (PB22). */
function switchMode(
  state: PaintBucketState,
  mode: PaintBucketMode,
  context: PdfToolContext,
  run: Run,
): PdfToolStep<PaintBucketState> {
  if (mode === state.options.mode) return { state }
  const first =
    mode === 'separate' ? finishPicks(state, context, run) : { state: { ...state, pending: null } }
  return after(first, (finished) => {
    const options = { ...finished.options, mode }
    run.memory?.write(options)
    return { state: { ...finished, options, pending: null, refused: null } }
  })
}

/** What Undo and Redo reach in the run now (Merged's picks, PB17). */
export const paintBucketSteps = (state: PaintBucketState): PdfToolSteps => ({
  back: !!state.pending?.picks.length,
  forward: !!state.pending?.undone.length,
})

function stepBack(state: PaintBucketState): PaintBucketState {
  const pending = state.pending
  if (!pending?.picks.length) return state
  const picks = pending.picks.slice(0, -1)
  const undone = [...pending.undone, pending.picks[pending.picks.length - 1]]
  return { ...state, pending: withPicks(pending, picks, undone), error: '' }
}

function stepForward(state: PaintBucketState): PaintBucketState {
  const pending = state.pending
  if (!pending?.undone.length) return state
  const picks = [...pending.picks, pending.undone[pending.undone.length - 1]]
  return { ...state, pending: withPicks(pending, picks, pending.undone.slice(0, -1)), error: '' }
}

/**
 * A double-click finishes (PB18). Its second click is no pick; when its first click removed a
 * picked face, the face is taken back first: a double-click on a face fills it.
 */
function doubleClicked(
  state: PaintBucketState,
  context: PdfToolContext,
  run: Run,
): PdfToolStep<PaintBucketState> {
  const pending = state.pending
  if (!pending) return { state }
  const last = pending.picks[pending.picks.length - 1]
  const restored = last?.remove
    ? { ...state, pending: withPicks(pending, pending.picks.slice(0, -1), pending.undone) }
    : state
  return finishPicks(restored, context, run)
}

// ── Clicks and strokes ───────────────────────────────────────────────────────────────────────

/** A click (PB3, PB20): recolor the closed markup under it, else fill or pick the face. */
function clicked(
  state: PaintBucketState,
  point: Point2,
  alt: boolean,
  context: PdfToolContext,
  run: Run,
): PdfToolStep<PaintBucketState> {
  const base = { ...state, error: '', refused: null, behind: null, waiting: null }
  const hit = state.pageId
    ? closedMarkupAt(
        context.document,
        state.pageId,
        point,
        filterOf(base, context, run),
        base.options.fillFrom !== 'drawing',
      )
    : null
  if (hit && !alt) return recolor(base, hit.markup, context.document)
  if (hit && alt) {
    // The face behind the markup: from a map without its edges (it may still be on its way).
    const front = paintBucketUsableMap(base, context) ?? undefined
    const behind = refreshPaintBucket(
      { ...base, behind: { markupId: hit.markup.id, point, ...(front ? { front } : {}) } },
      context,
      run,
    )
    return ready(behind, context, run) ? behindFilled(behind, context, run) : { state: behind }
  }
  return state.options.mode === 'merged'
    ? pickFace(base, point, context)
    : fillFace(base, point, context, run)
}

/** The face behind a markup (Alt-click) filled, or picked in Merged. */
function behindFilled(
  state: PaintBucketState,
  context: PdfToolContext,
  run: Run,
): PdfToolStep<PaintBucketState> {
  const point = state.behind!.point
  if (state.options.mode === 'merged') return pickBehind(state, point, context)
  const step = fillFace(state, point, context, run)
  return { ...step, state: { ...step.state, behind: null } }
}

/** A waiting Alt-click filled once its map is in. */
function settleBehind(
  state: PaintBucketState,
  context: PdfToolContext,
  run: Run,
): PdfToolStep<PaintBucketState> {
  if (!state.behind || !ready(state, context, run)) return { state }
  return behindFilled(state, context, run)
}

/** The closed faces a stroke crossed that a drag takes (PB5; small and covered faces skipped). */
function strokeFaces(
  state: PaintBucketState,
  stroke: FaceStroke,
  map: FaceMap,
  context: PdfToolContext,
  run: Run,
): number[] {
  const filter = filterOf(state, context, run)
  // Skipped: very small faces (a pen loop's crossings) and faces a closed markup covers already.
  return stroke.faces.filter((label) => {
    if (map.faces[label].cellCount < PDF_PAINT_BUCKET.minDragFaceCells) return false
    const cell = faceCell(map, label)
    if (cell < 0) return false
    return !closedMarkupAt(
      context.document,
      state.pageId!,
      cellCentre(map, cell),
      filter,
      state.options.fillFrom !== 'drawing',
    )
  })
}

/** The faces a released stroke crossed: filled each (Separate) or picked (Merged, PB15). */
function strokeReleased(
  state: PaintBucketState,
  stroke: FaceStroke,
  context: PdfToolContext,
  run: Run,
): PdfToolStep<PaintBucketState> {
  const next = { ...state, stroke: null }
  const map = paintBucketUsableMap(next, context)
  if (!map || map.key !== stroke.key) {
    const error = BUCKET_READING_MESSAGE
    return { state: { ...next, error }, error }
  }
  const faces = strokeFaces(next, stroke, map, context, run)
  if (!faces.length) return { state: { ...next, error: BUCKET_NOTHING_MESSAGE } }
  if (next.options.mode === 'merged') {
    // A drag over picked faces only adds (PB17).
    const pick = addingPick(next, map, faces)
    return pick ? addPick(next, map, pick) : { state: next }
  }
  const rings = faces.flatMap((label) => polygonsOf(next, context, run, map, faceMask(map, label)))
  return commitStep(next, rings, context)
}

// ── The reducer ──────────────────────────────────────────────────────────────────────────────

function typed(
  state: PaintBucketState,
  field: string | null,
  value: unknown,
  context: PdfToolContext,
  run: Run,
): PaintBucketState {
  const option = (patch: Partial<PaintBucketOptions>): PaintBucketState => {
    const options = { ...state.options, ...patch }
    run.memory?.write(options)
    return { ...state, options, hover: null, refused: null, error: '' }
  }
  switch (field) {
    case PAINT_BUCKET_FILL_FROM_FIELD:
      return PAINT_BUCKET_FILL_FROM.includes(value as PaintBucketFillFrom)
        ? option({ fillFrom: value as PaintBucketFillFrom })
        : state
    case PAINT_BUCKET_GAP_FIELD: {
      const mm = Number(value)
      return Number.isFinite(mm) && mm >= 0 ? option({ gapPaperMm: mm }) : state
    }
    case PAINT_BUCKET_TYPE_FIELD: {
      if (typeof value !== 'string') return state
      const typeId = markupTypeOfFieldValue(value)
      if (typeId && !markupTypeById(context.document.records, typeId, 'polygon')) return state
      run.typeMemory?.write(context.document.documentId, 'polygon', typeId)
      return { ...state, typeId, hover: null, refused: null, error: '' }
    }
    case FILL_RELOAD_FIELD:
      return { ...state, page: null, unreadable: null, map: null, hover: null, refused: null }
    default: {
      // The style row; the bucket always fills (PB9): a fill of None is ignored.
      if (field === 'style.fillColor' && String(value).toLowerCase() === 'none') return state
      const style = applyStyleField(state.options.style, field, value as never)
      return style ? option({ style }) : state
    }
  }
}

const modifiersAlt = (pointer: PdfToolPointer) => !!pointer.alt && !pointer.shift

/** A press (click or drag start) at `at`: picks pending elsewhere are finished first (PB18). */
function pressed(
  state: PaintBucketState,
  at: { pageId: string; point: Point2 },
  context: PdfToolContext,
  run: Run,
  then: (state: PaintBucketState) => PdfToolStep<PaintBucketState>,
): PdfToolStep<PaintBucketState> {
  const first = awayFromPicks(state, at) ? finishPicks(state, context, run) : { state }
  return after(first, (finished) =>
    then(reconcilePending(follow(finished, at, context, run), context)),
  )
}

function reduceStep(
  state: PaintBucketState,
  event: PdfToolEvent,
  context: PdfToolContext,
  run: Run,
): PdfToolStep<PaintBucketState> {
  switch (event.type) {
    case 'cancel':
      return { state: { ...state, pending: null }, done: true }
    case 'finish':
      return { ...finishPicks(state, context, run), done: true }
    case 'escape':
      if (state.stroke) return { state: { ...state, stroke: null } }
      // The picks dropped; the tool stays armed (PB18).
      if (state.pending) return { state: { ...state, pending: null, error: '' } }
      if (state.refused || state.error || state.behind)
        return { state: { ...state, refused: null, error: '', behind: null } }
      return { state, done: true }
    // The bar's Discard picks runs Escape's `reset-draft`; this is the same drop by the other name:
    // the picks go, the tool stays armed.
    case 'drop-draft':
      return { state: { ...state, pending: null, stroke: null, error: '' } }
    case 'enter':
      // Nothing picked: Enter is the bar's Done and the tool ends (TF5).
      if (!state.stroke && !paintBucketHasPicks(state))
        return { state: { ...state, pending: null }, done: true }
      return finishPicks(state, context, run)
    case 'double-click':
      return doubleClicked(state, context, run)
    case 'step-back':
      return { state: stepBack(state) }
    case 'step-forward':
      return { state: stepForward(state) }
    case 'move': {
      const at = pointOf(state, event.pointer, context)
      const alt = modifiersAlt(event.pointer)
      if (!at) return { state: state.hover ? { ...state, hover: null, alt } : { ...state, alt } }
      const next = hovered(follow({ ...state, alt }, at, context, run), at.point, context, run)
      return { state: next }
    }
    case 'click': {
      // The second click of a double-click is no pick (the double-click finishes, PB18).
      if ((event.presses ?? 1) >= 2) return { state }
      const at = pointOf(state, event.pointer, context)
      if (!at) return { state }
      const alt = modifiersAlt(event.pointer)
      return pressed(state, at, context, run, (followed) =>
        clicked(followed, at.point, alt, context, run),
      )
    }
    case 'drag-start': {
      const at = pointOf(state, event.pointer, context)
      if (!at) return { state }
      return pressed(state, at, context, run, (followed) => {
        const map = paintBucketUsableMap(followed, context)
        if (!map) {
          const error = followed.unreadable ?? BUCKET_READING_MESSAGE
          return { state: { ...followed, error }, error }
        }
        return {
          state: { ...followed, stroke: beginFaceStroke(map, at.point), hover: null, error: '' },
        }
      })
    }
    case 'drag':
    case 'drag-end': {
      if (!state.stroke) return { state }
      const at = pointOf(state, event.pointer, context)
      const map = paintBucketUsableMap(state, context)
      const stroke = map && at ? extendFaceStroke(state.stroke, map, at.point) : state.stroke
      if (event.type === 'drag') return { state: { ...state, stroke } }
      return strokeReleased(state, stroke, context, run)
    }
    case 'typed': {
      const field = event.input.field
      if (field === FILL_READY_FIELD) {
        const next = refreshPaintBucket(state, context, run)
        const read = next.error === BUCKET_READING_MESSAGE && ready(next, context, run)
        const early = read && next.waiting?.pageId === next.pageId ? next.waiting : null
        if (early) return clicked(next, early.point, false, context, run)
        return settleBehind(read ? { ...next, error: '' } : next, context, run)
      }
      if (field === PDF_FINISH_FIELD) return { ...finishPicks(state, context, run), done: true }
      // `M` toggles Separate and Merged (PB22); the bar's toggle sets one.
      if (field === PDF_KEY_FIELD)
        return event.input.value === PAINT_BUCKET_MODE_KEY
          ? switchMode(state, state.options.mode === 'merged' ? 'separate' : 'merged', context, run)
          : { state }
      if (field === PAINT_BUCKET_MODE_FIELD)
        return PAINT_BUCKET_MODES.includes(event.input.value as PaintBucketMode)
          ? switchMode(state, event.input.value as PaintBucketMode, context, run)
          : { state }
      const next = refreshPaintBucket(
        typed(state, field, event.input.value, context, run),
        context,
        run,
      )
      return { state: next }
    }
    default:
      return { state }
  }
}

/** One event of the tool (see the file comment); the picks follow the map after every event. */
export function reducePaintBucket(
  state: PaintBucketState,
  event: PdfToolEvent,
  context: PdfToolContext,
  run: Run,
): PdfToolStep<PaintBucketState> {
  const step = reduceStep(state, event, context, run)
  if (step.done) return step
  const next = reconcilePending(step.state, context)
  return next === step.state ? step : { ...step, state: next }
}

// ── Preview ──────────────────────────────────────────────────────────────────────────────────

const OPEN_COLOR = '#d32f2f'

const previewMarkup = (draft: PdfMarkupDraft, n: number): PdfMarkup =>
  markupFromDraft(draft, { id: `paint-bucket-preview-${n}`, author: '', now: '' })

const ringDraft = (
  pageId: string,
  ring: readonly Point2[],
  style: PdfMarkupStyle,
): PdfMarkupDraft => ({
  kind: 'polygon',
  pageId,
  geometry: { points: ring.map((p) => ({ x: p.x, y: p.y })) },
  style,
})

const look = (
  color: string,
  fill: string | null,
  opacity: number,
  widthMm = 0.4,
  pattern: PdfMarkupStyle['linePattern'] = 'solid',
): PdfMarkupStyle => ({
  strokeColor: color,
  fillColor: fill,
  ...oneOpacity(opacity),
  lineWidthMm: widthMm,
  linePattern: pattern,
})

/**
 * The hover tint, the open face's leaks, the markup to recolor, the stroke's faces, Merged's picks
 * at the fill's own strength (on their page while the cursor is on another); in the type's fill
 * while one is picked (`document`), so a type or style changed while picks wait shows on them.
 */
export function paintBucketPreview(
  state: PaintBucketState,
  document?: Pick<PdfDocument, 'records'>,
): PdfToolPreview | null {
  const pending = state.pending?.labels.length ? state.pending : null
  const pageId = pending?.pageId ?? state.pageId
  if (!pageId) return null
  const here = pageId === state.pageId
  const style = document ? paintBucketStyle(state, document) : state.options.style
  const color = style.fillColor ?? PDF_PAINT_BUCKET.defaultColor
  const tint = Math.min(style.fillOpacity, PDF_PAINT_BUCKET.hoverOpacity)
  const drafts: PdfMarkupDraft[] = []
  if (pending)
    for (const part of pending.parts)
      drafts.push(
        ringDraft(pageId, part.outer, look(color, color, Math.max(style.fillOpacity, tint), 0.25)),
      )
  const hover = here ? state.hover : null
  if (hover?.kind === 'markup')
    drafts.push(ringDraft(pageId, hover.ring, look(color, null, 1, 0.6, 'dashed')))
  if (hover?.kind === 'face')
    for (const part of hover.parts)
      drafts.push(
        ringDraft(
          pageId,
          part.outer,
          hover.open ? look(OPEN_COLOR, null, 1) : look(color, color, tint, 0.25),
        ),
      )
  if (state.stroke && here) {
    for (const part of state.stroke.parts)
      drafts.push(ringDraft(pageId, part.outer, look(color, color, tint, 0.25)))
    if (state.stroke.path.length > 1)
      drafts.push({
        kind: 'polyline',
        pageId,
        geometry: { points: state.stroke.path.map((p) => ({ x: p.x, y: p.y })) },
        style: look(color, null, 1, 0.25, 'dotted'),
      })
  }
  const leaks =
    (here ? state.refused?.leaks : null) ??
    (hover?.kind === 'face' && hover.open ? hover.leaks : [])
  return {
    pageId,
    drafts: drafts.map(previewMarkup),
    markers: leaks.map((at) => ({ at, role: 'invalid' as const })),
    guides: [],
    measurements: [],
  }
}

// ── The bar ─────────────────────────────────────────────────────────────────────────

/**
 * The bar's fields; with `document` the Type field (PB8: polygon types, "None" first), and the
 * style row only while no type of the document is picked.
 */
export function paintBucketStatusFields(
  state: PaintBucketState,
  document?: Pick<PdfDocument, 'records'>,
): PdfToolStatusField[] {
  const fields: PdfToolStatusField[] = [
    {
      // Separate | Merged (PB21).
      kind: 'choice',
      field: PAINT_BUCKET_MODE_FIELD,
      label: 'Mode',
      as: 'buttons',
      value: state.options.mode,
      options: PAINT_BUCKET_MODES.map((mode) => ({
        value: mode,
        ...PAINT_BUCKET_MODE_LABELS[mode],
      })),
    },
    {
      kind: 'choice',
      field: PAINT_BUCKET_FILL_FROM_FIELD,
      label: 'Fill from',
      as: 'select',
      value: state.options.fillFrom,
      options: PAINT_BUCKET_FILL_FROM.map((value) => ({
        value,
        label: PAINT_BUCKET_FILL_FROM_LABELS[value],
        tooltip: `Shapes are closed by ${PAINT_BUCKET_FILL_FROM_LABELS[value].toLowerCase()}`,
      })),
    },
    {
      kind: 'length',
      field: PAINT_BUCKET_GAP_FIELD,
      label: 'Close gaps up to',
      name: 'Close gaps up to',
      valueMm: state.options.gapPaperMm,
      // Paper, whatever the page's calibration (PB12).
      units: 'metric',
      preferences: { displayUnits: 'metric', metricIncrementMm: 0.1 },
      ...(state.refused ? { className: PAINT_BUCKET_GAP_ATTENTION_CLASS } : {}),
    },
  ]
  // Type (PB8): with a type picked the style row below gives way to it.
  const type = document ? paintBucketType(state, document) : undefined
  if (document)
    fields.push(
      markupTypeStatusField(
        document,
        'polygon',
        type?.id ?? null,
        PAINT_BUCKET_TYPE_FIELD,
      ) as PdfToolStatusField,
    )
  if (!type)
    fields.push(...styleStatusFields(state.options.style, { fill: true, fillPattern: true }))
  return fields
}

export function paintBucketPrompt(state: PaintBucketState, readyNow: boolean): string {
  if (state.unreadable && state.options.fillFrom !== 'markups') return state.unreadable
  if (!state.pageId) return 'Point at a closed shape on a page.'
  const picked = state.pending?.labels.length ?? 0
  if (picked) return `Click or drag more faces · Enter to fill (${picked})`
  if (!state.map || (state.behind && !readyNow)) return BUCKET_READING_MESSAGE
  if (state.options.mode === 'merged')
    return 'Click or drag across closed shapes to pick them, Enter fills them as one; inside a filled shape a click recolors it.'
  return 'Click inside a closed shape or drag across shapes to fill each; inside a filled shape to recolor it (Alt-click fills behind it).'
}

export function paintBucketStatusRow(
  state: PaintBucketState,
  readyNow = true,
  document?: Pick<PdfDocument, 'records'>,
): PdfToolStatusRow {
  return {
    label: 'Active markup tool',
    className: 'pdf-markup-tool-status pdf-paint-bucket-status',
    slot: 'after',
    title: 'Paint bucket',
    keys: PDF_PAINT_BUCKET_CHORD,
    prompt: paintBucketPrompt(state, readyNow),
    error: state.error || null,
    row: { fields: paintBucketStatusFields(state, document) },
    // With picks waiting (Merged): Fill picks runs Enter; Discard picks drops them and the tool
    // stays armed, as Escape does (`reset-draft`). Else Cancel and Done, which leave.
    ...endButtons({
      tool: 'paint bucket',
      draft: paintBucketHasPicks(state)
        ? {
            green: { ...greenButton('Fill picks'), label: 'Fill the picked shapes' },
            red: dropButton('picks'),
          }
        : null,
    }),
  }
}

// ── The hosted tool ──────────────────────────────────────────────────────────────────────────

/**
 * The canvas cursor: the paint bucket; over a picked face in Merged the arrow with the minus badge
 * (a click removes it).
 */
export const paintBucketCursor = (state?: PaintBucketState): ToolCursor => {
  const hover = state?.hover
  const pending = state?.pending
  return hover?.kind === 'face' &&
    pending?.map.key === hover.key &&
    pending.labels.includes(hover.label)
    ? 'select-remove'
    : 'fill'
}

/** The touch keys: Finish and Back while picks wait. */
const paintBucketTouchKeys = (state: PaintBucketState): HostedToolTraits['touch'] =>
  paintBucketHasPicks(state) ? { ...NO_TOUCH_KEYS, enter: 'finish', back: true } : NO_TOUCH_KEYS

/** The Paint bucket as a hosted tool (`PB`, Markup › Paint bucket, the toolbar's shapes). */
export function createPdfPaintBucketTool(
  options: PaintBucketToolOptions = {},
): PdfHostedTool<PaintBucketState> {
  const run: Run = {
    source: options.source ?? NO_FILL_AREA_SOURCE,
    memory: options.memory === undefined ? appPaintBucketMemory : options.memory,
    typeMemory: options.typeMemory === undefined ? appPaintBucketTypeMemory : options.typeMemory,
    hiddenMarkupIds: options.hiddenMarkupIds ?? (() => null),
    local: new Map(),
  }
  return withTraits(
    {
      id: PDF_PAINT_BUCKET_TOOL_ID,
      kind: 'polygon',
      label: 'Paint bucket',
      begin: () => beginPaintBucket(options, run.memory),
      reduce: (state, event, context) => {
        const step = reducePaintBucket(state, event, context, run)
        return step.error === undefined && step.state.error
          ? { ...step, error: step.state.error }
          : step
      },
      preview: (state, context) => paintBucketPreview(state, context.document),
      busy: (state) => !!state.stroke || paintBucketHasPicks(state),
      steps: paintBucketSteps,
      keys: () => [PAINT_BUCKET_MODE_KEY],
      finishesOnLeave: paintBucketHasPicks,
      touchKeys: paintBucketTouchKeys,
      statusRow: (state, context) =>
        paintBucketStatusRow(state, ready(state, context, run), context.document),
      toolCursor: paintBucketCursor,
    } satisfies Omit<PdfHostedTool<PaintBucketState>, 'traits'>,
    PDF_DRAWING_TRAITS,
  )
}
