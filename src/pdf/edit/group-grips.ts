/**
 * The grips of a selected markup group (PDF-4 brief, P4-f). Pure: which grips a group has at a
 * zoom, and the transform a grip dragged to a page point makes. The page view draws them with the
 * building editor's `AnnotationGrips` (`markup-grips.tsx`); the release saves one
 * `transformMarkupsMutation` over every member (one undo step; a whole group's `rotationDeg`
 * follows the turn).
 *
 * - A centre grip at the middle of the group's extent that moves the group.
 * - A round rotate grip above the extent's top side that turns the group about that middle, the
 *   turn measured from straight up (Shift: in `MARKUP_GRIP_POLICY.rotateStepDeg` steps).
 * Members are not resized from the group (Bluebeam's group handles scale; Scale (`RE`) does here).
 */
import { rotationAbout, type Transform2D, translation } from '../../editor/actions/transform'
import type { Point2 } from '../../geometry/vec2'
import { markupExtent } from '../commands/markups'
import type { PdfMarkup } from '../model/markup'
import {
  MARKUP_GRIP_POLICY,
  type MarkupGrip,
  type MarkupGripPointer,
  rotationToPointer,
} from './grips'

export type GroupGripKey = 'move' | 'rotate'

/** The middle and extent of the members (page mm), or null without members. */
export function groupExtent(
  markups: readonly PdfMarkup[],
): { center: Point2; minX: number; minY: number; maxX: number; maxY: number } | null {
  if (!markups.length) return null
  const extents = markups.map(markupExtent)
  const minX = Math.min(...extents.map((e) => e.minX))
  const minY = Math.min(...extents.map((e) => e.minY))
  const maxX = Math.max(...extents.map((e) => e.maxX))
  const maxY = Math.max(...extents.map((e) => e.maxY))
  return { center: { x: (minX + maxX) / 2, y: (minY + maxY) / 2 }, minX, minY, maxX, maxY }
}

/** The group's grips at `mmPerPixel` (page mm per CSS pixel). */
export function groupGrips(
  markups: readonly PdfMarkup[],
  mmPerPixel: number,
): (MarkupGrip & { key: GroupGripKey })[] {
  const extent = groupExtent(markups)
  if (!extent) return []
  return [
    { key: 'move', point: extent.center, label: 'Move group', cursor: 'move' },
    {
      key: 'rotate',
      point: {
        x: extent.center.x,
        y: extent.maxY + MARKUP_GRIP_POLICY.rotateOffsetPx * mmPerPixel,
      },
      label: 'Rotate group',
      shape: 'round',
      cursor: 'grab',
    },
  ]
}

/**
 * The transform a group grip dragged to `point` makes, against the members as they were when the
 * drag started; null for no change (the pointer on the middle).
 */
export function groupGripTransform(
  markups: readonly PdfMarkup[],
  key: GroupGripKey,
  point: Point2,
  pointer: Pick<MarkupGripPointer, 'shiftKey'> = {},
): Transform2D | null {
  const extent = groupExtent(markups)
  if (!extent) return null
  const { center } = extent
  const dx = point.x - center.x
  const dy = point.y - center.y
  if (key === 'move') return Math.hypot(dx, dy) < 1e-9 ? null : translation({ x: dx, y: dy })
  const degrees = rotationToPointer(center, point, !!pointer.shiftKey)
  if (degrees === null || Math.abs(degrees) < 1e-9) return null
  return rotationAbout(center, (degrees * Math.PI) / 180)
}
