/**
 * A project's sheets as tabs of the PDF app (`PS-7` wiring; several tabs per project): the project
 * store built through `sheetStoreFor({ kind: 'project', ... })`, over the library's project
 * document, the platform's sheet storage, the sheet file resolver (`project-sheet-content.ts`) and
 * the project setup source, with its autosave and its scroll window. React-free: `useSheetStores`
 * holds them.
 *
 * Two parts. A **`ProjectSheetSession`**, one per open project and reference-counted by its tabs,
 * owns the project document and its re-reads, the store with its autosave and flush, live editing,
 * the after-work on open, notices, rename, and the index queue's pause when any tab's window moves.
 * A **`ProjectSheetTab`**, one per tab id (`sheets.<projectId>` and `sheets.<projectId>~<key>`),
 * owns the view: the filter, the Sheets section's filter, folded groups and open revisions (not
 * saved: the section and a tile's bar agree), the revealed hidden sheets and Show hidden sheets,
 * the folds, the window (`showWindow`), `applyRequest`, `revealPages` and `exportPageIds`; its
 * `store()` is the session's store scoped to its scroll and id (`scopedProjectStore`). The last
 * active tab's scroll is the store's default (`setScroll`), so code handed the session's store
 * reads what the user last looked at.
 *
 * - **The project document** is read once, then again whenever the library changes (another tab,
 *   intake writing the register): each read is a new object, which the store's views and queries
 *   follow. A setup or register save writes it through `saveProject` (compare-and-swap on
 *   `revisionId`).
 * - **Autosave:** the store's `onDirty` schedules `flush` after the autosave delay; a flush's
 *   conflicts, setup conflict or failure are reported (`onFlushed`). Closing the project's last
 *   tab flushes.
 * - **The window** (`showWindow`): the pages in view and a margin load their records and sizes,
 *   open their sheet files and are raised in the intake index queue (`prioritize(…, 'visible')`).
 * - **After-work on open**: once the store is open, `afterWork` queues the index passes and
 *   alignments the saved project still owes (`queueIntakeAfterWork`).
 * - **Live** (`liveProject`): with a transport, `project-tab-live.ts` runs the store live from when
 *   it is made until the project's last tab closes. Once per app session a project with sheets asks
 *   the storage to persist, and the desktop's recovered interrupted saves are told (`onNotice`).
 * - **Sheet collections**: which one is on is the tab's, in its section filter
 *   (`SheetsGridFilter.collection`), kept for a reload and copied by a fork. Under one, Hide
 *   applies first (SC12). Who may edit them is asked once of `canEditProject`; a tab showing a set
 *   as issued offers no management.
 * - **Hidden sheets**: the user's hidden sheets (`sheetHiddenStore`, per browser) leave the scroll
 *   whatever its filter says (`withHiddenSheets`: the store's `excludeSheetIds`, never the route's
 *   filter or the section's), unless Show hidden sheets is on (`hiddenSheets().show`, not
 *   remembered: off each time the tab opens, HS6) or a request showed them for now (`revealed`: a
 *   link, the Drawing register, Go to sheet; this tab only). The hidden set is shared; `revealed`
 *   and `show` are per tab. One place for every reader: `hiddenSheets()` and `subscribeHidden`
 *   (`useHiddenSheets`), so the viewer's fold lines read the same sets.
 */
import { AUTOSAVE_DELAY_MS } from '../../persistence/save-status'
import { NO_HIDDEN_SHEETS, type SheetHiddenStore, sheetHiddenStore } from '../project/sheet-hidden'
import { renameSet } from '../../persistence/set-edits'
import type { ProjectDocument } from '../../persistence/project-document'
import type { DocumentPresence } from '../../persistence/tab-presence'
import type {
  ProjectSheetStorage,
  SheetStorageRecovery,
} from '../../persistence/project-sheet-storage'
import { SET_DISCIPLINES, type SetDiscipline } from '../../persistence/set-disciplines'
import {
  forgetProjectSheetsFilter,
  isFirstSheetsTab,
  keepProjectSheetsFilter,
  lastProjectSheetsFilter,
  type ProjectSheetsFilter,
  type ProjectSheetsTarget,
  projectSheetsDocumentId,
  readSheetsTabValue,
  writeSheetsTabValue,
} from '../../shell/project-sheets-route'
import {
  EMPTY_SHEETS_GRID_FILTER,
  type HiddenSheetsShow,
  NO_SHEET_ID,
  type SheetsGridFilter,
  type SheetsGridGroupKey,
  sectionFilterOf,
  sectionScrollFilter,
} from '../panel/sheets-section/model'
import { sheetStoreFor } from '../store/factory'
import { cachedSheetPageInfo, projectRegister, scrollPages } from '../store/project-pages'
import { projectDocumentRegisterSource } from '../store/project-register-source'
import { projectDocumentSetupSource, setupPartsOf } from '../store/project-setup'
import {
  type ProjectSheetStore,
  type RegisterStepChange,
  scopedProjectStore,
} from '../store/project-store'
import type { ProjectFlushResult, ProjectScrollFilter } from '../store/project-types'
import type { PageRef } from '../store/types'
import type { SheetFold } from '../view/page-folds'
import { NO_SHEET_FOLDS, sameSheetFolds, scrollSheetFolds } from './sheet-folds'
import {
  type SheetFileResolverInput,
  type SheetFileResolver,
  sheetFileResolver,
} from './project-sheet-content'
import {
  type ProjectLiveTransport,
  type ProjectTabLive,
  startProjectTabLive,
} from './project-tab-live'

/** Adjustable policy of the project scroll. */
export const PROJECT_SCROLL = Object.freeze({
  /** Sheets loaded before and after the ones in view. */
  windowMargin: 3,
  /**
   * The background index queue starts no new sheet for this long after the window moved, ms: its
   * work (reading each sheet's linework on the main thread) made the scroll's frames late.
   */
  indexPauseMs: 2_000,
  /**
   * Changes of the tab (records, sizes and readers of sheets coming into the window, edits) are
   * told to the app, which draws again (costly), only once the scroll has rested this long, ms:
   * while the column scrolls, the app draws anyway for each new page in view and reads them then.
   */
  quietMs: 250,
  /** The longest a change waits for the scroll to rest, ms. */
  changeWaitMs: 1_000,
  /**
   * Sheet files opening outside the window in view (each sheet's size read when a project opens, the
   * index queue) are told to the app together, this often, ms: nothing in view waits for them, and
   * each notice rebuilds the view with the sizes read so far and draws the app again.
   */
  backgroundOpensMs: 500,
})

const DISCIPLINES = new Set<string>(SET_DISCIPLINES)

/** The store's scroll filter of a route's filter (unknown disciplines left out). */
export function scrollFilterOf(filter: ProjectSheetsFilter): ProjectScrollFilter {
  const disciplines = filter.disciplines?.filter((name): name is SetDiscipline =>
    DISCIPLINES.has(name),
  )
  return {
    ...(filter.disciplines ? { disciplines: disciplines ?? [] } : {}),
    ...(filter.issueIds ? { issueIds: filter.issueIds } : {}),
    ...(filter.asOfIssueId ? { asOfIssueId: filter.asOfIssueId } : {}),
    ...(filter.revisions ? { revisions: filter.revisions } : {}),
    ...(filter.kinds ? { kinds: filter.kinds } : {}),
    ...(filter.sheetIds ? { sheetIds: filter.sheetIds } : {}),
    ...(filter.order ? { order: filter.order } : {}),
  }
}

/**
 * The store's scroll for the tab's filter: ordered by discipline unless the filter says otherwise,
 * so the scroll reads in the Sheets section's order (its rows are grouped by discipline, SR15).
 */
