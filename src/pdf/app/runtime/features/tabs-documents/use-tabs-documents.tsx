/**
 * The tabs and documents feature's thin hooks. The root calls them at the places their code stood,
 * because that code is interleaved with other clusters' and the order of the effects is what keeps
 * the behaviour:
 *
 * 1. `useTabsDocuments`: the feature, before `usePdfWorkspace` (which takes `copyDocumentOf`).
 * 2. `useSheetStoresCore`: the documents' failures and readers, and the sheet stores.
 * 3. `useTabViewMaps`: the per-tab view maps (`tabCell`s) with the root's setters and lookups.
 * 4. `useActiveTab`, then `useActiveTabStatus` after `useDocumentFile`: the active tab, its cloud
 *    working copy and why editing is refused.
 * 5. `useDocumentLifecycle`: open, import, readers, warmers, form fields, tabs closed for a
 *    project or file gone.
 * 6. `useTabLifecycle`: project and workspace put-aside, closing sessions, route reporting, the
 *    file commands.
 *
 * Every effect stays a React effect with its dependency array as it was in the root.
 */
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useSyncExternalStore,
} from 'react'
import { useEditor } from '../../../../../runtime/react/use-editor'
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import type { PdfReader } from '../../../../../integrations/pdf'
import type { LibraryEntry } from '../../../../../persistence/library-entry'
import { sheetPreviewStore } from '../../../../../persistence/sheet-preview-store'
import type { Platform } from '../../../../../platform/platform'
import {
  onWorkspaceSwitch,
  useActiveWorkspace,
  type WorkspaceId,
} from '../../../../../shell/active-workspace'
import { closedIds, noteDocumentTabsClosed } from '../../../../../shell/document-tabs-closed'
import { usePdfLive } from '../../../../live/use-pdf-live'
import { onSampleRequest, takeSampleRequest } from '../../../../../shell/getting-started/store'
import {
  type LibraryListing,
  libraryEntriesStore,
  useLibraryEntries,
} from '../../../../../shell/library-store'
import {
  projectLeft,
  projectsLeftSnapshot,
  subscribeProjectsLeft,
} from '../../../../../shell/project-routes'
import { projectOfSheetsTab, tabOutsideProject } from '../../../../../shell/project-sheets-route'
import {
  type AsideDocument,
  createWorkspaceAside,
  documentsLeaving,
  forgetGoneWorkspaces,
  keepsSessionsAside,
  onWorkspacesGone,
  putsAside,
  staysIn,
  switchWorkspaceResolver,
  workspaceResolver,
} from '../../../../../shell/workspace-aside'
import { CLOUD_PAUSING_STATES, useCloudDocument } from '../../../../../ui/cloud-document'
import { toast } from '../../../../../ui/components/sonner'
import { usePersonalOrganizationIds } from '../../../../../ui/workspace-of'
import { seamRecutMutation } from '../../../../commands/seam-items'
import { sessionFormFieldCache } from '../../../../forms/field-cache'
import { documentFillIndex } from '../../../../forms/owned-fill-index'
import { pdfDrawingKey } from '../../../../import/drawing-copy'
import type { PdfDocument } from '../../../../model/document'
import { serializePdfDocument } from '../../../../model/serialization'
import { isEmptySheetsView, ProjectSheetsEmpty } from '../../../../project/project-sheets-empty'
import type { PdfReaderHandle, PdfSession } from '../../../../session/pdf-session'
import type { SeamFrame } from '../../../../takeoff/seam-cut'
import { categoryValueReader } from '../../../../takeoff/category-hide-isolate'
import { zoneChoiceFields } from '../../../../takeoff/zones'
import { type PdfPageHighlight, releasePageTiles } from '../../../../view'
import { EMPTY_HIDE_ISOLATE, type HideIsolateState } from '../../../../view/hide-isolate'
import { EMPTY_REVEAL_HIDDEN } from '../../../../view/hide-isolate-reveal'
import { lockedMarkupIds, NO_PICK_LOCKS, type PickLocks } from '../../../../view/pick-locks'
import { warmableFileKey } from '../../../../view/picture-warmer'
import { activePdfDocumentId, openBoardIds, pdfTabsClosing } from '../../../../workspace/contracts'
import type { usePdfWorkspace } from '../../../../workspace/use-pdf-workspace'
import { PDF_NO_SHEETS_REASON } from '../../../actions'
import { useCloudSignedOutTabs } from '../../../app-effects/use-cloud-signed-out'
import { useFormNotices } from '../../../app-effects/use-form-notices'
import { usePictureWarmer } from '../../../app-effects/use-picture-warmer'
import { withMapEntry, withTabEntry } from '../../../app-helpers'
import { importAtOpen, documentsToImport } from '../../../import-at-open'
import { IssuedSetBanner } from '../../../issued-set-banner'
import { releaseReaderLinework } from '../../../measure-wiring'
import type { PdfAppProps } from '../../../pdf-app-support/props'
import { ProjectSheetsReports } from '../../../project-sheets-status-control'
import { readerOpenOrder, shownPdfDocumentIds, whenIdle } from '../../../reader-order'
import {
  PROJECT_SHEETS_OFF_MESSAGE,
  projectFlushMessage,
  useProjectTabsInput,
} from '../../../use-project-tabs'
import { type SheetStores, useSheetStores } from '../../../use-sheet-stores'
import type { PdfAppRuntime } from '../../core'
import {
  createTabsDocumentsFeature,
  PROJECT_ASIDE_DELAY_MS,
  type PdfWorkspaceOperations,
  type TabsDocumentsApi,
  type TabsDocumentsDeps,
  tabResolver,
  viewOnlyOf,
} from './tabs-documents'

const tabsDocumentsFeature = createTabsDocumentsFeature({ toast })

type PdfWorkspaceState = ReturnType<typeof usePdfWorkspace>['state']
type PdfPageStore = ReturnType<typeof usePdfWorkspace>['pageStore']

/** 1. The feature, once per runtime; `deps` is read at call time (getters for later names). */
export function useTabsDocuments(runtime: PdfAppRuntime, deps: TabsDocumentsDeps) {
  return useRuntimeFeature(runtime, tabsDocumentsFeature, deps)
}

