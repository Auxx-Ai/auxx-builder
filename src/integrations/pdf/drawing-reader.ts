/**
 * What the drawing index, slab region detection and room detection read of a PDF's pages: each
 * page's text runs and linework in page millimetres. Both engines give it: pdf.js through
 * `PdfReader` (`./reader.ts`, which has this and more) and PDFium (`./pdfium/pdfium-reader.ts`,
 * the prototype of docs/plans/editor/pdf-pdfium-reader.md). Below it each engine writes the page
 * in the same two shapes, a pdf.js operator list (`LineworkPageSource`) and pdf.js text items
 * (`PdfTextItemLike`), so the walk (`readLinework`) and the runs (`textRunsFromItems`) are one code.
 */
import type { PdfReader } from './reader'

export type PdfDrawingReader = Pick<
  PdfReader,
  'pageCount' | 'pageText' | 'linework' | 'releasePage'
>

/**
 * A read that was in flight when its reader closed. The reader of a document can be closed under a
 * run (the session's pool, when the document's file or its key changes): read again, `contentOf`
 * gives the reader now open.
 */
export class PdfReaderClosedError extends Error {
  override readonly name = 'PdfReaderClosedError'
  constructor() {
    super('The PDF reader closed during the read.')
  }
}

/** Whether `error` is a read lost to its reader closing (`PdfReaderClosedError`). */
export const isReaderClosed = (error: unknown): boolean =>
  (error as { name?: unknown } | null)?.name === 'PdfReaderClosedError'

/** The engines that can read a drawing (`FEATURE_FLAGS.pdfiumReader` picks PDFium). */
export type PdfDrawingEngine = 'pdfjs' | 'pdfium'

/**
 * Engine memory held between reads (decision 6 of docs/plans/editor/pdf-pdfium-reader.md): a
 * reader whose drawing reads keep a document open elsewhere (PDFium's worker holds the file and
 * the parsed document) registers here while it does, and lets go when released. The drawing
 * index calls `releaseDrawingReads` when a run ends; a later read opens the document again.
 */
const heldReads = new Set<() => void>()

/** Registers `release` until it is called or the returned function removes it. */
export function holdDrawingReads(release: () => void): () => void {
  heldReads.add(release)
  return () => {
    heldReads.delete(release)
  }
}

/**
 * Releases what every reader holds between reads. A reader with a read in flight releases once it
 * is done. Readers of the pdf.js engine hold nothing here.
 */
export function releaseDrawingReads(): void {
  for (const release of [...heldReads]) release()
}

/** How many readers hold engine memory between reads (tests). */
export const heldDrawingReadCount = (): number => heldReads.size
