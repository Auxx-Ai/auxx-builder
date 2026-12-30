/**
 * The model of the crosshairs: where the lines of a tile go for a pointer move, or that they hide,
 * and a tile's pixels and page points for the echo in its synced partner. Drawn by
 * `crosshairs-overlay.tsx`.
 */
import { isElement, isHTMLElement } from '../../app-windows/dom-guards'
import type { PdfCamera } from '../workspace/contracts'
import type { ViewSyncPaneGeometry, ViewSyncPoint } from '../workspace/view-sync'
import {
  pageIndexAt,
  pageToStack,
  screenToStack,
  shownStack,
  stackToPageMm,
  stackToScreen,
  type ViewportSize,
} from './page-layout'
import { PDF_RULER_ATTRIBUTE } from './rulers'

/** A point of a tile's canvas, CSS px from its top left. */
export interface CrosshairPoint {
  x: number
  y: number
}

/** What the lines hide over (XH9): the tile's floating panels and its rulers. */
export const PDF_CROSSHAIRS_HIDDEN_OVER = `[data-pdf-navigator],[data-pdf-page-rail-float],[${PDF_RULER_ATTRIBUTE}]`

/** The pointers the lines follow (XH8): mouse and pen, never a finger. */
export const crosshairsFollow = (pointerType: string): boolean =>
  pointerType === 'mouse' || pointerType === 'pen'

/** The canvas point of a client point, or null off the canvas (on the rulers). */
export function crosshairPoint(
  client: { clientX: number; clientY: number },
  canvas: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
): CrosshairPoint | null {
  const x = client.clientX - canvas.left
  const y = client.clientY - canvas.top
  return x >= 0 && y >= 0 && x <= canvas.width && y <= canvas.height ? { x, y } : null
}

/**
 * Whether a move's target hides the lines: a floating panel or a ruler, or the page canvas in a pan
 * drag, which holds the pointer (`scenePan`, set by the shared pan and zoom from the press to the
 * release; a held Space alone sets only `spacePan`, so the lines stay until the drag starts).
 */
export const crosshairsHiddenOver = (target: EventTarget | null): boolean =>
  isElement(target) &&
  (target.closest(PDF_CROSSHAIRS_HIDDEN_OVER) !== null ||
    (isHTMLElement(target) && target.dataset.scenePan === 'true'))

/** A line's CSS transform at a canvas point, on whole pixels so that 1 px stays sharp. */
export const crosshairTransforms = (at: CrosshairPoint) => ({
  horizontal: `translateY(${Math.round(at.y)}px)`,
  vertical: `translateX(${Math.round(at.x)}px)`,
})

/** What the echo reads of a linked pane (`ViewSyncPaneHandle`). */
export type CrosshairPane = Pick<ViewSyncPaneGeometry, 'layout' | 'pageId' | 'ghostWindow'>

/** What a pane shows of its layout: in a paged mode its row, or nothing on a ghost's window. */
const shownOf = (pane: CrosshairPane) => shownStack(pane.layout, pane.ghostWindow ?? pane.pageId)

/**
 * The page point under a canvas pixel: the nearest page, in page mm, which a page's rotation and the
 * view's do not turn. A pixel on the pasteboard reads past the page's edge, so `followPoint` drops
 * it. Null with no page shown.
 */
export function crosshairPagePoint(
  pane: CrosshairPane,
  camera: PdfCamera,
  viewport: ViewportSize,
  pixel: CrosshairPoint,
): ViewSyncPoint | null {
  const stack = shownOf(pane)
  const point = screenToStack(camera, viewport, pixel)
  const slot = stack.slots[pageIndexAt(stack, point)]
  return slot ? { pageId: slot.pageId, pointMm: stackToPageMm(slot, point) } : null
}

/**
 * The canvas pixel of an echo on its partner: null when the partner does not show the page (a paged
 * tile can be on another one, or on a ghost) or the point is outside the canvas box.
 */
export function crosshairEchoPoint(
  pane: CrosshairPane,
  camera: PdfCamera,
  viewport: ViewportSize,
  echo: ViewSyncPoint,
): CrosshairPoint | null {
  const slot = shownOf(pane).byId.get(echo.pageId)
  if (!slot) return null
  const at = stackToScreen(camera, viewport, pageToStack(slot, echo.pointMm))
  return at.x >= 0 && at.y >= 0 && at.x <= viewport.width && at.y <= viewport.height ? at : null
}
