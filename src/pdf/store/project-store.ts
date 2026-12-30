/**
 * The project store (the project store): the same `SheetStore` the file store is, over a project's
 * register sheets, their per-sheet records in `ProjectSheetStorage` and the project's setup. A
 * library: the app wiring passes the project, the storage, the setup source, a sheet file resolver
 * and the page sizes in, and calls `flush` on its autosave debounce.
 *
 * - **Pages:** register sheets at their current revision (`project-pages.ts`), the scroll filtered
 *   and ordered by discipline, issue, revision and register order. The filter is passed per call
 *   (`viewOf`, `scroll`, `readPageSizes`, `about`, `run`'s `scroll`), so one store serves several
 *   Sheets tabs with their own filters; absent, the default `setScroll` set (every sheet until
 *   then). `scopedProjectStore` is a store whose calls default to one tab's filter.
 * - **Seam 1:** `viewOf` builds a valid `PdfDocument` (`project-view.ts`) of the scroll with the
 *   loaded sheets' records (lazy cascades applied, subject and style resolved) and the full setup;
 *   `applyView` diffs an edited view by page: markups, groups and calibrations to their sheet's
 *   records (subject and style stripped, SH10), the setup to the project, as one history step.
 *   Guide lines and the pages' ruler settings are session aids (`project-session-guides.ts`): in
 *   the view, kept in the history's `sessionGuides`, never saved. Other page edits, headers and
 *   footers, forms, the outline and page alignments are refused (`capabilities`). `run` runs
 *   today's commands on the view and applies the result.
 * - **History:** one `ProjectHistory` (`project-history.ts`) across sheets; `undo` and `redo`.
 * - **Loading:** `load` reads sheets' records by key into memory, the least recently used dropped
 *   beyond `keptSheets`, never one edited this session (an undo step names it), dirty, in conflict
 *   or in a running cascade.
 * - **Saving:** `flush` writes the dirty sheets (compare-and-swap per sheet, each with its summary
 *   for the index) and the setup. A sheet another writer changed is a **conflict**: not overwritten,
 *   listed (`conflicts`) until `resolveConflict` keeps this tab's records or takes the stored ones.
 * - **Seam 2:** `contentOf` gives a sheet file's reader through the injected resolver, page 0.
 * - **Seam 3:** `query` (`project-query.ts`) over the index (`project-index.ts`) and the loaded
 *   sheets, with its `coverage`.
 * - **Cascades:** `project-cascades.ts` (SH9).
 * - **The register**: the project document's `sheets`, `issues` and `sheetCollections` are the
 *   history's too (`register`), so the pages read the register as the history has it.
 *   `commitRegisterStep` commits a register change and the records it changes (a loaded sheet's in
 *   memory, a sheet not loaded as a patch written in a background job, as a cascade's) as one step;
 *   `flush` writes the setup, then the sheets (and waits for the step's patch jobs), then the
 *   register through `input.register` (compare-and-swap on the project's revision), so a crash at
 *   any point leaves records the stored register may not name yet: they read as left over
 *   (`project-alignment.ts`), never as an unreadable sheet. Another writer's register is taken as
 *   it arrives (not undoable) when this tab has none unsaved, else it is a register conflict: Keep
 *   mine writes this tab's over it; Take theirs drops this tab's unsaved register steps whole,
 *   their records as if undone. Undo and Redo of a register step are refused (IO21) once the
 *   register changed elsewhere since; `onRegisterStep` tells the sheets a register step touched
 *   after it is committed, undone or redone (IO-4 re-aligns and recomputes them). Register steps
 *   are not part of the live room: a follower writes its register itself while the saver stores its
 *   records, so for a follower the order is not kept (left over covers it).
 */
import { projectSheetsReviewerRefusal } from '../commands/reviewer'
import type { PageRef } from '../../persistence/page-ref'
import { pageRefOf, resolvePageRef } from '../../persistence/page-ref-resolve'
import type { ProjectDocument } from '../../persistence/project-document'
import { PersistenceError } from '../../persistence/library-store'
import type {
  ProjectIssue,
  ProjectSheet,
  ProjectSheetCollection,
} from '../../persistence/project-register'
import {
  type SheetCloudConflict,
  type SheetRecords,
  SheetRecordsUnavailable,
} from '../../persistence/project-sheet-storage'
import {
  projectRegisterErrors,
  projectSheetCollectionsErrors,
  revisionLabel,
} from '../../persistence/project-register'
import { SET_DISCIPLINE_LABELS, type SetDiscipline } from '../../persistence/set-disciplines'
import { createProjectViewPagesCache } from './project-view-pages'
import {
  adoptUnchanged,
  type CommitOptions,
  type HistoryMutation,
  sameJson,
} from '../../shell/history/document-history'
import type { PdfCommandResult } from '../commands/history'
import { reconcilePdfDocument } from '../commands/reconcile'
import { seamItemsRewritten } from '../commands/seam-items'
import { clonePdfDocument, PDF_SCHEMA_VERSION, newPdfId, type PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { validatePdfDocument } from '../model/validation'
import {
  emptySheetContent,
  readSheetRecords,
  type SettledSheetRecords,
  settleSheetRecords,
  stripSheetRecords,
} from './project-content'
import { isRevisionSnapshotId, revisionSnapshotId } from '../revisions/snapshot'
import { restoreStoredRecords } from './project-alignment'
import { pdfCommandRefusal } from '../inspector/run-command'
import { type ProjectCascadeJob, projectCascades } from './project-cascades'
import {
  type ExternalSheetState,
  externalTransition,
  ProjectHistory,
  type ProjectHistoryDocument,
  type ProjectRegisterState,
  registerChanged,
  type SheetPatch,
  touchedRegisterSheets,
  touchedSheets,
} from './project-history'
import {
  JOURNAL_SHEET_ID,
  type JournalJob,
  applySheetPatch,
  journalData,
  readJournal,
  sheetPatch,
} from './project-journal'
import { registerOfProject, sameRegister } from './project-register-source'
import {
  createProjectIndex,
  type IndexedSheet,
  indexContent,
  keepIndexMeasures,
  type ProjectIndex,
  readSheetSummaryData,
  type SheetSummaryData,
  sheetSummaryData,
} from './project-index'
import {
  asOfIssueOf,
  type ProjectRegister,
  projectRegister,
  pageInfoOf,
  pageIssueOf,
  type RegisterPage,
  scrollPages,
  sectionPageOf,
} from './project-pages'
import { createProjectSheetQuery } from './project-query'
import {
  EMPTY_SESSION_GUIDES,
  keepSessionGuides,
  keptSessionGuides,
  samePagesButRulers,
  sessionGuidesOfView,
  withSessionGuides,
} from './project-session-guides'
import { projectSetupErrors, setupOfView } from './project-setup'
import {
  PROJECT_STORE,
  type ProjectFlushResult,
  type ProjectScrollFilter,
  type ProjectSheetContent,
  type ProjectSheetSetup,
  type ProjectSheetStoreInput,
  type SheetPageInfoSource,
  type SheetSaveConflict,
  type UnreadableSheet,
} from './project-types'
import { buildProjectView, projectViewMeta, sameProjectView, sheetView } from './project-view'
import { type SheetRevisionPage, sheetRevisionPages } from './sheet-revisions'
import { projectPageDocument, projectStoreExport } from './project-page-export'
import { projectStoreIndexing } from './store-index'
import {
  type CascadeJob,
  type PageContent,
  type PageRevision,
  type ResolvedPage,
  type SheetQuery,
  type SheetStore,
  type SheetStoreCapabilities,
  type SheetStorePreview,
  type SheetStoreRegister,
  type SheetStoreTab,
  sheetStoreUnavailableMessage,
} from './types'

/** What a project cannot do that a single PDF can (and the reverse). */
export const PROJECT_STORE_CAPABILITIES: Readonly<SheetStoreCapabilities> = Object.freeze({
  mode: 'project',
  insertPages: false,
  deletePages: false,
  reorderPages: false,
  slipSheet: false,
  forms: false,
  // The file's bookmarks: a project has none; `sheetTree` is its outline (by discipline).
  outline: false,
  optionalContent: false,
  headerFooters: false,
  // A snapshot is cut from the page's sheet file (`pageDocumentOf`).
  snapshotSourceBytes: true,
  sheets: true,
})

/**
 * The Sheets tab: no file of its own, so Close closes the tab (its sheets saved as it goes);
 * renamed only where the input lends a rename (it renames the project).
 */
export const PROJECT_STORE_TAB: Readonly<SheetStoreTab> = Object.freeze({
  ownFile: false,
  rename: null,
})

/** The refusals of `applyView`. */
/** How the Inspector names where a project's sheets are kept (`ProjectSheetStorage.available`). */
export const PROJECT_STORAGE_TEXT = Object.freeze({
  persistent: 'Kept on this device',
  session: 'This session only',
  none: 'Not stored',
})

export const PROJECT_VIEW_MESSAGES = Object.freeze({
  stale: 'The project changed. Try again.',
  notAView: 'This is not a view of the project.',
  pages: sheetStoreUnavailableMessage('Changing pages', 'project'),
  headerFooters: sheetStoreUnavailableMessage('Headers and footers', 'project'),
  forms: sheetStoreUnavailableMessage('Form fields', 'project'),
  outline: sheetStoreUnavailableMessage('The document outline', 'project'),
  alignments: sheetStoreUnavailableMessage('Saving a page alignment', 'project'),
  notLoaded: (number: string) => `Sheet ${number} is not loaded yet. Try again.`,
  // A linked project's sheets not on this device.
  sheetNeedsConnection: (number: string) =>
    `Sheet ${number} needs a connection: its markups are not on this device yet.`,
  stepNeedsConnection: 'The sheets this changes need a connection. Nothing was changed.',
  recordsNeedConnection: 'This sheet needs a connection. Its markups are not on this device yet.',
  fileNeedsConnection: 'This sheet needs a connection. Its file is not on this device yet.',
  notUploaded: (holder: string | null) =>
    holder ? `Not uploaded yet. On a device of ${holder}.` : 'Not uploaded yet. On another device.',
  busy: 'A setup change is still reaching other sheets. Try again when it finishes.',
  sheetBusy: (number: string) =>
    `Sheet ${number} is still being updated by a setup change. Try again when it finishes.`,
  // Register steps.
  registerReadOnly: 'The project’s register cannot be changed here.',
  registerConflict:
    'Another tab changed this project’s register. Resolve the conflict, then try again.',
  sheetUnreadable: (number: string) =>
    `Sheet ${number} could not be read, so its markups cannot be changed.`,
  undoRegister:
    'The project’s issues or sheets were changed elsewhere since, so this step cannot be undone.',
  redoRegister:
    'The project’s issues or sheets were changed elsewhere since, so this step cannot be redone.',
})

/** A register step: the register after it and the records it changes, as one undo step. */
export interface RegisterStep {
  /** The step's name in Undo and Redo ("Move issue"). */
  label: string
  /**
   * The register after the step (the project's `sheets` and `issues`, a new object: the store keeps
   * it, frozen, sharing what it holds unchanged with the register before).
   */
  register: ProjectRegisterState
  /**
   * The register the step was made from (`registerState()` then); absent: the register now. Refused
   * as stale when the register moved on since.
   */
  base?: ProjectRegisterState
  /** Sheets whose records the step changes (loaded or not: `records` gets each one's records). */
  sheets?: readonly string[]
  /**
   * The records of a sheet of `sheets` after the step, from its records now (stored shape; a new
   * object, never `content` changed); null: unchanged. Pure: it may run twice. `read` gives another
   * sheet of `sheets`'s records now, for records that move between sheets (revision links).
   */
  records?(
    sheetId: string,
    content: ProjectSheetContent,
    read: (sheetId: string) => ProjectSheetContent | undefined,
  ): ProjectSheetContent | null
  /**
   * Records move between the sheets of `sheets`: every one is loaded first, and a sheet new in
   * `register` starts empty, so `records` sees them all.
   */
  movesRecords?: boolean
  /**
   * A step of the history though the register and records come out the same: what it moves lives on
   * the project document and follows through `onRegisterStep` (Revision links' levels).
   */
  alwaysStep?: boolean
  /**
   * Of a sheet of `sheets`, the records the step moves unchanged for want of an alignment (IO18:
   * Delete of an issue), by id → the page they go onto, from its records now. The store flags them
   * (`unaligned`) for the session while they lie there; not saved. Pure.
   */
  unaligned?(sheetId: string, content: ProjectSheetContent): ReadonlyMap<string, string>
}

/** What `commitRegisterStep` did. */
export type RegisterStepResult =
  | { status: 'committed'; sheetIds: readonly string[] }
  | { status: 'no-change' }
  | { status: 'refused'; message: string }

/** A register step committed, undone or redone (`onRegisterStep`). */
export interface RegisterStepChange {
  kind: 'commit' | 'undo' | 'redo'
  /** The register sheets the step touched and the sheets whose records it changed. */
  sheetIds: readonly string[]
  /** The register before and after this change (for Undo: the step's after, then its before). */
  before: ProjectRegisterState
  after: ProjectRegisterState
}

/** A sheet of the generated outline (the project's bookmarks: sheets by discipline). */
export interface SheetTreeNode {
  /** The discipline (`null`: none set). */
  discipline: SetDiscipline | null
  label: string
  sheets: readonly { sheetId: string; number: string; title?: string; ref: PageRef }[]
}

/** The marker of a sheet whose stored records could not be read at all (not re-checked). */
const UNREADABLE_PLACEHOLDER = 'The stored records could not be read:'

/** What a sheet holds in memory: its records as loaded and the stored revision they are. */
interface LoadedSheet {
  content: ProjectSheetContent
  /** The compare-and-swap token of the stored records; null: none stored. */
  revision: string | null
}

/** The project store: a `SheetStore` with the project's own members (see the file comment). */
export interface ProjectSheetStore extends SheetStore {
  readonly mode: 'project'
  /** Resolves once the stored summaries and the sheets with records are known. */
  readonly ready: Promise<void>
  /** A new number after every change a reader could see (edits, loads, saves, conflicts). */
  readonly version: number
  subscribe(listener: () => void): () => void

  // The scroll
  /** The default scroll filter: what calls that pass none use (every sheet until set). */
  setScroll(filter: ProjectScrollFilter): void
  /**
   * The pages of the scroll `filter` gives (absent: the default) in order (current revisions). Each
   * call names its filter, so several tabs share one store.
   */
  scroll(filter?: ProjectScrollFilter): readonly PageRef[]
  /**
   * `SheetStore.viewOf` with the scroll filter of the view (absent: the default) and the document
   * id it carries (absent: the store's, `input.documentId`): each Sheets tab of a project names its
   * views by its own tab id, and `resolve` takes a page named by any id a view was made with.
   */
  viewOf(
    pageRefs?: readonly PageRef[],
    scroll?: ProjectScrollFilter,
    documentId?: string,
  ): PdfDocument
  /** `SheetStore.run`; `options.scroll` is the view's filter (absent: the default). */
  run(mutate: HistoryMutation<PdfDocument>, options?: RunOptions): PdfCommandResult
  /** `SheetStore.unloadedReach` on the view `run` with the same `scroll` and id edits. */
  unloadedReach(
    mutate: HistoryMutation<PdfDocument>,
    options?: Pick<RunOptions, 'scroll' | 'viewDocumentId'>,
  ): PageRef[]
  /** The generated outline: the register's sheets by discipline (the outline capability remapped). */
  sheetTree(): SheetTreeNode[]

  /**
   * Reads the sizes of the pages of `refs` (absent: the scroll of `scroll`, else the default) that
   * are not known yet (`SheetPageInfoSource.readPageInfo`), then shows them; until then a page has
   * the stand-in size.
   */
  readPageSizes(refs?: readonly PageRef[], scroll?: ProjectScrollFilter): Promise<void>
  /** `contentOf`, opening the sheet file through the resolver's `load` when it is not open. */
  openContent(ref: PageRef): Promise<PageContent | null>
  /** Every revision of the sheet `ref` names, as pages (`sheet-revisions.ts`). */
  sheetRevisions(ref: PageRef): SheetRevisionPage[]
  /** Something the store reads outside its own edits changed (page sizes, the setup source). */
  refresh(): void
  /**
   * Only what the pages draw changed (a sheet file or member PDF opened, page sizes read): views
   * are built again, the query and the index are kept (their records did not change), and the
   * `onContent` listeners are told.
   */
  refreshPages(): void

  // Loading
  /** Loads the records of the sheets of `refs` (by sheet, or by page). */
  load(refs: readonly (PageRef | string)[]): Promise<void>
  isLoaded(sheetId: string): boolean
  /**
   * The sheets that have records (stored, or loaded with some); every register sheet while the
   * stored ones are not known (`ready` not yet resolved, or storage could not be read).
   */
  sheetsWithRecords(): string[]
  /** Sheets whose records could not be read (left out of views; edits to them refused). */
  unreadable(): UnreadableSheet[]
  /**
   * Sheets of a linked project that could not be fetched: not loaded, their edits refused, read
   * again when the connection comes back.
   */
  unavailableSheets(): string[]
  /** What the page shows in place of its sheet when it could not be had; null: nothing. */
  pageNotice(ref: PageRef): string | null

  // History
  readonly canUndo: boolean
  readonly canRedo: boolean
  undo(): boolean
  redo(): boolean
  /** Why the last Undo or Redo was refused (IO21), until the next one or a register step. */
  readonly historyRefusal: string | null
  /**
   * Takes a cloud project Reviewer's edits only with `reason` as the refusal of the others, or
   * every edit again with null: the sheets' markups, comments and statuses
   * (`projectSheetsReviewerRefusal`, the history's edit gate). Idempotent.
   */
  setReviewer(reason: string | null): void
  /**
   * Makes the project's sheets view only with `reason` (a cloud project's Viewer, a lapsed
   * workspace; `cloudViewOnlyReason`), or editable again with null: the history refuses every
   * edit, Undo and Redo with it (`DocumentHistory.setViewOnly`). Idempotent; tells the listeners.
   */
  setViewOnly(reason: string | null): void

  // The register
  /** The register the pages read now (the history's, unsaved steps included). */
  registerState(): ProjectRegisterState
  /**
   * Commits a register change and the records it changes as one undo step (Move, Edit and Delete
   * of an issue): the loaded sheets' in memory, the others' as patches a background job writes
   * (sheets whose calibrations change are loaded first). Refused while a cascade runs, in a
   * register conflict, or when `base` is no longer the register.
   */
  commitRegisterStep(step: RegisterStep): Promise<RegisterStepResult>
  /** Told after a register step is committed, undone or redone (IO-4's re-align and recompute). */
  onRegisterStep(listener: (change: RegisterStepChange) => void): () => void
  /** Another writer changed the register while this tab had a register step unsaved. */
  readonly registerConflict: boolean
  /**
   * `mine`: write this tab's register over the other writer's on the next flush; `theirs`: take the
   * project's and drop this tab's unsaved register steps whole, the records they changed as if
   * undone (not undoable). Sheets wait while the register is in conflict.
   */
  resolveRegisterConflict(choice: 'mine' | 'theirs'): void

  // Saving
  /** The sheets, setup and register a flush would write. */
  dirty(): { sheets: string[]; setup: boolean; register: boolean }
  flush(): Promise<ProjectFlushResult>
  conflicts(): SheetSaveConflict[]
  /** `mine`: write this tab's records over the stored ones; `theirs`: take the stored ones. */
  resolveConflict(sheetId: string, choice: 'mine' | 'theirs'): Promise<void>
  /**
   * After a setup conflict: `mine` writes this tab's setup over the project's on the next flush;
   * `theirs` takes the project's (not undoable). Sheets wait while the setup is in conflict.
   */
  resolveSetupConflict(choice: 'mine' | 'theirs'): void
  /** The setup met a newer project on save (`ProjectSetupSource.write` answered `conflict`). */
  readonly setupConflict: boolean
  /**
   * The setup source changed underneath (another writer saved the project's setup, intake merged
   * imported setup): taken at once when this tab has no unsaved setup edit and no cascade runs
   * (not undoable, as `resolveSetupConflict('theirs')`), else a setup conflict to resolve.
   */
  reloadSetup(): void
  /**
   * Another writer in this page stored records of `sheetIds` (intake's imported annotations): a
   * loaded sheet with nothing unsaved takes them, so this tab's next write bases on them instead of
   * meeting them as another tab's conflict; one with unsaved changes stays as it is.
   */
  followStored(sheetIds: readonly string[]): Promise<void>

  /** The cascades running over sheets that are not loaded (and Undo or Redo of them). */
  jobs(): CascadeJob[]
  /** The cascade jobs a closed tab left pending, as the journal holds them now. */
  pendingJobs(): readonly JournalJob[]
  /**
   * Rewrites the summaries of sheets whose index is missing or out of date as a background job
   * (`sheetIds` absent: every stored sheet without a readable summary); null when there is none.
   */
  reindex(sheetIds?: readonly string[]): CascadeJob | null
  /** The reindex jobs running. */
  indexJobs(): CascadeJob[]

  /**
   * Live editing per sheet (`src/pdf/app/project-tab-live.ts`): `start` gets the store's history
   * and the sheets it holds as loaded and answers the hooks the store calls from then on (null: not
   * live). Null when `start` answered null or the store is live already.
   */
  attachLive(
    start: (
      history: ProjectHistory,
      loaded: ReadonlyMap<string, ProjectSheetContent>,
    ) => ProjectStoreLiveHooks | null,
  ): ProjectStoreLive | null
}

/**
 * What a live session (`ProjectLiveSheets` and its `LiveSession`) answers the store: loads and
 * evictions, local changes, and who stores while live.
 */
export interface ProjectStoreLiveHooks {
  /** The store loaded a readable sheet's records (as stored). */
  sheetLoaded(sheetId: string, content: ProjectSheetContent): void
  /** The store would drop a sheet from memory: false keeps it. */
  sheetEvicted(sheetId: string): boolean
  /** After every commit, Undo and Redo. */
  noteLocalChange(): void
  /**
   * `off`: not in a room (never joined): the store saves as without live; `saver`: this tab stores
   * for the room; `follower`: another tab does, this one writes nothing.
   */
  role(): 'off' | 'saver' | 'follower'
  /** The saver's next store: sheets to load first, then the sheets to save with their `seq`. */
  plan(): { load: string[]; save: Readonly<Record<string, number>> }
  /**
   * The saver stored `parts` (each holding every batch up to its `seq`); `complete`: the setup and
   * every planned sheet are stored, so the project checkpoint may follow.
   */
  stored(parts: Record<string, number>, complete: boolean): void
}

/** A live session attached to the store (`attachLive`). */
export interface ProjectStoreLive {
  /** The room changed the history's document (another tab's edit, the saver changed). */
  changed(): void
  /** The session ended: the store saves as without live again. */
  detach(): void
}

/** Every object inside `value` frozen (the history shares them). */
function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value
  Object.freeze(value)
  for (const child of Object.values(value)) deepFreeze(child)
  return value
}

