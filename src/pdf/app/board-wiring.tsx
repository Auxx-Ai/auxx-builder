/**
 * The PDF app's side of detail boards: the open boards' stores as their tabs report them, the
 * active board (its Undo, its tab name, its canvas for the zoom commands), the board tab itself
 * (`BoardPane`), Clip to board with its picker, Clip plan's Draw a polygon and New board's Draw a
 * region (the Clip tool on a page sending regions to a board), New board's dialog, a board clip's
 * Compare of page versions, the route's board, and the agent's view of the tabs
 * (`registerAgentPdfTabs`, PDFs and boards). Kept out of `pdf-app.tsx`, which mounts what this
 * returns.
 *
 * A board edit renders only what reads it: the tab names, the active board's Undo and Redo and its
 * status bar's counts and save state are read through narrow subscriptions (`useBoardNames`,
 * `useBoardHistory`, `useBoardStatus`), so an edit does not render the whole app.
 */
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { regionBounds } from '../../board/geometry'
import type { BoardClipSource } from '../../board/model'
import type { DocumentFileHost } from '../../platform/platform'
import { type usePlatform, useProjectSheetStorage } from '../../platform/platform-context'
import { createSheetFileSource } from '../project/sheet-file-source'
import type { PdfAlignedPageRef } from '../model/page-alignment'
import { registerAgentPdfTabs } from '../../shell/agent-pdf-tabs'
import { toast } from '../../ui/components/sonner'
import { createFileInSaveInFolder } from '../../ui/save-in-row'
import {
  clipIntoBoard,
  clipPageOf,
  clipSourceOfRegion,
  pdfBoardClipTool,
} from '../board/board-clip'
import { createBoardControllers } from '../board/board-controllers'
import { BoardPane } from '../board/board-pane'
import { type BoardInspectorSlots, useBoardInspector } from '../board/inspector/board-inspector'
import { BoardMarkupSection } from '../board/inspector/board-markup-section'
import { BoardPickerDialog } from '../board/board-picker-dialog'
import { type BoardRelatedReads, BoardSidebarSections } from '../board/sidebar/board-sidebar'
import type { BoardSourcesReads } from '../board/sidebar/sources-section'
import { type BoardStore, openedBoardStore } from '../board/board-store'
import { type BoardStatus, boardItemCounts } from '../board/board-status'
import { pdfSelectionStore } from '../interaction/selection'
import type { BoardViewController } from '../board/board-view'
import { boardSettingsOfProject, createBoardInLibrary } from '../../persistence/new-board'
import type { ProjectDocument } from '../../persistence/project-document'
import type { PdfDisplayUnits } from './format'
import { type NewBoardFlowOptions, useNewBoardFlow } from '../board/use-new-board'
import type { PdfLinkPlace } from '../links/use-pdf-links'
import type { PdfDocument } from '../model/document'
import type { PdfSession } from '../session/pdf-session'
import type { SheetStore } from '../store/types'
import type { PdfSnapshotRegion } from '../tools/snapshot'
import type { PdfHostedTool } from '../tools/common'
import {
  boardDocumentId,
  openBoardIds,
  type PdfPresentation,
  type PdfWorkspaceState,
} from '../workspace/contracts'
import type { PdfWorkspaceOperations } from '../workspace/use-pdf-workspace'

/** The board Inspector's markup sections: the PDF's markup Inspector. */
const BOARD_INSPECTOR_SLOTS: BoardInspectorSlots = {
  markups: (input) => <BoardMarkupSection {...input} />,
}

/** The board of the workspace's active tab, or null when the active tab is no board. */
export const activeBoardIdOf = (workspace: PdfWorkspaceState | null): string | null =>
  workspace ? boardDocumentId(workspace.presentations[workspace.activePresentationId]) : null

type BoardStores = Readonly<Record<string, BoardStore | null>>

