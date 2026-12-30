/**
 * The Measure tool's reducer (PDF-3 plan, "Measurement markups" > "Drawing"; brief P3-i): the DI
 * kinds Length (with strings), Angle, Radius, Diameter and Arc length behind one Kind field, as
 * the builder's `DI` (src/editor/sketch/dimension-tool.ts and the DI annotation tool).
 *
 * - **Length:** first pick, second pick, then the dimension line. After the second pick a snapped
 *   point adds a position along the string's line, a snap on a position it already holds removes
 *   that position, and any other click places the string there (Enter: at the line's current
 *   offset; Alt: no snap, so the click places), the line snapping onto a parallel dimension near
 *   the cursor or one row (the type's Snap distance) beside it (`./align.ts`; Alt keeps it free).
 *   Escape removes the last pick, as do Backspace, Delete and Undo (`step-back`), which never end
 *   the tool. A pick on a straight reference (a Nearest snap on linework, a markup or a
 *   measurement) is that reference: a reference and a point, or two parallel references, measure
 *   square to it (DS5). A length typed in the badge after the first pick fixes the second along the
 *   cursor's direction (a real length when the page is calibrated). A string is one
 *   `measure-length` per segment, known by its geometry (DS7), with a witness line starting at each
 *   clicked point (DS9); Continue from an end (`continueLengthState`) adds beyond that end on the
 *   string's line.
 * - **Angle:** two straight references that are not parallel (the side the cursor is on is
 *   measured), or three points (start, vertex, end); then the arc.
 * - **Radius, Diameter, Arc length:** an arc of the linework or of a markup (P3-g recognizes
 *   circles), or three points on the arc; then the leader or the dimension arc.
 *
 * Why a narrower reducer than the builder's: the builder's sketch DI picks only references of the
 * session (a click on nothing is refused, two vertices measure along an axis), while a PDF measure
 * picks any point of the page (scanned pages have nothing to pick) and measures point to point, as
 * Bluebeam. The picks' rules, prompts and refusals follow the builder's; the string walk and the
 * Kind labels are the builder's own code. Pure: no React, no storage.
 */
import { DIMENSION_KIND_MESSAGES } from '../../../../editor/dimension-tool-kinds'
import { EMPTY_SNAP_HOLD, type SnapHold } from '../../../../editor/snap/point-inference'
import {
  ACQUIRED_CROSSING_KEY_PREFIX,
  type InferenceGuide,
} from '../../../../editor/snap/inference'
import type { SnapGlyph } from '../../../../editor/snap/settings'
import { addScaled, distance, dot, type Point2, sub, unit } from '../../../../geometry/vec2'
import type { PdfDocument } from '../../../model/document'
import { measurementSubjectAndStyle } from '../../../model/factory'
import type { PdfMarkupStyle } from '../../../model/markup'
import type { PdfMeasurementGeometryMap } from '../../../model/measurement'
import {
  defaultMeasurementType,
  type PdfMeasurementOverrides,
} from '../../../model/measurement-type'
import type { PdfSnapArc } from '../../../snap/content'
import { pdfPickReference, pdfSnapPoint, pdfSnapRadius } from '../../../snap/provider'
import { stackToPageMm } from '../../../view/page-layout'
import { pdfDimensionSnapDistanceMm } from '../../../model/dimension-snap-distance'
import {
  type DimensionAlignCandidate,
  type DimensionAlignment,
  dimensionAlignmentLabel,
  dimensionLineCandidates,
  snapDimensionLine,
} from './align'
import {
  markupFromDraft,
  OFF_PAGES_MESSAGE,
  type PdfMarkupDraft,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolMarker,
  type PdfToolMeasurement,
  type PdfToolPage,
  type PdfToolPointer,
  type PdfToolPreview,
  type PdfToolStep,
  type PdfToolSteps,
  pageUnderPoint,
  toolPageOf,
} from '../../common'
import {
  angleFromLines,
  angleFromPoints,
  angleTowardCursor,
  arcLengthGeometry,
  arcThroughPoints,
  lengthOffsetAt,
  lengthWitnesses,
  type MeasurePick,
  type MeasureStringLine,
  measureLengthString,
  radiusGeometry,
  stringPosition,
  stringPositionIndex,
  stringSegmentGeometries,
  stringWitnessMm,
} from './geometry'
import type { PdfDimensionMeasureKind } from './measure-type-memory'

// ── Kinds ────────────────────────────────────────────────────────────────────────────────────

/** The Kind field's choices in order (the builder's Linear, Angular, Radius, Diameter, Arc length). */
export const PDF_DIMENSION_MEASURE_KINDS: readonly PdfDimensionMeasureKind[] = Object.freeze([
  'measure-length',
  'measure-angle',
  'measure-radius',
  'measure-diameter',
  'measure-arc-length',
])

export const PDF_DIMENSION_MEASURE_LABELS: Readonly<Record<PdfDimensionMeasureKind, string>> =
  Object.freeze({
    'measure-length': 'Linear',
    'measure-angle': 'Angle',
    'measure-radius': 'Radius',
    'measure-diameter': 'Diameter',
    'measure-arc-length': 'Arc length',
  })

/** The bar's Kind and Type fields (`TypedInput.field`). */
export const MEASURE_KIND_FIELD = 'measure.kind'
export const MEASURE_TYPE_FIELD = 'measure.type'

const curveKind = (kind: PdfDimensionMeasureKind) =>
  kind === 'measure-radius' || kind === 'measure-diameter' || kind === 'measure-arc-length'

