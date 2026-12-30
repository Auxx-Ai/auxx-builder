/**
 * The PDF app's side of Sets (PDF-5 plan; P5-l): the app's `PdfSetSession`, the Set panel at the
 * top of the left panel, the Sets menu's handlers and state, and the set dialogs: the Sets dialog,
 * Add to set…, Export set… and Locate file…. Kept out of `pdf-app.tsx`, which mounts what this
 * returns. With text in the panel's search field, the search across the set (P5-m,
 * `PdfSetSearchSection`) shows under the Set panel.
 *
 * Opening a sheet goes through the app's `showPlace` (the links' way of opening a document's tab
 * at a page); on desktop a member found as a file is opened through `documentFiles` first, and
 * Locate file… asks the system's file picker (`locateFile`); on the web it is a library picker.
 *
 * Set-wide commands (P5-o, S5): `openMembers` opens the members found in the background and
 * `scope` lists them as open documents (Batch Link's and Slip sheet's set scope); Export set…
 * writes every member into a folder (desktop) or one `.zip` (web).
 *
 * Designs in the set (set schema 2): Add designs… picks designs of the library, and opening one
 * goes to the design app with the set noted as its context. The session is lent to the set tools
 * (`lendActiveSetSession`), so the agent's edits of the shown set go through it.
 *
 * A document's set (document sets plan): the set shown is the tab's current set
 * (`src/shell/document-set.ts`, D8), restored from it (else the most recent set) on start. When the
 * active PDF changes, or the app is shown again, the shell's rule picks the set to show with it
 * (D6, D2, D9) and the panel switches quietly: no toast, the left panel as it is, no other member
 * opened. Every member opened from the panel (a PDF, a design, an estimate, the next sheet) notes
 * the set it was opened from (`noteOpenedFromSet`, rule 1). The Sets menu puts the active PDF into
 * a set (Add to set…) or takes it out (Remove from this set) without a set open.
 *
 * The Sets dialog: Sets… (⇧⌘E) opens it on the shown set, the panel's Manage set… on the panel's
 * set. Its edits go through the shared `SetEditor`, which edits the shown set through the session
 * (the panel shows them at once). Open set shows the chosen set as the route's `/project/$id` does.
 * Export set…, Slip sheet… and Locate file… act on the shown set, so for another set they show it
 * first; From disk… imports files as File › Open does and adds them as one step.
 */
