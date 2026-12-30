/**
 * The Snapshot tool: draws the region with the sketch engine's tools as Scale region does
 * (`../calibrate/scale-region-tool.ts`): Rectangle (default: two corners or a drag, typed width and
 * height) or Polygon (a Line chain closed on its first point, Enter or a double-click, typed length
 * and angle). The tool commits no markup itself. Its last step carries a `request` (the region) and
 * ends; the app cuts the region into a snapshot stamp with `snapshotStampDraft` and copies it to
 * the markup clipboard for Paste, as the calibration tools hand their requests to the Calibrate
 * dialog (`../calibrate/requests.ts`).
 *
 * WIRING for `P4-k`: host it as `withSnapshotRequests(PDF_SNAPSHOT_TOOL, (region) => …)`, where
 * the callback reads the source bytes (`session.fileBytes`), calls `snapshotStampDraft` with the
 * session as the asset port and writes the stamp to the markup clipboard. Key `G`.
 *
 * Snapping: every pick goes through `pagePointer` (`../common`) and the one PDF snap provider.
 */
import { clamp } from '../../../units/numbers'
import type { Point2 } from '../../../geometry/vec2'
import { withTraits } from '../../../shell/tools/hosted-tool-traits'
import type { ToolStatusRow } from '../../../shell/ui/tool-status-bar'
import { defaultMarkupStyle } from '../../model/markup'
import {
  outlineDraftButtons,
  outlineEnterEnds,
  regionOutlineOfDraft,
  SCALE_REGION_SHAPE_FIELD,
} from '../calibrate/scale-region-tool'
import {
  endButtons,
  PDF_DRAWING_TRAITS,
  type PdfHostedTool,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPreview,
  type PdfToolStep,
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
  chainShapePreview,
  chainShapeSteps,
  reduceChainShape,
} from '../shapes/chain-shapes'
import { rememberedToolMode } from '../tool-mode-memory'
import { SNAPSHOT_MESSAGES, type PdfSnapshotRegion } from './snapshot-pdf'

export const PDF_SNAPSHOT_CHORD = 'G'
/** The bar field that switches the drawing method (Scale region's, so R and P reach both). */
export const SNAPSHOT_SHAPE_FIELD = SCALE_REGION_SHAPE_FIELD

export type SnapshotShape = 'rectangle' | 'polygon'

export type SnapshotToolState =
  | { shape: 'rectangle'; inner: BoxShapeState }
  | { shape: 'polygon'; inner: ChainShapeState }

/** A step that may carry the region for the app. */
export interface SnapshotToolStep extends PdfToolStep<SnapshotToolState> {
  request?: PdfSnapshotRegion
}

export interface SnapshotTool extends PdfHostedTool<SnapshotToolState> {
  reduce(state: SnapshotToolState, event: PdfToolEvent, context: PdfToolContext): SnapshotToolStep
}

/**
 * The region of `outline` (page mm) on a page of `widthMm` × `heightMm`: its extent clipped to the
 * page, with the outline itself when it is not that rectangle (`polygon`); null when the clipped
 * extent has no area.
 */
export function snapshotRegion(
  page: { pageId: string; widthMm: number; heightMm: number },
  outline: readonly Point2[],
  polygon = false,
): PdfSnapshotRegion | null {
  if (!outline.length) return null
  const xs = outline.map((p) => p.x)
  const ys = outline.map((p) => p.y)
  const x0 = clamp(Math.min(...xs), 0, page.widthMm)
  const x1 = clamp(Math.max(...xs), 0, page.widthMm)
  const y0 = clamp(Math.min(...ys), 0, page.heightMm)
  const y1 = clamp(Math.max(...ys), 0, page.heightMm)
  if (!(x1 - x0 > 0) || !(y1 - y0 > 0)) return null
  return {
    pageId: page.pageId,
    x: x0,
    y: y0,
    widthMm: x1 - x0,
    heightMm: y1 - y0,
    ...(polygon ? { outline: outline.map((p) => ({ x: p.x, y: p.y })) } : {}),
  }
}

/** The dashed blue outline the region is drawn with, unfilled. */
const snapshotStyle = () => ({
  ...defaultMarkupStyle('rectangle'),
  strokeColor: '#0000ff',
  linePattern: 'dashed' as const,
  fillColor: null,
})

function beginInner(shape: SnapshotShape, context: PdfToolContext): SnapshotToolState {
  const style = snapshotStyle()
  return shape === 'rectangle'
    ? { shape, inner: { ...beginBoxShape('rectangle', context), style } }
    : { shape, inner: { ...beginChainShape('polygon', context), style } }
}

const SHAPES = ['rectangle', 'polygon'] as const

export const beginSnapshot = (context: PdfToolContext): SnapshotToolState =>
  beginInner(rememberedToolMode(context.toolModes, 'pdf-snapshot', SHAPES) ?? 'rectangle', context)

