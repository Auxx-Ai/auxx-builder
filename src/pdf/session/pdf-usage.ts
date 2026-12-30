/**
 * What a PDF is made from (`PdfSession.openFile`, `importFile`), and the usage events of making it:
 * an import for a person's file, and the document made.
 */
import { startUsageImport, trackDocumentCreated } from '../../analytics'

/** How `openFile` treats the default template when it creates a PDF. */
export interface PdfCreateOptions {
  /** False: "None this time" (the PDF starts without the default template). Default true. */
  newPdfTemplate?: boolean
  /** What the file is, for usage counts: a person's (`import`, the default), New PDF's, a sample. */
  origin?: 'import' | 'blank' | 'sample'
  /**
   * The id the new document of a `.pdf` takes (the one intake reserved and the register already
   * names). The library's document of that id is the result when there is one; a document of the
   * same bytes under another id is not reused.
   */
  documentId?: string
}

/** Starts counting a PDF being made from `bytes` bytes; a sample counts as nothing. */
export function startPdfUsage(
  format: 'pdf' | 'auxx',
  bytes: number,
  origin: PdfCreateOptions['origin'] = 'import',
) {
  const usage = origin === 'import' ? startUsageImport(format, bytes) : null
  return {
    done(pages: number): void {
      usage?.done({ imported: pages })
      if (origin !== 'sample') trackDocumentCreated('pdf', origin)
    },
    failed: (errorCode?: string): void => usage?.failed(errorCode),
  }
}
