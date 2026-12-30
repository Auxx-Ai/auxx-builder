/**
 * The Measure tool (`DI`) of the PDF app (PDF-3 plan, "Measurement markups" > "Drawing"; brief
 * P3-i): Length with strings, Angle, Radius, Diameter and Arc length as one hosted tool with a
 * Kind field, on `usePdfToolHost` like the PDF-2 markup tools (amber action bar, snapping, the
 * author prompt, commit through the PDF session).
 *
 * WIRING for `P3-o`: `PDF_MEASURE_DIMENSION_TOOL_DESCRIPTORS` lists the tools: `pdf-measure` (`DI`,
 * the Kind `DI` last measured) and one per kind for the Measure menu and toolbar
 * (`pdf-measure-length`, … starting in that kind). Each descriptor's `tool` goes to
 * `usePdfToolHost({ tool })`. Create Similar (`P3-k`'s `createSimilarSource`) starts
 * `createMeasureDimensionTool({ kind, typeId, overrides, label, remember: false })`; Continue
 * from an end of a Length string (`lengthContinueEnds(document, id)` lists them) starts
 * `continueMeasureLengthTool(document, id, end)`; Select string selects
 * `measureLengthString(document, id)?.ids`.
 */
import { withTraits } from '../../../../shell/tools/hosted-tool-traits'
import type { StatusField, ToolStatusRow } from '../../../../shell/ui/tool-status-bar'
import type { PdfDocument } from '../../../model/document'
import { isTakeoffKind } from '../../../model/takeoff'
import { scaleAt } from '../../../measure/scale'
import {
  doneButton,
  dropButton,
  endButtons,
  finishButton,
  PDF_DRAWING_TRAITS,
  type PdfDraftButtons,
  type PdfHostedTool,
  type PdfToolContext,
  type PdfToolPreview,
} from '../../common'
import {
  appMeasureTypeMemory,
  isTypeOfKind,
  measureToolTypeId,
  type PdfDimensionMeasureKind,
  type PdfMeasureTypeMemory,
} from './measure-type-memory'
import {
  continueLengthState,
  initialMeasureDimensionState,
  MEASURE_KIND_FIELD,
  MEASURE_TYPE_FIELD,
  type MeasureDimensionState,
  measureDimensionBusy,
  measureDimensionDraft,
  measureDimensionPreview,
  measureDimensionPrompt,
  measureDimensionSteps,
  PDF_DIMENSION_MEASURE_KINDS,
  PDF_DIMENSION_MEASURE_LABELS,
  reduceMeasureDimension,
} from './tool'
import type { PdfMeasurementOverrides } from '../../../model/measurement-type'

/** `DI`: the builder's dimension chord (plan, "Keys"). */
export const PDF_MEASURE_CHORD = 'DI'
export const PDF_MEASURE_TOOL_ID = 'pdf-measure'

export const NOT_CALIBRATED_PROMPT = 'This page is not calibrated.'

/** Each kind's gallery picture: the builder Dimension tool's kind it matches. */
const DIMENSION_KIND_PICTURES: Readonly<Record<PdfDimensionMeasureKind, string>> = {
  'measure-length': 'dimension-kind/linear',
  'measure-angle': 'dimension-kind/angular',
  'measure-radius': 'dimension-kind/radius',
  'measure-diameter': 'dimension-kind/diameter',
  'measure-arc-length': 'dimension-kind/arc-length',
}

/** The bar's Kind and Type fields. */
export function measureDimensionFields(
  state: MeasureDimensionState,
  document: PdfDocument,
): StatusField[] {
  const types = document.records.measurementTypes.filter((type) => type.kind === state.kind)
  return [
    {
      kind: 'choice',
      field: MEASURE_KIND_FIELD,
      label: 'Kind',
      // A gallery with the builder Dimension tool's pictures (Tier 2); the tooltip is the label, so
      // the tiles show no second line restating it.
      as: 'gallery',
      value: state.kind,
      options: PDF_DIMENSION_MEASURE_KINDS.map((kind) => ({
        value: kind,
        label: PDF_DIMENSION_MEASURE_LABELS[kind],
        tooltip: PDF_DIMENSION_MEASURE_LABELS[kind],
        picture: DIMENSION_KIND_PICTURES[kind],
      })),
    },
    {
      kind: 'choice',
      field: MEASURE_TYPE_FIELD,
      label: isTakeoffKind(state.kind) ? 'Condition' : 'Type',
      as: 'select',
      value: state.typeId,
      options: types.map((type) => ({ value: type.id, label: type.name, tooltip: type.name })),
    },
  ]
}

