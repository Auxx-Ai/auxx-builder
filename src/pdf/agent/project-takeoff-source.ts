/**
 * The project scope of the estimate's quantity source: `PdfTakeoffSourceOptions.projectTakeoff` for
 * the app's live quantity source (`../quantity-entry.ts`). A request naming a project id (the
 * takeoff scope id) is answered by
 *
 * 1. **the open project's store** when the PDF app has the project's sheets open in any of its
 *    Sheets tabs (the project session's; `openStore`), so the estimate reads what the user sees,
 *    unsaved edits included; else
 * 2. **a read-only project store** of its own, built over the library's project document and the
 *    platform's sheet storage (`sheetStoreFor({ kind: 'project' })`). It never writes: no `onDirty`
 *    and no flush, no reindex, the storage's writes refused and the cascade journal hidden (a closed
 *    tab's pending jobs are resumed by the tab, not here); the setup source refuses writes. Its
 *    `query` answers from the stored summaries, so no sheet file is opened (the content resolver
 *    answers null). Kept per project, made again when the project's `revisionId` moves on (checked
 *    after every library change, `subscribe`/`subscribeOwnWrites`) or when the stored summaries
 *    move on (their sheet and records revisions, read on every request: sheet saves go to the
 *    storage alone and notify nobody), dropped while the project's tab answers and on `dispose`.
 *
 * Null for an id that is not a project with register sheets (a PDF's id is then read through the
 * reader as before).
 */
import type { ProjectDocument } from '../../persistence/project-document'
import type { ProjectSheetStorage } from '../../persistence/project-sheet-storage'
import { sheetStoreFor } from '../store/factory'
import { JOURNAL_SHEET_ID } from '../store/project-journal'
import { projectSetupFromProject } from '../store/project-setup'
import type { ProjectSheetStore } from '../store/project-store'
import type { ProjectSetupSource } from '../store/project-types'
import { type OpenPdfs, openPdfs } from './open-pdfs'
import type { PdfProjectTakeoff } from './takeoff-quantity-source'

/** The library calls the project scope makes (`Platform['library']`). */
export interface ProjectTakeoffLibrary {
  readProject(id: string): Promise<ProjectDocument>
  /** The revision of every document outside Trash, by id, without reading bodies. */
  documentRevisions(): Promise<Record<string, string>>
  /** Another tab or window changed the library. */
  subscribe?(listener: () => void): () => void
  /** This page changed the library. */
  subscribeOwnWrites?(listener: () => void): () => void
}

/**
 * The PDF app's open project store (`OpenPdfs.projectStore`, when the app lends it): the store of
 * the project's session (`ProjectSheetTabs.sessionOf`) while any of its Sheets tabs is open, else
 * null. It must not open a tab (`OpenPdfs.store` of a `sheets.` id would).
 */
export type OpenPdfsWithProjects = OpenPdfs & {
  projectStore?(projectId: string): ProjectSheetStore | null
}

export interface ProjectTakeoffSourceDeps {
  library: ProjectTakeoffLibrary
  storage: ProjectSheetStorage
  /** The open project tab's store, or null. Default: the PDF app's lent `projectStore`. */
  openStore?(projectId: string): ProjectSheetStore | null
}

export interface ProjectTakeoffSource {
  projectTakeoff(projectId: string): Promise<PdfProjectTakeoff | null>
  /** Drops the kept stores and stops listening to the library. */
  dispose(): void
}

/** The PDF app's open project tab store of `projectId` (null while the app lends none). */
export const lentProjectStore = (projectId: string): ProjectSheetStore | null =>
  (openPdfs() as OpenPdfsWithProjects | null)?.projectStore?.(projectId) ?? null

const READ_ONLY = 'The project’s takeoff is read here, not saved.'
const refuse = async (): Promise<never> => {
  throw new Error(READ_ONLY)
}

/** `storage` with every write refused and the cascade journal left out (see the file comment). */
export function readOnlySheetStorage(storage: ProjectSheetStorage): ProjectSheetStorage {
  return {
    get ready() {
      return storage.ready
    },
    get available() {
      return storage.available
    },
    putSheetFile: refuse,
    getSheetFile: (projectId, sha256) => storage.getSheetFile(projectId, sha256),
    missingSheetFiles: (projectId, sha256s) => storage.missingSheetFiles(projectId, sha256s),
    releaseSheetFiles: async () => [],
    getRecords: (projectId, sheetIds) =>
      storage.getRecords(
        projectId,
        sheetIds.filter((id) => id !== JOURNAL_SHEET_ID),
      ),
    sheetIds: async (projectId) =>
      (await storage.sheetIds(projectId)).filter((id) => id !== JOURNAL_SHEET_ID),
    saveRecords: refuse,
    summaries: async (projectId) =>
      (await storage.summaries(projectId)).filter(
        (summary) => summary.sheetId !== JOURNAL_SHEET_ID,
      ),
    projectIds: () => storage.projectIds(),
    deleteProject: refuse,
  }
}

