/**
 * Edit sketch as a hosted tool (PDF-3 brief, P3-j): the builder's sketch session
 * (`./sketch-session.ts`, on the record-free sketch core) on one area, perimeter, polylength or
 * zone, or one polyline, polygon or cloud, driven through the PDF tool host (`usePdfToolHost`,
 * `PdfToolOverlay`, the amber action bar), so the app starts it as any tool: `ED` or a double-click
 * → `createPdfEditSketchTool(markupId)`.
 *
 * The bar holds Draw (Modify, Line, Rectangle, Circle, Arc, Ellipse, Pick lines, Dimension),
 * Modify (Move, Copy, Array, Rotate, Scale, Mirror with a picked or a drawn axis, Align,
 * Trim/Extend, Split, Offset), Draw offset, Cancel and Finish. Space flips the Draw offset side or
 * turns the selection (`space`). Enter
 * ends the step (closes an outline being drawn) and otherwise Finishes: the PDF's validation, then
 * one undoable geometry edit; a refusal keeps the session with its message. Escape steps back, and
 * with nothing left to step back Finishes a changed session or closes an unchanged one (SOF14).
 * ⌘Z, ⇧⌘Z and Delete come as typed input `{ field: 'sketch.command', value: 'undo' | 'redo' | 'delete' }` (the session's
 * own undo). The app hides the edited markup while the session runs (the preview draws it).
 *
 * The bar starts with the item's own values: a measurement's Condition and (takeoff kinds)
 * Categories, a zone's Category (its set and value in one pick). A change is held in the tool's
 * state and written with the geometry on Finish, in the same undo step; Cancel drops it. Edit
 * sketch never saves on close (S6).
 *
 * Detect (`../../tools/detect`) runs in the Line tool once a point is placed: the faint helper,
 * Tab, ⌘/Ctrl-click, the ghost and the preview as in drawing, one switch and memory shared with
 * drawing. The walk ends on an open end of the sketch, joins there and ends the Line
 * (`endedOnOpenEnd`); closed outlines it crosses. On a Linear with a band the line also follows a
 * beam pair, with no one-click run and no prompt about the condition (DF36).
 */
import { PDF_DETECT_FOLLOW } from '../../../config/pdf-policy'
import type { SketchChain } from '../../../geometry/sketch'
import type { Point2 } from '../../../geometry/vec2'
import { snapRoleOfKind } from '../../snap/relevance'
import { withTraits } from '../../../shell/tools/hosted-tool-traits'
import type { PdfDisplayUnits } from '../../app/format'
import { SIDE_SLOPE_FIELD_ID } from '../../../project-records/fixed-fields'
import type { HistoryMutation } from '../../../shell/history/document-history'
import type { PdfDocument } from '../../model/document'
import {
  DEFAULT_MARKUP_LAYER_ID,
  DEFAULT_MARKUP_STATUS_ID,
  type PdfMarkup,
  type PdfMeasurementMarkup,
  type PdfZoneMarkup,
} from '../../model/markup'
import { fallbackMeasurementType } from '../../model/measurement-type'
import type { PdfMeasureAreaGeometry } from '../../model/measurement'
import { hasTaggableEdges } from '../../model/edge-tags'
import { isTakeoffKind } from '../../model/takeoff'
import { orderedZoneFields, zoneLabelOf } from '../../model/zone'
import type { PdfFieldValue, PdfFieldValues } from '../../model/field'
import { PdfHistory } from '../../commands/history'
import { setMarkupGeometriesMutation } from '../../commands/markups'
import { setMeasurementsTypeMutation } from '../../commands/measurement-types'
import { setFieldValuesMutation } from '../../commands/fields'
import { fixedFieldOf, type PdfSizeRecords } from '../../model/condition-inputs'
import { setZoneFieldMutation } from '../../commands/zones'
import { ZONE_VALUE_FIELD, zoneCategoryStatusField } from '../../inspector/zone-fields'
import { documentFields, zoneChoiceFields, zoneValueSets } from '../../takeoff/zones'
import { fieldAppliesToTarget, fieldOf } from '../../takeoff/field-list'
import { chipNameValue, chipNames, isChipField } from '../../selection-bar/field-chip'
import {
  MEASURE_FIELDS_FIELD,
  MEASURE_TYPE_FIELD,
  measureFieldsStatusFields,
  measureTypeById,
  measureTypeStatusField,
  stickyEdgeTags,
} from '../../tools/measure/chain/measure-tool-common'
import {
  beginDetection,
  rememberedDetection,
  type DetectBeamBand,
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
  withDetected,
  withLoopPreview,
} from '../../tools/detect'
import { followPage, type PdfLineFollow } from '../../tools/measure/chain/line-follow'
import {
  appLinearDetectMemory,
  detectBeam,
  type PdfLinearDetect,
  type PdfLinearDetectMemory,
} from '../../tools/measure/chain/linear-detect'
import { measurementJustification } from '../band-sides'
import { bandSpecOf } from '../chain'
import {
  PDF_DRAWING_TRAITS,
  PDF_FINISH_FIELD,
  PDF_TAB_FIELD,
  type PdfHostedTool,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPreview,
  type PdfToolStatusField,
  type PdfToolStatusRow,
  type PdfToolStep,
  readCategoryChipValue,
  readFieldChipValue,
} from '../../tools/common'
import {
  isPdfSketchKind,
  isPdfSketchMarkup,
  isPdfSketchShapeKind,
  isSketchLoopKind,
  pdfSketchChains,
  pdfSketchSessionKind,
  pdfSketchSides,
  SKETCH_BOX_MESSAGE,
  SKETCH_LINK_BOX_MESSAGE,
  SKETCH_KINDS_MESSAGE,
  SKETCH_LOCKED_MESSAGE,
  SKETCH_MISSING_MESSAGE,
  validatePdfSketch,
} from './chains'
import { newArrowTool, readSketchArrowInput, SKETCH_ARROW_VALUES } from './arrow-tool'
import { measureVerticesOfChain } from './chains'
import { newFoldTool, pdfSketchSurfaceOf, withSketchSurface } from './fold-tool'
import { arrowFieldIdsOf } from '../varying-read'
import { isMeasurementMarkup, measureValue } from '../scale'
import { ARROW_TEXTS, arrowEndValues, arrowSlopeRadians, arrowState } from '../varying-arrow'
import { varyingNumber } from '../varying-surface-input'
import { fieldRowsLength } from '../../inspector/field-rows'
import {
  appSketchOffsetMemory,
  type PdfSketchOffsetMemory,
  withSketchOffsetMemory,
} from './offset-memory'
import {
  beginPdfSketch,
  finishPdfSketch,
  type PdfSketchState,
  pdfSketchAccept,
  pdfSketchCheck,
  pdfSketchEdgeTagsField,
  pdfSketchEscapeEnds,
  pdfSketchError,
  SKETCH_NOT_KEPT_MESSAGE,
  pdfSketchPreview,
  pdfSketchShownGeometry,
  pdfSketchPrompt,
  pdfSketchRunningChains,
  pdfSketchLengthScale,
  pdfSketchStatusFields,
  pdfSketchTakesModClick,
  pdfSketchTakesSpace,
  pdfSketchStepExtras,
  pdfSketchTypes,
  reducePdfSketch,
} from './sketch-session'
import { pdfSketchSimplifyField } from './sketch-simplify'
import { pdfSketchTakesIssueTab, withPdfSketchCleanUp } from './sketch-issues'
import { pdfSketchPointsField } from './sketch-points'
import { modifyToolState } from '../../../editor/sketch/core/machine'
import { sketchModifyCursor } from '../../../ui/sketch-modify-cursor'
import { transformCursor } from '../../../ui/tool-cursor'
import { pdfSketchFollowing, pdfSketchMoveSlots } from './sketch-grip-move'

