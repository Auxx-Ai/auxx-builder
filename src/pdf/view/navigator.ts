/**
 * The Navigator's model. Pure: no React.
 *
 * **Picture coordinates**: the current page as the navigator draws it, X right and Y down from its
 * top-left corner, 0 to 1 across each edge. The picture is the page turned by `rotation`: by default
 * the slot's (its own rotation plus the view's, as the page view draws it), so the rectangle turns
 * with Rotate view; a picture of the page's own rotation (an unturned Pages thumbnail) passes
 * `page.rotation`. Rotations are quarter turns, so the visible part is always an upright rectangle.
 *
 * The navigator shows the current page only (N6), in every page mode: the cameras it makes keep the
 * view over that page (`constrainToPage`), and the page view then keeps them over its own frame as
 * it does every camera it is given. A camera from here goes to the page view as an ordinary change
 * with the page's id (`{ camera, pageId: slot.pageId }`), the path a wheel step takes (N8).
 *
 * **Overlay placement** (N9, N11): at a tile corner, or anywhere in the tile saved as a fraction of
 * the room the tile leaves around the overlay (0 the margin on the left or top, 1 on the right or
 * bottom), so a resized tile or a new size keeps it in the same relative place and inside the tile.
 */
import { clamp01 } from '../../units/numbers'
import { PDF_NAVIGATOR, PDF_PAGE_VIEW } from '../../config/pdf-policy'
import {
  type PdfPoint,
  type PdfRotation,
  pageMmToShownMm,
  shownMmToPageMm,
  shownSizeMm,
} from '../../integrations/pdf'
import { wheelZoom } from '../../scene/ortho-pan-zoom'
import {
  floatingBox,
  type FloatingBox,
  type FloatingCorner,
  type FloatingPlacement,
  type FloatingSize,
} from '../../ui/floating-panel-placement'
import type { PdfCamera } from '../workspace/contracts'
import {
  clampPdfZoom,
  constrainCamera,
  cssPxPerMm,
  fitPageCamera,
  type PageSlot,
  type PageStack,
  pageToStack,
  rowOfPage,
  stackToPageMm,
  type ViewportSize,
  visibleRect,
  zoomAbout,
} from './page-layout'

/** The overlay's size (context menu › Size): its long edge, `PDF_NAVIGATOR.sizePx`. */
export type NavigatorSize = keyof typeof PDF_NAVIGATOR.sizePx

/** A tile corner: top left, top right, bottom left, bottom right (`FloatingCorner`). */
export type NavigatorCorner = FloatingCorner

/** Where the overlay sits: at `corner`, else at `position` (fractions of the room), else bottom right. */
export type NavigatorPlacement = FloatingPlacement

/** The default place (N10): bottom right. */
export const DEFAULT_NAVIGATOR_PLACEMENT: NavigatorPlacement = Object.freeze({
  corner: 'br',
  position: null,
})

/** A point of the picture, 0 to 1 from its top-left corner. */
export interface NavigatorPoint {
  x: number
  y: number
}

/** A rectangle of the picture, 0 to 1 from its top-left corner (× 100 for CSS percentages). */
export interface NavigatorRect {
  x: number
  y: number
  width: number
  height: number
}

/** A box in tile CSS px from the tile's top-left corner. */
export type NavigatorBox = FloatingBox

/** The overlay's size in CSS px. */
export type NavigatorExtent = FloatingSize

// ---------------------------------------------------------------------------------------------
// The page and the camera

/**
 * The slot of the page the navigator shows: `pageId` in `layout` (the whole layout or a paged
 * window), else the first page of its row (`rowOfPage`); null without pages.
 */
export function navigatorSlot(layout: PageStack, pageId: string | null): PageSlot | null {
  return (
    (pageId !== null ? layout.byId.get(pageId) : undefined) ??
    rowOfPage(layout, pageId)?.slots[0] ??
    null
  )
}

/** The picture's size in mm: the unturned page turned by `rotation`. */
function pictureMm(slot: PageSlot, rotation: PdfRotation) {
  return shownSizeMm(slot.pageSize, rotation)
}

/** A stack point (stack mm) in picture coordinates; outside the page it extrapolates. */
export function stackToPicture(
  slot: PageSlot,
  point: PdfPoint,
  rotation: PdfRotation = slot.rotation,
): NavigatorPoint {
  const size = pictureMm(slot, rotation)
  const shown = pageMmToShownMm(slot.pageSize, rotation, stackToPageMm(slot, point))
  return { x: shown.x / size.widthMm, y: shown.y / size.heightMm }
}