/** Whether the page the tool measures on (or the one under the cursor) has no scale there. */
function uncalibrated(state: MeasureDimensionState, document: PdfDocument): boolean {
  if (state.kind === 'measure-angle') return false
  const at = state.picks[0]?.point ?? state.hover?.point
  const pageId = state.pageId ?? state.hover?.page.pageId
  return !!at && !!pageId && !scaleAt(document, pageId, at)
}

/** Finish dimension refused at an Angle's or a curve's placing step with no cursor on a page. */
export const DIMENSION_PLACE_MESSAGE = 'Point on the page where the dimension goes.'

/**
 * What the run makes of the bar's red and green buttons; null with nothing of its own (Cancel and
 * Done). A dimension Enter places reads Finish dimension; picks that cannot be placed yet keep
 * Done, which ends the tool, as Line's first point. The red drops one pick as Escape does (Discard
 * corner), more as Discard points.
 */
export function measureDimensionDraftButtons(
  state: MeasureDimensionState,
  tool: string,
): PdfDraftButtons | null {
  const draft = measureDimensionDraft(state)
  if (draft === 'none') return null
  if (draft === 'place') {
    const refused = state.phase === 'place' && !state.hover ? DIMENSION_PLACE_MESSAGE : undefined
    const red = state.phase === 'place' && state.picks.length === 0 ? 'corner' : 'points'
    return { green: finishButton('dimension', refused), red: dropButton(red) }
  }
  return { green: doneButton(tool), red: dropButton(draft === 'pick' ? 'corner' : 'points') }
}

/** The Measure tool's amber action bar: prompt, Kind, Type, the red and green buttons. */
export function measureDimensionStatusRow(
  state: MeasureDimensionState,
  context: PdfToolContext,
): ToolStatusRow {
  const label = PDF_DIMENSION_MEASURE_LABELS[state.kind]
  const tool = `${label} dimension`.toLowerCase()
  const prompt = measureDimensionPrompt(state)
  return {
    label: 'Active measure tool',
    className: 'pdf-markup-tool-status pdf-measure-tool-status',
    slot: 'after',
    title: `${label} dimension`,
    keys: PDF_MEASURE_CHORD,
    prompt: uncalibrated(state, context.document) ? `${prompt} ${NOT_CALIBRATED_PROMPT}` : prompt,
    error: state.error || null,
    ...(state.hover?.snapLabel ? { snap: state.hover.snapLabel } : {}),
    row: { fields: measureDimensionFields(state, context.document) },
    ...endButtons({ tool, draft: measureDimensionDraftButtons(state, tool) }),
  }
}

export interface MeasureDimensionToolOptions {
  /** The Kind it starts in; absent: the one `DI` last measured (else Length). */
  kind?: PdfDimensionMeasureKind
  /** The type of this run (Create Similar); absent: the kind's remembered type. */
  typeId?: string
  overrides?: PdfMeasurementOverrides
  label?: string
  /**
   * Whether the run remembers its kind and type (default true). Create Similar runs pass false:
   * the remembered values stay untouched (the builder's Create Similar).
   */
  remember?: boolean
  /** Default `appMeasureTypeMemory`. */
  memory?: PdfMeasureTypeMemory
  /** Tool id; default `pdf-measure` or `pdf-measure-<kind>`. */
  id?: string
  /** A prepared start state (Continue from an end). */
  begin?: (context: PdfToolContext) => MeasureDimensionState | null
}

/** A Measure tool. */
export function createMeasureDimensionTool(
  options: MeasureDimensionToolOptions = {},
): PdfHostedTool<MeasureDimensionState> {
  const memory = options.memory ?? appMeasureTypeMemory
  const remember = options.remember ?? true
  const startKind = (): PdfDimensionMeasureKind =>
    options.kind ?? memory.lastDimensionKind() ?? 'measure-length'
  const typeFor = (document: PdfDocument) => (kind: PdfDimensionMeasureKind) =>
    measureToolTypeId(document, kind, memory)
  const label = options.kind
    ? `Measure ${PDF_DIMENSION_MEASURE_LABELS[options.kind].toLowerCase()}`
    : 'Measure'
  return withTraits(
    {
      id: options.id ?? (options.kind ? `pdf-${options.kind}` : PDF_MEASURE_TOOL_ID),
      kind: options.kind ?? 'measure-length',
      label,
      begin: (context) => {
        const prepared = options.begin?.(context)
        if (prepared) return prepared
        const kind = startKind()
        const typeId = isTypeOfKind(context.document, kind, options.typeId)
          ? options.typeId
          : typeFor(context.document)(kind)
        return initialMeasureDimensionState({
          kind,
          typeId,
          ...(options.overrides ? { overrides: options.overrides } : {}),
          ...(options.label !== undefined ? { label: options.label } : {}),
        })
      },
      reduce: (state, event, context) => {
        const step = reduceMeasureDimension(state, event, context, {
          typeFor: typeFor(context.document),
        })
        if (remember) {
          if (step.state.kind !== state.kind) memory.rememberDimensionKind(step.state.kind)
          if (step.commit?.length)
            memory.write(context.document.documentId, state.kind, state.typeId)
        }
        return step
      },
      preview: (state, context): PdfToolPreview | null => measureDimensionPreview(state, context),
      busy: measureDimensionBusy,
      steps: measureDimensionSteps,
      statusRow: (state, context) => measureDimensionStatusRow(state, context),
      typing: (state) =>
        state.kind === 'measure-length' && state.phase === 'second'
          ? { to: 'badge', chars: 'digits' }
          : null,
    } satisfies Omit<PdfHostedTool<MeasureDimensionState>, 'traits'>,
    PDF_DRAWING_TRAITS,
  )
}

