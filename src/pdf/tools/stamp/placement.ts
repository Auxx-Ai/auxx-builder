/**
 * Placing a picture box: what the Stamp and Image tools share. A click places the box at its
 * natural size centered on the cursor (made smaller to fit 90 % of the page); a drag from one
 * corner draws it at the drag's size, keeping the natural aspect ratio. The ghost follows the
 * cursor before the first press. Boxes stand square to the page: `rotationDeg` 0 unless the tool
 * takes Space, which turns what it places a quarter turn (`turnPlacement`). Rotate and the rotation
 * grip turn them later, as every box markup.
 */
import type { Point2 } from '../../../geometry/vec2'
import type { PdfMarkupBox } from '../../model/markup'
import {
  OFF_PAGES_MESSAGE,
  type PdfMarkupDraft,
  type PdfPagePointer,
  type PdfToolContext,
  type PdfToolEvent,
  type PdfToolPage,
  type PdfToolStep,
  pagePointer,
} from '../common'

/** Placement constants. */
export const PICTURE_PLACEMENT = Object.freeze({
  /** A click places the picture no larger than this part of the page's width and height. */
  maxPageFraction: 0.9,
  /** A drag shorter than this, CSS px, is a click. */
  minDragPx: 4,
})

export interface PictureSizeMm {
  widthMm: number
  heightMm: number
}

export interface PicturePlacementState {
  /** The size a click places, mm (positive). */
  natural: PictureSizeMm
  /** The cursor on a page, or null off every page. */
  hover: PdfPagePointer | null
  /** Where a drag started (page and page mm), or null. */
  anchor: { page: PdfToolPage; point: Point2 } | null
  /** The turn of what is placed, degrees counterclockwise, in quarter turns. */
  rotationDeg: number
  error: string
}

export function beginPicturePlacement(natural: PictureSizeMm): PicturePlacementState {
  return { natural: { ...natural }, hover: null, anchor: null, rotationDeg: 0, error: '' }
}

/** Space: `state` with what it places turned a quarter turn more. */
export function turnPlacement<S extends PicturePlacementState>(state: S): S {
  return { ...state, rotationDeg: (state.rotationDeg + 90) % 360, error: '' }
}

/** The sides of `size` as they lie on the page under `rotationDeg`: a quarter turn swaps them. */
export function sizeOnPage(size: PictureSizeMm, rotationDeg: number): PictureSizeMm {
  return rotationDeg % 180
    ? { widthMm: size.heightMm, heightMm: size.widthMm }
    : { widthMm: size.widthMm, heightMm: size.heightMm }
}

/** The box turned `rotationDeg` that covers what the upright `box` covers on the page. */
export function boxTurnedOver(box: PdfMarkupBox, rotationDeg: number): PdfMarkupBox {
  return { ...box, ...sizeOnPage(box, rotationDeg), rotationDeg }
}

/** The natural size fitted to `fraction` of the page (never larger than natural). */
export function fittedSize(
  natural: PictureSizeMm,
  page: Pick<PdfToolPage, 'widthMm' | 'heightMm'>,
  fraction = PICTURE_PLACEMENT.maxPageFraction,
): PictureSizeMm {
  const scale = Math.min(
    1,
    (page.widthMm * fraction) / natural.widthMm,
    (page.heightMm * fraction) / natural.heightMm,
  )
  return { widthMm: natural.widthMm * scale, heightMm: natural.heightMm * scale }
}

/** The box a click at `at` places. */
export function clickedBox(
  natural: PictureSizeMm,
  page: Pick<PdfToolPage, 'widthMm' | 'heightMm'>,
  at: Point2,
  rotationDeg = 0,
): PdfMarkupBox {
  const size = fittedSize(natural, sizeOnPage(page, rotationDeg))
  return { center: { ...at }, ...size, rotationDeg }
}

/**
 * The boxes of several pictures dropped at `at`: a cascade, the first centered on the drop point
 * and each next one `stepMm` further right and down, every one at its natural size fitted to the
 * page. Page mm has Y up, so down is −y.
 */
export function cascadedBoxes(
  naturals: readonly PictureSizeMm[],
  page: Pick<PdfToolPage, 'widthMm' | 'heightMm'>,
  at: Point2,
  stepMm: number,
): PdfMarkupBox[] {
  return naturals.map((natural, index) =>
    clickedBox(natural, page, { x: at.x + index * stepMm, y: at.y - index * stepMm }),
  )
}

/**
 * The box a drag from `a` to `b` draws with the natural aspect ratio: the larger box of that ratio
 * inside the dragged rectangle, from `a` toward `b`, turned `rotationDeg`. Null when the drag has
 * no extent.
 */