/** Refusals and prompts. */
export const MEASURE_DIMENSION_MESSAGES = Object.freeze({
  samePoint: 'Pick a point away from the first.',
  parallel: DIMENSION_KIND_MESSAGES.parallel,
  secondLine: DIMENSION_KIND_MESSAGES.sameLine,
  onLine: 'The three points lie on one line.',
  placement: 'Move the cursor away from the center.',
  /** B7: a step back on a continued string with none of the run's picks left. */
  continuedFloor: 'The dimensions placed before Continue stay. Select one to delete it.',
})

// ── State ────────────────────────────────────────────────────────────────────────────────────

export type MeasureDimensionPhase = 'first' | 'second' | 'third' | 'extend' | 'place'

/** The last cursor sample: page, snapped point and what it lies on. */
export interface MeasureSample {
  page: PdfToolPage
  /** The cursor in the page's mm before snapping (past the page's edge too, decision 22). */
  raw: Point2
  /** The snapped cursor (or the raw one). */
  point: Point2
  glyph: SnapGlyph | null
  targetKey: string | null
  snapLabel: string | null
  guides: InferenceGuide[]
  /** The straight reference a Nearest snap lies on. */
  line: MeasurePick['line']
  mmPerPixel: number
  /** Alt held: no snapping, the dimension line not aligned either. */
  free?: boolean
}

/** The Length string being drawn. */
export interface MeasureDrawString {
  line: MeasureStringLine
  /** Witness positions along the line, in pick order (a continued string's witness is first). */
  positions: number[]
  /** Each position's witness start, in the order of `positions` (DS9, `stringWitnessMm`). */
  witnessesMm: number[]
  /** The dimension line's offset (the cursor's, unless locked). */
  offsetMm: number
  /** Continue from an end: the line and offset stay; picks lie on `side` of `positions[0]`. */
  locked: boolean
  side: 1 | -1 | 0
}

export interface MeasureDimensionState {
  kind: PdfDimensionMeasureKind
  typeId: string
  overrides: PdfMeasurementOverrides
  label?: string
  phase: MeasureDimensionPhase
  /** The page of the first pick; null before it. */
  pageId: string | null
  /**
   * Length: [first, second], then in the extend step one per position of this run, in the order of
   * `string.positions` (a continued string's existing witness has none). Angle by points: [start,
   * vertex]; three-point arcs: the points.
   */
  picks: MeasurePick[]
  /** Angle: two lines or three points (set by the first pick). */
  angleBy: 'lines' | 'points' | null
  /** Angle by lines: the vertex and rays; set after the second line. */
  angleRays: ReturnType<typeof angleFromLines>
  /** Curve kinds: the arc measured; set by its pick or the third point. */
  arc: PdfSnapArc | null
  string: MeasureDrawString | null
  /**
   * A length typed in the badge, paper mm (the badge host reads a real length on a calibrated
   * page and gives it here in paper mm, A1); null: none held.
   */
  typedLengthMm: number | null
  hover: MeasureSample | null
  hold: SnapHold
  error: string
}

export interface MeasureDimensionStart {
  kind: PdfDimensionMeasureKind
  typeId: string
  overrides?: PdfMeasurementOverrides
  label?: string
}

export function initialMeasureDimensionState(start: MeasureDimensionStart): MeasureDimensionState {
  return {
    kind: start.kind,
    typeId: start.typeId,
    overrides: structuredClone(start.overrides ?? {}),
    ...(start.label !== undefined ? { label: start.label } : {}),
    phase: 'first',
    pageId: null,
    picks: [],
    angleBy: null,
    angleRays: null,
    arc: null,
    string: null,
    typedLengthMm: null,
    hover: null,
    hold: EMPTY_SNAP_HOLD,
    error: '',
  }
}

/** The state back at the first pick (Repeat: the tool stays on, with its kind and type). */
const restart = (state: MeasureDimensionState): MeasureDimensionState => ({
  ...initialMeasureDimensionState(state),
  hover: state.hover,
  hold: state.hold,
})

export const measureDimensionBusy = (state: MeasureDimensionState) => state.phase !== 'first'

// ── Sampling ─────────────────────────────────────────────────────────────────────────────────

const snapQuery = (
  context: PdfToolContext,
  pageId: string,
  point: Point2,
  mmPerPixel: number,
  from: Point2 | null,
) => ({
  document: context.document,
  pageId,
  point,
  mmPerPixel,
  hiddenLayerIds: context.hiddenLayerIds,
  ...(context.snapContent ? { content: context.snapContent } : {}),
  from,
})

/** The point the current step draws from (perpendicular feet, tracking). */
function drawingStart(state: MeasureDimensionState): Point2 | null {
  if (state.phase === 'second' || state.phase === 'third') return state.picks.at(-1)?.point ?? null
  return null
}

