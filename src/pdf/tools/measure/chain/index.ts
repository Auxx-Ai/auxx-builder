/**
 * The chain measure tools of the PDF app (PDF-3 brief, P3-j): Linear (`LI`, the polylength kind;
 * renamed from Polylength by pdf-area-and-zones.md), Area (`DA`) and Perimeter (`DE`) as
 * `PdfHostedTool`s (`../../common`). `P3-o` starts them from the Measure menu, toolbar and keys and
 * hosts them with `usePdfToolHost` and `PdfToolOverlay`, as the shape tools.
 *
 * `createPdfChainMeasureTool(kind, options)` makes a tool for one run: Create Similar passes its
 * values (`seed`), a polylength's `+` passes `continueFrom`; `PDF_CHAIN_MEASURE_TOOLS` are the plain
 * tools with the app's type memory.
 */
import { Delete } from 'lucide-react'
import { arcToolPrompt } from '../../../../editor/sketch/arc-tool'
import type { PdfDisplayUnits } from '../../../app/format'
import { withTraits } from '../../../../shell/tools/hosted-tool-traits'
import {
  doneButton,
  dropButton,
  endButtons,
  finishButton,
  PDF_DRAWING_TRAITS,
  type PdfDraftButtons,
  type PdfHostedTool,
  type PdfToolStatusField,
  type PdfToolStatusRow,
} from '../../common'
import { BAND_JUSTIFICATION_ICONS } from '../../../measure/band-justification-icons'
import { isLoopKind, type PdfChainMeasureKind } from './chain-geometry'
import type { ChainDrawMode } from './chain-drawing'
import {
  pdfSketchPrompt,
  pdfSketchEndButtons,
  pdfSketchError,
  pdfSketchStatusFields,
  pdfSketchTakesModClick,
  pdfSketchTakesSpace,
  pdfSketchTypes,
  rememberSketchMode,
} from '../../../measure/sketch/sketch-session'
import { pdfSketchMoveSlots } from '../../../measure/sketch/sketch-grip-move'
import { pdfSketchTakesIssueTab } from '../../../measure/sketch/sketch-issues'
import { BAND_JUSTIFICATION_LABELS } from '../../../measure/label-options'
import {
  appChainSwitchMemory,
  appJustificationMemory,
  CHAIN_SWITCH_FIELD,
  JUSTIFICATION_FIELD,
  JUSTIFICATION_ORDER,
  beginChainMeasure,
  type ChainMeasureOptions,
  type ChainMeasureState,
  chainDrawOwnDraft,
  chainDrawSaveable,
  chainMeasureBusy,
  chainMeasurePreview,
  chainMeasureRoutePrompt,
  chainMeasureSteps,
  chainMeasureTakesLookAhead,
  chainMeasureTakesTab,
  MODE_FIELD,
  reduceChainMeasure,
} from './chain-measure'
import { detectSwitchField } from '../../detect'
import { followPage } from './line-follow'
import { appLinearDetectMemory, detectBeam } from './linear-detect'
import {
  appSketchOffsetMemory,
  withSketchOffsetMemory,
} from '../../../measure/sketch/offset-memory'
import {
  appMeasureTypeMemory,
  measureCategoriesStatusField,
  measureEdgeTagsStatusField,
  measureTypeStatusField,
} from './measure-tool-common'

export const PDF_CHAIN_MEASURE_KINDS = [
  'measure-polylength',
  'measure-area',
  'measure-perimeter',
] as const satisfies readonly PdfChainMeasureKind[]

export const PDF_CHAIN_MEASURE_LABELS: Readonly<Record<PdfChainMeasureKind, string>> =
  Object.freeze({
    'measure-polylength': 'Linear',
    'measure-area': 'Area',
    'measure-perimeter': 'Perimeter',
  })

/** The plan's key table. */
export const PDF_CHAIN_MEASURE_CHORDS: Readonly<Record<PdfChainMeasureKind, string>> =
  Object.freeze({
    'measure-polylength': 'LI',
    'measure-area': 'DA',
    'measure-perimeter': 'DE',
  })

/** The tool id of a kind (`pdf-measure-polylength`, …): an action id for `P3-o`. */
export const pdfChainMeasureToolId = (kind: PdfChainMeasureKind): string => `pdf-${kind}`

const MODE_LABELS: Record<ChainDrawMode, string> = {
  line: 'Line',
  arc: 'Arc',
  rectangle: 'Rectangle',
}