export const PDF_EDIT_SKETCH_TOOL_ID = 'pdf-edit-sketch'

export interface EditSketchState {
  /** The session; null when it did not open (the tool ends at its first event). */
  sketch: PdfSketchState | null
  /** Why the session did not open. */
  refusal: string | null
  /** The markup being edited (its type and style draw the preview). */
  markup: PdfMarkup | null
  /**
   * The bar's item values (S9), from the markup at the start: written with the geometry on
   * Finish when changed, dropped on Cancel. Absent for polylines, polygons and clouds.
   */
  values?: EditSketchValues
  /** Detect's slice: the switch, the helper, the ghost, the beam. */
  detection: DetectState
  error: string
  /** The field of the arrow Finish left that the session drew (`onArrowDrawn`). */
  drewArrowField?: string
}

/** What Detect and Offset read and remember; each absent: the app's. Null: none. */
export interface EditSketchOptions {
  /** Where the switch is remembered, shared with drawing (DF37). */
  detectMemory?: PdfLinearDetectMemory | null
  /** Where the Offset tool's distance is remembered, shared with every sketch (SOF6). */
  offsetMemory?: PdfSketchOffsetMemory | null
  /** The beam search of a Linear with a band (DF36). */
  detect?: PdfLinearDetect | null
  /** The lines the helper follows. */
  follow?: PdfLineFollow | null
  /** Open on the Fold tool (the fold prompt's Draw fold). */
  startFold?: boolean
  /** Open on the Slope arrow tool for this field (a field's row). */
  startArrow?: string
  /** Open with this field's drawn arrow's fields showing (a click on the arrow, VF41). */
  openArrow?: string
  /** Finish or Cancel gives the selection back (`editSketchSelectionAfter`). */
  onSelectionAfter?(ids: readonly string[]): void
  /** Finish left a slope arrow the session drew: the sheet shows its field. */
  onArrowDrawn?(markupId: string, fieldId: string): void
}

/** The item values Edit sketch's bar edits (S9). */
export type EditSketchValues =
  /** A measurement: its condition and (takeoff kinds) its values by hand, by field id (F5). */
  | { kind: 'measurement'; typeId: string; fields: PdfFieldValues }
  /**
   * A zone: its choices, a choice name by choice field id; its number values are not on this bar
   * and stay as they are.
   */
  | { kind: 'zone'; categories: Record<string, string> }

/** A zone's choices by field id (`zoneFields` that are choice names). */
const zoneChoicesOf = (zone: PdfZoneMarkup): Record<string, string> =>
  Object.fromEntries(
    Object.entries(zone.zoneFields ?? {}).flatMap(([fieldId, value]) =>
      typeof value === 'string' ? [[fieldId, value]] : [],
    ),
  )

/** `choices` in the document's field order (`orderedZoneFields`). */
const orderedChoices = (
  document: Pick<PdfDocument, 'records'>,
  choices: Readonly<Record<string, string>>,
): Record<string, string> =>
  orderedZoneFields(documentFields(document), choices) as Record<string, string>

/** The bar's values of `markup` as it is (none for plain shapes). */
function valuesOf(markup: PdfMarkup): EditSketchValues | undefined {
  if (markup.kind === 'zone') return { kind: 'zone', categories: zoneChoicesOf(markup) }
  if (!isPdfSketchKind(markup.kind)) return undefined
  const measurement = markup as PdfMeasurementMarkup
  return {
    kind: 'measurement',
    typeId: measurement.typeId,
    fields: { ...(measurement.fields ?? {}) },
  }
}

export type PdfSketchStart =
  | { status: 'started'; markup: PdfMarkup }
  | { status: 'refused'; message: string }

/**
 * Whether Edit sketch opens on `markupId` (`ED`, a double-click): refuses an unknown or locked
 * markup and other kinds than areas, perimeters, polylengths, zones, polylines, polygons and clouds
 * (a rectangle or ellipse with "Convert it to a polygon first").
 */
export function startPdfSketchSession(
  document: Pick<PdfDocument, 'records'>,
  markupId: string,
): PdfSketchStart {
  const markup = document.records.markups.find((m) => m.id === markupId)
  if (!markup) return { status: 'refused', message: SKETCH_MISSING_MESSAGE }
  // A rectangle or ellipse is a box: Convert to polygon first.
  if (markup.kind === 'rectangle' || markup.kind === 'ellipse')
    return { status: 'refused', message: SKETCH_BOX_MESSAGE }
  if (markup.kind === 'link' && markup.geometry.shape !== 'polygon')
    return { status: 'refused', message: SKETCH_LINK_BOX_MESSAGE }
  if (!isPdfSketchMarkup(markup)) return { status: 'refused', message: SKETCH_KINDS_MESSAGE }
  if (markup.locked) return { status: 'refused', message: SKETCH_LOCKED_MESSAGE }
  return { status: 'started', markup }
}