export const shownScrollOf = (filter: ProjectSheetsFilter): ProjectScrollFilter =>
  scrollFilterOf({ order: 'discipline', ...filter })

/**
 * What the Sheets section has open on a project tab: one object until the filter or either set
 * changes, so every browser of the tab draws again.
 */
export interface ProjectSheetTabSectionOpen {
  /** Discipline groups folded. */
  collapsed: ReadonlySet<SheetsGridGroupKey>
  /** Sheets whose earlier revisions are shown. */
  expanded: ReadonlySet<string>
}

/** No project tab: nothing folded, no revisions open. */
export const NO_TAB_SECTION_OPEN: ProjectSheetTabSectionOpen = Object.freeze({
  collapsed: new Set<SheetsGridGroupKey>(),
  expanded: new Set<string>(),
})

/** The hidden sheets of a project tab now (one object until something changes). */
export interface ProjectSheetTabHidden {
  /** The user's hidden sheets of the project (`sheetHiddenStore`, HS1). */
  hidden: ReadonlySet<string>
  /**
   * Hidden sheets shown in the scroll for now, in place (a request named them: a link, the Drawing
   * register's Open, Go to sheet's pick; later an opened fold). This tab only, never remembered; a
   * sheet unhidden leaves it.
   */
  revealed: ReadonlySet<string>
  /** How the Sheets section and the scroll show hidden sheets (Show hidden sheets, the chip). */
  show: HiddenSheetsShow
}

export const NO_TAB_HIDDEN: ProjectSheetTabHidden = Object.freeze({
  hidden: NO_HIDDEN_SHEETS,
  revealed: NO_HIDDEN_SHEETS,
  show: 'off',
})

/**
 * The store's scroll `scroll` with the user's hidden sheets (HS8): left out (`excludeSheetIds`)
 * but the ones `revealed` and those "<issue> · changed" lists (`changed`, HS4); every one with
 * Show hidden sheets (`shown`); only them for the "n hidden" chip's body (`only`). The filter's own
 * fields are never changed but `sheetIds` in `only`, narrowed to the hidden ones.
 */
export function withHiddenSheets(
  scroll: ProjectScrollFilter,
  hidden: ProjectSheetTabHidden,
  changed: readonly string[] = [],
): ProjectScrollFilter {
  if (!hidden.hidden.size || hidden.show === 'shown') return scroll
  if (hidden.show === 'only') {
    const ids = scroll.sheetIds?.length
      ? scroll.sheetIds.filter((id) => hidden.hidden.has(id))
      : [...hidden.hidden]
    return { ...scroll, sheetIds: ids.length ? ids : [NO_SHEET_ID] }
  }
  const kept = new Set(changed)
  const excluded = [...hidden.hidden].filter((id) => !hidden.revealed.has(id) && !kept.has(id))
  return excluded.length ? { ...scroll, excludeSheetIds: excluded } : scroll
}

/** The library calls a project tab makes (`Platform['library']`). */
export interface ProjectTabLibrary {
  readProject(id: string): Promise<ProjectDocument>
  saveProject(document: unknown, baseRevisionId: string | null): Promise<ProjectDocument>
  /** Another tab or window changed the library. */
  subscribe?(listener: () => void): () => void
  /**
   * This page's own committed writes (intake writing the register while the tab is open, Home's
   * edits); the tab's own saves are told too and read as unchanged (same `revisionId`).
   */
  subscribeOwnWrites?(listener: () => void): () => void
}

export interface ProjectSheetTabDeps {
  library: ProjectTabLibrary
  storage: ProjectSheetStorage
  /** Opens a reader on a sheet file's bytes (`PdfSession.openBytesReader` with its context). */
  openReader: SheetFileResolverInput['open']
  /** The intake index queue (`projectSheetIndexQueue`): sheets in view are raised. */
  indexQueue?: {
    prioritize(sha256s: readonly string[], priority: 'visible'): void
    pause?(ms: number): void
  }
  /**
   * The after-work worked out from the saved project (unindexed sheet files and pending alignments
   * queued again), called once the store is open; `signal` aborts when the tab closes. Absent:
   * nothing is queued on open.
   */
  afterWork?(project: ProjectDocument, signal: AbortSignal): void
  /** The autosave delay (default `AUTOSAVE_DELAY_MS`). */
  delayMs?: number
  /** Something a render reads changed (the store opened, the project re-read, a reader opened). */
  onChange(): void
  /** A flush ended (shown when it met conflicts or failed). */
  onFlushed?(result: ProjectFlushResult): void
  /** Live editing per sheet (`liveProject`): the app's transport; absent: never live. */
  live?: ProjectLiveTransport
  /** Something to tell the person once (interrupted saves recovered at start). */
  onNotice?(message: string): void
  /**
   * Edits the project as one step of its history (`SetEditor.edit`: through the PDF app's Set panel
   * when it shows the project, so the panel and its saves stay in order); absent: the tab saves the
   * project itself (compare-and-swap).
   */
  editProject?(
    id: string,
    label: string,
    change: (project: ProjectDocument) => ProjectDocument,
  ): Promise<{ ok: true } | { ok: false; reason: string }>
  /** The user's hidden sheets (default `sheetHiddenStore()`, this browser's). */
  hidden?: SheetHiddenStore
  /**
   * Marks the project's sheets open while the session lives (`project-sheets` presence), so the
   * in-app runner leaves them to this window rather than writing behind it; absent or null: never
   * marked.
   */
  presence?: Pick<DocumentPresence, 'claim' | 'release'> | null
  /**
   * Has the in-app runner give the project's sheets up (it saves, closes and lets go,
   * `takeOverDocument`) before the session reads the project; absent: nothing to take over.
   */
  takeOver?(projectId: string): Promise<unknown>
  /**
   * A register step of the store's history was committed, undone or redone (issue order), told
   * after the tab saved it: the app queues its sheets' neighbour work (`registerStepChanges`,
   * `queueNeighbourWork`).
   */
  onRegisterStep?(projectId: string, change: RegisterStepChange): void
  /**
   * Whether the person may edit the project's shared lists (SC15: `projectRoleAtLeast(role,
   * 'editor')` in the cloud). Absent: yes, a local project. Until it answers: no; a failed answer is
   * asked again with the next project document read.
   */
  canEditProject?(projectId: string): Promise<boolean>
}

