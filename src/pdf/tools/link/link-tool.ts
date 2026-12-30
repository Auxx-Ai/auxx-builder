/**
 * The Link tool (`HL`, Markup › Links › Hyperlink; PDF-5 plan; P5-d): draws a link's hotspot with
 * the sketch engine's tools as the shape tools do: Rectangle (default: two corners or a drag, typed
 * width and height), Ellipse (the one inscribed in the box) or Polygon (a closed chain), chosen in
 * the bar's Shape field. It commits nothing: each drawn hotspot is handed to the app as a `link`
 * request, and the app asks for the action (Page, Document, URL) in the link dialog, which adds the
 * link on the Links layer as one undo step. The tool stays armed for the next link.
 *
 * The rubber band is a thin blue outline (`PDF_LINKS.previewColor`), whatever the link's look.
 *
 * The bar also shows the look of the links it draws: Appearance, the Line row or Fill and Opacity
 * it draws with, and Hover (`look-fields.ts`). The tool starts from the look remembered per browser
 * (`PdfMarkupStyleDefaults.readLinkLook`, the link kind's style; Highlight before anyone sets one,
 * Q2); each request carries it, and the app remembers it when the link is added.
 */
import { PDF_LINKS } from '../../../config/pdf-policy'
import { withTraits } from '../../../shell/tools/hosted-tool-traits'
import type { ToolStatusRow } from '../../../shell/ui/tool-status-bar'
import {
  PDF_LINK_DEFAULT_LOOK,
  PDF_LINK_SHAPES,
  type PdfLinkHotspot,
  type PdfLinkShape,
  type PdfLinkStyle,
} from '../../model/link'
import { defaultMarkupStyle, type PdfMarkupStyle } from '../../model/markup'
import {
  endButtons,
  PDF_DRAWING_TRAITS,
  type PdfHostedTool,
  type PdfMarkupDraft,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPreview,
  type PdfToolStep,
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
  chainShapePreview,
  chainShapeSteps,
  reduceChainShape,
} from '../shapes/chain-shapes'
import { outlineDraftButtons, outlineEnterEnds } from '../calibrate/scale-region-tool'
import { applyLinkLookField, linkToolLookFields } from './look-fields'

export const PDF_LINK_TOOL_ID = 'pdf-link'
export const PDF_LINK_CHORD = 'HL'
/** The bar field that switches the hotspot's shape. */
export const LINK_SHAPE_FIELD = 'link.shape'

export type PdfLinkToolState = (
  | { shape: 'rectangle' | 'ellipse'; inner: BoxShapeState }
  | { shape: 'polygon'; inner: ChainShapeState }
) & {
  /** The style and look of the links it draws (LK11). */
  look: PdfLinkStyle
}

/** A drawn hotspot the app asks the action for (the link dialog). */
export interface PdfLinkRequest {
  kind: 'link'
  pageId: string
  hotspot: PdfLinkHotspot
  /** The style and look the link takes (the tool's bar); absent: the kind's default. */
  look?: PdfLinkStyle
}

export interface PdfLinkToolStep<S> extends PdfToolStep<S> {
  request?: PdfLinkRequest
}

export interface PdfLinkTool<S> extends PdfHostedTool<S> {
  reduce(state: S, event: PdfToolEvent, context: PdfToolContext): PdfLinkToolStep<S>
}

/** The rubber band: a thin solid outline in the selection blue, no fill. */
export function linkToolStyle(): PdfMarkupStyle {
  return {
    ...defaultMarkupStyle('rectangle'),
    strokeColor: PDF_LINKS.previewColor,
    fillColor: null,
    opacity: 1,
    lineWidthMm: 0.35,
    linePattern: 'solid',
  }
}

function beginInner(
  shape: PdfLinkShape,
  context: PdfToolContext,
  look: PdfLinkStyle,
): PdfLinkToolState {
  const style = linkToolStyle()
  return shape === 'polygon'
    ? { shape, inner: { ...beginChainShape('polygon', context), style }, look }
    : { shape, inner: { ...beginBoxShape(shape, context), style }, look }
}

/** The look a new link takes in this browser: the remembered one, else the default (Q2). */
export function rememberedLinkLook(context: PdfToolContext): PdfLinkStyle {
  return {
    ...(context.styles.readLinkLook?.() ?? PDF_LINK_DEFAULT_LOOK),
    style: context.styles.read('link'),
  }
}

export function beginLink(context: PdfToolContext): PdfLinkToolState {
  return beginInner('rectangle', context, rememberedLinkLook(context))
}

/** The hotspot of a drawn rectangle, ellipse or polygon draft; null for any other kind. */
export function hotspotOfDraft(draft: PdfMarkupDraft): PdfLinkHotspot | null {
  if (draft.kind === 'rectangle' || draft.kind === 'ellipse')
    return { shape: draft.kind, box: structuredClone(draft.geometry.box) }
  if (draft.kind === 'polygon')
    return { shape: 'polygon', points: draft.geometry.points.map((p) => ({ x: p.x, y: p.y })) }
  return null
}

const withInner = (
  state: PdfLinkToolState,
  inner: BoxShapeState | ChainShapeState,
): PdfLinkToolState => ({ shape: state.shape, inner, look: state.look }) as PdfLinkToolState