/** The open boards' names, by board id; renders when a name changes, not on every edit. */
function useBoardNames(stores: BoardStores): Readonly<Record<string, string>> {
  const subscribe = useMemo(
    () => (listener: () => void) => {
      const offs = Object.values(stores).flatMap((store) =>
        store ? [store.subscribe(listener)] : [],
      )
      return () => {
        for (const off of offs) off()
      }
    },
    [stores],
  )
  const key = useSyncExternalStore(subscribe, () =>
    JSON.stringify(Object.entries(stores).map(([id, store]) => [id, store?.document.name ?? null])),
  )
  return useMemo(() => {
    const names: Record<string, string> = {}
    for (const [id, name] of JSON.parse(key) as [string, string | null][])
      if (name !== null) names[id] = name
    return names
  }, [key])
}

/** Whether the board's history offers Undo and Redo; renders when either changes. */
function useBoardHistory(store: BoardStore | null): { canUndo: boolean; canRedo: boolean } {
  const key = useSyncExternalStore(store?.subscribe ?? noSubscribe, () =>
    store ? `${store.canUndo ? 1 : 0}${store.canRedo ? 1 : 0}` : '00',
  )
  return { canUndo: key[0] === '1', canRedo: key[1] === '1' }
}
const noSubscribe = () => () => {}

/**
 * The active board's status (BW5): its counts, its save state and its tab's selection count (the
 * board tab's own, not the followed PDF's); renders when one of them changes.
 */
function useBoardStatus(
  store: BoardStore | null,
  presentationId: string | null,
): BoardStatus | null {
  const selection = presentationId ? pdfSelectionStore(presentationId) : null
  const selected = useSyncExternalStore(
    selection?.subscribe ?? noSubscribe,
    () => selection?.get().ids.length ?? 0,
  )
  // Counted once per store version, not on every read of the snapshot.
  const counted = useRef<{ store: BoardStore; version: number; key: string } | null>(null)
  const key = useSyncExternalStore(store?.subscribe ?? noSubscribe, () => {
    if (!store) return ''
    const last = counted.current
    if (last?.store === store && last.version === store.snapshot) return last.key
    const next = JSON.stringify({
      counts: boardItemCounts(store.document.items),
      save: store.status,
    })
    counted.current = { store, version: store.snapshot, key: next }
    return next
  })
  return useMemo(
    () => (key ? { ...(JSON.parse(key) as Omit<BoardStatus, 'selected'>), selected } : null),
    [key, selected],
  )
}

export interface BoardWiringInput {
  workspace: PdfWorkspaceState | null
  operations: PdfWorkspaceOperations
  session: PdfSession | null
  /** The session's version (a PDF opened or edited). */
  version: number
  /** PDFs that could not be opened, by id. */
  failed: Readonly<Record<string, string>>
  library: ReturnType<typeof usePlatform>['library']
  assets: ReturnType<typeof usePlatform>['assets']
  documentFiles?: DocumentFileHost
  dark: boolean
  /**
   * The sheet store of an open view, never opening one: a clip drawn on a page names the page by
   * the store's reference (`clipPageOf`), so a project's Sheets tab saves the sheet file; New board
   * reads a tab's Floor pages and elements from its sheet files' index.
   */
  storeOf(documentId: string): Pick<SheetStore, 'refOf' | 'viewOf' | 'indexOf'> | null
  /** The PDF of the active tab, and the PDFs tabs show. */
  activeId: string | null
  activeDocument: PdfDocument | null
  shownIds: readonly string[]
  /** The route's board (`/board/$id`). */
  routeBoardId?: string
  showPlace(place: PdfLinkPlace): void
  /** Starts a tool of the app's own (the Clip tool's variants). */
  startTool(tool: PdfHostedTool<unknown>): void
  /** The set shown (New board adds its boards to it). */
  activeSet: NewBoardFlowOptions['activeSet']
  /** The project shown, or null: new boards start with its board defaults (BA11). */
  project?: ProjectDocument | null
  /** The frame's display units (BA10, BA11: the project's inside one): boards show lengths in them. */
  units?: PdfDisplayUnits
  addToSet: NewBoardFlowOptions['addToSet']
  /** Compare of a clip's page version against the current page, once its PDF is open (DB12). */
  compareVersions(document: PdfDocument, olderPageId: string, newerPageId: string): void
  /**
   * Compare of a register sheet's clip against the sheet's newer revision, its page in another
   * file: page against page across two documents (a `CompareRequest` of mode `pages`). Absent: the
   * newer revision is opened instead.
   */
  compareRevisions?(older: PdfAlignedPageRef, newer: PdfAlignedPageRef): void
  /**
   * Clip to board on a board tab: shows where to pick a source instead of drawing on the PDF behind
   * the board: the board sidebar's Sources section with its search focused.
   */
  showSources(): void
  /**
   * The board sidebar's References section is shown (the left sidebar open, the section open;
   * BW7): the active board tab's References list reads every clip's references then.
   */
  referencesShown: boolean
  /** Opens the left sidebar at the References section (true) or closes the section (BW7). */
  showReferences(open: boolean): void
  /** What the board sidebar's Sources read (BW8): the project's PDFs or the library's. */
  sourcesReads: BoardSourcesReads
  /** The project shown for the active board (`usePdfAppSet`'s `boardProject`): Related boards. */
  boardProject: BoardRelatedReads['project']
}