function prompt(state: ChainMeasureState): string {
  const draw = state.draw
  const started = draw.line.vertices.length > 0
  if (draw.mode === 'arc') return withStepKeys(state, arcToolPrompt(draw.arc))
  if (draw.mode === 'rectangle')
    return draw.rect.first
      ? 'Click the opposite corner. Type a width or height. Backspace removes the first corner.'
      : 'Click or drag from the first corner.'
  if (state.continuing)
    return withBandKeys(
      state,
      withStepKeys(state, 'Click the next point. Enter or double-click finishes.'),
    )
  if (state.kind === 'measure-polylength' && !state.chain)
    return withBandKeys(
      state,
      started ? withStepKeys(state, 'Click the end point.') : 'Click the first point.',
    )
  if (isLoopKind(state.kind))
    return started
      ? withStepKeys(
          state,
          'Click the next corner. Enter, double-click or the first point closes the outline.',
        )
      : 'Click the first corner.'
  return withBandKeys(
    state,
    started
      ? withStepKeys(state, 'Click the next point. Enter or double-click finishes.')
      : 'Click the first point.',
  )
}

/** A run with a placed point names the key that removes it. */
const withStepKeys = (state: ChainMeasureState, text: string): string => {
  const { line, arc } = state.draw
  // A continued Linear keeps the points it had (B7).
  const own = !state.continuing || line.vertices.length > state.continuing.before || !!arc.end
  return chainMeasureSteps(state).back && own ? `${text} Backspace removes the last point.` : text
}

/** A band's prompt names Space and Shift+Space (J4; B16: from the segment being drawn on). */
const withBandKeys = (state: ChainMeasureState, text: string): string =>
  state.band
    ? `${text} Space steps the justification from this segment on, Shift+Space flips the side.`
    : text

/** Detect's take: its Tab, click and ⌘/Ctrl-click first. */
const withRouteKeys = (state: ChainMeasureState, text: string): string => {
  const route = chainMeasureRoutePrompt(state)
  return route ? `${route} ${text}`.trim() : text
}

/** Short names of the Justification field and its values for the command line (CL11). */
const JUSTIFICATION_ALIASES: readonly string[] = ['just']
const JUSTIFICATION_OPTION_ALIASES: Readonly<Record<string, readonly string[]>> = {
  left: ['l'],
  center: ['c', 'ctr'],
  right: ['r'],
}

/** Linear's Justification (J3; B16): only while the run's type draws a band. */
const justificationField = (state: ChainMeasureState): PdfToolStatusField[] =>
  state.band
    ? [
        {
          kind: 'choice',
          field: JUSTIFICATION_FIELD,
          label: 'Justification',
          aliases: JUSTIFICATION_ALIASES,
          as: 'tabs',
          iconOnly: true,
          value: state.justification ?? 'center',
          options: JUSTIFICATION_ORDER.map((value) => ({
            value,
            label: BAND_JUSTIFICATION_LABELS[value],
            icon: BAND_JUSTIFICATION_ICONS[value],
            aliases: JUSTIFICATION_OPTION_ALIASES[value],
            tooltip: `${BAND_JUSTIFICATION_LABELS[value]}: ${
              value === 'center'
                ? 'the band centered on the path'
                : `the band’s ${value} face on the path`
            }`,
          })),
        },
      ]
    : []

/**
 * Remove last point: Backspace's `step-back` as a bar button, so it can be clicked and typed;
 * disabled while the run has nothing to give back.
 */
const stepBackButton = (state: ChainMeasureState): PdfToolStatusField => ({
  kind: 'button',
  field: STEP_BACK_FIELD,
  label: 'Remove last point',
  tooltip: 'Remove last point (Backspace)',
  icon: Delete,
  iconOnly: true,
  aliases: ['undo point', 'back', 'backspace'],
  command: { run: 'step-back' },
  ...(chainMeasureSteps(state).back ? {} : { disabledReason: 'No point placed yet' }),
})

/** The field name of Remove last point (a button: its click runs the `step-back` command). */
export const STEP_BACK_FIELD = 'chain.stepBack'

/** Linear's Chain switch (A13, the builder's wall Chain). */
const chainSwitch = (state: ChainMeasureState): PdfToolStatusField[] =>
  state.kind === 'measure-polylength' && !state.continuing
    ? [
        {
          kind: 'switch',
          field: CHAIN_SWITCH_FIELD,
          label: 'Chain',
          tooltip: 'On: one path until Enter. Off: every two clicks make one Linear',
          on: state.chain,
        },
      ]
    : []

