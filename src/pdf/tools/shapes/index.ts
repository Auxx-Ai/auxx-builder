/**
 * The shape tools of the PDF app (PDF-2 brief, P2-h): pen, highlighter, line, arrow, polyline,
 * polygon, cloud, rectangle and ellipse as `PdfHostedTool`s (`../common`). `P2-m` starts them from
 * the Markup menu, toolbar and keys and hosts them with `usePdfToolHost` and `PdfToolOverlay`.
 * Polygon draws in the PDF sketch session (`./polygon-sketch.ts`); the others on the sketch
 * engine's tools.
 */
import { isTouchPointer } from '../../../ui/lib/pointer-kind'
import { arcToolPrompt } from '../../../editor/sketch/arc-tool'
import { withTraits } from '../../../shell/tools/hosted-tool-traits'
import type { PdfMarkupKind } from '../../model/markup'
import { lineEndSizeMm } from '../../markups/geometry/line-ends'
import {
  doneButton,
  dropButton,
  endButtons,
  finishButton,
  NO_TOOL_STEPS,
  PDF_DRAWING_TRAITS,
  type PdfDraftButtons,
  type PdfHostedTool,
  type PdfToolContext,
  type PdfToolStatusField,
  type PdfToolStatusRow,
  lineEndStatusFields,
  styleStatusFields,
  toolStyleOptions,
} from '../common'
import {
  type BoxShapeKind,
  type BoxShapeState,
  beginBoxShape,
  boxShapeBusy,
  boxShapePreview,
  reduceBoxShape,
} from './box-shapes'
import {
  beginChainShape,
  arcKind,
  CHAIN_FIELD,
  CLOUD_MINIMUM_MESSAGE,
  type ChainShapeKind,
  type ChainShapeState,
  chainShapeBusy,
  chainShapeEnterEnds,
  chainShapePointCount,
  chainShapePreview,
  chainShapeSteps,
  reduceChainShape,
  SHAPE_DRAW_FIELD,
} from './chain-shapes'
import {
  beginDetectedChainShape,
  chainShapeDetectPrompt,
  chainShapeTakesModClick,
  chainShapeTakesTab,
  detectedChainShapePreview,
  isDetectedChainShapeKind,
  reduceDetectedChainShape,
} from './chain-shapes-detect'
import { detectSwitchField } from '../detect'
import { createPolygonSketchTool, type PolygonSketchState } from './polygon-sketch'
import {
  beginFreehand,
  type FreehandKind,
  type FreehandState,
  freehandBusy,
  freehandPreview,
  freehandSmoothingField,
  reduceFreehand,
} from './freehand'

export type PdfShapeKind = ChainShapeKind | BoxShapeKind | FreehandKind
export type PdfShapeToolState = ChainShapeState | BoxShapeState | FreehandState | PolygonSketchState

/** The shape kinds in toolbar order (the brief's Markup group, text tools aside). */
export const PDF_SHAPE_KINDS = [
  'pen',
  'highlighter',
  'cloud',
  'line',
  'arrow',
  'polyline',
  'polygon',
  'rectangle',
  'ellipse',
] as const satisfies readonly PdfShapeKind[]

const LABELS: Record<PdfShapeKind, string> = {
  pen: 'Pen',
  highlighter: 'Highlighter pen',
  line: 'Line',
  arrow: 'Arrow',
  polyline: 'Polyline',
  polygon: 'Polygon',
  cloud: 'Cloud',
  rectangle: 'Rectangle',
  ellipse: 'Ellipse',
}

/** The brief's key table: the two-letter chord of each tool. */
export const PDF_SHAPE_CHORDS: Readonly<Record<PdfShapeKind, string>> = Object.freeze({
  pen: 'MF',
  highlighter: 'MH',
  line: 'ML',
  arrow: 'MA',
  polyline: 'MN',
  polygon: 'MG',
  cloud: 'MC',
  rectangle: 'MR',
  ellipse: 'ME',
})

const PROMPTS = {
  twoPoint: [
    'Click the start point.',
    'Click the end point. Type a length or angle. Backspace removes the start point.',
  ],
  chained: [
    'Click the start point.',
    'Click the end point. Enter or double-click ends the chain. Backspace removes the start point.',
  ],
  open: [
    'Click the first point.',
    'Click the next point. Enter or double-click finishes. Backspace removes the last point.',
  ],
  closed: [
    'Click the first point.',
    'Click the next point. Enter, double-click or the first point closes the shape. Backspace removes the last point.',
  ],
  /** The first drag draws the box (`./drag-box-cloud.ts`). */
  cloud: [
    'Drag a box, or click the first point.',
    'Click the next point. Enter, double-click or the first point closes the shape. Backspace removes the last point.',
  ],
  /** No keyboard to name on a touch screen. */
  touchCloud: ['Drag a box, or click the first point.', 'Click the next point.'],
  box: [
    'Click or drag from the first corner.',
    'Click the opposite corner. Type a width or height.',
  ],
  freehand: ['Drag to draw. Enter finishes the markup.', 'Drag to add a stroke. Enter finishes.'],
} as const