let idCounter = 0

export function beginEditSketch(
  markupId: string,
  context: PdfToolContext,
  detectMemory: PdfLinearDetectMemory | null = appLinearDetectMemory,
  startFold = false,
  startArrow?: string,
  openArrow?: string,
): EditSketchState {
  const start = startPdfSketchSession(context.document, markupId)
  if (start.status === 'refused')
    return {
      sketch: null,
      refusal: start.message,
      markup: null,
      detection: beginDetection({ on: false }),
      error: start.message,
    }
  const { markup } = start
  const newId = context.newId ?? (() => `e${++idCounter}`)
  const chains = pdfSketchChains(markup, newId)
  // A varying area's point values and folds, held beside the chains (VF4).
  const held = pdfSketchSurfaceOf(markup, chains)
  // VF38: Slope arrow is on for a field that can vary, whether or not any varies yet.
  const fieldIds = arrowFieldIdsOf(context.document, markup)
  const surface =
    held ?? (fieldIds.length ? { surface: { points: {}, arrowsOnly: true }, folds: [] } : null)
  const arrows = markup.kind === 'measure-area' ? markup.geometry.varyingArrows : undefined
  return {
    sketch: {
      ...beginPdfSketch({
        kind: pdfSketchSessionKind(markup.kind),
        markupId,
        pageId: markup.pageId,
        original: structuredClone(markup.geometry),
        style: markup.style,
        chains,
        // A Linear's segments keep their band justifications across the session (B13), and every
        // edge its tags.
        sides: pdfSketchSides(
          markup,
          chains,
          markup.kind === 'measure-polylength'
            ? measurementJustification(context.document, markup)
            : 'center',
        ),
        // Edge tags are seen and changed in the session, not a zone's.
        ...(hasTaggableEdges(markup.kind)
          ? { tagsEdges: true, edgeTags: stickyEdgeTags(context.document) }
          : {}),
      }),
      ...(surface ? { surface: { ...surface.surface, fieldIds }, folds: surface.folds } : {}),
      ...(surface && arrows ? { arrows } : {}),
      ...(surface && startFold ? { foldTool: newFoldTool() } : {}),
      ...(surface && startArrow && fieldIds.includes(startArrow)
        ? { arrowTool: newArrowTool(startArrow) }
        : {}),
      ...(surface && openArrow && arrows?.[openArrow]
        ? { arrowEdit: { fieldId: openArrow, focus: 1 } }
        : {}),
    },
    refusal: null,
    markup,
    ...(valuesOf(markup) ? { values: valuesOf(markup) } : {}),
    detection: rememberedDetection(detectMemory),
    error: '',
  }
}

/** A change of the Fields chip; a zone chip's value (`categoryChipValue`) sets or clears. */
function chipChangeOf(value: unknown) {
  const change = readFieldChipValue(value)
  if (change) return change
  const legacy = readCategoryChipValue(value)
  return legacy
    ? {
        fieldId: legacy.setId,
        op: legacy.name ? ('set' as const) : ('clear' as const),
        name: legacy.name,
      }
    : null
}

/** The values after a bar field of the item (S9), or null when the input is not one of them. */
function typedValues(
  state: EditSketchState,
  field: string | null,
  value: unknown,
  document: PdfDocument,
): EditSketchValues | null {
  const values = state.values
  const markup = state.markup
  if (!values || !markup) return null
  if (values.kind === 'measurement') {
    if (field === MEASURE_TYPE_FIELD) {
      if (typeof value !== 'string') return values
      const type = measureTypeById(document, markup.kind as PdfMeasurementMarkup['kind'], value)
      return type ? { ...values, typeId: type.id } : values
    }
    if (field === MEASURE_FIELDS_FIELD) {
      // The item's own values by hand: the sticky values of the drawing tools stay as they are.
      const change = chipChangeOf(value)
      const picked = change ? fieldOf(document, change.fieldId) : undefined
      if (!change || !picked || !isChipField(picked) || !fieldAppliesToTarget(picked, 'objects'))
        return values
      const fields = { ...values.fields }
      const name = change.name.trim()
      let next: PdfFieldValue | null
      if (change.op === 'clear' || (change.op === 'set' && !name)) next = null
      else if (change.op === 'set') {
        const one = chipNameValue(picked, name)
        next = picked.several ? [String(one)] : one
      } else {
        const now = chipNames(fields[picked.id])
        const after =
          change.op === 'add'
            ? now.includes(name)
              ? now
              : [...now, name]
            : now.filter((each) => each !== name)
        next = after.length ? after : null
      }
      if (next === null) delete fields[picked.id]
      else fields[picked.id] = next
      return { ...values, fields }
    }
    return null
  }
  if (field === ZONE_VALUE_FIELD) {
    // A pick sets one choice field's value (F12; `setId` is the field's id), of a field a zone
    // can hold (`zoneChoiceFields`); '' clears it, never the last.
    const chosen = readCategoryChipValue(value)
    if (!chosen || !zoneChoiceFields(document).some((field) => field.id === chosen.setId))
      return values
    const name = chosen.name.trim()
    if (name)
      return {
        ...values,
        categories: orderedChoices(document, { ...values.categories, [chosen.setId]: name }),
      }
    if (Object.keys(values.categories).length < 2) return values
    const { [chosen.setId]: _gone, ...rest } = values.categories
    return { ...values, categories: rest }
  }
  return null
}

