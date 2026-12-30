/**
 * Images as pages: a small PDF written with pdf-lib, a page per image, and handed to the paths that
 * already take a PDF (Open, Insert pages), as File › New PDF writes blank pages (`blank-pdf.ts`).
 * Decision 4 stands: nothing is written into the original PDF. The image is the page's content, not
 * a markup.
 *
 * The images come from `importImageFile` (PNG or JPEG bytes, upright, with their paper size); the
 * layout of each page is `imagePageLayout` (`image-pages.ts`).
 */
import {
  clip,
  endPath,
  PDFDocument,
  PDFHexString,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
} from 'pdf-lib'
import type { PdfImageMediaType } from '../model/stamp'
import { type ImagePagesOptions, imagePageLayout } from './image-pages'

/** One image to write as a page (`ImportedImage` has these). */
export interface ImagePageSource {
  bytes: Uint8Array
  mediaType: PdfImageMediaType
  sizeMm: { widthMm: number; heightMm: number }
}

const randomHex = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase()

/**
 * The bytes of a PDF with one page per image, in order. It carries a new file identifier, so two
 * PDFs of the same images are two documents (the session finds an open document by its hash).
 */
export async function createImagesPdf(
  images: readonly ImagePageSource[],
  options: ImagePagesOptions,
  title: string,
): Promise<Uint8Array> {
  if (!images.length) throw new Error('There is no image to make a page of.')
  const pdf = await PDFDocument.create()
  for (const image of images) {
    const layout = imagePageLayout(image.sizeMm, options)
    const page = pdf.addPage([layout.widthPt, layout.heightPt])
    const embedded =
      image.mediaType === 'image/png'
        ? await pdf.embedPng(image.bytes)
        : await pdf.embedJpg(image.bytes)
    if (layout.clip) {
      const { x, y, width, height } = layout.clip
      // Fill: what reaches past the margins is cut off.
      page.pushOperators(pushGraphicsState(), rectangle(x, y, width, height), clip(), endPath())
    }
    page.drawImage(embedded, layout.image)
    if (layout.clip) page.pushOperators(popGraphicsState())
  }
  pdf.setTitle(title)
  pdf.setCreator('Auxx PDF')
  const id = PDFHexString.of(randomHex())
  pdf.context.trailerInfo.ID = pdf.context.obj([id, id])
  return pdf.save()
}
