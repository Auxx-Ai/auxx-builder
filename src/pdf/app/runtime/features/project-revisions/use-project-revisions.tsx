/**
 * Revisions, changes and versions' thin hook: Overlay <another revision>, the Changes toggle and
 * tile header, the status bar's notes on a project's sheets tab, Rev ▾ and the Versions view's
 * toolbar (OV8). Called where the root declared `revisionOverlayState`; the returned names are the
 * root's. The effects keep their dependency arrays (deps kept as in pdf-app.tsx).
 */
import { useEffect, useMemo } from 'react'
import { useRuntimeFeature } from '../../../../../runtime/react/use-runtime-feature'
import type { TileWindow } from '../../../../../app-windows/tile-window-context'
import { compareRegionCount, projectChangeSteps } from '../../../../compare/project-compare'
import type { CompareLayerInclude, CompareLayerRegions } from '../../../../compare/project-compare'
import type { PdfDocument } from '../../../../model/document'
import { findPdfPage } from '../../../../model/page-versions'
import { liveOverlayStore, type useLiveOverlayState } from '../../../../overlay/live-overlay-store'
import {
  currentRevisionPageOf,
  exclusiveOverlays,
  REVISION_OVERLAY_VERSIONS_PRESETS_OFF,
  revisionOverlayMenu,
  revisionOverlayStore,
  revisionPicker,
  useRevisionOverlayState,
} from '../../../../overlay/revision-overlay'
import type { LiveOverlayData } from '../../../../overlay/use-live-overlay'
import {
  type RevisionOverlayHost,
  useRevisionOverlay,
} from '../../../../overlay/use-revision-overlay'
import type { PdfSession } from '../../../../session/pdf-session'
import type { PdfPageStore } from '../../../../workspace/page-store'
import { changesToggle } from '../../../changes-toggle'
import {
  type ProjectSheetsStatusNotesInput,
  projectSheetsStatusNotesOf,
} from '../../../derive/project-sheets-status-notes'
import { issuedSetOf } from '../../../issued-set'
import { OverlayMenu } from '../../../overlay-menu'
import { PageCurrent } from '../../../page-current'
import type { ProjectChangesState } from '../../../project-changes-state'
import { sheetChangeLine } from '../../../project-sheet-change'
import { tabRevisionPage } from '../../../project-sheet-source'
import { RevisionOverlayButton } from '../../../revision-overlay-button'
import { tabSheetHistory, type VersionViewSource } from '../../../sheet-history'
import type { SheetStores } from '../../../use-sheet-stores'
import type { PdfAppRuntime } from '../../core'
import {
  type ProjectRevisionsDeps,
  projectRevisionsFeature,
  type VersionView,
  versionOnTabOf,
} from './project-revisions'

/** A drag of an overlay's swipe edge, live or revision (one look for both, OV4). */
const swipeLiveOverlay = (change: { swipe?: number; swipeAxis?: 'x' | 'y' }) =>
  liveOverlayStore().set(change)

/** What the root passes, by its own names; `goToPage` (declared later) is a getter. */
export interface ProjectRevisionsInput {
  sheetStores: SheetStores
  session: PdfSession | null
  activeId: string | null
  activeStore: ReturnType<SheetStores['storeFor']>
  activeProjectTab: ReturnType<SheetStores['projectTab']>
  pageStore: PdfPageStore
  activePresentationId: string | null
  currentPageNow: () => string | null
  activeController: ProjectRevisionsDeps['activeController']
  readonly goToPage: (pageId: string) => void
  versionView: VersionView | null
  setVersionView: (view: VersionView | null) => void
  versionSource: VersionViewSource | null
  liveOverlay: LiveOverlayData
  liveOverlayState: ReturnType<typeof useLiveOverlayState>
  overlayPair: RevisionOverlayHost['pair']
  projectChanges: ProjectChangesState
  projectCompareLayerOf: (
    documentId: string,
    include?: CompareLayerInclude,
  ) => CompareLayerRegions | null
  setShowChanges: (on: boolean) => void
  activeLayout: ProjectSheetsStatusNotesInput['activeLayout']
  activeFolds: ProjectSheetsStatusNotesInput['activeFolds']
  tileWindow: TileWindow
  projectIssues: ProjectRevisionsDeps['projectIssues']
}