/**
 * Detect's one switch: on every Linear, Area and Perimeter, in a session and on a Continue run
 * (DF12).
 */
const detectSwitch = (state: ChainMeasureState): PdfToolStatusField[] => [
  detectSwitchField(state.detection, !!state.band),
]

/**
 * What a run drawn click by click (plain Linear, a Continue run; not a sketch session) makes of the
 * bar's red and green buttons; null with no pick of its own (Cancel and Done). Finish ‹kind› once
 * Enter saves it, else Done, which ends the tool as Line's first point. A single-segment Linear's
 * first point (Chain off) is Discard corner, as Escape drops it; any other run's picks are Discard
 * points.
 */
export function chainDrawDraftButtons(state: ChainMeasureState): PdfDraftButtons | null {
  if (!chainDrawOwnDraft(state)) return null
  const name = PDF_CHAIN_MEASURE_LABELS[state.kind].toLowerCase()
  const single = state.kind === 'measure-polylength' && !state.chain && !state.continuing
  return {
    green: chainDrawSaveable(state) ? finishButton(name) : doneButton(name),
    red: dropButton(single ? 'corner' : 'points'),
  }
}

/**
 * The tool's amber action bar (S8): Condition, Categories and Edge tags first, then Linear's Chain
 * and Justification and the sketch session's fields, or a Continue run's Mode (Line, Arc,
 * Rectangle), then Justification; Cancel and Finish.
 */
export function chainMeasureStatusRow(
  state: ChainMeasureState,
  document: Parameters<typeof measureTypeStatusField>[0],
  paperUnits?: PdfDisplayUnits,
): PdfToolStatusRow {
  const label = PDF_CHAIN_MEASURE_LABELS[state.kind]
  if (state.sketch)
    return {
      label: 'Active measure tool',
      className: 'pdf-measure-tool-status',
      slot: 'after',
      title: label,
      keys: PDF_CHAIN_MEASURE_CHORDS[state.kind],
      prompt:
        state.goesOn?.next && !chainMeasureBusy(state)
          ? 'Tab goes on along the next wall or beam. Click takes another.'
          : state.detection.beam?.strip && !chainMeasureBusy(state)
            ? 'Click to take this beam between its columns, or drag along it to draw part of it.'
            : withRouteKeys(state, pdfSketchPrompt(state.sketch)),
      error: state.error || pdfSketchError(state.sketch) || null,
      row: {
        fields: [
          measureTypeStatusField(document, state.setup),
          ...measureCategoriesStatusField(document, state.setup),
          ...measureEdgeTagsStatusField(document, state.setup),
          ...chainSwitch(state),
          ...justificationField(state),
          ...detectSwitch(state),
          ...pdfSketchStatusFields(state.sketch, document, paperUnits),
        ],
      },
      // Save ‹item›, Close outline or Done; Discard points, Discard outlines or Cancel.
      ...pdfSketchEndButtons(state.sketch, {
        tool: label.toLowerCase(),
        item: label.toLowerCase(),
      }),
    }
  return {
    label: 'Active measure tool',
    className: 'pdf-measure-tool-status',
    slot: 'after',
    title: label,
    keys: PDF_CHAIN_MEASURE_CHORDS[state.kind],
    prompt: withRouteKeys(state, prompt(state)),
    error: state.error || null,
    row: {
      fields: [
        measureTypeStatusField(document, state.setup),
        ...measureCategoriesStatusField(document, state.setup),
        ...measureEdgeTagsStatusField(document, state.setup),
        {
          kind: 'choice',
          field: MODE_FIELD,
          label: 'Draw',
          as: 'buttons',
          value: state.draw.mode,
          options: (['line', 'arc', 'rectangle'] as const).map((mode) => ({
            value: mode,
            label: MODE_LABELS[mode],
            tooltip: mode === 'arc' ? 'Arc: end, then height (A)' : MODE_LABELS[mode],
            // A switches to Arc and back while drawing.
            ...(mode === 'arc' ? { barKey: 'A' } : {}),
          })),
        },
        ...chainSwitch(state),
        stepBackButton(state),
        ...justificationField(state),
        ...detectSwitch(state),
      ],
    },
    ...endButtons({ tool: label.toLowerCase(), draft: chainDrawDraftButtons(state) }),
  }
}