/** A picture point in stack mm (the inverse of `stackToPicture`). */
export function pictureToStack(
  slot: PageSlot,
  point: NavigatorPoint,
  rotation: PdfRotation = slot.rotation,
): PdfPoint {
  const size = pictureMm(slot, rotation)
  const pageMm = shownMmToPageMm(slot.pageSize, rotation, {
    x: point.x * size.widthMm,
    y: point.y * size.heightMm,
  })
  return pageToStack(slot, pageMm)
}

/**
 * The visible part of the page (N7): the pane's view clipped to the page, in picture coordinates;
 * the whole picture when the view shows more than the page; null when the view misses the page or
 * the pane has no size.
 */
export function navigatorVisibleRect(
  slot: PageSlot,
  camera: PdfCamera,
  viewport: ViewportSize,
  rotation: PdfRotation = slot.rotation,
): NavigatorRect | null {
  if (!(viewport.width > 0 && viewport.height > 0)) return null
  const view = visibleRect(camera, viewport)
  const minX = Math.max(view.minX, slot.left)
  const maxX = Math.min(view.maxX, slot.right)
  const minY = Math.max(view.minY, slot.bottom)
  const maxY = Math.min(view.maxY, slot.top)
  if (!(maxX > minX && maxY > minY)) return null
  const a = stackToPicture(slot, { x: minX, y: minY }, rotation)
  const b = stackToPicture(slot, { x: maxX, y: maxY }, rotation)
  const left = clamp01(Math.min(a.x, b.x))
  const top = clamp01(Math.min(a.y, b.y))
  return {
    x: left,
    y: top,
    width: clamp01(Math.max(a.x, b.x)) - left,
    height: clamp01(Math.max(a.y, b.y)) - top,
  }
}

/**
 * Whether the pane shows the whole page (N10, auto-hide): no page edge lies more than
 * `tolerancePx` screen px outside the view. False when the pane has no size.
 */
export function isWholePageVisible(
  slot: PageSlot,
  camera: PdfCamera,
  viewport: ViewportSize,
  tolerancePx: number = PDF_NAVIGATOR.wholePageTolerancePx,
): boolean {
  if (!(viewport.width > 0 && viewport.height > 0)) return false
  const view = visibleRect(camera, viewport)
  const slack = tolerancePx / cssPxPerMm(camera.zoom)
  return (
    slot.left >= view.minX - slack &&
    slot.right <= view.maxX + slack &&
    slot.bottom >= view.minY - slack &&
    slot.top <= view.maxY + slack
  )
}

/**
 * `camera` kept over the page (`constrainCamera` on the page with the fit margin): an axis on which
 * the page fits the pane is centered, on the other no more than the margin shows beyond the page's
 * edges. So the rectangle never leaves the picture and the page stays the current one.
 */
export function constrainToPage(
  slot: PageSlot,
  camera: PdfCamera,
  viewport: ViewportSize,
): PdfCamera {
  return constrainCamera(slot, camera, viewport, PDF_PAGE_VIEW.fitMarginPx)
}

/** The camera, at the same zoom, centered on the picture point (a press outside the rectangle, N8). */
export function navigatorCenterCamera(
  slot: PageSlot,
  camera: PdfCamera,
  viewport: ViewportSize,
  point: NavigatorPoint,
  rotation: PdfRotation = slot.rotation,
): PdfCamera {
  return constrainToPage(
    slot,
    { zoom: camera.zoom, pan: pictureToStack(slot, point, rotation) },
    viewport,
  )
}

/**
 * The camera after the rectangle is dragged by `delta` (picture units) from where it was at the
 * press (`start`, the camera then): the view's center moves with the pointer.
 */
export function navigatorDragCamera(
  slot: PageSlot,
  start: PdfCamera,
  viewport: ViewportSize,
  delta: NavigatorPoint,
  rotation: PdfRotation = slot.rotation,
): PdfCamera {
  const center = stackToPicture(slot, start.pan, rotation)
  return navigatorCenterCamera(
    slot,
    start,
    viewport,
    { x: center.x + delta.x, y: center.y + delta.y },
    rotation,
  )
}

/**
 * The camera after a wheel step of `deltaY` (CSS px, down positive: zooms out) about the picture
 * point under the pointer, as the page view's Ctrl/⌘-wheel (`wheelZoom`, within the zoom limits):
 * that page point keeps its place in the pane.
 */
export function navigatorWheelCamera(
  slot: PageSlot,
  camera: PdfCamera,
  viewport: ViewportSize,
  point: NavigatorPoint,
  deltaY: number,
  rotation: PdfRotation = slot.rotation,
): PdfCamera {
  const zoom = clampPdfZoom(wheelZoom(camera.zoom, deltaY))
  return constrainToPage(
    slot,
    zoomAbout(camera, zoom, pictureToStack(slot, point, rotation)),
    viewport,
  )
}

/**
 * Fit page (double-click, N8): the page view's Fit page of the page, its spread in the side-by-side
 * modes (`fitPageCamera` on the page's row with the fit margin).
 */