export function useProjectRevisions(runtime: PdfAppRuntime, input: ProjectRevisionsInput) {
  const {
    sheetStores,
    session,
    activeId,
    activeStore,
    activeProjectTab,
    versionView,
    setVersionView,
    versionSource,
    liveOverlay,
    liveOverlayState,
    projectChanges,
    projectCompareLayerOf,
  } = input
  // Overlay <another revision> on a project tab: drawn as a live overlay with the Overlay menu's
  // look (OV4), nothing written.
  const revisionOverlayState = useRevisionOverlayState()
  const revisionOverlay = useRevisionOverlay({
    state: revisionOverlayState,
    settings: liveOverlayState.state.settings,
    pair: input.overlayPair,
    onSwipe: swipeLiveOverlay,
    project: (id) => sheetStores.projectTab(id)?.project() ?? null,
    // An earlier revision in the Versions view: its page in the revision stack.
    page: (id, pageId) =>
      sheetStores.viewOf(id)?.pages.find((page) => page.id === pageId) ??
      (versionView?.documentId === id && versionSource
        ? (findPdfPage(versionSource.document, pageId) ?? null)
        : null),
    revisionPage: (id, pageId) => tabRevisionPage(sheetStores, id, pageId),
    readRevisionSizes: async (id, pageId) => {
      await sheetStores
        .projectTab(id)
        ?.store()
        ?.readPageSizes([{ documentId: id, pageId }])
    },
    liveDocument: (id) => sheetStores.viewOf(id) ?? null,
    ...(session && {
      sharedReader: (document: PdfDocument, holder: string) =>
        session.sharedReader(document, holder),
    }),
  })
  const revisionProject = activeProjectTab?.project() ?? null
  // An earlier revision opened in the Versions view, else the current project sheet.
  const versionOnTab = versionOnTabOf(versionView, activeId, revisionProject)
  const revisions = useRuntimeFeature(runtime, projectRevisionsFeature, {
    activeId,
    activeProjectTab,
    revisionProject,
    versionOnTab,
    projectChanges,
    currentPageNow: input.currentPageNow,
    setVersionView,
    activeController: input.activeController,
    goToPage: (pageId) => input.goToPage(pageId),
    projectIssues: input.projectIssues,
  })
  // A row pointed at in Other view… (SPK3) draws in the revision overlay's place: the revision is
  // not ended until a row is chosen (`exclusiveOverlays`), and comes back when none was.
  const revisionPaneDrawn =
    liveOverlayState.shown === liveOverlayState.state ? revisionOverlay.pane : null
  // Read on every render: the dropdown's steps with a region, before On page and search narrow them.
  const projectChangesProject = activeProjectTab?.project() ?? null
  const changeStepReason = activeStore?.capabilities.sheets
    ? projectChangesProject &&
      projectChangeSteps(projectChangesProject, projectChanges.choice).some(
        (step) => step.result.regions.length > 0,
      )
      ? null
      : 'No changes are listed for these sheets'
    : undefined
  // The scene toolbar's Changes toggle beside Rev (the sheets bar's Show / Hide changes until
  // then): the sheet in view's regions as drawn now and with every source included; the same switch
  // as View › Show changes.
  const projectStatusStore = activeProjectTab?.store() ?? null
  const changesToggleForPage = (pageId: string | null) => {
    const shown = activeId
      ? compareRegionCount(projectCompareLayerOf(activeId) ?? new Map(), pageId)
      : 0
    const all = activeId
      ? compareRegionCount(
          projectCompareLayerOf(activeId, { run: true, issue: true }) ?? new Map(),
          pageId,
        )
      : 0
    return changesToggle({ shown, all }, () => input.setShowChanges(!shown))
  }
  /**
   * The status bar's notes on a project's sheets tab (in the sheets bar they covered the toolbar's
   * tools). Reading a sheet the user hid: "Hidden by you", with Hide again while a request shows it
   * for now: it leaves the scroll (its fold closes) and the next shown sheet is read, as hiding the
   * sheet being read does. Paged modes have no fold lines: "2 hidden after this sheet" with Show.
   */
  const projectSheetsStatusNotes = (pageId: string | null) =>
    projectSheetsStatusNotesOf(pageId, {
      tab: activeId ? sheetStores.projectTab(activeId) : null,
      activeLayout: input.activeLayout,
      activeFolds: input.activeFolds,
      requestFrame: (run) => input.tileWindow.window.requestAnimationFrame(run),
      goToPage: (pageId) => input.goToPage(pageId),
    })
  // Rev ▾ before the Levels group: a project sheet's revisions, an earlier one opened in the
  // Versions view, else off with why. One overlay at a time (the revision overlay and the Overlay
  // menu's presets). PA-5: deps kept as in pdf-app.tsx.
  useEffect(() => exclusiveOverlays(revisionOverlayStore(), liveOverlayStore()), [])
  const revisionInIssuedSet = !!issuedSetOf(activeProjectTab)
  const revisionToggleForPage = (pageId: string | null) =>
    revisionPicker({
      documentId: activeId,
      project: revisionProject,
      pageId,
      shownPageId: versionOnTab,
      history: tabSheetHistory(
        sheetStores,
        activeId,
        versionOnTab ? currentRevisionPageOf(revisionProject, versionOnTab) : pageId,
      ),
      change: sheetChangeLine(revisionProject, null, pageId)?.text ?? null,
      inIssuedSet: revisionInIssuedSet,
      onOpen: (id) => activeId && setVersionView({ documentId: activeId, pageId: id }),
      onBack: () => setVersionView(null),
    })
  // Resolve the page at invocation so Check revision links follows a quietly scrolled sheet (the
  // feature reads the latest render's view, as the root's ref did; one function for the mount, as
  // the root's `useCallback` was).
  const { checkRevisionLinksOfView } = revisions
  // A revision overlaid in the Versions view ends with it (Back, another revision, Escape).
  const versionPageId = versionView?.pageId ?? null
  // Deps kept as in pdf-app.tsx.
  useEffect(() => {
    if (!versionPageId) return
    return () => {
      if (revisionOverlayStore().get()?.pageId === versionPageId) revisionOverlayStore().set(null)
    }
  }, [versionPageId])
  const revisionInVersions = !!versionOnTab && revisionOverlayState?.pageId === versionOnTab
  const revisionMenuForPage = (pageId: string | null) =>
    revisionOverlayMenu({
      documentId: activeId,
      project: revisionProject,
      pageId,
      state: revisionOverlayState,
      model: revisionOverlay.model,
      store: revisionOverlayStore(),
    })
  // The Overlay menu in the Versions view: Revision ▸ over the revision shown, every other revision
  // of the sheet; Discipline ▸ and Level ▸ greyed (they draw on the tab's pages).
  const versionRevisionMenu = useMemo(
    () => (versionOnTab ? revisionMenuForPage(versionOnTab) : null),
    // What `revisionMenuForPage` reads (it is a new function each render).
    [activeId, revisionProject, versionOnTab, revisionOverlayState, revisionOverlay.model],
  )
  const versionToolbar = versionOnTab ? (
    <>
      <PageCurrent store={input.pageStore} presentationId={input.activePresentationId}>
        {(pageId) => (
          <RevisionOverlayButton
            model={revisionToggleForPage(pageId)}
            onCheckLinks={checkRevisionLinksOfView}
          />
        )}
      </PageCurrent>
      <OverlayMenu
        model={{
          ...liveOverlay.menu,
          state: {
            ...liveOverlay.menu.state,
            settings: { ...liveOverlay.menu.state.settings, preset: 'none' },
            custom: null,
          },
          label: 'Overlay',
          choices: null,
          views: [],
          reason: null,
          loading: false,
        }}
        revisions={versionRevisionMenu}
        presetsOff={REVISION_OVERLAY_VERSIONS_PRESETS_OFF}
      />
    </>
  ) : null
  return {
    revisionOverlayState,
    revisionOverlay,
    revisionPaneDrawn,
    goToProjectChange: revisions.goToProjectChange,
    stepProjectChange: revisions.stepProjectChange,
    changeStepReason,
    projectStatusStore,
    changesToggleForPage,
    projectSheetsStatusNotes,
    revisionProject,
    versionOnTab,
    revisionInIssuedSet,
    revisionToggleForPage,
    checkRevisionLinksOfView,
    revisionInVersions,
    revisionMenuForPage,
    versionToolbar,
  }
}
