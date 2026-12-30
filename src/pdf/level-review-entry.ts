/**
 * The PDF side of Project › Levels and grids: the router loads this module lazily when the page
 * first opens, in any app, and lends it through `ui/level-review-port.ts`. No PDF tab is needed:
 *
 * - **The results** come from the worker the Drawing index shares (`drawing-index/level-results.ts`,
 *   LR17), which reads the stored indexes itself: register sheets as the Drawing index reads a
 *   project tab's (a sheet file through a document made without opening it, its entries found by its
 *   SHA-256), findings naming earlier revisions followed to the current ones.
 * - **PDF members:** `pdfMembers` (split sources and issues left out), read from the library here,
 *   each parsed once per revision, and sent as pages and source only (`indexablePdf`).
 * - **Actions** go to the worker on the draft as shown and come back as plain patches.
 *
 * A session asks again when the draft changes (a read costs what changed: the store is not touched),
 * when the library changes (member PDFs are checked by revision) and when the store is written for a
 * file it read (at most once a second, those files only).
 *
 * The index is derived and per device: nothing here writes it or the project.
 */
import { browserDrawingIndexStore } from '../persistence/drawing-index-store'
import type { DrawingIndexStore } from '../persistence/drawing-index-store'
import { pdfMembers, type ProjectDocument } from '../persistence/project-document'
import type { LibraryStore } from '../platform/platform'
import type { LevelReviewSession, LevelReviewSource } from '../ui/level-review-port'
import { drawingIndexStore } from './drawing-index/cache'
import { levelRowsToConfirm, listNewestLevelId } from './drawing-index/level-list'
import { levelReviewOf } from './drawing-index/level-review'
import { type LevelResults, openLevelResults } from './drawing-index/level-results-client'
import { followedDocuments } from './drawing-index/project-findings'
import { revisionPageOf } from './drawing-index/project-source'
import { SerialReads } from './drawing-index/serial-reads'
import type { PdfDocument } from './model/document'
import { readPdfDocument } from './model/serialization'
import { aspectListFor, drawingTagsStore, type DrawingTagsStore } from './settings/drawing-tags'

/** The library calls a review makes. */
export type LevelReviewLibrary = Pick<
  LibraryStore,
  'readPdf' | 'documentRevisions' | 'subscribe' | 'subscribeOwnWrites'
>

export interface LevelReviewDeps {
  library: LevelReviewLibrary
  /** The drawing index store. Default: the one configured, else the page's own. */
  store?: DrawingIndexStore
  /** The user's aspect list. Default: the PDF app's. */
  tags?: Pick<DrawingTagsStore, 'getSnapshot' | 'subscribe'>
}

/** The source the router lends (see the file comment). */
export function createLevelReviewSource(deps: LevelReviewDeps): LevelReviewSource {
  return {
    open(project, listener) {
      return openSession(deps, project, listener)
    },
  }
}

function openSession(
  deps: LevelReviewDeps,
  first: ProjectDocument,
  listener: Parameters<LevelReviewSource['open']>[1],
): LevelReviewSession {
  const { library } = deps
  const store = deps.store ?? drawingIndexStore() ?? browserDrawingIndexStore()
  const tags = deps.tags ?? drawingTagsStore()
  const serial = new SerialReads()
  let project = first

  const results = openLevelResults({
    store,
    wants: 'review',
    sheets: true,
    onResults(read: LevelResults) {
      if (!read.extras) return
      const { list } = read
      listener({
        ...levelReviewOf(project.documentId, list, read.extras),
        actions: {
          run: (action) => results.run(action),
          rowsToConfirm: (keys) => levelRowsToConfirm(list, new Set(keys)),
          newestLevel: (ids) => listNewestLevelId(project, list, ids),
        },
      })
    },
  })

  /** A library PDF, parsed once per revision. */
  const members = new Map<string, { revision: string; read: Promise<PdfDocument | null> }>()
  const memberDocument = (id: string, revision: string) => {
    const held = members.get(id)
    if (held?.revision === revision) return held.read
    const read = library
      .readPdf(id)
      .then((stored) => {
        const result = readPdfDocument(stored)
        return result.status === 'ok' ? result.document : null
      })
      .catch(() => null)
    members.set(id, { revision, read })
    return read
  }

  /** The same PDFs give the same array, so nothing is sent again for them. */
  let pdfs: PdfDocument[] = []
  let followedPdfs: PdfDocument[] = []
  const kept = (before: PdfDocument[], next: PdfDocument[]) =>
    before.length === next.length && before.every((pdf, i) => pdf === next[i]) ? before : next
  const readDocuments = async (ids: readonly string[], revisions: Record<string, string>) => {
    const out: PdfDocument[] = []
    for (const id of ids) {
      const pdf = await memberDocument(id, revisions[id] ?? '')
      if (pdf) out.push(pdf)
    }
    return out
  }

  let membersRead = false
  let aspects: { of: unknown; list: ReturnType<typeof aspectListFor> } | null = null
  const readAll = async (signal: AbortSignal) => {
    const current = project
    const memberIds = pdfMembers(current).map((member) => member.documentId)
    const followedIds = followedDocuments(current.findings ?? [], current.sheets).filter(
      (id) => !revisionPageOf(current.sheets, id),
    )
    const revisions: Record<string, string> =
      memberIds.length || followedIds.length
        ? await library.documentRevisions().catch(() => ({}))
        : {}
    const nextPdfs = await readDocuments(memberIds, revisions)
    const nextFollowed = await readDocuments(followedIds, revisions)
    if (signal.aborted) return
    pdfs = kept(pdfs, nextPdfs)
    followedPdfs = kept(followedPdfs, nextFollowed)
    membersRead = true
    send()
  }
  /** The page's next action runs on this draft, whatever the library read still to come. */
  const send = () => {
    const snapshot = tags.getSnapshot()
    if (aspects?.of !== snapshot) aspects = { of: snapshot, list: aspectListFor(snapshot) }
    results.update({ project, aspects: aspects.list, pdfs, followedPdfs })
  }

  const request = () => serial.request(readAll)
  const stops = [
    library.subscribe(request),
    library.subscribeOwnWrites(request),
    tags.subscribe(request),
  ]
  request()
  return {
    update(next) {
      if (next === project) return
      project = next
      if (membersRead) send()
      request()
    },
    close() {
      for (const stop of stops) stop()
      serial.dispose()
      results.close()
    },
  }
}
