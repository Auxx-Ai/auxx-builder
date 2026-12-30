/**
 * Batch Link's source of callouts: the drawing index's `callouts` per page, read from the derived
 * store against the set's sheet numbers the index service matches them against (LK3), and the index
 * runs that make them current (started or extended through the service, their progress followed per
 * document). No text scan of its own.
 */
import {
  type CalloutReading,
  calloutReading,
  storeCalloutReading,
} from '../drawing-index/callout-reading'
import type { DrawingIndexService, IndexJobState } from '../drawing-index/service'
import { drawingIndexService, subscribeDrawingIndexService } from '../drawing-index/service-lending'
import type { PdfDocument } from '../model/document'
import { hasOwnFile } from '../store/project-view-source'
import type { SheetStore } from '../store/types'
import {
  joinedProgress,
  requestPageDocuments,
  subscribeIndexRuns,
} from '../drawing-index/view-index'

/** A document's index run as the dialog shows it. */
export interface BatchLinkIndexProgress {
  state: IndexJobState
  done: number
  total: number
  error: string | null
}

export interface BatchLinkIndex {
  /** Whether the drawing index is there at all (the PDF read tools registered). */
  available(): boolean
  /**
   * `document`'s sheet numbers and current callouts as the index has them now; with its sheet
   * store, each page's from its own file's index (a project tab's sheet files).
   */
  read(
    document: PdfDocument,
    store?: Pick<SheetStore, 'indexDocumentOf'> | null,
  ): Promise<CalloutReading>
  /**
   * Starts the callouts' run of `documentId`, or extends the run going (LK2). A view with no file
   * of its own given as `view` (a project tab) runs its pages' own files instead (`pageIds`,
   * default all), its progress their runs joined; the service refuses the view itself.
   */
  index(
    documentId: string,
    view?: {
      document: PdfDocument
      store: Pick<SheetStore, 'refOf' | 'indexKeyOf'>
      pageIds?: readonly string[]
    } | null,
  ): Promise<string | null>
  /** The newest run of `documentId`, or null. */
  progress(documentId: string): BatchLinkIndexProgress | null
  /** Calls `listener` when a run moves or the store is written; returns the unsubscribe. */
  subscribe(listener: () => void): () => void
}

/**
 * Batch Link's index over a drawing index service: by default the app's lent one
 * (`drawingIndexService`), followed when it is lent or released.
 */
export function serviceBatchLinkIndex(
  service: () => DrawingIndexService | null = drawingIndexService,
  subscribeService: (listener: () => void) => () => void = subscribeDrawingIndexService,
): BatchLinkIndex {
  /** A view's page files whose runs were asked, by the view's id: its progress. */
  const asked = new Map<string, readonly string[]>()
  return {
    available: () => !!service(),
    async read(document, store) {
      const keysOf = async (id: string) => (await service()?.calloutKeys(id)) ?? []
      return store
        ? storeCalloutReading(document, store, keysOf)
        : calloutReading(document, await keysOf(document.documentId))
    },
    async index(documentId, view) {
      const running = service()
      if (!running) return 'The drawing index is not available.'
      // The views too: a callout's region is the view with its detail number on the target (LK8).
      const request = { passes: ['callouts', 'views'] as ('callouts' | 'views')[] }
      if (view && !hasOwnFile(view.document)) {
        const pages = view.pageIds ?? view.document.pages.map((page) => page.id)
        const run = await requestPageDocuments(running, view.store, pages, request)
        if (run.documentIds.length) asked.set(documentId, run.documentIds)
        return run.refusal
      }
      const status = await running.request(documentId, request)
      return 'refusal' in status ? status.refusal : null
    },
    progress(documentId) {
      const files = asked.get(documentId)
      const status = files
        ? joinedProgress(files.map((id) => service()?.status(id) ?? null))
        : service()?.status(documentId)
      return status
        ? { state: status.state, done: status.done, total: status.total, error: status.error }
        : null
    },
    subscribe: (listener) => subscribeIndexRuns(service, subscribeService, listener),
  }
}

let app: BatchLinkIndex | null = null

/** Batch Link's index over the app's drawing index service (one for the app). */
export function appBatchLinkIndex(): BatchLinkIndex {
  app ??= serviceBatchLinkIndex()
  return app
}
