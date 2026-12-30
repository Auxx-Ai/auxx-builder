/**
 * The drawing index of a view's pages through its sheet store
 * (docs/tasks/project-sheets-store-gaps). A page's index lives with its real document: a single
 * PDF's pages with the PDF, a project tab's pages each with its sheet file (`sf-<sha256>`,
 * `store.indexKeyOf`). The tools of the app (region review, Take off beams, Takeoff categories,
 * Detect rooms and walls) read the indexes of the view's pages from the set's documents by those
 * documents, never by the view's id, and write what they save (rejections, edge ignores, the
 * correction log) with the page's real document.
 *
 * Index documents' pages carry the view's page ids (`indexDocumentOf`), so what an index holds per
 * page (regions, openings, sheets, grids) is found by the view's page id.
 */
import type { PdfDocument } from '../model/document'
import { pageDocumentOf } from '../store/store-index'
import type { SheetStore } from '../store/types'
import type { IndexRunRequest } from './analysis'
import { subscribeDrawingIndex } from './cache'
import type { DocumentIndex } from './index-view'
import type { DrawingIndexService, IndexJobStatus } from './service'

/** What the readers here ask of the store. */
export type ViewIndexStore = Pick<SheetStore, 'refOf' | 'indexKeyOf'>

/**
 * The real documents of `pageIds` of `view` (absent: every page), each once, in page order
 * (`pageDocumentOf`; without a store or for a page the store lacks, the view itself).
 */
export function viewDocumentIds(
  store: ViewIndexStore | null | undefined,
  view: Pick<PdfDocument, 'documentId' | 'pages'>,
  pageIds?: readonly string[],
): string[] {
  const ids = pageIds ?? view.pages.map((page) => page.id)
  return [...new Set(ids.map((pageId) => pageDocumentOf(store, pageId) ?? view.documentId))]
}

/** The indexes of `documents` holding pages of `view` (`pageIds`, absent: all), in their order. */
export function viewIndexes(
  documents: readonly DocumentIndex[],
  store: ViewIndexStore | null | undefined,
  view: Pick<PdfDocument, 'documentId' | 'pages'>,
  pageIds?: readonly string[],
): DocumentIndex[] {
  const wanted = new Set(viewDocumentIds(store, view, pageIds))
  return documents.filter((index) => wanted.has(index.documentId))
}

/** The index of `documents` holding page `pageId` of view `viewId`, or null. */
export function indexOfPage(
  documents: readonly DocumentIndex[],
  store: ViewIndexStore | null | undefined,
  viewId: string,
  pageId: string,
): DocumentIndex | null {
  const documentId = pageDocumentOf(store, pageId) ?? viewId
  return documents.find((index) => index.documentId === documentId) ?? null
}

/**
 * `indexes` as one index under `documentId` for readers that look a page up by its id (openings,
 * match lines, a page's sheet, the passes read): each list joined, `state` the least read. One
 * index is returned as it is. Anything that names its document (proposals, checks, tags) reads the
 * indexes one by one instead.
 */
export function joinedIndex(
  documentId: string,
  name: string,
  indexes: readonly DocumentIndex[],
): DocumentIndex {
  if (indexes.length === 1) return indexes[0]!
  const all = <T>(pick: (index: DocumentIndex) => readonly T[] | null | undefined): T[] =>
    indexes.flatMap((index) => pick(index) ?? [])
  const states = indexes.map((index) => index.state)
  return {
    documentId,
    name,
    pageCount: indexes.reduce((sum, index) => sum + index.pageCount, 0),
    indexedPages: indexes.reduce((sum, index) => sum + index.indexedPages, 0),
    state: !states.length
      ? 'none'
      : states.every((state) => state === 'current')
        ? 'current'
        : states.every((state) => state === 'none')
          ? 'none'
          : 'partial',
    sheets: indexes.some((index) => index.sheets) ? all((i) => i.sheets) : null,
    tables: all((i) => i.tables),
    tags: all((i) => i.tags),
    callouts: all((i) => i.callouts),
    shapePages: all((i) => i.shapePages),
    shapes: all((i) => i.shapes),
    tagLinks: Object.assign({}, ...indexes.map((index) => index.tagLinks)),
    unclaimed: all((i) => i.unclaimed),
    spots: all((i) => i.spots),
    gridPages: all((i) => i.gridPages),
    tablePages: all((i) => i.tablePages),
    regionPages: all((i) => i.regionPages),
    spotPages: all((i) => i.spotPages),
    references: all((i) => i.references),
    regions: all((i) => i.regions),
    openings: all((i) => i.openings),
    matchLines: all((i) => i.matchLines),
    steps: all((i) => i.steps),
    regionEdges: Object.assign({}, ...indexes.map((index) => index.regionEdges ?? {})),
    counts: all((i) => i.counts),
    levels: all((i) => i.levels),
  }
}

