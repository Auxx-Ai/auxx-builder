/**
 * The Drawing index panel's data in the PDF app: which set the followed PDF's findings live in, the
 * stored index of every PDF member of that set (the followed PDF alone when it is in no set), the
 * set's findings with their attachment to the index, the analysis job's progress, and the panel's
 * edits of the findings, each one step of the set's undo history (`sharedSetEditor`, shared with
 * the agent's set tools).
 *
 * Which set (`indexSetFor`): the Set panel's set when it holds the PDF, else the shell's choice of
 * the document's set (document sets plan; `projectOf`): opened from, the tab's current set, its
 * default, the most recent, the first by name. A PDF in no set gets its index and no findings; the
 * first edit offers a one-PDF set (Q5: one home for confirmed facts).
 *
 * On a project's sheets tab (`sheets.<pid>`, SR18; `SR-B`) the set is the project and the documents
 * read are the register's drawing sheets at their current revisions (`./project-source.ts`): the
 * whole project, or those In view (the tab's scroll filter) or On page; findings on an earlier
 * revision are followed to the current one (`./project-findings.ts`); Analyze raises the shown
 * sheets in the background index queue, then the rest (`projectSheetIndexQueue`). The sheets are
 * read through the tab's store (`readProjectDocuments`, `store.indexOf`), one index per sheet file;
 * a member PDF's page has none there (SG7).
 *
 * Read only while `enabled` (the tile or the page overlay is shown); again when the store is
 * written for a member's file (at most once a second), when a run ends, and when the library or the
 * shown set changes. One read at a time (`SerialReads`): a refresh asked while one goes runs once
 * after it; a change of the documents read cancels the read going. A read costs what changed since
 * the last (`DocumentIndexReader`): unchanged documents read as the same objects, so the panel's
 * rows and checks are not computed again.
 */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { LibraryEntry } from '../../persistence/library-entry'
import type { PdfPageStore } from '../workspace/page-store'
import { scopedIndexPage } from './scoped-index-page'
import { onPageIndexDocuments } from './on-page-index-data'
import type { SetRegionEdges } from '../../persistence/set-region-edges'
import {
  createProjectDocument,
  pdfMembers,
  reviseProjectDocument,
  type ProjectDocument,
} from '../../persistence/project-document'
import {
  type FindingAttachment,
  type FindingBox,
  type FindingIndex,
  findingAttachments,
  reattachedFinding,
  type SetFinding,
  type SetSheetLink,
  type SetSheetToSheetLink,
  sheetToSheetLinks,
} from '../../persistence/set-findings'
import type { LibraryStore } from '../../platform/platform'
import { rememberProjectSet } from '../../shell/project-set'
import { projectOf } from '../../shell/document-set-rule'
import type { PdfDocument } from '../model/document'
import { readPdfDocument } from '../model/serialization'
import type { IndexReading } from './index-readiness'
import type { SheetIndexQueueStatus } from './sheet-queue'
import {
  projectIndexDocuments,
  projectIndexPagesKey,
  type ProjectIndexScope,
  projectIndexSheets,
  readProjectDocuments,
  revisionPageOf,
  scopedIndexes,
  scopedSheets,
  sheetFileIndexed,
  sheetOfPage,
  sheetsNotIndexed,
} from './project-source'
import {
  type FollowedFindings,
  followedDocuments,
  followProjectFindings,
  retargetedFinding,
} from './project-findings'
import { pacedLatest } from './paced-latest'
import { RUN_REFRESH_MS, SerialReads } from './serial-reads'
import { setMemberFor } from '../project/model'
import type { PdfSetState } from '../project/session'
import type { SheetStore } from '../store/types'
import { sharedSetEditor } from '../project/set-editor'
import { withSheetLink } from '../project/sheet-links'
import { aspectListFor, drawingTagsStore } from '../settings/drawing-tags'
import { drawingIndexStore, subscribeDrawingIndex } from './cache'
import { storeFindingIndex } from './finding-index'
import { judgeSheetFit, sheetLinkCandidates, sheetLinkOf } from './linked-sheets'
import type { AreaChange } from './areas'
import { applyLevelListChange, type LevelListChange } from './level-list'
import type { LevelResults } from './level-results-client'
import { useDrawingTags } from '../settings/use-drawing-tags'
import { useLevelResults } from './use-level-results'
import { type FitChange, judgeFitsLink, linkFitFromViews, readViewFits } from './view-fits'
import { type DocumentIndex, DocumentIndexReader, emptyDocumentIndex } from './index-view'
import type { IndexRunRequest } from './analysis'
import type { IndexPass } from './passes'
import { PAGES_NOT_LOADED, requestPageDocuments } from './view-index'
import type { FindingsChange } from './panel-model'
import {
  type DrawingIndexService,
  drawingIndexService,
  type IndexJobStatus,
  subscribeDrawingIndexService,
} from './service'

/** Sheet pairs fitted per Find linked sheets at most (each reads two pages' grids). */
const MAX_LINK_CANDIDATES = 60

/**
 * `index` with each page's entries of a kind read once per use (the attachments of many findings
 * on a page read its entry once).
 */
export function onceFindingIndex(index: FindingIndex): FindingIndex {
  const read = new Map<string, ReturnType<FindingIndex['entries']>>()
  return {
    entries(documentId, pageId, kind) {
      const key = JSON.stringify([documentId, pageId, kind])
      let found = read.get(key)
      if (!found) {
        found = index.entries(documentId, pageId, kind)
        read.set(key, found)
      }
      return found
    },
  }
}

/** The configured drawing index store, live: null until the PDF app's index registers. */
/** The background queue's counts show at most this often; a run starting or ending at once. */
const QUEUE_COUNTS_MS = 500

/** Whether a queue status key (`queued|running|done|failed`) starts or ends a run. */
const queueRunChanged = (last: string | undefined, next: string): boolean => {
  const running = (key: string | undefined) => {
    const [queued = 0, active = 0] = key ? key.split('|').map(Number) : []
    return queued + active > 0
  }
  return running(last) !== running(next)
}

export const useDrawingIndexStore = () =>
  useSyncExternalStore(subscribeDrawingIndex, drawingIndexStore, drawingIndexStore)