/** 2. The documents' failures and readers, and one sheet store per open document (SH7). */
export function useSheetStoresCore(
  runtime: PdfAppRuntime,
  tabsDocuments: TabsDocumentsApi,
  input: {
    readonly session: PdfSession | null
    readonly platform: Platform
    /** The stitched plan of the active tab as takeoff is cut by it. */
    readonly stitchSeam: { readonly current: { tabId: string; frame: SeamFrame } | null }
  },
) {
  const { session, platform, stitchSeam } = input
  const failed = useEditor(tabsDocuments.failed)
  const readers = useEditor(tabsDocuments.readers)
  const { readerFileKeys } = tabsDocuments
  /**
   * One sheet store per open document (`PS-1` step 4): the view, page contents, queries, cascades
   * and commands handed out below come from it.
   */
  const sheetStores = useSheetStores(
    session,
    readers,
    (reader) => readerFileKeys.current.get(reader),
    // A project's sheets as one tab (`PS-7` wiring): its project store's autosave reports here when
    // it meets another writer or fails.
    useProjectTabsInput(session, platform, (result) => {
      const message = projectFlushMessage(result)
      if (message) toast.error(message, { id: 'project-sheets-save' })
    }),
    // Every edit on the stitched tab: a reshaped linked item is cut again, and an unlinked takeoff
    // the edit changed on any sheet of the plan is split at the seams. What a tool's finish
    // (`seamCutMutation`) or a stitched edit already cut is not cut twice.
    (id, mutate) => {
      const seam = stitchSeam.current
      return seam && seam.tabId === id ? seamRecutMutation(mutate, seam.frame) : mutate
    },
  )
  // The runtime's reference (core.ts): `copyDocumentOf` and `sheetQueryOf` read it. The stores
  // are one object for the mount (a kept `api` in `useSheetStores`), so this writes once.
  if (runtime.refs.sheetStores !== sheetStores) runtime.refs.sheetStores = sheetStores
  /**
   * A project's sheets tab (`PS-7` wiring): its pane, and its store's job failures and refused
   * register Undo/Redo as toasts. The store's status is the status bar's and nothing is drawn over
   * the canvas (the sheets bar is gone).
   */
  const withProjectSheets = (documentId: string, pane: ReactNode) => {
    const tab = sheetStores.projectTab(documentId)
    const store = tab?.store()
    if (!tab || !store) return pane
    return (
      <div className="relative h-full w-full" data-project-sheets={tab.projectId}>
        {pane}
        {isEmptySheetsView(sheetStores.viewOf(documentId)) && (
          <ProjectSheetsEmpty tab={tab} onOpenDocument={tabsDocuments.showLibraryDocument} />
        )}
        <IssuedSetBanner tab={tab} />
        <ProjectSheetsReports
          tab={tab}
          store={store}
          onMessage={(message) => toast.error(message)}
        />
      </div>
    )
  }
  return {
    failed,
    setFailed: tabsDocuments.setFailed,
    readers,
    setReaders: tabsDocuments.setReaders,
    readerFileKeys,
    sheetStores,
    sheetQueryOf: tabsDocuments.sheetQueryOf,
    withProjectSheets,
  }
}

/** 3. The per-tab view maps, with the setters and lookups the root used on its `useState`s. */
export function useTabViewMaps(
  tabsDocuments: TabsDocumentsApi,
  /** Read at call time (the root declares it later: pass a getter). */
  input: { readonly activePresentationId: string | null },
) {
  const { sets, records, colorBy, patternBy, newHiddenTabs } = tabsDocuments
  const valuesHiddenIn = useEditor(sets.valuesHidden.cell.map, sets.valuesHidden.viewOf)
  const linksShownIn = useEditor(sets.linksShown.cell.map, sets.linksShown.viewOf)
  const notePopupsHiddenIn = useEditor(sets.notePopupsHidden.cell.map, sets.notePopupsHidden.viewOf)
  const commentsOpenIn = useEditor(sets.commentsOpen.cell.map, sets.commentsOpen.viewOf)
  const setCommentsOpenIn = sets.commentsOpen.set
  const setCommentsOpen = (documentId: string, open: boolean) =>
    setCommentsOpenIn((current) => {
      if (current.has(documentId) === open) return current
      const next = new Set(current)
      if (open) next.add(documentId)
      else next.delete(documentId)
      return next
    })
  const colorByIn = useEditor(colorBy.cell.map)
  const patternByIn = useEditor(patternBy.cell.map)
  /** A tab's set in a per-tab "by" map (Color by, Pattern by), while its document still has the set. */
  const tabSetOf = (
    byIn: ReadonlyMap<string, string>,
    presentationId: string | null,
    document: PdfDocument | null | undefined,
  ) => {
    const setId = presentationId ? byIn.get(presentationId) : undefined
    return setId && document && zoneChoiceFields(document).some((field) => field.id === setId)
      ? setId
      : undefined
  }
  /** Sets the active tab's entry of a per-tab "by" map to `setId`; null: takes it out. */
  const setActiveTabSet = (setByIn: typeof colorBy.set, setId: string | null) => {
    const id = input.activePresentationId
    if (!id) return
    setByIn((current) => withMapEntry(current, id, setId))
  }
  const takeoffTabs = useEditor(records.takeoff.cell.map, records.takeoff.viewOf)
  const categoryTabs = useEditor(records.category.cell.map, records.category.viewOf)
  const zoneScopeTabs = useEditor(records.zoneScope.cell.map, records.zoneScope.viewOf)
  const hideIsolateTabs = useEditor(records.hideIsolate.cell.map, records.hideIsolate.viewOf)
  const setHideIsolateTabs = records.hideIsolate.set
  const pickLockTabs = useEditor(records.pickLocks.cell.map, records.pickLocks.viewOf)
  const setPickLockTabs = records.pickLocks.set
  const revealTabs = useEditor(records.reveal.cell.map, records.reveal.viewOf)
  const pickLocksOf = (presentationId: string): PickLocks =>
    pickLockTabs[presentationId] ?? NO_PICK_LOCKS
  return {
    valuesHiddenIn,
    setValuesHiddenIn: sets.valuesHidden.set,
    linksShownIn,
    setLinksShownIn: sets.linksShown.set,
    notePopupsHiddenIn,
    setNotePopupsHiddenIn: sets.notePopupsHidden.set,
    commentsOpenIn,
    setCommentsOpenIn,
    setCommentsOpen,
    colorByIn,
    setColorByIn: colorBy.set,
    patternByIn,
    setPatternByIn: patternBy.set,
    tabSetOf,
    setActiveTabSet,
    /** A tab's Color by set, while its document still has the set. */
    colorByOf: (presentationId: string | null, document: PdfDocument | null | undefined) =>
      tabSetOf(colorByIn, presentationId, document),
    /** Colors the active tab by category set `setId` (View › Color by, the Categories section); null: by condition. */
    colorActiveTabBy: (setId: string | null) => setActiveTabSet(colorBy.set, setId),
    /** A tab's Pattern by set, while its document still has the set. */
    patternByOf: (presentationId: string | null, document: PdfDocument | null | undefined) =>
      tabSetOf(patternByIn, presentationId, document),
    /** Hatches the active tab by category set `setId` (View › Pattern by); null: own patterns. */
    patternActiveTabBy: (setId: string | null) => setActiveTabSet(patternBy.set, setId),
    takeoffTabs,
    setTakeoffTabs: records.takeoff.set,
    categoryTabs,
    setCategoryTabs: records.category.set,
    zoneScopeTabs,
    setZoneScopeTabs: records.zoneScope.set,
    hideIsolateTabs,
    setHideIsolateTabs,
    hideIsolateOf: (presentationId: string): HideIsolateState =>
      hideIsolateTabs[presentationId] ?? EMPTY_HIDE_ISOLATE,
    updateHideIsolate: (
      presentationId: string,
      update: (state: HideIsolateState) => HideIsolateState,
    ) =>
      setHideIsolateTabs((tabs) => withTabEntry(tabs, presentationId, EMPTY_HIDE_ISOLATE, update)),
    pickLockTabs,
    setPickLockTabs,
    pickLocksOf,
    updatePickLocks: (presentationId: string, update: (locks: PickLocks) => PickLocks) =>
      setPickLockTabs((tabs) => withTabEntry(tabs, presentationId, NO_PICK_LOCKS, update)),
    /** The markups a tab's locks leave out of picking (`PdfPickSkip.ids`). */
    lockedIdsOf: (presentationId: string, document: PdfDocument) =>
      lockedMarkupIds(
        pickLocksOf(presentationId),
        document.records.markups,
        categoryValueReader(document),
        document.revisionId,
      ),
    revealTabs,
    setRevealTabs: records.reveal.set,
    revealOf: (presentationId: string) => revealTabs[presentationId] ?? false,
    newHiddenTabs,
    newIdsOf: (presentationId: string) =>
      newHiddenTabs.current.get(presentationId) ?? EMPTY_REVEAL_HIDDEN.newIds,
  }
}

