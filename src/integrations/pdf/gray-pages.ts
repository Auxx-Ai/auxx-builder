/**
 * Pages rendered as grayscale bitmaps for Compare (job `pdf.compare`): the unrotated page (its
 * `/Rotate` ignored, so the bitmap is in the frame of page mm), on white, one byte per pixel (0
 * black, 255 white), rows from the top.
 *
 * The canvas comes from the open document's own canvas factory, so the same code draws on the
 * page (DOM canvases), in a Web Worker (`OffscreenCanvas`es through `workerDrawing()`) and in Node
 * tests (pdf.js's Node canvas).
 *
 * Form values are drawn as on the page (`./form-storage`): the page is rendered with
 * `ENABLE_STORAGE` after `forms.prepare`, so Compare sees filled answers. A caller that draws
 * fields itself (an owned form, form authoring FA18) paints them with `paint` before the pixels are
 * read.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { PDF_ANNOTATION_MODE_ENABLE_STORAGE, type PdfFormStorage } from './form-storage'
import { pageSizeMm } from './page-geometry'

/** One page as a grayscale bitmap. */
export interface PdfGrayPage {
  pageIndex: number
  widthPx: number
  heightPx: number
  /** `widthPx × heightPx` bytes, 0 black to 255 white, rows from the top. */
  pixels: Uint8Array
  /** Pixels per mm, across and down. */
  pxPerMm: number
  /** The unrotated page box, mm. */
  widthMm: number
  heightMm: number
}

/**
 * Paints over a rendered page before it turns gray: `context` is the page's canvas (origin top-left,
 * Y down, identity transform), drawn at `pxPerMm` with the unrotated page `heightMm` tall.
 */
export type PdfGrayPagePaint = (context: unknown, pxPerMm: number, heightMm: number) => void

/** Pixels per mm for a page of this size (the caller's resolution policy). */
export type PdfGrayResolution = (widthMm: number, heightMm: number) => number

interface CanvasAndContext {
  canvas: { width: number; height: number } | null
  context: {
    getImageData(x: number, y: number, w: number, h: number): { data: Uint8ClampedArray }
  } | null
}
interface CanvasFactory {
  create(width: number, height: number): CanvasAndContext
  destroy(entry: CanvasAndContext): void
}

/** RGBA to gray (Rec. 601 luma in integers), into `out`. */
export function rgbaToGray(rgba: Uint8ClampedArray | Uint8Array, out: Uint8Array): Uint8Array {
  for (let p = 0, i = 0; p < out.length; p++, i += 4)
    out[p] = (rgba[i] * 77 + rgba[i + 1] * 150 + rgba[i + 2] * 29 + 128) >> 8
  return out
}

/**
 * Page `pageIndex` (from 0) of an open document as a grayscale bitmap at the resolution
 * `resolution` gives for its size, with the form values of `forms` when given. Rejects with a
 * `RangeError` for a page the file does not have.
 */
export async function renderGrayPage(
  document: PDFDocumentProxy,
  pageIndex: number,
  resolution: PdfGrayResolution,
  forms?: PdfFormStorage,
  paint?: PdfGrayPagePaint,
): Promise<PdfGrayPage> {
  if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= document.numPages)
    throw new RangeError(`No page ${pageIndex} in this PDF.`)
  const proxy = await document.getPage(pageIndex + 1)
  await forms?.prepare(pageIndex)
  const { widthMm, heightMm } = pageSizeMm({ view: [...proxy.view], userUnit: proxy.userUnit || 1 })
  const wanted = resolution(widthMm, heightMm)
  const widthPx = Math.max(1, Math.round(widthMm * wanted))
  const pxPerMm = widthPx / widthMm
  const heightPx = Math.max(1, Math.round(heightMm * pxPerMm))
  const unit = proxy.getViewport({ scale: 1, rotation: 0 })
  const viewport = proxy.getViewport({ scale: widthPx / unit.width, rotation: 0 })
  const factory = (document as unknown as { canvasFactory: CanvasFactory }).canvasFactory
  const entry = factory.create(widthPx, heightPx)
  try {
    await proxy.render({
      canvas: entry.canvas as unknown as HTMLCanvasElement,
      canvasContext: entry.context as unknown as CanvasRenderingContext2D,
      viewport,
      background: '#ffffff',
      annotationMode: PDF_ANNOTATION_MODE_ENABLE_STORAGE,
    }).promise
    paint?.(entry.context, pxPerMm, heightMm)
    const rgba = entry.context!.getImageData(0, 0, widthPx, heightPx).data
    const pixels = rgbaToGray(rgba, new Uint8Array(widthPx * heightPx))
    return { pageIndex, widthPx, heightPx, pixels, pxPerMm, widthMm, heightMm }
  } finally {
    factory.destroy(entry)
    proxy.cleanup()
  }
}