export function reduceLink(
  state: PdfLinkToolState,
  event: PdfToolEvent,
  context: PdfToolContext,
): PdfLinkToolStep<PdfLinkToolState> {
  if (event.type === 'typed') {
    if (event.input.field === LINK_SHAPE_FIELD) {
      const shape = event.input.value
      if ((PDF_LINK_SHAPES as readonly unknown[]).includes(shape) && shape !== state.shape)
        return { state: beginInner(shape as PdfLinkShape, context, state.look) }
      return { state }
    }
    // The look of the links it draws (LK11); the rubber band keeps its own style.
    const look = applyLinkLookField(state.look, event.input.field, event.input.value)
    if (look) return { state: { ...state, look } }
    if (event.input.field?.startsWith('style.') || event.input.field?.startsWith('link.'))
      return { state }
  }
  // Nothing drawn: Enter is the bar's Done.
  if (event.type === 'enter' && outlineEnterEnds(state)) return { state, done: true }
  const step =
    state.shape === 'polygon'
      ? reduceChainShape(state.inner, event, context)
      : reduceBoxShape(state.inner, event, context)
  const { commit, commitOptions: _options, ...rest } = step
  const next = withInner(state, step.state)
  const draft = commit?.[0]
  const hotspot = draft ? hotspotOfDraft(draft) : null
  if (!draft || !hotspot) return { ...rest, state: next }
  return {
    ...rest,
    state: next,
    // The hotspot is the item (Repeat).
    saved: true,
    request: { kind: 'link', pageId: draft.pageId, hotspot, look: structuredClone(state.look) },
  }
}

export function linkPreview(
  state: PdfLinkToolState,
  context: PdfToolContext,
): PdfToolPreview | null {
  return state.shape === 'polygon'
    ? chainShapePreview(state.inner, context)
    : boxShapePreview(state.inner)
}

export const linkBusy = (state: PdfLinkToolState): boolean =>
  state.shape === 'polygon' ? chainShapeBusy(state.inner) : boxShapeBusy(state.inner)

const PROMPTS: Record<PdfLinkShape, readonly [string, string]> = {
  rectangle: [
    'Click or drag from the first corner of the link.',
    'Click the opposite corner. Type a width or height. Backspace removes the first corner.',
  ],
  ellipse: [
    'Click or drag from a corner of the link’s ellipse.',
    'Click the opposite corner. Type a width or height. Backspace removes the first corner.',
  ],
  polygon: [
    'Click the first corner of the link.',
    'Click the next corner. Enter, double-click or the first point closes the link. Backspace removes the last point.',
  ],
}

const SHAPE_LABELS: Record<PdfLinkShape, string> = {
  rectangle: 'Rectangle',
  ellipse: 'Ellipse',
  polygon: 'Polygon',
}

export function linkStatusRow(state: PdfLinkToolState): ToolStatusRow {
  return {
    label: 'Active markup tool',
    className: 'pdf-markup-tool-status',
    slot: 'after',
    title: 'Hyperlink',
    keys: PDF_LINK_CHORD,
    prompt: PROMPTS[state.shape][linkBusy(state) ? 1 : 0],
    error: state.inner.error || null,
    row: {
      fields: [
        {
          kind: 'choice',
          field: LINK_SHAPE_FIELD,
          label: 'Shape',
          as: 'buttons',
          value: state.shape,
          options: PDF_LINK_SHAPES.map((shape) => ({
            value: shape,
            label: SHAPE_LABELS[shape],
            tooltip: `Draw the link as ${shape === 'ellipse' ? 'an' : 'a'} ${shape}`,
          })),
        },
        ...linkToolLookFields(state.look),
      ],
    },
    ...endButtons({ tool: 'hyperlink', draft: outlineDraftButtons(state, 'hyperlink') }),
  } as ToolStatusRow
}

/** The Link tool. Host it with `withLinkRequests`. */
export const PDF_LINK_TOOL: PdfLinkTool<PdfLinkToolState> = withTraits(
  {
    id: PDF_LINK_TOOL_ID,
    kind: 'link',
    label: 'Hyperlink',
    begin: beginLink,
    reduce: reduceLink,
    preview: linkPreview,
    busy: linkBusy,
    // The polygon's points; a box shape's first corner.
    steps: (state) =>
      state.shape === 'polygon' ? chainShapeSteps(state.inner) : boxShapeSteps(state.inner),
    statusRow: (state) => linkStatusRow(state),
    typing: () => ({ to: 'badge', chars: 'digits' }),
  } satisfies Omit<PdfLinkTool<PdfLinkToolState>, 'traits'>,
  PDF_DRAWING_TRAITS,
)

/** The tool as the host runs it: each drawn hotspot goes to `onRequest` (the link dialog). */
export function withLinkRequests<S>(
  tool: PdfLinkTool<S>,
  onRequest: (request: PdfLinkRequest) => void,
): PdfHostedTool<S> {
  return {
    ...tool,
    reduce: (state, event, context) => {
      const step = tool.reduce(state, event, context)
      if (step.request) onRequest(step.request)
      return step
    },
  }
}