const withInner = (
  state: SnapshotToolState,
  inner: BoxShapeState | ChainShapeState,
  error?: string,
): SnapshotToolState =>
  ({
    shape: state.shape,
    inner: error === undefined ? inner : { ...inner, error },
  }) as SnapshotToolState

export function reduceSnapshot(
  state: SnapshotToolState,
  event: PdfToolEvent,
  context: PdfToolContext,
): SnapshotToolStep {
  if (event.type === 'typed') {
    if (event.input.field === SNAPSHOT_SHAPE_FIELD) {
      const shape = event.input.value
      if ((shape === 'rectangle' || shape === 'polygon') && shape !== state.shape) {
        context.toolModes?.set('pdf-snapshot', shape)
        return { state: beginInner(shape, context) }
      }
      return { state }
    }
    if (event.input.field?.startsWith('style.')) return { state }
  }
  // Nothing drawn: Enter is the bar's Done.
  if (event.type === 'enter' && outlineEnterEnds(state)) return { state, done: true }
  const step =
    state.shape === 'rectangle'
      ? reduceBoxShape(state.inner, event, context)
      : reduceChainShape(state.inner, event, context)
  const draft = step.commit?.[0]
  const { commit: _drawn, ...rest } = step
  const next = withInner(state, step.state)
  if (!draft) return { ...rest, state: next }
  const outline = regionOutlineOfDraft(draft)
  const page = context.document.pages.find((each) => each.id === draft.pageId)
  const region =
    outline && page
      ? snapshotRegion(
          { pageId: page.id, widthMm: page.widthMm, heightMm: page.heightMm },
          outline,
          state.shape === 'polygon',
        )
      : null
  if (!region)
    return {
      state: withInner(state, step.state, SNAPSHOT_MESSAGES.empty),
      error: SNAPSHOT_MESSAGES.empty,
    }
  // The region is the item (Repeat).
  return { state: next, done: true, saved: true, request: region }
}

export function snapshotPreview(
  state: SnapshotToolState,
  context: PdfToolContext,
): PdfToolPreview | null {
  return state.shape === 'rectangle'
    ? boxShapePreview(state.inner)
    : chainShapePreview(state.inner, context)
}

export const snapshotBusy = (state: SnapshotToolState): boolean =>
  state.shape === 'rectangle' ? boxShapeBusy(state.inner) : chainShapeBusy(state.inner)

const PROMPTS: Record<SnapshotShape, readonly [string, string]> = {
  rectangle: [
    'Drag a region of the page, or click its first corner.',
    'Click the opposite corner. Type a width or height. Backspace removes the first corner.',
  ],
  polygon: [
    'Click the first corner of the region.',
    'Click the next corner. Enter, double-click or the first point closes the region. Backspace removes the last point.',
  ],
}

export function snapshotStatusRow(state: SnapshotToolState): ToolStatusRow {
  return {
    label: 'Snapshot tool',
    className: 'pdf-tool-status pdf-snapshot-tool-status',
    slot: 'after',
    title: 'Snapshot',
    keys: PDF_SNAPSHOT_CHORD,
    prompt: PROMPTS[state.shape][snapshotBusy(state) ? 1 : 0],
    error: state.inner.error || null,
    row: {
      fields: [
        {
          kind: 'choice',
          field: SNAPSHOT_SHAPE_FIELD,
          label: 'Snapshot shape',
          as: 'buttons',
          value: state.shape,
          options: [
            {
              value: 'rectangle',
              label: 'Rectangle',
              tooltip: 'Take a rectangle of the page',
              barKey: 'R',
            },
            {
              value: 'polygon',
              label: 'Polygon',
              tooltip: 'Take a region drawn corner by corner',
              barKey: 'P',
            },
          ],
        },
      ],
    },
    ...endButtons({ tool: 'snapshot', draft: outlineDraftButtons(state, 'snapshot') }),
  } as ToolStatusRow
}

export const PDF_SNAPSHOT_TOOL: SnapshotTool = withTraits(
  {
    id: 'pdf-snapshot',
    kind: 'stamp',
    label: 'Snapshot',
    begin: beginSnapshot,
    reduce: reduceSnapshot,
    preview: snapshotPreview,
    busy: snapshotBusy,
    // The polygon's points; the rectangle's first corner.
    steps: (state: SnapshotToolState) =>
      state.shape === 'polygon' ? chainShapeSteps(state.inner) : boxShapeSteps(state.inner),
    statusRow: snapshotStatusRow,
    typing: () => ({ to: 'badge' as const, chars: 'digits' as const }),
  },
  PDF_DRAWING_TRAITS,
)

/**
 * The tool as the host runs it: every step's region goes to `onRequest` (the app cuts the
 * snapshot and copies it), the rest is unchanged.
 */
export function withSnapshotRequests(
  tool: SnapshotTool,
  onRequest: (region: PdfSnapshotRegion) => void,
): PdfHostedTool<SnapshotToolState> {
  return {
    ...tool,
    reduce: (state, event, context) => {
      const step = tool.reduce(state, event, context)
      if (step.request) onRequest(step.request)
      return step
    },
  }
}
