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
 * A cloud drawn with one finger drag: the box around what it circles, corner to corner, as the
 * Rectangle tool drags one. A mouse's drag draws one side of the cloud, and so does a finger's
 * that runs along a line, or one after the first point.
 */
export type TouchBox = RectangleToolState

/** A box thinner than this is a side of the cloud drawn along a line. */
const MIN_SIDE_PX = 12

export const startTouchBox = (sample: PdfPagePointer, env: SketchToolEnv): TouchBox =>
  rectangleToolReducer(
    initialRectangleTool(),
    { type: 'drag-start', pointer: sketchPointerOf(sample) },
    env,
  ).state

export const moveTouchBox = (box: TouchBox, sample: PdfPagePointer, env: SketchToolEnv): TouchBox =>
  rectangleToolReducer(box, { type: 'move', pointer: sketchPointerOf(sample) }, env).state

/** The box's corners in order, or null while it is too thin to be one. */
export function touchBoxPoints(box: TouchBox, mmPerPixel: number): Point2[] | null {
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