/** The commands of the bar's changed values (S9), in the order they apply. */
function valueMutations(
  markup: PdfMarkup,
  values: EditSketchValues | undefined,
): HistoryMutation<PdfDocument>[] {
  const before = valuesOf(markup)
  if (!values || !before || before.kind !== values.kind) return []
  const ids = [markup.id]
  if (values.kind === 'zone' && before.kind === 'zone')
    return [
      // Each field's change in turn: the new values first, so a zone is never left without one.
      ...Object.entries(values.categories)
        .filter(([fieldId, name]) => before.categories[fieldId] !== name)
        .map(([fieldId, name]) => setZoneFieldMutation(ids, fieldId, name)),
      ...Object.keys(before.categories)
        .filter((fieldId) => values.categories[fieldId] === undefined)
        .map((fieldId) => setZoneFieldMutation(ids, fieldId, null)),
    ]
  if (values.kind !== 'measurement' || before.kind !== 'measurement') return []
  const changed: Record<string, PdfFieldValue | null> = {}
  for (const fieldId of new Set([...Object.keys(before.fields), ...Object.keys(values.fields)]))
    if (JSON.stringify(before.fields[fieldId]) !== JSON.stringify(values.fields[fieldId]))
      changed[fieldId] = values.fields[fieldId] ?? null
  return [
    ...(values.typeId !== before.typeId ? [setMeasurementsTypeMutation(ids, values.typeId)] : []),
    ...(Object.keys(changed).length
      ? [setFieldValuesMutation({ kind: 'markups', ids }, changed)]
      : []),
  ]
}

type SketchGeometry = NonNullable<ReturnType<typeof finishPdfSketch>['finished']>

/** Said on the bar while the markup's page is gone: Finish waits, Undo brings the page back. */
export const SKETCH_PAGE_GONE_MESSAGE =
  'This markup’s page was deleted. Undo brings the page back, then Finish; Cancel drops these edits.'
/** Said when the session is left for another tool with its markup's page gone. */
export const SKETCH_PAGE_GONE_LEFT_MESSAGE = `${SKETCH_NOT_KEPT_MESSAGE} its page was deleted. Undo brings the page and the markup back, without these edits.`
export const SKETCH_DELETED_UNEDITED_MESSAGE =
  'This markup was deleted during Edit sketch. There were no edits to keep, so it stays deleted.'
export const SKETCH_DELETED_CANCEL_MESSAGE =
  'This markup was deleted during Edit sketch, so it stays deleted. Undo brings it back, without these edits.'
const SKETCH_RESTORED_MESSAGE =
  'This markup was deleted during Edit sketch. It was put back with your edits'

const markupIsGone = (document: PdfDocument, id: string): boolean =>
  !document.records.markups.some((markup) => markup.id === id)

/**
 * Whether the session's markup went with its page: it has nowhere to come back to, so Finish waits
 * and Undo is the document's until the page is back.
 */
export const editSketchPageGone = (state: EditSketchState, document: PdfDocument): boolean =>
  !!state.markup &&
  markupIsGone(document, state.markup.id) &&
  !document.pages.some((page) => page.id === state.markup!.pageId)

/**
 * The bar's values with a condition still in `document`: the one picked, else the markup's own, else
 * the kind's fallback (a deleted condition's measurements fall back to it). `moved`: the name of the
 * condition taken instead, when the pick had to give way.
 */
function withLiveCondition(
  document: PdfDocument,
  markup: PdfMarkup,
  values: EditSketchValues | undefined,
): { values: EditSketchValues | undefined; moved: string | null } {
  if (values?.kind !== 'measurement') return { values, moved: null }
  const types = document.records.measurementTypes
  if (types.some((type) => type.id === values.typeId)) return { values, moved: null }
  const measurement = markup as PdfMeasurementMarkup
  const type =
    types.find((candidate) => candidate.id === measurement.typeId) ??
    fallbackMeasurementType(types, measurement.kind)
  return type
    ? { values: { ...values, typeId: type.id }, moved: type.name }
    : { values, moved: null }
}

/**
 * `markup` as it was when the session opened, back in `candidate`: a layer, status or group that went
 * since gives way, as deleting them gives way (`deleteLayersMutation`). The session's own commands
 * then write on it, so a restored markup and a present one take the same geometry and values.
 */
function putBack(candidate: PdfDocument, markup: PdfMarkup): void {
  const next = structuredClone(markup)
  if (!candidate.layers.some((layer) => layer.id === next.layerId))
    next.layerId = DEFAULT_MARKUP_LAYER_ID
  if (!candidate.markupStatuses.some((status) => status.id === next.statusId))
    next.statusId = DEFAULT_MARKUP_STATUS_ID
  const group = candidate.records.groups.find((item) => item.id === next.groupId)
  if (group?.pageId !== next.pageId) delete next.groupId
  candidate.records.markups.push(next)
}

/** What `document` would refuse of `mutation`, tried on a copy; null: it would take it. */
function finishRefusal(
  document: PdfDocument,
  mutation: HistoryMutation<PdfDocument>,
): string | null {
  const preview = new PdfHistory(document).preview(mutation)
  return preview.status === 'rejected' ? (preview.errors[0] ?? 'The edit was refused.') : null
}

/**
 * What the session gives a polyline, polygon or cloud (its `points`) over the rest of the markup's
 * geometry (a cloud's scallop); a measurement's geometry as it is.
 */
const withShapeGeometry = (
  sketch: PdfSketchState,
  geometry: SketchGeometry,
  /** The chains `geometry` was made of: a running tool's, for what is shown. */
  chains: readonly SketchChain[] = sketch.machine.session?.chains ?? [],
): SketchGeometry =>
  isPdfSketchShapeKind(sketch.kind) && sketch.original
    ? ({ ...sketch.original, ...geometry } as SketchGeometry)
    : sketch.surface
      ? withSketchSurface(
          geometry,
          sketch.original,
          chains,
          sketch.surface,
          sketch.folds,
          sketch.arrows,
        )
      : geometry

/** JSON with an object's keys in order: a session's geometry is built afresh, key order aside. */
const orderedJson = (value: unknown): string =>
  JSON.stringify(value, (_, item) =>
    item && typeof item === 'object' && !Array.isArray(item)
      ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
      : item,
  )

const heldSurface = (of: unknown) => of as Partial<PdfMeasureAreaGeometry> | null | undefined

/** The field of a slope arrow in `geometry` that `original` did not hold (the last, of several). */
function drawnArrowField(
  geometry: SketchGeometry,
  original: PdfSketchState['original'],
): string | undefined {
  const was = heldSurface(original)
  return Object.entries(heldSurface(geometry)?.varyingArrows ?? {})
    .filter(([id, arrow]) => orderedJson(arrow) !== orderedJson(was?.varyingArrows?.[id]))
    .at(-1)?.[0]
}

/** Whether an edge of `geometry` holds its own Side slope. */
const holdsSideSlope = (geometry: SketchGeometry): boolean =>
  'loops' in geometry &&
  geometry.loops.some((loop) =>
    loop.some((vertex) => vertex.fields?.[SIDE_SLOPE_FIELD_ID] !== undefined),
  )