/**
 * Continue from start or end of the Length string of markup `id` (the builder's Continue): a run
 * that ends after the string is continued. Null when it cannot be continued from that end.
 */
export function continueMeasureLengthTool(
  document: PdfDocument,
  id: string,
  end: 'start' | 'end',
  memory: PdfMeasureTypeMemory = appMeasureTypeMemory,
): PdfHostedTool<MeasureDimensionState> | null {
  const markup = document.records.markups.find((m) => m.id === id)
  if (markup?.kind !== 'measure-length') return null
  const start = {
    typeId: markup.typeId,
    overrides: markup.overrides,
    ...(markup.labelText !== undefined ? { label: markup.labelText } : {}),
  }
  if (!continueLengthState(document, id, end, start)) return null
  return createMeasureDimensionTool({
    kind: 'measure-length',
    id: `pdf-measure-length-continue`,
    remember: false,
    memory,
    begin: (context) => continueLengthState(context.document, id, end, start),
  })
}

/** One entry of the measure tools P3-o wires (menu, toolbar, keys). */
export interface PdfMeasureToolDescriptor {
  /** The tool id (an action id). */
  id: string
  /** The kind the tool starts in; null: the last Kind `DI` measured. */
  kind: PdfDimensionMeasureKind | null
  /** Menu and toolbar label. */
  label: string
  /** Its chord; only `DI` (plan, "Keys": the kinds are Measure menu entries without chords). */
  chord: string | null
  tool: PdfHostedTool<MeasureDimensionState>
}

/** `DI` and the five kinds, in the Measure menu's order. */
export const PDF_MEASURE_DIMENSION_TOOL_DESCRIPTORS: readonly PdfMeasureToolDescriptor[] =
  Object.freeze([
    {
      id: PDF_MEASURE_TOOL_ID,
      kind: null,
      label: 'Measure',
      chord: PDF_MEASURE_CHORD,
      tool: createMeasureDimensionTool(),
    },
    ...PDF_DIMENSION_MEASURE_KINDS.map(
      (kind): PdfMeasureToolDescriptor => ({
        id: `pdf-${kind}`,
        kind,
        label: PDF_DIMENSION_MEASURE_LABELS[kind],
        chord: null,
        tool: createMeasureDimensionTool({ kind }),
      }),
    ),
  ])

/**
 * ⇧ L, Dimension with text: Linear, run once; the app ends it after the first placement and opens
 * the new dimension's text with Replace on.
 */
export const PDF_MEASURE_TEXT_TOOL_ID = 'pdf-measure-text'
export const PDF_MEASURE_TEXT_TOOL: PdfHostedTool<MeasureDimensionState> =
  createMeasureDimensionTool({ kind: 'measure-length', id: PDF_MEASURE_TEXT_TOOL_ID })

export {
  angleFromLines,
  angleFromPoints,
  arcThroughPoints,
  lengthContinueEnds,
  lengthWitnesses,
  measureLengthString,
  type MeasurePick,
  PDF_MEASURE_DIMENSION_POLICY,
  type PlacedMeasureString,
} from './geometry'
export {
  measureDimensionGripEdit,
  measureDimensionGrips,
  type MeasureGrip,
  type MeasureGripKey,
} from './grips'
export {
  appMeasureTypeMemory,
  isDimensionMeasureKind,
  measureToolTypeId,
  memoryMeasureTypeMemory,
  PDF_MEASURE_TYPES_KEY,
  PDF_MEASURE_TYPES_VERSION,
  type PdfDimensionMeasureKind,
  type PdfMeasureTypeMemory,
  storageMeasureTypeMemory,
} from './measure-type-memory'
export {
  continueLengthState,
  initialMeasureDimensionState,
  MEASURE_DIMENSION_MESSAGES,
  MEASURE_KIND_FIELD,
  MEASURE_TYPE_FIELD,
  type MeasureDimensionState,
  measureDimensionDrafts,
  PDF_DIMENSION_MEASURE_KINDS,
  PDF_DIMENSION_MEASURE_LABELS,
  reduceMeasureDimension,
} from './tool'