/** Whether two sheets' records write the same JSON. */
const sameRecords = (a: SettledSheetRecords, b: SettledSheetRecords): boolean => {
  const left = [a.markups, a.groups, a.calibrations]
  const right = [b.markups, b.groups, b.calibrations]
  return sameJson(left, right) ?? JSON.stringify(left) === JSON.stringify(right)
}

/** Whether two stored markups differ in their modification time at most. */
const sameStored = (a: PdfMarkup, b: PdfMarkup): boolean => {
  const left = { ...a, modifiedAt: '' }
  const right = { ...b, modifiedAt: '' }
  return sameJson(left, right) ?? JSON.stringify(left) === JSON.stringify(right)
}

/** Whether two sheets' stored records are the same (the setup revision aside). */
const sameStoredRecords = (a: ProjectSheetContent, b: ProjectSheetContent): boolean =>
  a.markups.length === b.markups.length &&
  a.markups.every((markup, i) => markup === b.markups[i]) &&
  sameRecords(a, b)

/**
 * The fields of a view that a project edit may not change (page edits and file-only features). A
 * page's ruler settings and the guide lines may change: session aids.
 */
function frameRefusal(before: PdfDocument, after: PdfDocument): string | null {
  const same = (a: unknown, b: unknown) => sameJson(a, b) ?? JSON.stringify(a) === JSON.stringify(b)
  if (
    !samePagesButRulers(before.pages, after.pages) ||
    !samePagesButRulers(before.pageVersions, after.pageVersions) ||
    !same(before.source, after.source)
  )
    return PROJECT_VIEW_MESSAGES.pages
  if (!same(before.records.headerFooters, after.records.headerFooters))
    return PROJECT_VIEW_MESSAGES.headerFooters
  if (
    !same(before.records.form, after.records.form) ||
    !same(before.records.formValues, after.records.formValues)
  )
    return PROJECT_VIEW_MESSAGES.forms
  if (!same(before.records.outline, after.records.outline)) return PROJECT_VIEW_MESSAGES.outline
  if (!same(before.records.pageAlignments, after.records.pageAlignments))
    return PROJECT_VIEW_MESSAGES.alignments
  return null
}

type MutableHistoryDocument = {
  -readonly [K in keyof ProjectHistoryDocument]: ProjectHistoryDocument[K]
} & { sheets: Record<string, ProjectSheetContent> }

/**
 * `run`'s options inside the store: a cascade's step raises the setup revision; `scroll` is the
 * filter of the view the command runs on and of the view it answers with (absent: the default).
 */
export type RunOptions = CommitOptions & {
  raiseSetupRevision?: boolean
  cascade?: boolean
  scroll?: ProjectScrollFilter
  /** The document id of the view the command answers with (absent: the store's, `input.documentId`). */
  viewDocumentId?: string
}

/** Internals the cascades run on (`project-cascades.ts`). */
export interface ProjectStoreCore {
  readonly projectId: string
  history: ProjectHistory
  register(): ProjectRegister
  index(): ProjectIndex
  /** Records now: the edited ones, else as loaded; undefined: not loaded. */
  contentOf(sheetId: string): ProjectSheetContent | undefined
  /** The sheets that have records (stored, or loaded with records). */
  sheetsWithRecords(): string[]
  isLoaded(sheetId: string): boolean
  /** Loads sheets and pins them until `release`. */
  loadPinned(sheetIds: readonly string[]): Promise<void>
  release(sheetIds: readonly string[]): void
  /** A view input over `setup` (to build a sheet's own view). */
  sheetViewOf(setup: ProjectSheetSetup, sheetId: string, content: ProjectSheetContent): PdfDocument
  sheetErrors(setup: ProjectSheetSetup, sheetId: string, content: ProjectSheetContent): string[]
  /** Runs `mutate` on the view of every loaded sheet as one step (`setupRevision` raised). */
  run(mutate: HistoryMutation<PdfDocument>, options?: RunOptions): PdfCommandResult
  /** Commits new records for some sheets as one step (`mergeTag` joins a cascade's first step). */
  commitSheets(
    sheets: ReadonlyMap<string, ProjectSheetContent>,
    options?: CommitOptions,
  ): PdfCommandResult
  query(): SheetQuery
  changed(): void
  jobs: Set<CascadeJob & { cancel(): void }>
  /** Sheets a running cascade has still to reach: edits to them wait (refused). */
  busy: Set<string>
  /**
   * The stored records of `sheetIds` as content with their revision (a loaded sheet without edits
   * from memory), without loading them; sheets without stored records or unreadable are left out.
   */
  readStored(
    sheetIds: readonly string[],
  ): Promise<Map<string, { content: ProjectSheetContent; revision: string }>>
  /**
   * Writes sheets straight to storage with their summaries under the current setup (compare-and-swap
   * on `baseRevision`); answers `saved` or why not, by sheet. A loaded sheet without edits takes
   * the written records.
   */
  writeSheets(
    writes: readonly { sheetId: string; content: ProjectSheetContent; baseRevision: string }[],
  ): Promise<Map<string, string>>
  /** Stores the setup now if it changed (before a job writes sheets); false: not stored. */
  flushSetup(): Promise<boolean>
  /** The project's journal of pending jobs (`project-journal.ts`). */
  journal: {
    put(job: JournalJob): Promise<void>
    /** Drops what is done: patch jobs with nothing left, cascades every remaining sheet stored. */
    prune(): Promise<void>
  }
  /** Commits sheets' external states (a cascade's patches) into its undo step. */
  commitExternal(states: ReadonlyMap<string, ExternalSheetState>, options?: CommitOptions): void
  /** Sheets edited this session take new records without an undo step (an Undo's patch job). */
  applyEdited(sheets: ReadonlyMap<string, ProjectSheetContent>): void
  /** Set by the cascades: resumes a journal job; starts a patch job. */
  resume?(job: JournalJob): ProjectCascadeJob
  patch?(
    sheets: ReadonlyMap<string, readonly { patch: SheetPatch; side: 'before' | 'after' }[]>,
  ): ProjectCascadeJob
}

