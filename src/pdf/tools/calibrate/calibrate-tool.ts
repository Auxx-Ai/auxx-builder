/**
 * Calibrate (`CA`, Measure › Calibrate): as the underlay's "Scale by two points". Two picks on one
 * page with snapping, the angle increment and a typed paper length, on the sketch engine's
 * two-point Line (the PDF line tool's reducer); the second pick ends the tool with a
 * `calibrate-points` request, and the app opens the Calibrate dialog for the real length. Points
 * closer than `PDF_MEASURE.minCalibrationPaperMm` are refused and the tool waits for another second
 * point.
 *
 * The bar (PDF-3 plan) also has the Scale list, drawn by the app beside the tool's own fields
 * (`extra` of the bar: the list needs the page's suggestions), and Apply to (the page picker's This
 * page, Selected pages, All pages, Pages "1-5, 8" or labels), which the tool holds: a scale chosen
 * from the list and the dialog after two picks both start from it.
 *
 * Snapping: every pick goes through `pagePointer` (`../common`), which samples the one PDF snap
 * provider (`src/pdf/snap`, P3-g): linework, markups and measurements.
 */
import { PDF_MEASURE } from '../../../config/pdf-policy'
import { withTraits } from '../../../shell/tools/hosted-tool-traits'
import type { ToolStatusRow } from '../../../shell/ui/tool-status-bar'
import { CALIBRATION_POINTS_TOO_CLOSE_MESSAGE, type PdfApplyTo } from '../../commands/calibrations'
import { pagesTargetLabel, pageTargetOf } from '../../commands/page-target'
import { SCALE_REGION_LOOK } from '../../measure/regions'
import { defaultLineEnds, defaultMarkupStyle, type PdfMarkupStyle } from '../../model/markup'
import {
  doneButton,
  dropButton,
  endButtons,
  PDF_DRAWING_TRAITS,
  type PdfDraftButtons,
  type PdfToolContext,
  type PdfToolEvent,
  paperBadges,
} from '../common'
import {
  beginChainShape,
  type ChainShapeState,
  chainShapeBusy,
  chainShapeEnterEnds,
  chainShapePreview,
  chainShapeSteps,
  reduceChainShape,
} from '../shapes/chain-shapes'
import type { PdfCalibrationTool, PdfCalibrationToolStep } from './requests'

export const PDF_CALIBRATE_TOOL_ID = 'pdf-calibrate'
export const PDF_CALIBRATE_CHORD = 'CA'

/** The rubber band of the calibration tools: the scale regions' dashed look. */
export function calibrationToolStyle(): PdfMarkupStyle {
  return {
    ...defaultMarkupStyle('line'),
    strokeColor: SCALE_REGION_LOOK.color,
    fillColor: null,
    opacity: SCALE_REGION_LOOK.opacity,
    lineWidthMm: SCALE_REGION_LOOK.lineWidthMm,
    linePattern: 'dashed',
  }
}

export type PdfCalibrateToolState = ChainShapeState & {
  /** Apply to of the bar (S1): where a scale from the list or the dialog goes. */
  applyTo: PdfApplyTo
  /**
   * The pages Selected pages names, when the Calibrate dialog handed its own on (`seedCalibrate`);
   * absent: the Pages panel's selection. A change of Apply to drops them.
   */
  selectedPageIds?: readonly string[]
}

/** Bar fields of the tool (`TypedInput.field`). */
export const CALIBRATE_APPLY_TO_FIELD = 'calibrate.applyTo'
export const CALIBRATE_PAGES_FIELD = 'calibrate.pages'

export function beginCalibrate(context: PdfToolContext): PdfCalibrateToolState {
  return {
    ...beginChainShape('line', context),
    style: calibrationToolStyle(),
    // Its look is fixed: not the Line tool's remembered ends.
    lineEnds: defaultLineEnds('line'),
    applyTo: { kind: 'this' },
  }
}

/**
 * Calibrate started from the Calibrate dialog's Two points: the run starts on the dialog's Apply to
 * (and the pages its Selected pages names), and its request hands them back.
 */
export function seedCalibrate(
  state: PdfCalibrateToolState,
  applyTo: PdfApplyTo,
  selectedPageIds: readonly string[] | null,
): PdfCalibrateToolState {
  return {
    ...state,
    applyTo: structuredClone(applyTo),
    ...(selectedPageIds ? { selectedPageIds: [...selectedPageIds] } : {}),
  }
}

/** The Apply to of a bar value (the page picker's kinds); a range keeps its typed pages. */
const applyToOf = (value: string, current: PdfApplyTo): PdfApplyTo => pageTargetOf(value, current)

