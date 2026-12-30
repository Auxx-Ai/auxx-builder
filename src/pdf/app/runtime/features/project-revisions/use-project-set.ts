/**
 * Set, boards, units, issues and the frame panels: the thin hook over the Set panel
 * (`usePdfAppSet`), Go to sheet, issues, detail boards, the level stack and the workbook's
 * Inspector, in the root's order. Called where the root called `usePdfAppSet`; the returned names
 * are the root's. The effects keep their dependency arrays (deps kept as in pdf-app.tsx).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import type { Platform } from '../../../../../platform/platform'
import type { useCloudDocuments } from '../../../../../ui/cloud-document'
import { toast } from '../../../../../ui/components/sonner'
import type { useRecentDocuments } from '../../../../../ui/recent-documents'
import { projectUnits } from '../../../../../persistence/project-document'
import { useWorkbookInspectorView } from '../../../../../takeoff/workbook-inspector'
import {
  setWorkbookInspection,
  useWorkbookInspectorAsked,
} from '../../../../../takeoff/workbook-selection'
import type { BoardSourcesReads } from '../../../../board/sidebar/sources-section'
import { defaultCompareOptions } from '../../../../compare/compare-model'
import type { CompareOptions, CompareRequest } from '../../../../compare/compare-model'
import { useLevelStack } from '../../../../drawing-index/use-level-stack'
import type { PdfLinkFilesHost, PdfLinkPlace } from '../../../../links/use-pdf-links'
import { countRecordOf } from '../../../../model/count-geometry'
import type { PdfDocument } from '../../../../model/document'
import type { usePdfSidebarSectionsState } from '../../../../panel/sidebar-sections'
import { usePdfProjectIssues } from '../../../../project/issue-wiring'
import { sharedSetEditor } from '../../../../project/set-editor'
import type { PdfReaderHandle, PdfSession } from '../../../../session/pdf-session'
import { pageDocumentOf } from '../../../../store/store-index'
import type { usePdfWorkspace } from '../../../../workspace/use-pdf-workspace'
import type { PdfActionRuntime } from '../../../actions'
import { markupAuthor } from '../../../app-helpers'
import { useBoardWiring } from '../../../board-wiring'
import type { PdfDisplayUnits } from '../../../format'
import { useGoToSheet } from '../../../go-to-sheet'
import type { PdfAppProps } from '../../../pdf-app-support/props'
import type { PdfAppFramePreferences } from '../../../preferences'
import { usePdfAppSet } from '../../../set-wiring'
import { unitsProjectOf } from '../../../units-project'
import type { SheetStores } from '../../../use-sheet-stores'
import type { PdfAppRuntime } from '../../core'
import {
  boardActiveSetOf,
  projectSetFeature,
  shownSetMembersOf,
  workbookTileOf,
} from './project-set'

type SetOptions = Parameters<typeof usePdfAppSet>[0]
type IssuesOptions = Parameters<typeof usePdfProjectIssues>[0]
type BoardInput = Parameters<typeof useBoardWiring>[0]
type LevelStackHost = Parameters<typeof useLevelStack>[0]
type GoToSheetOptions = Parameters<typeof useGoToSheet>[0]

/** A timeline step's place shown this far round its point, page mm. */
const LEVEL_STACK_GOTO_MM = 40

/**
 * What the root passes, by its own names. Values declared later in the root are getters
 * (`actionRuntime`, `goToPage`, `leaveForEstimator`, `autoSetupEnvironment`).
 */
