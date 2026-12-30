/**
 * Drag move of selected markups (PDF-2 brief, P2-j; decision 5): a press on a selected markup and a
 * drag moves the selection by the pointer's travel in page mm; with ⌘/Ctrl or Alt held at the
 * release it copies instead (the design's Meta-drag duplicate). One placement of the shared Move
 * target, so the rules are the Move tool's: one page, locked markups refuse a move, a result off
 * the page is refused after the drop with the reason. With Stitch on, the context's `stitch` names
 * the pressed sheet, and a selection over the plan's sheets moves whole.
 */
import type { Point2 } from '../../geometry/vec2'
import { selectedGroupId } from '../commands/group-rules'
import type { PdfDocument } from '../model/document'
import {
  extentMovingPoints,
  type PdfMovingPoint,
  type PdfPointSnap,
  pressedMovingPoints,
  snapPdfPoint,
} from '../snap/provider'
import { groupExtent } from './group-grips'
import {
  MARKUP_MOVE_TARGET,
  type MarkupModifyCommit,
  type MarkupModifyContext,
  type MarkupModifyPreview,
} from './modify-target'

export type MarkupDragResult = { commit: MarkupModifyCommit } | { error: string } | null

const tool = (copy: boolean) => (copy ? ('copy' as const) : ('move' as const))

const edit = (copy: boolean, delta: Point2) => ({
  tool: tool(copy),
  delta,
  displacements: [delta],
})

const isZero = (delta: Point2) => Math.hypot(delta.x, delta.y) < 1e-9

/** The drop of a drag by `delta` (page mm): the commit, the refusal, or null for no travel. */
export function markupDragDrop(
  context: MarkupModifyContext,
  delta: Point2,
  copy: boolean,
): MarkupDragResult {
  if (isZero(delta)) return null
  const members = MARKUP_MOVE_TARGET.members(context, tool(copy))
  if ('refusal' in members) return { error: members.refusal }
  try {
    return { commit: MARKUP_MOVE_TARGET.apply(context, members.members, edit(copy, delta)).commit }
  } catch (error) {
    return { error: MARKUP_MOVE_TARGET.refusalOf(error) ?? 'The markups could not be moved.' }
  }
}

/** What the drag shows: the markups at `delta`, or the reason the drop would be refused. */
export function markupDragPreview(
  context: MarkupModifyContext,
  delta: Point2,
  copy: boolean,
): { markups: MarkupModifyPreview; error: string } {
  const members = MARKUP_MOVE_TARGET.members(context, tool(copy))
  if ('refusal' in members) return { markups: [], error: members.refusal }
  const result = MARKUP_MOVE_TARGET.preview(context, members.members, edit(copy, delta))
  if (!result) return { markups: [], error: '' }
  if ('error' in result) return { markups: [], error: result.error }
  return { markups: result, error: '' }
}

/**
 * The points a drag of the selection pressed on `itemId` at `press` snaps by: the pressed markup's
 * own snap points, of several selected markups the pressed one's only; a group dragged as a whole
 * by the corners and center of its box. A press on one of them drags by that point alone
 * (`pressedMovingPoints`).
 */
export function markupDragPoints(
  document: PdfDocument,
  ids: readonly string[],
  itemId: string,
  press: Point2,
  radiusMm: number,
  snap: Pick<PdfPointSnap, 'ownPoints'> = snapPdfPoint,
): PdfMovingPoint[] {
  const records = document.records
  if (ids.length > 1 && selectedGroupId(records, ids)) {
    const wanted = new Set(ids)
    const extent = groupExtent(records.markups.filter((m) => wanted.has(m.id)))
    if (extent) return pressedMovingPoints(extentMovingPoints(extent), press, radiusMm)
  }
  const pressed = records.markups.find((m) => m.id === itemId)
  return pressedMovingPoints(pressed ? snap.ownPoints(document, pressed) : [], press, radiusMm)
}
