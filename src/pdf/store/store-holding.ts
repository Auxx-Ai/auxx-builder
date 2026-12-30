/**
 * Which open store draws a document's pages (docs/tasks/project-sheets-limits, `SG-14` item 2): a
 * project's Sheets tab holds its sheet files (`sf-<sha256>`), whose page ids are the file's own
 * (`sf-<sha256>-p<n>`, `sheet-file-ref.ts`), so a store holds a sheet file when it resolves its
 * first page to that file. A read tool naming the file then reads the tab's live view of it (its
 * unsaved markups, one document object while the view stands) rather than the file from storage,
 * and an edit naming it goes through the tab even when its sheet is scrolled out of view.
 */
import type { PageRef } from '../../persistence/page-ref'
import { sheetFileOfDocument, sheetFilePageId } from '../../persistence/sheet-file-ref'
import type { PdfDocument } from '../model/document'
import type { SheetStore } from './types'

/** At most this many pages of one sheet file are looked up (a spec section's). */
const MAX_FILE_PAGES = 2_000

type HoldingStore = Pick<SheetStore, 'resolve' | 'viewOf'>

/**
 * The references of the pages of sheet file `documentId` that `store` holds, in file order (each
 * pinned: no `sheetId`, so none follows to another revision); [] when `documentId` is no sheet file
 * or the store does not hold it.
 */
export function sheetFileRefsIn(store: Pick<SheetStore, 'resolve'>, documentId: string): PageRef[] {
  const sha256 = sheetFileOfDocument(documentId)
  if (!sha256) return []
  const refs: PageRef[] = []
  for (let index = 0; index < MAX_FILE_PAGES; index++) {
    const pageId = sheetFilePageId(sha256, index)
    const resolved = store.resolve({ documentId, pageId })
    if (!resolved || resolved.documentId !== documentId || resolved.pageId !== pageId) break
    refs.push({ documentId, pageId })
  }
  return refs
}

/**
 * Whether `store` draws pages of document `documentId`: its view's own document, or a sheet file
 * it holds (`sheetFileRefsIn`).
 */
export function storeHoldsDocument(store: HoldingStore, documentId: string): boolean {
  if (store.viewOf().documentId === documentId) return true
  return sheetFileRefsIn(store, documentId).length > 0
}

/** The first of `stores` holding `documentId` (`storeHoldsDocument`), else null. */
export function storeHolding<S extends HoldingStore>(
  stores: Iterable<S | null | undefined>,
  documentId: string,
): S | null {
  for (const store of stores) if (store && storeHoldsDocument(store, documentId)) return store
  return null
}

const views = new WeakMap<PdfDocument, Map<string, PdfDocument>>()

/**
 * Sheet file `documentId` as `store`'s view shows it: the view of its sheets (`viewOf(refs)`, their
 * loaded records and the project's setup) pruned to the file's pages and the records on them, under
 * the file's id and source (its SHA-256, the pages at their place in the file, as
 * `sheetFileDocument`); one object per view, so caches keyed by the document hold while the view
 * does. Null when the store does not hold the file or its view lacks a page of it (an earlier
 * revision, which the view does not show).
 */
export function storeFileView(store: HoldingStore, documentId: string): PdfDocument | null {
  const refs = sheetFileRefsIn(store, documentId)
  if (!refs.length) return null
  const view = store.viewOf(refs)
  let kept = views.get(view)
  const held = kept?.get(documentId)
  if (held) return held
  const own = new Map(refs.map((ref, sourceIndex) => [ref.pageId, sourceIndex]))
  // The file's pages at their place in it (the view renumbers them over its stand-in source).
  const pages = view.pages.flatMap((page) => {
    const sourceIndex = own.get(page.id)
    return sourceIndex === undefined ? [] : [{ ...page, sourceIndex }]
  })
  if (pages.length !== own.size) return null
  const on = <T extends { pageId: string }>(list: readonly T[]) =>
    list.filter((record) => own.has(record.pageId))
  const { pageVersions: _versions, ...base } = view
  const sha256 = sheetFileOfDocument(documentId)!
  const document: PdfDocument = {
    ...base,
    documentId,
    // The file itself, as `sheetFileDocument` names it: its index is keyed by its SHA-256.
    source: { ...view.source, assetId: sha256, fileName: `${sha256}.pdf`, pageCount: pages.length },
    pages,
    records: {
      ...view.records,
      markups: on(view.records.markups),
      groups: on(view.records.groups),
      calibrations: on(view.records.calibrations),
    },
  }
  if (!kept) views.set(view, (kept = new Map()))
  kept.set(documentId, document)
  return document
}
