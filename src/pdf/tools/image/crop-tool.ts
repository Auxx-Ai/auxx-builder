/**
 * The crop session of an image markup: a tool run on one image, like Edit sketch on an area. The
 * whole picture shows dimmed where it lies on the page, the kept part clear, with eight handles: a
 * corner or a side is dragged to cut, the kept part is dragged to move it over the picture. Accept
 * (Enter, the bar) commits one geometry edit, so the box shrinks to the kept part and the picture
 * does not move; Cancel and Escape leave the image as it was. Reset crop in the bar takes the whole
 * picture again.
 *
 * The kept part is held as a rectangle in fractions of the whole picture's box as it is shown
 * (`left`, `right` from its left side, `top`, `bottom` from its top), which a flip mirrors against
 * the stored picture (`cropOfShown`).
 */
import { clamp } from '../../../units/numbers'
import type { Point2 } from '../../../geometry/vec2'
import { withTraits } from '../../../shell/tools/hosted-tool-traits'
import { boxCorners, pageToBox } from '../../markups/geometry/box'
import {
  croppedImageGeometry,
  IMAGE_CROP,
  imageCrop,
  isFullCrop,
  uncroppedImageBox,
} from '../../markups/geometry/image'
import type { PdfMarkup, PdfMarkupBox } from '../../model/markup'
import type { PdfImageCrop, PdfImageGeometry } from '../../model/stamp'
import { stackToPageMm } from '../../view/page-layout'
import {
  PDF_DRAWING_TRAITS,
  type PdfHostedTool,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPointer,
  type PdfToolPreview,
  type PdfToolStep,
} from '../common'
import { fadedStyle } from '../../model/markup'

export const PDF_IMAGE_CROP_TOOL_ID = 'pdf-image-crop'
export const PDF_IMAGE_CROP_CHORD = 'CR'
/** The bar switch that takes the whole picture again. */
export const CROP_RESET_FIELD = 'crop.reset'

/** Crop session constants. */
export const CROP_SESSION = Object.freeze({
  /** A press this close to a handle takes it, CSS px. */
  handlePx: 10,
  /** Opacity of the picture outside the kept part, a share of the image's own. */
  dimmedOpacity: 0.3,
})

/** The kept part in fractions of the whole picture's box as shown. */
export interface ShownRect {
  left: number
  top: number
  right: number
  bottom: number
}

/** What a press takes: a corner, a side, or the kept part itself. */
export type CropHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'move'

export interface CropToolState {
  markupId: string
  pageId: string
  /** The image as it was when the session began. */
  markup: Extract<PdfMarkup, { kind: 'image' }>
  /** The box of the whole picture on the page. */
  whole: PdfMarkupBox
  kept: ShownRect
  drag: { handle: CropHandle; from: Point2; kept: ShownRect } | null
  error: string
}

type Flips = Pick<PdfImageGeometry, 'flipX' | 'flipY'>

/** The kept part of a shown picture as a crop of the stored one. */
export function cropOfShown(kept: ShownRect, flips: Flips): PdfImageCrop {
  return {
    x: flips.flipX ? 1 - kept.right : kept.left,
    y: flips.flipY ? 1 - kept.bottom : kept.top,
    width: kept.right - kept.left,
    height: kept.bottom - kept.top,
  }
}

/** A crop of the stored picture as the kept part of the shown one. */
export function shownOfCrop(crop: PdfImageCrop, flips: Flips): ShownRect {
  const left = flips.flipX ? 1 - crop.x - crop.width : crop.x
  const top = flips.flipY ? 1 - crop.y - crop.height : crop.y
  return { left, top, right: left + crop.width, bottom: top + crop.height }
}

const FULL: ShownRect = { left: 0, top: 0, right: 1, bottom: 1 }

/** A point of the whole picture's box, in fractions from its left and top, on the page. */
const shownToPage = (whole: PdfMarkupBox, u: number, v: number): Point2 => {
  const a = (whole.rotationDeg * Math.PI) / 180
  const x = (u - 0.5) * whole.widthMm
  const y = (0.5 - v) * whole.heightMm
  return {
    x: whole.center.x + x * Math.cos(a) - y * Math.sin(a),
    y: whole.center.y + x * Math.sin(a) + y * Math.cos(a),
  }
}

