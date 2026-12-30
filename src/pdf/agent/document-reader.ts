/**
 * The background reader of the PDF read tools (`./document-reader-core.ts`) with the DOM's page
 * renderer (`renderPagePicture`) by default.
 */
import {
  createPdfDocumentReaderCore,
  type PdfDocumentReader,
  type PdfDocumentReaderOptions,
} from './document-reader-core'
import { renderPagePicture } from './page-render'

export * from './document-reader-core'

/** The reader over `options`; pictures are drawn with `renderPagePicture` unless it names another. */
export function createPdfDocumentReader(
  options: Omit<PdfDocumentReaderOptions, 'render'> &
    Partial<Pick<PdfDocumentReaderOptions, 'render'>>,
): PdfDocumentReader {
  return createPdfDocumentReaderCore({ ...options, render: options.render ?? renderPagePicture })
}
