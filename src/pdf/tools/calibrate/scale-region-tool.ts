/**
 * Scale region (`SR`, Measure › Scale region): draws a region's outline with the sketch engine's
 * tools as the PDF shape tools do: Rectangle (default: two corners or a drag, typed width and
 * height) or Polygon (a Line chain closed on its first point, Enter or a double-click, typed length
 * and angle). The finished outline is checked at once: one that crosses itself or overlaps another
 * region of its page is refused with the message ("Scale regions cannot overlap.") and nothing is
 * added; the tool stays for another try. Otherwise the tool ends with a `scale-region` request
 * named "Region N" (unique on the page), and the app opens the Calibrate dialog for it.
 *
 * Snapping: every pick goes through `pagePointer` (`../common`) and the one PDF snap provider.
 */
import type { Point2 } from '../../../geometry/vec2'
import { withTraits } from '../../../shell/tools/hosted-tool-traits'
import type { ToolStatusRow } from '../../../shell/ui/tool-status-bar'
import { boxCorners } from '../../markups/geometry/box'
import { nextScaleRegionName, regionPlacementRefusal } from '../../measure/regions'
import type { PdfMarkupDraft, PdfToolContext, PdfToolEvent, PdfToolPreview } from '../common'
import {
  doneButton,
  dropButton,
  endButtons,
  greenButton,
  PDF_DRAWING_TRAITS,
  type PdfDraftButtons,
  paperBadges,
} from '../common'
import {
  type BoxShapeState,
  beginBoxShape,
  boxShapeBusy,
  boxShapeSteps,
  boxShapePreview,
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
import { rememberedToolMode } from '../tool-mode-memory'
import { calibrationToolStyle } from './calibrate-tool'
import type { PdfCalibrationTool, PdfCalibrationToolStep } from './requests'

export const PDF_SCALE_REGION_TOOL_ID = 'pdf-scale-region'
export const PDF_SCALE_REGION_CHORD = 'SR'
/** The bar field that switches the drawing method. */
export const SCALE_REGION_SHAPE_FIELD = 'region.shape'

export type ScaleRegionShape = 'rectangle' | 'polygon'

export type PdfScaleRegionToolState =
  | { shape: 'rectangle'; inner: BoxShapeState }
  | { shape: 'polygon'; inner: ChainShapeState }

function beginInner(shape: ScaleRegionShape, context: PdfToolContext): PdfScaleRegionToolState {
  const style = { ...calibrationToolStyle(), fillColor: null }
  return shape === 'rectangle'
    ? { shape, inner: { ...beginBoxShape('rectangle', context), style } }
    : { shape, inner: { ...beginChainShape('polygon', context), style } }
}

const SHAPES = ['rectangle', 'polygon'] as const

export function beginScaleRegion(context: PdfToolContext): PdfScaleRegionToolState {
  const shape = rememberedToolMode(context.toolModes, PDF_SCALE_REGION_TOOL_ID, SHAPES)
  return beginInner(shape ?? 'rectangle', context)
}

/** The outline of a drawn rectangle or polygon draft, page mm; null for any other kind. */
export function regionOutlineOfDraft(draft: PdfMarkupDraft): Point2[] | null {
  if (draft.kind === 'rectangle') return boxCorners(draft.geometry.box).map((p) => ({ ...p }))
  if (draft.kind === 'polygon') return draft.geometry.points.map((p) => ({ ...p }))
  return null
}

const withInner = (
  state: PdfScaleRegionToolState,
  inner: BoxShapeState | ChainShapeState,
  error?: string,
): PdfScaleRegionToolState =>
  ({
    shape: state.shape,
    inner: error === undefined ? inner : { ...inner, error },
  }) as PdfScaleRegionToolState

/** A tool drawing an outline as a box (Rectangle, Ellipse) or a Polygon: Scale region, Snapshot, Link. */
export type PdfOutlineToolState =
  | { shape: 'rectangle' | 'ellipse'; inner: BoxShapeState }
  | { shape: 'polygon'; inner: ChainShapeState }

/**
 * The red and green buttons of an outline's draft; null with nothing drawn (Cancel and Done). A
 * Polygon's points: Close outline (refused below three points) and Discard points. A box's first
 * corner: Done (the box is taken on its second corner) and Drop corner. `tool` names the tool in
 * lower case.
 */
export function outlineDraftButtons(
  state: PdfOutlineToolState,
  tool: string,
): PdfDraftButtons | null {
  if (state.shape === 'polygon') {
    if (!chainShapeBusy(state.inner)) return null
    const refused = chainShapePointCount(state.inner) < 3
    return {
      green: greenButton(
        'Close outline',
        refused ? { disabledReason: POLYGON_MINIMUM_MESSAGE } : {},
      ),
      red: dropButton('points'),
    }
  }
  return boxShapeBusy(state.inner) ? { green: doneButton(tool), red: dropButton('corner') } : null
}

/**
 * Whether Enter is the bar's Done now and ends the tool (TF5): a Polygon with no point. A box
 * shape's reducer ends on Enter itself when no typed size places the box.
 */
export const outlineEnterEnds = (state: PdfOutlineToolState): boolean =>
  state.shape === 'polygon' && !chainShapeBusy(state.inner)

export function reduceScaleRegion(
  state: PdfScaleRegionToolState,
  event: PdfToolEvent,
  context: PdfToolContext,
): PdfCalibrationToolStep<PdfScaleRegionToolState> {
  if (event.type === 'typed') {
    if (event.input.field === SCALE_REGION_SHAPE_FIELD) {
      const shape = event.input.value
      if ((shape === 'rectangle' || shape === 'polygon') && shape !== state.shape) {
        context.toolModes?.set(PDF_SCALE_REGION_TOOL_ID, shape)
        return { state: beginInner(shape, context) }
      }
      return { state }
    }
    if (event.input.field?.startsWith('style.')) return { state }
  }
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
  if (!outline) return { ...rest, state: next }
  const refusal = regionPlacementRefusal(context.document, draft.pageId, outline)
  if (refusal) return { state: withInner(state, step.state, refusal), error: refusal }
  return {
    state: next,
    done: true,
    // The region is the item (Repeat).
    saved: true,
    request: {
      kind: 'scale-region',
      pageId: draft.pageId,
      outline,
      name: nextScaleRegionName(context.document, draft.pageId),
    },
  }
}

export function scaleRegionPreview(
  state: PdfScaleRegionToolState,
  context: PdfToolContext,
): PdfToolPreview | null {
  return paperBadges(
    state.shape === 'rectangle'
      ? boxShapePreview(state.inner)
      : chainShapePreview(state.inner, context),
  )
}

export const scaleRegionBusy = (state: PdfScaleRegionToolState): boolean =>
  state.shape === 'rectangle' ? boxShapeBusy(state.inner) : chainShapeBusy(state.inner)

const PROMPTS: Record<ScaleRegionShape, readonly [string, string]> = {
  rectangle: [
    'Click or drag from the first corner of the region.',
    'Click the opposite corner. Type a width or height. Backspace removes the first corner.',
  ],
  polygon: [
    'Click the first corner of the region.',
    'Click the next corner. Enter, double-click or the first point closes the region. Backspace removes the last point.',
  ],
}

export function scaleRegionStatusRow(state: PdfScaleRegionToolState): ToolStatusRow {
  const started = scaleRegionBusy(state)
  return {
    label: 'Active measure tool',
    className: 'pdf-markup-tool-status',
    slot: 'after',
    title: 'Scale region',
    keys: PDF_SCALE_REGION_CHORD,
    prompt: PROMPTS[state.shape][started ? 1 : 0],
    error: state.inner.error || null,
    row: {
      fields: [
        {
          kind: 'choice',
          field: SCALE_REGION_SHAPE_FIELD,
          label: 'Region shape',
          as: 'buttons',
          value: state.shape,
          options: [
            {
              value: 'rectangle',
              label: 'Rectangle',
              tooltip: 'Draw the region as a rectangle',
              barKey: 'R',
            },
            {
              value: 'polygon',
              label: 'Polygon',
              tooltip: 'Draw the region corner by corner',
              barKey: 'P',
            },
          ],
        },
      ],
    },
    ...endButtons({ tool: 'scale region', draft: outlineDraftButtons(state, 'scale region') }),
  } as ToolStatusRow
}

/** The Scale region tool. Host it with `withCalibrationRequests` (`./requests`). */
export const PDF_SCALE_REGION_TOOL: PdfCalibrationTool<PdfScaleRegionToolState> = withTraits(
  {
    id: PDF_SCALE_REGION_TOOL_ID,
    kind: 'polygon',
    label: 'Scale region',
    begin: beginScaleRegion,
    reduce: reduceScaleRegion,
    preview: scaleRegionPreview,
    busy: scaleRegionBusy,
    // The polygon's points; the rectangle's first corner.
    steps: (state) =>
      state.shape === 'polygon' ? chainShapeSteps(state.inner) : boxShapeSteps(state.inner),
    statusRow: (state) => scaleRegionStatusRow(state),
    typing: () => ({ to: 'badge', chars: 'digits' }),
  } satisfies Omit<PdfCalibrationTool<PdfScaleRegionToolState>, 'traits'>,
  PDF_DRAWING_TRAITS,
)