/**
 * 4a. The active tab: its document id, its view, and the followed presentation (the runtime's
 * active tab, which `tabCell.active()` reads, follows it before paint).
 */
export function useActiveTab(
  runtime: PdfAppRuntime,
  input: { readonly workspace: PdfWorkspaceState; readonly sheetStores: SheetStores },
) {
  const { workspace, sheetStores } = input
  const activeId = workspace ? activePdfDocumentId(workspace) : null
  // Markup editing works in the followed pages tab: the active one, or with the Markups List
  // active the pages tab last active, whose document the list shows (L6).
  const activePresentationId = workspace?.followedPresentationId ?? null
  useLayoutEffect(
    () => runtime.tabs.setActiveTab(activePresentationId),
    [runtime, activePresentationId],
  )
  return {
    activeId,
    /** The active tab's view as its sheet store shows it now (a project tab's scroll). */
    activeView: () => sheetStores.viewOf(activeId),
    activePresentationId,
  }
}

/**
 * 4b. The active tab's cloud working copy, why editing is refused on it, its store and view, and
 * the commands that open a library document.
 */
export function useActiveTabStatus(
  tabsDocuments: TabsDocumentsApi,
  input: {
    readonly session: PdfSession | null
    readonly sheetStores: SheetStores
    readonly activeId: string | null
    readonly activeView: () => PdfDocument | null
    /** The active presentation and its page store: the live PDF's presence page. */
    readonly pageStore?: PdfPageStore
    readonly activePresentationId?: string | null
  },
) {
  const { session, sheetStores, activeId, activeView } = input
  // A cloud document's working copy: its sync status beside the save status, and a conflict, a
  // viewer's copy or a removed membership pauses saving.
  const cloudDocument = useCloudDocument(
    activeId,
    {
      pause: (message) => {
        if (session && activeId) session.pause(activeId, message)
      },
      current: () => {
        const open = activeId ? session?.get(activeId) : undefined
        return open ? JSON.parse(serializePdfDocument(open.document)) : undefined
      },
      viewOnly: (reason) => {
        if (!session || !activeId) return
        // Read-only by this tab's choice is not the cloud's to lift.
        if (reason === null && session.readOnly(activeId)) return
        session.setViewOnly(activeId, reason)
      },
      // A cloud project's Reviewer (PA6): markups, comments and statuses only (the history's gate).
      reviewer: (reason) => {
        if (session && activeId) session.setReviewer(activeId, reason)
      },
      // Restored from the Library's version history.
      reloaded: () => {
        if (session && activeId) void session.reload(activeId)
      },
    },
    activeId && session ? session.status(activeId).state : undefined,
    'pdf',
  )
  // A cloud PDF edited live by replay, behind `livePdf`.
  usePdfLive({
    session,
    id: activeId,
    cloudDocument,
    pageStore: input.pageStore,
    presentationId: input.activePresentationId,
  })
  /**
   * Why the active PDF is view only (a cloud viewer's copy), or null. Its history refuses every
   * command with this reason (`PdfSession.setViewOnly`); the UI here only follows it: drawing
   * tools, editing actions and the markup inspector are off.
   */
  const viewOnly = viewOnlyOf(session, sheetStores, activeId)
  /**
   * A project's Sheets tab with no sheet to show (`ProjectSheetsEmpty` over its stand-in page):
   * the actions a view-only PDF refuses are refused and disabled with this reason too.
   */
  const noSheets =
    activeId && sheetStores.projectTab(activeId) && isEmptySheetsView(activeView())
      ? PDF_NO_SHEETS_REASON
      : null
  /** The active tab's store (SH7) and its view (the document itself for a single PDF). */
  const activeStore = sheetStores.storeFor(activeId)
  return {
    cloudDocument,
    viewOnly,
    noSheets,
    /** Why editing is refused on the active tab: view only, or no sheet to edit. */
    editRefusal: viewOnly ?? noSheets,
    showLibraryDocument: tabsDocuments.showLibraryDocument,
    openRecent: tabsDocuments.openRecent,
    switchToDesign: tabsDocuments.switchToDesign,
    leaveForEstimator: tabsDocuments.leaveForEstimator,
    activeStore,
    activeDocument: activeStore?.viewOf() ?? null,
    // The project whose own view the tab is (a project's Sheets tab); null for a single PDF. SG-15:
    // known from the tab before its store opens (no null first, no flicker).
    activeProjectId: sheetStores.projectIdOf(activeId),
  }
}