export function reduceCalibrate(
  state: PdfCalibrateToolState,
  event: PdfToolEvent,
  context: PdfToolContext,
): PdfCalibrationToolStep<PdfCalibrateToolState> {
  if (event.type === 'typed') {
    // No style fields in this tool's bar: its look is fixed.
    if (event.input.field?.startsWith('style.')) return { state }
    if (event.input.field === CALIBRATE_APPLY_TO_FIELD) {
      const { selectedPageIds: _dropped, ...rest } = state
      return { state: { ...rest, applyTo: applyToOf(String(event.input.value), state.applyTo) } }
    }
    if (event.input.field === CALIBRATE_PAGES_FIELD) {
      const { selectedPageIds: _dropped, ...rest } = state
      return { state: { ...rest, applyTo: { kind: 'range', text: String(event.input.value) } } }
    }
  }
  // The first point alone has no step of its own: Enter is the bar's Done, unless a typed length
  // places the second point.
  if (event.type === 'enter' && chainShapeEnterEnds(state)) return { state, done: true }
  const chain = reduceChainShape(state, event, context)
  const step = {
    ...chain,
    state: {
      ...chain.state,
      applyTo: state.applyTo,
      ...(state.selectedPageIds ? { selectedPageIds: state.selectedPageIds } : {}),
    },
  }
  const draft = step.commit?.[0]
  if (!draft || draft.kind !== 'line') return step
  const { start: a, end: b } = draft.geometry
  if (Math.hypot(b.x - a.x, b.y - a.y) < PDF_MEASURE.minCalibrationPaperMm) {
    // Keep the first point: the user picks the second again.
    const message = CALIBRATION_POINTS_TOO_CLOSE_MESSAGE
    return { state: { ...state, error: message }, error: message }
  }
  return {
    state: step.state,
    done: true,
    request: {
      kind: 'calibrate-points',
      pageId: draft.pageId,
      a: { ...a },
      b: { ...b },
      applyTo: structuredClone(state.applyTo),
      ...(state.applyTo.kind === 'selected' && state.selectedPageIds
        ? { selectedPageIds: [...state.selectedPageIds] }
        : {}),
    },
  }
}

const PROMPTS = [
  'Click the first point of a known length.',
  'Click the second point. Then enter the real length. Backspace removes the first point.',
] as const

/**
 * The red and green buttons: with the first point, Done (the second point is the step) and Discard
 * corner, as the Line markup tool; else Cancel and Done.
 */
export const calibrateDraftButtons = (state: PdfCalibrateToolState): PdfDraftButtons | null =>
  chainShapeBusy(state) ? { green: doneButton('calibrate'), red: dropButton('corner') } : null

export function calibrateStatusRow(state: PdfCalibrateToolState): ToolStatusRow {
  return {
    label: 'Active measure tool',
    className: 'pdf-markup-tool-status',
    slot: 'after',
    title: 'Calibrate',
    keys: PDF_CALIBRATE_CHORD,
    prompt: PROMPTS[state.sketch.vertices.length > 0 ? 1 : 0],
    error: state.error || null,
    row: {
      fields: [
        {
          kind: 'choice',
          field: CALIBRATE_APPLY_TO_FIELD,
          label: 'Apply to',
          as: 'select',
          value: state.applyTo.kind,
          options: [
            {
              value: 'this',
              label: 'This page',
              tooltip: 'The page or region under the cursor',
            },
            {
              value: 'selected',
              label: 'Selected pages',
              tooltip: 'The pages selected in the Pages panel',
            },
            { value: 'all', label: 'All pages', tooltip: 'Every page of the PDF' },
            {
              value: 'range',
              label: 'Pages…',
              tooltip: 'The pages you type, by number or label, such as 1-5, 8 or A-101',
            },
            // The pages picked in the Calibrate dialog, kept until another choice replaces them.
            ...(state.applyTo.kind === 'picked'
              ? [
                  {
                    value: 'picked',
                    label: pagesTargetLabel(state.applyTo.pageIds.length),
                    tooltip: 'The pages picked in the Calibrate dialog',
                  },
                ]
              : []),
          ],
        },
        ...(state.applyTo.kind === 'range'
          ? [
              {
                kind: 'text' as const,
                field: CALIBRATE_PAGES_FIELD,
                label: 'Pages',
                name: 'Pages to apply to',
                title: 'Pages such as 1-5, 8 or A-101-A-105',
                value: state.applyTo.text,
              },
            ]
          : []),
      ],
    },
    ...endButtons({ tool: 'calibrate', draft: calibrateDraftButtons(state) }),
  }
}

/** The Calibrate tool. Host it with `withCalibrationRequests` (`./requests`). */
export const PDF_CALIBRATE_TOOL: PdfCalibrationTool<PdfCalibrateToolState> = withTraits(
  {
    id: PDF_CALIBRATE_TOOL_ID,
    kind: 'line',
    label: 'Calibrate',
    begin: beginCalibrate,
    reduce: reduceCalibrate,
    preview: (state, context) => paperBadges(chainShapePreview(state, context)),
    busy: chainShapeBusy,
    steps: chainShapeSteps,
    statusRow: (state) => calibrateStatusRow(state),
    typing: () => ({ to: 'badge', chars: 'digits' }),
  } satisfies Omit<PdfCalibrationTool<PdfCalibrateToolState>, 'traits'>,
  PDF_DRAWING_TRAITS,
)
