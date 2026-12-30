/**
 * The Visual Search box after it is drawn: while the tool runs, the template's box keeps the grips
 * a rectangle markup has (`../edit/grips.ts`: the centre moves it, the corners and sides resize it;
 * no rotate grip, the box stays square to the page) and a released grip boxes the template again.
 * Pure: the grips at a zoom and the box a grip dragged to a page point makes, kept on the page. The
 * box is the tool's, not a markup: nothing goes on the document's history.
 */
import type { Point2 } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf'
import { boxGrips, editBox, type MarkupGrip, type MarkupGripKey } from '../edit/grips'
import type { PdfMarkupBox } from '../model/markup'

export type TemplateBoxGripKey = Exclude<MarkupGripKey, 'rotate'>

export interface TemplateBoxGrip extends MarkupGrip {
  key: TemplateBoxGripKey
}

const markupBoxOf = (box: PdfBox): PdfMarkupBox => ({
  center: { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 },
  widthMm: box.maxX - box.minX,
  heightMm: box.maxY - box.minY,
  rotationDeg: 0,
})

/** The box's grips at a zoom (page mm per CSS pixel): move, four corners, four sides. */
export function templateBoxGrips(box: PdfBox, mmPerPixel: number): TemplateBoxGrip[] {
  return boxGrips(markupBoxOf(box), mmPerPixel).flatMap((grip) =>
    grip.key === 'rotate'
      ? []
      : [
          {
            ...grip,
            key: grip.key as TemplateBoxGripKey,
            label: grip.key === 'move' ? 'Move the Visual Search box' : grip.label,
          },
        ],
  )
}

/**
 * The box after grip `key` was dragged to `point` (page mm), clipped to the page as the tool clips
 * a drawn box; null when nothing of it is left on the page.
 */
export function editTemplateBox(
  box: PdfBox,
  key: TemplateBoxGripKey,
  point: Point2,
  page: { widthMm: number; heightMm: number },
): PdfBox | null {
  const edited = editBox(markupBoxOf(box), key, point, { mmPerPixel: 1 })
  if (!edited) return null
  const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), max)
  const halfW = edited.widthMm / 2
  const halfH = edited.heightMm / 2
  if (key === 'move') {
    // A moved box keeps its size: it stops at the page's edge rather than shrinking there.
    const keep = (c: number, half: number, max: number) =>
      Math.min(Math.max(c, half), Math.max(half, max - half))
    edited.center = {
      x: keep(edited.center.x, halfW, page.widthMm),
      y: keep(edited.center.y, halfH, page.heightMm),
    }
  }
  const next = {
    minX: clamp(edited.center.x - halfW, page.widthMm),
    minY: clamp(edited.center.y - halfH, page.heightMm),
    maxX: clamp(edited.center.x + halfW, page.widthMm),
    maxY: clamp(edited.center.y + halfH, page.heightMm),
  }
  return next.maxX - next.minX > 0 && next.maxY - next.minY > 0 ? next : null
}

/** Whether two boxes are the same (a grip released where it was pressed). */
export const sameBox = (a: PdfBox, b: PdfBox): boolean =>
  a.minX === b.minX && a.minY === b.minY && a.maxX === b.maxX && a.maxY === b.maxY
