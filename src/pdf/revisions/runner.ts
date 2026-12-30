/**
 * The revision alignment queue in the app: `createRevisionAlignmentQueue` with the browser's and
 * the desktop's parts. A sheet file is read from the project's storage (`getSheetFile`): its page
 * size, text and lines through a pdf.js reader, its plan views' grids and title block from the
 * drawing index. The queue shares the index queue's work order (`projectSheetWorkOrder`): an
 * alignment starts after every drawing's views, once the index queue no longer holds its sheet file
 * (its grids are in, WO7). The earlier revision's file may still be held there (a set taken in with
 * its successor): the alignment raises it to the front and waits for all of it, giving its place in
 * the order back meanwhile (no second run of the same passes); a file the queue does not hold whose
 * views are missing is indexed here (`sheetFileIndexer`). Compare runs in the `pdf.compare` job's
 * workers (`comparePages`). Lent with intake (`createProjectIntakeRunner`).
 */
import { openPdf } from '../../integrations/pdf'
import type { ProjectSheetStorage } from '../../persistence/project-sheet-storage'
import type { ProjectDocument } from '../../persistence/project-document'
import { drawingIndexStore } from '../drawing-index/cache'
import { readDocumentIndex } from '../drawing-index/index-view'
import type { SheetIndexQueue } from '../drawing-index/sheet-queue'
import { straightLines } from '../drawing/frame'
import {
  madeProjectSheetIndexQueue,
  projectSheetWorkOrder,
  sheetFileIndexer,
} from '../intake/index-queue'
import { sheetFileDocument } from '../intake/sheet-file'
import { comparePages } from '../jobs'
import {
  noteRevisionAligned,
  noteRevisionAlignmentError,
  noteRevisionAlignmentStatus,
} from './alignment-progress'
import {
  createRevisionAlignmentQueue,
  type RevisionAlignmentDeps,
  type RevisionAlignmentResult,
  revisionGeometryFrom,
} from './job'

export interface RevisionAlignmentRunnerDeps {
  projectSheets: Pick<ProjectSheetStorage, 'getSheetFile' | 'getRecords' | 'saveRecords'>
  readProject(projectId: string): Promise<ProjectDocument>
  editProject: RevisionAlignmentDeps['editProject']
  onAligned?(result: RevisionAlignmentResult & { status: 'aligned' }): void
  onError?(error: unknown): void
}

const bytesOf = async (
  storage: Pick<ProjectSheetStorage, 'getSheetFile'>,
  projectId: string,
  sha256: string,
) => {
  const blob = await storage.getSheetFile(projectId, sha256)
  if (!blob) throw new Error(`The sheet file ${sha256} is not stored.`)
  return { bytes: new Uint8Array(await blob.arrayBuffer()), size: blob.size }
}

/** The app's alignment deps over the platform's storage (see the file comment). */
export function revisionAlignmentDeps(deps: RevisionAlignmentRunnerDeps): RevisionAlignmentDeps {
  const storage = deps.projectSheets
  const indexer = sheetFileIndexer({ storage, openReader: (bytes) => openPdf(bytes) })
  return {
    readProject: deps.readProject,
    editProject: deps.editProject,
    storage,
    async geometryOf(projectId, sha256, signal) {
      const store = drawingIndexStore()
      // The index queue holds it (intake's sheets): its run, raised, not a second one; its views
      // may be in already while its grids are not (WO7), so all of it is waited for, before the
      // file is opened here.
      const held = store ? madeProjectSheetIndexQueue() : null
      const state = held?.stateOf(sha256)
      if (held && (state === 'queued' || state === 'running')) {
        held.prioritize([sha256], 'opened')
        await held.settled([sha256], { lendSlotOf: signal })
        signal.throwIfAborted()
      }
      const { bytes, size } = await bytesOf(storage, projectId, sha256)
      const reader = await openPdf(bytes.slice())
      try {
        const [page] = await reader.pages()
        if (!page) return null
        const [text, linework] = await Promise.all([
          reader.pageText(0),
          reader.linework(0, signal).catch(() => null),
        ])
        const document = sheetFileDocument({
          sha256,
          fileName: `${sha256}.pdf`,
          byteLength: size,
          pages: [{ widthMm: page.widthMm, heightMm: page.heightMm, rotation: page.rotation }],
        })
        let index = await readDocumentIndex(document, store)
        if (store && !index.sheets?.[0]?.views) {
          await indexer({ projectId, sha256 }, signal).catch(() => undefined)
          index = await readDocumentIndex(document, store)
        }
        const sheet = index.sheets?.[0]
        return revisionGeometryFrom({
          widthMm: page.widthMm,
          heightMm: page.heightMm,
          rotation: page.rotation,
          runs: text.runs,
          lines: straightLines(linework),
          views: sheet?.views ?? null,
          titleBlockMm: sheet?.titleBlockMm ?? null,
        })
      } finally {
        reader.close?.()
      }
    },
    async compare(projectId, olderSha, newerSha, transform, signal) {
      const [older, newer] = await Promise.all([
        bytesOf(storage, projectId, olderSha),
        bytesOf(storage, projectId, newerSha),
      ])
      return comparePages({
        older: { bytes: older.bytes, pageIndex: 0 },
        newer: { bytes: newer.bytes, pageIndex: 0 },
        transform,
        signal,
      })
    },
  }
}

let queue: SheetIndexQueue | null = null

/**
 * The app's revision alignment queue (one per page), made on first use with `deps`. Its status and
 * results feed `alignment-progress.ts` (the project tab's bar and the toasts read it).
 */
export function revisionAlignmentQueue(deps: RevisionAlignmentRunnerDeps): SheetIndexQueue {
  if (queue) return queue
  queue = createRevisionAlignmentQueue(revisionAlignmentDeps(deps), {
    order: projectSheetWorkOrder(),
    onAligned: (result) => {
      noteRevisionAligned(result)
      deps.onAligned?.(result)
    },
    onError: (_item, error) => {
      noteRevisionAlignmentError()
      deps.onError?.(error)
    },
  })
  queue.subscribe(noteRevisionAlignmentStatus)
  return queue
}