/** The app's drawing index service, live: null until the PDF app's index registers. */
export const useDrawingIndexService = (): DrawingIndexService | null =>
  useSyncExternalStore(subscribeDrawingIndexService, drawingIndexService, drawingIndexService)

export type IndexLibrary = Pick<
  LibraryStore,
  'readProject' | 'saveProject' | 'projectsContaining' | 'readPdf' | 'subscribe'
> &
  // PG8: Make project starts from the default guides; absent (tests): saved without a list.
  Partial<Pick<LibraryStore, 'createProject'>>

/**
 * The set a PDF's findings live in, or why there is none (`note`; null: in no set, or a set was
 * chosen).
 */
export async function indexSetFor(
  documentId: string,
  deps: {
    shown: ProjectDocument | null
    library: Pick<LibraryStore, 'projectsContaining'>
    /** The project of the document's project tab (`ProjectIndexTab.projectId`), if it is one. */
    tabProject?: string | null
  },
): Promise<{ setId: string | null; note: string | null }> {
  const { shown } = deps
  // A project's sheets tab: the project is the set (SR18).
  if (deps.tabProject) return { setId: deps.tabProject, note: null }
  if (shown && pdfMembers(shown).some((member) => member.documentId === documentId))
    return { setId: shown.documentId, note: null }
  let containing: LibraryEntry[]
  try {
    containing = (await deps.library.projectsContaining(documentId)).filter(
      (entry) => !entry.trashed,
    )
  } catch {
    containing = []
  }
  // D6: several sets no longer wait for one to be shown; the person's set is chosen.
  const chosen = projectOf(documentId, containing)
  if (chosen) return { setId: chosen.id, note: null }
  return { setId: null, note: null }
}

/** The project set Q5 offers for a PDF in no set. */
export const projectSetName = (documentName: string) => `Project for ${documentName}`

export interface DrawingIndexHost {
  /** Read only while true (the tile or the overlay is shown). */
  enabled: boolean
  /** The followed pages tab's document. */
  documentId: string | null
  /** A document open in the app (live pages), or null. */
  openDocument(documentId: string): PdfDocument | null
  library: IndexLibrary
  /** The Set panel's state (its set is edited through its session). */
  setState: PdfSetState | null
  /**
   * The project tab of a project's sheets tab (`SheetStores.projectTab`), or null: its store reads
   * the sheets. Absent or null on a project's sheets tab: no sheet is read.
   */
  projectTab?(documentId: string): ProjectIndexTab | null
  /** The followed tab's page in view (the project source's On page). */
  pageId?: string | null
  /** The canonical current page; observed only when On page scope uses it. */
  pageStore?: PdfPageStore
  presentationId?: string | null
  /** The panel projects On page itself; root only needs out-of-cap page reads. */
  onPageProjectedInPanel?: boolean
}

/** What the project source reads of a project tab (`ProjectSheetTab`). */
export interface ProjectIndexTab {
  /** The tab's project (asked of the tab, never read from its id). */
  readonly projectId: string
  store():
    | (Pick<SheetStore, 'indexOf' | 'indexDocumentOf' | 'refOf' | 'indexKeyOf'> & {
        /** The sheets the scroll filter shows, in its order. */
        scroll(): readonly { sheetId?: string }[]
      })
    | null
}

/** The project source's state on a project's sheets tab (SR18). */
export interface ProjectIndexData {
  projectId: string
  /** The tab's document id (`sheets.<pid>`): a row's place is shown there. */
  tabId: string
  scope: ProjectIndexScope
  /** The register's drawing sheets. */
  sheets: number
  /** The sheets the scope shows. */
  shown: number
  /** Of those read, the sheets not fully indexed yet. */
  notIndexed: number
}

export interface DrawingIndexData {
  /** The derived store is configured (the PDF read tools are registered). */
  available: boolean
  loading: boolean
  /** The set the findings live in, or null. */
  set: ProjectDocument | null
  /** Why no set shows (a PDF in several sets), or null. */
  note: string | null
  /**
   * The followed PDF first, then the set's other PDF members in order; on a project's sheets tab,
   * the whole project's sheets whatever the scope.
   */
  documents: DocumentIndex[]
  /** The Sheets tab's: on a project's sheets tab the scope's part of `documents`; else `documents`. */
  sheetDocuments: DocumentIndex[]
  /**
   * On a project's sheets tab, the whole project's documents whatever the panel's scope (the Levels
   * group and the live overlays step across every level); absent: `documents`.
   */
  navigation?: DocumentIndex[]
  findings: readonly SetFinding[]
  /**
   * The level list, fits and level checks of `documents`, from the worker (LR17): null until read;
   * absent where no worker can reach the store, and they are read on this thread from `documents`.
   */
  levels?: LevelResults | null
  attachments: ReadonlyMap<string, FindingAttachment>
  /** The followed PDF's analysis job, or null (on a project tab: the index queue's, SR18). */
  job: IndexJobStatus | null
  /**
   * How far the index going is, however it started, or null with none going: the followed PDF's
   * run, on a project tab the queue's sheets (`job` there is only what Analyze asked for).
   */
  reading: IndexReading | null
  /** On a project's sheets tab, the project source (SR18); else null. */
  project: ProjectIndexData | null
}

export type IndexEditOutcome =
  | { ok: true }
  | { ok: false; reason: string }
  /** The PDF is in no set: offer `name` (Q5), then call `makeSet` and edit again. */
  | { ok: false; needsSet: string }