export interface ProjectSheetTab {
  readonly projectId: string
  /** The PDF app's document id of the tab (`projectSheetsTabId`; the first: `projectSheetsDocumentId`). */
  readonly documentId: string
  /**
   * The project store as this tab sees it (`scopedProjectStore`: the session's store, with calls
   * that pass no scroll filter reading this tab's and views named by this tab's id), once the
   * project document is read; null before, or when it could not be. One object per store.
   */
  store(): ProjectSheetStore | null
  /** Why the project could not be opened, or null. */
  failed(): string | null
  /** Resolves when the store is made (or the project failed to open). */
  readonly ready: Promise<void>
  /** The project document now (null until read). */
  project(): ProjectDocument | null
  /** The filter the scroll shows now. */
  filter(): ProjectSheetsFilter
  /**
   * The store's scroll filter of the tab now (`filter` with its hidden sheets, `withHiddenSheets`),
   * one object until it changes: what `store()` passes to the shared store.
   */
  scrollNow(): ProjectScrollFilter
  /** Shows `filter` (kept as the project's last in this browser tab). */
  setFilter(filter: ProjectSheetsFilter): void
  /**
   * The Sheets section's filter (SR17): the one `filter` as the section's header shows it (with
   * its search and revision state when the section set it, else `sectionFilterOf(filter())`).
   */
  sectionFilter(): SheetsGridFilter
  /** The section's header changed: the scroll shows what it shows (`sectionScrollFilter`). */
  setSectionFilter(filter: SheetsGridFilter): void
  /** The Sheets section's folded groups and open revisions (per tab, not saved; SHB8). */
  sectionOpen(): ProjectSheetTabSectionOpen
  /** Folds or unfolds a discipline group of the section. */
  toggleSectionGroup(key: SheetsGridGroupKey): void
  /** Shows or hides a sheet's earlier revisions in the section. */
  toggleSectionRevisions(sheetId: string): void
  /**
   * Whether the tab offers managing the project's sheet collections now (SC15): the person may edit
   * the project, and the tab is not showing a set as issued. `subscribeSection` tells its changes.
   */
  canEditCollections(): boolean
  /** Hears every change of `sectionOpen()`, the filter's too; returns the unsubscribe. */
  subscribeSection(listener: () => void): () => void
  /**
   * An `openProjectSheets` request: its filter shown (if any), then the page id of the sheet to
   * scroll to (its current revision), or null. Waits for the store.
   */
  applyRequest(target: ProjectSheetsTarget): Promise<string | null>
  /**
   * Pages (by page id, any revision) the filter hides are shown: the filter is widened to every
   * sheet, as `applyRequest` does for a hidden sheet. True when it was widened.
   */
  revealPages(pageIds: readonly string[]): boolean
  /** The pages in view (by page id): their window is loaded, sized, opened and raised. */
  showWindow(pageIds: readonly string[]): void
  /** The hidden sheets now (see `ProjectSheetTabHidden`). */
  hiddenSheets(): ProjectSheetTabHidden
  /** Hears every change of `hiddenSheets()` (another tab's hiding too); returns the unsubscribe. */
  subscribeHidden(listener: () => void): () => void
  /** Hides or unhides sheets for the user (`SheetHiddenStore.setHidden`); the scroll follows. */
  setSheetsHidden(sheetIds: readonly string[], hidden: boolean): void
  /** Show hidden sheets (`shown`), only them (`only`), or neither (`off`); not remembered (HS6). */
  setHiddenShow(show: HiddenSheetsShow): void
  /** Hidden sheets among `sheetIds` join the scroll for now (`revealed`); true when one did. */
  revealSheets(sheetIds: readonly string[]): boolean
  /** Revealed sheets leave the scroll again (`sheetIds` absent: every one; a fold's Collapse). */
  concealSheets(sheetIds?: readonly string[]): void
  /**
   * The fold lines of the scroll (`scrollSheetFolds`) over `pages` (the tab's view pages): one
   * object until they change, so every layout of the tab's pages gets the same folds. None before
   * the store opens.
   */
  sheetFolds(pages: readonly { id: string }[]): readonly SheetFold[]
  /**
   * A fold line's click: a closed fold's sheets join the scroll for now (`revealSheets`); an
   * opened one's Collapse takes them out again (`concealSheets`), and with Show hidden sheets on
   * (every fold open) turns it off, so every fold closes.
   */
  toggleFold(fold: SheetFold): void
  /**
   * The pages File › Export PDF… writes for `pageIds` (the dialog's choice over the tab's pages):
   * every page of the tab, all of them, is the scroll's filter with the user's hidden sheets back
   * in their place (HS5: only a filter narrows an export, never the hidden set); the current page
   * or a range is kept as chosen.
   */
  exportPageIds(pageIds: readonly string[]): readonly string[]
  /** Flushes the project now (the autosave timer cancelled; the session's). */
  flushNow(): Promise<ProjectFlushResult | null>
  /**
   * Renames the project (the Sheets tab's name field, File › Rename): the refusal at once, or null
   * and the save in the background (`renamed` resolves when it is done). A conflict is retried once
   * on the project read again, then told through `onNotice`.
   */
  rename(name: string): string | null
  /** The last rename's save (true: saved or nothing to save). */
  renamed(): Promise<boolean>
  /** The project session the tab is a view of (shared with the project's other tabs). */
  session(): ProjectSheetSession
  /**
   * The Sheets section's filter when the section set the scroll's (`setSectionFilter`), else null
   * (the filter was set directly): what `ProjectSheetTabs.fork` copies.
   */
  ownSectionFilter(): SheetsGridFilter | null
  /**
   * Closes the tab's view; with the project's last tab the session is flushed, its readers closed
   * and it stops listening (STB8).
   */
  dispose(): Promise<void>
}

/** The parts of a project document the sheet setup is read from, as one comparable string. */
const setupOf = (project: ProjectDocument) =>
  JSON.stringify([
    project.takeoff ?? null,
    project.sheetSetup ?? null,
    project.guides ?? null,
    project.setupRevision ?? 0,
  ])

const isConflict = (error: unknown) =>
  !!error && typeof error === 'object' && (error as { code?: unknown }).code === 'conflict'

/** What the Sheets tab's rename says. */
export const PROJECT_RENAME_TEXT = Object.freeze({
  empty: 'A project needs a name.',
  notOpen: 'The project is not open yet.',
  conflict: 'The project was changed elsewhere, so it was not renamed. Try again.',
  failed: 'The project could not be renamed.',
})

/**
 * A project open in the PDF app: what every Sheets tab of the project shares. One per open project,
 * reference-counted by its tabs: made with the first, flushed and closed with the last (STB8).
 */
export interface ProjectSheetSession {
  readonly projectId: string
  /** The id the store's own views carry: the project's first Sheets tab's (`projectSheetsDocumentId`). */
  readonly documentId: string
  /**
   * The project store, once the project document is read; null before, or when it could not be.
   * Shared by every tab of the project (one history, one save, one live room); calls that pass no
   * scroll filter read the last active tab's (`lastActive`).
   */
  store(): ProjectSheetStore | null
  /** Why the project could not be opened, or null. */
  failed(): string | null
  /** Resolves when the store is made (or the project failed to open). */
  readonly ready: Promise<void>
  /** The project document now (null until read). */
  project(): ProjectDocument | null
  /** Flushes now (the autosave timer cancelled). */
  flushNow(): Promise<ProjectFlushResult | null>
  /** Renames the project (`ProjectSheetTab.rename`). */
  rename(name: string): string | null
  /** The last rename's save (true: saved or nothing to save). */
  renamed(): Promise<boolean>
  /** The ids of the tabs over the session, the last active first. */
  tabIds(): readonly string[]
  /** The project's last active Sheets tab (STB5), or null when none is open. */
  lastActive(): string | null
}

/** A tab as its session sees it. */
interface SessionView {
  readonly documentId: string
  /** The tab's store scroll filter now. */
  scrollNow(): ProjectScrollFilter
  /** A newer project document was adopted (the tab shows its section's sheets again). */
  projectChanged(before: ProjectDocument, next: ProjectDocument): void
  /** `canEditProject` changed its answer. */
  editRoleChanged(): void
}

/** The session's members for its tabs. */
interface ProjectSheetSessionCore extends ProjectSheetSession {
  /** Whether the person may edit the project (`ProjectSheetTabDeps.canEditProject`). */
  canEditProject(): boolean
  /** A tab joins; the returned call leaves (the session flushes and closes with its last tab). */
  attach(view: SessionView): () => Promise<void>
  /**
   * Keeps the session open with no tab (the takeoff workbook writing the project's markups); the
   * returned call lets go. A hold is no tab: not in `tabIds`, never `lastActive`. The session
   * flushes and closes once no tab and no hold is left.
   */
  hold(): () => Promise<void>
  /** Tab `documentId` became the active one (its filter is the store's default). */
  activate(documentId: string): void
  /** Tab `documentId`'s scroll filter changed. */
  scrollChanged(documentId: string): void
  /**
   * Tab `documentId`'s window moved: its pages load, its sheet files' readers stay open, and the
   * index queue holds off (`PROJECT_SCROLL`).
   */
  loadWindow(documentId: string, refs: readonly PageRef[], shas: readonly string[]): void
  readonly disposed: boolean
}