/** The project's setup as stored on it; writes refused (answered `conflict`, nothing written). */
function readOnlySetup(project: ProjectDocument): ProjectSetupSource {
  const read = {
    setup: projectSetupFromProject(project),
    setupRevision: project.setupRevision ?? 0,
  }
  return { read: () => read, write: async () => 'conflict' }
}

/** A read-only project store over `project` (see the file comment). */
export function readOnlyProjectStore(
  project: ProjectDocument,
  storage: ProjectSheetStorage,
): ProjectSheetStore {
  return sheetStoreFor({
    kind: 'project',
    projectId: project.documentId,
    project: () => project,
    setup: readOnlySetup(project),
    storage: readOnlySheetStorage(storage),
    content: { readerOf: () => null },
    pageInfo: { pageInfo: () => null },
    reindex: false,
  })
}

/**
 * The store's answer: its query, and the document every sheet is measured in. `viewOf` holds the
 * loaded sheets only, and a store here loads none, so a part read there had no scale and no measures
 * (`WB-Z-rows`): a bid's map then read nothing and kept what it held, as if nothing had changed.
 */
const answerOf = (store: ProjectSheetStore): PdfProjectTakeoff => {
  const { query } = store
  return { query, view: query.window ?? store.viewOf() }
}

/** What is kept per project id: its store, or null for an id that is not one with sheets. */
interface Kept {
  revisionId: string
  /** The stored summaries it was built over (`summariesKey`). */
  summariesKey: string
  /** The library change count it was last checked at. */
  checkedAt: number
  store: Promise<ProjectSheetStore | null>
}

/** The stored summaries' sheets and records revisions, journal left out, in one string. */
async function summariesKey(storage: ProjectSheetStorage, projectId: string): Promise<string> {
  const summaries = await readOnlySheetStorage(storage)
    .summaries(projectId)
    .catch(() => [])
  return summaries
    .map((summary) => `${summary.sheetId}:${summary.recordsRevision}:${summary.setupRevision}`)
    .sort()
    .join('|')
}

/** The project scope over `deps` (see the file comment). */
export function createProjectTakeoffSource(deps: ProjectTakeoffSourceDeps): ProjectTakeoffSource {
  const openStore = deps.openStore ?? lentProjectStore
  const kept = new Map<string, Kept>()
  // Bumped by every library change: a kept entry checks its revision again once after one.
  let changes = 1
  let disposed = false
  const changed = () => {
    changes++
  }
  const stops = [deps.library.subscribe?.(changed), deps.library.subscribeOwnWrites?.(changed)]

  const build = async (projectId: string): Promise<ProjectSheetStore | null> => {
    const project = await deps.library.readProject(projectId).catch(() => null)
    if (!project || project.kind !== 'project' || !project.sheets?.length) return null
    const store = readOnlyProjectStore(project, deps.storage)
    await store.ready
    return store
  }

  return {
    async projectTakeoff(projectId) {
      if (disposed) return null
      const open = openStore(projectId)
      if (open) {
        // The tab's flushes change the stored summaries: a kept store would be out of date.
        kept.delete(projectId)
        await open.ready
        return answerOf(open)
      }
      let entry = kept.get(projectId)
      // Sheet saves reach the storage alone (no library change): a kept project store checks the
      // stored summaries on every request (an id kept as no project is not read).
      if (entry && (await entry.store)) {
        const sheets = await summariesKey(deps.storage, projectId)
        if (disposed) return null
        if (kept.get(projectId) === entry && entry.summariesKey !== sheets) kept.delete(projectId)
        entry = kept.get(projectId)
      }
      if (!entry || entry.checkedAt !== changes) {
        const at = changes
        const revisions: Record<string, string> = await deps.library
          .documentRevisions()
          .catch(() => ({}))
        const revisionId = revisions[projectId]
        if (disposed) return null
        if (!revisionId) {
          kept.delete(projectId)
          return null
        }
        const before = kept.get(projectId)
        if (before?.revisionId === revisionId) {
          before.checkedAt = at
          entry = before
        } else {
          const sheets = await summariesKey(deps.storage, projectId)
          if (disposed) return null
          entry = { revisionId, summariesKey: sheets, checkedAt: at, store: build(projectId) }
          kept.set(projectId, entry)
        }
      }
      const store = await entry.store
      return store && !disposed ? answerOf(store) : null
    },
    dispose() {
      disposed = true
      kept.clear()
      for (const stop of stops) stop?.()
    },
  }
}
