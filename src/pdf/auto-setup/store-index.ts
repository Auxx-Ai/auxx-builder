/**
 * Auto-setup's drawing index through the sheet store (docs/tasks/project-sheets-store-gaps). A
 * project's sheets tab has no file of its own (`PROJECT_VIEW_SOURCE`): its index is the store's
 * (`indexOf`), one per sheet file, joined here into one index of the view, so the steps' rows name
 * the tab's pages (a sheet file's page ids are the view's). A PDF on its own reads its one index as
 * before (the file store's `indexOf` is its own file's).
 *
 * - **Loaded sheets** (`loadedPageIds`): a project view holds the records of its loaded sheets
 *   only, and the store refuses a write on any other ("Sheet X is not loaded yet"). Only their
 *   pages are read and given rows; Auto-setup at intake covers the rest.
 * - **Recompute** (`autoSetupFileKeys`): the index store's writes are keyed by file (a sheet file's
 *   SHA-256), so Auto-setup listens for the files of the pages it reads.
 */
import type { DrawingIndexStore } from '../../persistence/drawing-index-store'
import type { DocumentIndex, DocumentIndexReader } from '../drawing-index/index-view'
import { emptyDocumentIndex } from '../drawing-index/index-view'
import { joinedIndex } from '../drawing-index/view-index'
import type { PdfDocument } from '../model/document'
import { projectViewMeta } from '../store/project-view'
import type { PageRef, SheetStore } from '../store/types'

const loaded = new WeakMap<PdfDocument, ReadonlySet<string> | null>()

/**
 * The pages of `document` whose records it holds (a project view's loaded sheets); null: every page
 * (a PDF on its own). Memoized per document.
 */
export function loadedPageIds(document: PdfDocument): ReadonlySet<string> | null {
  if (loaded.has(document)) return loaded.get(document) ?? null
  const meta = projectViewMeta(document)
  const ids = meta
    ? new Set(
        document.pages
          .filter((page) => {
            const sheetId = meta.pageSheets.get(page.id)
            return !!sheetId && meta.sheets.has(sheetId)
          })
          .map((page) => page.id),
      )
    : null
  loaded.set(document, ids)
  return ids
}

/** Whether page `pageId` of `document` holds its records (see `loadedPageIds`). */
export const pageLoaded = (document: PdfDocument, pageId: string): boolean =>
  loadedPageIds(document)?.has(pageId) ?? true

/** The refs of the pages Auto-setup reads in `sheets`: the loaded ones; undefined: every page. */
function readRefs(sheets: SheetStore, document: PdfDocument): PageRef[] | undefined {
  const ids = loadedPageIds(document)
  if (!ids) return undefined
  return [...ids].flatMap((pageId) => sheets.refOf(pageId) ?? [])
}

/**
 * The files whose index writes change Auto-setup of `document`: each read page's own file key (a
 * sheet file's SHA-256, a PDF's asset id). Without a store: the document's own asset.
 */
export function autoSetupFileKeys(
  sheets: Pick<SheetStore, 'indexKeyOf' | 'refOf'> | null,
  document: PdfDocument,
): ReadonlySet<string> {
  if (!sheets) return new Set(document.source?.assetId ? [document.source.assetId] : [])
  const ids = loadedPageIds(document) ?? document.pages.map((page) => page.id)
  const keys = new Set<string>()
  for (const pageId of ids) {
    const ref = sheets.refOf(pageId)
    const key = ref && sheets.indexKeyOf(ref)
    if (key) keys.add(key.fileKey)
  }
  return keys
}

/**
 * Calls `changed` when `index` writes one of the files `keys()` names now (or every file: the
 * store's availability); returns the unsubscribe. What Auto-setup recomputes on.
 */
export function watchAutoSetupWrites(
  index: Pick<DrawingIndexStore, 'subscribe'>,
  keys: () => ReadonlySet<string>,
  changed: () => void,
): () => void {
  return index.subscribe((change) => {
    if (change.assetId && !keys().has(change.assetId)) return
    changed()
  })
}

const joined = new WeakMap<PdfDocument, { parts: readonly DocumentIndex[]; index: DocumentIndex }>()

/**
 * The indexes of `document`'s real documents (`SheetStore.indexOf`) as one index of `document`:
 * one that is the document's own is returned as is; several (a project's sheet files) are joined,
 * their rows keeping their page ids, which are the view's. The same parts give the same object.
 */
export function joinStoreIndexes(
  document: PdfDocument,
  parts: readonly DocumentIndex[],
): DocumentIndex {
  if (parts.length === 1 && parts[0].documentId === document.documentId) return parts[0]
  const held = joined.get(document)
  if (
    held &&
    held.parts.length === parts.length &&
    held.parts.every((part, i) => part === parts[i])
  )
    return held.index
  // One foreign part (a single sheet file) is named as the view too.
  const index: DocumentIndex =
    parts.length > 1
      ? joinedIndex(document.documentId, document.name, parts)
      : parts.length
        ? { ...parts[0], documentId: document.documentId, name: document.name }
        : // No page read (no sheet loaded): none to index either.
          { ...emptyDocumentIndex(document), pageCount: 0 }
  joined.set(document, { parts, index })
  return index
}

/**
 * The stored index Auto-setup reads for `document`: through its sheet store (`indexOf`, the loaded
 * pages' own files, by `reader` when given so its cache per file holds), joined into one index of
 * `document`; without a store, the document's own file by `reader`, else nothing.
 */
export async function autoSetupIndexOf(
  document: PdfDocument,
  sheets: SheetStore | null | undefined,
  reader: DocumentIndexReader | null,
  signal?: AbortSignal,
): Promise<DocumentIndex> {
  if (!sheets) return reader ? reader.read(document, signal) : emptyDocumentIndex(document)
  const refs = readRefs(sheets, document)
  if (refs && !refs.length) return joinStoreIndexes(document, [])
  const parts = reader
    ? await reader.readStore(sheets, refs, signal)
    : await sheets.indexOf(refs, signal ? { signal } : {})
  return joinStoreIndexes(document, parts)
}
