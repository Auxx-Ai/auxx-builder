/**
 * Count (`DC`) of the PDF app (PDF-3 brief, P3-j) as a `PdfHostedTool`, and the count's point grips
 * and point deletion. `P3-o` starts the tool from the Measure menu, toolbar and key and hosts it as
 * the other markup tools; `createPdfCountTool({ continueId })` continues a selected count, `seed`
 * carries Create Similar's values.
 *
 * Sized counts: a Rectangular condition adds the bar's Angle and Align to linework, kept for the
 * session (`appCountPlacementMemory`), and Space turns the next point by 90°. Every sized condition
 * has Detect from drawing, on by default and kept for the session; a size the condition lacks is
 * handed to the app (`withCountRequests`).
 */
import { withTraits } from '../../../../shell/tools/hosted-tool-traits'
import type { PdfDocument } from '../../../model/document'
import { PDF_COUNT_SYMBOLS, type PdfCountSymbol } from '../../../model/measurement'
import { formatDegrees, radToNormalizedDeg } from '../../../../units/angle'
import {
  dropButton,
  endButtons,
  greenButton,
  PDF_DRAWING_TRAITS,
  type PdfDraftButtons,
  type PdfHostedTool,
  type PdfToolStatusField,
  type PdfToolStatusRow,
} from '../../common'
import {
  appMeasureTypeMemory,
  measureCategoriesStatusField,
  measureTypeStatusField,
} from '../chain/measure-tool-common'
import { appCountPlacementMemory, detectCountFootprint } from './count-placement'
import {
  ALIGN_FIELD,
  ANGLE_FIELD,
  DETECT_FIELD,
  beginCount,
  type CountState,
  type CountToolOptions,
  countBusy,
  countDocumentUndone,
  countPreview,
  countSteps,
  reduceCount,
  runIsRectangular,
  runningCount,
  runSymbol,
  SYMBOL_FIELD,
} from './count-tool'

export const PDF_COUNT_TOOL_ID = 'pdf-measure-count'
export const PDF_COUNT_CHORD = 'DC'

const SYMBOL_LABELS: Record<PdfCountSymbol, string> = {
  circle: 'Circle',
  square: 'Square',
  check: 'Check',
  cross: 'Cross',
  triangle: 'Triangle',
  diamond: 'Diamond',
}

const pointsText = (n: number) => (n === 1 ? '1 point' : `${n} points`)

function prompt(state: CountState): string {
  const n = runningCount(state)
  const turn = runIsRectangular(state) ? ' Space turns it by 90°.' : ''
  const place = state.footprint ? 'Click the center of' : 'Click to place'
  if (!n && !state.continuing)
    return `${place} the first point.${turn} Click a count of this type to continue it.`
  // B10: the keys of the run; Backspace only while the run holds a point of its own.
  const keys = `Enter or double-click finishes;${countBusy(state) ? ' Backspace removes the last point;' : ''} ⇧ click starts a new count.`
  if (state.footprint) return `${pointsText(n)}. Click the center of the next point.${turn} ${keys}`
  return `${pointsText(n)}. Click to add a point; ${keys}`
}

/** A sized count's Detect; a Rectangular count's Angle and Align to linework (SC8). */
function placementFields(state: CountState): PdfToolStatusField[] {
  if (!state.footprint) return []
  const detect: PdfToolStatusField = {
    kind: 'switch',
    field: DETECT_FIELD,
    label: 'Detect',
    tooltip:
      'Click inside a circle or rectangle of the PDF to place the point on its center, at its angle',
    on: state.detect,
  }
  if (!runIsRectangular(state)) return [detect]
  return [
    detect,
    {
      kind: 'name',
      field: ANGLE_FIELD,
      label: 'Angle',
      value: formatDegrees(radToNormalizedDeg(state.angleRad)),
      short: true,
    },
    {
      kind: 'switch',
      field: ALIGN_FIELD,
      label: 'Align to linework',
      tooltip: 'Turn the footprint to the nearest line of the PDF (Space still turns it by 90°)',
      on: state.align,
    },
  ]
}