/**
 * 5. Documents: the route's opens, every shown document opens once, the import at open, the
 * readers, the picture warmer, the form fields, and the tabs that close for a project or file
 * gone or a project left.
 */
export function useDocumentLifecycle(
  tabsDocuments: TabsDocumentsApi,
  input: {
    readonly routeDocumentId: string | undefined
    readonly operations: PdfWorkspaceOperations
    readonly session: PdfSession | null
    readonly version: number
    readonly workspace: PdfWorkspaceState
    readonly pageStore: PdfPageStore
    readonly shownIds: readonly string[]
    readonly shownKey: string
    readonly sheetStores: SheetStores
    readonly library: Platform['library']
    readonly failed: Readonly<Record<string, string>>
    readonly readers: Readonly<Record<string, PdfReaderHandle>>
  },
) {
  const {
    routeDocumentId,
    operations,
    session,
    version,
    workspace,
    pageStore,
    shownIds,
    shownKey,
    sheetStores,
    library,
    failed,
    readers,
  } = input
  const { setFailed, setReaders, readerFileKeys, closedForLeave, openTabsRef, shownSetMembers } =
    tabsDocuments
  // The route's document opens as a tab.
  useEffect(() => {
    if (routeDocumentId) operations.openDocument(routeDocumentId)
  }, [routeDocumentId, operations])
  // New › Detail board opens the New board dialog; the route's board opens as a board tab: both in
  // `useBoardWiring`.

  // Every document a tab shows is opened in the session once (reload restores the tabs).
  const opening = useRef(new Set<string>())
  useEffect(() => {
    if (!session) return
    for (const id of shownIds) {
      if (session.get(id) || opening.current.has(id) || failed[id]) continue
      // A project's sheets (`PS-7` wiring): its tab opens the project store, not a library PDF.
      if (projectOfSheetsTab(id)) {
        // The one place a shown Sheets tab is made (lookups never make one, STB8).
        const tab = sheetStores.openProjectTab(id)
        if (!tab)
          setFailed((current) => ({
            ...current,
            [id]: PROJECT_SHEETS_OFF_MESSAGE,
          }))
        else
          void tab.ready.then(() => {
            const failure = tab.failed()
            if (failure) setFailed((current) => ({ ...current, [id]: failure }))
          })
        continue
      }
      opening.current.add(id)
      void session.open(id).then((result) => {
        opening.current.delete(id)
        if (result.status === 'opened') {
          // Another tab has it open: a notice with its choices, not a toast.
          for (const notice of result.notices)
            if (notice.kind !== 'open-elsewhere') toast.warning(notice.message)
        } else setFailed((current) => ({ ...current, [id]: result.message }))
      })
    }
    // `version`: a document the session closed elsewhere is opened again while a tab shows it.
  }, [session, shownKey, failed, version])

  // The import at open: an open document not imported yet has its file's annotations made markups
  // once per tab, its pages shown read-only meanwhile; a toast tells the progress and how many
  // markups became editable. A document whose file is missing waits until it is supplied.
  const importsStarted = useRef(new Set<string>())
  useEffect(() => {
    if (!session) return
    for (const id of documentsToImport(session, importsStarted.current)) {
      importsStarted.current.add(id)
      void importAtOpen(session, id, {
        progress: (key, message) => toast.loading(message, { id: key }),
        done: (key, kind, message) =>
          kind ? toast[kind](message, { id: key }) : toast.dismiss(key),
        failed: (key, message) => toast.error(message, { id: key }),
      }).then((result) => {
        // Tried again with a later change (the file supplied, the document opened again).
        if (result.status === 'skipped' && result.reason !== 'done')
          importsStarted.current.delete(id)
      })
    }
    for (const id of importsStarted.current)
      if (!session.get(id) && !session.isImporting(id)) importsStarted.current.delete(id)
  }, [session, version])

  // Each open document's reader, shared by its tabs; released with the document. Adding pages (and
  // undoing it) changes the document's source file: its reader is asked for again. The documents
  // the tiles show are asked for first, the other restored tabs' one at a time when the page is
  // idle; a tab shown meanwhile asks at once.
  const requested = useRef(new Map<string, string>())
  const readersLater = useRef<(() => void) | null>(null)
  const readerShownIds = useMemo(
    () => (workspace ? shownPdfDocumentIds(workspace) : []),
    [workspace],
  )
  const readerShownKey = readerShownIds.join('\u0000')
  useEffect(() => {
    if (!session) return
    /** The drawing key the document's reader is (to be) asked for, or undefined when current. */
    const wanted = (id: string) => {
      // The drawing copy's id when the document has one: an import that writes it asks for the
      // reader again; so does adopting the form (or undoing it, FA18), whose pages are drawn
      // without widgets.
      const document = session.get(id)?.document
      const assetId = document ? pdfDrawingKey(document) : undefined
      return assetId && requested.current.get(id) !== assetId ? assetId : undefined
    }
    const request = (id: string) => {
      const assetId = wanted(id)
      if (!assetId) return
      requested.current.set(id, assetId)
      session.reader(id).then(
        (reader) => {
          if (requested.current.get(id) === assetId) {
            readerFileKeys.current.set(reader, assetId)
            setReaders((current) => ({ ...current, [id]: reader }))
          }
        },
        // A missing file is said by the document's notice; the pages show white.
        () => {
          if (requested.current.get(id) === assetId) requested.current.delete(id)
        },
      )
    }
    const order = readerOpenOrder(session.openIds, readerShownIds)
    for (const id of order.now) request(id)
    readersLater.current?.()
    readersLater.current = null
    const queue = order.later.filter((id) => wanted(id))
    const next = () => {
      const id = queue.shift()
      if (id === undefined) {
        readersLater.current = null
        return
      }
      request(id)
      readersLater.current = whenIdle(next)
    }
    if (queue.length) readersLater.current = whenIdle(next)
    for (const id of requested.current.keys())
      if (!session.get(id)) {
        requested.current.delete(id)
        setReaders(({ [id]: _closed, ...rest }) => rest)
      }
  }, [session, version, readerShownKey])
  useEffect(() => () => readersLater.current?.(), [])
  // The picture warmer: each shown document's reader draws the pictures of the pages not asked for
  // yet while the view rests; ended with the reader or when the tab is not shown. Dropped or
  // library files only (a hash key; an owned form's copy has values on its pages).
  usePictureWarmer({
    readers,
    readerShownIds,
    readerShownKey,
    readerFileKeys,
    workspace,
    session,
    pageStore,
  })
  // The picture store's size limit and release spare every open document's pictures; the same hash
  // key `put` is keyed by (`sheet-previews.ts`, the warmer). The readers are the runtime's (no
  // `readersRef` bridge).
  useEffect(() => {
    sheetPreviewStore().holdOpen(() =>
      Object.values(tabsDocuments.readers.get()).flatMap((reader) => {
        const key = readerFileKeys.current.get(reader)
        return key && warmableFileKey(key) ? [key] : []
      }),
    )
  }, [])
  // A closed document's linework readings are aborted with its reader.
  const previousReaders = useRef(readers)
  useEffect(() => {
    for (const [id, reader] of Object.entries(previousReaders.current))
      if (readers[id] !== reader) releaseReaderLinework(reader)
    previousReaders.current = readers
  }, [readers])
  // Form values (`FORM-c`): each open document's values drawn by its reader. The source's fields
  // (from the original source's bytes, not the drawing copy) say which pages a change draws anew,
  // and the field layer picks and fills them (`FORM-e`).
  const formFieldCache = useMemo(() => (session ? sessionFormFieldCache(session) : null), [session])
  const [formFieldsRead, formFieldsChanged] = useReducer((n: number) => n + 1, 0)
  useEffect(() => formFieldCache?.subscribe(formFieldsChanged), [formFieldCache])
  // The form notices, once per document in this session: scripts that do not run, an XFA form, an
  // encrypted file whose fields are shown read-only.
  useFormNotices({ session, readers, formFieldCache, formFieldsRead })
  /**
   * A document's form fields: its owned form's (FA17, as the fill layer reads them), else its
   * source's; null while read, on an error or without a form.
   */
  const formFieldsOf = (document: PdfDocument | null | undefined) => {
    // A store without form fields (a project's sheets) reads none: its view's source is no file.
    if (!document || sheetStores.storeFor(document.documentId)?.capabilities.forms === false)
      return null
    const state = formFieldCache?.state(document.source.assetId)
    return documentFillIndex(document, state?.status === 'ready' ? state.index : null)
  }
  const releaseTiles = useCallback(
    (documentId: string) => {
      const reader = readers[documentId]
      if (reader) releasePageTiles(reader as PdfReader)
    },
    [readers],
  )

  // Signed out, the tabs of cloud PDFs close (Recent lists); their working copies stay in the
  // library, hidden until the next sign-in.
  useCloudSignedOutTabs({ shownIds, shownKey, operations })
  // A tab whose document left the library closes, so the app never shows it again (kept while
  // hidden, restored on reload) and lands on its welcome when none is left: a project's sheets
  // tab once its project is in Trash or gone, a PDF that failed to open once it is. Checked
  // against a fresh listing first, so a document just made is never closed by a stale one.
  const listing = useLibraryEntries(library)
  useEffect(() => {
    if (!listing.loaded || listing.failed) return
    const gone = (entries: readonly LibraryEntry[]) => {
      const byId = new Map(entries.map((entry) => [entry.id, entry]))
      return shownIds.filter((id) => {
        const projectId = projectOfSheetsTab(id)
        const entry = byId.get(projectId ?? id)
        return (projectId || failed[id]) && (!entry || entry.trashed)
      })
    }
    if (!gone(listing.entries).length) return
    let live = true
    void libraryEntriesStore(library)
      .fresh()
      .then((fresh) => {
        if (!live || fresh.failed) return
        for (const id of gone(fresh.entries)) operations.closeDocument(id)
      })
    return () => {
      live = false
    }
  }, [listing, shownKey, failed])
  // Leaving a project (the switcher's apps, the overview's Close project) closes its Sheets tab: the
  // tab belongs to the project, and as the active tab it would take the route back into it.
  const projectsLeft = useSyncExternalStore(
    subscribeProjectsLeft,
    projectsLeftSnapshot,
    projectsLeftSnapshot,
  )
  // A tab closed so is not followed by the route either: the shell is taking the route elsewhere
  // (the next active tab reported now would win over it), see the report in `useTabLifecycle`.
  useEffect(() => {
    for (const id of shownIds) {
      const projectId = projectOfSheetsTab(id)
      if (projectId && projectsLeft.includes(projectId)) {
        closedForLeave.current.add(id)
        operations.closeDocument(id)
      }
    }
  }, [projectsLeft, shownKey])
  // Close project closes the project's own PDFs and boards too, once per project left: they belong
  // to the project, not to the plain PDF app.
  const leftSeen = useRef(projectsLeft)
  // The project the Set panel shows, with its members (set by the root from `appSet`): the project
  // just left is usually it, so its tabs close at once, before the route could follow one of them.
  useEffect(() => {
    const newly = projectsLeft.filter((id) => !leftSeen.current.includes(id))
    leftSeen.current = projectsLeft
    if (!newly.length) return
    const closeMembers = (members: ReadonlySet<string>) => {
      for (const id of [...openTabsRef.current.pdf, ...openTabsRef.current.board])
        if (members.has(id)) {
          closedForLeave.current.add(id)
          operations.closeDocument(id)
        }
    }
    const known = shownSetMembers.current
    if (known && newly.includes(known.id)) closeMembers(known.members)
    const unknown = newly.filter((id) => id !== known?.id)
    if (!unknown.length) return
    void Promise.all(unknown.map((id) => library.readProject(id).catch(() => null))).then(
      (projects) =>
        closeMembers(
          new Set(
            projects.flatMap(
              (project) => project?.members.map((member) => member.documentId) ?? [],
            ),
          ),
        ),
    )
  }, [projectsLeft])
  return {
    readerShownIds,
    readerShownKey,
    formFieldCache,
    formFieldsRead,
    formFieldsOf,
    releaseTiles,
    listing,
    projectsLeft,
    closedForLeave,
    openTabsRef,
    shownSetMembers,
  }
}

