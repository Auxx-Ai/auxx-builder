/**
 * The sheet picker's large preview: where a page's mm land on its picture, as fractions of the
 * picture (0 to 1, Y down), whatever the page's turn.
 */
import type { Point2 } from '../../geometry/vec2'
import { type PdfRotation } from '../../integrations/pdf'
import { pageMmToShownMm, shownSizeMm } from '../../integrations/pdf/page-geometry'

/** The page as its picture shows it: its unrotated size and its turn. */
export interface PreviewPageFrame {
  widthMm: number
  heightMm: number
  rotation: PdfRotation
}

/** Page mm (Y up, unrotated) to the fraction of the picture they land on. */
export function pagePointOnPicture(frame: PreviewPageFrame, point: Point2): Point2 {
  const shown = pageMmToShownMm(frame, frame.rotation, point)
  const size = shownSizeMm(frame, frame.rotation)
  return { x: shown.x / size.widthMm, y: shown.y / size.heightMm }
}

/** A box of page mm as its four corners on the picture, in the box's order round it. */
export function pageBoxOnPicture(
  frame: PreviewPageFrame,
  box: { minX: number; minY: number; maxX: number; maxY: number },
): Point2[] {
  return [
    { x: box.minX, y: box.minY },
    { x: box.maxX, y: box.minY },
    { x: box.maxX, y: box.maxY },
    { x: box.minX, y: box.maxY },
  ].map((corner) => pagePointOnPicture(frame, corner))
}

/** The preview's title: "Page 3" on a plain PDF, the sheet's number and title on a project. */
export function sheetPickerPreviewTitle(
  entry: { number: string; title: string },
  noun: 'sheet' | 'page',
): string {
  if (noun === 'page') return `Page ${entry.number}`
  return entry.title ? `${entry.number} · ${entry.title}` : entry.number
}