/** The cursor sample on the tool's page (snapped), or null off every page before the first pick. */
export function sampleMeasurePointer(
  state: MeasureDimensionState,
  pointer: PdfToolPointer,
  context: PdfToolContext,
): { sample: MeasureSample; hold: SnapHold } | null {
  const locked = state.pageId ? context.stack.byId.get(state.pageId) : undefined
  const page = locked ? toolPageOf(locked) : pageUnderPoint(context.stack, pointer.stack)
  if (!page) return null
  const raw = stackToPageMm(page.slot, pointer.stack)
  const result = pdfSnapPoint(
    {
      ...snapQuery(context, page.pageId, raw, pointer.mmPerPixel, drawingStart(state)),
      // The host's role (Dimension: markup, R2) and a demoted Tab choice (R5).
      ...(pointer.role && pointer.role !== 'markup' ? { role: pointer.role } : {}),
      ...(pointer.unfiltered ? { unfiltered: true } : {}),
    },
    {
      ...(pointer.snap ? { settings: pointer.snap } : {}),
      hold: state.hold,
      ...(pointer.acquired ? { acquired: pointer.acquired } : {}),
      free: !!pointer.alt,
    },
  )
  const reference = result.reference
  const line =
    result.glyph === 'nearest' && reference?.kind === 'segment'
      ? { start: { ...reference.start }, end: { ...reference.end } }
      : null
  return {
    sample: {
      page,
      raw,
      point: result.point,
      glyph: result.glyph,
      targetKey: result.targetKey,
      snapLabel: result.label,
      guides: result.guides,
      line,
      mmPerPixel: pointer.mmPerPixel,
      ...(pointer.alt ? { free: true } : {}),
    },
    hold: result.hold,
  }
}

/** The arc under the cursor (linework or markup curves), or null. */
function arcUnder(context: PdfToolContext, sample: MeasureSample): PdfSnapArc | null {
  const pick = pdfPickReference(
    snapQuery(context, sample.page.pageId, sample.raw, sample.mmPerPixel, null),
    ['arc'],
  )
  if (pick?.reference.kind !== 'arc') return null
  const { center, radiusMm, startAngle, sweep } = pick.reference
  return { center: { ...center }, radiusMm, startAngle, sweep }
}

/** The straight reference under the cursor for an angle's line (a point snap is no line). */
function lineUnder(context: PdfToolContext, sample: MeasureSample): MeasurePick['line'] {
  if (sample.line) return sample.line
  if (sample.glyph && sample.glyph !== 'nearest') return null
  const pick = pdfPickReference(
    snapQuery(context, sample.page.pageId, sample.raw, sample.mmPerPixel, null),
    ['segment'],
  )
  return pick?.reference.kind === 'segment'
    ? { start: { ...pick.reference.start }, end: { ...pick.reference.end } }
    : null
}

const pickOf = (sample: MeasureSample): MeasurePick => ({
  point: { ...sample.point },
  line: sample.line,
})

// ── Typed length ─────────────────────────────────────────────────────────────────────────────

/**
 * The second Length pick: the cursor, or with a typed length the point that far from the first
 * along the cursor's direction (+x when the cursor is on the first point).
 */
function secondPick(state: MeasureDimensionState, sample: MeasureSample): MeasurePick {
  const first = state.picks[0]
  if (state.typedLengthMm === null || !first) return pickOf(sample)
  const dir = unit(sub(sample.point, first.point), 1e-9) ?? { x: 1, y: 0 }
  return {
    point: addScaled(first.point, dir, state.typedLengthMm),
    line: null,
  }
}

/** The witnesses of the first pick and `second`. A typed length holds whatever the first lies on. */
function secondWitnesses(state: MeasureDimensionState, second: MeasurePick) {
  const first = state.picks[0]
  return lengthWitnesses(
    state.typedLengthMm === null ? first : { point: first.point, line: null },
    second,
  )
}

// ── Drafts ───────────────────────────────────────────────────────────────────────────────────

/** The type's subject and style with the run's own values (system defaults → type → overrides). */
export function measureDraftLook(
  document: Pick<PdfDocument, 'records'>,
  state: Pick<MeasureDimensionState, 'kind' | 'typeId' | 'overrides'>,
): { subject: string; style: PdfMarkupStyle } {
  const type =
    document.records.measurementTypes.find((t) => t.id === state.typeId && t.kind === state.kind) ??
    defaultMeasurementType(state.kind)
  return measurementSubjectAndStyle(type, state.overrides)
}

function draftOf<K extends PdfDimensionMeasureKind>(
  state: MeasureDimensionState,
  context: PdfToolContext,
  kind: K,
  pageId: string,
  geometry: PdfMeasurementGeometryMap[K],
): PdfMarkupDraft {
  const look = measureDraftLook(context.document, { ...state, kind })
  return {
    kind,
    pageId,
    geometry,
    style: look.style,
    subject: look.subject,
    measurement: {
      typeId: state.typeId,
      overrides: structuredClone(state.overrides),
      ...(state.label !== undefined ? { label: state.label } : {}),
    },
  } as PdfMarkupDraft
}

/** The string's segments as drafts at `offsetMm`. */
function stringDrafts(
  state: MeasureDimensionState,
  context: PdfToolContext,
  string: MeasureDrawString,
  offsetMm: number,
): PdfMarkupDraft[] {
  const pageId = state.pageId
  if (!pageId) return []
  return stringSegmentGeometries(string.line, string.positions, string.witnessesMm, offsetMm).map(
    (segment) => draftOf(state, context, 'measure-length', pageId, segment),
  )
}

/** The placed geometry of the current step with the cursor at `cursor`, or null. */
function placedGeometry(
  state: MeasureDimensionState,
  cursor: Point2,
): PdfMarkupDraft['geometry'] | null {
  switch (state.kind) {
    case 'measure-angle': {
      if (state.angleBy === 'lines' && state.angleRays) {
        const { vertex, u, v, arms } = state.angleRays
        return angleTowardCursor(vertex, u, v, arms, cursor)
      }
      if (state.angleBy === 'points' && state.picks.length === 3)
        return angleFromPoints(
          state.picks[0].point,
          state.picks[1].point,
          state.picks[2].point,
          cursor,
        )
      return null
    }
    case 'measure-radius':
    case 'measure-diameter':
      return state.arc ? radiusGeometry(state.arc, cursor) : null
    case 'measure-arc-length':
      return state.arc ? arcLengthGeometry(state.arc, cursor) : null
    default:
      return null
  }
}