/** The project store over `input` (see the file comment). */
export function createProjectSheetStore(input: ProjectSheetStoreInput): ProjectSheetStore {
  const { projectId, storage } = input
  const kept = input.keptSheets ?? PROJECT_STORE.keptSheets
  const initial = input.setup.read()

  // ── State ──
  const originals = new Map<string, LoadedSheet>()
  /** The reviewer's refusal while the store takes a reviewer's edits only (`setReviewer`). */
  let reviewerReason: string | null = null
  const lastWritten = new Map<string, ProjectSheetContent>()
  const revisions = new Map<string, string | null>()
  const stored = new Set<string>()
  const summaries = new Map<string, SheetSummaryData | null>()
  /** The setup revision of each sheet's stored records, where known. */
  const storedSetup = new Map<string, number>()
  let journalJobs: JournalJob[] = []
  let journalRevision: string | null = null
  const indexJobs = new Set<CascadeJob>()
  const conflicts = new Map<string, SheetSaveConflict>()
  /** Sheets the storage found to differ from the cloud's copy (`sheetConflicts`). */
  let cloudConflicts: readonly SheetCloudConflict[] = []
  const unreadable = new Map<string, string[]>()
  /** Sheets the storage could not fetch: not loaded, so no empty page stands in for them. */
  const unavailable = new Set<string>()
  /** Sheet files the storage could not fetch, to ask again when the connection comes back. */
  const unavailableFiles = new Set<string>()
  const edited = new Set<string>()
  const jobPins = new Map<string, number>()
  const pending = new Map<string, Promise<void>>()
  const listeners = new Set<() => void>()
  let lastWrittenSetup = { setup: initial.setup, setupRevision: initial.setupRevision }
  let setupConflict = false
  let filter: ProjectScrollFilter = {}
  /** Every change: the views, `version`. */
  let version = 0
  /** Changes to what the query and the index read (records, setup, register); not page sizes. */
  let recordsVersion = 0
  let storedKnown = false
  /** The live session's hooks while one is attached (`attachLive`). */
  let live: ProjectStoreLiveHooks | null = null

  // ── The register ──
  /** The register as the project document stored it, as far as this store knows (frozen, own). */
  let storedRegister: ProjectRegisterState = deepFreeze(
    structuredClone(registerOfProject(input.project())),
  )
  /** The project document `syncRegister` last read. */
  let seenProject: ProjectDocument = input.project()
  let registerConflict = false
  /** A register write lost a race on the project's revision only: tried again on the next read. */
  let registerRetry = false
  let historyRefusal: string | null = null
  /**
   * This tab's register changes not saved yet, oldest first: each register step committed, undone
   * or redone since the register was last stored (`from` → `to`, the history's documents). Take
   * theirs takes them all back (`resolveRegisterConflict`).
   */
  let unsavedSteps: { from: ProjectHistoryDocument; to: ProjectHistoryDocument }[] = []
  /** Patch jobs writing sheets not loaded (a register step's, an Undo's): the register waits. */
  const patchJobs = new Set<Promise<void>>()
  const registerListeners = new Set<(change: RegisterStepChange) => void>()

  // Per register and setup (a register edit can move a page a sheet's records lie on).
  let validated = new WeakMap<
    ProjectRegisterState,
    WeakMap<ProjectSheetSetup, WeakSet<ProjectSheetContent>>
  >()
  let highestSetupRevision = initial.setupRevision
  const markValid = (
    setup: ProjectSheetSetup,
    content: ProjectSheetContent,
    state: ProjectRegisterState = history.currentDocument.register,
  ) => {
    let bySetup = validated.get(state)
    if (!bySetup) validated.set(state, (bySetup = new WeakMap()))
    let set = bySetup.get(setup)
    if (!set) bySetup.set(setup, (set = new WeakSet()))
    set.add(content)
  }

  const pageInfo: SheetPageInfoSource = input.pageInfo

  const views = new Map<string, PdfDocument>()
  const shareViewPages = createProjectViewPagesCache()
  /**
   * The views of before `refreshPages`: a sheet file opening (the next sheet's, as the view scrolls)
   * says nothing of them, so a view made again the same is this one, and what follows a view's
   * identity holds. Any other change drops them.
   */
  const redrawnViews = new Map<string, PdfDocument>()
  const jobs = new Set<CascadeJob & { cancel(): void }>()
  const busy = new Set<string>()
  /**
   * Another writer's register (a new project document read: intake, Bring in issue, another tab):
   * taken as stored when this tab has no register step unsaved (not undoable: the history's
   * register steps before it can no longer be undone, IO21), else a register conflict.
   */
  const registerDirty = () => history.currentDocument.register !== storedRegister
  const syncRegister = () => {
    const project = input.project()
    if (project === seenProject) return
    seenProject = project
    if (registerRetry && !registerConflict) {
      registerRetry = false
      input.onDirty?.()
    }
    const theirs = registerOfProject(project)
    if (sameRegister(theirs, storedRegister)) return
    const current = history.currentDocument.register
    // This tab's own register, stored (its save read back).
    if (sameRegister(theirs, current)) {
      registerStored(current)
      return
    }
    if (registerDirty()) {
      registerConflict = true
      return
    }
    storedRegister = deepFreeze(structuredClone(theirs))
    unsavedSteps = []
    history.applyExternal({ ...history.currentDocument, register: storedRegister })
  }
  /** `state` (the history's) is what the project document stores now. */
  const registerStored = (state: ProjectRegisterState) => {
    storedRegister = state
    // The changes up to the last one that led to `state` are saved; any after it are not.
    let last = -1
    unsavedSteps.forEach((step, at) => {
      if (step.to.register === state) last = at
    })
    unsavedSteps = state === history.currentDocument.register ? [] : unsavedSteps.slice(last + 1)
  }
  /** The project document with `state` as its register (one object per document and register). */
  const composed = new WeakMap<
    ProjectRegisterState,
    { base: ProjectDocument; project: ProjectDocument }
  >()
  const projectWith = (state: ProjectRegisterState): ProjectDocument => {
    const base = input.project()
    const kept = composed.get(state)
    if (kept?.base === base) return kept.project
    const { sheetCollections: _stored, ...rest } = base
    const project: ProjectDocument = {
      ...rest,
      sheets: state.sheets as ProjectSheet[],
      issues: state.issues as ProjectIssue[],
      ...(state.sheetCollections?.length
        ? { sheetCollections: state.sheetCollections as ProjectSheetCollection[] }
        : {}),
    }
    composed.set(state, { base, project })
    return project
  }
  /** The project document now, with the history's register. */
  const projectNow = (): ProjectDocument => {
    syncRegister()
    return projectWith(history.currentDocument.register)
  }
  const register = () => projectRegister(projectNow())
  // A new project document (the register edited, a revision brought in) is a new view and query.
  const stamps = new WeakMap<object, number>()
  let stamp = 0
  const projectStamp = () => {
    const project = projectNow()
    let found = stamps.get(project)
    if (found === undefined) {
      stamps.set(project, (found = ++stamp))
      if (found > 1) revalidate()
    }
    return found
  }
  /** Every loaded sheet checked again under the current register; failures become unreadable. */
  function revalidate() {
    validated = new WeakMap()
    const setup = history.currentDocument.setup
    for (const id of new Set([
      ...originals.keys(),
      ...Object.keys(history.currentDocument.sheets),
    ])) {
      const content = history.currentDocument.sheets[id] ?? originals.get(id)?.content
      if (!content || unreadable.get(id)?.[0] === UNREADABLE_PLACEHOLDER) continue
      const errors = sheetErrors(setup, id, content)
      if (errors.length) unreadable.set(id, errors)
      else unreadable.delete(id)
    }
  }
  /** The document id this store's views carry unless a view names its own (a further tab's). */
  const viewDocumentId = input.documentId ?? projectId
  /** Every document id a view was made with (`viewOf`'s `documentId`): `resolve` reads them all. */
  const viewDocumentIds = new Set([viewDocumentId])
  /** By sheet, records register steps moved unchanged (IO18): flagged for the session. */
  const unalignedRecords = new Map<string, Map<string, string>>()
  const viewBase = (
    setup: ProjectSheetSetup,
    doc?: Pick<ProjectHistoryDocument, 'revisionId' | 'parentRevisionId'>,
    state?: ProjectRegisterState,
    documentId: string = viewDocumentId,
  ) => {
    const project = state ? projectWith(state) : projectNow()
    return {
      unaligned: unalignedRecords,
      // The id the views carry (`ProjectViewInput.projectId` is the view's `documentId`).
      projectId: documentId,
      name: project.name,
      revisionId: doc?.revisionId ?? 'project',
      parentRevisionId: doc?.parentRevisionId ?? null,
      setup,
      register: projectRegister(project),
      pageInfo,
    }
  }
  const sheetErrors = (
    setup: ProjectSheetSetup,
    sheetId: string,
    content: ProjectSheetContent,
    // The register the records are checked under (default: the history's now).
    state: ProjectRegisterState = history.currentDocument.register,
  ): string[] => {
    if (validated.get(state)?.get(setup)?.has(content)) return []
    const reg = projectRegister(projectWith(state))
    const sheet = reg.sheet(sheetId)
    if (!sheet) return []
    const errors = validatePdfDocument(
      sheetView(viewBase(setup, undefined, state), sheetId, content),
    )
    if (!errors.length) markValid(setup, content, state)
    return errors.map((error) => `${sheet.number}: ${error}`)
  }

  const history: ProjectHistory = new ProjectHistory(
    deepFreeze({
      revisionId: newPdfId(),
      parentRevisionId: null,
      projectId,
      setupRevision: initial.setupRevision,
      setup: initial.setup,
      register: storedRegister,
      sheets: {},
      // This window's guide lines and ruler settings of the project, if any yet.
      ...(keptSessionGuides(projectId) !== EMPTY_SESSION_GUIDES
        ? { sessionGuides: keptSessionGuides(projectId) }
        : {}),
    }),
    {
      setupErrors: projectSetupErrors,
      sheetErrors,
      // The stored register is the library's (validated when it saved it); a step's is checked.
      registerErrors: (state) =>
        state === storedRegister
          ? []
          : [
              ...projectRegisterErrors(
                state.sheets.length ? state.sheets : undefined,
                state.issues.length ? state.issues : undefined,
              ),
              ...projectSheetCollectionsErrors(state.sheetCollections),
            ],
    },
  )
  projectStamp()

  // Spec sections' page counts as last seen: a newly known count adds view pages, so the query
  // is made again (a reader opening or a file read can tell it).
  const specCounts = () => {
    const countOf = input.pageInfo.pageCount
    if (!countOf) return ''
    return register()
      .sheets.flatMap((sheet) =>
        sheet.kind === 'spec'
          ? sheet.revisions.flatMap((revision) =>
              revision.sha256 ? [`${revision.sha256}:${countOf(revision.sha256) ?? ''}`] : [],
            )
          : [],
      )
      .join(',')
  }
  let seenCounts = specCounts()
  /** Only what the pages draw changed (readers opened, sizes read): the query is kept. */
  const redrawn = () => {
    const counts = specCounts()
    if (counts !== seenCounts) {
      seenCounts = counts
      recordsVersion++
    }
    version++
    views.clear()
    for (const listener of [...listeners]) listener()
  }
  const changed = () => {
    recordsVersion++
    redrawnViews.clear()
    redrawn()
  }
  // Told when a page's content arrives (`onContent`).
  const contentListeners = new Set<() => void>()
  const contentArrived = () => {
    for (const listener of [...contentListeners]) listener()
  }
  const dirtied = () => {
    changed()
    input.onDirty?.()
  }
  /**
   * After a commit, Undo or Redo from `from` to `to`: the session's guide lines kept for the window
   * when they changed; a step that changed only them is not an edit to save or send live.
   */
  const afterStep = (from: ProjectHistoryDocument, to: ProjectHistoryDocument) => {
    if (from.sessionGuides !== to.sessionGuides)
      keepSessionGuides(projectId, to.sessionGuides ?? EMPTY_SESSION_GUIDES)
    const guidesOnly =
      from.sessionGuides !== to.sessionGuides &&
      from.setup === to.setup &&
      from.setupRevision === to.setupRevision &&
      from.register === to.register &&
      from.external === to.external &&
      touchedSheets(from, to).length === 0
    if (guidesOnly) {
      changed()
      return
    }
    live?.noteLocalChange()
    dirtied()
  }

  // ── Records now ──
  const contentOf = (sheetId: string): ProjectSheetContent | undefined =>
    history.currentDocument.sheets[sheetId] ?? originals.get(sheetId)?.content
  const isLoaded = (sheetId: string) => contentOf(sheetId) !== undefined
  // The markups of the sheets the history holds (edited this session) that the sheet was not loaded
  // with. A sheet loading as it scrolls in adds none.
  let createdMemo: { version: number; ids: ReadonlySet<string> } | null = null
  const historyCreated = (): ReadonlySet<string> => {
    if (createdMemo?.version === version) return createdMemo.ids
    const ids = new Set<string>()
    for (const [sheetId, content] of Object.entries(history.currentDocument.sheets)) {
      const loaded = new Set(originals.get(sheetId)?.content.markups.map((markup) => markup.id))
      for (const markup of content.markups) if (!loaded.has(markup.id)) ids.add(markup.id)
    }
    createdMemo = { version, ids }
    return ids
  }
  const loadedRecords = (): Map<string, ProjectSheetContent> => {
    const out = new Map<string, ProjectSheetContent>()
    for (const id of new Set([...originals.keys(), ...Object.keys(history.currentDocument.sheets)]))
      if (!unreadable.has(id)) {
        const content = contentOf(id)
        if (content) out.set(id, content)
      }
    return out
  }
  const sheetsWithRecords = (): string[] => {
    const ids = new Set(storedKnown ? stored : register().sheets.map((sheet) => sheet.id))
    for (const [id, content] of loadedRecords())
      if (content.markups.length || content.groups.length || content.calibrations.length)
        ids.add(id)
    return [...ids]
  }

  // ── Loading and the LRU ──
  const pinned = (sheetId: string) =>
    edited.has(sheetId) ||
    (jobPins.get(sheetId) ?? 0) > 0 ||
    conflicts.has(sheetId) ||
    dirtySheet(sheetId)
  const touch = (sheetId: string) => {
    const sheet = originals.get(sheetId)
    if (!sheet) return
    originals.delete(sheetId)
    originals.set(sheetId, sheet)
  }
  /** Drops the least recently used sheets beyond `kept`, never a pinned one or one of `keep`. */
  const evict = (keep: ReadonlySet<string> = new Set()) => {
    let over = originals.size - kept
    for (const id of [...originals.keys()]) {
      if (over <= 0) return
      if (pinned(id) || keep.has(id)) continue
      // Live: a sheet with a local edit the room has not numbered yet stays.
      if (live && !live.sheetEvicted(id)) continue
      // The stored revision is kept (cheap): a later write of the sheet bases on it.
      originals.delete(id)
      lastWritten.delete(id)
      over--
    }
  }
  const adopt = (sheetId: string, content: ProjectSheetContent, revision: string | null) => {
    const frozen = deepFreeze(content)
    originals.set(sheetId, { content: frozen, revision })
    lastWritten.set(sheetId, frozen)
    revisions.set(sheetId, revision)
    const errors = sheetErrors(history.currentDocument.setup, sheetId, frozen)
    if (errors.length) unreadable.set(sheetId, errors)
    else unreadable.delete(sheetId)
  }
  /** Live: a sheet just loaded takes the room's operations queued for it. */
  const admitLive = (sheetId: string) => {
    const content = originals.get(sheetId)?.content
    if (live && content && !unreadable.has(sheetId)) live.sheetLoaded(sheetId, content)
  }
  const fetchSheets = async (sheetIds: readonly string[]) => {
    // A storage that follows the cloud decides itself: `stored` is as old as its last read of the
    // heads, and a sheet it does not name may have gained records since.
    const wanted =
      storedKnown && !storage.subscribeSheetsChanged
        ? sheetIds.filter((id) => stored.has(id))
        : [...sheetIds]
    let found: ReadonlyMap<string, SheetRecords> = new Map()
    let failure: SheetRecordsUnavailable | null = null
    try {
      if (wanted.length) found = await storage.getRecords(projectId, wanted)
    } catch (error) {
      if (!(error instanceof SheetRecordsUnavailable)) throw error
      failure = error
      found = error.found
    }
    const failed = new Set(failure?.missing)
    for (const id of sheetIds) {
      if (isLoaded(id)) continue
      // Never taken as empty: the next edit would save that (a failed read is never an empty sheet).
      if (failed.has(id)) {
        unavailable.add(id)
        continue
      }
      unavailable.delete(id)
      const records = found.get(id)
      if (!records) {
        adopt(id, emptySheetContent(), null)
        admitLive(id)
        continue
      }
      stored.add(id)
      storedSetup.set(id, records.setupRevision)
      const read = readSheetRecords(records)
      if (read.ok) {
        adopt(id, read.content, records.revision)
        admitLive(id)
      } else {
        // Kept out of views and never written: its stored records stay as they are.
        unreadable.set(id, [UNREADABLE_PLACEHOLDER, ...read.errors])
        const placeholder = deepFreeze(emptySheetContent(records.setupRevision))
        originals.set(id, { content: placeholder, revision: records.revision })
        lastWritten.set(id, placeholder)
        revisions.set(id, records.revision)
      }
    }
    if (failure) throw failure
  }
  const sheetIdOf = (ref: PageRef | string): string | undefined => {
    if (typeof ref === 'string') return register().sheet(ref) ? ref : undefined
    if (ref.sheetId && register().sheet(ref.sheetId)) return ref.sheetId
    return register().page(ref.pageId)?.sheet.id
  }
  // ── Snapshots of earlier revisions (a set as issued) ──
  /**
   * By earlier revision page id, the snapshot kept with it (`readRevisionSnapshot`) as read (null:
   * none, or unreadable), so a view of a set as issued shows the revision with its markups as they
   * were. Read by `load` for the earlier revision pages it is handed (the scroll window), never
   * written (a snapshot is saved once); the oldest dropped beyond `keptSheets`.
   */
  const snapshots = new Map<string, ProjectSheetContent | null>()
  const snapshotsPending = new Map<string, Promise<void>>()
  const loadSnapshots = async (refs: readonly (PageRef | string)[]): Promise<void> => {
    const reg = register()
    const waits: Promise<void>[] = []
    const wanted = new Map<string, RegisterPage>()
    for (const ref of refs) {
      if (typeof ref === 'string') continue
      const page = reg.page(ref.pageId)
      if (!page || page.current) continue
      const id = page.revision.pageId
      if (snapshots.has(id) || wanted.has(id)) continue
      const pendingRead = snapshotsPending.get(id)
      if (pendingRead) waits.push(pendingRead)
      else wanted.set(id, page)
    }
    if (wanted.size) {
      const read = (async () => {
        await ready
        const keys = [...wanted.values()].map((page) =>
          revisionSnapshotId(page.sheet.id, page.revision.pageId),
        )
        const found = await storage
          .getRecords(projectId, keys)
          .catch((error: unknown) =>
            error instanceof SheetRecordsUnavailable
              ? error.found
              : new Map<string, SheetRecords>(),
          )
        for (const [id, page] of wanted) {
          const stored = found.get(revisionSnapshotId(page.sheet.id, page.revision.pageId))
          const parsed = stored ? readSheetRecords(stored) : null
          snapshots.set(id, parsed?.ok ? deepFreeze(parsed.content) : null)
        }
        for (const id of snapshots.keys()) {
          if (snapshots.size <= kept) break
          if (!wanted.has(id)) snapshots.delete(id)
        }
      })()
      const done = read.finally(() => {
        for (const id of wanted.keys()) snapshotsPending.delete(id)
      })
      for (const id of wanted.keys()) snapshotsPending.set(id, done)
      await done
      changed()
    }
    await Promise.all(waits)
  }
  /**
   * The records a set as issued shows on `page`, a sheet's earlier revision (IS4): the snapshot
   * kept with it, else the sheet's stored records on that revision's pages (as the revision stack
   * does, L6); undefined until known (the snapshot not read yet, or the sheet not loaded).
   */
  const earlierRecordsOf = (
    reg: ProjectRegister,
    setup: ProjectSheetSetup,
    page: RegisterPage,
    loaded: ReadonlyMap<string, ProjectSheetContent>,
  ): SettledSheetRecords | undefined => {
    const snapshot = snapshots.get(page.revision.pageId)
    if (snapshot === undefined) return undefined
    const source = snapshot ?? loaded.get(page.sheet.id)
    if (!source) return undefined
    const settled = settleSheetRecords(setup, source)
    const onPage = (record: { pageId: string }) =>
      reg.page(record.pageId)?.revision.pageId === page.revision.pageId
    return {
      markups: settled.markups.filter(onPage),
      groups: settled.groups.filter(onPage),
      calibrations: settled.calibrations.filter(onPage),
    }
  }

  const load = async (refs: readonly (PageRef | string)[]): Promise<void> => {
    const snapshotsRead = loadSnapshots(refs)
    const ids = [...new Set(refs.map(sheetIdOf).filter((id): id is string => !!id))]
    const waits: Promise<void>[] = []
    const missing: string[] = []
    for (const id of ids) {
      if (isLoaded(id)) touch(id)
      else if (pending.has(id)) waits.push(pending.get(id)!)
      else missing.push(id)
    }
    if (missing.length) {
      const run = (async () => {
        await ready
        await fetchSheets(missing)
      })()
      const done = run.finally(() => {
        for (const id of missing) pending.delete(id)
      })
      for (const id of missing) pending.set(id, done)
      waits.push(done)
      try {
        await done
      } finally {
        // What did load counts, and what did not shows as such.
        evict(new Set(ids))
        changed()
      }
    }
    await Promise.all(waits)
    await snapshotsRead
  }

  // Set once the cascades exist (the store's last step): resume pending jobs, reindex.
  let afterReady = () => {}
  /** Which sheets have records, and their summaries; rejects when the list cannot be known. */
  const readStoredList = async (withJournal: boolean) => {
    const [ids, stored_] = await Promise.all([
      storage.sheetIds(projectId),
      storage.summaries(projectId),
    ])
    // A revision snapshot and the cascade journal are kept beside the sheets' records, not sheets.
    for (const id of ids) if (!isRevisionSnapshotId(id) && id !== JOURNAL_SHEET_ID) stored.add(id)
    for (const summary of stored_) {
      if (isRevisionSnapshotId(summary.sheetId)) continue
      if (summary.sheetId === JOURNAL_SHEET_ID) {
        if (withJournal) {
          journalRevision = summary.recordsRevision
          journalJobs = [...(readJournal(summary.data)?.jobs ?? [])]
        }
        continue
      }
      summaries.set(summary.sheetId, readSheetSummaryData(summary.data))
    }
    storedKnown = true
  }
  const ready = (async () => {
    try {
      await storage.ready
      await readStoredList(true)
    } catch {
      // Unknown: every sheet is fetched when loaded; nothing is covered by summaries.
    }
    changed()
    // A closed tab's pending jobs resume; sheets without a readable index are reindexed.
    afterReady()
  })()

  // ── The index and the query ──
  const summaryCache = new WeakMap<
    ProjectSheetSetup,
    WeakMap<ProjectSheetContent, SheetSummaryData>
  >()
  const summaryOf = (setup: ProjectSheetSetup, sheetId: string, content: ProjectSheetContent) => {
    let bySetup = summaryCache.get(setup)
    let data = bySetup?.get(content)
    if (data) return data
    data = sheetSummaryData(sheetView(viewBase(setup), sheetId, content))
    if (!bySetup) summaryCache.set(setup, (bySetup = new WeakMap()))
    bySetup.set(content, data)
    return data
  }
  let indexMemo: { key: string; index: ProjectIndex } | null = null
  const index = (): ProjectIndex => {
    syncRegister()
    const doc = history.currentDocument
    const key = `${doc.revisionId}:${recordsVersion}:${projectStamp()}`
    if (indexMemo?.key === key) return indexMemo.index
    const loaded = loadedRecords()
    const sheets: IndexedSheet[] = []
    // Storage not read (it failed at open): every sheet not loaded may hold records.
    const unknown = storedKnown ? [] : register().sheets.map((sheet) => sheet.id)
    for (const id of new Set([...stored, ...unknown, ...loaded.keys()])) {
      const content = loaded.get(id)
      const data = content ? summaryOf(doc.setup, id, content) : (summaries.get(id) ?? null)
      const records = content ?? (data ? indexContent(data) : null)
      sheets.push({
        sheetId: id,
        data,
        records: records ? settleSheetRecords(doc.setup, records) : null,
      })
    }
    indexMemo = { key, index: createProjectIndex(register(), sheets, key) }
    return indexMemo.index
  }
  /** A sheet's records revision for revision tokens: stored, with a stamp while edited unsaved. */
  const editStamps = new WeakMap<ProjectSheetContent, number>()
  let editStamp = 0
  const sheetRevision = (sheetId: string): string | null => {
    const storedRevision = revisions.get(sheetId) ?? null
    const content = contentOf(sheetId)
    if (!content || !dirtySheet(sheetId))
      return storedRevision ?? (stored.has(sheetId) ? 'stored' : null)
    let mark = editStamps.get(content)
    if (mark === undefined) editStamps.set(content, (mark = ++editStamp))
    return `${storedRevision ?? 'new'}+${mark}`
  }
  let queryMemo: { key: string; query: SheetQuery } | null = null
  let candidateStamp = 0
  const query = (): SheetQuery => {
    syncRegister()
    const doc = history.currentDocument
    const key = `${doc.revisionId}:${recordsVersion}:${projectStamp()}`
    if (queryMemo?.key === key) return queryMemo.query
    const result = buildQuery(doc.setup, null, key)
    queryMemo = { key, query: result }
    return result
  }
  /**
   * `SheetStore.queryOf`: the whole-set query as it reads with the edited view `after` (made from
   * view `before`) in place of the records of `before`'s loaded sheets and the setup, the other
   * sheets from their index rows as in `query`. Never memoized, never committed: an `apply_batch`
   * operation on a Sheets tab sees what the ones before it made.
   */
  const queryOf = (before: PdfDocument, after: PdfDocument): SheetQuery => {
    syncRegister()
    const meta = projectViewMeta(before)
    if (!meta || meta.readOnly) return query()
    const doc = history.currentDocument
    const buckets = new Map<string, SettledSheetRecords>()
    for (const sheetId of meta.sheets.keys())
      buckets.set(sheetId, { markups: [], groups: [], calibrations: [] })
    // Records on a page of no loaded sheet are left out (the commit refuses them).
    bucketBySheet(meta, after, (sheetId, kind, record) =>
      (buckets.get(sheetId)![kind] as unknown[]).push(record),
    )
    const edited = new Map<string, ProjectSheetContent>()
    for (const [sheetId, records] of buckets)
      edited.set(sheetId, stripSheetRecords(records, doc.setupRevision))
    const key = `${doc.revisionId}:${recordsVersion}:${projectStamp()}:candidate-${++candidateStamp}`
    return buildQuery(setupOfView(after), edited, key)
  }
  /** The whole-set query over `setup`, `edited` sheets' records in place of the loaded ones. */
  const buildQuery = (
    setup: ProjectSheetSetup,
    edited: ReadonlyMap<string, ProjectSheetContent> | null,
    key: string,
  ): SheetQuery => {
    const doc = history.currentDocument
    const reg = register()
    const loaded = loadedRecords()
    // Every covered sheet: the loaded ones as loaded (or as edited), the others from their index
    // rows.
    const records = new Map(loaded)
    for (const [id, content] of edited ?? []) records.set(id, content)
    const indexed: [ProjectSheetContent, SheetSummaryData][] = []
    for (const [id, data] of summaries) {
      if (!data || records.has(id) || unreadable.has(id) || !reg.sheet(id)) continue
      const content = indexContent(data)
      records.set(id, content)
      indexed.push([content, data])
    }
    const window = buildProjectView({
      ...viewBase(setup, doc),
      pages: reg.current,
      records,
    })
    for (const [content, data] of indexed)
      keepIndexMeasures(settleSheetRecords(setup, content), data)
    // Never changed: the measuring functions may keep per-list lookups of it.
    Object.freeze(window.records.markups)
    Object.freeze(window.records.calibrations)
    Object.freeze(window.records.groups)
    const withRecords = sheetsWithRecords()
    const loadedWithRecords = withRecords.filter((id) => loaded.has(id)).length
    const result = createProjectSheetQuery({
      revision: `project:${projectId}:${key}`,
      register: reg,
      index: index(),
      window,
      // Sizes read after the query was made (they do not key it).
      pageInfo(pageId) {
        const page = reg.page(pageId)
        return page ? pageInfoOf(pageInfo, page) : null
      },
      sheets: withRecords.length,
      loaded: loadedWithRecords,
      async viewOfSheets(sheetIds) {
        await core.loadPinned(sheetIds)
        try {
          return viewOfLoaded(sheetIds)
        } finally {
          core.release(sheetIds)
        }
      },
      content: input.content,
      scope: {
        kind: 'project',
        projectId,
        setupRevision: doc.setupRevision,
        sheetOf: (pageId) => reg.page(pageId)?.sheet.id ?? null,
        sheetTitleOf: (pageId) => reg.page(pageId)?.sheet.title,
        currentPageOf: (sheetId) => reg.revisions(sheetId).at(-1)?.revision.pageId ?? null,
        sheetRevision,
      },
    })
    return result
  }
  const viewOfLoaded = (sheetIds: readonly string[]): PdfDocument => {
    syncRegister()
    const now = history.currentDocument
    const records = new Map<string, ProjectSheetContent>()
    for (const id of sheetIds) {
      const content = unreadable.has(id) ? undefined : contentOf(id)
      if (content) records.set(id, content)
    }
    const pages = sheetIds
      .map((id) => register().revisions(id).at(-1))
      .filter((page): page is RegisterPage => !!page)
    return buildProjectView({ ...viewBase(now.setup, now), pages, records })
  }

  // ── Views ──
  const scopes = new WeakMap<PdfDocument, readonly PageRef[] | undefined>()
  /** The scroll filter and id each view was made with (a commit answers with a view of the same). */
  const scrolls = new WeakMap<PdfDocument, { scroll: ProjectScrollFilter; documentId: string }>()
  /**
   * A view: the scroll, plus the sheets `pageRefs` names outside it. `withLoaded` (the view `run`
   * edits) adds every loaded sheet outside the scroll, so a command reaches every loaded sheet;
   * the view a pane shows (`viewOf()`) holds the scroll only, so a filter hides what it leaves out.
   * `scroll` is the view's filter: views are cached per filter (several tabs at once, STB2).
   */
  const viewOfScope = (
    pageRefs: readonly PageRef[] | undefined,
    withLoaded: boolean,
    scroll: ProjectScrollFilter = filter,
    documentId: string = viewDocumentId,
  ): PdfDocument => {
    syncRegister()
    const doc = history.currentDocument
    const reg = register()
    const named = pageRefs
      ? [...new Set(pageRefs.map(sheetIdOf).filter((id): id is string => !!id))]
      : null
    const key = `${doc.revisionId}|${projectStamp()}|${named ? named.join(',') : withLoaded ? '**' : '*'}|${JSON.stringify(scroll)}|${documentId}`
    const cached = views.get(key)
    if (cached && projectViewMeta(cached)?.revisionId === doc.revisionId) {
      for (const id of projectViewMeta(cached)!.sheets.keys()) touch(id)
      return cached
    }
    const shown = scrollPages(reg, scroll)
    const inScroll = new Set(shown.map((page) => page.sheet.id))
    const loaded = loadedRecords()
    // A set as issued (IS2 to IS4): read-only; a sheet at an earlier revision shows that
    // revision's records (`earlierRecordsOf`), never its live ones.
    const asOf = asOfIssueOf(reg, scroll)
    const earlierPages = asOf ? shown.filter((page) => !page.current) : []
    const earlierSheets = new Set(earlierPages.map((page) => page.sheet.id))
    const earlier = new Map<string, SettledSheetRecords>()
    for (const page of earlierPages) {
      const records = earlierRecordsOf(reg, doc.setup, page, loaded)
      if (records) earlier.set(page.sheet.id, records)
    }
    const extra = (named ?? (withLoaded ? [...loaded.keys()] : []))
      .filter((id) => !inScroll.has(id))
      .sort((a, b) => reg.rank(a) - reg.rank(b))
      .flatMap((id) => reg.revisions(id).slice(-1))
    const records = new Map<string, ProjectSheetContent>()
    const holds = named
      ? named
      : withLoaded
        ? [...loaded.keys()]
        : [...loaded.keys()].filter((id) => inScroll.has(id))
    for (const id of holds) {
      const content = loaded.get(id)
      if (content && !earlierSheets.has(id)) records.set(id, content)
      touch(id)
    }
    viewDocumentIds.add(documentId)
    const view = buildProjectView({
      ...viewBase(doc.setup, doc, undefined, documentId),
      pages: [...shown, ...extra],
      records,
      ...(asOf ? { earlier, readOnly: true } : {}),
    })
    const before = redrawnViews.get(key)
    redrawnViews.delete(key)
    if (before && sameProjectView(before, view)) {
      views.set(key, before)
      return before
    }
    // The session's guide lines and ruler settings on the view's pages.
    withSessionGuides(view, doc.sessionGuides ?? EMPTY_SESSION_GUIDES)
    const shared = shareViewPages(
      `${named ? named.join(',') : withLoaded ? '**' : '*'}|${JSON.stringify(scroll)}|${documentId}`,
      view.pages,
      view.pageVersions ?? [],
    )
    view.pages = shared.pages
    if (view.pageVersions) view.pageVersions = shared.versions
    // Never changed from here: what is worked out per committed list reaches a project's view too.
    Object.freeze(view.pages)
    Object.freeze(view.records.markups)
    Object.freeze(view.records.calibrations)
    Object.freeze(view.records.groups)
    Object.freeze(view.records)
    views.set(key, view)
    scopes.set(view, pageRefs)
    scrolls.set(view, { scroll, documentId })
    return view
  }
  const viewOf = (
    pageRefs?: readonly PageRef[],
    scroll?: ProjectScrollFilter,
    documentId?: string,
  ): PdfDocument => viewOfScope(pageRefs, false, scroll, documentId)

  // ── Edits ──
  const refuse = (message: string): PdfCommandResult => ({ status: 'rejected', errors: [message] })
  /**
   * The refusal for a sheet a view does not hold, by its number (else page id): one that could not be
   * read stays out of every view, so trying again would never help.
   */
  const notLoadedMessage = (number: string) => {
    const holds = (ids: Iterable<string>) =>
      [...ids].some((id) => (register().sheet(id)?.number ?? id) === number)
    if (holds(unreadable.keys())) return PROJECT_VIEW_MESSAGES.sheetUnreadable(number)
    return holds(unavailable)
      ? PROJECT_VIEW_MESSAGES.sheetNeedsConnection(number)
      : PROJECT_VIEW_MESSAGES.notLoaded(number)
  }
  /**
   * Each record of `candidate` handed to `add` by the sheet of its page; the number (else page id)
   * of the first sheet the view does not hold (not loaded: its records cannot be kept), or null.
   */
  const bucketBySheet = (
    meta: NonNullable<ReturnType<typeof projectViewMeta>>,
    candidate: PdfDocument,
    add?: (sheetId: string, kind: keyof SettledSheetRecords, record: unknown) => void,
  ): string | null => {
    let notLoaded: string | null = null
    const sheetOf = (pageId: string): string | null => {
      const sheetId = meta.pageSheets.get(pageId)
      if (sheetId && meta.sheets.has(sheetId)) return sheetId
      notLoaded ??= register().sheet(sheetId ?? '')?.number ?? pageId
      return null
    }
    const kinds = ['markups', 'groups', 'calibrations'] as const
    for (const kind of kinds)
      for (const record of candidate.records[kind]) {
        const sheetId = sheetOf(record.pageId)
        if (sheetId) add?.(sheetId, kind, record)
      }
    return notLoaded
  }
  /**
   * What committing `after` over view `before` would write: the history step (`change`, with the
   * scope and scroll of the view to answer with), or the refusal or no-change to answer at once.
   * `commitView` commits it; `previewView` (an agent's dry run) previews it on the history.
   */
  const planView = (
    before: PdfDocument,
    after: PdfDocument,
    options: RunOptions | undefined,
    owned: boolean,
  ):
    | { result: PdfCommandResult }
    | {
        change: (draft: MutableHistoryDocument) => void
        candidate: PdfDocument
        scope: readonly PageRef[] | undefined
        made: { scroll: ProjectScrollFilter; documentId: string } | undefined
      } => {
    const refuse = (message: string) => ({
      result: { status: 'rejected', errors: [message] } as PdfCommandResult,
    })
    const meta = projectViewMeta(before)
    if (!meta) return refuse(PROJECT_VIEW_MESSAGES.notAView)
    const base = history.currentDocument
    if (meta.revisionId !== base.revisionId) return refuse(PROJECT_VIEW_MESSAGES.stale)
    const candidate = owned ? after : clonePdfDocument(after)
    try {
      reconcilePdfDocument(before, candidate)
    } catch (error) {
      return refuse(error instanceof Error ? error.message : String(error))
    }
    // A set as issued (IS3): reconcile refused any change, so what is left changes nothing.
    if (meta.readOnly) return { result: { status: 'no-change' } }
    const frame = frameRefusal(before, candidate)
    if (frame) return refuse(frame)
    const errors = validatePdfDocument(candidate)
    if (errors.length) return { result: { status: 'rejected', errors } }

    // The setup, and each loaded sheet's records, by the sheet of their page.
    const nextSetup = setupOfView(candidate)
    const setupChanged = !sameJson(setupOfView(before), nextSetup)
    const buckets = new Map<string, SettledSheetRecords>()
    const bucket = (sheetId: string) => {
      let records = buckets.get(sheetId)
      if (!records) buckets.set(sheetId, (records = { markups: [], groups: [], calibrations: [] }))
      return records
    }
    const notLoaded = bucketBySheet(meta, candidate, (sheetId, kind, record) =>
      (bucket(sheetId)[kind] as unknown[]).push(record),
    )
    if (notLoaded !== null) return refuse(notLoadedMessage(notLoaded))
    // Guide lines and ruler settings go to the session's, never to a sheet's records.
    const guidesBefore = base.sessionGuides ?? EMPTY_SESSION_GUIDES
    const guides = sessionGuidesOfView(guidesBefore, before, candidate)
    if (setupChanged && jobs.size && !options?.cascade) return refuse(PROJECT_VIEW_MESSAGES.busy)
    const setupRevision = options?.raiseSetupRevision
      ? Math.max(base.setupRevision, highestSetupRevision) + 1
      : base.setupRevision
    const setup = setupChanged
      ? (adoptUnchanged(base.setup, nextSetup) as ProjectSheetSetup)
      : base.setup
    const changedSheets = new Map<string, ProjectSheetContent>()
    for (const [sheetId, records] of meta.sheets) {
      const now = buckets.get(sheetId) ?? { markups: [], groups: [], calibrations: [] }
      if (sameRecords(records, now)) continue
      // Dropped from memory since the view was made: its base is unknown here.
      if (!contentOf(sheetId)) return refuse(PROJECT_VIEW_MESSAGES.stale)
      if (busy.has(sheetId) && !options?.cascade)
        return refuse(PROJECT_VIEW_MESSAGES.sheetBusy(register().sheet(sheetId)?.number ?? sheetId))
      // A markup whose stored fields did not change stays as stored: a condition edit restyles its
      // measurements in the view (and stamps them modified), but subject and style are not stored.
      // A record shown from an earlier revision goes back as stored unless it changed.
      const previous = contentOf(sheetId)
      const content = restoreStoredRecords(
        previous,
        stripSheetRecords(now, setupRevision),
        meta.moved.get(sheetId),
        sameStored,
      )
      if (previous && sameStoredRecords(previous, content)) continue
      const shared = (previous ? adoptUnchanged(previous, content) : content) as ProjectSheetContent
      deepFreeze(shared)
      markValid(setup, shared)
      changedSheets.set(sheetId, shared)
    }
    // A cascade that changes nothing raises no setup revision.
    if (!setupChanged && !changedSheets.size && guides === guidesBefore)
      return { result: { status: 'no-change' } }
    return {
      change: (draft) => {
        if (setupChanged) draft.setup = setup
        if (setupChanged || changedSheets.size) draft.setupRevision = setupRevision
        for (const [sheetId, content] of changedSheets) draft.sheets[sheetId] = content
        if (guides !== guidesBefore) draft.sessionGuides = guides
      },
      candidate,
      scope: scopes.get(before),
      made: scrolls.get(before),
    }
  }
  const commitView = (
    before: PdfDocument,
    after: PdfDocument,
    options: RunOptions | undefined,
    owned: boolean,
  ): PdfCommandResult => {
    const planned = planView(before, after, options, owned)
    if ('result' in planned) return planned.result
    return commitDocument(planned.change, options, planned.scope, planned.made)
  }
  /**
   * `SheetStore.checkView`: `commitView`'s refusals before it splits the records by sheet (a view,
   * a stale view, reconcile, the frame, validation, a sheet not loaded), on a copy.
   */
  const checkView = (before: PdfDocument, after: PdfDocument): string | null => {
    const meta = projectViewMeta(before)
    if (!meta) return PROJECT_VIEW_MESSAGES.notAView
    if (meta.revisionId !== history.currentDocument.revisionId) return PROJECT_VIEW_MESSAGES.stale
    const candidate = clonePdfDocument(after)
    try {
      reconcilePdfDocument(before, candidate)
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
    if (meta.readOnly) return null
    const frame = frameRefusal(before, candidate)
    if (frame) return frame
    const errors = validatePdfDocument(candidate)
    if (errors.length) return errors[0]
    const notLoaded = bucketBySheet(meta, candidate)
    return notLoaded === null ? null : notLoadedMessage(notLoaded)
  }
  /**
   * `SheetStore.preview`: `run` up to its commit (an agent's dry run on a Sheets tab, which has no
   * session history): `planView`'s refusals, then the history's own preview (its view-only and
   * reviewer gates), cancelled. The candidate is the view `run` edits, which `before` is.
   */
  const preview = (mutate: HistoryMutation<PdfDocument>): SheetStorePreview => {
    const view = viewOfScope(undefined, true)
    const candidate = clonePdfDocument(view)
    try {
      mutate(candidate, view)
    } catch (error) {
      return {
        status: 'rejected',
        errors: [error instanceof Error ? error.message : String(error)],
      }
    }
    const planned = planView(view, candidate, undefined, true)
    if ('result' in planned) {
      const { result } = planned
      if (result.status === 'no-change') return { status: 'no-change' }
      const errors = result.status === 'rejected' ? result.errors : [PROJECT_VIEW_MESSAGES.stale]
      return { status: 'rejected', errors }
    }
    const previewed = history.preview((draft) => planned.change(draft as MutableHistoryDocument))
    history.cancel()
    if (previewed.status === 'rejected') return { status: 'rejected', errors: previewed.errors }
    if (previewed.status === 'no-change') return previewed
    return { status: 'ready', candidate: planned.candidate, before: view }
  }
  /**
   * `SheetStore.unloadedReach`: `mutate` on a copy of the view `run` edits; the pages of the sheets
   * it writes records to that the view does not hold (not loaded), each once.
   */
  const unloadedReach = (
    mutate: HistoryMutation<PdfDocument>,
    options?: Pick<RunOptions, 'scroll' | 'viewDocumentId'>,
  ): PageRef[] => {
    // The view `run` with the same options edits (a Sheets tab's scroll).
    const view = viewOfScope(undefined, true, options?.scroll, options?.viewDocumentId)
    const meta = projectViewMeta(view)
    if (!meta) return []
    const candidate = clonePdfDocument(view)
    try {
      mutate(candidate, view)
    } catch {
      return []
    }
    const reg = register()
    const out = new Map<string, PageRef>()
    for (const kind of ['markups', 'groups', 'calibrations'] as const)
      for (const record of candidate.records[kind]) {
        const sheetId = meta.pageSheets.get(record.pageId)
        if (!sheetId || meta.sheets.has(sheetId) || out.has(sheetId)) continue
        const page = reg.page(record.pageId)
        if (page) out.set(sheetId, page.ref)
      }
    // The sheet holding another piece of a linked item this edit reaches.
    const left = seamReach(view, candidate)
    const piece = left && reg.page(left.pageId)
    if (left && piece) out.set(left.sheetId, piece.ref)
    return [...out.values()]
  }
  const commitDocument = (
    change: (draft: MutableHistoryDocument) => void,
    options: CommitOptions | undefined,
    scope: readonly PageRef[] | undefined,
    made?: { scroll: ProjectScrollFilter; documentId: string },
  ): PdfCommandResult => {
    const setupBefore = history.currentDocument.setup
    const preview = history.preview((candidate) => change(candidate as MutableHistoryDocument))
    const commitOptions: CommitOptions = {}
    if (options?.mergeTag !== undefined) commitOptions.mergeTag = options.mergeTag
    if (options?.label !== undefined) commitOptions.label = options.label
    if (options?.undoable === false) commitOptions.undoable = false
    const documentBefore = history.currentDocument
    const result = history.commit(preview, undefined, commitOptions)
    if (result.status === 'committed') {
      highestSetupRevision = Math.max(highestSetupRevision, result.document.setupRevision)
      for (const id of Object.keys(result.document.sheets)) edited.add(id)
      reindexAfterSetup(setupBefore, result.document.setup)
      afterStep(documentBefore, result.document)
      return {
        status: 'committed',
        document: viewOf(scope, made?.scroll, made?.documentId),
      }
    }
    if (result.status === 'stale') return refuse(PROJECT_VIEW_MESSAGES.stale)
    return result
  }
  /**
   * The first sheet not loaded holding a piece of a linked item this edit deletes, moves to a
   * condition or cuts again, or null. Such an edit would leave that piece behind, so it is refused
   * whole and the sheet is loaded for the next try.
   */
  const seamReach = (view: PdfDocument, candidate: PdfDocument) => {
    const rows = index().rows()
    if (!rows.some((row) => row.seamItemId)) return null
    const now = new Map(candidate.records.markups.map((markup) => [markup.id, markup]))
    const touched = new Set(seamItemsRewritten(candidate))
    for (const markup of view.records.markups) {
      if (!markup.seamItemId) continue
      const after = now.get(markup.id)
      const typeOf = (each: PdfMarkup) => ('typeId' in each ? each.typeId : null)
      if (!after || typeOf(after) !== typeOf(markup)) touched.add(markup.seamItemId)
    }
    if (!touched.size) return null
    return (
      rows.find(
        (row) =>
          !!row.seamItemId &&
          touched.has(row.seamItemId) &&
          !now.has(row.id) &&
          !isLoaded(row.sheetId),
      ) ?? null
    )
  }
  const run = (mutate: HistoryMutation<PdfDocument>, options?: RunOptions): PdfCommandResult => {
    const view = viewOfScope(undefined, true, options?.scroll, options?.viewDocumentId)
    const candidate = clonePdfDocument(view)
    try {
      mutate(candidate, view)
    } catch (error) {
      return refuse(error instanceof Error ? error.message : String(error))
    }
    const left = seamReach(view, candidate)
    if (left) {
      void load([left.sheetId]).catch(() => {})
      const number = register().sheet(left.sheetId)?.number ?? left.sheetId
      return refuse(notLoadedMessage(number))
    }
    return commitView(view, candidate, options, true)
  }
  const commitSheets = (
    sheets: ReadonlyMap<string, ProjectSheetContent>,
    options?: CommitOptions,
  ): PdfCommandResult => {
    if (!sheets.size) return { status: 'no-change' }
    const setup = history.currentDocument.setup
    for (const content of sheets.values()) {
      deepFreeze(content)
    }
    for (const [sheetId, content] of sheets) {
      const errors = sheetErrors(setup, sheetId, content)
      if (errors.length) return { status: 'rejected', errors }
    }
    return commitDocument(
      (draft) => {
        for (const [sheetId, content] of sheets) draft.sheets[sheetId] = content
      },
      options,
      undefined,
    )
  }

  // ── Register steps ──
  const tellRegister = (change: RegisterStepChange) => {
    for (const listener of [...registerListeners]) listener(change)
  }
  /** The sheets a step from `from` to `to` touched: register sheets, records, external states. */
  const stepSheets = (from: ProjectHistoryDocument, to: ProjectHistoryDocument): string[] => {
    const ids = new Set([...touchedRegisterSheets(from.register, to.register)])
    for (const id of touchedSheets(from, to)) ids.add(id)
    for (const id of new Set([
      ...Object.keys(from.external ?? {}),
      ...Object.keys(to.external ?? {}),
    ]))
      if (from.external?.[id] !== to.external?.[id]) ids.add(id)
    return [...ids]
  }
  const commitRegisterStep = async (step: RegisterStep): Promise<RegisterStepResult> => {
    const refused = (message: string): RegisterStepResult => ({ status: 'refused', message })
    if (!input.register) return refused(PROJECT_VIEW_MESSAGES.registerReadOnly)
    syncRegister()
    const base = history.currentDocument.register
    /** Why the step cannot be committed on the store as it is now, or null. */
    const blocked = (): string | null => {
      syncRegister()
      if (step.base && step.base !== history.currentDocument.register)
        return PROJECT_VIEW_MESSAGES.stale
      if (history.currentDocument.register !== base) return PROJECT_VIEW_MESSAGES.stale
      if (registerConflict) return PROJECT_VIEW_MESSAGES.registerConflict
      if (jobs.size) return PROJECT_VIEW_MESSAGES.busy
      return null
    }
    const number = (id: string) => register().sheet(id)?.number ?? id
    const ids = [...new Set(step.sheets ?? [])]
    const check = () => {
      const now = blocked()
      if (now) return now
      const unreadableId = ids.find((id) => unreadable.has(id))
      if (unreadableId) return PROJECT_VIEW_MESSAGES.sheetUnreadable(number(unreadableId))
      const busyId = ids.find((id) => busy.has(id))
      return busyId ? PROJECT_VIEW_MESSAGES.sheetBusy(number(busyId)) : null
    }
    const first = check()
    if (first) return refused(first)

    // The register after the step, sharing what it holds unchanged with the one before. A step that
    // does not name the collections keeps them (`ProjectRegisterState.sheetCollections`).
    const collections = step.register.sheetCollections ?? base.sheetCollections
    const adopted = deepFreeze(
      adoptUnchanged(base, {
        sheets: [...step.register.sheets],
        issues: [...step.register.issues],
        ...(collections?.length ? { sheetCollections: [...collections] } : {}),
        ...(base.stepStamp ? { stepStamp: base.stepStamp } : {}),
      }) as ProjectRegisterState,
    )
    const next =
      adopted === base && step.alwaysStep ? deepFreeze({ ...base, stepStamp: newPdfId() }) : adopted
    // Each sheet's records after the step, from its records now (a sheet not loaded: as stored).
    const plan = (stored: ReadonlyMap<string, { content: ProjectSheetContent }>) => {
      const out = new Map<string, { from: ProjectSheetContent; to: ProjectSheetContent }>()
      if (!step.records) return out
      for (const id of ids) {
        const from = contentOf(id) ?? stored.get(id)?.content
        if (!from) continue
        const to = step.records(id, from, (other) => contentOf(other) ?? stored.get(other)?.content)
        if (!to || sameStoredRecords(from, to)) continue
        out.set(id, { from, to })
      }
      return out
    }
    let stored = new Map<string, { content: ProjectSheetContent; revision: string }>()
    // A failed read is a refusal, with nothing written: the load comes before the commit.
    try {
      if (step.movesRecords) {
        const held = new Set(base.sheets.map((sheet) => sheet.id))
        const known = ids.filter((id) => held.has(id))
        if (known.some((id) => !isLoaded(id))) {
          await core.loadPinned(known)
          core.release(known)
        }
        for (const id of ids)
          if (!held.has(id) && !isLoaded(id)) adopt(id, emptySheetContent(), null)
      }
      const unloaded = ids.filter((id) => !isLoaded(id))
      if (unloaded.length && step.records) {
        stored = await readStored(unloaded)
        // A patch holds markups and groups only: a sheet whose calibrations change is loaded.
        const loadFirst = [...plan(stored)]
          .filter(
            ([id, { from, to }]) => !isLoaded(id) && !sameJson(from.calibrations, to.calibrations),
          )
          .map(([id]) => id)
        if (loadFirst.length) {
          await core.loadPinned(loadFirst)
          core.release(loadFirst)
        }
      }
    } catch (error) {
      if (error instanceof PersistenceError && error.code === 'unavailable')
        return refused(PROJECT_VIEW_MESSAGES.stepNeedsConnection)
      return refused(error instanceof Error ? error.message : String(error))
    }
    const again = check()
    if (again) return refused(again)

    const setup = history.currentDocument.setup
    const sheets = new Map<string, ProjectSheetContent>()
    const external = new Map<string, ExternalSheetState>()
    const patches = new Map<string, { patch: SheetPatch; side: 'before' | 'after' }[]>()
    for (const [id, { from, to }] of plan(stored)) {
      const content = deepFreeze(adoptUnchanged(from, to) as ProjectSheetContent)
      const errors = sheetErrors(setup, id, content, next)
      if (errors.length) return refused(errors[0]!)
      if (isLoaded(id)) {
        sheets.set(id, content)
        continue
      }
      const patch = sheetPatch(from, content)
      if (!patch) continue
      external.set(id, { patch, base: history.currentDocument.external?.[id] ?? null })
      patches.set(id, [{ patch, side: 'after' }])
    }
    // The loaded sheets the register step moves must still hold under the new register. Records on
    // a page the step removes no longer fail here: they are left over (kept on their page, flagged,
    // picked up again by Undo), as a sheet not loaded's are; this stays as a check of the rest.
    for (const id of touchedRegisterSheets(base, next)) {
      const content = sheets.has(id) || unreadable.has(id) ? undefined : contentOf(id)
      const errors = content ? sheetErrors(setup, id, content, next) : []
      if (errors.length) return refused(errors[0]!)
    }
    if (next === base && !sheets.size && !external.size) return { status: 'no-change' }
    if (step.unaligned)
      for (const id of ids) {
        const from = contentOf(id) ?? stored.get(id)?.content
        const moved = from ? step.unaligned(id, from) : null
        if (!moved?.size) continue
        const held = unalignedRecords.get(id) ?? new Map<string, string>()
        for (const [recordId, pageId] of moved) held.set(recordId, pageId)
        unalignedRecords.set(id, held)
      }
    const before = history.currentDocument
    const result = commitDocument(
      (draft) => {
        draft.register = next
        for (const [id, content] of sheets) draft.sheets[id] = content
        if (external.size) draft.external = { ...draft.external, ...Object.fromEntries(external) }
      },
      { label: step.label },
      undefined,
    )
    if (result.status !== 'committed')
      return refused(pdfCommandRefusal(result) ?? PROJECT_VIEW_MESSAGES.stale)
    historyRefusal = null
    unsavedSteps.push({ from: before, to: history.currentDocument })
    // The sheets not loaded take their patches in a background job (journaled, as a cascade's).
    if (patches.size) startPatch(patches)
    const sheetIds = stepSheets(before, history.currentDocument)
    tellRegister({ kind: 'commit', sheetIds, before: base, after: next })
    return { status: 'committed', sheetIds }
  }
  /** Why Undo or Redo of the step to `side` is refused now (a register step: IO21), or null. */
  const registerStepRefusal = (
    entry: { readonly before: ProjectHistoryDocument; readonly after: ProjectHistoryDocument },
    direction: 'undo' | 'redo',
  ): string | null => {
    if (!registerChanged(entry.before, entry.after)) return null
    syncRegister()
    if (registerConflict) return PROJECT_VIEW_MESSAGES.registerConflict
    const from = direction === 'undo' ? entry.after : entry.before
    if (history.currentDocument.register === from.register) return null
    return direction === 'undo'
      ? PROJECT_VIEW_MESSAGES.undoRegister
      : PROJECT_VIEW_MESSAGES.redoRegister
  }
  /** Undo or Redo (see `undo`): refused register steps, then the follow-ups of the step. */
  const move = (direction: 'undo' | 'redo'): boolean => {
    if (jobs.size) return false
    const entry = direction === 'undo' ? history.undoStep : history.redoStep
    const refusal = entry ? registerStepRefusal(entry, direction) : null
    if (refusal) {
      historyRefusal = refusal
      changed()
      return false
    }
    historyRefusal = null
    const before = history.currentDocument
    const done = (direction === 'undo' ? history.undoShared() : history.redoShared()) !== null
    if (done) {
      followExternal(before.external)
      reindexAfterSetup(before.setup, history.currentDocument.setup)
      afterStep(before, history.currentDocument)
      if (entry && registerChanged(entry.before, entry.after)) {
        const [from, to] =
          direction === 'undo' ? [entry.after, entry.before] : [entry.before, entry.after]
        if (history.currentDocument.register === storedRegister) unsavedSteps = []
        else unsavedSteps.push({ from, to })
        tellRegister({
          kind: direction,
          sheetIds: stepSheets(from, to),
          before: from.register,
          after: to.register,
        })
      }
    }
    return done
  }
  /**
   * `doc` with the records a register change (`from` → `to`) made taken back (as its Undo would):
   * a sheet not changed since gets its records before the step back; one changed since has the
   * step's markups and groups patched back (records changed since are left as they are) and its
   * calibrations back when they are still the step's. Sheets not loaded move back to their
   * external state before the step (their patches are written by `followExternal`).
   */
  const withoutStepRecords = (
    doc: ProjectHistoryDocument,
    from: ProjectHistoryDocument,
    to: ProjectHistoryDocument,
  ): ProjectHistoryDocument => {
    const sheets: Record<string, ProjectSheetContent> = { ...doc.sheets }
    for (const id of touchedSheets(from, to)) {
      const was = from.sheets[id]
      const now = doc.sheets[id]
      if (now === to.sheets[id]) {
        if (was) sheets[id] = was
        else delete sheets[id]
        continue
      }
      const before = was ?? originals.get(id)?.content
      const after = to.sheets[id]
      if (!now || !before || !after) continue
      const patch = sheetPatch(before, after)
      let content = patch ? applySheetPatch(now, patch, 'before').content : now
      if (sameJson(now.calibrations, after.calibrations))
        content = { ...content, calibrations: before.calibrations }
      sheets[id] = deepFreeze(adoptUnchanged(now, content) as ProjectSheetContent)
    }
    let external = doc.external
    for (const id of new Set([
      ...Object.keys(from.external ?? {}),
      ...Object.keys(to.external ?? {}),
    ])) {
      if (from.external?.[id] === to.external?.[id] || doc.external?.[id] !== to.external?.[id])
        continue
      const next: Record<string, ExternalSheetState> = { ...external }
      const state = from.external?.[id]
      if (state) next[id] = state
      else delete next[id]
      external = next
    }
    return { ...doc, sheets, ...(external ? { external } : {}) }
  }
  const resolveRegisterConflict = (choice: 'mine' | 'theirs') => {
    if (!registerConflict) return
    registerConflict = false
    registerRetry = false
    const project = input.project()
    seenProject = project
    // Either way the other writer's register is what is stored now.
    storedRegister = deepFreeze(structuredClone(registerOfProject(project)))
    if (choice === 'theirs') {
      // Q3-A: this tab's unsaved register steps are dropped whole, their records as if undone.
      const before = history.currentDocument
      let doc = before
      for (const step of [...unsavedSteps].reverse())
        doc = withoutStepRecords(doc, step.from, step.to)
      unsavedSteps = []
      history.applyExternal({ ...doc, register: storedRegister, revisionId: newPdfId() })
      live?.noteLocalChange()
      followExternal(before.external)
      revalidate()
    }
    dirtied()
  }

  // ── Saving ──
  function dirtySheet(sheetId: string): boolean {
    const now = history.currentDocument.sheets[sheetId] ?? originals.get(sheetId)?.content
    if (!now) return false
    const written = lastWritten.get(sheetId)
    if (now === written) return false
    return !written || sameJson(now, written) !== true
  }
  const dirtySheets = (): string[] =>
    [...new Set([...Object.keys(history.currentDocument.sheets), ...lastWritten.keys()])].filter(
      (id) => !unreadable.has(id) && dirtySheet(id),
    )
  const setupDirty = () => {
    const doc = history.currentDocument
    return (
      doc.setup !== lastWrittenSetup.setup || doc.setupRevision > lastWrittenSetup.setupRevision
    )
  }
  /**
   * Writes the register when this tab has a register step unsaved: onto the project as stored, only
   * when its register is still the one this store knew stored. A refusal is a register conflict
   * when the stored register differs; else the write lost a race on the project's revision only,
   * and is tried again once the project is read again.
   */
  const writeRegister = async (): Promise<ProjectFlushResult['register']> => {
    if (!registerDirty()) return undefined
    syncRegister()
    if (registerConflict) return 'conflict'
    if (!input.register || !registerDirty()) return undefined
    const next = history.currentDocument.register
    const answer = await input.register.write(next, storedRegister)
    if (answer === 'saved') {
      registerStored(next)
      return 'saved'
    }
    syncRegister()
    if (!sameRegister(registerOfProject(input.project()), storedRegister)) registerConflict = true
    else registerRetry = true
    return 'conflict'
  }
  /** Whether a sheet whose records this tab's unsaved register steps changed is not stored yet. */
  const unsavedStepSheetsDirty = (): boolean => {
    const ids = new Set<string>()
    for (const { from, to } of unsavedSteps) for (const id of touchedSheets(from, to)) ids.add(id)
    return [...ids].some((id) => !unreadable.has(id) && (dirtySheet(id) || conflicts.has(id)))
  }
  let flushing: Promise<ProjectFlushResult> | null = null
  const flushOnce = async (): Promise<ProjectFlushResult> => {
    await ready
    // Live: the room's saver stores for every tab (the sheets queued for it loaded first); the
    // other tabs write nothing but their register (not part of the room).
    const hooks = live
    const role = hooks?.role() ?? 'off'
    if (role === 'follower') {
      let register: ProjectFlushResult['register']
      let error: string | undefined
      try {
        register = await writeRegister()
      } catch (failure) {
        error = failure instanceof Error ? failure.message : String(failure)
      }
      if (register || error) changed()
      return {
        saved: [],
        conflicts: [],
        setup: 'clean',
        ...(register ? { register } : {}),
        ...(error ? { error } : {}),
      }
    }
    let plan = hooks && role === 'saver' ? hooks.plan() : null
    if (hooks && plan?.load.length) {
      await load(plan.load)
      plan = hooks.plan()
    }
    const doc = history.currentDocument
    const saved: string[] = []
    const met: SheetSaveConflict[] = []
    let error: string | undefined
    // The setup first: a sheet naming a new condition, layer or set is never stored before the
    // setup that holds it. While a cascade runs, a changed setup waits (with the sheets).
    let setup: ProjectFlushResult['setup'] = 'clean'
    if (setupDirty()) {
      if (jobs.size) setup = 'waiting'
      else {
        const next = {
          setup: doc.setup,
          setupRevision: Math.max(doc.setupRevision, lastWrittenSetup.setupRevision),
        }
        try {
          setup = await input.setup.write(next.setup, next.setupRevision)
          if (setup === 'saved') {
            lastWrittenSetup = { setup: next.setup, setupRevision: doc.setupRevision }
            highestSetupRevision = Math.max(highestSetupRevision, next.setupRevision)
            setupConflict = false
          } else setupConflict = true
        } catch (failure) {
          error = failure instanceof Error ? failure.message : String(failure)
        }
      }
    }
    // The sheets after the setup, then the register (Q1-A): a crash between them leaves records on
    // pages the stored register does not name yet, which read as left over. Sheets wait while the
    // register is in conflict (Take theirs may take their step back).
    syncRegister()
    const ids =
      error || setup === 'conflict' || setup === 'waiting' || registerConflict
        ? []
        : dirtySheets().filter((id) => !conflicts.has(id))
    const contents = new Map(ids.map((id) => [id, contentOf(id)!]))
    if (ids.length) {
      const writes = ids.map((sheetId) => {
        const content = contents.get(sheetId)!
        return {
          sheetId,
          baseRevision: revisions.get(sheetId) ?? null,
          records: {
            pdfSchemaVersion: PDF_SCHEMA_VERSION,
            setupRevision: content.setupRevision,
            markups: content.markups,
            groups: content.groups,
            calibrations: content.calibrations,
          },
          summary: {
            setupRevision: doc.setupRevision,
            data: summaryOf(doc.setup, sheetId, content),
          },
        }
      })
      try {
        const answers = await storage.saveRecords(projectId, { writes })
        for (const answer of answers) {
          const content = contents.get(answer.sheetId)
          if (!content) continue
          if (answer.status === 'saved') {
            revisions.set(answer.sheetId, answer.revision)
            lastWritten.set(answer.sheetId, content)
            const original = originals.get(answer.sheetId)
            if (original) original.revision = answer.revision
            stored.add(answer.sheetId)
            storedSetup.set(answer.sheetId, content.setupRevision)
            summaries.set(answer.sheetId, summaryOf(doc.setup, answer.sheetId, content))
            saved.push(answer.sheetId)
          } else {
            const conflict: SheetSaveConflict = {
              sheetId: answer.sheetId,
              number: register().sheet(answer.sheetId)?.number ?? answer.sheetId,
              revision: answer.revision,
            }
            conflicts.set(answer.sheetId, conflict)
            met.push(conflict)
          }
        }
      } catch (failure) {
        error = failure instanceof Error ? failure.message : String(failure)
      }
    }
    // The register last: after the sheets its unsaved steps changed are stored (their patch jobs
    // for sheets not loaded ended), else it waits for the next flush.
    let registerAnswer: ProjectFlushResult['register']
    if (registerDirty()) {
      if (patchJobs.size) await Promise.all([...patchJobs])
      if (error || setup === 'conflict' || setup === 'waiting' || unsavedStepSheetsDirty())
        registerAnswer = registerConflict ? 'conflict' : 'waiting'
      else
        try {
          registerAnswer = await writeRegister()
        } catch (failure) {
          error = failure instanceof Error ? failure.message : String(failure)
        }
    }
    let reported = met
    if (hooks && plan) {
      const wrote =
        !error && setup !== 'conflict' && setup !== 'waiting' && registerAnswer !== 'conflict'
      reported = await liveStored(hooks, plan, new Set(ids), saved, met, wrote)
    }
    // A save that met nothing changed what is saved, not what the views and the query read: they keep
    // their identities, so what follows them does not render for it. Who asks about the save hears.
    if (!error && !met.length && setup === 'clean' && !registerAnswer)
      for (const listener of [...listeners]) listener()
    else changed()
    if (saved.length) await pruneJournal()
    return {
      saved,
      conflicts: reported,
      setup,
      ...(registerAnswer ? { register: registerAnswer } : {}),
      ...(error ? { error } : {}),
    }
  }
  /**
   * The saver's flush ended: the planned sheets now stored are reported with their `seq`, and
   * whether the setup and every planned sheet are (the project checkpoint may follow). The room's
   * merged records are what every tab holds, so a sheet another writer stored meanwhile (the saver
   * before a handover) is written over: its conflict resolves as `mine`, not shown.
   */
  const liveStored = async (
    hooks: ProjectStoreLiveHooks,
    plan: { load: string[]; save: Readonly<Record<string, number>> },
    written: ReadonlySet<string>,
    saved: readonly string[],
    met: SheetSaveConflict[],
    wrote: boolean,
  ): Promise<SheetSaveConflict[]> => {
    for (const conflict of met) await resolveConflict(conflict.sheetId, 'mine').catch(() => {})
    const done = new Set(saved)
    const parts: Record<string, number> = {}
    for (const [id, seq] of Object.entries(plan.save)) {
      // Written now, or unchanged since its last write (the stored records hold it).
      const unchanged =
        wrote &&
        !written.has(id) &&
        isLoaded(id) &&
        !unreadable.has(id) &&
        !conflicts.has(id) &&
        !dirtySheet(id)
      if (done.has(id) || unchanged) parts[id] = seq
    }
    const complete =
      wrote &&
      !setupDirty() &&
      !plan.load.length &&
      Object.keys(plan.save).every((id) => Object.hasOwn(parts, id))
    hooks.stored(parts, complete)
    return []
  }
  const flush = (): Promise<ProjectFlushResult> => {
    const next: Promise<ProjectFlushResult> = (flushing ?? Promise.resolve())
      .catch(() => undefined)
      .then(flushOnce)
      .finally(() => {
        if (flushing === next) flushing = null
      })
    flushing = next
    return next
  }
  const followStored = async (sheetIds: readonly string[]) => {
    await ready
    // Not loaded: read when it loads (known stored, so it is fetched).
    for (const id of sheetIds) if (!isRevisionSnapshotId(id)) stored.add(id)
    // Live: the room's operations carry other writers' records.
    if (live) return
    const clean = (id: string) =>
      isLoaded(id) &&
      !unreadable.has(id) &&
      !conflicts.has(id) &&
      !dirtySheet(id) &&
      (jobPins.get(id) ?? 0) === 0
    const ids = sheetIds.filter(clean)
    if (!ids.length) return
    const found = await storage.getRecords(projectId, ids)
    let took = false
    for (const id of ids) {
      const records = found.get(id)
      // Edited while reading, or already this revision: left as it is.
      if (!records || !clean(id) || records.revision === revisions.get(id)) continue
      const read = readSheetRecords(records)
      if (!read.ok) continue
      storedSetup.set(id, records.setupRevision)
      adopt(id, read.content, records.revision)
      // A sheet edited and saved in this tab is still in the history's document, which reads first.
      const doc = history.currentDocument
      if (doc.sheets[id]) {
        const { [id]: _, ...sheets } = doc.sheets
        history.applyExternal({ ...doc, sheets, revisionId: newPdfId() } as ProjectHistoryDocument)
      }
      took = true
    }
    if (took) changed()
  }
  const resolveConflict = async (sheetId: string, choice: 'mine' | 'theirs') => {
    const fromCloud = cloudConflicts.some((conflict) => conflict.sheetId === sheetId)
    if (!conflicts.has(sheetId) && !fromCloud) return
    if (choice === 'mine' && reviewerReason) throw new Error(reviewerReason)
    if (fromCloud) {
      await storage.resolveSheetConflict?.(projectId, sheetId, choice)
      cloudConflicts = cloudConflicts.filter((conflict) => conflict.sheetId !== sheetId)
      // This tab's copy stands, or the sheet is not open: nothing more to do here.
      if (!conflicts.has(sheetId) && (choice === 'mine' || !isLoaded(sheetId))) {
        changed()
        return
      }
    }
    const found = (await storage.getRecords(projectId, [sheetId])).get(sheetId)
    if (choice === 'mine') {
      conflicts.delete(sheetId)
      revisions.set(sheetId, found?.revision ?? null)
      dirtied()
      return
    }
    const read = found
      ? readSheetRecords(found)
      : { ok: true as const, content: emptySheetContent() }
    // Stored records this version cannot read: only "mine" stays offered.
    if (!read.ok) throw new Error(read.errors.join(' '))
    conflicts.delete(sheetId)
    adopt(sheetId, read.content, found?.revision ?? null)
    if (!found) stored.delete(sheetId)
    else stored.add(sheetId)
    // A new revision either way, so a view made before is stale and cannot write "mine" back.
    const doc = history.currentDocument
    const { [sheetId]: _, ...sheets } = doc.sheets
    history.applyExternal({ ...doc, sheets, revisionId: newPdfId() } as ProjectHistoryDocument)
    changed()
  }
  const resolveSetupConflict = (choice: 'mine' | 'theirs') => {
    if (!setupConflict) return
    setupConflict = false
    if (choice === 'theirs') {
      const read = input.setup.read()
      lastWrittenSetup = { setup: read.setup, setupRevision: read.setupRevision }
      highestSetupRevision = Math.max(highestSetupRevision, read.setupRevision)
      const doc = history.currentDocument
      history.applyExternal({
        ...doc,
        setup: read.setup,
        setupRevision: read.setupRevision,
      })
      revalidate()
    }
    dirtied()
  }

  const reloadSetup = () => {
    const read = input.setup.read()
    if (sameJson(read.setup, history.currentDocument.setup)) return
    if (jobs.size || setupDirty()) {
      setupConflict = true
      changed()
      return
    }
    lastWrittenSetup = { setup: read.setup, setupRevision: read.setupRevision }
    highestSetupRevision = Math.max(highestSetupRevision, read.setupRevision)
    history.applyExternal({
      ...history.currentDocument,
      setup: read.setup,
      setupRevision: read.setupRevision,
    })
    revalidate()
    changed()
  }

  // ── References ──
  const resolve = (ref: PageRef): ResolvedPage | null => {
    const reg = register()
    // A page of this store's views named by the view's document id (`documentId`, the tab's id:
    // what a page view or a panel holds) is that page of its own revision's sheet file.
    const viewPage = viewDocumentIds.has(ref.documentId) ? reg.page(ref.pageId) : undefined
    const named = viewPage
      ? resolvePageRef(
          { ...ref, documentId: viewPage.revision.documentId, sheetId: viewPage.sheet.id },
          reg.sheets,
          { pin: ref.sheetId === undefined },
        )
      : resolvePageRef(ref, reg.sheets)
    let page = reg.page(named.pageId)
    if (!page || page.revision.documentId !== named.documentId) return null
    // Page k of a spec section followed to another revision is page k of that revision's file.
    const asked = viewPage ?? reg.page(ref.pageId)
    const sectionPage = asked && asked.sheet === page.sheet ? asked.sectionPage : 0
    if (sectionPage && !page.sectionPage) page = sectionPageOf(reg, page, sectionPage) ?? page
    const current = reg.revisions(page.sheet.id).at(-1)!
    return {
      ref: page.sectionPage ? page.ref : pageRefOf(named.documentId, named.pageId, reg.sheets),
      documentId: named.documentId,
      pageId: page.ref.pageId,
      current: page.current,
      currentPageId: (sectionPageOf(reg, current, page.sectionPage) ?? current).ref.pageId,
    }
  }
  /** The sheet file a reference's page is drawn from (its revision's SHA-256) and its page in it. */
  const fileOf = (ref: PageRef): { sha: string; sourceIndex: number } | undefined => {
    const resolved = resolve(ref)
    const page = resolved ? register().page(resolved.pageId) : undefined
    return page?.revision.sha256
      ? { sha: page.revision.sha256, sourceIndex: page.sourceIndex }
      : undefined
  }
  const revisionsOf = (ref: PageRef): PageRevision[] => {
    const reg = register()
    const sheetId = sheetIdOf(ref)
    const sheet = sheetId ? reg.sheet(sheetId) : undefined
    if (!sheet) return []
    return reg.revisions(sheet.id).map((page) => {
      const issue = pageIssueOf(reg, page.revision)
      return {
        ref: page.ref,
        pageId: page.revision.pageId,
        label: `${sheet.number} ${revisionLabel(sheet, page.revisionIndex)}`,
        ...(issue ? { issue } : {}),
        current: page.current,
      }
    })
  }

  // ── Writing past the history: durable jobs, reindexing ──
  const readStored = async (
    sheetIds: readonly string[],
  ): Promise<Map<string, { content: ProjectSheetContent; revision: string }>> => {
    const out = new Map<string, { content: ProjectSheetContent; revision: string }>()
    const fetch: string[] = []
    for (const id of sheetIds) {
      const revision = revisions.get(id)
      const content = originals.get(id)?.content
      if (content && revision && !history.currentDocument.sheets[id] && !dirtySheet(id))
        out.set(id, { content, revision })
      else if (!storedKnown || stored.has(id)) fetch.push(id)
    }
    if (!fetch.length) return out
    const found = await storage.getRecords(projectId, fetch)
    for (const [id, records] of found) {
      storedSetup.set(id, records.setupRevision)
      const read = readSheetRecords(records)
      if (read.ok) out.set(id, { content: read.content, revision: records.revision })
    }
    return out
  }
  const writeSheets = async (
    writes: readonly { sheetId: string; content: ProjectSheetContent; baseRevision: string }[],
  ): Promise<Map<string, string>> => {
    const answers = new Map<string, string>()
    const setup = history.currentDocument.setup
    const ok: { sheetId: string; content: ProjectSheetContent; baseRevision: string }[] = []
    for (const write of writes) {
      const errors = sheetErrors(setup, write.sheetId, write.content)
      if (errors.length) answers.set(write.sheetId, errors[0])
      else ok.push(write)
    }
    if (!ok.length) return answers
    const summaryRevision = history.currentDocument.setupRevision
    const saved = await storage.saveRecords(projectId, {
      writes: ok.map((write) => ({
        sheetId: write.sheetId,
        baseRevision: write.baseRevision,
        records: {
          pdfSchemaVersion: PDF_SCHEMA_VERSION,
          setupRevision: write.content.setupRevision,
          markups: write.content.markups,
          groups: write.content.groups,
          calibrations: write.content.calibrations,
        },
        summary: {
          setupRevision: summaryRevision,
          data: summaryOf(setup, write.sheetId, write.content),
        },
      })),
    })
    const byId = new Map(ok.map((write) => [write.sheetId, write]))
    for (const answer of saved) {
      const write = byId.get(answer.sheetId)
      if (!write) continue
      if (answer.status !== 'saved' || !answer.revision) {
        answers.set(
          answer.sheetId,
          `Sheet ${register().sheet(answer.sheetId)?.number ?? answer.sheetId} changed elsewhere; it was not updated.`,
        )
        continue
      }
      answers.set(answer.sheetId, 'saved')
      stored.add(answer.sheetId)
      storedSetup.set(answer.sheetId, write.content.setupRevision)
      summaries.set(answer.sheetId, summaryOf(setup, answer.sheetId, write.content))
      if (originals.has(answer.sheetId) && !history.currentDocument.sheets[answer.sheetId])
        adopt(answer.sheetId, write.content, answer.revision)
      else revisions.set(answer.sheetId, answer.revision)
    }
    changed()
    return answers
  }
  const flushSetup = async (): Promise<boolean> => {
    if (!setupDirty()) return true
    const doc = history.currentDocument
    const revision = Math.max(doc.setupRevision, lastWrittenSetup.setupRevision)
    try {
      const answer = await input.setup.write(doc.setup, revision)
      if (answer !== 'saved') {
        setupConflict = true
        changed()
        return false
      }
      lastWrittenSetup = { setup: doc.setup, setupRevision: doc.setupRevision }
      highestSetupRevision = Math.max(highestSetupRevision, revision)
      return true
    } catch {
      return false
    }
  }
  // The journal: written one at a time, compare-and-swap on its own revision.
  let journalWrite: Promise<void> = Promise.resolve()
  const writeJournal = () => {
    const next = journalWrite.then(async () => {
      const jobs = journalJobs
      for (let attempt = 0; attempt < 2; attempt++) {
        if (!jobs.length && !journalRevision) return
        const answers = await storage.saveRecords(
          projectId,
          !jobs.length && journalRevision
            ? {
                writes: [],
                deletes: [{ sheetId: JOURNAL_SHEET_ID, baseRevision: journalRevision }],
              }
            : {
                writes: [
                  {
                    sheetId: JOURNAL_SHEET_ID,
                    baseRevision: journalRevision,
                    records: {
                      pdfSchemaVersion: PDF_SCHEMA_VERSION,
                      setupRevision: 0,
                      markups: [],
                      groups: [],
                      calibrations: [],
                    },
                    summary: { setupRevision: 0, data: journalData(jobs) },
                  },
                ],
              },
        )
        const answer = answers.find((item) => item.sheetId === JOURNAL_SHEET_ID)
        if (answer?.status === 'saved') {
          journalRevision = jobs.length ? answer.revision : null
          return
        }
        // Another tab wrote it: take its revision and write ours over it once.
        journalRevision = answer?.revision ?? null
      }
    })
    journalWrite = next.catch(() => undefined)
    return next
  }
  const putJournal = async (job: JournalJob) => {
    const at = journalJobs.findIndex((item) => item.id === job.id)
    journalJobs =
      at < 0 ? [...journalJobs, job] : journalJobs.map((item, i) => (i === at ? job : item))
    await writeJournal()
  }
  const pruneJournal = async () => {
    const next = journalJobs.flatMap((job): JournalJob[] => {
      if (job.kind === 'patch') return Object.keys(job.sheets).length ? [job] : []
      const remaining = job.remaining.filter(
        (id) => register().sheet(id) && (storedSetup.get(id) ?? -1) < job.setupRevision,
      )
      return remaining.length ? [{ ...job, remaining }] : []
    })
    if (sameJson(next, journalJobs)) return
    journalJobs = next
    await writeJournal()
  }
  const commitExternal = (
    states: ReadonlyMap<string, ExternalSheetState>,
    options?: CommitOptions,
  ) => {
    commitDocument(
      (draft) => {
        draft.external = { ...draft.external, ...Object.fromEntries(states) }
      },
      options,
      undefined,
    )
  }
  const applyEdited = (sheets: ReadonlyMap<string, ProjectSheetContent>) => {
    const doc = history.currentDocument
    const next = { ...doc.sheets }
    for (const [id, content] of sheets) next[id] = deepFreeze(content)
    history.applyExternal({ ...doc, sheets: next })
    live?.noteLocalChange()
    dirtied()
  }
  /** After Undo or Redo: the sheets whose external state moved get their patches written. */
  const followExternal = (before: ProjectHistoryDocument['external']) => {
    const after = history.currentDocument.external
    const moves = new Map<string, { patch: SheetPatch; side: 'before' | 'after' }[]>()
    for (const id of new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])) {
      if (before?.[id] === after?.[id]) continue
      const steps = externalTransition(before?.[id], after?.[id])
      if (steps?.length) moves.set(id, steps)
    }
    // A cascade undone before its loaded sheets were stored must not resume on the next open.
    const revision = history.currentDocument.setupRevision
    const kept = journalJobs.filter(
      (job) => job.kind !== 'cascade' || job.setupRevision <= revision,
    )
    if (kept.length !== journalJobs.length) {
      journalJobs = kept
      void writeJournal()
    }
    if (moves.size) startPatch(moves)
  }
  /** Starts a patch job (`core.patch`), kept until it ends so a register write waits for it. */
  const startPatch = (
    sheets: ReadonlyMap<string, readonly { patch: SheetPatch; side: 'before' | 'after' }[]>,
  ) => {
    const job = core.patch?.(sheets)
    if (!job) return
    const finished = job.finished.catch(() => undefined)
    patchJobs.add(finished)
    void finished.finally(() => patchJobs.delete(finished))
  }

  /** Sheets that have stored records but no readable index, not loaded nor busy. */
  const unindexed = (): string[] =>
    [...stored].filter(
      (id) =>
        register().sheet(id) &&
        !summaries.get(id) &&
        !isLoaded(id) &&
        !unreadable.has(id) &&
        !busy.has(id),
    )
  const reindex = (sheetIds?: readonly string[]): CascadeJob | null => {
    const running = new Set<string>()
    for (const job of indexJobs)
      for (const id of (job as { sheets?: string[] }).sheets ?? []) running.add(id)
    const targets = (sheetIds ?? unindexed()).filter(
      (id) => register().sheet(id) && !running.has(id) && !busy.has(id) && !unreadable.has(id),
    )
    if (!targets.length) return null
    let done = 0
    const job: CascadeJob & { sheets: string[] } = {
      id: newPdfId(),
      sheets: targets,
      progress: () => ({ done, total: targets.length }),
      finished: Promise.resolve(),
    }
    const run = async () => {
      for (let at = 0; at < targets.length; at += PROJECT_STORE.reindexBatch) {
        const batch = targets
          .slice(at, at + PROJECT_STORE.reindexBatch)
          .filter((id) => !busy.has(id) && !dirtySheet(id) && !history.currentDocument.sheets[id])
        const found = await readStored(batch)
        await writeSheets(
          [...found].map(([sheetId, { content, revision }]) => ({
            sheetId,
            content,
            baseRevision: revision,
          })),
        )
        done = Math.min(targets.length, at + PROJECT_STORE.reindexBatch)
        changed()
      }
    }
    indexJobs.add(job)
    ;(job as { finished: Promise<void> }).finished = run()
      .catch(() => undefined)
      .finally(() => {
        indexJobs.delete(job)
        changed()
      })
    return job
  }
  /**
   * The conditions whose stored measures a setup change made stale (what the geometry is measured
   * under: Perimeter from, the band); their unloaded sheets are reindexed in the background.
   */
  const measureInputs = (setup: ProjectSheetSetup) =>
    new Map(
      setup.records.measurementTypes.map((type) => [
        type.id,
        JSON.stringify([
          type.kind,
          // Perimeter from as `conditionSizes` reads it, without the sizes (fields now).
          type.perimeterReads ?? type.quantities.perimeterFrom ?? null,
          type.drawAs ?? null,
          type.thicknessMm ?? null,
          type.justification ?? null,
        ]),
      ]),
    )
  const reindexAfterSetup = (before: ProjectSheetSetup, after: ProjectSheetSetup) => {
    if (before === after || input.reindex === false) return
    const was = measureInputs(before)
    const changedTypes = new Set(
      [...measureInputs(after)].filter(([id, key]) => was.get(id) !== key).map(([id]) => id),
    )
    if (!changedTypes.size) return
    const sheets = new Set<string>()
    for (const row of index().rows())
      if (row.typeId && changedTypes.has(row.typeId) && !isLoaded(row.sheetId))
        sheets.add(row.sheetId)
    if (sheets.size) reindex([...sheets])
  }

  // ── The cascades ──
  const core: ProjectStoreCore = {
    projectId,
    history,
    register,
    index,
    contentOf,
    sheetsWithRecords,
    isLoaded,
    async loadPinned(sheetIds) {
      for (const id of sheetIds) jobPins.set(id, (jobPins.get(id) ?? 0) + 1)
      try {
        await load(sheetIds)
      } catch (error) {
        // Refused with its pins let go: the caller has nothing to release.
        core.release(sheetIds)
        throw error
      }
    },
    release(sheetIds) {
      for (const id of sheetIds) {
        const count = (jobPins.get(id) ?? 1) - 1
        if (count > 0) jobPins.set(id, count)
        else jobPins.delete(id)
      }
      evict()
    },
    sheetViewOf: (setup, sheetId, content) => sheetView(viewBase(setup), sheetId, content),
    sheetErrors,
    run,
    commitSheets,
    query,
    // A job's progress and end: also what a flush that waited for it may now write.
    changed: dirtied,
    jobs,
    busy,
    readStored,
    writeSheets,
    flushSetup,
    journal: { put: putJournal, prune: pruneJournal },
    commitExternal,
    applyEdited,
  }
  const cascades = projectCascades(core)
  /** A file now said to be missing, or no longer: the pages' notices follow. */
  const noteFile = (sha: string, missing: boolean) => {
    if (missing === unavailableFiles.has(sha)) return
    if (missing) unavailableFiles.add(sha)
    else unavailableFiles.delete(sha)
    redrawn()
  }
  /**
   * The cloud's heads were read, or the connection came back (`subscribeSheetsChanged`): the list
   * and summaries read again, what could not be had asked for again, a loaded sheet whose head moved
   * following it as it follows another writer in this page.
   */
  const sheetsChanged = async (moved: readonly string[]) => {
    await ready
    const wasKnown = storedKnown
    await readStoredList(false).catch(() => {})
    const again = new Set(unavailable)
    // Loaded as empty before the heads named it, and untouched since: read again.
    for (const id of stored) {
      const held = originals.get(id)
      if (held?.revision === null && !history.currentDocument.sheets[id] && !dirtySheet(id)) {
        originals.delete(id)
        lastWritten.delete(id)
        again.add(id)
      }
    }
    for (const [id, snapshot] of snapshots) if (snapshot === null) snapshots.delete(id)
    changed()
    if (again.size) await load([...again]).catch(() => {})
    // Open with unsaved edits: the stored copy follows the head all the same, so its next save meets
    // the usual conflict (PW14). A copy here not pushed yet stays, and the sheet sync flags it.
    const open = live ? [] : moved.filter((id) => isLoaded(id) && !unreadable.has(id))
    if (open.length) await storage.getRecords(projectId, open).catch(() => {})
    await followStored(moved).catch(() => {})
    for (const sha of [...unavailableFiles]) {
      const reader = await input.content.load?.(sha)
      noteFile(sha, !reader && !!storage.sheetFileProblem?.(projectId, sha))
      if (reader) contentArrived()
    }
    if (!wasKnown && storedKnown && input.reindex !== false) reindex()
  }
  /** Listening only while someone listens to the store: the storage outlives a closed tab. */
  let offSheetsChanged: (() => void) | null = null
  let offWatching: (() => void) | null = null
  const readCloudConflicts = async () => {
    const next = (await storage.sheetConflicts?.(projectId).catch(() => null)) ?? cloudConflicts
    const key = (list: readonly SheetCloudConflict[]) =>
      JSON.stringify(list.map(({ sheetId, keepable }) => [sheetId, keepable]))
    if (key(next) === key(cloudConflicts)) return
    cloudConflicts = next
    changed()
  }
  const followSheets = () => {
    if (listeners.size === 0) {
      offSheetsChanged?.()
      offSheetsChanged = null
      offWatching?.()
      offWatching = null
    } else if (!offSheetsChanged && storage.subscribeSheetsChanged) {
      const offWatch = storage.watchSheets?.(projectId)
      const offConflicts = storage.subscribeSheetConflicts?.((id) => {
        if (id === projectId) void readCloudConflicts()
      })
      offWatching = () => {
        offWatch?.()
        offConflicts?.()
      }
      void ready.then(readCloudConflicts)
      offSheetsChanged = storage.subscribeSheetsChanged((id, moved) => {
        if (id === projectId) void sheetsChanged(moved)
      })
      // Told before this? The list it could not read then may be there now.
      void ready.then(() => {
        if (!storedKnown) void sheetsChanged([])
      })
    }
  }
  afterReady = () => {
    // A closed tab's pending jobs resume; sheets without a readable index are reindexed.
    for (const job of journalJobs) core.resume?.(job)
    if (input.reindex !== false) reindex()
  }

  const sheetTree = (): SheetTreeNode[] => {
    const groups = new Map<SetDiscipline | null, SheetTreeNode['sheets'][number][]>()
    for (const page of register().current) {
      const discipline = page.sheet.discipline ?? null
      let list = groups.get(discipline)
      if (!list) groups.set(discipline, (list = []))
      list.push({
        sheetId: page.sheet.id,
        number: page.sheet.number,
        ...(page.sheet.title ? { title: page.sheet.title } : {}),
        ref: page.ref,
      })
    }
    return [...groups.entries()].map(([discipline, sheets]) => ({
      discipline,
      label: discipline ? SET_DISCIPLINE_LABELS[discipline] : 'Other',
      sheets,
    }))
  }

  const store: ProjectSheetStore = {
    mode: 'project',
    capabilities: PROJECT_STORE_CAPABILITIES,
    // The tab renames the project where the input lends it.
    tab: input.rename
      ? { ...PROJECT_STORE_TAB, rename: (name: string) => input.rename!(name) }
      : PROJECT_STORE_TAB,
    ready,
    get version() {
      return version
    },
    subscribe(listener) {
      listeners.add(listener)
      followSheets()
      return () => {
        const removed = listeners.delete(listener)
        followSheets()
        return removed
      }
    },
    get query() {
      return query()
    },
    queryOf,
    viewOf,
    applyView: (before, after, options) => commitView(before, after, options, false),
    run: (mutate, options) => run(mutate, options),
    followStored,
    contentOf(ref): PageContent | null {
      const file = fileOf(ref)
      if (!file) return null
      const reader = input.content.readerOf(file.sha)
      return reader ? { reader, sourceIndex: file.sourceIndex, fileKey: file.sha } : null
    },
    pageNotice(ref) {
      const problem = (() => {
        const file = fileOf(ref)
        return file ? (storage.sheetFileProblem?.(projectId, file.sha) ?? null) : null
      })()
      if (problem?.reason === 'not-uploaded')
        return PROJECT_VIEW_MESSAGES.notUploaded(problem.holder)
      if (problem) return PROJECT_VIEW_MESSAGES.fileNeedsConnection
      const sheetId = sheetIdOf(ref)
      return sheetId && unavailable.has(sheetId)
        ? PROJECT_VIEW_MESSAGES.recordsNeedConnection
        : null
    },
    unavailableSheets: () => [...unavailable],
    async openContent(ref) {
      const file = fileOf(ref)
      if (!file) return null
      const { sha, sourceIndex } = file
      const open = input.content.readerOf(sha)
      const reader = open ?? (await input.content.load?.(sha)) ?? null
      noteFile(sha, !reader && !!storage.sheetFileProblem?.(projectId, sha))
      // A sheet file opened here (the resolver may not tell `refreshPages`).
      if (reader && !open) contentArrived()
      return reader ? { reader, sourceIndex, fileKey: sha } : null
    },
    // A page's sheet file from the project's storage.
    pageFileOf(ref) {
      const file = fileOf(ref)
      if (!file) return null
      const { sha, sourceIndex } = file
      return {
        assetId: sha,
        sourceIndex,
        async bytes() {
          const blob = await storage.getSheetFile(projectId, sha)
          return blob ? new Uint8Array(await blob.arrayBuffer()) : null
        },
      }
    },
    onContent(listener) {
      contentListeners.add(listener)
      return () => void contentListeners.delete(listener)
    },
    createdMarkups(markupIds) {
      if (!markupIds.length) return []
      const created = historyCreated()
      return created.size ? markupIds.filter((id) => created.has(id)) : []
    },
    resolve,
    refOf(pageId) {
      const page = register().page(pageId)
      if (page?.sectionPage) return page.ref
      return page ? pageRefOf(page.revision.documentId, pageId, register().sheets) : null
    },
    revisionsOf,
    sheetRevisions(ref) {
      const sheetId = sheetIdOf(ref)
      return sheetId ? sheetRevisionPages(register(), sheetId, pageInfo) : []
    },
    cascades,

    // ── SG-1: the drawing index through the store (each sheet's own file, never the view) ──
    ...projectStoreIndexing({ register, pageInfo, resolve }),

    async readPageSizes(refs, scroll) {
      const read = input.pageInfo.readPageInfo
      const reg = register()
      const pages = refs
        ? refs.flatMap((ref) => {
            const sheetId = sheetIdOf(ref)
            return sheetId ? reg.revisions(sheetId) : []
          })
        : scrollPages(reg, scroll ?? filter)
      if (!read) return
      // A spec section's file is read for its page count too (its pages after the first).
      const countOf = (sha: string) => input.pageInfo.pageCount?.(sha) ?? null
      const counted = !!input.pageInfo.pageCount
      // Each page's own size in its file (its pages may differ); a spec section's pages after the
      // first once its count is known.
      const missing = () => {
        const out = new Map<string, { sha: string; at: number }>()
        for (const page of pages) {
          const sha = page.revision.sha256
          if (!sha) continue
          const spec = page.sheet.kind === 'spec' && !page.sectionPage
          const count = spec ? countOf(sha) : null
          const last = count === null ? page.sourceIndex : Math.max(page.sourceIndex, count - 1)
          for (let at = page.sourceIndex; at <= last; at++)
            if (!input.pageInfo.pageInfo(sha, at) || (spec && counted && count === null))
              out.set(`${sha}#${at}`, { sha, at })
        }
        return [...out.values()]
      }
      let changed = false
      // Twice: a spec section's count, read with its first page, names its other pages.
      for (let round = 0; round < 2; round++) {
        const wanted = missing()
        if (!wanted.length) break
        for (let start = 0; start < wanted.length; start += PROJECT_STORE.sizeReads) {
          const batch = wanted.slice(start, start + PROJECT_STORE.sizeReads)
          const before = batch.map(({ sha, at }) => ({
            sized: !!input.pageInfo.pageInfo(sha, at),
            count: countOf(sha),
          }))
          const found = await Promise.all(
            batch.map(({ sha, at }) => read(sha, at).catch(() => null)),
          )
          if (
            batch.some(
              ({ sha }, i) => (found[i] && !before[i]!.sized) || countOf(sha) !== before[i]!.count,
            )
          )
            changed = true
        }
      }
      // A newly known size replaces the stand-in in the view's page entries; a newly known page
      // count makes the query again (`redrawn` sees both).
      if (changed) redrawn()
    },
    about(scroll) {
      const reg = register()
      const total = reg.sheets.length
      const shown = scrollPages(reg, scroll ?? filter).length
      return [
        { title: 'Project', label: 'Project name', value: reg.project.name.trim() || 'Project' },
        {
          title: 'Sheets',
          label: 'Sheet count',
          value: shown === total ? String(total) : `${total} (${shown} shown)`,
        },
        {
          title: 'Stored',
          label: 'Storage',
          value: PROJECT_STORAGE_TEXT[storage.available],
          description: 'Where the project’s sheet files and records are kept.',
        },
      ]
    },
    // The project the store's sheets are, as `query.scope.projectId` names it.
    projectId: () => projectId,

    // ── SG-13: what a commit would refuse (Auto-setup's partial Apply, L2) ──
    checkView,
    preview,

    // ── SG-14: the register the read tools name sheets by, from the loaded project ──
    register: () => storeRegister(projectNow(), projectId),

    // ── SG-17: a page as a document of its sheet file (Snapshot, L5); Export (L4) ──
    pageDocumentOf: (ref) => projectPageDocument(store, ref, input.pageInfo.pageCount),
    exportPdf: (request) =>
      projectStoreExport(
        {
          store,
          project: input.project,
          async sheetFile(sha256) {
            const blob = await storage.getSheetFile(projectId, sha256)
            return blob ? new Uint8Array(await blob.arrayBuffer()) : null
          },
        },
        request,
      ),
    // ── SG-16: edits on sheets not loaded load them first (L9) ──
    ensureLoaded: (refs) => (refs.length ? load(refs) : Promise.resolve()),
    unloadedReach,
    refresh: () => changed(),
    refreshPages() {
      for (const [key, view] of views) redrawnViews.set(key, view)
      redrawn()
      // A sheet file or member PDF opened (or sizes read): caches over the content read again.
      contentArrived()
    },
    setScroll(next) {
      // Views are cached by their filter and the whole-project queries never read it, so a new
      // default drops no cache: only listeners of views made without a filter hear it. The default
      // is the current set (what follows the store's default keeps the current set): a set as
      // issued stays the tab's own (read-only) scroll.
      const { asOfIssueId: _asOf, ...current } = next
      if (JSON.stringify(current) === JSON.stringify(filter)) return
      filter = { ...current }
      version++
      for (const listener of [...listeners]) listener()
    },
    scroll: (scroll) => scrollPages(register(), scroll ?? filter).map((page) => page.ref),
    sheetTree,
    load,
    isLoaded: (sheetId) => isLoaded(sheetId) && !unreadable.has(sheetId),
    sheetsWithRecords,
    unreadable: () => [...unreadable].map(([sheetId, errors]) => ({ sheetId, errors })),
    get canUndo() {
      return !jobs.size && history.canUndo
    },
    get canRedo() {
      return !jobs.size && history.canRedo
    },
    undo: () => move('undo'),
    redo: () => move('redo'),
    get historyRefusal() {
      return historyRefusal
    },
    registerState: () => {
      syncRegister()
      return history.currentDocument.register
    },
    commitRegisterStep,
    onRegisterStep(listener) {
      registerListeners.add(listener)
      return () => void registerListeners.delete(listener)
    },
    get registerConflict() {
      syncRegister()
      return registerConflict
    },
    resolveRegisterConflict,
    dirty: () => ({ sheets: dirtySheets(), setup: setupDirty(), register: registerDirty() }),
    flush,
    conflicts: () => [
      // A Reviewer's copy would replace others' work on the sheet: theirs is the only way out.
      ...[...conflicts.values()].map((conflict) =>
        reviewerReason ? { ...conflict, cannotKeep: true as const } : conflict,
      ),
      ...cloudConflicts
        .filter(({ sheetId }) => !conflicts.has(sheetId))
        .map(
          ({ sheetId, localRevision, keepable }): SheetSaveConflict => ({
            sheetId,
            number: register().sheet(sheetId)?.number ?? sheetId,
            revision: localRevision,
            ...(!keepable && { cannotKeep: true as const }),
          }),
        ),
    ],
    resolveConflict,
    resolveSetupConflict,
    reloadSetup,
    get setupConflict() {
      return setupConflict
    },
    jobs: () => [...jobs],
    pendingJobs: () => journalJobs,
    reindex,
    indexJobs: () => [...indexJobs],
    setViewOnly(reason) {
      if ((reason || null) === history.viewOnly) return
      history.setViewOnly(reason)
      redrawn()
    },
    viewOnly: () => history.viewOnly,
    setReviewer(reason) {
      if (reason === reviewerReason) return
      reviewerReason = reason
      history.setEditGate(
        reason
          ? (before, after) =>
              projectSheetsReviewerRefusal(
                before,
                after,
                (id) => originals.get(id)?.content,
                reason,
              )
          : null,
      )
    },
    attachLive(start) {
      if (live) return null
      const held = new Map<string, ProjectSheetContent>()
      for (const [id, sheet] of originals) if (!unreadable.has(id)) held.set(id, sheet.content)
      const hooks = start(history, held)
      if (!hooks) return null
      live = hooks
      return {
        // Another tab's edit can make a sheet dirty: the saver's autosave stores it.
        changed: () => {
          if (live === hooks) dirtied()
        },
        detach: () => {
          if (live === hooks) live = null
        },
      }
    },
  }
  return store
}

