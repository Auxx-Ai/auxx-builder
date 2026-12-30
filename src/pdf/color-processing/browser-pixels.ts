/**
 * The browser's decoding of a PNG or JPEG to pixels for the color modes (`./pixels`): an
 * `ImageBitmap` drawn on a canvas (an `OffscreenCanvas` where there is one, so it also runs in a
 * worker) and read back unpremultiplied. A PDF's image the library cannot decode (JPEG 2000,
 * JBIG2, CCITT, a `/Mask`) is drawn by PDFium in the `pdf.pdfium-read` worker instead
 * (`rasterizeBrowserImage`, `PSA-4` item 1).
 */
import type { PdfImageRasterizer } from './pdf'
import type { RgbaPixels } from './pixels'

/**
 * A one-page PDF drawing one image, drawn by PDFium in a worker (loaded on first use, never with
 * the page); rejects where the worker or its WASM cannot run.
 */
export const rasterizeBrowserImage: PdfImageRasterizer = async (pdf, width, height) => {
  const { rasterizePdfImage } = await import('../../integrations/pdf/pdfium/pdfium-job')
  return rasterizePdfImage(pdf, width, height)
}

/** The pixels of a PNG or JPEG; rejects when the browser cannot decode it. */
export async function decodeBrowserPixels(
  bytes: Uint8Array,
  mediaType: string,
): Promise<RgbaPixels> {
  const bitmap = await createImageBitmap(new Blob([bytes.slice()], { type: mediaType }), {
    premultiplyAlpha: 'none',
    colorSpaceConversion: 'none',
  })
  try {
    const { width, height } = bitmap
    const canvas =
      typeof OffscreenCanvas === 'function'
        ? new OffscreenCanvas(width, height)
        : Object.assign(globalThis.document.createElement('canvas'), { width, height })
    const context = canvas.getContext('2d') as
      | OffscreenCanvasRenderingContext2D
      | CanvasRenderingContext2D
      | null
    if (!context) throw new Error('The picture could not be decoded.')
    context.drawImage(bitmap, 0, 0)
    const { data } = context.getImageData(0, 0, width, height)
    canvas.width = 0
    canvas.height = 0
    return { width, height, data }
  } finally {
    bitmap.close()
  }
}