// ── Reducer ──────────────────────────────────────────────────────────────────────────────────

const withError = (
  state: MeasureDimensionState,
  error: string,
): PdfToolStep<MeasureDimensionState> => ({ state: { ...state, error }, error })

/**
 * The parallel dimension lines a string being placed snaps to, read once for its line (DLS10):
 * kept while the document, the page, the hidden layers, the content, the line and the zoom stay.
 */
let placementCandidates: {
  key: readonly unknown[]
  candidates: DimensionAlignCandidate[]
} | null = null

function candidatesFor(
  pageId: string,
  line: MeasureDrawString['line'],
  mmPerPixel: number,
  context: PdfToolContext,
): DimensionAlignCandidate[] {
  const key = [
    context.document,
    pageId,
    context.hiddenLayerIds,
    context.snapContent,
    line,
    mmPerPixel,
  ]
  if (placementCandidates?.key.every((k, i) => k === key[i])) return placementCandidates.candidates
  const candidates = dimensionLineCandidates(
    {
      document: context.document,
      pageId,
      ...(context.hiddenLayerIds ? { hiddenLayerIds: context.hiddenLayerIds } : {}),
      ...(context.snapContent ? { content: context.snapContent } : {}),
      mmPerPixel,
    },
    line,
  )
  placementCandidates = { key, candidates }
  return candidates
}

/**
 * The offset of the string's dimension line with the cursor at `sample`: the cursor's, or that of a
 * parallel dimension near it or one row beside it (`snapDimensionLine`) unless Alt is held.
 */
function placementOffset(
  state: MeasureDimensionState,
  string: MeasureDrawString,
  sample: MeasureSample,
  context: PdfToolContext,
): { offsetMm: number; alignment: DimensionAlignment | null } {
  const origin = string.line.origin
  const offsetMm = lengthOffsetAt(origin, addScaled(origin, string.line.direction, 1), sample.raw)
  if (sample.free || !state.pageId) return { offsetMm, alignment: null }
  const alignment = snapDimensionLine({
    line: string.line,
    positions: string.positions,
    offsetMm,
    toleranceMm: pdfSnapRadius({ mmPerPixel: sample.mmPerPixel }),
    rowSpacingMm: pdfDimensionSnapDistanceMm(context.document, state.typeId),
    candidates: candidatesFor(state.pageId, string.line, sample.mmPerPixel, context),
  })
  return alignment ? { offsetMm: alignment.offsetMm, alignment } : { offsetMm, alignment: null }
}

/**
 * What a sample does to the string in the extend step. `floor`: it lies on a continued string's
 * existing witness, which stays. Null: it adds nothing, so a click places the string.
 */
type ExtendPick =
  | { action: 'add'; at: number; witnessMm: number }
  | { action: 'remove'; index: number }
  | { action: 'floor' }

/**
 * Whether a sample is a snapped point (DS4): a glyph, without Alt. A crossing with an acquired
 * tracking line carries the intersection glyph too, but it may lie in empty space, as the snap
 * engine's own `connection` rule says.
 */
const snappedPoint = (sample: MeasureSample): boolean =>
  !sample.free &&
  sample.glyph !== null &&
  !sample.targetKey?.startsWith(ACQUIRED_CROSSING_KEY_PREFIX)

/** The one test of the extend step, for the click, the preview and the dimension line's tracking. */
function extendPick(string: MeasureDrawString, sample: MeasureSample): ExtendPick | null {
  const snapped = snappedPoint(sample)
  // A plain click on the string's own line continues too: a scanned page has nothing to snap to,
  // and a dimension line placed on its own witnesses is no placement.
  const onLine =
    !snapped &&
    !sample.free &&
    Math.abs(stringWitnessMm(string.line, sample.point)) <=
      pdfSnapRadius({ mmPerPixel: sample.mmPerPixel })
  if (!snapped && !onLine) return null
  const at = stringPosition(string.line, pickOf(sample))
  if (at === null) return null
  const index = stringPositionIndex(string.positions, at)
  if (index >= 0)
    return string.locked && index === 0 ? { action: 'floor' } : { action: 'remove', index }
  if (string.side && (at - string.positions[0]) * string.side <= 0) return null
  return { action: 'add', at, witnessMm: onLine ? 0 : stringWitnessMm(string.line, sample.point) }
}

/** The string with `pick` applied (`floor`: unchanged). */
function stringAfterPick(string: MeasureDrawString, pick: ExtendPick): MeasureDrawString {
  if (pick.action === 'add')
    return {
      ...string,
      positions: [...string.positions, pick.at],
      witnessesMm: [...string.witnessesMm, pick.witnessMm],
    }
  if (pick.action === 'floor') return string
  return {
    ...string,
    positions: string.positions.filter((_, k) => k !== pick.index),
    witnessesMm: string.witnessesMm.filter((_, k) => k !== pick.index),
  }
}