export function draggedBox(
  natural: PictureSizeMm,
  a: Point2,
  b: Point2,
  rotationDeg = 0,
): PdfMarkupBox | null {
  const dx = b.x - a.x
  const dy = b.y - a.y
  let w = Math.abs(dx)
  let h = Math.abs(dy)
  if (!(w > 0) && !(h > 0)) return null
  const shown = sizeOnPage(natural, rotationDeg)
  const ratio = shown.widthMm / shown.heightMm
  if (h === 0 || w / h > ratio) w = h * ratio
  else h = w / ratio
  if (!(w > 0) || !(h > 0)) {
    // A purely horizontal or vertical drag: the other side from the ratio.
    if (Math.abs(dx) > 0) {
      w = Math.abs(dx)
      h = w / ratio
    } else {
      h = Math.abs(dy)
      w = h * ratio
    }
  }
  const sx = dx < 0 ? -1 : 1
  const sy = dy < 0 ? -1 : 1
  return boxTurnedOver(
    {
      center: { x: a.x + (sx * w) / 2, y: a.y + (sy * h) / 2 },
      widthMm: w,
      heightMm: h,
      rotationDeg: 0,
    },
    rotationDeg,
  )
}

/** One step of the placement; `draft` builds the markup for a box on a page. */
export function reducePicturePlacement(
  state: PicturePlacementState,
  event: PdfToolEvent,
  context: PdfToolContext,
  draft: (pageId: string, box: PdfMarkupBox) => PdfMarkupDraft,
  options: { repeat: boolean },
): PdfToolStep<PicturePlacementState> {
  const placed = (box: PdfMarkupBox, page: PdfToolPage): PdfToolStep<PicturePlacementState> => {
    const next: PicturePlacementState = { ...state, anchor: null, error: '' }
    return {
      state: next,
      commit: [draft(page.pageId, box)],
      ...(options.repeat ? {} : { done: true }),
    }
  }
  switch (event.type) {
    case 'move':
    case 'drag': {
      const sample = pagePointer(event.pointer, context, state.anchor?.page.pageId ?? null)
      return { state: { ...state, hover: sample, error: '' } }
    }
    case 'click': {
      const sample = pagePointer(event.pointer, context, null)
      if (!sample)
        return {
          state: { ...state, hover: null, error: OFF_PAGES_MESSAGE },
          error: OFF_PAGES_MESSAGE,
        }
      return placed(
        clickedBox(state.natural, sample.page, sample.point, state.rotationDeg),
        sample.page,
      )
    }
    case 'drag-start': {
      const sample = pagePointer(event.pointer, context, null)
      if (!sample)
        return {
          state: { ...state, hover: null, error: OFF_PAGES_MESSAGE },
          error: OFF_PAGES_MESSAGE,
        }
      return {
        state: {
          ...state,
          hover: sample,
          anchor: { page: sample.page, point: sample.point },
          error: '',
        },
      }
    }
    case 'drag-end': {
      const anchor = state.anchor
      if (!anchor) return { state }
      const sample = pagePointer(event.pointer, context, anchor.page.pageId)
      const end = sample?.point ?? state.hover?.point ?? anchor.point
      const short =
        Math.hypot(end.x - anchor.point.x, end.y - anchor.point.y) <
        PICTURE_PLACEMENT.minDragPx * (sample?.mmPerPixel ?? 0)
      const box = short ? null : draggedBox(state.natural, anchor.point, end, state.rotationDeg)
      return placed(
        box ?? clickedBox(state.natural, anchor.page, anchor.point, state.rotationDeg),
        anchor.page,
      )
    }
    case 'escape':
      if (state.anchor) return { state: { ...state, anchor: null } }
      return { state: { ...state, anchor: null }, done: true }
    // The bar offers no Drop: the state stays.
    case 'drop-draft':
      return { state }
    case 'finish':
    case 'cancel':
      return { state: { ...state, anchor: null }, done: true }
    case 'step-back':
    case 'step-forward':
    case 'double-click':
    case 'enter':
    case 'typed':
      return { state }
  }
}

/** The box the preview shows now (the drag's, else the ghost under the cursor), with its page. */
export function previewBox(
  state: PicturePlacementState,
): { pageId: string; box: PdfMarkupBox } | null {
  const hover = state.hover
  if (state.anchor) {
    const end = hover?.point ?? state.anchor.point
    const box =
      draggedBox(state.natural, state.anchor.point, end, state.rotationDeg) ??
      clickedBox(state.natural, state.anchor.page, state.anchor.point, state.rotationDeg)
    return { pageId: state.anchor.page.pageId, box }
  }
  if (!hover) return null
  return {
    pageId: hover.page.pageId,
    box: clickedBox(state.natural, hover.page, hover.point, state.rotationDeg),
  }
}
