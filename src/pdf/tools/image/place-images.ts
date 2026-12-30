/**
 * Images placed without the Image tool: a drop on a page and a paste give a place, so the images
 * become markups at once, each at its paper size fitted to the page. Several are placed in a
 * cascade from the point (Q10); the caller commits the drafts as one undo step.
 */
import { PDF_IMAGE } from '../../../config/pdf-policy'
import type { Point2 } from '../../../geometry/vec2'
import type { PdfMarkupStyle } from '../../model/markup'
import type { PdfMarkupDraft } from '../common'
import { cascadedBoxes } from '../stamp/placement'
import { imageInputSizeMm, type PdfImageInput } from './image-file'
import { imageDraft } from './image-tool'

/**
 * The drafts of `images` on `page`: the first centered on `at` (page mm; null: the page's center),
 * the next ones stepped `PDF_IMAGE.cascadeMm` right and down.
 */
export function placedImageDrafts(
  images: readonly PdfImageInput[],
  page: { id: string; widthMm: number; heightMm: number },
  at: Point2 | null,
  style: PdfMarkupStyle,
): PdfMarkupDraft[] {
  const boxes = cascadedBoxes(
    images.map(imageInputSizeMm),
    page,
    at ?? { x: page.widthMm / 2, y: page.heightMm / 2 },
    PDF_IMAGE.cascadeMm,
  )
  return images.map((image, index) => imageDraft({ image, style }, page.id, boxes[index]))
}