const hasSideSlopeField = (document: Pick<PdfDocument, 'records'>): boolean =>
  !!document.records.fields?.some((field) => field.id === SIDE_SLOPE_FIELD_ID)

const addSideSlopeField: HistoryMutation<PdfDocument> = (candidate) => {
  fixedFieldOf(candidate.records as PdfSizeRecords, 'sideSlope')
}

/**
 * The session's Finish as this tool's step: one geometry edit when anything changed; with a value
 * of the bar changed too (S9), or Side slope to add to the list, one command of it all (one undo step).
 *
 * The markup may have gone since the session opened (its page, its condition, a linked piece; not
 * by the selection, which it stays out of). The edits are then put back with it in that one step, and
 * a notice says so. Its page gone, nothing can host it: the session stays, its work with it, for Undo
 * to bring the page back. A command the document would refuse keeps the session too.
 */
function finished(
  state: EditSketchState,
  sketch: PdfSketchState,
  session: SketchGeometry,
  document: PdfDocument,
): PdfToolStep<EditSketchState> {
  const geometry = withShapeGeometry(sketch, session)
  const changed = sketch.surface
    ? orderedJson(geometry) !== orderedJson(sketch.original)
    : JSON.stringify(geometry) !== JSON.stringify(sketch.original)
  const edits = changed && sketch.markupId ? [{ id: sketch.markupId, geometry }] : []
  const markup = state.markup
  const live = markup ? withLiveCondition(document, markup, state.values) : null
  const values = [
    ...(markup ? valueMutations(markup, live?.values) : []),
    // VF16: Side slope joins the list when something first sets it, as `writeFieldValues` does.
    ...(edits.length && holdsSideSlope(geometry) && !hasSideSlopeField(document)
      ? [addSideSlopeField]
      : []),
  ]
  const drewArrowField = sketch.surface ? drawnArrowField(geometry, sketch.original) : undefined
  const next = {
    ...state,
    sketch,
    error: '',
    ...(drewArrowField ? { drewArrowField } : {}),
  }
  const gone = markup && markupIsGone(document, markup.id) ? markup : null
  if (gone && !edits.length && !values.length)
    return { state: next, notice: SKETCH_DELETED_UNEDITED_MESSAGE, done: true }
  if (gone && editSketchPageGone(state, document))
    return { state: { ...state, error: SKETCH_PAGE_GONE_MESSAGE }, error: SKETCH_PAGE_GONE_MESSAGE }
  const moved = live?.moved ?? null
  const notice = gone
    ? `${SKETCH_RESTORED_MESSAGE}${moved ? `, on the condition “${moved}”` : ''}. Undo removes it again.`
    : moved
      ? `The condition picked for this markup was deleted. It stays on “${moved}”.`
      : undefined
  if (!values.length && !notice)
    return { state: next, ...(edits.length ? { edits } : {}), done: true }
  const mutations = [...(edits.length ? [setMarkupGeometriesMutation(edits)] : []), ...values]
  const mutation: HistoryMutation<PdfDocument> = (candidate, base) => {
    if (gone) putBack(candidate, gone)
    for (const each of mutations) each(candidate, base)
  }
  const refusal = finishRefusal(document, mutation)
  if (refusal) return { state: { ...state, error: refusal }, error: refusal }
  return { state: next, mutation, ...(notice ? { notice } : {}), done: true }
}

/**
 * Whether the session holds a change for Finish to save: a step in its history, a dimension or an
 * edge's tags among them, or a value of the bar (S9). Undoing every step takes the history back to
 * the original, so that holds none.
 */
const editSketchChanged = (state: EditSketchState, sketch: PdfSketchState): boolean =>
  (sketch.machine.session?.past.length ?? 0) > 0 ||
  (!!state.markup && valueMutations(state.markup, state.values).length > 0)

/**
 * The session's open ends (DF34): the ends of its open chains that no other open end meets and the
 * running Line has not started from. Closed outlines have none, so a walk crosses them.
 */
function sketchOpenEnds(sketch: PdfSketchState): Point2[] {
  const tool = sketch.machine.toolState
  const own = tool?.tool === 'chain' ? tool.vertices : []
  const ends = (sketch.machine.session?.chains ?? [])
    .filter((chain) => !chain.closed && chain.vertices.length >= 2)
    .flatMap((chain) => [chain.vertices[0], chain.vertices.at(-1)!])
    .map(({ x, y }) => ({ x, y }))
  return ends.filter(
    (end, index) =>
      !ends.some((other, at) => at !== index && meets(end, other)) &&
      !own.some((vertex) => meets(end, vertex)),
  )
}

const meets = (a: Point2, b: Point2): boolean =>
  Math.hypot(a.x - b.x, a.y - b.y) <= PDF_DETECT_FOLLOW.junctionMm

/** The band a Linear's running line follows beams of (DF36): the bar's condition and the session's. */
function editSketchBand(state: EditSketchState, document: PdfDocument): DetectBeamBand | null {
  const { sketch, values } = state
  if (sketch?.kind !== 'measure-polylength' || values?.kind !== 'measurement') return null
  const type = document.records.measurementTypes.find((candidate) => candidate.id === values.typeId)
  const spec = type ? bandSpecOf(type) : null
  return spec
    ? { thicknessMm: spec.thicknessMm, justification: sketch.sides?.item ?? spec.justification }
    : null
}

/** The session's own step behind Detect's filter: Enter's Finish is this tool's. */
function sessionStep(
  state: EditSketchState,
  event: PdfToolEvent,
  context: PdfToolContext,
): PdfToolStep<EditSketchState> {
  const step = reducePdfSketch(state.sketch!, event, context)
  if (step.finished)
    return withAutoCloseNotice(finished(state, step.state, step.finished, context.document), step)
  return {
    state: { ...state, sketch: step.state, error: step.error ?? '' },
    ...(step.error ? { error: step.error } : {}),
    ...(step.done ? { done: true } : {}),
    ...pdfSketchStepExtras(step),
  }
}

/**
 * A Finish that closed gaps by itself says so with Undo, unless the step has a notice of its own to
 * give (a markup put back).
 */