export interface ProjectSetInput {
  platform: Platform
  session: PdfSession | null
  version: number
  library: Platform['library']
  files: Platform['files']
  documentFiles: Platform['documentFiles']
  assets: Platform['assets']
  workspace: BoardInput['workspace']
  operations: ReturnType<typeof usePdfWorkspace>['operations']
  pageStore: NonNullable<SetOptions['pageStore']>
  sheetStores: SheetStores
  sheetFiles: { registerOfDocument: GoToSheetOptions['registerOf'] }
  activeId: string | null
  activeBoardId: string | null
  activeDocument: PdfDocument | null
  activeStore: ReturnType<SheetStores['storeFor']>
  activeProjectId: string | null
  activePresentation: { pageId: string | null } | null
  activePresentationId: string | null
  followedPresentationId: string | null
  shownProjectId: string | null
  shownIds: readonly string[]
  readers: Readonly<Record<string, PdfReaderHandle>>
  failed: BoardInput['failed']
  pages: readonly { id: string }[]
  pageIndex: number | null
  currentPageNow: () => string | null
  query: string
  dark: boolean
  frame: PdfAppFramePreferences
  updateFrame: (patch: Partial<PdfAppFramePreferences>) => void
  setProjectFrameUnits: (units: PdfDisplayUnits | null) => void
  sidebarSections: ReturnType<typeof usePdfSidebarSectionsState>
  setSidebarSearchFocus: (update: (count: number) => number) => void
  boardShown: boolean
  boardReferencesSectionOpen: boolean
  recentWithActive: ReturnType<typeof useRecentDocuments>
  cloudDocuments: ReturnType<typeof useCloudDocuments>
  linkFiles: PdfLinkFilesHost | null
  showPlace: (place: PdfLinkPlace) => void
  revealHidden: (pageId: string, then: () => void) => boolean
  openStoreOf: BoardInput['storeOf']
  startHostedTool: BoardInput['startTool'] & LevelStackHost['startTool']
  showTakeoffObjects: (document: PdfDocument, ids: readonly string[]) => void
  setFitPick: LevelStackHost['pickFit']
  /** The tab lifecycle's record of the project shown (declared earlier in the root). */
  shownSetMembers: { current: { id: string; members: ReadonlySet<string> } | null }
  /** The issue-impact and Show markups mailboxes, declared earlier in the root. */
  markupsPending: { current: PdfAppProps['markupsRequest'] }
  compareVersions: BoardInput['compareVersions']
  setCompareRequest: (request: CompareRequest | null) => void
  compareOptions: CompareOptions | undefined
  routeDocumentId: string | undefined
  routeBoardId: BoardInput['routeBoardId']
  setRequest: SetOptions['setRequest']
  onOpenProjectOverview: SetOptions['openProjectOverview']
  onOpenDesign: PdfAppProps['onOpenDesign']
  onOpenEstimatorDocument: PdfAppProps['onOpenEstimatorDocument']
  readonly actionRuntime: Pick<PdfActionRuntime, 'document'>
  readonly goToPage: NonNullable<SetOptions['goToPage']>
  readonly leaveForEstimator: (go: () => void) => Promise<unknown>
  readonly autoSetupEnvironment: ReturnType<NonNullable<IssuesOptions['autoSetupEnvironment']>>
}

