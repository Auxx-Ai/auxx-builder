/**
 * A `.pdf` copied into the library without the PDF app on screen (improvement plan IM-7: an agent's
 * `import_document` on desktop): a session of its own reads the file as Open does
 * (`PdfSession.importFile`: the pages, a PDF saved with Auxx data, a library document made from the
 * same bytes before), stores the document and its file, and closes. The import of the file's
 * annotations runs when the PDF is first opened, as for any PDF created from a file. The default
 * template for new PDFs is not applied (it is the PDF app's setting).
 */
import type { AssetStore } from '../../persistence/asset-store'
import type { LibraryStore } from '../../platform/platform'
import { PdfSession, type PdfReaderOpener } from './pdf-session'

/** What a library import made: the document (a new one, or the one the library had). */
export interface PdfLibraryImport {
  documentId: string
  /** The library already had a PDF of these bytes. */
  reused: boolean
}

/**
 * Copies the PDF file `bytes` named `fileName` into the library; throws the refusal.
 * `options.documentId`: the id the document takes (a received volume's, reserved at intake), or the
 * library's document of that id when it has one.
 */
export async function importPdfIntoLibrary(
  deps: {
    library: LibraryStore
    assets: AssetStore
    /** Default: the session's (`openPdf`). */
    openReader?: PdfReaderOpener
  },
  fileName: string,
  bytes: Uint8Array,
  options: { documentId?: string } = {},
): Promise<PdfLibraryImport> {
  const session = new PdfSession(deps.library, {
    assets: deps.assets,
    ...(deps.openReader ? { openReader: deps.openReader } : {}),
  })
  try {
    const result = await session.importFile(fileName, bytes, {
      newPdfTemplate: false,
      ...(options.documentId ? { documentId: options.documentId } : {}),
    })
    if (result.status !== 'opened') throw new Error(result.message)
    return { documentId: result.documentId, reused: result.reused }
  } finally {
    session.dispose()
  }
}