const withAutoCloseNotice = (
  step: PdfToolStep<EditSketchState>,
  session: ReturnType<typeof reducePdfSketch>,
): PdfToolStep<EditSketchState> =>
  step.done && session.notice && !step.notice ? { ...step, ...pdfSketchStepExtras(session) } : step

/** Detect's adapter of the session (`../../tools/detect`). `reduce` writes nothing outside the state. */
function editSketchDetectHost(options: EditSketchOptions): DetectHost<EditSketchState> {
  const { detectMemory = appLinearDetectMemory, detect = detectBeam, follow = followPage } = options
  return sessionDetectHost<EditSketchState>({
    detection: (state) => state.detection,
    withDetection: (state, detection) => ({ ...state, detection }),
    outline: (state) => !!state.sketch && isSketchLoopKind(state.sketch.kind),
    style: (state) => state.markup!.style,
    stopPoints: (state) => (state.sketch ? sketchOpenEnds(state.sketch) : []),
    follow,
    memory: detectMemory,
    session: (state) => state.sketch,
    withSession: (state, sketch, error) => ({
      ...state,
      sketch,
      ...(error === undefined ? {} : { error }),
    }),
    beam: { detect, band: (state, context) => editSketchBand(state, context.document) },
    reduce: sessionStep,
  })
}

/** Detect's view of the session for the bar, the keys and the preview. */
const EDIT_SKETCH_DETECT_VIEW = editSketchDetectHost({
  detectMemory: null,
  detect: null,
  follow: null,
})

/** Whether `event` is Detect's take now: Tab, or a ⌘/Ctrl-click, with a helper showing. */
const takesHelper = (state: EditSketchState, event: PdfToolEvent): boolean =>
  detectTakesTab(EDIT_SKETCH_DETECT_VIEW, state) &&
  ((event.type === 'typed' && event.input.field === PDF_TAB_FIELD) ||
    (event.type === 'click' && !!event.pointer.mod && (event.presses ?? 1) === 1))

/**
 * DF34: a take that landed on an open end joins there and ends the Line, through the session's own
 * end of a Line (`chainsJoinedBy` for open lines and single outlines; end to end in a region's
 * loops), which closes the outline if that was the gap. Here, not in the host's `reduce`, so the
 * walk the preview rehearses leaves the running line as it is. `before` is the state before the
 * take: after it the Line's own last point is on that end.
 */
function endedOnOpenEnd(
  before: EditSketchState,
  step: PdfToolStep<EditSketchState>,
  context: PdfToolContext,
  host: DetectHost<EditSketchState>,
): PdfToolStep<EditSketchState> {
  const sketch = step.state.sketch
  const last = host.line(step.state)?.vertices.at(-1)
  if (!before.sketch || !sketch || !last || step.done) return step
  if ((host.line(before)?.vertices.length ?? 0) >= (host.line(step.state)?.vertices.length ?? 0))
    return step
  if (!sketchOpenEnds(before.sketch).some((end) => meets(end, last))) return step
  const ended = reducePdfSketch(sketch, { type: 'double-click' }, context)
  const state: EditSketchState = {
    ...step.state,
    sketch: ended.state,
    detection: { ...freshDetection(step.state.detection), ghost: null },
    error: ended.error ?? '',
  }
  return {
    ...step,
    state: withLoopPreview(host, state, context),
    ...(ended.error ? { error: ended.error } : {}),
  }
}

/**
 * A click on the sheet while a row of the arrow's fields has the focus ends that pick and goes on
 * as a click; it takes no neighbour's value. Null for any other event.
 */
function arrowPickEnded(
  state: EditSketchState,
  sketch: PdfSketchState,
  event: PdfToolEvent,
  context: PdfToolContext,
): EditSketchState | null {
  const edit = sketch.arrowEdit
  const slot = sketch.pageId ? context.stack.byId.get(sketch.pageId) : undefined
  if (event.type !== 'click' || !edit?.pick || !slot || !state.markup) return null
  const { pick: _pick, ...rest } = edit
  return { ...state, sketch: { ...sketch, arrowEdit: rest } }
}

export function reduceEditSketch(
  state: EditSketchState,
  event: PdfToolEvent,
  context: PdfToolContext,
  options: EditSketchOptions = {},
): PdfToolStep<EditSketchState> {
  const sketch = state.sketch
  if (!sketch) {
    const error = state.refusal ?? 'The sketch could not be opened.'
    return { state: { ...state, error }, error, done: true }
  }
  // Cancel, and an Escape with no change to keep, write nothing; a markup gone stays gone.
  const closed = (): PdfToolStep<EditSketchState> => ({
    state: { ...state, error: '' },
    ...(state.markup && markupIsGone(context.document, state.markup.id)
      ? { notice: SKETCH_DELETED_CANCEL_MESSAGE }
      : {}),
    done: true,
  })
  if (event.type === 'cancel') return closed()
  // Escape with nothing left to step back (SOF14). A tool armed in a sketch left empty steps back
  // first too: only a new item's session ends from there (`pdfSketchIdle`).
  if (event.type === 'escape' && pdfSketchEscapeEnds(sketch) && !sketch.machine.toolState)
    return editSketchChanged(state, sketch)
      ? reduceEditSketch(
          state,
          { type: 'typed', input: { field: PDF_FINISH_FIELD, value: true } },
          context,
          options,
        )
      : closed()
  if (event.type === 'typed') {
    const values = typedValues(state, event.input.field, event.input.value, context.document)
    if (values) return { state: values === state.values ? state : { ...state, values } }
  }
  if (event.type === 'finish') {
    // The session is being left for another tool: a valid sketch is kept; an invalid one cannot be
    // saved, and the host says so (`onLeaveRefused`) rather than dropping it silently.
    const result = finishPdfSketch(sketch, context)
    if (result.finished) {
      const step = withAutoCloseNotice(
        finished(state, result.state, result.finished, context.document),
        result,
      )
      if (step.done) return step
      // Left, a Finish that would wait cannot: it says what was not kept.
      const error = editSketchPageGone(state, context.document)
        ? SKETCH_PAGE_GONE_LEFT_MESSAGE
        : `${SKETCH_NOT_KEPT_MESSAGE} ${step.error ?? ''}`.trim()
      return { state, error, done: true }
    }
    const error = `${SKETCH_NOT_KEPT_MESSAGE} ${result.error ?? ''}`.trim()
    return { state, error, done: true }
  }
  if (
    event.type === 'typed' &&
    event.input.field === SKETCH_ARROW_VALUES &&
    readSketchArrowInput(event.input.value)
  ) {
    const input = readSketchArrowInput(event.input.value)
    if (input && 'finish' in input)
      return reduceEditSketch(state, { type: 'enter' }, context, options)
  }
  const picked = arrowPickEnded(state, sketch, event, context)
  if (picked) return reduceEditSketch(picked, event, context, options)
  const host = editSketchDetectHost(options)
  const step = reduceWithDetect(host, state, event, context)
  if (takesHelper(state, event)) return endedOnOpenEnd(state, step, context, host)
  // A value typed just now: the helper goes at once, so Tab moves between the typed fields (DF21).
  return step.state.detection.route && !host.follows(step.state)
    ? { ...step, state: withDetected(host, step.state, { route: null, loopPreview: null }) }
    : step
}