export function useProjectSet(runtime: PdfAppRuntime, input: ProjectSetInput) {
  const {
    session,
    library,
    files,
    documentFiles,
    assets,
    workspace,
    operations,
    sheetStores,
    activeId,
    activeBoardId,
    activeProjectId,
    shownProjectId,
    shownIds,
    pages,
    frame,
    updateFrame,
    showPlace,
    sidebarSections,
    onOpenDesign,
    onOpenEstimatorDocument,
  } = input
  // Sets (P5-l): the Set panel, the Sets menu and its dialogs (`set-wiring.tsx`).
  const appSet = usePdfAppSet({
    openProjectOverview: input.onOpenProjectOverview,
    session,
    library,
    files,
    documentFiles,
    activeId,
    // The set shown follows the board on a board tab (BW11).
    activeBoardId,
    activePageId: input.activePresentation?.pageId ?? null,
    pageStore: input.pageStore,
    presentationId: input.activePresentationId,
    currentPage: () => {
      const pageId = input.currentPageNow()
      const index = pages.findIndex((page) => page.id === pageId)
      return { pageId, pageIndex: index < 0 ? null : index }
    },
    pageIndexOf: (pageId) => {
      const index = pages.findIndex((page) => page.id === pageId)
      return index < 0 ? null : index
    },
    pageIndex: input.pageIndex,
    pageCount: pages.length,
    shownIds,
    readerOf: (id) => input.readers[id] ?? null,
    // The Set panel's thumbnails through each page's content.
    contentOf: (documentId, pageId) => sheetStores.pageContentOf(documentId)(pageId),
    openDocument: (id) => operations.openDocument(id),
    showPlace,
    openPath: input.linkFiles?.openPath,
    locateFile: input.linkFiles?.locate,
    showLeftPanel: () => updateFrame({ leftOpen: true }),
    refused: (message) => toast.error(message),
    // The Sets dialog's Slip sheet…, once its set is shown; `actionRuntime` is declared later in
    // the root.
    slipSheet: () => input.actionRuntime.document.slipSheet(),
    openDesign: onOpenDesign,
    openEstimate: onOpenEstimatorDocument && ((id) => set.openEstimate(id)),
    openBoard: (id) => operations.openBoard(id),
    setRequest: input.setRequest,
    documentRequested: !!input.routeDocumentId,
    // Search across the set (P5-m); `goToPage` is declared later in the root.
    query: input.query,
    goToPage: (pageId, pointMm) => input.goToPage(pageId, pointMm),
    // A project's Sheets tab is its project's own view (the Project menu, the phase row).
    projectIdOf: (id) => sheetStores.projectIdOf(id),
    pageIdAt: (index) => pages[index]?.id ?? null,
  })
  // The tab lifecycle's record of the project shown (its members close with it when it is left).
  input.shownSetMembers.current = shownSetMembersOf(input.shownSetMembers.current, appSet.state.set)
  // Units inside a project (BA11): the active PDF or board is a member of the project shown (or no
  // tab is), so the frame reads the project's units and its switch sets them (one project edit).
  const unitsProject = unitsProjectOf({
    shownProject: appSet.state.set,
    activeId,
    activeBoardId,
    activeProjectId,
  })
  const unitsOfProject = unitsProject ? projectUnits(unitsProject) : null
  const { setProjectFrameUnits } = input
  // Deps kept as in pdf-app.tsx.
  useEffect(() => setProjectFrameUnits(unitsOfProject), [unitsOfProject])
  // Go to sheet: the picker over the project's register.
  const goToSheet = useGoToSheet({
    activeId: activeBoardId ? null : activeId,
    boardProjectId: activeBoardId ? (appSet.boardProject?.documentId ?? null) : null,
    projectTab: (id) => sheetStores.projectTab(id),
    registerOf: (id) => input.sheetFiles.registerOfDocument(id),
    show: (documentId, pageId) => {
      const go = () => showPlace({ documentId, pageId, view: null })
      if (documentId !== activeId || !input.revealHidden(pageId, go)) go()
    },
    refused: (message) => toast.error(message),
  })
  const set = useRuntimeFeature(runtime, projectSetFeature, {
    library,
    updateFrame,
    unitsProject,
    unitsOfProject,
    cloudDocuments: input.cloudDocuments,
    addToSet: appSet.addToSet,
    onOpenEstimatorDocument,
    leaveForEstimator: (go) => input.leaveForEstimator(go),
  })
  // What changed waits for a PDF tab to follow (`openImpactTab`).
  const impactPending = useRef(false)
  // Issues and the drawing register: Bring in issue…, Drawing register… and What changed in <issue>
  // (`project/issue-wiring.tsx`).
  const projectIssues = usePdfProjectIssues({
    session,
    setSession: appSet.setSession,
    library,
    files,
    showPlace,
    openEstimate: onOpenEstimatorDocument && ((id) => set.openEstimate(id)),
    openBoard: (id) => operations.openBoard(id),
    ...(onOpenDesign && { openDesign: onOpenDesign }),
    author: markupAuthor,
    boards: library,
    // Read when What changed computes its Setup section (declared later in the root).
    autoSetupEnvironment: () => input.autoSetupEnvironment,
    // A sheet-file project's Setup and impact while its tab is closed (a store made for it).
    projectSheets: input.platform.projectSheets && {
      storage: input.platform.projectSheets,
      editProject: (id, label, change) => sharedSetEditor(library).edit(id, label, change),
    },
    // A sheet-file issue's takeoff hint: the project store's query, while its tab is open.
    projectRecords: (projectId) => {
      const store = sheetStores.projectTabs.sessionOf(projectId)?.store()
      if (!store) return null
      const types = new Map(
        store.viewOf().records.measurementTypes.map((type) => [type.id, type.name]),
      )
      return {
        markupsOn: (pageId) => [
          ...new Set(
            store.query.objects({ pageIds: [pageId] }).map((o) => countRecordOf(o.markup)),
          ),
        ],
        conditionName: (typeId) => types.get(typeId) ?? null,
      }
    },
    openImpactTab: (documentId) => {
      // The tab follows a PDF: one is opened first when no PDF tab is (the issue's first PDF).
      if (input.followedPresentationId) operations.openIssueImpact()
      else if (documentId) {
        impactPending.current = true
        operations.openDocument(documentId)
      }
    },
    showMarkups: (documentId, markupIds) => {
      if (documentId === activeId && input.activeDocument)
        input.showTakeoffObjects(input.activeDocument, markupIds)
      else {
        input.markupsPending.current = { documentId, markupIds }
        operations.openDocument(documentId)
      }
    },
  })
  const { followedPresentationId } = input
  // Deps kept as in pdf-app.tsx (none: runs after every commit; M*, the flag becomes state).
  useEffect(() => {
    if (!impactPending.current || !followedPresentationId) return
    impactPending.current = false
    operations.openIssueImpact()
  })
  // What the board sidebar's Sources read (BW8, Q1): the project's PDFs on a board in one (BW11),
  // else the library's, the ones opened last first; pages and thumbnails through the set session.
  const boardMembers = appSet.boardProject ? appSet.state.members : null
  const recentPdfIds = input.recentWithActive
    .flatMap((document) =>
      document.kind === 'pdf' && document.libraryId ? [document.libraryId] : [],
    )
    .join('\n')
  const boardSourcesReads = useMemo<BoardSourcesReads>(
    () => ({
      members: boardMembers,
      listLibrary: () => library.listLibrary(),
      recent: recentPdfIds ? recentPdfIds.split('\n') : [],
      readDocument: (id) => appSet.setSession.memberDocument(id),
      readerOf: (id) => appSet.setSession.memberReader(id),
    }),
    [boardMembers, library, recentPdfIds, appSet.setSession],
  )
  const { addNewBoardToSet } = set
  // Detail boards: stores, tabs, Clip to board, New board, Compare of versions.
  const boards = useBoardWiring({
    workspace,
    operations,
    session,
    version: input.version,
    failed: input.failed,
    library,
    assets,
    documentFiles,
    dark: input.dark,
    storeOf: input.openStoreOf,
    activeId,
    activeDocument: input.activeDocument,
    shownIds,
    routeBoardId: input.routeBoardId,
    showPlace,
    startTool: input.startHostedTool,
    // New boards join the project on screen, which the Set panel may not have read yet.
    activeSet: boardActiveSetOf(appSet.state.set, shownProjectId),
    addToSet: addNewBoardToSet,
    compareVersions: input.compareVersions,
    // A sheet clip's Compare across two revision files: page against page.
    compareRevisions: (older, newer) =>
      input.setCompareRequest({
        mode: 'pages',
        older,
        newer,
        options: input.compareOptions ?? defaultCompareOptions(),
      }),
    project: appSet.state.set,
    units: frame.units,
    // Clip to board on a board tab (BW3): the board sidebar's Sources, its search focused.
    showSources: () => {
      updateFrame({ leftOpen: true })
      sidebarSections.reveal('boardSources')
      input.setSidebarSearchFocus((count) => count + 1)
    },
    // The References list in the board sidebar (BW7): the strip's toggle, References (n), `BR`.
    referencesShown: input.boardShown && frame.leftOpen && input.boardReferencesSectionOpen,
    showReferences: (open) => {
      if (!open) {
        sidebarSections.setOpen('boardReferences', false)
        return
      }
      updateFrame({ leftOpen: true })
      sidebarSections.reveal('boardReferences')
    },
    sourcesReads: boardSourcesReads,
    boardProject: appSet.boardProject,
  })
  const newBoardFlow = boards.newBoardFlow
  // Areas and the level stack (Drawing index › Levels › Level stack…): its own index reader, the
  // page tiles of its cells, Draw on a plan with the Clip tool, Save as board.
  const levelStack = useLevelStack({
    library,
    assets,
    activeDocumentId: activeId,
    // A project's sheets tab reads its sheets through its store; Draw area names the page's real
    // document.
    projectTab: (id) => sheetStores.projectTab(id),
    pageDocument: (pageId) => pageDocumentOf(input.activeStore, pageId),
    liveDocument: (id) => sheetStores.viewOf(id) ?? null,
    liveVersion: input.version,
    sharedReader: (document, holder) => session?.sharedReader(document, holder) ?? null,
    setState: appSet.state,
    startTool: input.startHostedTool,
    // The dialog says when the view's page is not open (a project tab shows its sheet's).
    pickFit: (view) => input.setFitPick(view),
    addToSet: addNewBoardToSet,
    openBoard: (id) => operations.openBoard(id),
    documentFiles,
    // A timeline step's level shown, the visual diff's pages read from the session.
    goTo: ({ documentId, pageId, pageMm }) =>
      showPlace({
        documentId,
        pageId,
        view: null,
        region: {
          minX: pageMm.x - LEVEL_STACK_GOTO_MM,
          minY: pageMm.y - LEVEL_STACK_GOTO_MM,
          maxX: pageMm.x + LEVEL_STACK_GOTO_MM,
          maxY: pageMm.y + LEVEL_STACK_GOTO_MM,
        },
      }),
    storeFile: (id, pageId) =>
      sheetStores.storeFor(id)?.pageFileOf({ documentId: id, pageId }) ?? null,
  })
  // With no PDF open both side panels are closed, as on the design app's welcome screen; the
  // saved preference applies again with the first tab. A shown project keeps the left panel, but
  // not over the welcome card (Getting started): no workspace, no sidebar.
  const hasTab = shownIds.length > 0
  // A board tab has the left sidebar too (BW3, BW6), with no PDF open.
  const canShowLeft = !!workspace && (hasTab || !!appSet.panel || input.boardShown)
  const leftOpen = frame.leftOpen && canShowLeft
  // A board tab has the Inspector too, with no PDF open. The workbook is the tile in use (WB68):
  // the Inspector is its own, and starts closed so the rows have the width; the saved frame stays
  // the PDF's. Any open tile will do for showing it.
  const workbookTile = workbookTileOf(workspace)
  const workbookShown = !!workbookTile
  const [workbookRightOpen, setWorkbookRightOpen] = useState(false)
  const canShowRight = hasTab || !!boards.activeBoardId || workbookShown
  const rightOpen = workbookShown ? workbookRightOpen : frame.rightOpen && canShowRight
  const setRightOpen = (open: boolean) =>
    workbookShown ? setWorkbookRightOpen(open) : updateFrame({ rightOpen: open })
  const workbookInspectorAsked = useWorkbookInspectorAsked()
  const workbookInspectorSeen = useRef(workbookInspectorAsked)
  // Deps kept as in pdf-app.tsx.
  useEffect(() => {
    if (workbookInspectorSeen.current === workbookInspectorAsked) return
    workbookInspectorSeen.current = workbookInspectorAsked
    if (workbookShown) setWorkbookRightOpen(true)
  }, [workbookInspectorAsked, workbookShown])
  // Leaving the workbook hands the Inspector back to the PDF's selection.
  // PA-5: deps kept as in pdf-app.tsx.
  useEffect(() => {
    if (!workbookShown) setWorkbookInspection(null)
  }, [workbookShown])
  const workbookInspector = useWorkbookInspectorView()
  return {
    appSet,
    unitsProject,
    goToSheet,
    setFrameUnits: set.setFrameUnits,
    projectIssues,
    boards,
    newBoardFlow,
    levelStack,
    hasTab,
    canShowLeft,
    leftOpen,
    workbookTile,
    workbookShown,
    canShowRight,
    rightOpen,
    setRightOpen,
    workbookInspector,
  }
}