/** The project session of `projectId` (see `ProjectSheetSession` and the file comment). */
function createProjectSheetSession(
  projectId: string,
  deps: ProjectSheetTabDeps,
): ProjectSheetSessionCore {
  const documentId = projectSheetsDocumentId(projectId)
  let project: ProjectDocument | null = null
  /** RY4: a setup saved over a project another writer moved, for `afterFlush`. */
  let rebased: { before: ProjectDocument; after: ProjectDocument } | null = null
  /** RY4: the setup saved is not the store's (the project's checklist kept), for `afterFlush`. */
  let readSetupAgain = false
  let store: ProjectSheetStore | null = null
  let failure: string | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let flushing: Promise<ProjectFlushResult | null> | null = null
  let disposed = false
  const closed = new AbortController()
  let stopListening: (() => void) | null = null
  let resolver: SheetFileResolver | null = null
  let live: ProjectTabLive | null = null
  /** The tabs over the session, the last active first. */
  const views: SessionView[] = []
  /** Holds with no tab (`hold`). */
  let holds = 0
  let disposing: Promise<void> | null = null
  /** Closes the session when nothing is over it now. */
  const closeIfUnused = () => {
    if (views.length || holds) return Promise.resolve()
    disposing ??= dispose()
    return disposing
  }
  /** The store's default scroll: the last active tab's. */
  const syncDefault = () => {
    const active = views[0]
    if (store && active) store.setScroll(active.scrollNow())
  }

  /**
   * Changes are told to the app (`deps.onChange`) when no window load runs and the scroll has
   * rested for `PROJECT_SCROLL.quietMs` since the window last moved, at the latest
   * `changeWaitMs` after the first change waiting.
   */
  let holding = 0
  let windowMovedAt = Number.NEGATIVE_INFINITY
  let waitingSince: number | null = null
  let changeTimer: ReturnType<typeof setTimeout> | null = null
  const tell = () => {
    if (changeTimer) clearTimeout(changeTimer)
    changeTimer = null
    waitingSince = null
    // The app is about to read everything, the background opens so far too.
    if (backgroundOpensTimer) clearTimeout(backgroundOpensTimer)
    backgroundOpensTimer = null
    if (!disposed) deps.onChange()
  }
  const settle = () => {
    if (waitingSince === null) return
    const now = Date.now()
    const due = Math.min(
      holding ? Number.POSITIVE_INFINITY : windowMovedAt + PROJECT_SCROLL.quietMs,
      waitingSince + PROJECT_SCROLL.changeWaitMs,
    )
    if (due <= now) return tell()
    if (changeTimer) clearTimeout(changeTimer)
    changeTimer = setTimeout(settle, due - now)
  }
  /** A sheet file outside the window is opening (`onOpened`): its notice waits for the others. */
  let backgroundOpen = false
  let backgroundOpensTimer: ReturnType<typeof setTimeout> | null = null
  /** Something a render reads changed: told now, or once the window rests (see above). */
  const notify = () => {
    if (backgroundOpen) {
      backgroundOpensTimer ??= setTimeout(() => {
        backgroundOpensTimer = null
        notify()
      }, PROJECT_SCROLL.backgroundOpensMs)
      return
    }
    waitingSince ??= Date.now()
    settle()
  }
  /** Runs a window load; its changes are told together when it ends. */
  const holdChanges = (work: Promise<unknown>) => {
    holding++
    void work.finally(() => {
      holding--
      settle()
    })
  }

  const flush = async (): Promise<ProjectFlushResult | null> => {
    if (timer) clearTimeout(timer)
    timer = null
    if (!store) return null
    // One flush at a time (the store queues its own too); a later edit schedules the next.
    while (flushing) await flushing
    const now = store
    flushing = now.flush().then(
      (result) => {
        afterFlush()
        deps.onFlushed?.(result)
        return result
      },
      (error: unknown) => {
        const result: ProjectFlushResult = {
          saved: [],
          conflicts: [],
          setup: 'clean',
          error: error instanceof Error ? error.message : String(error),
        }
        deps.onFlushed?.(result)
        return result
      },
    )
    try {
      return await flushing
    } finally {
      flushing = null
    }
  }
  const schedule = () => {
    if (disposed) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => void flush(), deps.delayMs ?? AUTOSAVE_DELAY_MS)
  }

  const reread = async () => {
    if (disposed || !project) return
    try {
      const next = await deps.library.readProject(projectId)
      if (disposed || !project || next.revisionId === project.revisionId) return
      adopt(next)
    } catch {
      /* the project went (Trash, another tab): the tab keeps what it had */
    }
  }
  /**
   * RY4, once a flush is done: a setup saved over a project another writer had moved
   * (`ProjectDocumentAccess.save` with the stored project as its base) makes what moved the views'
   * too; a setup saved with the project's checklist rather than the store's copy is read again.
   */
  const afterFlush = () => {
    const moved = rebased
    const reload = readSetupAgain
    rebased = null
    readSetupAgain = false
    if (disposed || (!moved && !reload)) return
    if (moved) for (const view of [...views]) view.projectChanged(moved.before, moved.after)
    store?.reloadSetup()
    store?.refresh()
    deps.onChange()
  }
  // SC15: until `canEditProject` answers, no.
  let mayEdit = !deps.canEditProject
  let mayEditKnown = !deps.canEditProject
  const askMayEdit = () => {
    if (mayEditKnown || !deps.canEditProject) return
    mayEditKnown = true
    deps.canEditProject(projectId).then(
      (answer) => {
        if (disposed || answer === mayEdit) return
        mayEdit = answer
        for (const view of [...views]) view.editRoleChanged()
      },
      () => {
        mayEditKnown = false
      },
    )
  }
  /** A newer project document (read again, or this tab's own save) is the session's. */
  const adopt = (next: ProjectDocument) => {
    if (!project || next.revisionId === project.revisionId) return
    const before = project
    project = next
    askMayEdit()
    // Another writer's setup (another tab, intake's imported layers and statuses). RY4: only the
    // checklist moved (the agent's resolve_checklist_item): the store takes it after a flush, which
    // writes any setup edit with the project's checklist rather than flag a conflict.
    if (setupPartsOf(before) !== setupPartsOf(next)) store?.reloadSetup()
    else if (setupOf(before) !== setupOf(next)) {
      readSetupAgain = true
      void flush()
    }
    for (const view of [...views]) view.projectChanged(before, next)
    store?.refresh()
    deps.onChange()
  }

  // The project's name, saved through the same compare-and-swap as the setup.
  let renaming: Promise<boolean> = Promise.resolve(true)
  const saveName = async (name: string): Promise<boolean> => {
    if (deps.editProject) {
      const outcome = await deps.editProject(projectId, 'Rename project', (current) =>
        renameSet(current, name),
      )
      if (!outcome.ok) deps.onNotice?.(outcome.reason || PROJECT_RENAME_TEXT.failed)
      // The tab reads the project again when the library tells it (its own writes).
      if (outcome.ok) await reread()
      return outcome.ok
    }
    for (let attempt = 0; attempt < 2; attempt++) {
      if (disposed || !project) return false
      const next = renameSet(project, name)
      if (next === project) return true
      try {
        adopt(await deps.library.saveProject(next, project.revisionId))
        return true
      } catch (error) {
        if (!isConflict(error)) {
          deps.onNotice?.(PROJECT_RENAME_TEXT.failed)
          return false
        }
        // Another writer first: once more on the project as it is now.
        if (attempt === 0) await reread()
      }
    }
    deps.onNotice?.(PROJECT_RENAME_TEXT.conflict)
    return false
  }
  const rename = (name: string): string | null => {
    if (!name.trim()) return PROJECT_RENAME_TEXT.empty
    if (!project) return PROJECT_RENAME_TEXT.notOpen
    // One rename at a time, each on the project the one before saved.
    renaming = renaming.then(() => saveName(name))
    return null
  }

  const ready = (async () => {
    // Interrupted saves the desktop recovered at start: told once per app session.
    void reportSheetRecovery(deps.storage, deps.onNotice)
    // OP4: one editor of the project's sheets; this window's from now on.
    deps.presence?.claim('project-sheets', projectId)
    await deps.takeOver?.(projectId).catch(() => undefined)
    try {
      project = await deps.library.readProject(projectId)
    } catch (error) {
      failure = error instanceof Error ? error.message : 'This project could not be opened.'
      deps.onChange()
      return
    }
    if (disposed) return
    if (project.sheets?.length) askStoragePersist(deps.storage)
    const content = sheetFileResolver({
      projectId,
      storage: deps.storage,
      open: deps.openReader,
      presence: deps.presence,
      // A drawing opened: the pages draw again; the query is kept (no record changed). The store
      // bumps its version at once, so whoever reads next (a page view, an awaited `openContent`)
      // finds the reader; only the notice to the app waits when the file is not in view.
      onOpened: (sha) => {
        if (!store) return notify()
        backgroundOpen = !resolver?.isShown(sha)
        try {
          store.refreshPages()
        } finally {
          backgroundOpen = false
        }
      },
    })
    resolver = content
    // The setup and the register are saved on the project document the same way.
    const access = {
      project: () => project!,
      async save(next: ProjectDocument, base = project!): Promise<'saved' | 'conflict'> {
        try {
          const saved = await deps.library.saveProject(next, base.revisionId)
          // RY4: saved over the project as stored now, not the session's: what the other writer
          // moved (the phase, the register, the checklist) is the session's too, once flushed.
          if (base !== project) rebased = { before: project!, after: saved }
          project = saved
          return 'saved'
        } catch (error) {
          if (isConflict(error)) return 'conflict'
          throw error
        }
      },
      // RY4: the project as stored now, after a conflict (`projectDocumentSetupSource`).
      latest: () => deps.library.readProject(projectId).catch(() => null),
      adjusted: () => {
        readSetupAgain = true
      },
    }
    const setup = projectDocumentSetupSource(access)
    store = sheetStoreFor({
      kind: 'project',
      projectId,
      documentId,
      project: () => project!,
      setup,
      register: projectDocumentRegisterSource(access),
      storage: deps.storage,
      content,
      // Intake stores no page sizes yet: each is read once from its sheet file.
      pageInfo: cachedSheetPageInfo(content),
      onDirty: schedule,
      // The tab's name field and File › Rename rename the project.
      rename,
    })
    syncDefault()
    askMayEdit()
    if (deps.live)
      live = startProjectTabLive({
        projectId,
        store,
        projectRevision: () => project!.revisionId,
        transport: deps.live,
      })
    // Only the window's sheets load: totals, lists and the Summary of the others come from their
    // stored summaries, so loading every sheet with records is not needed.
    store.subscribe(notify)
    const others = deps.library.subscribe?.(() => void reread())
    const own = deps.library.subscribeOwnWrites?.(() => void reread())
    // Told once the step is saved: the neighbour work reads and edits the project document.
    const steps = deps.onRegisterStep
      ? store.onRegisterStep((change) => {
          void flush()
            .catch(() => null)
            .then(() => deps.onRegisterStep!(projectId, change))
        })
      : null
    stopListening = () => {
      others?.()
      own?.()
      steps?.()
    }
    deps.onChange()
    // What intake left owed (a refresh after its register step) is queued again once open.
    if (deps.afterWork) {
      const opened = store
      void opened.ready.then(() => {
        if (!disposed && project) deps.afterWork!(project, closed.signal)
      })
    }
  })()

  const dispose = async () => {
    if (disposed) return
    await flush()
    disposed = true
    closed.abort()
    deps.presence?.release('project-sheets', projectId)
    if (backgroundOpensTimer) clearTimeout(backgroundOpensTimer)
    if (changeTimer) clearTimeout(changeTimer)
    live?.stop()
    stopListening?.()
    resolver?.close()
  }

  return {
    projectId,
    documentId,
    store: () => store,
    failed: () => failure,
    ready,
    project: () => project,
    canEditProject: () => mayEdit,
    flushNow: flush,
    rename,
    renamed: () => renaming,
    tabIds: () => views.map((view) => view.documentId),
    lastActive: () => views[0]?.documentId ?? null,
    get disposed() {
      return disposed || !!disposing
    },
    attach(view) {
      views.push(view)
      if (views.length === 1) syncDefault()
      return () => {
        const at = views.indexOf(view)
        if (at < 0) return disposing ?? Promise.resolve()
        views.splice(at, 1)
        resolver?.keepShown(view.documentId, [])
        if (views.length) {
          if (at === 0) syncDefault()
          return Promise.resolve()
        }
        return closeIfUnused()
      }
    },
    hold() {
      holds++
      let held = true
      return () => {
        if (!held) return disposing ?? Promise.resolve()
        held = false
        holds--
        return closeIfUnused()
      }
    },
    activate(id) {
      const at = views.findIndex((view) => view.documentId === id)
      if (at <= 0) return
      const [view] = views.splice(at, 1)
      views.unshift(view!)
      syncDefault()
    },
    scrollChanged(id) {
      // The default scroll drops a set as issued (IS4), so a tab turning it on or off may leave
      // the store's default as it was: the app is told in any case, its view of the tab changed.
      if (views[0]?.documentId === id) syncDefault()
      notify()
    },
    loadWindow(documentId, refs, shas) {
      const now = store
      if (!now || !refs.length) return
      windowMovedAt = Date.now()
      resolver?.keepShown(documentId, shas)
      // One change for the whole window once its records, sizes and readers are in.
      holdChanges(
        Promise.allSettled([
          now.load(refs),
          now.readPageSizes(refs),
          ...refs.map((ref) => now.openContent(ref)),
        ]),
      )
      deps.indexQueue?.pause?.(PROJECT_SCROLL.indexPauseMs)
      deps.indexQueue?.prioritize(shas, 'visible')
    },
  }
}