/** A click on a position of the string (DS6): the neighbors close up, or two left: back to second. */
function removePosition(
  state: MeasureDimensionState,
  string: MeasureDrawString,
  pick: Extract<ExtendPick, { action: 'remove' }>,
): MeasureDimensionState {
  // A continued string's picks follow its existing witness, which has none.
  const pickIndex = string.locked ? pick.index - 1 : pick.index
  const picks = state.picks.filter((_, k) => k !== pickIndex)
  if (!string.locked && string.positions.length === 2)
    return { ...state, phase: 'second', picks, string: null, typedLengthMm: null, error: '' }
  return { ...state, picks, string: stringAfterPick(string, pick), error: '' }
}

function moved(
  state: MeasureDimensionState,
  pointer: PdfToolPointer,
  context: PdfToolContext,
): MeasureDimensionState | null {
  const sampled = sampleMeasurePointer(state, pointer, context)
  if (!sampled) return null
  const next: MeasureDimensionState = { ...state, hover: sampled.sample, hold: sampled.hold }
  const string = next.string
  if (state.phase === 'extend' && string && !string.locked) {
    if (!extendPick(string, sampled.sample)) {
      const { offsetMm, alignment } = placementOffset(state, string, sampled.sample, context)
      next.string = { ...string, offsetMm }
      if (alignment)
        next.hover = {
          ...sampled.sample,
          guides: [
            ...sampled.sample.guides,
            // A row's tie shows the spacing; the guide on the snapped line comes last.
            ...(alignment.tie
              ? [{ ...alignment.tie, kind: 'alignment' as const, sourceId: alignment.source }]
              : []),
            { ...alignment.guide, kind: 'alignment', sourceId: alignment.source },
          ],
          snapLabel: dimensionAlignmentLabel(alignment),
        }
    }
  }
  return next
}

/** Places the Length string being drawn: its drafts, and the tool back at the first pick. */
function placeString(
  state: MeasureDimensionState,
  context: PdfToolContext,
  offsetMm: number,
): PdfToolStep<MeasureDimensionState> {
  const string = state.string
  if (!string) return { state }
  // A continued string's positions start at its end witness, so every segment here is new.
  const drafts = stringDrafts(state, context, string, offsetMm)
  if (!drafts.length) return { state: restart(state), ...(string.locked ? { done: true } : {}) }
  return { state: restart(state), commit: drafts, ...(string.locked ? { done: true } : {}) }
}

function clickLength(
  state: MeasureDimensionState,
  sample: MeasureSample,
  context: PdfToolContext,
): PdfToolStep<MeasureDimensionState> {
  if (state.phase === 'first')
    return {
      state: {
        ...state,
        phase: 'second',
        pageId: sample.page.pageId,
        picks: [pickOf(sample)],
        typedLengthMm: null,
        error: '',
      },
    }
  if (state.phase === 'second') {
    const second = secondPick(state, sample)
    const witnesses = secondWitnesses(state, second)
    if (!witnesses) return withError(state, MEASURE_DIMENSION_MESSAGES.samePoint)
    const dir = unit(sub(witnesses.b, witnesses.a), 1e-9)!
    const line = { origin: witnesses.a, direction: dir }
    return {
      state: {
        ...state,
        phase: 'extend',
        picks: [state.picks[0], second],
        typedLengthMm: null,
        string: {
          line,
          positions: [0, distance(witnesses.a, witnesses.b)],
          witnessesMm: [0, stringWitnessMm(line, second.point)],
          offsetMm: lengthOffsetAt(witnesses.a, witnesses.b, sample.raw),
          locked: false,
          side: 0,
        },
        error: '',
      },
    }
  }
  // Extend: add a position, remove one, or place.
  const string = state.string
  if (!string) return { state }
  const pick = extendPick(string, sample)
  if (pick?.action === 'floor') return withError(state, MEASURE_DIMENSION_MESSAGES.continuedFloor)
  if (pick?.action === 'remove') return { state: removePosition(state, string, pick) }
  if (pick?.action === 'add')
    return {
      state: {
        ...state,
        picks: [...state.picks, pickOf(sample)],
        string: stringAfterPick(string, pick),
        error: '',
      },
    }
  if (string.locked) return placeString(state, context, string.offsetMm)
  return placeString(state, context, placementOffset(state, string, sample, context).offsetMm)
}

function clickAngle(
  state: MeasureDimensionState,
  sample: MeasureSample,
  context: PdfToolContext,
): PdfToolStep<MeasureDimensionState> {
  if (state.phase === 'first') {
    const line = lineUnder(context, sample)
    return {
      state: {
        ...state,
        phase: 'second',
        pageId: sample.page.pageId,
        angleBy: line ? 'lines' : 'points',
        picks: [{ point: { ...sample.point }, line }],
        error: '',
      },
    }
  }
  if (state.angleBy === 'lines' && state.phase === 'second') {
    const line = lineUnder(context, sample)
    const first = state.picks[0]
    if (!line || !first.line) return withError(state, MEASURE_DIMENSION_MESSAGES.secondLine)
    const rays = angleFromLines({ line: first.line, at: first.point }, { line, at: sample.point })
    if (!rays) return withError(state, MEASURE_DIMENSION_MESSAGES.parallel)
    // The lines may meet past the page's edge (decision 22).
    return {
      state: {
        ...state,
        phase: 'place',
        picks: [first, { point: { ...sample.point }, line }],
        angleRays: rays,
        error: '',
      },
    }
  }
  if (state.angleBy === 'points' && (state.phase === 'second' || state.phase === 'third')) {
    const pick = pickOf(sample)
    if (state.picks.some((p) => distance(p.point, pick.point) <= 1e-3))
      return withError(state, MEASURE_DIMENSION_MESSAGES.samePoint)
    return {
      state: {
        ...state,
        phase: state.phase === 'second' ? 'third' : 'place',
        picks: [...state.picks, pick],
        error: '',
      },
    }
  }
  return placeAt(state, sample, context)
}

