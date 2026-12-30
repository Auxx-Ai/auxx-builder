/**
 * The `/VP` viewports of a page's own file through the sheet store (moved out of the app in `SG-13`
 * so intake and the steps read them headless): read once per file with pdf-lib
 * (`readPdfViewports`), keyed by the file (`PageFile.assetId`), never by a view's document.
 */
import { type PdfSourceViewport, readPdfViewports } from '../../integrations/pdf/viewports'
import type { PdfDocument } from '../model/document'
import type { PageRef, SheetStore } from './types'

/** The `/VP` viewports of each source file, read once per file (the Scale list, Detect scales). */
const fileViewportReads = new Map<string, Promise<PdfSourceViewport[][]>>()

/** The `/VP` viewports of the file `assetId` by source page index, read once. */
export function readFileViewports(
  assetId: string,
  fileBytes: () => Promise<Uint8Array | null>,
): Promise<PdfSourceViewport[][]> {
  let read = fileViewportReads.get(assetId)
  if (!read) {
    read = fileBytes()
      .then((bytes) => (bytes ? readPdfViewports(bytes) : []))
      .catch(() => [])
    fileViewportReads.set(assetId, read)
  }
  return read
}

/** The `/VP` viewports of page `ref`, from its own file through the store; [] without. */
export async function pageViewports(
  store: Pick<SheetStore, 'pageFileOf'>,
  ref: PageRef,
): Promise<PdfSourceViewport[]> {
  const file = store.pageFileOf(ref)
  if (!file) return []
  const viewports = await readFileViewports(file.assetId, () => file.bytes())
  return viewports[file.sourceIndex] ?? []
}

/**
 * The `/VP` viewports of the pages of `view` (only `pageIds` when given), each from its own file,
 * by the view's `sourceIndex` (a project view's are renumbered): what Auto-setup's page scales read.
 */
export async function viewViewports(
  store: Pick<SheetStore, 'pageFileOf'>,
  view: Pick<PdfDocument, 'documentId' | 'pages'>,
  pageIds?: readonly string[],
): Promise<PdfSourceViewport[][]> {
  const wanted = pageIds ? new Set(pageIds) : null
  const out: PdfSourceViewport[][] = []
  await Promise.all(
    view.pages.map(async (page) => {
      if (wanted && !wanted.has(page.id)) return
      out[page.sourceIndex] = await pageViewports(store, {
        documentId: view.documentId,
        pageId: page.id,
      })
    }),
  )
  return out
}