/** Where a new tab's view starts (`ProjectSheetTabs.fork`, STB3): a copy of another tab's. */
interface ProjectSheetTabSeed {
  filter: ProjectSheetsFilter
  section: SheetsGridFilter | null
}

/**
 * The tab `documentId` over `session` (see the file comment): its own filter, section filter,
 * revealed hidden sheets and folds; the rest is the session's. `seed` absent: the tab's kept
 * filter (the first tab reads the per-project one earlier versions kept, once).
 */
function createProjectSheetTabView(
  documentId: string,
  session: ProjectSheetSessionCore,
  deps: ProjectSheetTabDeps,
  seed?: ProjectSheetTabSeed,
): ProjectSheetTab {
  const { projectId } = session
  let filter: ProjectSheetsFilter = seed ? { ...seed.filter } : lastProjectSheetsFilter(documentId)
  // The section's own filter when it set the scroll's (kept beside it for a reload), else none.
  let section: SheetsGridFilter | null = seed ? seed.section : keptSectionFilter(documentId, filter)
  // A copy is kept at once, so a reload brings it back (STB8).
  if (seed) {
    keepProjectSheetsFilter(documentId, filter)
    if (section) keepSectionFilter(documentId, section, filter)
    else clearSectionFilter(documentId)
  }
  // The user's hidden sheets (HS1, shared by every tab), those a request showed for now in this
  // tab, and this tab's Show hidden sheets.
  const hiddenStore = deps.hidden ?? sheetHiddenStore()
  let hiddenNow: ProjectSheetTabHidden = {
    hidden: hiddenStore.hidden(projectId),
    revealed: NO_HIDDEN_SHEETS,
    show: 'off',
  }
  const hiddenListeners = new Set<() => void>()
  // The section's folded groups and open revisions, and who draws them (the section, tiles' bars).
  let sectionOpenNow: ProjectSheetTabSectionOpen = NO_TAB_SECTION_OPEN
  const sectionListeners = new Set<() => void>()
  const setSectionOpen = (change: Partial<ProjectSheetTabSectionOpen>) => {
    sectionOpenNow = { ...sectionOpenNow, ...change }
    for (const listener of [...sectionListeners]) listener()
  }
  // The last fold lines and what they were made of (`sheetFolds`).
  let folds: {
    pages: readonly { id: string }[] | null
    project: ProjectDocument | null
    filter: ProjectSheetsFilter | null
    section: SheetsGridFilter | null
    hidden: ProjectSheetTabHidden | null
    folds: readonly SheetFold[]
  } = {
    pages: null,
    project: null,
    filter: null,
    section: null,
    hidden: null,
    folds: NO_SHEET_FOLDS,
  }
  /** The store's scroll filter of the tab, one object until something changes. */
  let scrollMade: { key: unknown[]; scroll: ProjectScrollFilter } | null = null
  const scrollNow = (): ProjectScrollFilter => {
    const key = [filter, hiddenNow, section]
    if (scrollMade && scrollMade.key.every((part, i) => part === key[i])) return scrollMade.scroll
    // Hide applies first under a collection (SC12): "<issue> · changed" does not bring one back.
    const changed = section?.collection ? undefined : section?.changed?.sheetIds
    const scroll = withHiddenSheets(shownScrollOf(filter), hiddenNow, changed)
    scrollMade = { key, scroll }
    return scroll
  }
  // The store as this tab sees it (its scroll, its id), one object per store.
  let scoped: { store: ProjectSheetStore; scoped: ProjectSheetStore } | null = null
  const store = (): ProjectSheetStore | null => {
    const now = session.store()
    if (!now) return null
    if (scoped?.store !== now)
      scoped = {
        store: now,
        // STB6: only the first Sheets tab renames the project.
        scoped: scopedProjectStore(now, {
          scroll: scrollNow,
          documentId,
          renames: isFirstSheetsTab(documentId),
        }),
      }
    return scoped.scoped
  }
  const setHiddenNow = (next: ProjectSheetTabHidden) => {
    hiddenNow = next
    session.scrollChanged(documentId)
    for (const listener of [...hiddenListeners]) listener()
    deps.onChange()
  }
  // Another tab hid or unhid sheets: a revealed sheet no longer hidden is just shown.
  const stopHidden = hiddenStore.subscribe(() => {
    const hidden = hiddenStore.hidden(projectId)
    if (hidden === hiddenNow.hidden) return
    const revealed = new Set([...hiddenNow.revealed].filter((id) => hidden.has(id)))
    setHiddenNow({
      hidden,
      revealed: revealed.size ? revealed : NO_HIDDEN_SHEETS,
      show: hidden.size ? hiddenNow.show : 'off',
    })
  })
  const showFilter = (next: ProjectSheetsFilter) => {
    filter = { ...next }
    keepProjectSheetsFilter(documentId, filter)
    session.scrollChanged(documentId)
    setSectionOpen({})
  }
  const showSection = (next: SheetsGridFilter) => {
    section = next
    showFilter(sectionScrollFilter(next, session.project()?.sheets ?? []))
    keepSectionFilter(documentId, next, filter)
  }
  const leave = session.attach({
    documentId,
    scrollNow,
    // The section's shown sheets again (intake added some, a sheet was renumbered).
    projectChanged(before, next) {
      if (section && before.sheets !== next.sheets) showSection(section)
    },
    editRoleChanged: () => setSectionOpen({}),
  })
  let left: Promise<void> | null = null

  const tab: ProjectSheetTab = {
    projectId,
    documentId,
    store,
    failed: () => session.failed(),
    ready: session.ready,
    project: () => session.project(),
    filter: () => filter,
    scrollNow,
    setFilter(next) {
      section = null
      clearSectionFilter(documentId)
      showFilter(next)
    },
    sectionFilter: () => section ?? sectionFilterOf(filter),
    ownSectionFilter: () => section,
    setSectionFilter: showSection,
    canEditCollections: () => session.canEditProject() && !filter.asOfIssueId,
    sectionOpen: () => sectionOpenNow,
    toggleSectionGroup(key) {
      const collapsed = new Set(sectionOpenNow.collapsed)
      if (!collapsed.delete(key)) collapsed.add(key)
      setSectionOpen({ collapsed })
    },
    toggleSectionRevisions(sheetId) {
      const expanded = new Set(sectionOpenNow.expanded)
      if (!expanded.delete(sheetId)) expanded.add(sheetId)
      setSectionOpen({ expanded })
    },
    subscribeSection(listener) {
      sectionListeners.add(listener)
      return () => void sectionListeners.delete(listener)
    },
    async applyRequest(target) {
      await session.ready
      const now = store()
      const project = session.project()
      if (!now || !project) return null
      if (target.filter) this.setFilter(target.filter)
      if (!target.sheetId) return null
      const sheet = projectRegister(project).revisions(target.sheetId).at(-1)
      if (!sheet) return null
      // A sheet the filter hides is shown anyway: the filter is widened to every sheet.
      this.revealPages([sheet.revision.pageId])
      // A set as issued: the sheet's revision in force then, its page in this tab's scroll (none:
      // the sheet came later, nothing to show).
      if (filter.asOfIssueId && projectRegister(project).issue(filter.asOfIssueId)) {
        const shown = now.scroll().find((ref) => ref.sheetId === target.sheetId)
        return shown?.pageId ?? null
      }
      // An earlier revision where the view holds it (an earlier page version), else the current.
      if (target.revisionPageId && target.revisionPageId !== sheet.revision.pageId) {
        await now.load([target.sheetId])
        const view = now.viewOf()
        if (view.pageVersions?.some((page) => page.id === target.revisionPageId))
          return target.revisionPageId
      }
      return sheet.revision.pageId
    },
    revealPages(pageIds) {
      const now = store()
      const project = session.project()
      if (!now || !project) return false
      const register = projectRegister(project)
      const outside = () => {
        const shown = new Set(now.scroll().map((ref) => ref.sheetId))
        return pageIds.flatMap((pageId) => {
          const sheetId = register.page(pageId)?.sheet.id
          return sheetId !== undefined && !shown.has(sheetId) ? [sheetId] : []
        })
      }
      const missing = outside()
      if (!missing.length) return false
      // A sheet the user hid joins the scroll for now (HS8), in place; the filter stays.
      tab.revealSheets(missing)
      // Widened to every sheet; a set as issued stays that set (IS1: Back to current leaves it).
      if (outside().length)
        this.setFilter(filter.asOfIssueId ? { asOfIssueId: filter.asOfIssueId } : {})
      return true
    },
    hiddenSheets: () => hiddenNow,
    subscribeHidden(listener) {
      hiddenListeners.add(listener)
      return () => void hiddenListeners.delete(listener)
    },
    setSheetsHidden(sheetIds, hide) {
      hiddenStore.setHidden(projectId, sheetIds, hide)
      const hidden = hiddenStore.hidden(projectId)
      // Hidden by hand: no longer "for now" (a refused write still hides it for this tab).
      const revealed = new Set([...hiddenNow.revealed].filter((id) => hidden.has(id)))
      if (hide) for (const id of sheetIds) revealed.delete(id)
      const show = hidden.size ? hiddenNow.show : 'off'
      if (
        hidden === hiddenNow.hidden &&
        revealed.size === hiddenNow.revealed.size &&
        show === hiddenNow.show
      )
        return
      setHiddenNow({ hidden, revealed: revealed.size ? revealed : NO_HIDDEN_SHEETS, show })
    },
    setHiddenShow(show) {
      if (show === hiddenNow.show) return
      setHiddenNow({ ...hiddenNow, show })
    },
    revealSheets(sheetIds) {
      const adding = sheetIds.filter(
        (id) => hiddenNow.hidden.has(id) && !hiddenNow.revealed.has(id),
      )
      if (!adding.length) return false
      setHiddenNow({ ...hiddenNow, revealed: new Set([...hiddenNow.revealed, ...adding]) })
      return true
    },
    concealSheets(sheetIds) {
      if (!hiddenNow.revealed.size) return
      const dropped = sheetIds ? new Set(sheetIds) : null
      const revealed = dropped
        ? new Set([...hiddenNow.revealed].filter((id) => !dropped.has(id)))
        : new Set<string>()
      if (revealed.size === hiddenNow.revealed.size) return
      setHiddenNow({ ...hiddenNow, revealed: revealed.size ? revealed : NO_HIDDEN_SHEETS })
    },
    sheetFolds(pages) {
      const project = session.project()
      if (!session.store() || !project) return NO_SHEET_FOLDS
      const at = folds
      if (
        at.pages === pages &&
        at.project === project &&
        at.filter === filter &&
        at.section === section &&
        at.hidden === hiddenNow
      )
        return at.folds
      const next = scrollSheetFolds(
        projectRegister(project),
        scrollNow(),
        hiddenNow,
        pages.map((page) => page.id),
      )
      folds = {
        pages,
        project,
        filter,
        section,
        hidden: hiddenNow,
        folds: sameSheetFolds(next, at.folds) ? at.folds : next,
      }
      return folds.folds
    },
    exportPageIds(pageIds) {
      const now = store()
      const project = session.project()
      if (!now || !project) return pageIds
      const { excludeSheetIds, ...unhidden } = scrollNow()
      if (!excludeSheetIds?.length) return pageIds
      const chosen = new Set(pageIds)
      const all = now.viewOf().pages.every((page) => chosen.has(page.id))
      if (!all) return pageIds
      return scrollPages(projectRegister(project), unhidden).map((page) => page.ref.pageId)
    },
    toggleFold(fold) {
      if (!fold.open) {
        tab.revealSheets(fold.sheetIds)
        return
      }
      if (hiddenNow.show === 'shown') tab.setHiddenShow('off')
      tab.concealSheets(fold.sheetIds)
    },
    showWindow(pageIds) {
      const now = store()
      const project = session.project()
      if (!now || !project || !pageIds.length) return
      const order = now.viewOf().pages.map((page) => page.id)
      const at = pageIds
        .map((id) => order.indexOf(id))
        .filter((index) => index >= 0)
        .sort((a, b) => a - b)
      if (!at.length) return
      const from = Math.max(0, at[0] - PROJECT_SCROLL.windowMargin)
      const to = Math.min(order.length, at[at.length - 1] + PROJECT_SCROLL.windowMargin + 1)
      const register = projectRegister(project)
      const refs: PageRef[] = []
      const shas: string[] = []
      for (const pageId of order.slice(from, to)) {
        const page = register.page(pageId)
        if (!page) continue
        refs.push(page.ref)
        if (page.revision.sha256) shas.push(page.revision.sha256)
      }
      session.loadWindow(documentId, refs, shas)
    },
    flushNow: () => session.flushNow(),
    rename: (name) => session.rename(name),
    renamed: () => session.renamed(),
    session: () => session,
    dispose() {
      if (left) return left
      stopHidden()
      hiddenListeners.clear()
      sectionListeners.clear()
      left = leave()
      return left
    },
  }
  return tab
}

