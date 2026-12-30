/**
 * The content of a page (Seam 2): the reader of the file the page is drawn from, its index there
 * and the file's key. A single PDF draws every page from its one drawn file, at the page's own
 * `sourceIndex`; a project's sheet comes from its sheet file. Per-page reads (text, linework,
 * tiles) go through the content, never through `page.sourceIndex` on the document's reader.
 */
import type { PdfReader } from '../../integrations/pdf/reader'
import type { PdfDocument } from '../model/document'
import type { PageRef } from '../../persistence/page-ref'
import { type PageContent, pageContentAt, type SheetStore } from '../store/types'
import { pageIn } from './page-of'

/**
 * The content of page `pageId` of `document` drawn from its one drawn file (`reader`), at the
 * page's own `sourceIndex`; rejects for an unknown page (before opening the reader) or when the
 * reader is not available. The file store is loaded on first use, so the readers load without it.
 */
export async function drawnPageContent(
  document: PdfDocument | null,
  pageId: string,
  reader: () => Promise<PdfReader>,
): Promise<PageContent> {
  const page = pageIn(document, pageId)
  const [{ fileKeyOf }, read] = await Promise.all([import('../store/file-store'), reader()])
  return { reader: read, sourceIndex: page.sourceIndex, fileKey: fileKeyOf(document!) }
}

/** A page the store has, whose file it cannot give now (not on this device, failed to open). */
export const PAGE_FILE_NOT_AVAILABLE = 'The file this page is drawn from is not available.'

/**
 * The content of page `ref` through `store`: any reference the store resolves (the view's pages, a
 * project's `sf-` documents), its sheet file opened when needed. A store that opens its own files
 * (`openContent`, a project's) has the last word: nothing falls back to the view's one reader,
 * which a project tab does not have. A single PDF's store answers once its reader is open; until
 * then `drawn` gives its own pages (the document's drawn file, its reader opened on demand).
 */
export async function storePageContent(
  store: Pick<SheetStore, 'contentOf' | 'openContent' | 'resolve'>,
  ref: PageRef,
  drawn: { documentId: string; contentOf(pageId: string): Promise<PageContent> } | null,
): Promise<PageContent> {
  const content = await pageContentAt(store, ref)
  if (content) return content
  if (!store.openContent && drawn && ref.documentId === drawn.documentId)
    return drawn.contentOf(ref.pageId)
  throw new Error(
    store.resolve(ref) ? PAGE_FILE_NOT_AVAILABLE : `Page "${ref.pageId}" is not in this PDF.`,
  )
}