function clickCurve(
  state: MeasureDimensionState,
  sample: MeasureSample,
  context: PdfToolContext,
): PdfToolStep<MeasureDimensionState> {
  if (state.phase === 'first') {
    const arc = arcUnder(context, sample)
    if (arc)
      return {
        state: {
          ...state,
          phase: 'place',
          pageId: sample.page.pageId,
          arc,
          picks: [],
          error: '',
        },
      }
    return {
      state: {
        ...state,
        phase: 'second',
        pageId: sample.page.pageId,
        picks: [pickOf(sample)],
        error: '',
      },
    }
  }
  if (state.phase === 'second' || state.phase === 'third') {
    const pick = pickOf(sample)
    if (state.picks.some((p) => distance(p.point, pick.point) <= 1e-3))
      return withError(state, MEASURE_DIMENSION_MESSAGES.samePoint)
    if (state.phase === 'second')
      return { state: { ...state, phase: 'third', picks: [...state.picks, pick], error: '' } }
    const arc = arcThroughPoints(state.picks[0].point, state.picks[1].point, pick.point)
    if (!arc) return withError(state, MEASURE_DIMENSION_MESSAGES.onLine)
    return {
      state: { ...state, phase: 'place', picks: [...state.picks, pick], arc, error: '' },
    }
  }
  return placeAt(state, sample, context)
}

/** The placing click of Angle and the curve kinds. */
function placeAt(
  state: MeasureDimensionState,
  sample: MeasureSample,
  context: PdfToolContext,
): PdfToolStep<MeasureDimensionState> {
  const geometry = placedGeometry(state, sample.raw)
  if (!geometry || !state.pageId) return withError(state, MEASURE_DIMENSION_MESSAGES.placement)
  return {
    state: restart(state),
    commit: [draftOf(state, context, state.kind, state.pageId, geometry as never)],
  }
}

/** One step back (Escape): the last pick goes; at the first pick the tool ends. */
function stepBack(state: MeasureDimensionState): PdfToolStep<MeasureDimensionState> {
  if (state.phase === 'first') return { state: restart(state), done: true }
  if (state.phase === 'extend' && state.string) {
    const { positions, witnessesMm, locked } = state.string
    if (positions.length > 2 || (locked && positions.length > 1))
      return {
        state: {
          ...state,
          picks: state.picks.slice(0, -1),
          string: {
            ...state.string,
            positions: positions.slice(0, -1),
            witnessesMm: witnessesMm.slice(0, -1),
          },
          error: '',
        },
      }
    if (locked) return { state: restart(state), done: true }
    return {
      state: { ...state, phase: 'second', picks: state.picks.slice(0, 1), string: null, error: '' },
    }
  }
  if (state.phase === 'place') {
    if (curveKind(state.kind) && state.picks.length === 0) return { state: restart(state) }
    const picks = state.picks.slice(0, -1)
    return {
      state: {
        ...state,
        phase: picks.length >= 2 ? 'third' : picks.length === 1 ? 'second' : 'first',
        picks,
        arc: null,
        angleRays: null,
        ...(picks.length ? {} : { pageId: null, angleBy: null }),
        error: '',
      },
    }
  }
  const picks = state.picks.slice(0, -1)
  return {
    state: {
      ...state,
      phase: picks.length ? 'second' : 'first',
      picks,
      typedLengthMm: null,
      ...(picks.length ? {} : { pageId: null, angleBy: null }),
      error: '',
    },
  }
}

/** Whether a continued string holds no pick of this run (B7: nothing for a step back to remove). */
const atContinuedFloor = (state: MeasureDimensionState): boolean =>
  state.phase === 'extend' && !!state.string?.locked && state.string.positions.length <= 1

/** The run's picks dropped: back at the first pick, or at a continued string's own witness. */
function dropped(state: MeasureDimensionState): MeasureDimensionState {
  if (state.phase === 'first' || atContinuedFloor(state)) return state
  const string = state.string
  if (state.phase === 'extend' && string?.locked)
    return {
      ...state,
      picks: [],
      string: {
        ...string,
        positions: string.positions.slice(0, 1),
        witnessesMm: string.witnessesMm.slice(0, 1),
      },
      error: '',
    }
  return restart(state)
}

/**
 * What the run holds for the bar's red and green buttons: `none`, nothing of its own (the first
 * pick, a continued string with no pick yet); `pick`, one pick, which Escape drops too (Discard
 * corner); `picks`, more that cannot be placed yet; `place`, a dimension that Enter places (a
 * Length string, an Angle or curve at its placing step).
 */
export function measureDimensionDraft(
  state: MeasureDimensionState,
): 'none' | 'pick' | 'picks' | 'place' {
  if (state.phase === 'first' || atContinuedFloor(state)) return 'none'
  if (state.phase === 'extend' || state.phase === 'place') return 'place'
  return state.picks.length <= 1 ? 'pick' : 'picks'
}

/** Whether `step-back` removes a pick now (the prompt names Backspace then). */
export const measureDimensionCanStepBack = (state: MeasureDimensionState): boolean =>
  state.phase !== 'first' && !atContinuedFloor(state)

