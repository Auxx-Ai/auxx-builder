/**
 * The text of chosen pages of an open pdf.js document, for the text scan job (`pdf.text-scan`):
 * each page's runs in page millimetres on the unrotated page (`./text`) with the page's unrotated
 * size. The same runs as the search reads (`PdfReader.pageText`), so a label read from a region and
 * a search hit agree.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { pageSizeMm } from './page-geometry'
import { mergeTextRuns, shxRunsFromPdfJsAnnotations } from './shx-runs'
import { type PdfTextItemLike, type PdfTextRun, textRunsFromItems } from './text'

/** One page's text: its index in the file (from 0), its unrotated size and its runs. */
export interface PdfTextPage {
  pageIndex: number
  widthMm: number
  heightMm: number
  runs: PdfTextRun[]
}

export interface ReadTextPagesOptions {
  /** Checked between pages; an aborted read rejects with the signal's reason. */
  signal?: AbortSignal
  /** After each page: `done` of `total` pages. */
  onProgress?: (done: number, total: number) => void
}

/**
 * The text of `pageIndices` (from 0, in the order given; every page when absent). Rejects with a
 * `RangeError` for an index the file does not have.
 */
export async function readTextPages(
  document: PDFDocumentProxy,
  pageIndices: readonly number[] | undefined,
  options: ReadTextPagesOptions = {},
): Promise<PdfTextPage[]> {
  const { signal, onProgress } = options
  const indices = pageIndices ?? Array.from({ length: document.numPages }, (_, index) => index)
  for (const index of indices) {
    if (!Number.isInteger(index) || index < 0 || index >= document.numPages)
      throw new RangeError(`No page ${index} in this PDF.`)
  }
  const pages: PdfTextPage[] = []
  for (const pageIndex of indices) {
    signal?.throwIfAborted()
    const proxy = await document.getPage(pageIndex + 1)
    const frame = { view: [...proxy.view], userUnit: proxy.userUnit || 1 }
    const content = await proxy.getTextContent()
    const annotations = (await proxy.getAnnotations?.().catch(() => [])) ?? []
    const nativeRuns = textRunsFromItems(content.items as PdfTextItemLike[], frame)
    const shxRuns = shxRunsFromPdfJsAnnotations(annotations, frame)
    pages.push({
      pageIndex,
      ...pageSizeMm(frame),
      runs: mergeTextRuns(nativeRuns, shxRuns),
    })
    proxy.cleanup()
    onProgress?.(pages.length, indices.length)
  }
  return pages
}