/**
 * 6. Tabs: put aside while a project shows and per workspace, the sessions of closed tabs, the
 * tabs-closed report before paint, the active tab's report to the route, the handed-over files and
 * the sample, and the file commands.
 */
export function useTabLifecycle(
  tabsDocuments: TabsDocumentsApi,
  input: {
    readonly workspace: PdfWorkspaceState
    readonly session: PdfSession | null
    readonly operations: PdfWorkspaceOperations
    readonly library: Platform['library']
    readonly listing: LibraryListing<LibraryEntry>
    readonly shownIds: string[]
    readonly shownKey: string
    readonly shownProjectId: string | null
    readonly activeId: string | null
    readonly activeBoardId: string | null
    readonly sheetStores: SheetStores
    readonly cloudDocument: ReturnType<typeof useCloudDocument>
    readonly setHighlights: (next: readonly PdfPageHighlight[]) => void
    readonly routeBoardId: PdfAppProps['boardId']
    readonly routeDocumentId: PdfAppProps['documentId']
    readonly initialFiles: PdfAppProps['initialFiles']
    readonly onAllClosed: PdfAppProps['onAllClosed']
    readonly onRouteTabClosed: PdfAppProps['onRouteTabClosed']
    readonly onActiveDocumentChange: PdfAppProps['onActiveDocumentChange']
    readonly onActiveBoardChange: PdfAppProps['onActiveBoardChange']
    readonly onCloseRefused: PdfAppProps['onCloseRefused']
  },
) {
  const {
    workspace,
    session,
    operations,
    library,
    listing,
    shownIds,
    shownKey,
    shownProjectId,
    activeId,
    activeBoardId,
    sheetStores,
    cloudDocument,
    setHighlights,
    routeBoardId,
    routeDocumentId,
    initialFiles,
    onAllClosed,
    onRouteTabClosed,
    onActiveDocumentChange,
    onActiveBoardChange,
    onCloseRefused,
  } = input
  const { asideTabs, closedForLeave, openTabsRef, shownSetMembers } = tabsDocuments
  const asideFor = useRef<string | null>(null)
  const activeTabRef = useRef<string | null>(null)
  activeTabRef.current = activeBoardId ?? activeId
  useEffect(() => {
    if (shownProjectId === asideFor.current) return
    const before = asideFor.current
    asideFor.current = shownProjectId
    if (!shownProjectId) {
      // Only the active workspace's come back: one of another workspace (put aside here before a
      // switch) waits in that workspace's memory instead, so it is never opened twice or in the
      // wrong workspace.
      const { pdf, board } = asideTabs.current
      asideTabs.current = { pdf: [], board: [] }
      const elsewhere = (kind: 'pdf' | 'board', ids: string[]) =>
        putAsideForWorkspace(ids.map((id) => ({ kind, id })))
      const pdfHere = elsewhere('pdf', pdf)
      const boardHere = elsewhere('board', board)
      for (const id of pdfHere) operations.openDocument(id, { background: true })
      for (const id of boardHere) operations.openBoard(id, { background: true })
      return
    }
    let fired = false
    const timer = window.setTimeout(() => {
      fired = true
      void library.readProject(shownProjectId).then(
        (project) => {
          if (asideFor.current !== shownProjectId) return
          const members = new Set(project.members.map((member) => member.documentId))
          const outside = (id: string) =>
            id !== activeTabRef.current && tabOutsideProject(id, { id: shownProjectId, members })
          const pdf = openTabsRef.current.pdf.filter(outside)
          const board = openTabsRef.current.board.filter(outside)
          asideTabs.current = {
            pdf: [...asideTabs.current.pdf, ...pdf.filter((id) => !projectOfSheetsTab(id))],
            board: [...asideTabs.current.board, ...board],
          }
          for (const id of [...pdf, ...board]) {
            closedForLeave.current.add(id)
            operations.closeDocument(id)
          }
        },
        () => {},
      )
    }, PROJECT_ASIDE_DELAY_MS)
    return () => {
      window.clearTimeout(timer)
      // Put aside not run (StrictMode's mount, cleanup, mount in dev; another project within the
      // delay): the next run must not take this project as done.
      if (!fired) asideFor.current = before
    }
  }, [shownProjectId])
  useEffect(() => {
    const projectId = shownProjectId
    const { pdf, board } = asideTabs.current
    if (!projectId || (!pdf.length && !board.length)) return
    let live = true
    void library.readProject(projectId).then(
      (project) => {
        if (!live || asideFor.current !== projectId) return
        const members = new Set(project.members.map((member) => member.documentId))
        const back = (ids: string[]) => ids.filter((id) => members.has(id))
        const pdfBack = back(asideTabs.current.pdf)
        const boardBack = back(asideTabs.current.board)
        asideTabs.current = {
          pdf: asideTabs.current.pdf.filter((id) => !members.has(id)),
          board: asideTabs.current.board.filter((id) => !members.has(id)),
        }
        for (const id of pdfBack) operations.openDocument(id, { background: true })
        for (const id of boardBack) operations.openBoard(id, { background: true })
      },
      () => {},
    )
    return () => {
      live = false
    }
  }, [listing, shownProjectId])
  // ── Workspace switches ────────────────────────── The PDFs, boards and project Sheets tabs of
  // the workspace left are put aside per workspace (in memory) and closed without moving the route
  // (`closedForLeave`, so no "all closed" either: the shell lands on Home or the route it
  // restores); those put aside for the workspace the window comes back to reopen in the background.
  // A Sheets tab's workspace is its project's. A PDF put aside keeps its session open
  // (`keptSessions`): its undo history survives and its autosave and cloud push keep running;
  // signed out or with the workspace lost (`keepsSessionsAside`) it is saved and closed. A Sheets
  // tab of a project left meanwhile does not come back.
  const activeWorkspaceId = useActiveWorkspace()
  const personalIds = usePersonalOrganizationIds()
  const workspaceOfId = useMemo(
    () => workspaceResolver(listing.entries, personalIds),
    [listing, personalIds],
  )
  const workspaceAside = useRef(createWorkspaceAside<'pdf' | 'board'>())
  const keptSessions = useRef(new Set<string>())
  const switchPorts = useRef({
    workspaceOfId,
    entries: listing.entries,
    personalIds,
    session,
    operations,
    activeWorkspaceId,
  })
  switchPorts.current = {
    workspaceOfId,
    entries: listing.entries,
    personalIds,
    session,
    operations,
    activeWorkspaceId,
  }
  /**
   * Puts the documents of `documents` that are not of the active workspace aside under their own;
   * returns the ids of the rest (to open here). `of` resolves a tab's workspace (a switch's own,
   * `switchWorkspaceResolver`), else the listing's.
   */
  function putAsideForWorkspace(
    documents: AsideDocument<'pdf' | 'board'>[],
    of: (id: string) => WorkspaceId | null = tabResolver(switchPorts.current.workspaceOfId),
  ): string[] {
    const active = switchPorts.current.activeWorkspaceId
    for (const { document, workspace } of documentsLeaving(documents, active, (d) => of(d.id)))
      workspaceAside.current.put(workspace, [document])
    return documents
      .filter((document) => staysIn(document.id, active, of))
      .map((document) => document.id)
  }
  useEffect(
    () =>
      onWorkspaceSwitch((change) => {
        if (!putsAside(change)) return
        const {
          session: pdfSession,
          operations: ops,
          entries,
          personalIds: personal,
        } = switchPorts.current
        const aside = workspaceAside.current
        // Signing out empties the listings first: a forced switch reads the ids last known.
        const workspaceOfTab = tabResolver(switchWorkspaceResolver(entries, personal, change))
        switchPorts.current.activeWorkspaceId = change.to
        // Project mode's put-aside tabs of another workspace move to that workspace's memory.
        const project = asideTabs.current
        asideTabs.current = {
          pdf: putAsideForWorkspace(
            project.pdf.map((id) => ({ kind: 'pdf', id })),
            workspaceOfTab,
          ),
          board: putAsideForWorkspace(
            project.board.map((id) => ({ kind: 'board', id })),
            workspaceOfTab,
          ),
        }
        // The open tabs of another workspace are put aside and closed.
        const open: AsideDocument<'pdf' | 'board'>[] = [
          ...openTabsRef.current.pdf.map((id) => ({ kind: 'pdf' as const, id })),
          ...openTabsRef.current.board.map((id) => ({ kind: 'board' as const, id })),
        ]
        const keep = keepsSessionsAside(change)
        for (const { document, workspace } of documentsLeaving(open, change.to, (d) =>
          workspaceOfTab(d.id),
        )) {
          aside.put(workspace, [document])
          if (keep && document.kind === 'pdf' && !projectOfSheetsTab(document.id))
            keptSessions.current.add(document.id)
          closedForLeave.current.add(document.id)
          ops.closeDocument(document.id)
        }
        // Signed out or the workspace lost: the sessions kept for other workspaces are saved and
        // closed (they can no longer sync).
        if (!keep && pdfSession)
          for (const id of [...keptSessions.current])
            if (!staysIn(id, change.to, workspaceOfTab)) {
              keptSessions.current.delete(id)
              void pdfSession.close(id)
            }
        // What was put aside for the workspace shown comes back, unfocused.
        for (const document of aside.take(change.to)) {
          keptSessions.current.delete(document.id)
          const projectId = projectOfSheetsTab(document.id)
          if (projectId && projectLeft(projectId)) continue
          if (document.kind === 'board') ops.openBoard(document.id, { background: true })
          else ops.openDocument(document.id, { background: true })
        }
      }),
    [],
  )
  // WS7, WS16: workspaces no longer the person's (signed out, removed) lose what was put aside for
  // them, and the sessions kept for them are saved and closed, also when the window is in
  // Personal already and no switch runs.
  useEffect(
    () =>
      onWorkspacesGone((gone) => {
        const pdfSession = switchPorts.current.session
        for (const document of forgetGoneWorkspaces(workspaceAside.current, gone)) {
          if (!keptSessions.current.delete(document.id)) continue
          if (pdfSession) void pdfSession.close(document.id)
        }
      }),
    [],
  )
  // A document no tab shows any more is saved and closed.
  const previousShown = useRef<string[]>([])
  useEffect(() => {
    const before = previousShown.current
    previousShown.current = shownIds
    if (!session) return
    for (const id of before) {
      // A closed project tab saves its sheets and closes its readers.
      if (!shownIds.includes(id) && projectOfSheetsTab(id)) void sheetStores.projectTabs.close(id)
      if (shownIds.includes(id) || !session.get(id)) continue
      // Put aside for another workspace: its session stays open.
      if (keptSessions.current.has(id)) continue
      // Its page images stay with its reader, which the session keeps a while.
      void session.close(id).then((closed) => {
        if (closed) return
        toast.error(session.status(id).message ?? 'This PDF could not be saved, so it stays open.')
        operations.openDocument(id)
        onCloseRefused?.(id)
      })
    }
  }, [shownKey, session])

  // A PDF or board its tile tabs no longer show leaves the project tab bar's list too.
  const boardIds = useMemo(() => (workspace ? openBoardIds(workspace) : []), [workspace])
  const boardKey = boardIds.join('\u0000')
  const tabCount = workspace ? Object.keys(workspace.presentations).length : 0
  openTabsRef.current = { pdf: shownIds, board: boardIds }
  const previousTabs = useRef<{ pdf: string[]; board: string[]; tabs: number }>({
    pdf: [],
    board: [],
    tabs: 0,
  })
  // The route's PDF or board once it has been a tab: one still opening has not closed.
  const routeTabOpened = useRef<string | null>(null)
  // Before the paint: `onAllClosed` marks a close into the project, which replaces the welcome card
  // this render would otherwise show for a moment.
  useLayoutEffect(() => {
    const before = previousTabs.current
    previousTabs.current = { pdf: shownIds, board: boardIds, tabs: tabCount }
    noteDocumentTabsClosed([
      ...closedIds(before.pdf, shownIds).map((id) => ({
        kind: 'pdf' as const,
        id,
      })),
      ...closedIds(before.board, boardIds).map((id) => ({
        kind: 'board' as const,
        id,
      })),
    ])
    // Tile close (TC2), after the shell dropped them above: the address the route goes to next
    // lists the project's open tabs. Not for what closed for a project or workspace left.
    const routeTab = routeBoardId ?? routeDocumentId ?? null
    const documents = [...shownIds, ...boardIds]
    if (routeTab && documents.includes(routeTab)) routeTabOpened.current = routeTab
    const closing = pdfTabsClosing(
      { documents: [...before.pdf, ...before.board], tabs: before.tabs },
      { documents, tabs: tabCount, active: activeBoardId ?? activeId },
      routeTab && routeTabOpened.current === routeTab ? routeTab : null,
      closedForLeave.current,
    )
    if (closing === 'all-closed') onAllClosed?.()
    else if (closing === 'route-tab-closed') onRouteTabClosed?.()
  }, [shownKey, boardKey, tabCount])

  // The active tab: the session marks it the last open PDF, the route follows it (a board tab's
  // route is its board's). The route's own PDF or board first: its open is dispatched in the same
  // commit (the effects above), so an active tab that is not yet the route's (the restored last
  // active tab on a mount, the previous one when the route changes) is not reported, or the route
  // would follow it away from the document it names. Only that stale tab is held back, until the
  // active tab changes once: a route whose document never becomes active does not keep a tab chosen
  // later from being followed, and an effect run again with the same stale tab (React's development
  // double effects, a project tab opening asynchronously) does not report it either.
  const routeTarget = routeBoardId ?? routeDocumentId ?? null
  const routeSeen = useRef<{ target: string; stale: string | null } | null>(null)
  const reportedActive = useRef<string | null>(null)
  const reportedTabCount = useRef(0)
  useEffect(() => {
    const current = activeBoardId ?? activeId
    const previous = reportedActive.current
    reportedActive.current = current
    // The active tab closed because its project was left: the shell routes elsewhere, so the tab
    // that takes its place is activated without moving the route (it would win over the shell's).
    if (previous && previous !== current && closedForLeave.current.delete(previous)) {
      if (session) void session.activate(activeId)
      if (!activeBoardId) onActiveDocumentChange?.(activeId, { follow: false })
      return
    }
    closedForLeave.current.clear()
    // Closing never leaves a project (tile close, TC1): a tab closed, and the tab that takes its
    // place is outside the project shown (a PDF removed from the project while open). The route
    // would follow it out, so it is put aside as on entering a project, and the next tab decides.
    const project = shownSetMembers.current
    if (
      current &&
      tabCount < reportedTabCount.current &&
      shownProjectId &&
      project?.id === shownProjectId &&
      tabOutsideProject(current, project)
    ) {
      const aside = activeBoardId ? 'board' : 'pdf'
      if (aside === 'board' || !projectOfSheetsTab(current))
        asideTabs.current = {
          ...asideTabs.current,
          [aside]: [...asideTabs.current[aside], current],
        }
      operations.closeDocument(current)
      return
    }
    if (routeTarget && routeSeen.current?.target !== routeTarget)
      routeSeen.current = {
        target: routeTarget,
        stale: current === routeTarget ? null : current,
      }
    const seen = routeSeen.current
    if (seen?.stale != null) {
      if (current === seen.stale) return
      seen.stale = null
    }
    if (session) void session.activate(activeId)
    if (activeBoardId) onActiveBoardChange?.(activeBoardId)
    else onActiveDocumentChange?.(activeId)
    setHighlights([])
  }, [activeId, activeBoardId, session, routeTarget])
  useEffect(() => {
    reportedTabCount.current = tabCount
  })

  // Handed-over files open once the session is ready.
  /** The files handed over last (opened once each; desktop hands more while the app is open). */
  const handedOver = useRef<readonly File[] | null>(null)
  // A sample asked for elsewhere (the home screen's Open sample): taken once the session exists
  // (`host()`), so the sample already in the library is found and opened. The command reads the
  // latest render's values itself (no `openPdfSampleRef` bridge).
  const sampleSessionReady = !!session
  useEffect(() => {
    if (!sampleSessionReady) return
    const take = () => {
      if (takeSampleRequest('pdf')) tabsDocuments.openPdfSample()
    }
    take()
    return onSampleRequest(take)
  }, [sampleSessionReady])
  useEffect(() => {
    if (!session || handedOver.current === initialFiles || !initialFiles?.length) return
    handedOver.current = initialFiles
    tabsDocuments.openFiles(initialFiles)
  }, [session, initialFiles])
  // A paused cloud PDF shows no banner: its app bar status (Cloud conflict, No access) is a menu
  // with these ways out (`CloudDocumentStatusMenu`).
  const cloudPaused =
    !!cloudDocument &&
    CLOUD_PAUSING_STATES.has(cloudDocument.status.state) &&
    cloudDocument.status.state !== 'read-only'
  return {
    boardIds,
    boardKey,
    tabCount,
    openPdfSample: tabsDocuments.openPdfSample,
    host: tabsDocuments.host,
    openFiles: tabsDocuments.openFiles,
    downloadLocalVersion: tabsDocuments.downloadLocalVersion,
    reloadSavedVersion: tabsDocuments.reloadSavedVersion,
    cloudPaused,
    cloudPausedActions: tabsDocuments.cloudPausedActions,
    runFileCommand: tabsDocuments.runFileCommand,
  }
}