export interface DrawingIndexControls {
  /**
   * Starts (or extends) the followed PDF's analysis (`request`: some pages and passes, as Detect
   * slab regions asks for the regions pass); the refusal, or null.
   */
  analyze(documentId?: string, request?: IndexRunRequest): Promise<string | null>
  /**
   * Re-index: `pages` (a sheet file's on a project's sheets tab, the PDF's else) read again for
   * `passes` (absent: every pass but the title blocks), current or not (`DrawingIndexService.
   * reindex`); the refusal, or null.
   */
  reindex(
    pages: readonly { documentId: string; pageId: string }[],
    passes?: readonly IndexPass[],
  ): Promise<string | null>
  cancel(): void
  /** Which of the project's sheets the panel reads (a project's sheets tab, SR18). */
  setScope(scope: ProjectIndexScope): void
  /** One edit of the set's findings as one undo step `label`. */
  edit(
    label: string,
    change: (findings: readonly SetFinding[]) => FindingsChange,
  ): Promise<IndexEditOutcome>
  /**
   * Re-attaches detached findings `ids` to the entry near their old place, computed inside the edit
   * that saves them (from the set's findings and the index as they are then), as one undo step;
   * the refusal, or null.
   */
  reattach(ids: readonly string[]): Promise<string | null>
  /** Makes the one-PDF project set of the followed PDF (Q5); the refusal, or null. */
  makeSet(): Promise<string | null>
  /**
   * One edit of the set's edge rules (Not an edge, Ignore similar, removing an ignore, the
   * annotation layer names) as one undo step `label`; a PDF in no set gets `needsSet`.
   */
  editRegionEdges(
    label: string,
    change: (edges: SetRegionEdges | undefined) => SetRegionEdges | string,
  ): Promise<IndexEditOutcome>
  /**
   * One edit of the set's sheet links (confirm or remove a sheet-to-sheet link) as one undo step
   * `label`; the refusal, or null.
   */
  editSheetLinks(
    label: string,
    change: (links: readonly SetSheetLink[]) => SetSheetLink[] | string,
  ): Promise<string | null>
  /**
   * One edit of the project's level list (Confirm and Confirm all, which also set the views' levels
   * and check the links of each level; Reject and Restore; Merge into…) as one undo step `label`:
   * `change` reads the project and gives its next levels, findings and sheet links (and rejected
   * levels or dismissed merges, when it changes them), or the refusal; a PDF in no set gets
   * `needsSet`.
   */
  editLevels(
    label: string,
    change: (project: ProjectDocument) => LevelListChange,
  ): Promise<IndexEditOutcome>
  /**
   * One edit of the project's view fits (Confirm fit, Pick fit…, Clear fit) as one undo step
   * `label`: `change` reads the project and gives its next findings and grid (the first saved fit
   * saves the grid in force as the project's `grid`), or the refusal; a PDF in no set gets
   * `needsSet`.
   */
  editFits(
    label: string,
    change: (project: ProjectDocument) => FitChange,
  ): Promise<IndexEditOutcome>
  /**
   * One edit of the project's areas (a new area, a rename, its tags or polygon, removal) as one
   * undo step `label`: `change` reads the project and gives its next areas, or the refusal; a PDF
   * in no set gets `needsSet`.
   */
  editAreas(
    label: string,
    change: (project: ProjectDocument) => AreaChange,
  ): Promise<IndexEditOutcome>
  /**
   * Finds the sheets to link (plan views of one level at two scales, fitted on their shared grids)
   * and saves the fits that stand, unchecked, as one undo step: what was done.
   */
  findSheetLinks(): Promise<{ message: string; error?: true }>
  /** Undoes (or redoes) the set's last edit made in this tab; the refusal, or null. */
  undo(redo?: boolean): Promise<string | null>
  /** The label of the step Undo (or Redo) takes, or null. */
  nextStep(redo?: boolean): string | null
}

const EMPTY_FINDINGS: readonly SetFinding[] = []
const NO_INDEXES: DocumentIndex[] = []
const NO_ATTACHMENTS: ReadonlyMap<string, FindingAttachment> = new Map()

/** The followed PDF's analysis job, live. */
export function useIndexJob(documentId: string | null): IndexJobStatus | null {
  const service = useDrawingIndexService()
  const subscribe = useCallback(
    (listener: () => void) => service?.subscribe(listener) ?? (() => {}),
    [service],
  )
  // The status object is new on every read: a key of its fields keeps the snapshot stable.
  const key = useSyncExternalStore(subscribe, () => {
    const status = documentId ? service?.status(documentId) : null
    return status
      ? `${status.jobId}|${status.state}|${status.computing}|${status.phase}|${status.done}|${status.total}|${status.warning ?? ''}`
      : ''
  })
  return useMemo(
    () => (key && documentId ? (service?.status(documentId) ?? null) : null),
    [key, documentId, service],
  )
}

export { readProjectDocuments, revisionPageOf, SerialReads }