/** A page point in fractions of the whole picture's box, from its left and top. */
function pageToShown(whole: PdfMarkupBox, point: Point2): { u: number; v: number } {
  const local = pageToBox(whole, point)
  return { u: local.x / whole.widthMm + 0.5, v: 0.5 - local.y / whole.heightMm }
}

/** The handles of the kept part, page mm. */
export function cropHandles(
  whole: PdfMarkupBox,
  kept: ShownRect,
): { handle: Exclude<CropHandle, 'move'>; at: Point2 }[] {
  const midU = (kept.left + kept.right) / 2
  const midV = (kept.top + kept.bottom) / 2
  return [
    { handle: 'nw', at: shownToPage(whole, kept.left, kept.top) },
    { handle: 'n', at: shownToPage(whole, midU, kept.top) },
    { handle: 'ne', at: shownToPage(whole, kept.right, kept.top) },
    { handle: 'e', at: shownToPage(whole, kept.right, midV) },
    { handle: 'se', at: shownToPage(whole, kept.right, kept.bottom) },
    { handle: 's', at: shownToPage(whole, midU, kept.bottom) },
    { handle: 'sw', at: shownToPage(whole, kept.left, kept.bottom) },
    { handle: 'w', at: shownToPage(whole, kept.left, midV) },
  ]
}

/** The handle a press at `point` takes: the nearest within reach, else the kept part, else none. */
export function cropHandleAt(
  whole: PdfMarkupBox,
  kept: ShownRect,
  point: Point2,
  mmPerPixel: number,
): CropHandle | null {
  const reach = CROP_SESSION.handlePx * mmPerPixel
  let best: { handle: CropHandle; distance: number } | null = null
  for (const { handle, at } of cropHandles(whole, kept)) {
    const distance = Math.hypot(at.x - point.x, at.y - point.y)
    if (distance <= reach && (!best || distance < best.distance)) best = { handle, distance }
  }
  if (best) return best.handle
  const { u, v } = pageToShown(whole, point)
  return u >= kept.left && u <= kept.right && v >= kept.top && v <= kept.bottom ? 'move' : null
}

/** The kept part after `handle` was dragged from `from` to `to` (page mm), inside the picture. */
export function draggedShownRect(
  whole: PdfMarkupBox,
  start: ShownRect,
  handle: CropHandle,
  from: Point2,
  to: Point2,
): ShownRect {
  const a = pageToShown(whole, from)
  const b = pageToShown(whole, to)
  const du = b.u - a.u
  const dv = b.v - a.v
  const min = IMAGE_CROP.minFraction
  if (handle === 'move') {
    const u = clamp(du, -start.left, 1 - start.right)
    const v = clamp(dv, -start.top, 1 - start.bottom)
    return {
      left: start.left + u,
      right: start.right + u,
      top: start.top + v,
      bottom: start.bottom + v,
    }
  }
  const next = { ...start }
  if (handle.includes('w')) next.left = clamp(start.left + du, 0, start.right - min)
  if (handle.includes('e')) next.right = clamp(start.right + du, start.left + min, 1)
  if (handle.includes('n')) next.top = clamp(start.top + dv, 0, start.bottom - min)
  if (handle.includes('s')) next.bottom = clamp(start.bottom + dv, start.top + min, 1)
  return next
}

/** The image's geometry with the session's kept part (the box shrunk to it). */
export function croppedBySession(state: Pick<CropToolState, 'markup' | 'kept'>): PdfImageGeometry {
  const { geometry } = state.markup
  return croppedImageGeometry(geometry, cropOfShown(state.kept, geometry))
}

const pagePoint = (state: CropToolState, pointer: PdfToolPointer, context: PdfToolContext) => {
  const slot = context.stack.byId.get(state.pageId)
  return slot ? stackToPageMm(slot, pointer.stack) : null
}

