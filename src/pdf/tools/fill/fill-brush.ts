/**
 * Fill area's Fill brush: a drag takes every closed face the stroke crosses (Alt-drag removes them,
 * as Illustrator's Shape Builder). While the button is held the stroke keeps its path and the faces
 * crossed so far, traced for the live preview; on release the session adds one operation `{ kind:
 * 'faces', path }` (one undo step). The stroke itself is never part of the selection. The stroke is
 * shared with the Paint bucket's Drag modes (`../../drawing/face-pick.ts`). Pure, page mm.
 */
import type { FaceStroke } from '../../drawing/face-pick'

export {
  beginFaceStroke as beginFillStroke,
  extendFaceStroke as extendFillStroke,
} from '../../drawing/face-pick'

/** A stroke being dragged. */
export type FillStroke = FaceStroke

/** Whether the stroke removes its faces (Alt without Shift; Shift+Alt intersects). */
export const fillStrokeRemoves = (stroke: Pick<FillStroke, 'shift' | 'alt'>): boolean =>
  stroke.alt && !stroke.shift