export function useDrawingIndex(host: DrawingIndexHost): [DrawingIndexData, DrawingIndexControls] {
  const { enabled, documentId, library, setState } = host
  const latest = useRef(host)
  latest.current = host
  const editor = sharedSetEditor(library)
  const job = useIndexJob(documentId)
  const store = useDrawingIndexStore()

  // `tick`: the library changed (sets and member PDFs are read again).
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!enabled) return
    return library.subscribe(() => setTick((n) => n + 1))
  }, [enabled, library])

  // Which set. A project's sheets tab names its project, known before its store opens.
  const tabProject = (documentId && host.projectTab?.(documentId)?.projectId) || null
  const shown = setState?.set ?? null
  const [resolved, setResolved] = useState<{
    setId: string | null
    note: string | null
    for: string | null
  }>({
    setId: null,
    note: null,
    for: null,
  })
  useEffect(() => {
    if (!enabled || !documentId) return
    let current = true
    void indexSetFor(documentId, { shown, library, tabProject }).then((found) => {
      if (current) setResolved({ ...found, for: documentId })
    })
    return () => {
      current = false
    }
  }, [enabled, documentId, tabProject, shown?.documentId, shown?.members, library, tick])

  // The set: the Set panel's live, else the library's.
  const [librarySet, setLibrarySet] = useState<ProjectDocument | null>(null)
  const setId = resolved.for === documentId ? resolved.setId : null
  const fromPanel = !!setId && shown?.documentId === setId
  useEffect(() => {
    if (!enabled || !setId || fromPanel) {
      setLibrarySet(null)
      return
    }
    let current = true
    editor
      .read(setId)
      .then((set) => current && setLibrarySet(set))
      .catch(() => current && setLibrarySet(null))
    return () => {
      current = false
    }
  }, [enabled, setId, fromPanel, tick, editor])
  const set = fromPanel ? shown : librarySet?.documentId === setId ? librarySet : null
  const findings = set?.findings ?? EMPTY_FINDINGS

  // A project's sheets tab (SR18): the register's sheets at their current revisions, scoped.
  const register = tabProject && set?.documentId === tabProject ? set.sheets : undefined
  const projectSheets = useMemo(
    () => (tabProject ? projectIndexSheets({ sheets: register }) : null),
    [tabProject, register],
  )
  const [scope, setScope] = useState<ProjectIndexScope>('project')
  const tabStore =
    tabProject && documentId ? (host.projectTab?.(documentId)?.store() ?? null) : null
  const inView =
    scope === 'in-view' && tabStore
      ? tabStore.scroll().flatMap((ref) => (ref.sheetId ? [ref.sheetId] : []))
      : null
  const inViewKey = inView?.join(',') ?? null
  const scopedPage = useMemo(
    () =>
      scopedIndexPage(
        host.pageStore ?? null,
        host.presentationId ?? null,
        enabled,
        scope,
        host.pageId ?? null,
        host.onPageProjectedInPanel,
      ),
    [host.pageStore, host.presentationId, enabled, scope, host.pageId, host.onPageProjectedInPanel],
  )
  const indexPageId = useSyncExternalStore(scopedPage.subscribe, scopedPage.get, scopedPage.get)
  const onPage = scope === 'on-page' ? (sheetOfPage(register, indexPageId)?.id ?? null) : null
  const projectDocuments = useMemo(
    () =>
      projectSheets
        ? projectIndexDocuments(
            scopedSheets(projectSheets, scope, {
              inView: inViewKey === null ? null : new Set(inViewKey.split(',').filter(Boolean)),
              onPage,
            }),
          )
        : null,
    [projectSheets, scope, inViewKey, onPage],
  )
  /**
   * The project documents read: the whole project's, whatever the scope (level navigation steps
   * across every level), so a scope change reads nothing again; the panel's list is the scope's part.
   */
  const readDocuments = useMemo(
    () => (projectSheets ? projectIndexDocuments(projectSheets) : null),
    [projectSheets],
  )
  /**
   * A sheet file revision's document, through the tab's store (`indexDocumentOf`, made once per
   * file without opening it); null for any other document.
   */
  const sheetFileDocumentOf = (id: string): PdfDocument | null => {
    const pageId = tabStore && register ? revisionPageOf(register, id) : null
    return pageId ? (tabStore?.indexDocumentOf({ documentId: id, pageId }) ?? null) : null
  }
  const latestSheetFile = useRef(sheetFileDocumentOf)
  latestSheetFile.current = sheetFileDocumentOf

  // The documents and their stored index.
  const members = useRef(new Map<string, Promise<PdfDocument | null>>())
  useEffect(() => {
    members.current.clear()
  }, [tick])
  const documentOf = useCallback(
    (id: string): Promise<PdfDocument | null> => {
      // A project's sheet file (`sf-…`): no library document; read by its stored entries.
      const file = latestSheetFile.current(id)
      if (file) return Promise.resolve(file)
      const open = latest.current.openDocument(id)
      if (open) return Promise.resolve(open)
      let read = members.current.get(id)
      if (!read) {
        read = library
          .readPdf(id)
          .then((stored) => {
            const result = readPdfDocument(stored)
            return result.status === 'ok' ? result.document : null
          })
          .catch(() => null)
        members.current.set(id, read)
      }
      return read
    },
    [library],
  )
  const followed = documentId && !tabProject ? host.openDocument(documentId) : null
  const memberIds = useMemo(() => {
    if (readDocuments) return readDocuments.map((each) => each.documentId)
    const ids = documentId ? [documentId] : []
    for (const member of set ? pdfMembers(set) : [])
      if (!ids.includes(member.documentId)) ids.push(member.documentId)
    return ids
  }, [documentId, set, readDocuments])
  const [documents, setDocuments] = useState<{
    key: string
    list: DocumentIndex[]
    /** The PDFs read (none on a project's sheets tab): what the level results' worker reads too. */
    pdfs: PdfDocument[]
  } | null>(null)
  // The scoped sheet may add another page of a file already in the whole-project set. The file
  // IDs then stand, but the requested page references changed and must start a new store read.
  const projectPageKey = projectIndexPagesKey(readDocuments)
  const documentsKey = `${memberIds.join(',')}|${tick}|${followed?.pages.map((p) => p.id).join(',') ?? ''}|${projectPageKey}`
  // The reader keeps the values read per file for the store's life.
  const reader = useMemo(() => (store ? new DocumentIndexReader(store) : null), [store])
  const reads = useRef<SerialReads | null>(null)
  /** The files of the documents last read: writes to others do not read again. */
  const assetIds = useRef(new Set<string>())
  const readAll = useRef<(signal: AbortSignal) => Promise<void>>(async () => {})
  /** The files written since the last read (null: any; a project read re-reads only those). */
  const written = useRef<Set<string> | null>(null)
  /** The project's last read, by document: its file and what it read as. */
  const projectRead = useRef<{ key: string; byDocument: Map<string, DocumentIndex> } | null>(null)
  readAll.current = async (signal) => {
    // The tab's store is not loaded yet: still reading, not an empty project (the read effect
    // runs again once it is).
    if (readDocuments && !tabStore) return
    const key = documentsKey
    const list: DocumentIndex[] = []
    const pdfs: PdfDocument[] = []
    const files = new Set<string>()
    const changed = written.current
    written.current = new Set()
    const project = readDocuments
    if (project) {
      // The tab's sheet files through its store (`store.indexOf`), never documents of its own.
      const last = projectRead.current?.key === key ? projectRead.current.byDocument : null
      const read = await readProjectDocuments(tabStore!, project, {
        reader,
        last,
        changed,
        signal,
      })
      if (signal.aborted) return
      for (const index of read.list) list.push(index)
      for (const file of read.files) files.add(file)
      projectRead.current = { key, byDocument: read.byDocument }
    } else
      for (const id of memberIds) {
        const pdf = await documentOf(id)
        if (signal.aborted) return
        if (!pdf) continue
        pdfs.push(pdf)
        const assetId = pdf.source?.assetId
        if (assetId) files.add(assetId)
        list.push(reader ? await reader.read(pdf, signal) : emptyDocumentIndex(pdf))
      }
    if (signal.aborted) return
    assetIds.current = files
    setDocuments((before) =>
      // The same documents read the same: keep the list, so nothing computed from it changes.
      before &&
      before.key === key &&
      before.list.length === list.length &&
      before.list.every((item, i) => item === list[i])
        ? before
        : { key, list, pdfs },
    )
  }
  useEffect(() => {
    if (!enabled) return
    const serial = new SerialReads()
    reads.current = serial
    return () => {
      serial.dispose()
      if (reads.current === serial) reads.current = null
    }
  }, [enabled])
  // Other documents (or the library changed): read now, cancelling a read going.
  useEffect(() => {
    if (!enabled) return
    if (!memberIds.length) {
      // A project with no drawing sheet: nothing to read.
      if (tabProject) setDocuments({ key: documentsKey, list: [], pdfs: [] })
      return
    }
    reads.current?.request((signal) => readAll.current(signal), true)
  }, [enabled, documentsKey, reader, documentOf, tabStore])
  // The store written for a member's file (a run, a reader): read again, at most once a second.
  useEffect(() => {
    if (!enabled || !store) return
    let timer: ReturnType<typeof setTimeout> | null = null
    let lastRead = 0
    const refresh = () => {
      timer = null
      lastRead = Date.now()
      reads.current?.request((signal) => readAll.current(signal))
    }
    const unsubscribe = store.subscribe(({ assetId }) => {
      if (assetId && assetIds.current.size && !assetIds.current.has(assetId)) return
      if (!assetId) written.current = null
      else written.current?.add(assetId)
      if (timer) return
      timer = setTimeout(refresh, Math.max(0, lastRead + RUN_REFRESH_MS - Date.now()))
    })
    return () => {
      unsubscribe()
      if (timer) clearTimeout(timer)
    }
  }, [enabled, store])
  // The background index queue on a project tab (SR18): its progress since Analyze, as a job.
  // The status as a key `queued|running|done|failed`, so an unchanged status renders nothing.
  const [queueKey, setQueueKey] = useState('')
  const [queueTick, setQueueTick] = useState(0)
  const [analyzed, setAnalyzed] = useState<{
    jobId: string
    baseline: number
    startedAt: string
    shas: string[]
  } | null>(null)
  useEffect(() => {
    if (!enabled || !tabProject) return
    let live = true
    let unsubscribe: (() => void) | null = null
    void import('../intake/index-queue').then(({ madeProjectSheetIndexQueue }) => {
      const queue = madeProjectSheetIndexQueue()
      if (!live || !queue) return
      const keyOf = (status: SheetIndexQueueStatus) =>
        `${status.queued}|${status.running}|${status.done}|${status.failed}`
      const first = queue.status()
      setQueueKey(keyOf(first))
      // A key per finished sheet rendered the whole app per sheet (165 renders opening 165 sheets):
      // the counts follow at their own pace, and a run starting or ending at once.
      const paced = pacedLatest(setQueueKey, QUEUE_COUNTS_MS, queueRunChanged)
      paced.seen(keyOf(first))
      const stop = queue.subscribe((status) => paced.push(keyOf(status)))
      unsubscribe = () => {
        stop()
        paced.stop()
      }
    })
    return () => {
      live = false
      unsubscribe?.()
    }
  }, [enabled, tabProject, queueTick])
  const queueStatus = useMemo(() => {
    const [queued = 0, running = 0, done = 0, failed = 0] = queueKey
      ? queueKey.split('|').map(Number)
      : []
    return { queued, running, done, failed, known: !!queueKey }
  }, [queueKey])
  const queueRunning = queueStatus.queued + queueStatus.running > 0
  const projectJob = useMemo((): IndexJobStatus | null => {
    if (!tabProject || !documentId || !analyzed || !queueStatus.known) return null
    const finished = Math.max(0, queueStatus.done + queueStatus.failed - analyzed.baseline)
    return {
      jobId: analyzed.jobId,
      documentId,
      state: queueRunning ? 'running' : 'done',
      done: finished,
      total: finished + queueStatus.queued + queueStatus.running,
      computing: true,
      auto: false,
      passes: null,
      startedAt: analyzed.startedAt,
      finishedAt: null,
      result: null,
      error: null,
      warning: queueStatus.failed
        ? `${queueStatus.failed} sheet${queueStatus.failed === 1 ? '' : 's'} could not be indexed.`
        : null,
      finished: {},
    }
  }, [tabProject, documentId, analyzed, queueStatus, queueRunning])
  const shownJob = tabProject ? projectJob : job

  // A run ended (it may have written from another tab's view of the store): read again.
  const runEnded =
    shownJob && shownJob.state !== 'running' ? `${shownJob.jobId}|${shownJob.state}` : ''
  useEffect(() => {
    if (!enabled || !runEnded) return
    written.current = null
    reads.current?.request((signal) => readAll.current(signal))
  }, [enabled, runEnded])

  /**
   * The documents a finding may be attached to: on a project's sheets tab every revision's of its
   * register (member PDFs are no target there since `SG-21`), else the set's members.
   */
  const attachmentMembers = (project: ProjectDocument | null): string[] | undefined => {
    if (!project) return undefined
    if (!tabProject) return project.members.map((member) => member.documentId)
    return (project.sheets ?? []).flatMap((sheet) =>
      sheet.revisions.map((revision) => revision.documentId),
    )
  }
  /** `findings` followed to the register's current revisions, reading the documents they name. */
  const followFindings = async (
    list: readonly SetFinding[],
    sheets: ProjectDocument['sheets'],
    signal?: AbortSignal,
  ): Promise<FollowedFindings> => {
    const indexes = new Map<string, DocumentIndex>()
    for (const id of followedDocuments(list, sheets)) {
      const pdf = await documentOf(id)
      if (!pdf || !reader) continue
      try {
        indexes.set(id, await reader.read(pdf, signal))
      } catch {
        /* cancelled or unreadable: not known */
      }
    }
    return followProjectFindings(list, { sheets, indexOf: (id) => indexes.get(id) ?? null })
  }
  const latestFollowed = useRef(followFindings)
  latestFollowed.current = followFindings

  // Attachments (detached and orphaned findings go to Issues), again when the documents read change.
  // On a project tab the findings are first followed to the current revisions (SR18).
  const [attachments, setAttachments] =
    useState<ReadonlyMap<string, FindingAttachment>>(NO_ATTACHMENTS)
  const [shownFindings, setShownFindings] = useState<{
    for: readonly SetFinding[]
    list: readonly SetFinding[]
  } | null>(null)
  const setMembers = set?.members
  const documentList = documents?.list
  /** The Sheets tab's list: on a project's sheets tab, the scope's documents of those read. */
  const scopedKey = projectDocuments?.map((each) => each.documentId).join(',') ?? null
  const shownList = useMemo(
    () => scopedIndexes(documentList ?? NO_INDEXES, projectDocuments),
    // `projectDocuments` is read for its ids (`scopedKey`).
    [documentList, scopedKey],
  )
  /**
   * The whole project's list, whatever the scope: Find sheet links reads every current sheet, not
   * the panel's In view or On page part. Off a project tab: the documents read.
   */
  const projectList = useMemo(
    () =>
      scopedIndexes(
        documentList ?? NO_INDEXES,
        projectSheets ? projectIndexDocuments(projectSheets) : null,
      ),
    [documentList, projectSheets],
  )
  useEffect(() => {
    if (!enabled || !store || !findings.length) {
      setAttachments(NO_ATTACHMENTS)
      setShownFindings(null)
      return
    }
    let current = true
    const members = attachmentMembers(set)
    void (async () => {
      const follow = register ? await latestFollowed.current(findings, register) : null
      const list = follow?.findings ?? findings
      const found = await findingAttachments(
        list,
        onceFindingIndex(storeFindingIndex(store, documentOf)),
        { ...(members && { members }) },
      )
      for (const [id, detached] of follow?.detached ?? []) {
        const reattach: Record<string, string> = {}
        const boxes: Record<string, FindingBox> = {}
        if (detached.missing.every((path) => detached.moves[path]))
          for (const path of detached.missing) {
            const move = detached.moves[path]!
            reattach[path] = move.entryId
            if (move.box) boxes[path] = move.box
          }
        found.set(id, { status: 'detached', missing: detached.missing, reattach, boxes })
      }
      return { list, found }
    })().then(
      ({ list, found }) => {
        if (!current) return
        setShownFindings(list === findings ? null : { for: findings, list })
        setAttachments(found)
      },
      () => current && setAttachments(NO_ATTACHMENTS),
    )
    return () => {
      current = false
    }
    // `set` is read for its members and register, which are deps through `setMembers`/`register`.
  }, [enabled, findings, setMembers, register, store, documentOf, tick, documentList])

  const projectSheetCount = projectSheets?.length ?? 0
  const projectShown = projectDocuments?.reduce((sum, each) => sum + each.sheets.length, 0) ?? 0
  const projectNotIndexed = sheetsNotIndexed(shownList, projectDocuments)
  const projectData = useMemo<ProjectIndexData | null>(
    () =>
      tabProject && documentId
        ? {
            projectId: tabProject,
            tabId: documentId,
            scope,
            sheets: projectSheetCount,
            shown: projectShown,
            notIndexed: projectNotIndexed,
          }
        : null,
    [tabProject, documentId, scope, projectSheetCount, projectShown, projectNotIndexed],
  )
  const readingCounts = tabProject
    ? queueRunning
      ? {
          done: queueStatus.done + queueStatus.failed,
          total: queueStatus.done + queueStatus.failed + queueStatus.queued + queueStatus.running,
        }
      : null
    : job?.state === 'running'
      ? { done: job.done, total: job.computing || job.phase === 'sheets' ? job.total : 0 }
      : null
  const readingDone = readingCounts?.done ?? null
  const readingTotal = readingCounts?.total ?? null
  const reading = useMemo(
    () =>
      readingDone === null || readingTotal === null
        ? null
        : { done: readingDone, total: readingTotal },
    [readingDone, readingTotal],
  )
  const available = !!store
  const loading = enabled && (!documents || documents.key !== documentsKey)
  const note = resolved.for === documentId ? resolved.note : null
  const navigation = tabProject ? (documents?.list ?? NO_INDEXES) : undefined
  const dataFindings = shownFindings?.for === findings ? shownFindings.list : findings
  // The level list, fits and level checks, from the worker the settings page shares (LR17).
  const userAspects = useDrawingTags()
  const levelAspects = useMemo(() => aspectListFor(userAspects), [userAspects])
  const levels = useLevelResults({
    enabled,
    store,
    sessionKey: tabProject ?? documentId,
    sheets: !!tabProject,
    project: set,
    aspects: levelAspects,
    findings: dataFindings,
    pdfs: documents?.pdfs ?? null,
    indexes: documentList ?? NO_INDEXES,
    refreshKey: runEnded,
  })
  // One object while its fields stand: the panel under `memo` renders for what it shows.
  const data = useMemo<DrawingIndexData>(
    () => ({
      available,
      loading,
      set,
      note,
      documents: projectList,
      sheetDocuments: shownList,
      ...(navigation && { navigation }),
      findings: dataFindings,
      ...(levels !== undefined && { levels }),
      attachments,
      job: shownJob,
      reading,
      project: projectData,
    }),
    [
      available,
      loading,
      set,
      note,
      projectList,
      shownList,
      navigation,
      dataFindings,
      levels,
      attachments,
      shownJob,
      reading,
      projectData,
    ],
  )

  /** Analyze on a project's sheets tab (SR18): the shown sheets raised in the queue, then the rest. */
  const analyzeProject = async (): Promise<string | null> => {
    if (!tabProject || !store) return 'The drawing index is not available here.'
    const all = projectSheets ?? []
    if (!all.length) return 'This project has no drawing sheets to index.'
    const { madeProjectSheetIndexQueue, queueItems, QUEUED_PASSES } = await import(
      '../intake/index-queue'
    )
    // When the panel projects On page independently, read the page at command time: it may have
    // advanced without a root render, and Analyze must prioritize what the user sees now.
    const pageId =
      latest.current.pageStore && latest.current.presentationId
        ? latest.current.pageStore.getPage(latest.current.presentationId)
        : (latest.current.pageId ?? null)
    const shown =
      host.onPageProjectedInPanel && scope === 'on-page'
        ? onPageIndexDocuments(register, all, pageId)
        : (projectDocuments ?? [])
    const shownIds = new Set(shown.flatMap((each) => each.sheets.map((sheet) => sheet.sheetId)))
    const shownFiles: string[] = []
    const restFiles: string[] = []
    for (const sheet of all) {
      const shown = shownIds.has(sheet.sheetId)
      // The cheap passes intake stored are not run again: only files missing a queued pass go.
      if (await sheetFileIndexed(store, sheet.sha256, sheet.sourceIndex, QUEUED_PASSES)) continue
      ;(shown ? shownFiles : restFiles).push(sheet.sha256)
    }
    if (!shownFiles.length && !restFiles.length) return 'Every sheet is indexed.'
    const queue = madeProjectSheetIndexQueue()
    if (!queue) return 'The background index queue is not available here.'
    const status = queue.status()
    setAnalyzed({
      jobId: `sheet-queue-${Date.now()}`,
      baseline: status.done + status.failed,
      startedAt: new Date().toISOString(),
      shas: [...shownFiles, ...restFiles],
    })
    // Asked for by hand: sheets the queue tried this session go again.
    queue.enqueue(queueItems(tabProject, shownFiles), 'visible', { again: true })
    queue.enqueue(queueItems(tabProject, restFiles), 'background', { again: true })
    setQueueTick((n) => n + 1)
    return null
  }

  /**
   * A page-scoped Analyze on a project's sheets tab (Detect slab regions, Detect rooms and walls):
   * each page's own sheet file is run (`refOf`), with the request's pages and passes, as a single
   * PDF's run is; the view itself has no file to index.
   */
  const analyzeTabPages = async (tabId: string, request: IndexRunRequest) => {
    const service = drawingIndexService()
    if (!service || !store) return 'The drawing index is not available here.'
    const tab = host.projectTab?.(tabId)?.store() ?? null
    if (!tab) return PAGES_NOT_LOADED
    return (await requestPageDocuments(service, tab, request.pageIds ?? [], request)).refusal
  }

  /**
   * One undo step `label` on the set: `change` gives the next project or the refusal text; a PDF in
   * no set gets `needsSet` (Q5), or the note why its set could not be found.
   */
  const editSet = async (
    label: string,
    change: (current: ProjectDocument) => ProjectDocument | string,
  ): Promise<IndexEditOutcome> => {
    const target = set?.documentId
    if (!target) {
      if (resolved.note) return { ok: false, reason: resolved.note }
      const name = (documentId && latest.current.openDocument(documentId)?.name) || 'this PDF'
      return { ok: false, needsSet: projectSetName(name) }
    }
    let refusal: string | null = null
    const outcome = await editor.edit(target, label, (current) => {
      const next = change(current)
      if (typeof next === 'string') refusal = next
      return next
    })
    if (!outcome.ok) return { ok: false, reason: refusal ?? outcome.reason }
    if (!fromPanel) setTick((n) => n + 1)
    return { ok: true }
  }

  const controls: DrawingIndexControls = {
    async analyze(id = documentId ?? undefined, request = {}) {
      if (tabProject && id === documentId)
        return request.pageIds?.length ? analyzeTabPages(id, request) : analyzeProject()
      const service = drawingIndexService()
      if (!service || !store) return 'The drawing index is not available here.'
      if (!id) return 'Open a PDF first.'
      const status = await service.request(id, request)
      return 'refusal' in status ? status.refusal : null
    },
    async reindex(pages, passes) {
      const service = drawingIndexService()
      if (!service || !store) return 'The drawing index is not available here.'
      const byDocument = new Map<string, string[]>()
      for (const { documentId: id, pageId } of pages) {
        const list = byDocument.get(id) ?? []
        if (!list.includes(pageId)) list.push(pageId)
        byDocument.set(id, list)
      }
      if (!byDocument.size) return 'Choose the sheets to re-index.'
      let refusal: string | null = null
      for (const [id, pageIds] of byDocument) {
        const status = await service.reindex(id, pageIds, passes)
        if ('refusal' in status) refusal ??= status.refusal
      }
      return refusal
    },
    cancel() {
      if (tabProject && analyzed) {
        void import('../intake/index-queue').then(({ madeProjectSheetIndexQueue }) =>
          madeProjectSheetIndexQueue()?.cancel(analyzed.shas),
        )
        return
      }
      if (documentId) drawingIndexService()?.cancel(documentId)
    },
    setScope(next) {
      setScope(next)
    },
    edit(label, change) {
      return editSet(label, (current) => {
        const next = change(current.findings ?? [])
        if ('refusal' in next) return next.refusal
        if (sameFindings(current.findings ?? [], next.findings)) return current
        return reviseProjectDocument(current, (draft) => {
          draft.findings = next.findings
        })
      })
    },
    async reattach(ids) {
      const target = set?.documentId
      if (!target || !store) return 'Nothing to re-attach.'
      const wanted = new Set(ids)
      let moved = 0
      const outcome = await editor.edit(target, 'Re-attach finding', async (current) => {
        const index = storeFindingIndex(store, documentOf)
        const members = { members: attachmentMembers(current) ?? [] }
        // On a project tab: a finding of an earlier revision moves to the current one (SR18).
        const follow = tabProject
          ? await latestFollowed.current(current.findings ?? [], current.sheets)
          : null
        moved = 0
        const next: SetFinding[] = []
        for (const finding of current.findings ?? []) {
          const detached = wanted.has(finding.id) ? follow?.detached.get(finding.id) : undefined
          const reattached = !wanted.has(finding.id)
            ? null
            : detached
              ? detached.missing.every((path) => detached.moves[path])
                ? retargetedFinding(finding, detached.moves)
                : null
              : await reattachedFinding(finding, index, members)
          if (reattached) moved++
          next.push(reattached ?? finding)
        }
        if (!moved) return current
        return reviseProjectDocument(current, (draft) => {
          draft.findings = next
        })
      })
      if (!outcome.ok) return outcome.reason
      if (!moved) return 'The finding has no entry near its old place to re-attach to.'
      if (!fromPanel) setTick((n) => n + 1)
      return null
    },
    async makeSet() {
      if (!documentId) return 'Open a PDF first.'
      const document = latest.current.openDocument(documentId)
      if (!document) return 'The PDF is not open.'
      try {
        const name = projectSetName(document.name)
        const members = [setMemberFor(document)]
        const saved = library.createProject
          ? await library.createProject(name, members)
          : await library.saveProject(createProjectDocument({ name, members }), null)
        rememberProjectSet(documentId, saved.documentId)
        setResolved({ setId: saved.documentId, note: null, for: documentId })
        setLibrarySet(saved)
        return null
      } catch (error) {
        return error instanceof Error ? error.message : 'The project could not be made.'
      }
    },
    editRegionEdges(label, change) {
      return editSet(label, (current) => {
        const next = change(current.regionEdges)
        if (typeof next === 'string') return next
        return reviseProjectDocument(current, (draft) => {
          draft.regionEdges = next
        })
      })
    },
    async editSheetLinks(label, change) {
      const target = set?.documentId
      if (!target) return 'Sheet links are kept in a project: make one first.'
      const outcome = await editor.edit(target, label, (current) => {
        const next = change(current.sheetLinks ?? [])
        if (typeof next === 'string') return next
        return reviseProjectDocument(current, (draft) => {
          draft.sheetLinks = next
        })
      })
      if (!outcome.ok) return outcome.reason
      if (!fromPanel) setTick((n) => n + 1)
      return null
    },
    editLevels(label, change) {
      return editSet(label, (current) => {
        const next = change(current)
        if ('refusal' in next) return next.refusal
        return applyLevelListChange(current, next)
      })
    },
    editFits(label, change) {
      return editSet(label, (current) => {
        const next = change(current)
        if ('refusal' in next) return next.refusal
        return reviseProjectDocument(current, (draft) => {
          if (next.findings.length) draft.findings = next.findings
          else delete draft.findings
          if (next.grid) draft.grid = next.grid
        })
      })
    },
    editAreas(label, change) {
      return editSet(label, (current) => {
        const next = change(current)
        if ('refusal' in next) return next.refusal
        return reviseProjectDocument(current, (draft) => {
          if (next.areas.length) draft.areas = next.areas
          else delete draft.areas
        })
      })
    },
    async findSheetLinks() {
      const target = set?.documentId
      if (!target)
        return { message: 'Sheet links are kept in a project: make one first.', error: true }
      const service = drawingIndexService()
      if (!service) return { message: 'The drawing index is not available here.', error: true }
      const indexes = projectList
      // One discipline and aspect: the view tags with the project's register and list.
      const candidates = sheetLinkCandidates(
        indexes,
        findings,
        sheetToSheetLinks(set?.sheetLinks),
        {
          register: set?.sheets,
          members: set?.members,
          aspects: aspectListFor(drawingTagsStore().getSnapshot()),
          levelShifts: set?.levelShifts,
        },
      ).slice(0, MAX_LINK_CANDIDATES)
      if (!candidates.length)
        return {
          message:
            'No sheets to link: no partial and overall plan views (or two at two scales) of one level, discipline and aspect are indexed, or they are linked already.',
        }
      const { allSheetGridCrossings } = await import('../agent/sheet-source')
      const { fitSheetToSheet } = await import('../project/sheet-links')
      const targets = new Map<string, Awaited<ReturnType<typeof service.target>>>()
      const targetOf = async (documentId: string) => {
        let read = targets.get(documentId)
        if (!read) {
          read = await service.target(documentId)
          targets.set(documentId, read)
        }
        return 'refusal' in read ? null : read
      }
      const crossingsOf = async (view: (typeof candidates)[number]['from']) => {
        const read = await targetOf(view.documentId)
        if (!read) return null
        const crossings = await allSheetGridCrossings(read, view.pageId, view.readerViewId)
        return 'refusal' in crossings ? null : crossings.crossings
      }
      // The pair's alignment from each view's fit to the project grid; a pair fitted on its own
      // crossings only where a view is unaligned.
      const fits = readViewFits(indexes, { findings, grid: set?.grid, register: set?.sheets })
      const standing: SetSheetToSheetLink[] = []
      for (const candidate of candidates) {
        const from = await targetOf(candidate.from.documentId)
        const to = await targetOf(candidate.to.documentId)
        if (!from || !to) continue
        const fromFit = fits.fit(candidate.from.documentId, candidate.from.viewId)
        const toFit = fits.fit(candidate.to.documentId, candidate.to.viewId)
        const derived = fromFit && toFit ? linkFitFromViews(fromFit, toFit) : null
        let fit = derived
        if (!fit) {
          const a = await crossingsOf(candidate.from)
          const b = await crossingsOf(candidate.to)
          fit = a && b ? fitSheetToSheet(a, b) : null
        }
        if (!fit) continue
        const judged =
          derived && fromFit && toFit
            ? judgeFitsLink(candidate, fromFit, toFit, derived)
            : judgeSheetFit(candidate, fit)
        if (!judged.ok) continue
        standing.push(
          sheetLinkOf(
            candidate,
            fit,
            { from: from.document.source.assetId, to: to.document.source.assetId },
            { id: `link-${globalThis.crypto.randomUUID()}` },
          ),
        )
      }
      if (!standing.length)
        return {
          message: `${candidates.length} pair${candidates.length === 1 ? '' : 's'} of views share a level, but their grids do not fit well enough to link them.`,
        }
      const outcome = await editor.edit(
        target,
        standing.length === 1 ? 'Link sheets' : `Link ${standing.length} sheets`,
        (current) =>
          reviseProjectDocument(current, (draft) => {
            let links = current.sheetLinks ?? []
            for (const link of standing) links = withSheetLink(links, link)
            draft.sheetLinks = links
          }),
      )
      if (!outcome.ok) return { message: outcome.reason, error: true }
      if (!fromPanel) setTick((n) => n + 1)
      return {
        message: `Linked ${standing.length} of ${candidates.length} sheet pairs; check them in Linked sheets.`,
      }
    },
    async undo(redo = false) {
      if (!set) return redo ? 'Nothing to redo.' : 'Nothing to undo.'
      const outcome = await editor.undo(set.documentId, redo)
      if (!outcome.ok) return outcome.reason
      if (!fromPanel) setTick((n) => n + 1)
      return null
    },
    nextStep(redo = false) {
      return set ? editor.nextStep(set.documentId, redo) : null
    },
  }
  return [data, controls]
}

const sameFindings = (a: readonly SetFinding[], b: readonly SetFinding[]) =>
  a.length === b.length && JSON.stringify(a) === JSON.stringify(b)
