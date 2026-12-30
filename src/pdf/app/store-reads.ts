/**
 * The PDF app's reads of a page through the sheet store (docs/tasks/project-sheets-store-gaps): a
 * page's content (its file's reader and its place there) and its file's bytes, never the tab's
 * single reader and `page.sourceIndex` (a project tab has no reader of its own, and its view's
 * `sourceIndex` is renumbered).
 */
import { PAGE_FILE_NOT_AVAILABLE } from '../agent/page-content'
import type { VisualMatchPage } from '../drawing/visual-match'
import {
  type PageDocument,
  type PageRef,
  pageContentAt,
  type SheetStore,
  sheetStoreUnavailableMessage,
} from '../store/types'

/** A page's linework (with paths) and text from its own file (Count from legend). */
export async function readContentPage(
  store: Pick<SheetStore, 'contentOf' | 'openContent'>,
  ref: PageRef,
): Promise<VisualMatchPage> {
  const content = await pageContentAt(store, ref)
  if (!content) throw new Error(PAGE_FILE_NOT_AVAILABLE)
  const { reader, sourceIndex } = content
  const [linework, text] = await Promise.all([
    reader.linework(sourceIndex, undefined, { paths: true }),
    reader.pageText(sourceIndex),
  ])
  return { linework, text }
}

/**
 * What a Snapshot of page `ref` is cut from: the page as a document of its own file with the file's
 * bytes (`pageDocumentOf`), so it is cut at the page's place in that file with the page's markups
 * flattened in; else the refusal, in the store's wording.
 */
export async function snapshotPageDocument(
  store: Pick<SheetStore, 'capabilities' | 'pageDocumentOf'>,
  ref: PageRef,
): Promise<PageDocument | { refusal: string }> {
  const { capabilities } = store
  if (!capabilities.snapshotSourceBytes)
    return { refusal: sheetStoreUnavailableMessage('Snapshot', capabilities.mode) }
  return store.pageDocumentOf(ref)
}

/**
 * The open view showing page `ref` and its page there, else null (Pick fit's `openPage`; a fit
 * names its page's own document, a project tab's sheet file, which the tab shows): `ref` resolved
 * through each open view's store (`resolve`), the first view holding the page.
 */
export function openPageIn(
  views: Iterable<readonly [string, Pick<SheetStore, 'resolve' | 'viewOf'> | null]>,
  ref: PageRef,
): { documentId: string; pageId: string } | null {
  for (const [id, store] of views) {
    const page = store?.resolve({ documentId: ref.documentId, pageId: ref.pageId })
    if (page && store?.viewOf().pages.some((each) => each.id === page.pageId))
      return { documentId: id, pageId: page.pageId }
  }
  return null
}