function reduce(
  state: CropToolState,
  event: PdfToolEvent,
  context: PdfToolContext,
): PdfToolStep<CropToolState> {
  switch (event.type) {
    case 'drag-start': {
      const point = pagePoint(state, event.pointer, context)
      const handle = point
        ? cropHandleAt(state.whole, state.kept, point, event.pointer.mmPerPixel)
        : null
      if (!point || !handle) return { state: { ...state, drag: null } }
      return {
        state: { ...state, drag: { handle, from: point, kept: { ...state.kept } }, error: '' },
      }
    }
    case 'drag':
    case 'drag-end': {
      const point = pagePoint(state, event.pointer, context)
      if (!state.drag) return { state }
      const kept = point
        ? draggedShownRect(state.whole, state.drag.kept, state.drag.handle, state.drag.from, point)
        : state.kept
      return { state: { ...state, kept, drag: event.type === 'drag' ? state.drag : null } }
    }
    case 'typed':
      if (event.input.field === CROP_RESET_FIELD) return { state: { ...state, kept: { ...FULL } } }
      return { state }
    case 'enter': {
      const geometry = croppedBySession(state)
      const unchanged =
        JSON.stringify(imageCrop(geometry)) === JSON.stringify(imageCrop(state.markup.geometry))
      return {
        state: { ...state, drag: null },
        ...(unchanged ? {} : { edits: [{ id: state.markupId, geometry }] }),
        done: true,
      }
    }
    case 'escape':
      // A drag in progress is given up first; then the session ends without a change.
      if (state.drag) return { state: { ...state, kept: state.drag.kept, drag: null } }
      return { state, done: true }
    // The bar offers no Drop: the state stays.
    case 'drop-draft':
      return { state }
    case 'finish':
    case 'cancel':
      return { state: { ...state, drag: null }, done: true }
    case 'move':
    case 'click':
    case 'step-back':
    case 'step-forward':
    case 'double-click':
      return { state }
  }
}

function preview(state: CropToolState): PdfToolPreview {
  const { markup, whole, kept } = state
  const dimmed: PdfMarkup = {
    ...structuredClone(markup),
    id: 'pdf-crop-whole',
    style: fadedStyle(markup.style, CROP_SESSION.dimmedOpacity),
    geometry: (() => {
      const { crop: _crop, ...rest } = structuredClone(markup.geometry)
      return { ...rest, box: whole }
    })(),
  }
  const keptGeometry = croppedBySession(state)
  const shown: PdfMarkup = {
    ...structuredClone(markup),
    id: 'pdf-crop-kept',
    geometry: keptGeometry,
  }
  const corners = boxCorners(keptGeometry.box)
  return {
    pageId: state.pageId,
    drafts: [dimmed, shown],
    markers: cropHandles(whole, kept).map(({ at }) => ({ at, role: 'vertex' as const })),
    guides: corners.map((start, index) => ({ start, end: corners[(index + 1) % 4] })),
    measurements: [],
  }
}

/** A crop session on the image `markup`. */
export function pdfImageCropTool(
  markup: Extract<PdfMarkup, { kind: 'image' }>,
): PdfHostedTool<CropToolState> {
  return withTraits(
    {
      id: PDF_IMAGE_CROP_TOOL_ID,
      label: 'Crop',
      begin: () => ({
        markupId: markup.id,
        pageId: markup.pageId,
        markup: structuredClone(markup),
        whole: uncroppedImageBox(markup.geometry),
        kept: shownOfCrop(imageCrop(markup.geometry), markup.geometry),
        drag: null,
        error: '',
      }),
      reduce,
      preview,
      busy: (state) => !!state.drag,
      statusRow: (state) => ({
        label: 'Crop session',
        className: 'pdf-tool-status pdf-image-crop-status',
        slot: 'after',
        title: 'Crop',
        keys: PDF_IMAGE_CROP_CHORD,
        prompt: 'Drag a corner or a side to cut the picture, or drag the kept part to move it.',
        error: state.error || null,
        row: {
          fields: isFullCrop(cropOfShown(state.kept, state.markup.geometry))
            ? []
            : [
                {
                  kind: 'switch',
                  field: CROP_RESET_FIELD,
                  label: 'Reset crop',
                  tooltip: 'Keep the whole picture again',
                  on: false,
                  focus: true,
                },
              ],
        },
        cancel: { label: 'Cancel crop', command: { run: 'end' } },
        accept: { label: 'Accept crop', command: { run: 'enter', focus: true } },
      }),
    } satisfies Omit<PdfHostedTool<CropToolState>, 'traits'>,
    PDF_DRAWING_TRAITS,
  )
}