const registers = new WeakMap<object, SheetStoreRegister | null>()

/** `SheetStore.register` of `project`: one object per project document read. */
function storeRegister(
  project: { readonly sheets?: SheetStoreRegister['sheets'] },
  projectId: string,
): SheetStoreRegister | null {
  if (registers.has(project)) return registers.get(project) ?? null
  const sheets = project.sheets ?? []
  const register = sheets.length ? { projectId, sheets } : null
  registers.set(project, register)
  return register
}

/** The sheet of a register page's number, for messages. */
export const sheetLabel = (sheet: Pick<ProjectSheet, 'number' | 'title'>): string =>
  sheet.title ? `${sheet.number} ${sheet.title}` : sheet.number

/** What a scoped store's calls default to (`scopedProjectStore`): one Sheets tab's view. */
export interface ProjectStoreScope {
  /** The tab's scroll filter now (with its hidden sheets left out). */
  scroll(): ProjectScrollFilter
  /** The document id the tab's views carry (its tab id). */
  documentId: string
  /**
   * False for a further Sheets tab: its tab renames nothing, as only the first renames the project.
   * Absent: the store's own tab.
   */
  renames?: boolean
}

/**
 * `store` as one Sheets tab sees it: the same store (records, history, saving, `version`,
 * `subscribe`), but `viewOf`, `scroll`, `readPageSizes`, `about`, `run` and `exportPdf` default to
 * the tab's scroll filter and its views carry the tab's id, so code handed a tab's store
 * (`SheetStores.storeFor`) reads that tab's pages without knowing there are others. An argument
 * passed explicitly wins.
 */
