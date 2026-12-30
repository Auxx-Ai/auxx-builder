/**
 * An image XObject the color modes cannot decode (JPEG 2000, CCITT, a `/Mask`, `PSA-4` item 1)
 * drawn by PDFium: the color-processing library writes a one-page PDF whose page, `width` by
 * `height` points, draws only that image over its whole box, and the page is rendered here at one
 * pixel per point on a transparent bitmap, so each pixel is one of the image's samples, its masks
 * applied.
 *
 * Runs where PDFium was loaded: the browser worker of `pdf.pdfium-read` (`./pdfium-job.ts`) or Node.
 */
import type { PdfiumModule } from './pdfium-module'

/** `FPDF_REVERSE_BYTE_ORDER` (RGBA instead of BGRA) and `FPDF_RENDER_NO_SMOOTHIMAGE`. */
const RENDER_FLAGS = 0x10 | 0x2000

/** Pixels as the color modes take them: RGBA, not premultiplied, rows top to bottom. */
export interface PdfiumImagePixels {
  width: number
  height: number
  data: Uint8ClampedArray
}

/** The first page of `bytes` rendered at `width` by `height` pixels; throws when PDFium cannot. */
export function renderPdfiumImagePage(
  M: PdfiumModule,
  bytes: Uint8Array,
  width: number,
  height: number,
): PdfiumImagePixels {
  const { X } = M
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1)
    throw new RangeError('The image has no size.')
  const file = X.malloc(bytes.byteLength)
  M.heapU8().set(bytes, file)
  let doc = 0
  let page = 0
  let bitmap = 0
  try {
    doc = X.FPDF_LoadMemDocument(file, bytes.byteLength, 0)
    if (!doc) throw new Error('PDFium could not open the image.')
    page = X.FPDF_LoadPage(doc, 0)
    if (!page) throw new Error('PDFium could not read the image.')
    // BGRA (alpha 1), cleared to transparent; written as RGBA by the render flags.
    bitmap = X.FPDFBitmap_Create(width, height, 1)
    if (!bitmap) throw new Error('The image is too large to decode.')
    X.FPDFBitmap_FillRect(bitmap, 0, 0, width, height, 0)
    X.FPDF_RenderPageBitmap(bitmap, page, 0, 0, width, height, 0, RENDER_FLAGS)
    const buffer = X.FPDFBitmap_GetBuffer(bitmap)
    const stride = X.FPDFBitmap_GetStride(bitmap)
    const heap = M.heapU8()
    const data = new Uint8ClampedArray(width * height * 4)
    for (let y = 0; y < height; y++) {
      const row = buffer + y * stride
      data.set(heap.subarray(row, row + width * 4), y * width * 4)
    }
    return { width, height, data }
  } finally {
    if (bitmap) X.FPDFBitmap_Destroy(bitmap)
    if (page) X.FPDF_ClosePage(page)
    if (doc) X.FPDF_CloseDocument(doc)
    X.free(file)
  }
}