export function useBoardWiring(input: BoardWiringInput) {
  const { workspace, operations, session, library, activeId, activeDocument } = input
  const latest = useRef(input)
  latest.current = input
  const activeBoardId = activeBoardIdOf(workspace)
  // Project-owned sheet files: the register a clip's PDF belongs to, so a clip made of a revision
  // page follows its sheet (Clip to board, New board).
  const projectSheets = useProjectSheetStorage()
  const sheetFiles = useMemo(
    () => createSheetFileSource({ library, storage: projectSheets }),
    [library, projectSheets],
  )
  const readRegister = useCallback(
    async (documentId: string) => (await sheetFiles.registerOfDocument(documentId))?.sheets ?? null,
    [sheetFiles],
  )

  // The open boards' stores, as their tabs read them (tab names, Undo).
  const [boardStores, setBoardStores] = useState<BoardStores>({})
  const activeBoardStore = activeBoardId ? (boardStores[activeBoardId] ?? null) : null
  const names = useBoardNames(boardStores)
  const history = useBoardHistory(activeBoardStore)
  const status = useBoardStatus(
    activeBoardStore,
    activeBoardId && workspace ? workspace.activePresentationId : null,
  )
  // The board tabs' canvases: the app's zoom commands reach the active one.
  const [controllers] = useState(createBoardControllers)
  // Each board tab's tool (`BoardPane`'s `onTool`), by presentation id: the toolbar shows it pressed.
  const [boardTools, setBoardTools] = useState<Readonly<Record<string, string>>>({})
  const onBoardTool = useCallback(
    (presentationId: string, tool: string) =>
      setBoardTools((tools) =>
        tools[presentationId] === tool ? tools : { ...tools, [presentationId]: tool },
      ),
    [],
  )

  // The route's board opens as a board tab.
  const { routeBoardId } = input
  useEffect(() => {
    if (routeBoardId) operations.openBoard(routeBoardId)
  }, [routeBoardId, operations])

  // A PDF a remote agent opens goes behind the current tab; Show brings it forward. DB-6: an
  // agent's board edit opens the board behind too; its tools default to the active board.
  const agentTabs = useRef({ input, activeBoardId })
  agentTabs.current = { input, activeBoardId }
  useEffect(
    () =>
      registerAgentPdfTabs({
        has: (id) => agentTabs.current.input.shownIds.includes(id),
        isActive: (id) => agentTabs.current.input.activeId === id,
        openBehind: (id) => operations.openDocument(id, { background: true }),
        show: (id) => operations.openDocument(id),
        activeBoard: () => agentTabs.current.activeBoardId,
        hasBoard: (id) => {
          const current = agentTabs.current.input.workspace
          return !!current && openBoardIds(current).includes(id)
        },
        openBoardBehind: (id) => operations.openBoard(id, { background: true }),
      }),
    [operations],
  )

  // A board clip's Compare (DB12): the PDF is opened, then Compare of the clip's page version
  // against the current page once the PDF is in the session.
  const [versionCompare, setVersionCompare] = useState<{
    documentId: string
    olderPageId: string
    newerPageId: string
  } | null>(null)
  const { version, failed } = input
  useEffect(() => {
    if (!versionCompare || !session) return
    const document = session.get(versionCompare.documentId)?.document
    if (!document) {
      if (failed[versionCompare.documentId]) setVersionCompare(null)
      return
    }
    setVersionCompare(null)
    latest.current.compareVersions(document, versionCompare.olderPageId, versionCompare.newerPageId)
  }, [versionCompare, session, version, failed])

  // Clip to board: each region drawn asks which board takes it.
  const [boardClip, setBoardClip] = useState<{
    documentId: string
    region: PdfSnapshotRegion
  } | null>(null)
  const activeIdRef = useRef(activeId)
  activeIdRef.current = activeId
  const boardClipTool = useMemo(
    () =>
      pdfBoardClipTool((region) => {
        const documentId = activeIdRef.current
        if (documentId) setBoardClip({ documentId, region })
      }),
    [],
  )
  const clipToBoard = async (board: { id: string; name: string }) => {
    const request = boardClip
    setBoardClip(null)
    if (!request) return
    const page = clipPageOf(
      latest.current.storeOf(request.documentId),
      request.documentId,
      request.region.pageId,
    )
    try {
      await clipIntoBoard(
        library,
        board.id,
        clipSourceOfRegion(page.ref, request.region),
        page.label !== null ? `${page.label} detail` : undefined,
        readRegister,
      )
      toast.success(`Clipped to ${board.name}.`, {
        action: { label: 'Show', onClick: () => operations.openBoard(board.id) },
      })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'The clip could not be added.')
    }
  }

  // Clip plan's Draw a polygon: the Clip tool in its polygon shape, each region drawn sent to the
  // board it was started from (no picker), once the PDF is the active document.
  const clipPlanBoard = useRef<string | null>(null)
  const [pendingClipPlan, setPendingClipPlan] = useState<string | null>(null)
  const boardClipPlanTool = useMemo(
    () =>
      pdfBoardClipTool(
        (region) => {
          const documentId = activeIdRef.current
          const boardId = clipPlanBoard.current
          if (!documentId || !boardId) return
          const page = clipPageOf(latest.current.storeOf(documentId), documentId, region.pageId)
          const name = openedBoardStore(boardId)?.document.name ?? 'the board'
          void clipIntoBoard(
            library,
            boardId,
            clipSourceOfRegion(page.ref, region),
            page.label !== null ? `${page.label} plan` : undefined,
            readRegister,
          ).then(
            () =>
              toast.success(`Clipped to ${name}.`, {
                action: { label: 'Show', onClick: () => operations.openBoard(boardId) },
              }),
            (error: unknown) =>
              toast.error(error instanceof Error ? error.message : 'The clip could not be added.'),
          )
        },
        { polygon: true },
      ),
    [library, operations, readRegister],
  )
  useEffect(() => {
    if (!pendingClipPlan || pendingClipPlan !== activeId || !activeDocument) return
    setPendingClipPlan(null)
    latest.current.startTool(boardClipPlanTool as unknown as PdfHostedTool<unknown>)
  })
  // New board › Element › Draw a region: the Clip tool's polygon; the first region drawn makes the
  // Element board.
  const elementRegion = useRef<
    | ((region: { documentId: string; pageId: string; region: BoardClipSource['region'] }) => void)
    | null
  >(null)
  const [pendingElementRegion, setPendingElementRegion] = useState<string | null>(null)
  const boardElementRegionTool = useMemo(
    () =>
      pdfBoardClipTool(
        (region) => {
          const done = elementRegion.current
          elementRegion.current = null
          const documentId = activeIdRef.current
          if (!done || !documentId) return
          const page = clipPageOf(latest.current.storeOf(documentId), documentId, region.pageId)
          done({
            documentId: page.ref.documentId,
            pageId: region.pageId,
            region: clipSourceOfRegion(page.ref, region).region,
          })
        },
        { element: true },
      ),
    [],
  )
  useEffect(() => {
    if (!pendingElementRegion || pendingElementRegion !== activeId || !activeDocument) return
    setPendingElementRegion(null)
    latest.current.startTool(boardElementRegionTool as unknown as PdfHostedTool<unknown>)
  })

  // New board with a type: the dialog, the recipes, the boards added to the shown set.
  const newBoardFlow = useNewBoardFlow({
    library,
    assets: input.assets,
    projectSheets,
    liveDocument: (id) => session?.get(id)?.document ?? null,
    activeDocumentId: activeId,
    activeSet: input.activeSet,
    addToSet: input.addToSet,
    boardSettings: () => boardSettingsOfProject(latest.current.project),
    ...(input.units && { units: input.units }),
    openBoard: (id) => operations.openBoard(id),
    sheetStoreOf: (id) => latest.current.storeOf(id),
    onCreated: (board) => {
      const { documentFiles } = latest.current
      if (documentFiles)
        void createFileInSaveInFolder(documentFiles, board.documentId, 'board', board.name).catch(
          () => {},
        )
    },
    drawRegion: (documentId, onRegion) => {
      elementRegion.current = onRegion
      operations.openDocument(documentId)
      setPendingElementRegion(documentId)
    },
  })

  /** A clip's source page (DB5): the PDF's tab comes forward, its page fitted to the region. */
  const openSource = (documentId: string, pageId: string, region: BoardClipSource['region']) => {
    operations.openDocument(documentId)
    const box = regionBounds(region)
    latest.current.showPlace({
      documentId,
      pageId,
      view: null,
      region: {
        minX: box.x,
        minY: box.y,
        maxX: box.x + box.width,
        maxY: box.y + box.height,
      },
    })
  }

  // The Inspector on the active board tab.
  const inspector = useBoardInspector({
    store: activeBoardStore,
    presentationId: activeBoardId && workspace ? workspace.activePresentationId : null,
    onOpenSource: (clip) =>
      openSource(clip.source.documentId, clip.source.pageId, clip.source.region),
    // Markups in the PDF's own markup Inspector on the board page document.
    slots: BOARD_INSPECTOR_SLOTS,
  })

  /** A detail board's tab: its own canvas, its clips drawn from the library's PDFs. */
  const renderBoard = (presentation: PdfPresentation): ReactNode | null => {
    const board = boardDocumentId(presentation)
    if (!board || !session) return null
    return (
      <BoardPane
        presentation={presentation}
        boardId={board}
        operations={operations}
        dark={input.dark}
        controllers={controllers}
        onTool={onBoardTool}
        referencesShown={
          !!workspace && workspace.activePresentationId === presentation.id && input.referencesShown
        }
        onShowReferences={(open) => latest.current.showReferences(open)}
        {...(input.units && { units: input.units })}
        liveDocument={(id) => session.get(id)?.document ?? null}
        liveVersion={version}
        sharedReader={(document, holder) => session.sharedReader(document, holder)}
        onOpenSource={openSource}
        onDrawClipPlan={(boardId, documentId, pageId) => {
          clipPlanBoard.current = boardId
          if (pageId) latest.current.showPlace({ documentId, pageId, view: null })
          else operations.openDocument(documentId)
          setPendingClipPlan(documentId)
        }}
        onCompareVersion={(documentId, olderPageId, newerPageId, newerDocumentId) => {
          // A register sheet's newer revision in another file: page against page across the two
          // documents, else the newer revision shown.
          if (newerDocumentId && newerDocumentId !== documentId) {
            const { compareRevisions } = latest.current
            if (compareRevisions)
              compareRevisions(
                { documentId, pageId: olderPageId },
                { documentId: newerDocumentId, pageId: newerPageId },
              )
            else
              latest.current.showPlace({
                documentId: newerDocumentId,
                pageId: newerPageId,
                view: null,
              })
            return
          }
          operations.openDocument(documentId)
          setVersionCompare({ documentId, olderPageId, newerPageId })
        }}
        onStore={(store) =>
          setBoardStores((current) => ({
            ...current,
            [board]: store ?? openedBoardStore(board),
          }))
        }
      />
    )
  }

  /**
   * The left sidebar's sections on board tab `presentation`: References, Sources, Contents and
   * Related boards, `query` the sidebar's search.
   */
  const renderSidebar = (presentation: PdfPresentation, query: string): ReactNode => (
    <BoardSidebarSections
      presentationId={presentation.id}
      query={query}
      reads={input.sourcesReads}
      related={{
        project: input.boardProject,
        library,
        openBoard: (id) => operations.openBoard(id),
      }}
    />
  )

  const dialogs = (
    <>
      {newBoardFlow.dialog}
      {boardClip && (
        <BoardPickerDialog
          listLibrary={() => library.listLibrary()}
          openFirst={workspace ? openBoardIds(workspace) : []}
          description="Choose the board to place this region on. It shows the page live."
          createBoard={async (name) => {
            const board = await createBoardInLibrary(
              library,
              name,
              undefined,
              boardSettingsOfProject(latest.current.project),
            ).catch((error: unknown) => (error instanceof Error ? error.message : String(error)))
            if (typeof board === 'string') return board
            // Made inside a project, the board is part of it.
            const { activeSet, addToSet } = latest.current
            const refusal =
              activeSet &&
              (await addToSet(activeSet.id, {
                id: board.documentId,
                name: board.name,
                kind: 'board',
              }))
            if (refusal) toast.warning(`Not added to ${activeSet.name}: ${refusal}`)
            return { id: board.documentId }
          }}
          onPick={(board) => void clipToBoard(board)}
          onClose={() => setBoardClip(null)}
        />
      )}
    </>
  )

  return {
    activeBoardId,
    /** Whether the active board's history offers Undo and Redo. */
    history,
    /**
     * The active board's item counts, selection count and save state (the board status bar, BW5),
     * or null while no board tab is active or its board is not read yet.
     */
    status,
    /** A board tab's name, once its board is read. */
    boardName: (id: string): string | undefined => names[id],
    /** The active board tab's tool (`BoardPane`'s `onTool`), or null when no board tab is active. */
    activeTool:
      activeBoardId && workspace ? (boardTools[workspace.activePresentationId] ?? 'select') : null,
    /** The active board tab's canvas (the toolbar's zoom, Fit), or undefined. */
    activeController: (): BoardViewController | undefined =>
      activeBoardId && workspace ? controllers.get(workspace.activePresentationId) : undefined,
    undo: () => (activeBoardId ? openedBoardStore(activeBoardId)?.undo() : undefined),
    redo: () => (activeBoardId ? openedBoardStore(activeBoardId)?.redo() : undefined),
    /** Starts Clip to board (`CB`); on a board tab it shows the sources instead (BW3). */
    startClipToBoard: () =>
      activeBoardIdOf(latest.current.workspace)
        ? latest.current.showSources()
        : latest.current.startTool(boardClipTool as unknown as PdfHostedTool<unknown>),
    newBoardFlow,
    /** The Inspector's board view for the display units, or null when no board tab is active. */
    inspector,
    renderBoard,
    renderSidebar,
    dialogs,
  }
}