export function scopedProjectStore(
  store: ProjectSheetStore,
  scope: ProjectStoreScope,
): ProjectSheetStore {
  const own: Partial<ProjectSheetStore> = {
    viewOf: (pageRefs, scroll, documentId) =>
      store.viewOf(pageRefs, scroll ?? scope.scroll(), documentId ?? scope.documentId),
    scroll: (filter) => store.scroll(filter ?? scope.scroll()),
    readPageSizes: (refs, scroll) => store.readPageSizes(refs, scroll ?? scope.scroll()),
    about: (scroll) => store.about?.(scroll ?? scope.scroll()) ?? [],
    run: (mutate, options) =>
      store.run(mutate, {
        ...options,
        scroll: options?.scroll ?? scope.scroll(),
        viewDocumentId: options?.viewDocumentId ?? scope.documentId,
      }),
    unloadedReach: (mutate, options) =>
      store.unloadedReach(mutate, {
        scroll: options?.scroll ?? scope.scroll(),
        viewDocumentId: options?.viewDocumentId ?? scope.documentId,
      }),
    exportPdf: (request) =>
      store.exportPdf(
        request.pageIds
          ? request
          : { ...request, pageIds: own.viewOf!().pages.map((page) => page.id) },
      ),
    ...(scope.renames === false && { tab: { ...store.tab, rename: null } }),
  }
  return new Proxy(store, {
    get(target, key) {
      if (Object.hasOwn(own, key)) return own[key as keyof ProjectSheetStore]
      return Reflect.get(target, key, target)
    },
  })
}