const isChain = (state: PdfShapeToolState): state is ChainShapeState =>
  'sketch' in state && 'tool' in state.sketch && state.sketch.tool === 'chain'
const isBox = (state: PdfShapeToolState): state is BoxShapeState =>
  'sketch' in state && 'tool' in state.sketch && state.sketch.tool === 'rectangle'

/** A polyline of one point: its Finish is refused. */
export const POLYLINE_MINIMUM_MESSAGE = 'Click at least two points.'

/**
 * What the shape's draft makes of the bar's red and green buttons; null with nothing unfinished
 * (Cancel and Done). Rectangle, Ellipse, Line and Arrow save on their second point, so their green
 * stays Done and the red drops the first corner. Polyline and Cloud finish their points (refused
 * below the kind's minimum); Pen and Highlighter their strokes.
 */
export function shapeDraftButtons(state: PdfShapeToolState): PdfDraftButtons | null {
  const name = LABELS[state.kind].toLowerCase()
  if (isBox(state))
    return state.sketch.first ? { green: doneButton(name), red: dropButton('corner') } : null
  if (isChain(state)) {
    if (!chainShapeBusy(state)) return null
    // A chained line's Enter ends the chain and the tool stays: the green says so (TF5).
    if (state.kind === 'line' && state.chain)
      return { green: finishButton(name), red: dropButton('corner') }
    if (state.kind === 'line' || state.kind === 'arrow')
      return { green: doneButton(name), red: dropButton('corner') }
    const points = chainShapePointCount(state)
    const refused =
      state.kind === 'cloud'
        ? points < 3
          ? CLOUD_MINIMUM_MESSAGE
          : undefined
        : points < 2
          ? POLYLINE_MINIMUM_MESSAGE
          : undefined
    return { green: finishButton(name, refused), red: dropButton('points') }
  }
  return freehandBusy(state as FreehandState)
    ? { green: finishButton('strokes'), red: dropButton('points') }
    : null
}

function prompt(state: PdfShapeToolState): string {
  if (isChain(state) && state.arc) return arcToolPrompt(state.arc)
  if (isChain(state)) {
    const step = state.sketch.vertices.length > 0 ? 1 : 0
    const set =
      state.kind === 'line' && state.chain
        ? PROMPTS.chained
        : state.kind === 'line' || state.kind === 'arrow'
          ? PROMPTS.twoPoint
          : state.kind === 'polyline'
            ? PROMPTS.open
            : state.kind === 'cloud'
              ? isTouchPointer()
                ? PROMPTS.touchCloud
                : PROMPTS.cloud
              : PROMPTS.closed
    // Detect's take first, as a Linear's (DF19).
    const detect = chainShapeDetectPrompt(state)
    return detect ? `${detect} ${set[step]}` : set[step]
  }
  if (isBox(state)) return PROMPTS.box[state.sketch.first ? 1 : 0]
  return PROMPTS.freehand[(state as FreehandState).strokes.length ? 1 : 0]
}

/**
 * The tool's amber action bar: prompt, the red and green buttons (`shapeDraftButtons`), Chain
 * (Line), Detect (Polyline, Cloud), the style and line ends. Detect's switch needs the page's linework (`context.snapContent`): a detail
 * board, which runs these tools with none, has nothing to follow.
 */
export function shapeStatusRow(
  state: PdfShapeToolState,
  context?: Pick<PdfToolContext, 'snapContent'>,
): PdfToolStatusRow {
  const kind = state.kind
  const detect: PdfToolStatusField[] =
    isChain(state) && isDetectedChainShapeKind(state.kind) && context?.snapContent
      ? [detectSwitchField(state.detection)]
      : []
  const chain: PdfToolStatusField[] =
    isChain(state) && kind === 'line'
      ? [
          {
            kind: 'toggle',
            field: CHAIN_FIELD,
            label: 'Chain',
            tooltip: 'Chain: each line starts at the end of the last one',
            on: state.chain,
          },
        ]
      : isChain(state) && arcKind(state.kind)
        ? [
            {
              kind: 'choice',
              field: SHAPE_DRAW_FIELD,
              label: 'Draw',
              as: 'buttons',
              value: state.arc ? 'arc' : 'line',
              options: [
                { value: 'line', label: 'Line', tooltip: 'Line' },
                // A switches to Arc and back while drawing.
                { value: 'arc', label: 'Arc', tooltip: 'Arc: end, then height (A)', barKey: 'A' },
              ],
            },
          ]
        : []
  const freehand = kind === 'pen' || kind === 'highlighter'
  return {
    label: 'Active markup tool',
    className: 'pdf-markup-tool-status',
    slot: 'after',
    title: LABELS[kind],
    keys: PDF_SHAPE_CHORDS[kind],
    prompt: prompt(state),
    error: state.error || null,
    row: {
      fields: [
        ...chain,
        ...detect,
        ...styleStatusFields(state.style, toolStyleOptions(kind)),
        // Start and End, as a selected line's. Each with its size (ES3).
        ...(isChain(state) && state.lineEnds
          ? lineEndStatusFields(
              state.lineEnds,
              state.endSizesMm ?? [null, null],
              lineEndSizeMm(state.style.lineWidthMm),
            )
          : []),
        // The Smoothing slider.
        ...(freehand ? [freehandSmoothingField(state as FreehandState)] : []),
      ],
    },
    ...endButtons({ tool: LABELS[kind].toLowerCase(), draft: shapeDraftButtons(state) }),
  }
}