/**
 * What the run takes of Undo and Redo (`PdfHostedTool.steps`): `back` past the first pick, and on
 * a continued string with no pick of its own too, where the step answers with a message (B7). No
 * redo: a removed pick is picked again.
 */
export const measureDimensionSteps = (state: MeasureDimensionState): PdfToolSteps => ({
  back: state.phase !== 'first',
  forward: false,
})

/** The tool with Kind `kind`: a change clears the picks (the builder's `withSketchDimensionKind`). */
export function withMeasureKind(
  state: MeasureDimensionState,
  kind: PdfDimensionMeasureKind,
  typeId: string,
): MeasureDimensionState {
  if (state.kind === kind) return state
  return {
    ...initialMeasureDimensionState({ kind, typeId }),
    hover: state.hover,
    hold: state.hold,
  }
}

/**
 * One event of the Measure tool. `typeFor(kind)` answers the type a kind starts with when the Kind
 * field changes (the remembered one, P3-i's `measureToolTypeId`).
 */
export function reduceMeasureDimension(
  state: MeasureDimensionState,
  event: PdfToolEvent,
  context: PdfToolContext,
  env: { typeFor(kind: PdfDimensionMeasureKind): string },
): PdfToolStep<MeasureDimensionState> {
  switch (event.type) {
    case 'move':
    case 'drag': {
      const next = moved({ ...state, error: '' }, event.pointer, context)
      return { state: next ?? { ...state, hover: null, error: '' } }
    }
    case 'click':
    case 'drag-end': {
      // The second press of a double-click is no pick (B9): no refusal for the same point twice.
      if (event.type === 'click' && (event.presses ?? 1) >= 2) return { state }
      const next = moved(state, event.pointer, context)
      if (!next?.hover) return withError(state, OFF_PAGES_MESSAGE)
      if (state.kind === 'measure-length') return clickLength(next, next.hover, context)
      if (state.kind === 'measure-angle') return clickAngle(next, next.hover, context)
      return clickCurve(next, next.hover, context)
    }
    case 'drag-start':
    case 'step-forward':
    case 'double-click':
      return { state }
    case 'step-back':
      // Escape's step, but for its two ends of the tool: the first pick and a continued string.
      if (atContinuedFloor(state))
        return withError(state, MEASURE_DIMENSION_MESSAGES.continuedFloor)
      return state.phase === 'first' ? { state } : stepBack(state)
    case 'enter':
      if (state.phase === 'extend' && state.string)
        return placeString(state, context, state.string.offsetMm)
      if (state.phase === 'place')
        return state.hover ? placeAt(state, state.hover, context) : { state }
      // The bar's green reads Done here: the tool ends, the picks that cannot be placed yet go.
      return { state: restart(state), done: true }
    case 'escape':
      return stepBack(state)
    case 'finish':
      if (state.phase === 'extend' && state.string) {
        const step = placeString(state, context, state.string.offsetMm)
        return { ...step, done: true }
      }
      return { state: restart(state), done: true }
    // The bar's Discard corner or Discard points: the picks go unsaved and the tool stays armed; a
    // continued string goes back to the witness it continues from.
    case 'drop-draft':
      return { state: dropped(state) }
    case 'cancel':
      return { state: restart(state), done: true }
    case 'typed': {
      const { field, value, commit } = event.input
      if (field === MEASURE_KIND_FIELD && typeof value === 'string') {
        const kind = PDF_DIMENSION_MEASURE_KINDS.find((k) => k === value)
        return kind ? { state: withMeasureKind(state, kind, env.typeFor(kind)) } : { state }
      }
      if (field === MEASURE_TYPE_FIELD && typeof value === 'string') {
        const known = context.document.records.measurementTypes.some(
          (type) => type.id === value && type.kind === state.kind,
        )
        return known ? { state: { ...state, typeId: value, overrides: {} } } : { state }
      }
      if (state.kind !== 'measure-length' || state.phase !== 'second') return { state }
      if (field === null || value === null) return { state: { ...state, typedLengthMm: null } }
      if (field !== 'length') return { state }
      const mm = Number(value)
      if (!Number.isFinite(mm) || mm <= 0) return { state }
      const held = { ...state, typedLengthMm: mm }
      if (!commit || !held.hover) return { state: held }
      return clickLength(held, held.hover, context)
    }
  }
}

// ── Continue from an end ─────────────────────────────────────────────────────────────────────

/**
 * Continue from start or end (the builder's continuous dimensions, "Tools on a string"): the
 * Measure tool on Length in its extend step with the string's end witness as its first position
 * and the line locked on the string's line; snapped points beyond that end add positions, and any
 * other click, Enter or Escape at the last pick finishes. Null when `id` is no Length markup or is
 * not at that end of its string (a string of one has both ends, DS7).
 */
