/**
 * The board's camera: the board is unbounded paper mm, Y up, on the PDF view's `PdfCamera` (`zoom`
 * a share of actual size, 1 drawing one paper millimetre as one millimetre of the screen; `pan` the
 * board point at the canvas's centre). The mapping is the page view's (`screenToStack`,
 * `zoomAbout`, `fitPageCamera`, `visibleRect` in `page-layout.ts`): the board is one unbounded
 * stack. Only the way back to the screen and the board's fit margin are the board's own. Pure.
 */
import { boardItemFrame } from '../../board/connectors'
import type { BoardBox, BoardItem, BoardPoint } from '../../board/model'
import type { PdfCamera } from '../workspace/contracts'
import {
  clampPdfZoom,
  cssPxPerMm,
  fitPageCamera,
  screenToStack,
  visibleRect,
  zoomAbout,
} from '../view/page-layout'

/** Adjustable values of the board's camera; its zoom limits are the page view's (`PDF_VIEW`). */
export const BOARD_CAMERA = Object.freeze({
  /** The margin around what Fit shows, CSS px. */
  fitMarginPx: 48,
})

export const clampBoardZoom = clampPdfZoom

/** The canvas's size, CSS px. */
export interface BoardViewport {
  width: number
  height: number
}

/** Board mm → CSS px of the canvas (y down). */
export function boardToScreen(
  camera: PdfCamera,
  viewport: BoardViewport,
  p: BoardPoint,
): BoardPoint {
  const s = cssPxPerMm(camera.zoom)
  return {
    x: (p.x - camera.pan.x) * s + viewport.width / 2,
    y: (camera.pan.y - p.y) * s + viewport.height / 2,
  }
}

/** CSS px of the canvas → board mm. */
export const screenToBoard: (
  camera: PdfCamera,
  viewport: BoardViewport,
  p: BoardPoint,
) => BoardPoint = screenToStack

/** The board's part the canvas shows, board mm. */
export function visibleBoardBox(camera: PdfCamera, viewport: BoardViewport): BoardBox {
  const box = visibleRect(camera, viewport)
  return { x: box.minX, y: box.minY, width: box.maxX - box.minX, height: box.maxY - box.minY }
}

/** The camera zoomed by `factor` keeping the board point under `screen` (CSS px) in place. */
export function zoomAt(
  camera: PdfCamera,
  viewport: BoardViewport,
  screen: BoardPoint,
  factor: number,
): PdfCamera {
  return zoomAbout(
    camera,
    clampBoardZoom(camera.zoom * factor),
    screenToStack(camera, viewport, screen),
  )
}

/** The camera panned by a screen drag of `delta` CSS px. */
export function panBy(camera: PdfCamera, delta: BoardPoint): PdfCamera {
  const s = cssPxPerMm(camera.zoom)
  return {
    zoom: camera.zoom,
    pan: { x: camera.pan.x - delta.x / s, y: camera.pan.y + delta.y / s },
  }
}

/** The camera showing `box` whole (board mm) with the fit margin; null for an empty box. */
export function fitBox(box: BoardBox | null, viewport: BoardViewport): PdfCamera | null {
  if (!box || !(box.width > 0 || box.height > 0)) return null
  return fitPageCamera(
    { left: box.x, right: box.x + box.width, bottom: box.y, top: box.y + box.height },
    viewport,
    BOARD_CAMERA.fitMarginPx,
  )
}

/**
 * The bounds of items `ids` as drawn (board mm), a clip's page turned by its `rotationOf`; null
 * when none of them has a frame (connectors have none).
 */
export function boardItemsBox(
  items: readonly BoardItem[],
  ids: readonly string[],
  rotationOf: (documentId: string, pageId: string) => number,
): BoardBox | null {
  const wanted = new Set(ids)
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const item of items) {
    if (!wanted.has(item.id)) continue
    const frame = boardItemFrame(
      item,
      item.kind === 'clip' ? rotationOf(item.source.documentId, item.source.pageId) : 0,
    )
    for (const point of frame?.outline ?? []) {
      minX = Math.min(minX, point.x)
      minY = Math.min(minY, point.y)
      maxX = Math.max(maxX, point.x)
      maxY = Math.max(maxY, point.y)
    }
  }
  return minX <= maxX ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY } : null
}

/**
 * The camera that reveals `box` (a Contents row's click): centred on it at the same zoom when it
 * fits the canvas with the fit margin, else fitted to it.
 */
export function revealBoxCamera(
  camera: PdfCamera,
  viewport: BoardViewport,
  box: BoardBox,
): PdfCamera {
  const pan = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const s = cssPxPerMm(camera.zoom)
  const margin = 2 * BOARD_CAMERA.fitMarginPx
  const fits =
    box.width * s <= viewport.width - margin && box.height * s <= viewport.height - margin
  return fits ? { zoom: camera.zoom, pan } : (fitBox(box, viewport) ?? { zoom: camera.zoom, pan })
}
