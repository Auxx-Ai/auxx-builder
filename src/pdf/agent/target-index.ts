/**
 * A read target's pages in their real documents (docs/tasks/project-sheets-store-gaps). The agent
 * tools key the drawing index, the ids they build and what they save by the document a page is
 * drawn from, never by the view: a project's Sheets tab (`sheets.<pid>`) has no file of its own,
 * its pages are each a sheet file's (`sf-<sha256>`), at `sourceIndex` 0 there. Read through the
 * target's sheet store (`indexKeyOf`, `indexOf`, `refOf`, `viewOf`); a target without one (a
 * library PDF read on its own) is its own file, as before.
 */
import type { PageRef } from '../../persistence/page-ref'
import { pageIndexKeyOf } from '../drawing-index/cache'
import type { DrawingIndexStore } from '../../persistence/drawing-index-store'
import {
  type DocumentIndex,
  emptyDocumentIndex,
  readDocumentIndex,
} from '../drawing-index/index-view'
import type { PdfDocument } from '../model/document'
import { hasOwnFile } from '../store/project-view-source'
import { pageDocumentOf } from '../store/store-index'
import type { PageFile, PageIndexKey } from '../store/types'
import type { PdfReadTarget } from './document-reader-core'
import type { PdfAgentHost } from './host'

/** What these read of a target. */
export type IndexedTarget = Pick<PdfReadTarget, 'documentId' | 'document' | 'store' | 'pageFile'>

/** The store's reference to page `pageId` of the target (its real document), else the target's. */
export const targetRefOf = (target: IndexedTarget, pageId: string): PageRef =>
  target.store?.refOf(pageId) ?? { documentId: target.documentId, pageId }

/** Where page `pageId`'s index entries are kept (its real document and file), or null: none. */
export const targetPageKey = (target: IndexedTarget, pageId: string): PageIndexKey | null =>
  target.store
    ? target.store.indexKeyOf(targetRefOf(target, pageId))
    : pageIndexKeyOf(target.document, pageId)

/**
 * The document page `pageId` is drawn from (a project's sheet file), else the target's own: what a
 * finding, a link or an index row names the page by.
 */
export const targetDocumentIdOf = (target: IndexedTarget, pageId: string): string =>
  pageDocumentOf(target.store, pageId) ?? target.documentId

/**
 * The page's place in its real file, from 0, as the index's entry ids are built from it
 * (`sheetEntryId`, `viewEntryId`, `tableEntryId`); undefined for a page with no file of its own
 * (the view's renumbered `sourceIndex` names nothing).
 */
export function targetSourceIndexOf(target: IndexedTarget, pageId: string): number | undefined {
  const key = targetPageKey(target, pageId)
  if (key) return key.sourceIndex
  if (!hasOwnFile(target.document)) return undefined
  return target.document.pages.find((page) => page.id === pageId)?.sourceIndex
}

/**
 * The stored index of the target's real documents holding `pageIds` (absent: every page), one per
 * document: through its store (a project's sheet files, never its view), else its own file's.
 */
export async function targetIndexes(
  target: IndexedTarget,
  indexStore: DrawingIndexStore | null,
  pageIds?: readonly string[],
): Promise<DocumentIndex[]> {
  if (target.store)
    return target.store.indexOf(
      pageIds?.map((pageId) => targetRefOf(target, pageId)),
      { store: indexStore },
    )
  return [await readDocumentIndex(target.document, indexStore)]
}

/**
 * The target's pages of `index` as one document named as the index (the readers that match an
 * index to its document by id, `readBeamPages`): the target's document when the index is its own,
 * else the store's view of those pages (their sheets' loaded records and scales) under the real
 * document's id; only the target's own pages of it (a read, never edited).
 */
export function documentOfIndex(target: IndexedTarget, index: DocumentIndex): PdfDocument {
  if (index.documentId === target.documentId) return target.document
  const pageIds = target.document.pages
    .filter((page) => targetDocumentIdOf(target, page.id) === index.documentId)
    .map((page) => page.id)
  const view = target.store
    ? target.store.viewOf(pageIds.map((pageId) => targetRefOf(target, pageId)))
    : target.document
  // The store's view holds the scroll too: only these pages, with their sheets' records.
  const own = new Set(pageIds)
  return {
    ...view,
    documentId: index.documentId,
    pages: view.pages.filter((page) => own.has(page.id)),
  }
}

/**
 * The target's sheets from `indexes` as one index of its document (what reads sheets and views by
 * page only: Visual Search's discipline filter and plan twins): its own index when it has one,
 * else every page's sheet row in the target's page order, numbered so. Only `sheets` is filled:
 * the other lists keep ids that repeat across real documents (R9).
 */
export function targetSheetsIndex(
  target: IndexedTarget,
  indexes: readonly DocumentIndex[],
): DocumentIndex {
  const own = indexes.find((index) => index.documentId === target.documentId)
  if (own) return own
  const { document } = target
  const byPage = new Map(
    indexes.flatMap((index) => (index.sheets ?? []).map((sheet) => [sheet.pageId, sheet] as const)),
  )
  const sheets = document.pages.flatMap((page, i) => {
    const sheet = byPage.get(page.id)
    return sheet ? [{ ...sheet, pageNumber: i + 1 }] : []
  })
  const states = indexes.map((index) => index.state)
  return {
    ...emptyDocumentIndex(document),
    indexedPages: indexes.reduce((sum, index) => sum + index.indexedPages, 0),
    state:
      states.length && states.every((state) => state === 'current')
        ? 'current'
        : states.some((state) => state !== 'none')
          ? 'partial'
          : 'none',
    sheets: sheets.length ? sheets : null,
  }
}

/**
 * The file page `pageId` is drawn from, as bytes (underlays, `render_view {overlay}`): the store's
 * (`pageFileOf`, a project's sheet file), else the target's own (a sheet file read on its own);
 * null: read the document's drawn file.
 */
export const targetPageFile = (target: IndexedTarget, pageId: string): PageFile | null =>
  target.store?.pageFileOf(targetRefOf(target, pageId)) ?? target.pageFile?.(pageId) ?? null

/** The PDF on screen as a target: its document and its store (`PdfAgentHost.store`). */
export function hostTarget(
  host: Pick<PdfAgentHost, 'document'> & Partial<Pick<PdfAgentHost, 'store'>>,
): IndexedTarget {
  const document = host.document()
  return {
    documentId: document.documentId,
    document,
    ...(host.store && { store: host.store() }),
  }
}