/**
 * The edited markup as the session shows it now, a running drag included, for the Takeoff in 3D
 * tile; null: not valid at the moment. The bar's values wait for Finish.
 */
export function editSketchShownMarkup(state: EditSketchState): PdfMarkup | null {
  const { sketch, markup } = state
  const geometry = sketch && markup ? pdfSketchShownGeometry(sketch) : null
  return sketch && markup && geometry
    ? ({
        ...markup,
        geometry: withShapeGeometry(sketch, geometry, pdfSketchRunningChains(sketch)),
      } as PdfMarkup)
    : null
}

/**
 * The geometry the session's committed chains would save: no running drag or tool, so the
 * Inspector's rows change on a commit. Null: the sketch is not valid now.
 */
export function editSketchSettledGeometry(state: EditSketchState): SketchGeometry | null {
  const { sketch } = state
  if (!sketch) return null
  const check = pdfSketchCheck(sketch)
  return check.valid && check.geometry ? withShapeGeometry(sketch, check.geometry) : null
}

export function editSketchPreview(
  state: EditSketchState,
  context: PdfToolContext,
): PdfToolPreview | null {
  const { sketch, markup } = state
  if (!sketch) return null
  return detectSessionPreview(EDIT_SKETCH_DETECT_VIEW, state, sketch, context, (drawn) =>
    pdfSketchPreview(drawn, context, (geometry) =>
      markup
        ? ({
            ...structuredClone(markup),
            geometry: withShapeGeometry(drawn, geometry, pdfSketchRunningChains(drawn)),
          } as PdfMarkup)
        : null,
    ),
  )
}

export function editSketchStatusRow(
  state: EditSketchState,
  document: PdfDocument,
  paperUnits?: PdfDisplayUnits,
): PdfToolStatusRow {
  const sketch = state.sketch
  const pageGone = editSketchPageGone(state, document)
  return {
    label: 'Edit sketch',
    className: 'pdf-measure-tool-status',
    slot: 'after',
    title: 'Edit sketch',
    keys: 'ED',
    prompt: sketch ? promptOf(state, sketch) : (state.refusal ?? ''),
    error: pageGone
      ? SKETCH_PAGE_GONE_MESSAGE
      : (sketch ? pdfSketchError(sketch) : state.error) || null,
    row: {
      fields: sketch
        ? [
            // First, so the field's name and its values show however narrow the bar.
            ...arrowValueStatusFields(sketch, state.markup, document),
            ...valueStatusFields(state, document),
            ...pdfSketchEdgeTagsField(sketch, document),
            detectSwitchField(state.detection, !!editSketchBand(state, document)),
            ...pdfSketchStatusFields(sketch, document, paperUnits),
            // Simplify *n* ▾, not while a modify tool runs. Its ▾ holds Close gaps & clean up in a
            // region session.
            ...(modifyToolState(sketch.machine)
              ? []
              : withPdfSketchCleanUp(
                  pdfSketchSimplifyField(
                    sketch,
                    pdfSketchLengthScale(document, sketch, paperUnits),
                  ),
                  sketch,
                )),
            // Connect (`J`) and Merge points ▾ (`⇧J`) after Simplify.
            ...pdfSketchPointsField(sketch),
          ]
        : [],
    },
    // Escape accepts or closes here (SOF14), so Cancel names no key.
    cancel: { label: 'Cancel edit sketch', command: { run: 'end' }, shortcut: null },
    accept: sketch
      ? {
          ...pdfSketchAccept(sketch, 'Finish edit sketch'),
          ...(pageGone ? { disabledReason: SKETCH_PAGE_GONE_MESSAGE } : {}),
        }
      : { label: 'Finish edit sketch', text: 'Finish', command: { run: 'finish' } },
  }
}

/** The bar's fields of the arrow the session shows (VF39), at its front. */
function arrowValueStatusFields(
  sketch: PdfSketchState,
  markup: PdfMarkup | null,
  document: PdfDocument,
): PdfToolStatusField[] {
  const edit = sketch.arrowEdit
  const arrow = edit && sketch.arrows?.[edit.fieldId]
  if (!edit || !arrow || !markup || !isMeasurementMarkup(markup)) return []
  const name = document.records.fields?.find((field) => field.id === edit.fieldId)?.name ?? ''
  const loops = (sketch.machine.session?.chains ?? []).map(measureVerticesOfChain)
  const reads = arrowState(arrow, loops)
  const value = measureValue(document, markup)
  const { head } = arrowEndValues(arrow)
  return [
    {
      kind: 'slope-arrow',
      field: SKETCH_ARROW_VALUES,
      fieldId: edit.fieldId,
      label: name,
      focus: edit.focus,
      specify: arrow.specify,
      tail: varyingNumber(arrow.tailValue) ?? null,
      head: varyingNumber(arrow.headValue) ?? null,
      linked: {
        tail: typeof arrow.tailValue === 'object',
        head: typeof arrow.headValue === 'object',
      },
      slopeRadians: arrow.slopeRadians ?? null,
      slopeRead: arrowSlopeRadians(arrow, value?.scale?.ratio ?? null),
      headRead: head ?? null,
      preferences: fieldRowsLength(document, { target: { kind: 'markups', ids: [markup.id] } }),
      slopeFormat: value?.format?.slopeFormat ?? 'rise-12',
      ...(reads === 'below-zero'
        ? { notice: ARROW_TEXTS.belowZero(name) }
        : reads === 'needs-scale'
          ? { notice: ARROW_TEXTS.needsScale(name) }
          : {}),
    },
  ]
}

