import {
  initialRectangleTool,
  type RectangleToolState,
  rectangleToolReducer,
} from '../../../editor/sketch/rectangle-tool'
import type { SketchToolEnv } from '../../../editor/sketch/tool-types'
import type { Point2 } from '../../../geometry/vec2'
import type { PdfPagePointer } from '../common'
import { sketchPointerOf } from './sketch-bridge'

/**
 * A cloud drawn with one drag (mouse, pen or finger): the box around what it circles, corner to
 * corner, as the Rectangle tool drags one. It is saved as a cloud of four points, so its points are
 * moved, added and removed like any cloud's. A drag along a line, or one after the first point,
 * draws one side of the cloud.
 */
export type DragBox = RectangleToolState

/** A box thinner than this is a side of the cloud drawn along a line. */
const MIN_SIDE_PX = 12

export const startDragBox = (sample: PdfPagePointer, env: SketchToolEnv): DragBox =>
  rectangleToolReducer(
    initialRectangleTool(),
    { type: 'drag-start', pointer: sketchPointerOf(sample) },
    env,
  ).state

export const moveDragBox = (box: DragBox, sample: PdfPagePointer, env: SketchToolEnv): DragBox =>
  rectangleToolReducer(box, { type: 'move', pointer: sketchPointerOf(sample) }, env).state

/** The box's corners in order, or null while it is too thin to be one. */
export function dragBoxPoints(box: DragBox, mmPerPixel: number): Point2[] | null {
  const { first, live } = box
  if (!first || !live) return null
  const least = MIN_SIDE_PX * mmPerPixel
  if (Math.abs(live.x - first.x) < least || Math.abs(live.y - first.y) < least) return null
  return [
    { x: first.x, y: first.y },
    { x: live.x, y: first.y },
    { x: live.x, y: live.y },
    { x: first.x, y: live.y },
  ]
}