/**
 * What the run makes of the bar's red and green buttons: with points of its own, Save count (n)
 * (its Enter) and Discard points (unsaved, the tool stays); null with none (Cancel and Done), a
 * continued count's saved points too.
 */
export function countDraftButtons(state: CountState): PdfDraftButtons | null {
  if (!countBusy(state)) return null
  return { green: greenButton(`Save count (${runningCount(state)})`), red: dropButton('points') }
}

/** The bar: the running count in the prompt, Type and Symbol, the red and green buttons. */
export function countStatusRow(state: CountState, document: PdfDocument): PdfToolStatusRow {
  const symbol = runSymbol({ document }, state.setup)
  return {
    label: 'Active measure tool',
    className: 'pdf-measure-tool-status',
    slot: 'after',
    title: 'Count',
    keys: PDF_COUNT_CHORD,
    prompt: prompt(state),
    error: state.error || null,
    row: {
      fields: [
        measureTypeStatusField(document, state.setup),
        ...measureCategoriesStatusField(document, state.setup),
        {
          kind: 'choice',
          field: SYMBOL_FIELD,
          label: 'Symbol',
          // Picture tiles (Tier 1): `GR-D`'s count symbol drawings.
          as: 'gallery',
          value: symbol,
          options: PDF_COUNT_SYMBOLS.map((value) => ({
            value,
            label: SYMBOL_LABELS[value],
            tooltip: SYMBOL_LABELS[value],
            picture: `count-symbol/${value}`,
          })),
        },
        ...placementFields(state),
      ],
    },
    ...endButtons({ tool: 'count', draft: countDraftButtons(state) }),
  }
}

/** A Count tool for one run (`options`: type memory, Create Similar seed, a count to continue). */
export function createPdfCountTool(options: CountToolOptions = {}): PdfHostedTool<CountState> {
  const memory = options.memory === undefined ? appMeasureTypeMemory : options.memory
  const placement = options.placement === undefined ? appCountPlacementMemory : options.placement
  const detect = options.detect === undefined ? detectCountFootprint : options.detect
  return withTraits(
    {
      id: PDF_COUNT_TOOL_ID,
      kind: 'measure-count',
      label: 'Count',
      begin: (context) => beginCount(context, { ...options, memory, placement }),
      reduce: (state, event, context) =>
        reduceCount(state, event, context, memory, placement, detect),
      preview: countPreview,
      busy: (state) => countBusy(state) || !!state.continuing,
      // Space turns the next Rectangular point (SC8).
      space: runIsRectangular,
      steps: countSteps,
      documentUndone: countDocumentUndone,
      statusRow: (state, context) => countStatusRow(state, context.document),
    } satisfies Omit<PdfHostedTool<CountState>, 'traits'>,
    PDF_DRAWING_TRAITS,
  )
}

/** The plain tool (the app's type memory). */
export const PDF_COUNT_TOOL: PdfHostedTool<CountState> = createPdfCountTool()

export {
  alignedRotation,
  appCountPlacementMemory,
  countConditionChoice,
  countConditionMatching,
  countGripAlignment,
  countMismatchOf,
  detectCountFootprint,
  detectedRotation,
  footprintSizeText,
  lineworkAngleNear,
  memoryCountPlacement,
  nextCountRotation,
  type PdfCountDetect,
  type PdfCountDetection,
  type PdfCountDetectQuery,
  type PdfCountMismatch,
  type PdfCountPlacementMemory,
  type PdfCountPlacementValues,
  type PdfCountRequest,
  type PdfCountToolStep,
  snapToLineAngle,
  withCountRequests,
} from './count-placement'
export {
  ALIGN_FIELD,
  ANGLE_FIELD,
  CONTINUED_FLOOR_MESSAGE,
  COUNT_CONDITION_FIELD,
  DETECT_FIELD,
  MISMATCH_GONE_MESSAGE,
  type CountState,
  type CountToolOptions,
  countAt,
  finishCount,
  reduceCount,
} from './count-tool'
export {
  countGripEdit,
  countGrips,
  countTurnCenter,
  deleteCountPointsMutation,
  type PdfCountPointGrip,
  type PdfCountPointSelection,
  remainingCountPoints,
} from './grips'