/** Detect's prompt ahead of the session's (DF39). */
function promptOf(state: EditSketchState, sketch: PdfSketchState): string {
  const text = pdfSketchPrompt(sketch)
  const route = detectPrompt(EDIT_SKETCH_DETECT_VIEW, state)
  return route ? `${route} ${text}`.trim() : text
}

/**
 * The item's fields at the front of the bar (S8, S9): Condition and Categories, or Set and
 * Category; Edge tags follow them.
 */
function valueStatusFields(state: EditSketchState, document: PdfDocument): PdfToolStatusField[] {
  const { values, markup } = state
  if (!values || !markup) return []
  if (values.kind === 'measurement') {
    const setup = {
      kind: markup.kind as PdfMeasurementMarkup['kind'],
      typeId: values.typeId,
      fields: values.fields,
    }
    return [
      measureTypeStatusField(document, setup),
      // Number rows are for what is drawn next, not for the object being edited.
      ...(isTakeoffKind(markup.kind)
        ? measureFieldsStatusFields(document, setup, { numbers: false })
        : []),
    ]
  }
  return [
    zoneCategoryStatusField({
      sets: zoneValueSets(document, [markup.pageId], [markup.id]),
      chosen: Object.fromEntries(
        Object.entries(values.categories).map(([setId, name]) => [setId, { name }]),
      ),
      clearable: () => Object.keys(values.categories).length > 1,
      summary: zoneLabelOf({
        zoneFields: orderedChoices(document, values.categories),
        subject: (markup as PdfZoneMarkup).subject,
      }),
    }),
  ]
}

/**
 * The selection a session gives back as it ends by Finish, Cancel or Esc: the edited object,
 * however the session opened and whatever was selected before (which reverses the rule of November
 * 4). Leaving for another tool, tab or workspace (`finish`) gives nothing back: that tool's
 * selection stands. `kept` false: the object went during the session and this end does not put it
 * back, so there is nothing to return to.
 */
export function editSketchSelectionAfter(
  state: EditSketchState,
  event: PdfToolEvent,
  kept = true,
): readonly string[] | null {
  if (event.type === 'finish' || !kept) return null
  return state.sketch?.markupId ? [state.sketch.markupId] : null
}

/** Edit sketch on one markup as a hosted tool (`ED`, double-click, Edit › Edit sketch). */
export function createPdfEditSketchTool(
  markupId: string,
  options: EditSketchOptions = {},
): PdfHostedTool<EditSketchState> {
  return withTraits(
    {
      id: PDF_EDIT_SKETCH_TOOL_ID,
      kind: 'measure-area',
      label: 'Edit sketch',
      begin: (context) =>
        beginEditSketch(
          markupId,
          context,
          options.detectMemory,
          options.startFold,
          options.startArrow,
          options.openArrow,
        ),
      reduce: (state, event, context) => {
        const step = withSketchOffsetMemory(
          options.offsetMemory === undefined ? appSketchOffsetMemory : options.offsetMemory,
          (held: EditSketchState) => held.sketch,
          (held, sketch) => ({ ...held, sketch }),
          state,
          (held) => reduceEditSketch(held, event, context, options),
        )
        if (step.done) {
          const ids = editSketchSelectionAfter(
            step.state,
            event,
            !!step.mutation || !markupIsGone(context.document, markupId),
          )
          if (ids) options.onSelectionAfter?.(ids)
          if (step.state.drewArrowField && step.state.sketch?.markupId)
            options.onArrowDrawn?.(step.state.sketch.markupId, step.state.drewArrowField)
        }
        return step
      },
      preview: editSketchPreview,
      busy: (state) => !!state.sketch,
      // The running session modify tool's badge, as the tool shows on markups. So does a clicked
      // grip that follows the pointer, as Move's destination pick.
      toolCursor: (state) =>
        state.sketch
          ? pdfSketchFollowing(state.sketch)
            ? transformCursor('move', false)
            : sketchModifyCursor(state.sketch.machine)
          : undefined,
      statusRow: (state, context) =>
        editSketchStatusRow(state, context.document, context.paperUnits),
      typing: (state) =>
        state.sketch && pdfSketchTypes(state.sketch) ? { to: 'badge', chars: 'digits' } : null,
      space: (state) => !!state.sketch && pdfSketchTakesSpace(state.sketch),
      // ⌘/Ctrl click adds or removes a node in Modify, flips the Mode for the shape closing, or,
      // with a helper showing, takes it (DF14, DF22).
      modClick: (state) =>
        (!!state.sketch && pdfSketchTakesModClick(state.sketch)) ||
        detectTakesModClick(EDIT_SKETCH_DETECT_VIEW, state),
      // Tab takes Detect's helper while one shows (DF20, DF21); else it cycles the snaps. After a
      // refused Finish, Tab and ⇧Tab step its problems.
      tab: (state) =>
        detectTakesTab(EDIT_SKETCH_DETECT_VIEW, state) ||
        (!!state.sketch && pdfSketchTakesIssueTab(state.sketch)),
      shiftTab: (state) => !!state.sketch && pdfSketchTakesIssueTab(state.sketch),
      // While ⌘/Ctrl is held with a helper showing, the preview of what its click takes (DF39).
      modKey: () => true,
      // X, Y and the right-click while a clicked grip follows the pointer.
      ...pdfSketchMoveSlots((state: EditSketchState) => state.sketch),
      // The markup's own kind (R2): an Area takeoff, a polygon markup (its session's role).
      snapRole: (state) => snapRoleOfKind(state.sketch?.kind ?? null),
    } satisfies Omit<PdfHostedTool<EditSketchState>, 'traits'>,
    PDF_DRAWING_TRAITS,
  )
}

/** Whether the markup's session would finish as it stands (for tests and the app). */
export const editSketchValid = (state: EditSketchState): boolean =>
  !!state.sketch &&
  validatePdfSketch(state.sketch.kind, state.sketch.machine.session?.chains ?? []).status ===
    'valid'