function shapeTool(kind: PdfShapeKind): PdfHostedTool<PdfShapeToolState> {
  // Polygon is a sketch session of its own (S7), not the chain reducer.
  if (kind === 'polygon')
    return createPolygonSketchTool() as unknown as PdfHostedTool<PdfShapeToolState>
  const begin = (context: PdfToolContext): PdfShapeToolState =>
    kind === 'pen' || kind === 'highlighter'
      ? beginFreehand(kind, context)
      : kind === 'rectangle' || kind === 'ellipse'
        ? beginBoxShape(kind, context)
        : kind === 'polyline' || kind === 'cloud'
          ? beginDetectedChainShape(kind, context)
          : beginChainShape(kind, context)
  // Detect (DF33); Line and Arrow stay out of it (DF38), with no key of its at all.
  const detected = kind === 'polyline' || kind === 'cloud'
  return withTraits(
    {
      id: `pdf-${kind}`,
      kind: kind as PdfMarkupKind,
      label: LABELS[kind],
      // Coalesced pointer samples for the freehand strokes only.
      ...(kind === 'pen' || kind === 'highlighter' ? { wantsTrail: true } : {}),
      begin,
      reduce: (state, event, context) => {
        // Enter where the green button reads Done ends the tool (TF4, TF5); Rectangle, Ellipse,
        // Pen and Highlighter decide it in their reducers, which no other tool shares.
        if (event.type === 'enter' && isChain(state) && chainShapeEnterEnds(state))
          return { state, done: true }
        if (isChain(state))
          return detected
            ? reduceDetectedChainShape(state, event, context)
            : reduceChainShape(state, event, context)
        if (isBox(state)) return reduceBoxShape(state, event, context)
        return reduceFreehand(state as FreehandState, event, context)
      },
      preview: (state, context) => {
        if (isChain(state))
          return detected
            ? detectedChainShapePreview(state, context)
            : chainShapePreview(state, context)
        if (isBox(state)) return boxShapePreview(state)
        return freehandPreview(state as FreehandState)
      },
      busy: (state) => {
        if (isChain(state)) return chainShapeBusy(state)
        if (isBox(state)) return boxShapeBusy(state)
        return freehandBusy(state as FreehandState)
      },
      steps: (state) => (isChain(state) ? chainShapeSteps(state) : NO_TOOL_STEPS),
      statusRow: (state, context) => shapeStatusRow(state, context),
      typing: (state) => (isChain(state) || isBox(state) ? { to: 'badge', chars: 'digits' } : null),
      ...(detected
        ? {
            // Tab takes Detect's helper line while one shows (DF20, DF21); else it cycles the snaps.
            tab: (state: PdfShapeToolState) => isChain(state) && chainShapeTakesTab(state),
            // ⌘/Ctrl-click takes it on to the end (DF22), and the key held previews that (DF39).
            modClick: (state: PdfShapeToolState) =>
              isChain(state) && chainShapeTakesModClick(state),
            modKey: () => true,
          }
        : {}),
    } satisfies Omit<PdfHostedTool<PdfShapeToolState>, 'traits'>,
    PDF_DRAWING_TRAITS,
  )
}

/** Every shape tool by kind. */
export const PDF_SHAPE_TOOLS: Readonly<Record<PdfShapeKind, PdfHostedTool<PdfShapeToolState>>> =
  Object.freeze(
    Object.fromEntries(PDF_SHAPE_KINDS.map((kind) => [kind, shapeTool(kind)])) as Record<
      PdfShapeKind,
      PdfHostedTool<PdfShapeToolState>
    >,
  )

export const isPdfShapeKind = (kind: string): kind is PdfShapeKind =>
  (PDF_SHAPE_KINDS as readonly string[]).includes(kind)

export { type BoxShapeState, boxShapeDraft } from './box-shapes'
export { type PolygonSketchState, PDF_POLYGON_TOOL_ID } from './polygon-sketch'
export { type ChainShapeState, chainShapeDraft } from './chain-shapes'
export {
  FREEHAND_SMOOTHING_FIELD,
  type FreehandState,
  finishedStroke,
  freehandDraft,
} from './freehand'
