/**
 * Detect scales' source: the drawing index's sheet scale and view scales of each page, read from
 * the derived store, and the index runs that make them current (started or extended through the
 * app's lent service, as Batch Link's `../batch-link/index-source.ts`). No text read of its own;
 * the file's `/VP` data is the dialog's second source.
 *
 * A page's scales are read from its own document's index through the sheet store
 * (`indexDocumentOf`: a project tab's sheet file), and a view with no file of its own is never
 * indexed as one: Index runs each page's sheet file (`requestPageDocuments`), its progress the
 * files' runs joined; without a store it is refused (`NO_OWN_FILE_MESSAGE`).
 */
import { indexKey, readIndexEntry } from '../drawing-index/cache'
import { storedDocumentSheetIndex } from '../drawing-index/callout-reading'
import { type ViewsEntry, viewsBasis } from '../drawing-index/passes'
import type { DrawingIndexService } from '../drawing-index/service'
import { drawingIndexService, subscribeDrawingIndexService } from '../drawing-index/service-lending'
import type { DrawingView } from '../drawing/views'
import type { ScaleRead } from '../drawing/title-block'
import type { PdfDocument } from '../model/document'
import { hasOwnFile, NO_OWN_FILE_MESSAGE } from '../store/project-view-source'
import type { SheetStore } from '../store/types'
import {
  joinedProgress,
  requestPageDocuments,
  subscribeIndexRuns,
} from '../drawing-index/view-index'

/** One page's scales as the index has them; absent from the reading: not indexed yet. */
export interface DetectScalesPageReading {
  sheetScale: ScaleRead | null
  views: readonly DrawingView[]
}

export interface DetectScalesIndexProgress {
  running: boolean
  done: number
  total: number
}

/** What the scales read of the document's sheet store. */
export type DetectScalesStore = Pick<SheetStore, 'indexDocumentOf' | 'refOf' | 'indexKeyOf'>

export interface DetectScalesIndex {
  available(): boolean
  /**
   * The current pages' scales by page id (pages whose sheet or views are not current absent);
   * with `store`, each page's from its own document's index.
   */
  read(
    document: PdfDocument,
    store?: DetectScalesStore | null,
  ): Promise<Map<string, DetectScalesPageReading>>
  /**
   * Starts the sheet and views run of `document` (or extends the one going); a view with no file
   * of its own runs each page's own file through `store` (a project tab's sheet files), and is
   * refused without one (`NO_OWN_FILE_MESSAGE`).
   */
  index(
    document: PdfDocument,
    pageIds?: readonly string[],
    store?: DetectScalesStore | null,
  ): Promise<string | null>
  progress(documentId: string): DetectScalesIndexProgress | null
  subscribe(listener: () => void): () => void
}

/**
 * The index's sheet and view scales of `document`'s current pages: each page's from the document
 * its index is kept with (`store.indexDocumentOf`, whose pages carry the view's page ids; without
 * a store, `document` itself), each such document's sheet index read once.
 */
export async function readIndexedScales(
  document: PdfDocument,
  store?: DetectScalesStore | null,
): Promise<Map<string, DetectScalesPageReading>> {
  const out = new Map<string, DetectScalesPageReading>()
  const owners = new Map<PdfDocument, string[]>()
  for (const page of document.pages) {
    const own = store
      ? store.indexDocumentOf({ documentId: document.documentId, pageId: page.id })
      : document
    if (own) owners.set(own, [...(owners.get(own) ?? []), page.id])
  }
  for (const [own, pageIds] of owners) {
    const index = await storedDocumentSheetIndex(own)
    if (!index) continue
    for (const pageId of pageIds) {
      const sheet = index.sheets[own.pages.findIndex((page) => page.id === pageId)]
      if (!sheet) continue
      const entry = await readIndexEntry<ViewsEntry>(indexKey(own, pageId, 'views'))
      if (!entry || entry.value.basis !== viewsBasis(sheet)) continue
      out.set(pageId, { sheetScale: sheet.scale, views: entry.value.views })
    }
  }
  return out
}

export function serviceDetectScalesIndex(
  service: () => DrawingIndexService | null = drawingIndexService,
  subscribeService: (listener: () => void) => () => void = subscribeDrawingIndexService,
): DetectScalesIndex {
  /** A view's page files whose runs were asked, by the view's id: its progress. */
  const asked = new Map<string, readonly string[]>()
  return {
    available: () => !!service(),
    read: readIndexedScales,
    async index(document, pageIds, store) {
      const running = service()
      // A view with no file of its own (a project tab) is never indexed as one: its pages' sheet
      // files are.
      if (!hasOwnFile(document)) {
        if (!store) return NO_OWN_FILE_MESSAGE
        if (!running) return 'The drawing index is not available.'
        const pages = pageIds ?? document.pages.map((page) => page.id)
        const run = await requestPageDocuments(running, store, pages, {
          passes: ['sheet', 'views'],
        })
        if (run.documentIds.length) asked.set(document.documentId, run.documentIds)
        return run.refusal
      }
      if (!running) return 'The drawing index is not available.'
      const status = await running.request(document.documentId, {
        passes: ['sheet', 'views'],
        ...(pageIds ? { pageIds: [...pageIds] } : {}),
      })
      return 'refusal' in status ? status.refusal : null
    },
    progress(documentId) {
      const files = asked.get(documentId)
      const status = files
        ? joinedProgress(files.map((id) => service()?.status(id) ?? null))
        : service()?.status(documentId)
      return status
        ? { running: status.state === 'running', done: status.done, total: status.total }
        : null
    },
    subscribe: (listener) => subscribeIndexRuns(service, subscribeService, listener),
  }
}

let app: DetectScalesIndex | null = null

/** Detect scales' index over the app's drawing index service. */
export function appDetectScalesIndex(): DetectScalesIndex {
  app ??= serviceDetectScalesIndex()
  return app
}
