/**
 * The link under the pointer, reported for the hover preview: the Select tool's hover
 * (`usePageInteractions`) and a finger's long press (`usePageContextPick`) report the link with its
 * box on screen, so the preview opens beside the link rather than following the pointer.
 */
import { markupBounds } from '../markups/geometry/hits'
import { cssPxPerMm, pageBoxToStack, type PageStack, type ViewportSize } from '../view/page-layout'
import type { PdfCamera } from '../workspace/contracts'
import type { PickableMarkups } from './picking'

/** A box in client (viewport) CSS px. */
export interface ClientRect {
  left: number
  top: number
  width: number
  height: number
}

/** A link hovered (or long-pressed on touch). */
export interface PdfLinkHoverReport {
  markupId: string
  pageId: string
  /** The link's bounds on screen, client px. */
  rect: ClientRect
  /** A finger's long press: the preview opens at once and stays until a tap elsewhere. */
  touch: boolean
  /** Opens the link's context menu at the press (touch only: the long press opened the preview). */
  menu?: () => void
}

/** The client box of markup `markupId` on `pageId`, or null when it is not on a shown page. */
export function linkClientRect(
  view: { stack: PageStack; camera: PdfCamera; size: ViewportSize; pickable: PickableMarkups },
  canvasRect: { left: number; top: number },
  markupId: string,
  pageId: string,
): ClientRect | null {
  const slot = view.stack.byId.get(pageId)
  const markup = view.pickable.byPage.get(pageId)?.find((item) => item.id === markupId)
  if (!slot || !markup) return null
  const box = pageBoxToStack(slot, markupBounds(markup))
  const scale = cssPxPerMm(view.camera.zoom)
  const left = (box.minX - view.camera.pan.x) * scale + view.size.width / 2
  const top = view.size.height / 2 - (box.maxY - view.camera.pan.y) * scale
  return {
    left: canvasRect.left + left,
    top: canvasRect.top + top,
    width: Math.max(1, (box.maxX - box.minX) * scale),
    height: Math.max(1, (box.maxY - box.minY) * scale),
  }
}