export function navigatorFitCamera(
  layout: PageStack,
  slot: PageSlot,
  viewport: ViewportSize,
): PdfCamera {
  const row = layout.rows[layout.rowOf.get(slot.pageId) ?? -1] ?? slot
  return fitPageCamera(row, viewport, PDF_PAGE_VIEW.fitMarginPx)
}

// ---------------------------------------------------------------------------------------------
// The overlay in its tile

/** The picture's size in CSS px with its long edge `longEdgePx` (a `PDF_NAVIGATOR.sizePx` value). */
export function navigatorPictureSize(
  slot: PageSlot,
  longEdgePx: number,
  rotation: PdfRotation = slot.rotation,
): NavigatorExtent {
  const { widthMm, heightMm } = pictureMm(slot, rotation)
  const long = Math.max(widthMm, heightMm)
  if (!(long > 0)) return { width: longEdgePx, height: longEdgePx }
  return { width: (longEdgePx * widthMm) / long, height: (longEdgePx * heightMm) / long }
}

/**
 * The picture's size in CSS px fitting `widthPx` across (the sidebar section, N12): its height
 * follows the page's shape as the picture shows it (turned).
 */
export function navigatorPictureSizeForWidth(
  slot: PageSlot,
  widthPx: number,
  rotation: PdfRotation = slot.rotation,
): NavigatorExtent {
  const width = Math.max(0, widthPx)
  const { widthMm, heightMm } = pictureMm(slot, rotation)
  if (!(widthMm > 0) || !(heightMm > 0)) return { width, height: width }
  return { width, height: (width * heightMm) / widthMm }
}

/** Whether the tile is too small for the overlay (N11): under three times its size either way. */
export function navigatorTooSmall(tile: ViewportSize, extent: NavigatorExtent): boolean {
  const factor = PDF_NAVIGATOR.minTileFactor
  return tile.width < factor * extent.width || tile.height < factor * extent.height
}

/**
 * The overlay's box in the tile, CSS px: at its corner with the tile margin, else at its saved
 * fractions of the room (clamped inside the tile), else bottom right.
 */
export function navigatorBox(
  tile: ViewportSize,
  placement: NavigatorPlacement,
  extent: NavigatorExtent,
  marginPx: number = PDF_NAVIGATOR.tileMarginPx,
): NavigatorBox {
  return floatingBox(tile, placement, extent, marginPx)
}

// ---------------------------------------------------------------------------------------------
// Pointer and overlay helpers

/** The picture point under a pointer at `client` (CSS px) on a picture at `bounds`; unclamped. */
export function navigatorPointAt(
  bounds: { left: number; top: number; width: number; height: number },
  client: { x: number; y: number },
): NavigatorPoint {
  return {
    x: bounds.width > 0 ? (client.x - bounds.left) / bounds.width : 0,
    y: bounds.height > 0 ? (client.y - bounds.top) / bounds.height : 0,
  }
}

/** Whether `point` lies in `rect` (edges included); never in no rectangle. */
export function isInNavigatorRect(rect: NavigatorRect | null, point: NavigatorPoint): boolean {
  return (
    !!rect &&
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  )
}

/**
 * A wheel event's vertical step in CSS px (`deltaMode` lines or pages turned into pixels, as the
 * page view's wheel), for `navigatorWheelCamera`.
 */
export function navigatorWheelDeltaPx(
  event: Pick<WheelEvent, 'deltaY' | 'deltaMode'>,
  pageHeightPx: number,
): number {
  const unit =
    event.deltaMode === 1 ? PDF_PAGE_VIEW.wheelLinePx : event.deltaMode === 2 ? pageHeightPx : 1
  return event.deltaY * unit
}

/** What decides whether a tile shows its overlay (N10, N11, N13). */
export interface NavigatorOverlayState {
  /** The navigator preference's `overlay` (View › Navigator on page). */
  overlay: boolean
  /** The browser window is wider than a phone's (`PHONE_MAX_WIDTH_PX`). */
  wide: boolean
  /** The tile's room for the overlay, CSS px. */
  tile: ViewportSize
  /** The overlay's size at the chosen size, CSS px. */
  extent: NavigatorExtent
  /** The navigator preference's `autoHide` (Hide when the page fits). */
  autoHide: boolean
  /** The view shows the whole current page (`isWholePageVisible`). */
  wholePage: boolean
}

/** Whether the tile shows its overlay: on, not on a phone, room enough and the page not all shown. */
export function isNavigatorOverlayShown(state: NavigatorOverlayState): boolean {
  return (
    state.overlay &&
    state.wide &&
    state.tile.width > 0 &&
    state.tile.height > 0 &&
    !navigatorTooSmall(state.tile, state.extent) &&
    !(state.autoHide && state.wholePage)
  )
}
