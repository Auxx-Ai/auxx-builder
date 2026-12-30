/**
 * The board Navigator's model. Pure: no React.
 *
 * **The frame** is the part of the board the miniature shows: the board's content bounds
 * (`boardPageContentBounds`: clips, strips, markups) plus a margin, board mm Y up. **Picture
 * coordinates** are the PDF Navigator's (`src/pdf/view/navigator.ts`): X right and Y down from the
 * picture's top-left corner, 0 to 1 across each edge, so its pointer helpers (`navigatorPointAt`,
 * `isInNavigatorRect`, `navigatorWheelDeltaPx`) serve here too. The cameras it makes are the
 * board's (`board-camera.ts`), handed to `operations.updateCamera` as the canvas's pan and wheel
 * steps are (N8): a click centres the view there, a drag of the rectangle pans, the wheel zooms
 * about the pointer, a double-click fits the board.
 */
import type { BoardBox, BoardPoint } from '../../../board/model'
import { wheelZoom } from '../../../scene/ortho-pan-zoom'
import { cssPxPerMm, zoomAbout } from '../../view/page-layout'
import type { NavigatorPoint, NavigatorRect } from '../../view/navigator'
import type { PdfCamera } from '../../workspace/contracts'
import { type BoardViewport, clampBoardZoom, visibleBoardBox } from '../board-camera'

/** Adjustable values of the board Navigator. */
export const BOARD_NAVIGATOR = Object.freeze({
  /** The margin around the content, a share of its longer side. */
  marginShare: 0.05,
  /** The smallest margin, board mm. */
  minMarginMm: 20,
  /** The tallest picture, a multiple of its width (a tall board narrows instead). */
  maxHeightRatio: 1.5,
})

/** The miniature's size, CSS px. */
export interface BoardNavigatorSize {
  width: number
  height: number
}

/**
 * The frame the miniature shows (board mm, `x`/`y` its lower-left corner): `bounds` (min and max
 * corners, as `boardPageContentBounds` gives them) plus the margin; null for an empty board.
 */
export function boardNavigatorFrame(
  bounds: { minX: number; minY: number; maxX: number; maxY: number } | null,
): BoardBox | null {
  if (!bounds) return null
  const width = bounds.maxX - bounds.minX
  const height = bounds.maxY - bounds.minY
  if (!(width >= 0 && height >= 0)) return null
  const margin = Math.max(
    BOARD_NAVIGATOR.minMarginMm,
    Math.max(width, height) * BOARD_NAVIGATOR.marginShare,
  )
  return {
    x: bounds.minX - margin,
    y: bounds.minY - margin,
    width: width + 2 * margin,
    height: height + 2 * margin,
  }
}

/** The picture for a section `widthPx` wide: the frame's shape, at most `maxHeightRatio` tall. */
export function boardNavigatorSize(frame: BoardBox, widthPx: number): BoardNavigatorSize {
  if (!(widthPx > 0) || !(frame.width > 0) || !(frame.height > 0)) return { width: 0, height: 0 }
  const aspect = frame.height / frame.width
  const height = Math.min(widthPx * aspect, widthPx * BOARD_NAVIGATOR.maxHeightRatio)
  return { width: Math.round(height / aspect), height: Math.round(height) }
}

/** The camera that paints `frame` onto a canvas of `size` (the board painter's input). */
export function boardNavigatorPaintCamera(frame: BoardBox, size: BoardNavigatorSize): PdfCamera {
  const pxPerMm = frame.width > 0 ? size.width / frame.width : 1
  return {
    zoom: pxPerMm / cssPxPerMm(1),
    pan: { x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 },
  }
}

/** A board point (mm) as a picture point. */
export function boardToNavigator(frame: BoardBox, p: BoardPoint): NavigatorPoint {
  return {
    x: (p.x - frame.x) / frame.width,
    y: (frame.y + frame.height - p.y) / frame.height,
  }
}

/** A picture point as a board point (mm). */
export function navigatorToBoard(frame: BoardBox, point: NavigatorPoint): BoardPoint {
  return {
    x: frame.x + point.x * frame.width,
    y: frame.y + frame.height - point.y * frame.height,
  }
}

/** The part the canvas shows (`visibleBoardBox`) on the picture; null without a viewport. */
export function boardNavigatorRect(
  frame: BoardBox,
  camera: PdfCamera,
  viewport: BoardViewport,
): NavigatorRect | null {
  if (!(viewport.width > 0) || !(viewport.height > 0)) return null
  const box = visibleBoardBox(camera, viewport)
  const topLeft = boardToNavigator(frame, { x: box.x, y: box.y + box.height })
  return {
    x: topLeft.x,
    y: topLeft.y,
    width: box.width / frame.width,
    height: box.height / frame.height,
  }
}

/** A click at `point`: the view centred there, at the same zoom. */
export function boardNavigatorCenterCamera(
  frame: BoardBox,
  camera: PdfCamera,
  point: NavigatorPoint,
): PdfCamera {
  return { zoom: camera.zoom, pan: navigatorToBoard(frame, point) }
}

/** A drag of the rectangle by `delta` (picture fractions) from the camera at the press. */
export function boardNavigatorDragCamera(
  frame: BoardBox,
  start: PdfCamera,
  delta: NavigatorPoint,
): PdfCamera {
  return {
    zoom: start.zoom,
    pan: {
      x: start.pan.x + delta.x * frame.width,
      y: start.pan.y - delta.y * frame.height,
    },
  }
}

/**
 * A wheel step of `deltaY` (CSS px, down positive: zooms out) about the picture point under the
 * pointer, as the canvas's Ctrl/⌘-wheel (`wheelZoom`, within the board's zoom limits): that board
 * point keeps its place on the canvas.
 */
export function boardNavigatorWheelCamera(
  frame: BoardBox,
  camera: PdfCamera,
  point: NavigatorPoint,
  deltaY: number,
): PdfCamera {
  return zoomAbout(
    camera,
    clampBoardZoom(wheelZoom(camera.zoom, deltaY)),
    navigatorToBoard(frame, point),
  )
}
