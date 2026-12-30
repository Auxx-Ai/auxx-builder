/**
 * The sheet store's whole-set queries and page contents of a PDF a read tool or the quantity source
 * reads (Seams 2 and 3; `PS-1` steps 2 and 4): the target's store (`PdfReadTarget.sheets`: the
 * app's sheet store for the PDF on screen and the PDFs open in other tabs) while it answers for the
 * target's document, else the file store's over the document. `PS-7` gives a project target (a
 * sheet) its store here, so the tools and the Estimator's quantity source never read a target's
 * records whole.
 */
import type { PageRef } from '../../persistence/page-ref'
import { fileSheetQuery } from '../store/file-query'
import type { PageContent, SheetQuery } from '../store/types'
import type { PdfReadTarget } from './document-reader-core'

/** The query of `target` (the PDF on screen's is its host's, `PdfAgentHost.query`). */
export const targetQuery = (target: Pick<PdfReadTarget, 'document' | 'sheets'>): SheetQuery =>
  target.sheets?.query() ?? fileSheetQuery(target.document)

/**
 * The content of the page `ref` names, through the target's store (a sheet target resolves its
 * sheets); without one, the target's own page of that document. Rejects for another document's.
 */
export function targetContentAt(
  target: Pick<PdfReadTarget, 'documentId' | 'contentOf' | 'sheets'>,
  ref: PageRef,
): Promise<PageContent> {
  if (target.sheets) return target.sheets.contentAt(ref)
  if (ref.documentId !== target.documentId)
    return Promise.reject(new Error(`Page "${ref.pageId}" is not in this PDF.`))
  return target.contentOf(ref.pageId)
}
