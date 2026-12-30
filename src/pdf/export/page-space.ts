/**
 * Page millimetres → PDF user space for export (PDF-2 brief, P2-l). Markups are saved in page mm
 * from the lower-left corner of the unrotated page box (`src/integrations/pdf/page-geometry.ts`);
 * annotations and appearance streams are written in the page's user space, which is the page box
 * origin plus points times `UserUnit`. A page's `/Rotate` needs no conversion: user space is the
 * unrotated page.
 */
import { PDFArray, PDFName, PDFNumber, type PDFPage } from 'pdf-lib'
import type { Point2 } from '../../geometry/vec2'
import {
  type PdfBox,
  type PdfPageFrame,
  mmPerUserUnit,
  pageMmToUserSpace,
} from '../../integrations/pdf/page-geometry'

/** One page's conversion from page mm to user space. */
export interface PageSpace {
  frame: PdfPageFrame
  /** User-space units per page mm (uniform: the conversion is a scale and a translation). */
  unitsPerMm: number
  toUser(point: Point2): Point2
  /** A page-mm box as a user-space `[x0, y0, x1, y1]`. */
  rectOf(box: PdfBox): [number, number, number, number]
}

export function pageSpace(frame: PdfPageFrame): PageSpace {
  const unitsPerMm = 1 / mmPerUserUnit(frame)
  return {
    frame,
    unitsPerMm,
    toUser: (point) => pageMmToUserSpace(frame, point),
    rectOf(box) {
      const a = pageMmToUserSpace(frame, { x: box.minX, y: box.minY })
      const b = pageMmToUserSpace(frame, { x: box.maxX, y: box.maxY })
      return [a.x, a.y, b.x, b.y]
    },
  }
}

/** A page box array as `[x0, y0, x1, y1]` with x0 ≤ x1 and y0 ≤ y1, or null. */
function boxOf(
  page: PDFPage,
  key: 'MediaBox' | 'CropBox',
): [number, number, number, number] | null {
  // Page boxes are inheritable; pdf-lib's leaf resolves the inheritance.
  const value = key === 'MediaBox' ? page.node.MediaBox() : page.node.CropBox()
  if (!(value instanceof PDFArray) || value.size() < 4) return null
  const n = [0, 1, 2, 3].map((i) => {
    const item = value.lookup(i)
    return item instanceof PDFNumber ? item.asNumber() : Number.NaN
  })
  if (n.some((v) => !Number.isFinite(v))) return null
  return [Math.min(n[0], n[2]), Math.min(n[1], n[3]), Math.max(n[0], n[2]), Math.max(n[1], n[3])]
}

/**
 * The frame pdf.js reads for a page (`PDFPageProxy.view` and `userUnit`): the crop box clipped to
 * the media box, and the page's `UserUnit`. The document's page sizes were measured from this frame
 * when the PDF was opened, so markups land where they were drawn.
 */
export function pdfLibPageFrame(page: PDFPage): PdfPageFrame {
  const media = boxOf(page, 'MediaBox') ?? [0, 0, 612, 792]
  const crop = boxOf(page, 'CropBox')
  let view = media
  if (crop) {
    const clipped: [number, number, number, number] = [
      Math.max(crop[0], media[0]),
      Math.max(crop[1], media[1]),
      Math.min(crop[2], media[2]),
      Math.min(crop[3], media[3]),
    ]
    if (clipped[2] > clipped[0] && clipped[3] > clipped[1]) view = clipped
  }
  const unit = page.node.get(PDFName.of('UserUnit'))
  const userUnit = unit instanceof PDFNumber && unit.asNumber() > 0 ? unit.asNumber() : 1
  return { view, userUnit }
}