/**
 * The runs of several documents as one (`waitForIndex` over a project tab's sheet files): running
 * while any runs, each page's finished passes from the run that read it. Null when none has a run.
 */
export function joinedStatus(
  statuses: readonly (Pick<IndexJobStatus, 'state' | 'finished'> | null)[],
): Pick<IndexJobStatus, 'state' | 'finished'> | null {
  const runs = statuses.filter((status) => status !== null)
  if (runs.length <= 1) return runs[0] ?? null
  return {
    state: runs.some((run) => run.state === 'running') ? 'running' : runs[0]!.state,
    finished: Object.assign({}, ...runs.map((run) => run.finished)),
  }
}

/** Why an index run over a view's pages has nothing to run: none of them is loaded. */
export const PAGES_NOT_LOADED = 'These sheets are not loaded yet: try again shortly.'

/**
 * An index run over pages of a view with no file of its own (Analyze, Detect scales and Batch
 * Link's Index on a project tab): each page's own document (`pageDocumentOf`, a sheet file) runs
 * `request` with its pages (their `pagePasses`, the first page when among them), as a single PDF's
 * run is. The service still refuses the view itself. The first refusal, and the documents asked.
 */
export async function requestPageDocuments(
  service: Pick<DrawingIndexService, 'request'>,
  store: Pick<SheetStore, 'refOf' | 'indexKeyOf'>,
  pageIds: readonly string[],
  request: IndexRunRequest = {},
): Promise<{ refusal: string | null; documentIds: string[] }> {
  const byDocument = new Map<string, string[]>()
  for (const pageId of pageIds) {
    const documentId = pageDocumentOf(store, pageId)
    if (documentId) byDocument.set(documentId, [...(byDocument.get(documentId) ?? []), pageId])
  }
  if (!byDocument.size) return { refusal: PAGES_NOT_LOADED, documentIds: [] }
  let refusal: string | null = null
  for (const [documentId, pages] of byDocument) {
    const first = request.firstPageId && pages.includes(request.firstPageId)
    const status = await service.request(documentId, {
      ...request,
      pageIds: pages,
      firstPageId: first ? request.firstPageId : null,
      ...(request.pagePasses && {
        pagePasses: Object.fromEntries(
          Object.entries(request.pagePasses).filter(([pageId]) => pages.includes(pageId)),
        ),
      }),
    })
    if ('refusal' in status) refusal ??= status.refusal
  }
  return { refusal, documentIds: [...byDocument.keys()] }
}

/**
 * The runs of several documents as one run's progress (a project tab's sheet files): running while
 * any runs, pages done and total summed, the first error. Null when none has a run.
 */
export function joinedProgress(
  statuses: readonly (Pick<IndexJobStatus, 'state' | 'done' | 'total' | 'error'> | null)[],
): Pick<IndexJobStatus, 'state' | 'done' | 'total' | 'error'> | null {
  const runs = statuses.filter((status) => status !== null)
  if (runs.length <= 1) return runs[0] ?? null
  return {
    state: runs.some((run) => run.state === 'running') ? 'running' : runs[0]!.state,
    done: runs.reduce((sum, run) => sum + run.done, 0),
    total: runs.reduce((sum, run) => sum + run.total, 0),
    error: runs.find((run) => run.error)?.error ?? null,
  }
}

/**
 * Calls `listener` when a run of the lent drawing index service moves, when the service is lent or
 * taken back, or when the index store is written; returns the unsubscribe.
 */
export function subscribeIndexRuns(
  service: () => DrawingIndexService | null,
  subscribeService: (listener: () => void) => () => void,
  listener: () => void,
): () => void {
  let fromService = service()?.subscribe(listener)
  const fromLending = subscribeService(() => {
    fromService?.()
    fromService = service()?.subscribe(listener)
    listener()
  })
  const fromStore = subscribeDrawingIndex(listener)
  return () => {
    fromService?.()
    fromLending()
    fromStore()
  }
}