import {
  type ComponentProps,
  type ComponentType,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { type PdfPageStore, usePdfCurrentPage } from '../workspace/page-store'
import { useCloudDocumentsHost } from '../../platform/platform-context'
import type { ProjectContaining } from '../../persistence/library-store'
import { toast } from '../../ui/components/sonner'
import type { PdfReader } from '../../integrations/pdf'
import type { PageContent } from '../store/types'
import { browserExportImageEditor } from '../export'
import { browserFontSource } from '../../integrations/pdf/fonts'
import type { DocumentFileHost, FileHost, LibraryStore } from '../../platform/platform'
import type { PdfLinkPlace } from '../links/use-pdf-links'
import { hitPoint, type TextHit } from '../panel/panel-model'
import type { DrawingPhase } from '../../guides/phase'
import { PdfSetPanel } from '../panel/set-panel'
import { splitFromText } from '../volume-split/apply'
import { volumeNameOf } from '../volume-split/run'
import { PdfSetProjectNotes } from '../panel/set-project-notes'
import { PdfSetEdgeRules } from '../panel/set-edge-rules'
import { PdfSetSearchSection } from '../panel/set-search-section'
import { PDF_EXTENSION, PDF_MIME, type PdfSession } from '../session/pdf-session'
import type { LibraryPickerItem } from '../../ui/library-document-picker'
import { useQuietState } from '../../ui/lib/quiet-state'
import { SetsDialog } from '../../ui/sets-dialog'
import { pdfAuthorStore } from '../settings/author'
import { exportSetFiles, saveExportedSet } from '../project/export-set'
import { addSetMembers, setMemberFor } from '../project/model'
import { PdfExportSetDialog } from '../project/export-set-dialog'
import { setSheetStepAvailable, type SetSheetMember } from '../project/order'
import type { PdfSetMemberView } from '../project/session'
import { openSetMembers, setScopeDocuments } from '../project/set-scope'
import { currentRevisionDocument } from '../project/register'
import { PdfSetPickerDialog } from '../project/set-dialogs'
import { PdfSetContext, usePdfSetSession, usePdfSetState } from '../project/use-pdf-set'
import { ProjectTakeoffSync } from '../project/takeoff-sync'
import { lendActiveSetSession, type SetEditOutcome, sharedSetEditor } from '../project/set-editor'
import type { ProjectDocument, ProjectMemberKind } from '../../persistence/project-document'
import {
  createProjectInLibrary,
  removeSetMembers,
  setMemberOf,
} from '../../persistence/set-members'
import type { LibraryFolder } from '../../persistence/library-entry'
import type { SetPickerEntry } from '../../ui/set-picker-dialog'
import { useAppShown } from '../../shell/app-visibility'
import { requestProjectDialog } from '../../shell/project-dialog-request'
import { requestProjectOpen } from '../../shell/project-open-request'
import { announcePdfIntake } from '../../shell/pdf-intake'
import { clearProjectLeft } from '../../shell/project-routes'
import {
  currentSet,
  type DocumentSetEntry,
  noteOpenedFromSet,
  projectReferences,
  projectToShow,
  recentSets,
  setCurrentSet,
} from '../../shell/document-set'
import { AddToSetDialog } from '../../ui/add-to-set-dialog'
import { createFileInSaveInFolder } from '../../ui/save-in-row'
import type { PdfActionState, PdfActionRuntime } from './actions'

export interface PdfAppSetOptions {
  session: PdfSession | null
  library: LibraryStore
  files: FileHost
  documentFiles?: DocumentFileHost
  /** The active tab's document and page, and the page's place in it. */
  activeId: string | null
  /**
   * The active board tab's board: the set shown follows it, not the PDF behind it (`activeId`), and
   * a board in no project shows no set. Absent or null: a PDF tab.
   */
  activeBoardId?: string | null
  activePageId: string | null
  /** Live page and position for commands that can run between workspace renders. */
  currentPage?(): { pageId: string | null; pageIndex: number | null }
  /** Index of a current page, independent of the last app render. */
  pageIndexOf?(pageId: string): number | null
  /** Presentation-local page projection for the Set panel's current-sheet highlight. */
  pageStore?: PdfPageStore
  presentationId?: string | null
  pageIndex: number | null
  pageCount: number
  /** The documents shown in tabs. */
  shownIds: readonly string[]
  /** Readers of the open documents. */
  readerOf(documentId: string): PdfReader | null
  /**
   * What a page of an open document is drawn from (Seam 2; the sheet stores' `pageContentOf`): the
   * Set panel's thumbnails. Absent: `readerOf` at the page's index.
   */
  contentOf?(documentId: string, pageId: string): PageContent | null
  /** Opens a document's tab (or activates it). */
  openDocument(documentId: string): void
  /** Shows a project's overview: a project with no member on this device has no tab to open. */
  openProjectOverview?(projectId: string): void
  /** Opens a document's tab at a page (`usePdfLinks`' `show`). */
  showPlace(place: PdfLinkPlace): void
  /** Desktop: opens a file as Open file does, then shows `place` (the links' `openPath`). */
  openPath?: (path: string, place: PdfLinkPlace | null) => void
  /** Desktop: Locate file… with the system's picker (the links' `locate`). */
  locateFile?: (fileName: string) => Promise<{ id: string; name: string } | null>
  /** Opens a design of the library in the design app; absent: designs open from no set. */
  openDesign?: (designId: string) => void
  /** Opens an estimate of the library in the Estimator; absent: estimates are listed only. */
  openEstimate?: (estimateId: string) => void
  /** Opens a detail board (set schema 8) as a tab of the PDF app. */
  openBoard?: (boardId: string) => void
  /**
   * Sets › Slip sheet… (`rt.document.slipSheet`): the Sets dialog's Slip sheet… runs it once the
   * chosen set is shown; absent: not offered there.
   */
  slipSheet?: () => void
  /** Shows the left panel (opening a set shows its Set panel). */
  showLeftPanel(): void
  refused(message: string): void
  /** The route's request to show a set (`/project/$id`), a new object per request. */
  setRequest?: { id: string } | null
  /** The route names a PDF (`/pdf/$id`): no set is restored on start, the rule chooses. */
  documentRequested?: boolean
  /** The left panel's search field: searched across the set too (P5-m). */
  query?: string
  /** Shows a page of the active tab, at a point (a search hit). */
  goToPage?: (pageId: string, pointMm?: { x: number; y: number }) => void
  /**
   * The project an open document's sheet store holds (`SheetStore.projectId`): a project's Sheets
   * tab is that project's own view, not a member. Absent or null: none (a single PDF).
   */
  projectIdOf?(documentId: string): string | null
  /** The active tab's page at `index` (Previous and Next sheet on a project's own view). */
  pageIdAt?(index: number): string | null
}

/** The same sets, in the same order, under the same names. */
const sameSets = (a: readonly DocumentSetEntry[], b: readonly DocumentSetEntry[]) =>
  a.length === b.length &&
  a.every(
    (set, index) =>
      set.id === b[index].id && set.name === b[index].name && set.reference === b[index].reference,
  )

/** A split file's source, for the Inspector (`splitFromOf`). */
export interface PdfSplitFrom {
  /** The source volume's document. */
  sourceId: string
  /** "Vol 2 (pages 4–61)". */
  text: string
  /** The source is still a member of the set (it can be opened). */
  found: boolean
}

/** The phase of a member of the active set, for the Inspector (`phaseOf`). */
export interface PdfSetPhase {
  setName: string
  phase?: DrawingPhase
  own?: DrawingPhase
}

/** The member the set is chosen for: the active board on a board tab, else the active PDF (BW11). */
/**
 * The sets listing `documentId`; a project's sheets tab is no member of any set but is its
 * project's own: `projectId`, its store's project, is its set, so the Project menu (Bring in
 * issue…, Drawing register…, What changed) works on the sheets tab.
 */
export async function setsContaining(
  library: Pick<LibraryStore, 'projectsContaining' | 'listProjects'>,
  documentId: string,
  projectId: string | null = null,
): Promise<ProjectContaining[]> {
  if (!projectId) return library.projectsContaining(documentId)
  const projects = await library.listProjects().catch(() => [])
  return projects.filter((entry) => entry.id === projectId)
}

/**
 * Previous and Next sheet on a project's own view: its sheets are the tab's pages, so a step is to
 * the page before or after, none past the first or the last.
 */
export const ownViewSteps = (
  from: { pageIndex: number; pageCount: number } | null,
): { previousSheet: boolean; nextSheet: boolean } => ({
  previousSheet: !!from && from.pageIndex > 0,
  nextSheet: !!from && from.pageIndex < from.pageCount - 1,
})

/** Capture the page once when a sheet navigation command runs. */
export function currentSetPage(
  options: Pick<PdfAppSetOptions, 'currentPage' | 'activePageId' | 'pageIndex'>,
): { pageId: string | null; pageIndex: number | null } {
  return options.currentPage?.() ?? { pageId: options.activePageId, pageIndex: options.pageIndex }
}

/** Sheet stepping for either a project's own tab or an ordinary PDF member of a set. */
export function setNavigationAt(input: {
  ownView: boolean
  memberActive: boolean
  documentId: string | null
  pageIndex: number | null
  pageCount: number
  members: readonly SetSheetMember[]
}): { previousSheet: boolean; nextSheet: boolean } {
  const { ownView, memberActive, documentId, pageIndex, pageCount, members } = input
  const from =
    memberActive && documentId && pageIndex !== null ? { documentId, pageIndex, pageCount } : null
  if (ownView) return ownViewSteps(from)
  return {
    previousSheet: !!from && setSheetStepAvailable(members, from, -1),
    nextSheet: !!from && setSheetStepAvailable(members, from, 1),
  }
}

/** Isolate page-driven navigation consumers from the large PDF app component. */
export function SetNavigationScope({
  pageStore,
  presentationId,
  read,
  children,
}: {
  pageStore: PdfPageStore
  presentationId: string | null
  read: (pageId: string | null) => PdfActionState['set']
  children: (state: PdfActionState['set']) => ReactNode
}) {
  const pageId = usePdfCurrentPage(pageStore, presentationId)
  return children(read(pageId))
}

/** A Set panel updates its page highlight independently of the app's workspace render. */
const NO_PAGE_STORE: PdfPageStore = {
  getPage: () => null,
  getPresentation: () => undefined,
  subscribe: () => () => {},
  publish: () => {},
}
function CurrentPageSetPanel({
  pageStore,
  presentationId,
  ...props
}: ComponentProps<typeof PdfSetPanel> & {
  pageStore?: PdfPageStore
  presentationId?: string | null
}) {
  const pageId = usePdfCurrentPage(pageStore ?? NO_PAGE_STORE, presentationId ?? null)
  return (
    <PdfSetPanel
      {...props}
      activePageId={pageStore && presentationId ? pageId : props.activePageId}
    />
  )
}

export const memberIdOf = (options: Pick<PdfAppSetOptions, 'activeId' | 'activeBoardId'>) =>
  options.activeBoardId ?? options.activeId

/**
 * The set the Set panel shows (BW11): the set read, but on a board tab only when it lists the board
 * (a board in no project shows no set). The set stays read for the PDF tabs (BW12).
 */
export function shownSetFor<T extends { members: readonly { documentId: string }[] }>(
  set: T | null,
  activeBoardId: string | null | undefined,
): T | null {
  if (!set || !activeBoardId) return set
  return set.members.some((member) => member.documentId === activeBoardId) ? set : null
}

export function usePdfAppSet(options: PdfAppSetOptions) {
  const { session: pdf, library, documentFiles, activeId } = options
  const memberId = memberIdOf(options)
  // The project whose own view the member is (a project's Sheets tab), from its store.
  const ownProject = (memberId && options.projectIdOf?.(memberId)) || null
  const latest = useRef(options)
  latest.current = options
  const setSession = usePdfSetSession({
    library,
    openDocument: (id) => latest.current.session?.get(id)?.document ?? null,
    assetBytes: (assetId) => latest.current.session?.assetBytes(assetId) ?? Promise.resolve(null),
    // Thumbnails of members not open read the PDF session's readers, shared with their tabs.
    sharedReader: (document) =>
      latest.current.session?.sharedReader(document, 'set-thumbnails') ?? null,
    ...(documentFiles && {
      files: {
        filePathOf: (id) => documentFiles.status(id).file?.path ?? null,
        recentFiles: () => documentFiles.recentFiles(),
        save: (id) => documentFiles.save(id),
        subscribe: (listener) => documentFiles.subscribe(listener),
      },
    }),
  })
  const state = usePdfSetState(setSession)!
  useEffect(() => lendActiveSetSession(setSession), [setSession])
  // The project's takeoff setup in its member PDFs: synced when the project changes and on every
  // render (the open documents may have changed).
  const [takeoffSync] = useState(
    () =>
      new ProjectTakeoffSync(
        () => latest.current.session,
        setSession,
        (message) => latest.current.refused(message),
        async (label, change, step) => {
          const id = setSession.getState().set?.documentId
          if (!id) return 'Open a project first.'
          const done = await sharedSetEditor(library).edit(id, label, change, step ?? {})
          setHistoryVersion((version) => version + 1)
          return done.ok ? null : done.reason
        },
        async (label, redo) => {
          const id = setSession.getState().set?.documentId
          if (!id || sharedSetEditor(library).nextStep(id, redo) !== label) return null
          const done = await sharedSetEditor(library).undo(id, redo)
          setHistoryVersion((version) => version + 1)
          return done.ok ? null : done.reason
        },
      ),
  )
  useEffect(() => takeoffSync.attach(), [takeoffSync])
  useEffect(() => setSession.subscribe(() => takeoffSync.sync()), [setSession, takeoffSync])
  useEffect(() => takeoffSync.sync())
  // The takeoff guide edits of the Set panel (phase, guide adjustments) are steps of the set's own
  // history, as the checklist's, the agent's set edits and Set-linked form values: the Set panel's
  // ⋯ menu undoes and redoes them (and `undo { scope: "project" }`).
  const setEditor = sharedSetEditor(library)
  const [, setHistoryVersion] = useState(0)
  const setStep = (outcome: Promise<SetEditOutcome>) =>
    void outcome.then((done) => {
      if (!done.ok) latest.current.refused(done.reason)
      setHistoryVersion((version) => version + 1)
    })
  const stepEdit = (label: string, change: (set: ProjectDocument) => ProjectDocument) => {
    const id = setSession.getState().set?.documentId
    if (id) setStep(setEditor.edit(id, label, change))
  }
  const setId = state.set?.documentId ?? null
  const setHistory = setId
    ? {
        undoLabel: setEditor.nextStep(setId),
        redoLabel: setEditor.nextStep(setId, true),
        undo: () => setStep(setEditor.undo(setId)),
        redo: () => setStep(setEditor.undo(setId, true)),
      }
    : undefined
  // Add to set… of the Sets menu: the active PDF and the library's folders for the picker.
  const [addActive, setAddActive] = useState<{
    id: string
    name: string
    folders: readonly LibraryFolder[]
  } | null>(null)
  // Locate file… on the web: the member whose PDF is picked from the library.
  const [picker, setPicker] = useState<PdfSetMemberView | null>(null)
  const [entries, setEntries] = useState<SetPickerEntry[] | null>(null)
  const [pickerFolders, setPickerFolders] = useState<readonly LibraryFolder[]>([])
  // The Sets dialog: open, on `initialSetId` (Manage set…) or the shown set.
  const [setsDialog, setSetsDialog] = useState<{ initialSetId: string | null } | null>(null)
  const [exportOpen, setExportOpen] = useState(false)
  // People and roles of a cloud project (the cloud's dialog, when there is a cloud).
  const cloudDocuments = useCloudDocumentsHost()
  const [peopleOpen, setPeopleOpen] = useState(false)
  const ProjectPeople = cloudDocuments?.ProjectPeople as
    | ComponentType<{ libraryId: string; onClose: () => void }>
    | undefined

  /** The set last asked to be shown, while the session reads it. */
  const requested = useRef<string | null>(null)
  /** Opens set `id` in the session (the tab's current set once read). */
  const openSet = (id: string) => {
    requested.current = id
    return setSession.open(id)
  }
  /** The set the panel shows, or is reading. */
  const shownSetId = () => {
    const now = setSession.getState()
    return now.set?.documentId ?? (now.loading ? requested.current : null)
  }

  /** Shows the set `id` in the Set panel; `firstMember`: opens its first member when no tab is. */
  const showSet = async (id: string, firstMember = false) => {
    latest.current.showLeftPanel()
    if (!(await openSet(id))) {
      latest.current.refused(setSession.getState().error ?? 'The project could not be opened.')
      return
    }
    if (firstMember && !latest.current.shownIds.length) {
      const first = setSession.getState().members.find((view) => view.documentId)
      if (first?.documentId) latest.current.openDocument(first.documentId)
      // A workspace project on a second device: its PDFs are not here yet, and its overview is.
      else latest.current.openProjectOverview?.(id)
    }
  }

  // The active PDF's sets, read for the document they belong to (the Also in line, the Sets menu).
  const [documentSets, setDocumentSets] = useQuietState<{
    documentId: string
    sets: readonly DocumentSetEntry[]
  } | null>(null)
  // The document the rule last ran for (null: run again, the app was hidden): once per change.
  const ruleRanFor = useRef<string | null>(null)

  // The route's set (`/project/$id`, rule 1: the set itself is opened), else the tab's current set,
  // else the set shown most recently in this browser (D8). A PDF named by the route leaves the
  // choice to the rule: a PDF in no set opens with none.
  const restored = useRef(false)
  /** Until the rule first runs for a PDF: the set restored on start (stands for no PDF), if any. */
  const starting = useRef<{ restored: string | null } | null>({ restored: null })
  useEffect(() => {
    if (options.setRequest) {
      restored.current = true
      starting.current = null
      // The route's set stands for the PDF active now; the rule runs again when another is.
      ruleRanFor.current = `${memberIdOf(latest.current) ?? ''}\u0000${ownProject ?? ''}`
      void showSet(options.setRequest.id)
      return
    }
    if (restored.current) return
    restored.current = true
    if (options.documentRequested) return
    const remembered = currentSet() ?? recentSets()[0]
    if (remembered) {
      if (starting.current) starting.current.restored = remembered
      void openSet(remembered)
    }
  }, [options.setRequest])

  // A document's set: when the active PDF changes, or the app is shown again after another app
  // changed the tab's current set, the shell's rule says which set to show with it, switched
  // quietly. Its sets are read again when the shown set changes (a member added or removed);
  // `projectsContaining` reads the one parsed library, not every set.
  const appShown = useAppShown()
  const shownRevision = state.set?.revisionId ?? null
  // A set archived, unarchived, renamed or trashed (the Sets dialog, the library, another tab)
  // changes Also in and Add to set…: the sets are read again on every library change, this page's
  // writes included; the rule runs only for a new active PDF (`ruleRanFor`).
  // The read follows the change without a render of the app: a save is one, and most are not sets'.
  useEffect(() => {
    if (!appShown) return
    let live = true
    let asked = 0
    const read = () => {
      const mine = ++asked
      // The tab's store may open after the tab: its project known then runs the rule again.
      const key = `${memberId ?? ''}\u0000${ownProject ?? ''}`
      const runRule = ruleRanFor.current !== key
      if (!memberId) {
        ruleRanFor.current = key
        setDocumentSets(null)
        // The route's PDF is still opening: the rule chooses once it is active.
        if (starting.current && latest.current.documentRequested) return
        // No PDF: the panel follows the tab's current set chosen in another app (D8).
        const current = currentSet()
        if (runRule && current && current !== shownSetId()) void openSet(current)
        return
      }
      void setsContaining(library, memberId, ownProject).then(
        (entries) => {
          if (!live || mine !== asked || memberIdOf(latest.current) !== memberId) return
          const sets = entries.map((entry) => ({
            id: entry.id,
            name: entry.name,
            ...(entry.reference && { reference: true as const }),
          }))
          // Unchanged (most library writes are not to sets): the same state, no render.
          setDocumentSets((current) =>
            current?.documentId === memberId && sameSets(current.sets, sets)
              ? current
              : { documentId: memberId, sets },
          )
          if (!runRule) return
          // Noted once the rule runs: a read dropped by the cleanup (StrictMode runs it and the
          // effect again in development) leaves the rule to the next run.
          ruleRanFor.current = key
          const start = starting.current
          starting.current = null
          const shown = shownSetId()
          const { show } = projectToShow(memberId, sets, currentSet() ?? shown)
          if (show && show.id !== shown) void openSet(show.id)
          else if (show) setCurrentSet(show.id)
          else if (!sets.length) {
            // The first PDF, in no set: the set restored on start for no PDF goes (a page opened on
            // a PDF shows its sets, not the last ones shown).
            if (start) {
              if (start.restored && start.restored === shown) setSession.close()
              return
            }
            // A PDF in no set leaves the shown set (D2); the tab's current set chosen in another
            // app is followed (D8).
            const current = currentSet()
            if (current && current !== shown) void openSet(current)
          }
        },
        () => {
          if (live && mine === asked) setDocumentSets(null)
        },
      )
    }
    read()
    const others = library.subscribe(read)
    const own = library.subscribeOwnWrites(read)
    return () => {
      live = false
      others()
      own()
    }
  }, [memberId, ownProject, appShown, shownRevision, library])
  // Hidden, the rule runs again when the app is shown (another app may have changed the set).
  useEffect(() => {
    if (!appShown) ruleRanFor.current = null
  }, [appShown])

  // Members are found again when documents open or close (an open member's live name). This reads
  // nothing: the library's rows are the shared listing's, listed again only when the library
  // changes.
  const shownKey = options.shownIds.join('\u0000')
  useEffect(() => {
    void setSession.refresh()
  }, [shownKey, pdf])

  // The library's PDFs for Locate file… (the web), the set's members left out.
  useEffect(() => {
    if (!picker) return
    let live = true
    setEntries(null)
    const members = new Set(setSession.getState().set?.members.map((m) => m.documentId))
    const read = library
      .listLibrary()
      .then((rows) =>
        rows.filter((row) => row.kind === 'pdf' && !row.trashed && !members.has(row.id)),
      )
    void library.listFolders().then(
      (folders) => {
        if (live) setPickerFolders(folders)
      },
      () => {
        if (live) setPickerFolders([])
      },
    )
    void read.then(
      (rows) => {
        if (live)
          setEntries(
            rows.map((row) => ({
              documentId: row.id,
              name: row.name,
              ...(row.folderId !== undefined && { folderId: row.folderId }),
            })),
          )
      },
      () => {
        if (live) setEntries([])
      },
    )
    return () => {
      live = false
    }
  }, [picker, library, setSession])

  /** Opens design `id` in the design app, which then knows set `setId` (shell context). */
  const openDesignOf = (id: string, setId = setSession.getState().set?.documentId) => {
    const { openDesign: open, session } = latest.current
    if (!open) return
    void (async () => {
      if (session && !(await session.flush())) {
        latest.current.refused('A PDF could not be saved. Download it before opening a design.')
        return
      }
      if (setId) noteOpenedFromSet(id, setId)
      open(id)
    })()
  }
  /** Opens a design member in the design app, which then knows this set (shell context). */
  const openDesign = (view: PdfSetMemberView) => {
    if (view.documentId) openDesignOf(view.documentId)
  }

  /** Opens estimate `id` in the Estimator, which then knows set `setId` (rule 1). */
  const openEstimateOf = (id: string, setId = setSession.getState().set?.documentId) => {
    if (!latest.current.openEstimate) return
    if (setId) noteOpenedFromSet(id, setId)
    latest.current.openEstimate(id)
  }
  const openEstimate = (view: PdfSetMemberView) => {
    if (view.documentId) openEstimateOf(view.documentId)
  }

  /** A member opened from the panel was opened from the shown set (rule 1). */
  const noteFromShownSet = (documentId: string) => {
    const setId = setSession.getState().set?.documentId
    if (setId) noteOpenedFromSet(documentId, setId)
  }

  const openDocs = () =>
    latest.current.shownIds.flatMap((id) => {
      const document = latest.current.session?.get(id)?.document
      return document ? [document] : []
    })
  const memberIds = new Set(state.set?.members.map((member) => member.documentId))
  const report = (refusal: string | null) => {
    if (refusal) latest.current.refused(refusal)
  }

  /**
   * PDFs from the computer for the Sets dialog (the PDF picker's Browse…, From disk…): each imported into the library as File ›
   * Open does (a file the library has already gives that document), and closed again unless a
   * tab shows it or it was open before. Refusals are reported; the imported are returned.
   */
  const importFiles = async (files: File[]): Promise<LibraryPickerItem[]> => {
    const session = latest.current.session
    if (!session) return []
    const imported: LibraryPickerItem[] = []
    for (const file of files) {
      const before = new Set(session.openIds)
      const result = await session.openFile(file.name, new Uint8Array(await file.arrayBuffer()))
      if (result.status !== 'opened') {
        latest.current.refused(`${file.name}: ${result.message}`)
        continue
      }
      const id = result.documentId
      const local = session.get(id)
      const item = { id, name: local?.document.name ?? file.name }
      imported.push(item)
      // A file kept only for this session (no asset store) stays open, or it would be lost.
      if (!before.has(id) && local?.file === 'persistent') void session.close(id)
    }
    return imported
  }
  const showSheet = (view: PdfSetMemberView, pageId: string | null) => {
    const { showPlace, openPath, openDocument } = latest.current
    noteFromShownSet(view.documentId ?? view.member.documentId)
    if (view.documentId) {
      if (pageId) showPlace({ documentId: view.documentId, pageId, view: null })
      else openDocument(view.documentId)
    } else if (view.path && openPath)
      openPath(
        view.path,
        pageId ? { documentId: view.member.documentId, pageId, view: null } : null,
      )
    else locate(view)
  }
  const locate = (view: PdfSetMemberView) => {
    const { locateFile } = latest.current
    if (!locateFile) {
      setPicker(view)
      return
    }
    void locateFile(view.member.fileName || view.name).then((found) => {
      if (found)
        void setSession
          .relocate(view.member.documentId, { documentId: found.id, name: found.name })
          .then(report)
    })
  }

  const step = async (direction: -1 | 1) => {
    const { activeId: documentId } = latest.current
    const livePage = currentSetPage(latest.current)
    const { pageId } = livePage
    if (!documentId || !pageId) return
    // The project's own view: its sheets are its pages, stepped in place.
    if (ownView) {
      const { pageIdAt, goToPage } = latest.current
      const { pageIndex } = livePage
      const next = pageIndex === null ? null : pageIdAt?.(pageIndex + direction)
      if (next) goToPage?.(next)
      return
    }
    const next = await setSession.adjacentSheet({ documentId, pageId }, direction)
    if (!next) return
    // A Set member switch: the member was opened from the set (rule 1).
    noteFromShownSet(next.documentId)
    latest.current.showPlace({ ...next, view: null })
  }

  // The shown project's own view: its Sheets tab, a member of nothing.
  const ownView = !options.activeBoardId && !!ownProject && ownProject === state.set?.documentId
  const memberActive =
    ownView || (!!activeId && state.members.some((view) => view.documentId === activeId))
  const actionStateForPage = (pageId: string | null): PdfActionState['set'] => {
    if (!state.set) return null
    const pageIndex = pageId
      ? (options.pageIndexOf?.(pageId) ??
        (pageId === options.activePageId ? options.pageIndex : null))
      : null
    return {
      cloud: !!ProjectPeople && !!cloudDocuments?.status(state.set.documentId),
      memberActive,
      ...setNavigationAt({
        ownView,
        memberActive,
        documentId: activeId,
        pageIndex,
        pageCount: options.pageCount,
        members: memberActive && !ownView ? setSession.sheetMembers() : [],
      }),
    }
  }
  const actionState = actionStateForPage(options.activePageId)
  // The sets of the active member: the board's on a board tab (BW11).
  const activeSets = documentSets?.documentId === memberId ? documentSets.sets : null
  const documentActionState: PdfActionState['documentSet'] = activeId
    ? {
        inShownSet: !!state.set && memberIds.has(activeId),
        // A project's own view is never added to or removed from a project.
        ...(ownProject && !options.activeBoardId && { ownProject: true }),
      }
    : null

  /** Opens the members found that are not open (background); the names not opened. */
  const openMembers = async (): Promise<string[]> => {
    const session = latest.current.session
    if (!session) return []
    return openSetMembers(session, setSession.getState().members)
  }
  // The members as open documents in set order; recomputed when one opens or changes.
  const scopeKey = state.members
    .map((view) => (view.documentId && pdf?.get(view.documentId)?.document.revisionId) || '')
    .join('\u0000')
  const scope = useMemo(
    () =>
      setScopeDocuments(
        state.members,
        (id) => latest.current.session?.get(id)?.document,
        state.set?.sheets,
      ),
    [state.members, scopeKey, state.set?.sheets],
  )

  /** The active PDF as a library document (its open tab's name); null on a project's own view. */
  const activeDocument = () => {
    const id = latest.current.activeId
    if (id && latest.current.projectIdOf?.(id)) return null
    const document = id ? latest.current.session?.get(id)?.document : null
    return id ? { id, name: document?.name ?? id } : null
  }
  /** Shows project `setId` for the active PDF, picked by the person: noted as opened from. */
  const showForActive = (setId: string) => {
    const id = latest.current.activeId
    if (id) noteOpenedFromSet(id, setId)
    void openSet(setId)
  }

  const runtime: PdfActionRuntime['set'] = {
    openDialog: () => setSetsDialog({ initialSetId: null }),
    step: (direction) => void step(direction),
    save: () => {
      const id = setSession.getState().set?.documentId
      if (id && documentFiles) void documentFiles.save(id)
    },
    close: () => setSession.close(),
    exportSet: () => setExportOpen(true),
    people: () => {
      // Project › People and roles of the shell's settings dialog, else the cloud's dialog.
      const id = setSession.getState().set?.documentId
      if (!id || !requestProjectDialog({ projectId: id, dialog: 'people' })) setPeopleOpen(true)
    },
    addActiveToSet: () => {
      const document = activeDocument()
      if (!document) return
      void library.listFolders().then(
        (folders) => setAddActive({ ...document, folders }),
        () => setAddActive({ ...document, folders: [] }),
      )
    },
    removeActiveFromSet: () => {
      const id = latest.current.activeId
      if (!id || !memberIds.has(id)) return
      void setSession.edit((current) => removeSetMembers(current, [id])).then(report)
    },
  }

  /** A hit of the set-wide search: on the active tab's page, else its member opened at the page. */
  const showHit = (documentId: string, hit: TextHit) => {
    const { activeId: current, goToPage, showPlace } = latest.current
    if (documentId === current && goToPage) goToPage(hit.pageId, hitPoint(hit))
    else showPlace({ documentId, pageId: hit.pageId, view: null })
  }

  /**
   * Add to set…: `document` (a PDF, a design or an estimate) added at the end of set `setId`,
   * through the Set panel when it shows that set; resolves to the refusal, or null.
   */
  const addToSet = async (
    setId: string,
    document: { id: string; name: string; kind: 'pdf' | 'design' | 'estimate' | 'board' },
  ): Promise<string | null> => {
    // A PDF's sheet numbers guess its discipline (set schema 5, A11).
    const stored =
      document.kind === 'pdf' ? await library.readPdf(document.id).catch(() => null) : null
    const item = {
      documentId: document.id,
      name: document.name,
      ...(stored && {
        source: stored.source,
        ...(Array.isArray(stored.pages) && {
          pages: stored.pages as readonly { label?: string }[],
        }),
      }),
    }
    if (setSession.getState().set?.documentId === setId)
      return document.kind === 'pdf'
        ? setSession.addDocuments([item])
        : setSession.addDesigns([item], document.kind)
    try {
      const set = await library.readProject(setId)
      const next = addSetMembers(set, [setMemberFor(item, null, document.kind)])
      if (next !== set) await library.saveProject(next, set.revisionId)
      return null
    } catch (error) {
      return error instanceof Error ? error.message : 'The project could not be saved.'
    }
  }

  // The Sets dialog's side.
  const activePdf = activeDocument()
  /** Set `id` shown in the panel (it may be already); false when it could not be read. */
  const showFirst = async (id: string) => {
    if (shownSetId() === id && setSession.getState().set) return true
    await showSet(id)
    return setSession.getState().set?.documentId === id
  }
  /** Open set: shown as `/project/$id` shows it; the active PDF, a member, was opened from it (rule 1). */
  const openFromDialog = async (id: string) => {
    if (!(await showFirst(id))) return
    // Opening the project asks for it: a project left in this tab (an app in the switcher) is shown
    // again, as its routes show it.
    clearProjectLeft(id)
    const active = latest.current.activeId
    if (active && setSession.memberOf(active)) {
      noteOpenedFromSet(active, id)
      // Inside the shell the project comes from the route: the PDF in that project's route, so a
      // project that only references it is shown too (a plain route shows its home).
      requestProjectOpen({ kind: 'pdf', id: active, setId: id })
    }
    if (!latest.current.shownIds.length) {
      const first = setSession.getState().members.find((view) => view.documentId)
      if (first?.documentId) latest.current.openDocument(first.documentId)
    }
  }
  /** A member's Open in the dialog: as the panel opens it (a tab, the design app, the Estimator). */
  const openFromDialogMember = (documentId: string, kind: ProjectMemberKind) => {
    if (kind === 'design') openDesignOf(documentId)
    else if (kind === 'board') latest.current.openBoard?.(documentId)
    else if (kind === 'estimate') openEstimateOf(documentId)
    else {
      if (memberIds.has(documentId)) noteFromShownSet(documentId)
      latest.current.openDocument(documentId)
    }
  }
  /** From disk…: PDFs from the computer imported into the library, then added as one step. */
  const addFromDisk = async (setId: string): Promise<string | null> => {
    const files = await latest.current.files.pickFiles(`${PDF_MIME},${PDF_EXTENSION}`, true)
    if (!files.length) return null
    const imported = await importFiles(files)
    if (!imported.length) return null
    try {
      const members = await Promise.all(
        imported.map((item) => setMemberOf(library, { ...item, kind: 'pdf' })),
      )
      const label =
        imported.length === 1 ? `Add ${imported[0].name}` : `Add ${imported.length} documents`
      const done = await setEditor.edit(setId, label, (current) => addSetMembers(current, members))
      setHistoryVersion((version) => version + 1)
      if (done.ok) {
        const documentIds = members.map((m) => m.documentId)
        // A volume of several disciplines is offered a split once indexed.
        announcePdfIntake({ projectId: setId, documentIds })
      }
      return done.ok ? null : done.reason
    } catch (error) {
      return error instanceof Error ? error.message : 'The PDFs could not be added.'
    }
  }
  /** Unarchive in the panel (SD11): the set back in the pickers, the panel's line gone. */
  const archiveShown = async (id: string) => {
    try {
      await library.archiveProject(id, false)
      await setSession.refresh()
    } catch (error) {
      latest.current.refused(
        error instanceof Error ? error.message : 'The project could not be unarchived.',
      )
    }
  }

  const panelSet = shownSetFor(state.set, options.activeBoardId)
  const panel: ReactNode =
    state.set && panelSet ? (
      <PdfSetContext.Provider value={setSession}>
        <CurrentPageSetPanel
          pageStore={options.pageStore}
          presentationId={options.presentationId}
          session={setSession}
          state={state}
          activeDocumentId={memberId}
          activePageId={options.activePageId}
          openDocument={(id) => pdf?.get(id)?.document ?? null}
          readerOf={options.readerOf}
          {...(options.contentOf ? { contentOf: options.contentOf } : {})}
          showSheet={showSheet}
          locate={locate}
          manageSet={() => setSetsDialog({ initialSetId: state.set?.documentId ?? null })}
          unarchive={() => {
            const id = state.set?.documentId
            if (id) void archiveShown(id)
          }}
          openDesign={options.openDesign ? openDesign : undefined}
          openEstimate={options.openEstimate ? openEstimate : undefined}
          openBoard={
            options.openBoard
              ? (view) => {
                  if (view.documentId) latest.current.openBoard?.(view.documentId)
                }
              : undefined
          }
          save={documentFiles ? runtime.save : undefined}
          refused={options.refused}
          stepEdit={stepEdit}
          history={setHistory}
          documentSets={
            memberId && activeSets
              ? {
                  documentId: memberId,
                  sets: activeSets,
                  ...projectReferences(activeSets, state.set.documentId),
                  show: (id) => showForActive(id),
                }
              : undefined
          }
        />
        {/* PDF takeoff's own (takeoff guides, region edge rules): not on a board tab (BW6). */}
        {!options.activeBoardId && (
          <>
            <PdfSetProjectNotes
              session={setSession}
              set={state.set}
              library={library}
              refused={options.refused}
              stepEdit={stepEdit}
            />
            <PdfSetEdgeRules
              set={state.set}
              stepEdit={stepEdit}
              pageName={(documentId, pageId) => {
                const document = pdf?.get(documentId)?.document
                const number = document
                  ? document.pages.findIndex((page) => page.id === pageId) + 1
                  : 0
                return document && number ? `${document.name}, page ${number}` : null
              }}
            />
          </>
        )}
        {options.query?.trim() && (
          <PdfSetSearchSection
            session={setSession}
            state={state}
            query={options.query}
            openDocument={(id) => pdf?.get(id)?.document ?? null}
            readerOf={options.readerOf}
            showHit={showHit}
          />
        )}
      </PdfSetContext.Provider>
    ) : null

  const dialogs = (
    <>
      {addActive && (
        <AddToSetDialog
          document={{ id: addActive.id, name: addActive.name, kind: 'pdf' }}
          listProjects={() => library.listProjects()}
          folders={addActive.folders}
          exclude={new Set(activeSets?.map((set) => set.id))}
          addToSet={(setId, document) => addToSet(setId, document)}
          createProject={async (name, document) => {
            const created = await createProjectInLibrary(library, name, [document], toast.info)
            // Desktop: a set is a file, written in the Save in folder now.
            if (documentFiles && typeof created !== 'string')
              void createFileInSaveInFolder(
                documentFiles,
                created.documentId,
                'project',
                created.name,
              ).catch(() => {})
            return created
          }}
          onClose={() => setAddActive(null)}
          onAdded={(setId) => {
            noteOpenedFromSet(addActive.id, setId)
            void showSet(setId)
          }}
        />
      )}
      {picker && (
        <PdfSetPickerDialog
          title="Locate file"
          description={`Choose the PDF of the library that ${picker.member.fileName || picker.name} is now. The project opens it from then on.`}
          empty="No PDF found"
          entries={entries}
          folders={pickerFolders}
          kind="pdf"
          onCancel={() => setPicker(null)}
          onPick={(entry) => {
            setPicker(null)
            void setSession.relocate(picker.member.documentId, entry).then(report)
          }}
        />
      )}
      <SetsDialog
        open={!!setsDialog}
        onOpenChange={(open) => {
          if (!open) setSetsDialog(null)
        }}
        context="pdf"
        library={library}
        editor={setEditor}
        document={activePdf ? { ...activePdf, kind: 'pdf' } : null}
        openPdfs={openDocs().map((document) => ({
          id: document.documentId,
          name: document.name,
        }))}
        upload={{
          pick: () => latest.current.files.pickFiles(`${PDF_MIME},${PDF_EXTENSION}`, true),
          importFiles,
        }}
        shownSetId={state.set?.documentId ?? null}
        initialSetId={setsDialog?.initialSetId ?? null}
        onOpenSet={(id) => void openFromDialog(id)}
        onExport={(id) =>
          void showFirst(id).then((shown) => {
            if (shown) setExportOpen(true)
          })
        }
        {...(options.slipSheet && {
          onSlipSheet: (id: string) =>
            void showFirst(id).then((shown) => {
              if (shown) latest.current.slipSheet?.()
            }),
        })}
        onAddFromDisk={addFromDisk}
        {...(documentFiles && {
          // Desktop: a set is a file, written in the Save in folder.
          onSetCreated: (id: string, name: string) =>
            void createFileInSaveInFolder(documentFiles, id, 'project', name).catch(() => {}),
        })}
        onOpenDocument={openFromDialogMember}
        onLocateMember={(setId, documentId) =>
          void showFirst(setId).then((shown) => {
            const view = shown
              ? setSession.getState().members.find((item) => item.member.documentId === documentId)
              : undefined
            if (view) locate(view)
          })
        }
      />
      {peopleOpen && state.set && ProjectPeople && (
        <ProjectPeople libraryId={state.set.documentId} onClose={() => setPeopleOpen(false)} />
      )}
      {state.set && (
        <PdfExportSetDialog
          open={exportOpen}
          onOpenChange={setExportOpen}
          setName={state.set.name}
          destination={options.files.saveFolder ? 'a folder you choose' : 'one .zip file'}
          members={state.members.map((view) => ({
            documentId: view.documentId,
            fileName: view.member.fileName,
            name: view.name,
          }))}
          onExport={async (mode, { signal, onProgress }) => {
            const session = latest.current.session
            const set = setSession.getState()
            if (!session || !set.set) return 'The PDF app is not ready yet.'
            const result = await exportSetFiles({
              members: set.members.map((view) => ({
                documentId: view.documentId,
                fileName: view.member.fileName,
                name: view.name,
              })),
              mode,
              // Current revisions only: earlier ones stay in their PDFs.
              document: async (id) => {
                const document = await setSession.memberDocument(id)
                const current = document && currentRevisionDocument(document, set.set?.sheets)
                return current?.pages.length ? current : null
              },
              assetBytes: (assetId) => session.assetBytes(assetId),
              imageEditor: browserExportImageEditor(),
              fonts: browserFontSource(),
              otherFileNames: await session.linkTargetFileNames(),
              // Set-linked form fields write the Set's values (form authoring FA36).
              formLinkContext: {
                project: set.set.name,
                set: set.set.formValues ? { formValues: set.set.formValues } : {},
                user: pdfAuthorStore().getSnapshot().name || null,
              },
              signal,
              onProgress,
            })
            if (!result.files.length)
              return result.skipped[0] ?? 'No PDF of the project could be written.'
            if (!(await saveExportedSet(options.files, set.set.name, result.files)))
              return 'The export was not saved.'
            const count = `${result.files.length} ${result.files.length === 1 ? 'PDF' : 'PDFs'}`
            if (result.skipped.length)
              toast.warning(`Exported ${count}. Left out: ${result.skipped.join('; ')}.`)
            else toast.success(`Exported ${count}.`)
            return null
          }}
        />
      )}
    </>
  )

  return {
    setSession,
    state,
    actionState,
    actionStateForPage,
    /** The active PDF's sets for the Sets menu; null without a PDF tab. */
    documentActionState,
    /**
     * The project shown for the active board (BW11): null on a PDF tab or for a board in no project
     * shown. The board sidebar's Sources read it.
     */
    boardProject: options.activeBoardId ? panelSet : null,
    runtime,
    panel,
    dialogs,
    /** The library dialog's Open on a set (a project left in this tab is shown again). */
    showSet: (id: string) => {
      clearProjectLeft(id)
      void showSet(id, true)
    },
    /**
     * The drawing phase a member of the active set takes (TG3; the Inspector's Phase row): the
     * set's name and phase and the member's own; null for a PDF the active set does not list.
     */
    phaseOf: (documentId: string | null): PdfSetPhase | null => {
      const set = state.set
      // The project's own view: the project's phase, no member's own.
      if (set && documentId && options.projectIdOf?.(documentId) === set.documentId)
        return { setName: set.name, ...(set.phase && { phase: set.phase }) }
      const member = documentId
        ? set?.members.find((entry) => entry.documentId === documentId)
        : undefined
      if (!set || !member) return null
      return {
        setName: set.name,
        ...(set.phase && { phase: set.phase }),
        ...(member.phase && { own: member.phase }),
      }
    },
    /**
     * Where a split file of the active set came from (the Inspector's Split from row): the source
     * volume's document and "Vol 2 (pages 4–61)"; null otherwise.
     */
    splitFromOf: (documentId: string | null): PdfSplitFrom | null => {
      const set = state.set
      const member = documentId
        ? set?.members.find((entry) => entry.documentId === documentId)
        : undefined
      if (!set || !member?.splitFrom) return null
      const { documentId: sourceId, sourceIndexes } = member.splitFrom
      const source = set.members.find((entry) => entry.documentId === sourceId)
      const name = source ? volumeNameOf({ name: source.fileName }) : 'its source'
      return { sourceId, text: splitFromText(name, sourceIndexes), found: !!source }
    },
    /** Set-wide commands (S5): the members as open documents, and opening the others. */
    scope: state.set ? scope : null,
    openMembers,
    /**
     * The library's Add to set…: `document` (a PDF, a design or an estimate) added at the end of set `setId`,
     * through the Set panel when it shows that set; resolves to the refusal, or null.
     */
    addToSet,
    /** The library changed a set (rename, Trash): the active one is read again. */
    setChanged: (id: string) => {
      if (setSession.getState().set?.documentId === id) void setSession.reload()
    },
  }
}