/** A chain measure tool for one run (`options`: type memory, Create Similar seed, Continue). */
export function createPdfChainMeasureTool(
  kind: PdfChainMeasureKind,
  options: ChainMeasureOptions = {},
): PdfHostedTool<ChainMeasureState> {
  const memory = options.memory === undefined ? appMeasureTypeMemory : options.memory
  const chainMemory = options.chainMemory === undefined ? appChainSwitchMemory : options.chainMemory
  const justificationMemory =
    options.justificationMemory === undefined ? appJustificationMemory : options.justificationMemory
  const detectMemory =
    options.detectMemory === undefined ? appLinearDetectMemory : options.detectMemory
  const offsetMemory =
    options.offsetMemory === undefined ? appSketchOffsetMemory : options.offsetMemory
  const detect = options.detect === undefined ? detectBeam : options.detect
  const follow = options.follow === undefined ? followPage : options.follow
  return withTraits(
    {
      id: pdfChainMeasureToolId(kind),
      kind,
      label: PDF_CHAIN_MEASURE_LABELS[kind],
      begin: (context) =>
        beginChainMeasure(kind, context, {
          ...options,
          memory,
          chainMemory,
          justificationMemory,
          detectMemory,
        }),
      reduce: (state, event, context) => {
        const step = withSketchOffsetMemory(
          offsetMemory,
          (held: ChainMeasureState) => held.sketch,
          (held, sketch) => ({ ...held, sketch }),
          state,
          (held) =>
            reduceChainMeasure(
              held,
              event,
              context,
              memory,
              chainMemory,
              justificationMemory,
              detectMemory,
              detect,
              follow,
            ),
        )
        rememberSketchMode(context, kind, event, step.state.sketch)
        return step
      },
      preview: (state, context) => chainMeasurePreview(state, context),
      busy: chainMeasureBusy,
      steps: chainMeasureSteps,
      statusRow: (state, context) =>
        chainMeasureStatusRow(state, context.document, context.paperUnits),
      typing: (state) =>
        !state.sketch || pdfSketchTypes(state.sketch) ? { to: 'badge', chars: 'digits' } : null,
      // Space: the sketch session's, else a Linear band's justification (J4).
      space: (state) => (state.sketch && pdfSketchTakesSpace(state.sketch)) || !!state.band,
      // ⌘/Ctrl click adds or removes a node in the run's sketch session, flips Add/Subtract for the
      // shape it closes, or takes Detect's look-ahead (DF13).
      modClick: (state) =>
        (!!state.sketch && pdfSketchTakesModClick(state.sketch)) ||
        chainMeasureTakesLookAhead(state),
      // Tab takes Detect's helper line while one shows (DF20, DF21); else it cycles the snaps.
      // After a refused Finish, Tab and ⇧Tab step its problems.
      tab: (state) =>
        chainMeasureTakesTab(state) || (!!state.sketch && pdfSketchTakesIssueTab(state.sketch)),
      shiftTab: (state) => !!state.sketch && pdfSketchTakesIssueTab(state.sketch),
      // While ⌘/Ctrl is held with a helper showing, the preview of what its click takes (DF39).
      modKey: () => true,
      // X, Y and the right-click while a clicked grip follows the pointer.
      ...pdfSketchMoveSlots((state: ChainMeasureState) => state.sketch),
    } satisfies Omit<PdfHostedTool<ChainMeasureState>, 'traits'>,
    PDF_DRAWING_TRAITS,
  )
}

/** The plain tools (the app's type memory, no seed). */
export const PDF_CHAIN_MEASURE_TOOLS: Readonly<
  Record<PdfChainMeasureKind, PdfHostedTool<ChainMeasureState>>
> = Object.freeze({
  'measure-polylength': createPdfChainMeasureTool('measure-polylength'),
  'measure-area': createPdfChainMeasureTool('measure-area'),
  'measure-perimeter': createPdfChainMeasureTool('measure-perimeter'),
})

export const isPdfChainMeasureKind = (kind: string): kind is PdfChainMeasureKind =>
  (PDF_CHAIN_MEASURE_KINDS as readonly string[]).includes(kind)

export {
  appChainSwitchMemory,
  appJustificationMemory,
  CHAIN_SWITCH_FIELD,
  JUSTIFICATION_FIELD,
  memoryJustifications,
  type PdfJustificationMemory,
  memoryChainSwitch,
  type PdfChainSwitchMemory,
  type ChainMeasureState,
  chainMeasureResult,
} from './chain-measure'
export type { PdfChainMeasureKind } from './chain-geometry'
export {
  chainContinueHandles,
  type PdfChainContinueHandle,
  measureChainGrips,
  measureChainGripEdit,
  type PdfMeasureVertexGrip,
} from './grips'
export * from './measure-tool-common'