export function continueLengthState(
  document: PdfDocument,
  id: string,
  end: 'start' | 'end',
  start: Omit<MeasureDimensionStart, 'kind'>,
): MeasureDimensionState | null {
  const markup = document.records.markups.find((m) => m.id === id)
  if (markup?.kind !== 'measure-length') return null
  const string = measureLengthString(document, id)
  if (!string) return null
  const index = end === 'start' ? 0 : string.ids.length - 1
  if (string.ids[index] !== id) return null
  const witness = end === 'start' ? string.points[0] : string.points[string.points.length - 1]
  const { a, b, witnessAMm = 0, witnessBMm = 0 } = markup.geometry
  const saved = distance(witness, a) <= distance(witness, b) ? witnessAMm : witnessBMm
  // The saved distance is across a → b, which may run against the string's direction.
  const witnessMm = dot(sub(b, a), string.direction) >= 0 ? saved : -saved
  return {
    ...initialMeasureDimensionState({ ...start, kind: 'measure-length' }),
    phase: 'extend',
    pageId: markup.pageId,
    string: {
      line: { origin: { ...witness }, direction: { ...string.direction } },
      positions: [0],
      witnessesMm: [witnessMm],
      offsetMm: string.offsetMm,
      locked: true,
      side: end === 'end' ? 1 : -1,
    },
  }
}

// ── Preview and prompt ───────────────────────────────────────────────────────────────────────

const DRAFT_ID = 'pdf-tool-draft'

/** The drafts the current step would commit with the cursor where it is. */
export function measureDimensionDrafts(
  state: MeasureDimensionState,
  context: PdfToolContext,
): PdfMarkupDraft[] {
  const sample = state.hover
  const pageId = state.pageId
  if (!pageId || !sample) return []
  if (state.kind === 'measure-length') {
    if (state.phase === 'second') {
      const second = secondPick(state, sample)
      const witnesses = secondWitnesses(state, second)
      if (!witnesses) return []
      const line = {
        origin: witnesses.a,
        direction: unit(sub(witnesses.b, witnesses.a), 1e-9)!,
      }
      return stringSegmentGeometries(
        line,
        [0, distance(witnesses.a, witnesses.b)],
        [0, stringWitnessMm(line, second.point)],
        0,
      ).map((segment) => draftOf(state, context, 'measure-length', pageId, segment))
    }
    if (state.phase === 'extend' && state.string) {
      const pick = extendPick(state.string, sample)
      const string = pick ? stringAfterPick(state.string, pick) : state.string
      return stringDrafts(state, context, string, state.string.offsetMm)
    }
    return []
  }
  if (state.phase !== 'place') return []
  const geometry = placedGeometry(state, sample.raw)
  return geometry ? [draftOf(state, context, state.kind, pageId, geometry as never)] : []
}

/** What the overlay draws for the Measure tool. */
export function measureDimensionPreview(
  state: MeasureDimensionState,
  context: PdfToolContext,
): PdfToolPreview | null {
  const sample = state.hover
  const pageId = state.pageId ?? sample?.page.pageId ?? null
  if (!pageId) return null
  const drafts = measureDimensionDrafts(state, context).map((draft, index) =>
    markupFromDraft(draft, { id: `${DRAFT_ID}:${index}`, author: '', now: '' }),
  )
  const markers: PdfToolMarker[] = state.picks.map((pick) => ({ at: pick.point, role: 'vertex' }))
  if (sample && sample.page.pageId === pageId)
    markers.push({
      at: sample.point,
      role: 'cursor',
      glyph: sample.glyph,
      targetKey: sample.targetKey,
    })
  const measurements: PdfToolMeasurement[] = []
  if (state.kind === 'measure-length' && state.phase === 'second' && sample && state.picks[0]) {
    const first = state.picks[0].point
    const pick = secondPick(state, sample)
    const second = secondWitnesses(state, pick)?.b ?? pick.point
    measurements.push({
      field: 'length',
      label: 'Length',
      kind: 'length',
      value: state.typedLengthMm ?? distance(first, second),
      at: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
      // The scale the committed length is measured at (its first point).
      scalePoint: first,
    })
  }
  return {
    pageId,
    drafts,
    markers,
    guides: (sample?.guides ?? []).map((guide) => ({ start: guide.start, end: guide.end })),
    measurements,
  }
}

/** The bar's prompt for the current step (the builder's DI prompts where the step is the same). */
export function measureDimensionPrompt(state: MeasureDimensionState): string {
  const prompt = stepPrompt(state)
  // B10: the key is named while there is a pick to remove.
  return measureDimensionCanStepBack(state) ? `${prompt} Backspace removes the last pick.` : prompt
}

function stepPrompt(state: MeasureDimensionState): string {
  switch (state.kind) {
    case 'measure-length':
      if (state.phase === 'first') return 'Click the first point or line.'
      if (state.phase === 'second')
        return 'Click the second point or a parallel line. Type a length.'
      return state.string?.locked
        ? 'Click a point past the end to continue the string, or a new point again to remove it. Click empty space or press Enter to finish.'
        : 'Click a point to continue the string, or a picked point again to remove it. Click empty space or Alt-click to place the dimension line. Enter places it here.'
    case 'measure-angle':
      if (state.phase === 'first')
        return 'Pick the first line of the angle, or click its start point.'
      if (state.angleBy === 'lines' && state.phase === 'second')
        return 'Pick the second line of the angle.'
      if (state.phase === 'second') return 'Click the vertex of the angle.'
      if (state.phase === 'third') return 'Click the end point of the angle.'
      return 'Place the arc of the angle. The side the cursor is on is measured.'
    default: {
      if (state.phase === 'first') return 'Pick an arc, or click a first point on it.'
      if (state.phase === 'second') return 'Click a second point on the arc.'
      if (state.phase === 'third') return 'Click the last point on the arc.'
      return state.kind === 'measure-diameter'
        ? 'Place the diameter.'
        : state.kind === 'measure-arc-length'
          ? 'Place the dimension arc, outside or inside the arc.'
          : 'Place the radius.'
    }
  }
}