/**
 * A project tab of `projectId` with a session of its own (its first tab, `sheets.<projectId>`):
 * disposing it flushes and closes the session. The app keeps tabs through
 * `createProjectSheetTabs`, which shares one session between a project's tabs.
 */
export function createProjectSheetTab(
  projectId: string,
  deps: ProjectSheetTabDeps,
): ProjectSheetTab {
  return createProjectSheetTabView(
    projectSheetsDocumentId(projectId),
    createProjectSheetSession(projectId, deps),
    deps,
  )
}

// ── The Sheets section's filter, kept beside the scroll's ───────────────────────────────────────

const SECTION_KEY = 'auxx-project-sheets-section'
/** The kept section filters in memory too (no session storage: tests, a locked-down browser). */
const keptSections = new Map<string, string>()

/**
 * Keeps tab `tabId`'s section filter with the scroll filter it made (a reload shows it again); by
 * tab id, the first tab reading the per-project key once (`readSheetsTabValue`).
 */
function keepSectionFilter(
  tabId: string,
  section: SheetsGridFilter,
  made: ProjectSheetsFilter,
): void {
  writeSheetsTabValue(SECTION_KEY, tabId, JSON.stringify({ section, made }), keptSections)
}

function clearSectionFilter(tabId: string): void {
  writeSheetsTabValue(SECTION_KEY, tabId, null, keptSections)
}

