/**
 * The drawing reader on PDFium: a PDF's bytes loaded into PDFium, each page's linework and text
 * read as `PdfDrawingReader` promises them, through the same `readLinework` walk and
 * `textRunsFromItems` as pdf.js (`./pdfium-page.ts` writes the page in pdf.js's shapes). A page
 * loaded for its linework is kept for its text (PDFium parses a whole page on load, about 35 ms on
 * a dense sheet), the last `KEPT_PAGES` pages.
 *
 * Runs where PDFium was loaded: the browser worker of `pdf.pdfium-read` or Node (tests, golden
 * runs). The timings of each read are kept on `timings` for the comparison.
 */
import { readLinework, type PageLinework } from '../linework'
import type { PdfPageFrame } from '../page-geometry'
import { type PdfPageText, textRunsFromItems } from '../text'
import type { PdfDrawingReader } from '../drawing-reader'
import type { PdfiumModule } from './pdfium-module'
import { pdfiumOperatorList, pdfiumPageView, pdfiumTextItems } from './pdfium-page'

/** Pages kept loaded between reads. */
const KEPT_PAGES = 2

/** Where the time of the reads went, ms, summed over the reader's life. */
export interface PdfiumReadTimings {
  /** `FPDF_LoadPage` (PDFium parses the content stream here) and `FPDFText_LoadPage`. */
  loadMs: number
  /** Page objects written as an operator list. */
  objectsMs: number
  /** `readLinework`'s walk and analysis of that list. */
  walkMs: number
  /** Text items and runs. */
  textMs: number
}

export interface PdfiumDrawingReader extends PdfDrawingReader {
  timings: PdfiumReadTimings
  /**
   * Frees the document, its pages and the copy of the file in PDFium. The WASM heap keeps its
   * size (it never shrinks) and reuses the space; the heap itself goes with its worker.
   */
  close(): void
}

/** Documents open in this thread's PDFium (each holds a copy of its file in the WASM heap). */
let openDocuments = 0

/** How many documents are open in this thread's PDFium (tests: back to 0 once released). */
export const openPdfiumDocumentCount = (): number => openDocuments

/** The refusal when PDFium cannot open the file. */
export const PDFIUM_OPEN_REASON = 'PDFium could not open this PDF.'

/** Opens `bytes` (copied into PDFium's memory) as a drawing reader. */
export function openPdfiumReader(M: PdfiumModule, bytes: Uint8Array): PdfiumDrawingReader {
  const { X } = M
  const data = X.malloc(bytes.byteLength)
  M.heapU8().set(bytes, data)
  const doc = X.FPDF_LoadMemDocument(data, bytes.byteLength, 0)
  if (!doc) {
    X.free(data)
    throw new Error(PDFIUM_OPEN_REASON)
  }
  openDocuments++
  const pageCount = X.FPDF_GetPageCount(doc)
  const timings: PdfiumReadTimings = { loadMs: 0, objectsMs: 0, walkMs: 0, textMs: 0 }
  /** Loaded pages, least recently used first. */
  const pages = new Map<number, { page: number; text: number; view: number[] }>()
  let closed = false

  const closePage = (entry: { page: number; text: number }) => {
    if (entry.text) X.FPDFText_ClosePage(entry.text)
    X.FPDF_ClosePage(entry.page)
  }
  const pageOf = (pageIndex: number) => {
    if (closed) throw new Error('The PDFium reader is closed.')
    if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= pageCount)
      throw new RangeError(`No page ${pageIndex} in this PDF.`)
    let entry = pages.get(pageIndex)
    if (entry) {
      pages.delete(pageIndex)
      pages.set(pageIndex, entry)
      return entry
    }
    const t0 = performance.now()
    const page = X.FPDF_LoadPage(doc, pageIndex)
    timings.loadMs += performance.now() - t0
    if (!page) throw new Error(`PDFium could not read page ${pageIndex + 1}.`)
    entry = { page, text: 0, view: pdfiumPageView(M, page) }
    pages.set(pageIndex, entry)
    while (pages.size > KEPT_PAGES) {
      const [oldest, old] = pages.entries().next().value as [number, { page: number; text: number }]
      pages.delete(oldest)
      closePage(old)
    }
    return entry
  }
  const frameOf = (view: number[]): PdfPageFrame => ({ view, userUnit: 1 })

  return {
    pageCount,
    timings,
    async linework(pageIndex, signal, options): Promise<PageLinework> {
      const entry = pageOf(pageIndex)
      const t0 = performance.now()
      const list = pdfiumOperatorList(M, entry.page)
      const t1 = performance.now()
      timings.objectsMs += t1 - t0
      const linework = await readLinework(
        { view: entry.view, userUnit: 1, getOperatorList: async () => list },
        // The walk yields between chunks for a page's input; in a worker or Node one chunk.
        {
          pageIndex,
          signal,
          operatorsPerChunk: Number.MAX_SAFE_INTEGER,
          ...(options?.paths ? { paths: true } : {}),
        },
      )
      timings.walkMs += performance.now() - t1
      if (linework.stats) {
        linework.stats.images = list.counts.images
        linework.stats.shadings = list.counts.shadings
      }
      return linework
    },
    async pageText(pageIndex): Promise<PdfPageText> {
      const entry = pageOf(pageIndex)
      if (!entry.text) {
        const t0 = performance.now()
        entry.text = X.FPDFText_LoadPage(entry.page)
        timings.loadMs += performance.now() - t0
      }
      const t0 = performance.now()
      const { items, styles } = entry.text
        ? pdfiumTextItems(M, entry.text, entry.page)
        : { items: [], styles: {} }
      const runs = textRunsFromItems(items, frameOf(entry.view), styles)
      timings.textMs += performance.now() - t0
      return { pageIndex, runs }
    },
    releasePage(pageIndex) {
      const entry = pages.get(pageIndex)
      if (!entry) return
      pages.delete(pageIndex)
      closePage(entry)
    },
    close() {
      if (closed) return
      for (const entry of pages.values()) closePage(entry)
      pages.clear()
      X.FPDF_CloseDocument(doc)
      X.free(data)
      closed = true
      openDocuments--
    },
  }
}
