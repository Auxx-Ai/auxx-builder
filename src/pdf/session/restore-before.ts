/**
 * Restore to before for a local PDF an agent edited while it was closed (headless document tools):
 * the copy the in-app runner kept before the burst saved as the PDF's next revision, through the
 * PDF app's save path (`LibraryStore.savePdf` of the serialized document, as `PdfSession.store`
 * writes it), over the revision stored now. The open tab saves its pending edits first and reads
 * the PDF again after (`PdfSession.reload`).
 */
import { pdfDocumentAssetIds } from '../model/assets'
import { newPdfId } from '../model/document'
import { readPdfDocument, serializePdfDocument } from '../model/serialization'

export async function restorePdfBefore(
  library: {
    readPdf(id: string): Promise<unknown>
    savePdf(
      document: unknown,
      baseRevisionId: string | null,
      makeActive?: boolean,
      shouldWrite?: () => boolean,
      assetIds?: readonly string[],
    ): Promise<void>
  },
  id: string,
  before: { body: unknown },
): Promise<void> {
  const stored = readPdfDocument(await library.readPdf(id))
  if (stored.status === 'refused') throw new Error(stored.errors[0])
  const read = readPdfDocument(before.body)
  if (read.status === 'refused') throw new Error(read.errors[0])
  if (read.document.documentId !== id) throw new Error('The copy before is of another PDF.')
  const base = stored.document.revisionId
  const restored = { ...read.document, revisionId: newPdfId(), parentRevisionId: base }
  await library.savePdf(
    JSON.parse(serializePdfDocument(restored)),
    base,
    false,
    undefined,
    pdfDocumentAssetIds(restored),
  )
}