/** A filter as one string, its fields in name order (a kept filter is read back reordered). */
const canonical = (filter: object): string =>
  JSON.stringify(
    Object.entries(filter)
      .filter(([, value]) => value !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  )

const stringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

/**
 * The kept section filter of tab `tabId` when the scroll still shows the filter it made (`filter`);
 * else null (another request set the scroll's since).
 */
function keptSectionFilter(tabId: string, filter: ProjectSheetsFilter): SheetsGridFilter | null {
  try {
    const json = readSheetsTabValue(SECTION_KEY, tabId, keptSections)
    if (!json) return null
    const value = JSON.parse(json) as { section?: Record<string, unknown>; made?: unknown }
    if (!value.section || !value.made || canonical(value.made) !== canonical(filter)) return null
    const kept = value.section
    const sheetIds = stringList(kept.sheetIds)
    const revisions = stringList(kept.revisions)
    // "<issue> · changed": the issue and the changed sheets it was set with.
    const changedValue = kept.changed as { issueId?: unknown; sheetIds?: unknown } | undefined
    const changed =
      changedValue && typeof changedValue.issueId === 'string'
        ? { issueId: changedValue.issueId, sheetIds: stringList(changedValue.sheetIds) }
        : null
    // The collection on (SC14), with its sheets when kept; the section puts them right if they moved.
    const collectionValue = kept.collection as { id?: unknown; sheetIds?: unknown } | undefined
    const collection =
      collectionValue && typeof collectionValue.id === 'string'
        ? { id: collectionValue.id, sheetIds: stringList(collectionValue.sheetIds) }
        : null
    return {
      ...EMPTY_SHEETS_GRID_FILTER,
      disciplines: stringList(kept.disciplines).filter(
        (name): name is SetDiscipline | 'none' => name === 'none' || DISCIPLINES.has(name),
      ),
      kind: kept.kind === 'drawings' || kept.kind === 'specs' ? kept.kind : 'all',
      issueIds: stringList(kept.issueIds),
      ...(typeof kept.asOfIssueId === 'string' && kept.asOfIssueId
        ? { asOfIssueId: kept.asOfIssueId }
        : {}),
      revision: kept.revision === 'revised' || kept.revision === 'original' ? kept.revision : 'all',
      query: typeof kept.query === 'string' ? kept.query : '',
      ...(sheetIds.length ? { sheetIds } : {}),
      ...(revisions.length ? { revisions } : {}),
      ...(changed ? { changed } : {}),
      ...(collection ? { collection } : {}),
    }
  } catch {
    return null
  }
}

/** Storages already asked to persist, or read for recovered saves, in this app session. */
const persistAsked = new WeakSet<ProjectSheetStorage>()
const recoveryRead = new WeakSet<ProjectSheetStorage>()

/** Asks the browser to keep the sheet storage (`navigator.storage.persist()`), once per session. */
export function askStoragePersist(storage: ProjectSheetStorage): void {
  if (persistAsked.has(storage) || !storage.persist) return
  persistAsked.add(storage)
  void storage.persist().catch(() => false)
}

/** What to tell the person of the interrupted saves a desktop start recovered; null: none. */
export function sheetRecoveryMessage(recoveries: readonly SheetStorageRecovery[]): string | null {
  const replayed = recoveries
    .filter((entry) => entry.status === 'replayed')
    .reduce((sum, entry) => sum + entry.sheetIds.length, 0)
  const unreadable = recoveries.some((entry) => entry.status === 'unreadable')
  const parts: string[] = []
  if (replayed)
    parts.push(
      `An interrupted save was finished when the app started: ${replayed} ${replayed === 1 ? 'sheet was' : 'sheets were'} recovered.`,
    )
  if (unreadable)
    parts.push(
      'An interrupted save could not be read and was set aside: recent changes to some sheets may be missing.',
    )
  return parts.length ? parts.join(' ') : null
}

/** Reads the desktop's recovered saves once per session and tells `notice` when there are any. */
export async function reportSheetRecovery(
  storage: ProjectSheetStorage,
  notice: ((message: string) => void) | undefined,
): Promise<void> {
  if (!notice || !storage.recovered || recoveryRead.has(storage)) return
  recoveryRead.add(storage)
  try {
    const message = sheetRecoveryMessage(await storage.recovered())
    if (message) notice(message)
  } catch {
    /* nothing to tell */
  }
}

/**
 * The open project tabs of the app, by tab id (`projectSheetsTabId`: a project's first tab
 * `sheets.<projectId>`, further ones `sheets.<projectId>~<key>`), over one session per project.
 */
export interface ProjectSheetTabs {
  /**
   * The tab of `documentId`, made on first ask (and its project's session when none is open);
   * null for an id that is not a project's sheets.
   */
  tabFor(documentId: string | null | undefined): ProjectSheetTab | null
  /**
   * The open tab of `documentId`, never making one: lookups (a store, a view, the agent's reads)
   * use it, so only the workspace's open tabs make tabs and keep sessions alive (`tabFor`).
   */
  tabOf(documentId: string | null | undefined): ProjectSheetTab | null
  /**
   * Makes the tab `newId` as a copy of the open tab `sourceId` (STB3): the same filter and section
   * filter, kept at once for a reload, nothing revealed; over the same session. Null when
   * `sourceId` is not open, `newId` is open already, or the two are not tabs of one project.
   * `reveal`: pages the copy shows at once (`revealPages`), so a duplicate's page is in its scroll
   * even when the source showed it as a hidden sheet revealed for now.
   */
  fork(sourceId: string, newId: string, reveal?: readonly string[]): ProjectSheetTab | null
  /**
   * Closes the tab of `documentId` (its tab closed). A further tab's kept filters are forgotten;
   * the session is flushed and closed with the project's last tab (STB8).
   */
  close(documentId: string): Promise<void>
  /** The tab ids open now. */
  openIds(): string[]
  /** The open session of project `projectId`, never opening one (its store, project, flush). */
  sessionOf(projectId: string | null | undefined): ProjectSheetSession | null
  /**
   * Opens project `projectId`'s session with no tab, or holds the one open (the takeoff workbook
   * writing a markup of the project's sheets with no Sheets tab open). `release` lets go; the
   * session closes with its last tab or hold. Null while the app cannot open one.
   */
  hold(projectId: string): { session: ProjectSheetSession; release(): Promise<void> } | null
  /** The project's last active Sheets tab (STB5), or null when none is open. */
  lastActive(projectId: string): string | null
  /**
   * The app's active document is `documentId` (told when the active presentation changes): when
   * it is an open Sheets tab, it becomes its project's last active one and its filter the store's
   * default. Any other id is ignored.
   */
  activate(documentId: string | null | undefined): void
  /** Flushes every project (the page hides or the app leaves). */
  flushAll(): Promise<void>
}

/**
 * The project tabs over `deps` (null while the app cannot open one: no session, the feature flag
 * off). `projectOf` reads a tab id's project (`projectOfSheetsTab`).
 */
export function createProjectSheetTabs(
  deps: () => ProjectSheetTabDeps | null,
  projectOf: (documentId: string) => string | null,
): ProjectSheetTabs {
  const tabs = new Map<string, ProjectSheetTab>()
  const sessions = new Map<string, ProjectSheetSessionCore>()
  const sessionFor = (projectId: string, now: ProjectSheetTabDeps) => {
    const kept = sessions.get(projectId)
    if (kept && !kept.disposed) return kept
    const session = createProjectSheetSession(projectId, now)
    sessions.set(projectId, session)
    return session
  }
  const make = (documentId: string, seed?: ProjectSheetTabSeed): ProjectSheetTab | null => {
    const projectId = projectOf(documentId)
    const now = projectId ? deps() : null
    if (!projectId || !now) return null
    const tab = createProjectSheetTabView(documentId, sessionFor(projectId, now), now, seed)
    tabs.set(documentId, tab)
    return tab
  }
  return {
    tabFor(documentId) {
      if (!documentId) return null
      return tabs.get(documentId) ?? make(documentId)
    },
    tabOf: (documentId) => (documentId ? (tabs.get(documentId) ?? null) : null),
    fork(sourceId, newId, reveal) {
      const source = tabs.get(sourceId)
      if (!source || tabs.has(newId) || projectOf(newId) !== source.projectId) return null
      const tab = make(newId, { filter: source.filter(), section: source.ownSectionFilter() })
      if (tab && reveal?.length && !tab.store()) void tab.ready.then(() => tab.revealPages(reveal))
      else if (tab && reveal?.length) tab.revealPages(reveal)
      return tab
    },
    async close(documentId) {
      const tab = tabs.get(documentId)
      if (!tab) return
      tabs.delete(documentId)
      if (!isFirstSheetsTab(documentId)) {
        forgetProjectSheetsFilter(documentId)
        clearSectionFilter(documentId)
      }
      const session = sessions.get(tab.projectId)
      await tab.dispose()
      if (session?.disposed && sessions.get(tab.projectId) === session)
        sessions.delete(tab.projectId)
    },
    openIds: () => [...tabs.keys()],
    sessionOf: (projectId) => {
      const session = projectId ? sessions.get(projectId) : undefined
      return session && !session.disposed ? session : null
    },
    hold(projectId) {
      const now = deps()
      if (!now) return null
      const session = sessionFor(projectId, now)
      const leave = session.hold()
      return {
        session,
        async release() {
          await leave()
          if (session.disposed && sessions.get(projectId) === session) sessions.delete(projectId)
        },
      }
    },
    lastActive: (projectId) => sessions.get(projectId)?.lastActive() ?? null,
    activate(documentId) {
      const tab = documentId ? tabs.get(documentId) : undefined
      if (tab) sessions.get(tab.projectId)?.activate(tab.documentId)
    },
    async flushAll() {
      await Promise.all([...sessions.values()].map((session) => session.flushNow()))
    },
  }
}
