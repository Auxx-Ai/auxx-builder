/**
 * Stitch view (moved from `pdf-app.tsx`): the plan stitched around the page shown, its asides, the
 * panes' plans, the match line read and the Stitch toggle. Called where the root declared
 * `stitchRead`, with its memos, refs, state and effects in their order there and with their arrays:
 * - the stitch read effect (`[stitchReadKey]`) runs `runStitchRead` (./stitch-read.ts), cancelled
 *   on cleanup (latent bug 1 fixed), and runs before the stitch ended effect (ordering constraint 10);
 * - the asides, member, prioritize and ended effects are mechanical (M) but stay React effects here.
 *
 * `stitchActivate` and `stitchOff` are bound on the command port (`latestStitchActivate` and
 * `latestStitchOff` before); the toggle calls `setPageMode`, declared later in the root, through it.
 * The stitch refs (`stitchSeam`, `stitchSnapView`, `stitchNarrow`) are the feature's holders, set
 * each render as before; `modifyStore.stitch` is still set here during render.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { Point2 } from '../../../../../geometry/vec2'
import { normalizeRotation } from '../../../../../integrations/pdf'
import type { AssetStore } from '../../../../../persistence/asset-store'
import type { LibraryStore } from '../../../../../platform/platform'
import { toast } from '../../../../../ui/components/sonner'
import type { DrawingIndexService } from '../../../../drawing-index/service'
import {
  type StitchMember,
  type StitchPage,
  stitchGroups,
  stitchStepViews,
} from '../../../../drawing-index/stitch-groups'
import type {
  DrawingIndexControls,
  DrawingIndexData,
} from '../../../../drawing-index/use-drawing-index'
import { activeSheetStitch } from '../../../../edit'
import type { PdfModifyStore } from '../../../../edit/modify-store'
import { linkViewAt } from '../../../../links/targets'
import type { PdfDocument, PdfPage } from '../../../../model/document'
import type { RevisionOverlayState } from '../../../../overlay/revision-overlay'
import {
  STITCH_READ_SETTLE_MS,
  STITCH_REASONS,
  type StitchView,
  stitchEndedText,
  stitchOffReason,
  stitchPagesNear,
  stitchReadFailedText,
  stitchReadingState,
  stitchReadSheets,
  stitchSeamFrame,
  stitchUnreadPages,
  stitchViewOf,
} from '../../../../overlay/stitch-view'
import type { LiveOverlayData } from '../../../../overlay/use-live-overlay'
import { useOverlaySources } from '../../../../overlay/use-overlay-sources'
import { useStitchAsides } from '../../../../overlay/use-stitch-asides'
import { applySheetTransform } from '../../../../project/sheet-links'
import type { PdfSession } from '../../../../session/pdf-session'
import { pageDocumentOf } from '../../../../store/store-index'
import type { SheetStore } from '../../../../store/types'
import type { HideIsolateView } from '../../../../view/hide-isolate'
import { revealedLooks } from '../../../../view/hide-isolate-reveal'
import { isPagedMode, type PageStack, rowOfPage, shownStack } from '../../../../view/page-layout'
import type { PdfPageViewController } from '../../../../view/page-view'
import { pdfLiveCameras } from '../../../../workspace/camera-store'
import type { PdfPresentation } from '../../../../workspace/contracts'
import type { PdfPageStore } from '../../../../workspace/page-store'
import type { PdfWorkspace } from '../../../../workspace/state'
import type { PdfWorkspaceOperations } from '../../../../workspace/use-pdf-workspace'
import type { PdfLevels } from '../../../level-wiring'
import { useLatestHandlers } from '../../../pdf-app-support/hooks'
import type { SheetStores } from '../../../use-sheet-stores'
import type { PdfAppRuntime } from '../../core'
import { pdfResultsOf } from '../../results'
import { runStitchRead } from './stitch-read'

export interface StitchInput {
  levels: PdfLevels
  activePresentation: PdfPresentation | null
  activeStore: SheetStore | null
  workspace: PdfWorkspace | null
  library: LibraryStore
  assets: AssetStore
  sheetStores: SheetStores
  session: PdfSession | null
  levelCenter: Point2 | null
  activeId: string | null
  modifyStore: PdfModifyStore | null
  operations: PdfWorkspaceOperations
  controllers: { current: Map<string, PdfPageViewController> }
  revealHidden: (pageId: string, then: () => void) => boolean
  hideIsolateViewOf: (presentationId: string, document: PdfDocument) => HideIsolateView
  newIdsOf: (presentationId: string) => ReadonlySet<string>
  activePages: PdfPage[] | undefined
  indexData: DrawingIndexData
  indexService: DrawingIndexService | null
  liveOverlay: LiveOverlayData
  revisionOverlayState: RevisionOverlayState | null
  indexControls: DrawingIndexControls
  activeLayout: PageStack | null
  pageStore: PdfPageStore
}

export function usePdfStitch(runtime: PdfAppRuntime, input: StitchInput) {
  const {
    levels,
    activePresentation,
    activeStore,
    workspace,
    library,
    assets,
    sheetStores,
    session,
    levelCenter,
    activeId,
    modifyStore,
    operations,
    controllers,
    revealHidden,
    hideIsolateViewOf,
    newIdsOf,
    activePages,
    indexData,
    indexService,
    liveOverlay,
    revisionOverlayState,
    indexControls,
    activeLayout,
    pageStore,
  } = input
  const { stitchSeam, stitchSnapView, stitchNarrow } =
    pdfResultsOf(runtime).read<'viewsNavigation'>('viewsNavigation')
  // Stitch view: the plan stitched around the page shown. The state is the pane's and names the
  // active member; a page turned to any other way than through it (Page Up/Down, ⌥↑, the sheet bar,
  // Back) makes the page reached the active sheet, stitched if it has a group and with a word if it
  // has none. Every pane reads its plan from the project's groups by that state, so a pane left
  // stays right (it follows the screen too); `stitchShown` keeps the last plan of a pane whose
  // group the active tab's navigation does not hold.
  const stitchRead = useMemo(() => (levels.nav ? stitchGroups(levels.nav) : null), [levels.nav])
  const stitchPresentationId = activePresentation?.id ?? null
  const stitchPageId = activePresentation?.pageId ?? null
  const stitchDocumentId = stitchPageId ? pageDocumentOf(activeStore, stitchPageId) : null
  const activeStitch = activePresentation?.stitch ?? null
  const stitchSources = useOverlaySources(
    !!workspace &&
      Object.values(workspace.presentations).some((presentation) => !!presentation.stitch),
    {
      library,
      assets,
      liveDocument: (id) => sheetStores.viewOf(id) ?? null,
      ...(session && {
        sharedReader: (document: PdfDocument, holder: string) =>
          session.sharedReader(document, holder),
      }),
      holder: 'stitch-view',
    },
  )
  const stitchAside = useStitchAsides(stitchSources, (documentId, pageId) =>
    (levels.nav?.indexes.find((index) => index.documentId === documentId)?.tables ?? [])
      .filter((table) => table.pageId === pageId)
      .map((table) => table.boxMm),
  )
  const stitchAsides = stitchAside.asides
  const stitchLevelId = levels.focus?.levelId ?? null
  const stitchLevelAsked = !!levels.jumpedTo && levels.jumpedTo.viewKey === levels.focus?.viewKey
  const stitchHere = useMemo(
    () =>
      stitchRead && stitchDocumentId && stitchPageId
        ? stitchRead.page(stitchDocumentId, stitchPageId, {
            point: levelCenter,
            levelId: stitchLevelId,
            keep: activeStitch,
            levelAsked: stitchLevelAsked,
            asides: stitchAsides,
          })
        : null,
    [
      stitchRead,
      stitchDocumentId,
      stitchPageId,
      levelCenter,
      stitchLevelId,
      activeStitch,
      stitchLevelAsked,
      stitchAsides,
    ],
  )
  // One view per member while the groups stand: the camera's frame and the layer key off it.
  const stitchViews = useMemo(
    () => new Map<string, StitchView | null>(),
    [stitchRead, stitchAsides],
  )
  const stitchViewFor = (page: StitchPage | null): StitchView | null => {
    if (!page?.group || !page.member) return null
    const key = `${page.group.id}\n${page.member.key}`
    const known = stitchViews.get(key)
    if (known !== undefined) return known
    const view = stitchViewOf(page)
    stitchViews.set(key, view)
    return view
  }
  const stitchHereView = stitchViewFor(stitchHere)
  const stitchHereMembers = (activeStitch && stitchHere?.group?.members) || null
  useEffect(() => {
    if (stitchHereMembers) stitchAside.want(stitchHereMembers)
  }, [stitchHereMembers])
  const stitchShown = useRef(new Map<string, StitchView>())
  stitchSnapView.current = activeStitch ? stitchHereView : null
  const stitchHereFrame = useMemo(
    () => (activeStitch && stitchHereView ? stitchSeamFrame(stitchHereView) : null),
    [!!activeStitch, stitchHereView],
  )
  stitchSeam.current =
    stitchHereFrame && activeId ? { tabId: activeId, frame: stitchHereFrame } : null
  // The modify tools edit across the plan's sheets while Stitch is on.
  if (modifyStore) {
    const stitchTabId = activeId
    modifyStore.stitch = () => {
      const seam = stitchSeam.current
      return seam && seam.tabId === stitchTabId ? activeSheetStitch(seam.frame) : null
    }
  }
  const stitchFrom = activeStitch ? (stitchHere?.group ?? null) : null
  stitchNarrow.current =
    stitchFrom && stitchRead
      ? (views, levelName) => stitchStepViews(stitchRead, stitchFrom, views, levelName)
      : null
  // The state follows a page reached any other way.
  useEffect(() => {
    if (!activeStitch || !stitchHereView || !stitchPresentationId) return
    const { member, groupId } = stitchHereView
    if (activeStitch.memberKey === member.key && activeStitch.groupId === groupId) return
    operations.updatePresentation(stitchPresentationId, {
      stitch: { ...activeStitch, memberKey: member.key, groupId },
    })
  }, [activeStitch, stitchHereView, stitchPresentationId])
  const stitchPaneView = (presentation: PdfPresentation): StitchView | null => {
    const state = presentation.stitch
    if (!state) return null
    const view =
      presentation.id === activePresentation?.id
        ? stitchHereView
        : state.groupId && state.memberKey
          ? stitchViewFor(
              stitchRead?.member(state.groupId, state.memberKey, { asides: stitchAsides }) ?? null,
            )
          : null
    const shown = view ?? stitchShown.current.get(presentation.id) ?? null
    if (view) stitchShown.current.set(presentation.id, view)
    return shown && shown.member.pageId === presentation.pageId ? shown : null
  }
  /**
   * Makes `memberKey` the pane's active member: its sheet is shown in the place of the one shown
   * and nothing on screen moves, a right angle between them taken up by the view rotation. From a
   * click, `anchor` stays put if the plan has to turn, and a sheet not in this tab is said so.
   */
  const stitchActivate = (
    presentation: PdfPresentation,
    memberKey: string,
    anchor?: { x: number; y: number },
  ) => {
    const state = presentation.stitch
    const view = stitchPaneView(presentation)
    if (!state || !view || !stitchRead) return
    if (controllers.current.get(presentation.id)?.handingOver()) return
    const next = stitchViewFor(stitchRead.member(view.groupId, memberKey, { asides: stitchAsides }))
    const here = next?.neighbours.find((each) => each.member.key === view.member.key)
    if (!next || !here) return
    const { pageId } = next.member
    const rotation = controllers.current.get(presentation.id)?.handOver({
      pageId,
      map: (point) => applySheetTransform(here.transform, point),
      scale: here.scale,
      outline: { pageId, boxMm: next.boxMm },
      ...(anchor ? { anchor } : {}),
    })
    if (rotation === null || rotation === undefined) {
      if (!anchor) return
      const retry = () => runtime.commands.stitchActivate(presentation, memberKey, anchor)
      if (presentation.id !== activePresentation?.id || !revealHidden(pageId, retry))
        toast.info(`${next.member.sheetNumber ?? 'That sheet'} is not in this tab.`)
      return
    }
    operations.updatePresentation(presentation.id, {
      stitch: {
        memberKey,
        groupId: next.groupId,
        turn: normalizeRotation(state.turn + rotation - presentation.rotation),
      },
    })
  }
  /** Stitch off on a pane: what it turned the view by is taken back. */
  const stitchOff = (presentationId: string) => {
    const presentation = workspace?.presentations[presentationId]
    if (!presentation) return
    const turn = presentation.stitch?.turn ?? 0
    if (turn) {
      const rotation = normalizeRotation(presentation.rotation - turn)
      const controller = controllers.current.get(presentationId)
      if (controller) controller.rotateView(rotation)
      else operations.updatePresentation(presentationId, { rotation })
    }
    operations.updatePresentation(presentationId, { stitch: null })
  }
  const stitchPaneOf = (presentation: PdfPresentation, documentId: string) => {
    const view = stitchPaneView(presentation)
    if (!view) return null
    return {
      view,
      sources: stitchSources,
      onActivate: (memberKey: string, anchor?: { x: number; y: number }) =>
        stitchActivate(presentation, memberKey, anchor),
      // From the tab's own store where it has the page, so an edit shows at once.
      markups: {
        documentOf: (member: StitchMember) => {
          const store = sheetStores.storeFor(documentId)
          const ref = store?.refOf(member.pageId)
          return store && ref
            ? { document: store.viewOf([ref]), load: () => store.ensureLoaded([ref]) }
            : null
        },
        hideIsolateOf: (document: PdfDocument) => hideIsolateViewOf(presentation.id, document),
        revealedOf: (hidden: HideIsolateView) => revealedLooks(hidden, newIdsOf(presentation.id)),
      },
      outlineOf: (pageId: string) => {
        const pageDocument = pageDocumentOf(sheetStores.storeFor(documentId), pageId)
        const page = pageDocument
          ? (stitchRead?.page(pageDocument, pageId, {
              asides: stitchAsides,
            }) ?? null)
          : null
        const reached = stitchViewFor(page)
        return reached ? { pageId, boxMm: reached.boxMm } : null
      },
    }
  }
  // Match lines come from the regions pass, which runs only when asked: turning Stitch on asks for
  // the pages this plan needs, and the group appears as they are read.
  const stitchUnread = useMemo(
    () =>
      levels.nav && stitchDocumentId && stitchPageId && !stitchHereView
        ? stitchUnreadPages(levels.nav, stitchDocumentId, stitchPageId, stitchLevelId)
        : [],
    [levels.nav, stitchDocumentId, stitchPageId, stitchHereView, stitchLevelId],
  )
  // The sheet on screen does not wait for a long run to reach it, nor do the sheets of its plan:
  // the run takes them next, and goes on with the rest as before.
  const stitchNearKey = stitchPagesNear(
    activePages?.map((page) => page.id) ?? [],
    stitchPageId ?? '',
    [
      ...(stitchHere?.group?.members.map((member) => member.pageId) ?? []),
      ...stitchUnread.map((each) => each.pageId),
    ],
  ).join(',')
  const indexRunId = indexData.job?.state === 'running' ? indexData.job.jobId : null
  useEffect(() => {
    const documentId = stitchDocumentId ?? activeId
    if (!documentId || !stitchPageId || !indexRunId) return
    indexService?.prioritize(documentId, stitchNearKey.split(','))
  }, [stitchNearKey, stitchPageId, stitchDocumentId, activeId, indexRunId, indexService])
  // Pressing Stitch goes to Single page; once on, leaving Single page ends it.
  /** Why Stitch is off for a page: the overlays and the index read are the tab's, the rest the page's. */
  const stitchReasonFor = (
    page: Omit<Parameters<typeof stitchOffReason>[0], 'overlayOn' | 'loading' | 'indexRun'>,
  ) =>
    stitchOffReason({
      overlayOn: liveOverlay.on || !!revisionOverlayState,
      loading: indexData.loading,
      indexRun: indexData.reading,
      ...page,
    })
  const stitchReason = stitchReasonFor({
    singlePage: !activeStitch || activePresentation?.pageMode === 'single',
    page: stitchHere,
    view: stitchHereView,
    unread: stitchUnread.length,
    levelsOff: levels.group.disabledReason ?? null,
  })
  const stitchReadKey =
    activeStitch && activeId && stitchUnread.length
      ? `${activeId}|${stitchUnread.map((each) => each.pageId).join(',')}`
      : null
  const stitchReadAsked = useRef<string | null>(null)
  /** Why the last read of the match lines failed: the button says so until pressed again. */
  const [stitchReadError, setStitchReadError] = useState<string | null>(null)
  /** The read that ended with pages left unread (told by a toast): nothing more to wait for. */
  const [stitchReadOver, setStitchReadOver] = useState<string | null>(null)
  /** The pages this press has asked for so far, for the count on the button. */
  const stitchAsked = useRef(new Set<string>())
  if (!activeStitch || !stitchUnread.length) stitchAsked.current = new Set()
  for (const { pageId } of stitchUnread) stitchAsked.current.add(pageId)
  const stitchReading =
    stitchReadKey && stitchReadKey === stitchReadOver
      ? null
      : stitchReadingState({
          on: !!activeStitch,
          asked: stitchAsked.current.size,
          unread: stitchUnread.length,
          waiting: stitchHereView ? null : stitchReason,
        })
  // The reason is of this pane's plan: it does not follow to another page or tab.
  const stitchReadNow = useRef({ on: false, key: stitchReadKey, stitched: false })
  stitchReadNow.current = { on: !!activeStitch, key: stitchReadKey, stitched: !!stitchHereView }
  useEffect(() => {
    if (!stitchReadKey || !activeId) {
      // Stitch off, or the pages read: a later press asks again.
      if (!stitchReadKey) stitchReadAsked.current = null
      return
    }
    if (stitchReadAsked.current === stitchReadKey) return
    stitchReadAsked.current = stitchReadKey
    const key = stitchReadKey
    const pages = stitchUnread
    const end = (text: string) => {
      if (stitchPresentationId) runtime.commands.stitchOff(stitchPresentationId)
      setStitchReadError(text)
      toast.error(`Stitch is off. ${text}`)
    }
    // A project tab reads its pages by the tab; PDFs of a set each by their own.
    const reads = sheetStores.projectTab(activeId)
      ? [{ documentId: activeId, pageIds: pages.map((each) => each.pageId) }]
      : [...new Set(pages.map((each) => each.documentId))].map((documentId) => ({
          documentId,
          pageIds: pages
            .filter((each) => each.documentId === documentId)
            .map((each) => each.pageId),
        }))
    // Cleaned up (a tab change, an unmount): the run says nothing more (latent bug 1); a read not
    // finished is asked again when its key comes back (StrictMode's second mount, a switch back).
    let live = true
    let finished = false
    void runStitchRead({
      key,
      pages,
      reads,
      // A person is waiting: ahead of whatever the run has left.
      analyze: (documentId, pageIds) =>
        indexControls.analyze(documentId, {
          pageIds,
          passes: ['regions'],
          priorityPageIds: pageIds,
        }),
      index: indexService,
      settled: () => new Promise((resolve) => setTimeout(resolve, STITCH_READ_SETTLE_MS)),
      now: () => stitchReadNow.current,
      live: () => live,
      sheetsOf: (failed) => {
        const told =
          levels.nav && stitchDocumentId && stitchPageId
            ? stitchReadSheets(levels.nav, failed, stitchDocumentId, stitchPageId, stitchLevelId)
            : failed
        return told.flatMap(({ pageId }) => {
          const label = activePages?.find((page) => page.id === pageId)?.label
          return label ? [label] : []
        })
      },
      textOf: stitchReadFailedText,
      over: setStitchReadOver,
      end,
      warn: (text) => toast.error(text),
    }).finally(() => {
      finished = true
    })
    return () => {
      live = false
      if (!finished && stitchReadAsked.current === key) stitchReadAsked.current = null
    }
  }, [stitchReadKey])
  // Stitch and Overlay are one at a time (STV7), and Stitch needs Single page and a group: the
  // button's reasons say so, and what got round them (a page turned to, the agent's overlay, the
  // page mode's own control) ends it with a word.
  // A tab just made active has no navigation for a moment: nothing can be said of it yet.
  const stitchEnded = activeStitch && stitchRead ? stitchEndedText(stitchReason) : null
  useEffect(() => {
    if (!stitchEnded || !stitchPresentationId) return
    stitchOff(stitchPresentationId)
    toast.info(stitchEnded)
  }, [stitchEnded, stitchPresentationId])
  /**
   * Stitch's reading of `pageId` as `presentation` shows it: the page's document, the focused
   * level and the read page about the view's centre (null: nothing to stitch there).
   */
  const stitchPageAt = (presentation: PdfPresentation | undefined, pageId: string | null) => {
    const documentId = pageId ? pageDocumentOf(activeStore, pageId) : null
    const camera = presentation
      ? (pdfLiveCameras.get(presentation.id) ?? presentation.camera)
      : null
    const center =
      pageId && camera && activeLayout
        ? linkViewAt(
            shownStack(
              activeLayout,
              isPagedMode(activeLayout.arrangement.mode)
                ? (rowOfPage(activeLayout, pageId)?.slots[0]?.pageId ?? null)
                : null,
            ),
            pageId,
            camera,
          )?.centerMm
        : null
    const focus = levels.focusNow()
    const page =
      stitchRead && documentId && pageId
        ? stitchRead.page(documentId, pageId, {
            point: center ?? null,
            levelId: focus?.levelId ?? null,
            keep: null,
            levelAsked: !!levels.jumpedTo && levels.jumpedTo.viewKey === focus?.viewKey,
            asides: stitchAsides,
          })
        : null
    return { documentId, focus, page }
  }
  const stitchToggle = useMemo(
    () =>
      stitchPresentationId
        ? {
            on: !!activeStitch,
            ...(stitchReason ? { disabledReason: stitchReason } : {}),
            ...(stitchReading
              ? { tooltip: stitchReading.tooltip, reading: stitchReading.label }
              : stitchReadError
                ? { tooltip: stitchReadError }
                : stitchUnread.length
                  ? { tooltip: STITCH_REASONS.readFirst }
                  : {}),
            onToggle: () => {
              setStitchReadError(null)
              setStitchReadOver(null)
              if (activeStitch) {
                runtime.commands.stitchOff(stitchPresentationId)
                return
              }
              const presentation = pageStore.getPresentation(stitchPresentationId)
              const { page } = stitchPageAt(presentation, presentation?.pageId ?? null)
              const view = stitchViewFor(page)
              if (presentation && presentation.pageMode !== 'single')
                runtime.commands.setPageMode('single', presentation.coverPage)
              operations.updatePresentation(stitchPresentationId, {
                stitch: {
                  memberKey: view?.member.key ?? null,
                  groupId: view?.groupId ?? null,
                  turn: 0,
                },
              })
            },
          }
        : null,
    [
      stitchPresentationId,
      activeStitch,
      stitchReason,
      stitchReading?.label,
      stitchReading?.tooltip,
      stitchUnread.length,
      stitchReadError,
      stitchHereView,
      activePresentation?.pageMode,
      activePresentation?.coverPage,
    ],
  )
  // While Stitch is off, its availability belongs to the page shown now, not the page
  // on which the app shell last rendered. Active Stitch retains its shared controller.
  const stitchToggleForPage = (pageId: string | null) => {
    if (!stitchToggle || activeStitch || !stitchPresentationId) return stitchToggle
    const presentation = pageStore.getPresentation(stitchPresentationId)
    const { documentId, focus, page } = stitchPageAt(presentation, pageId)
    const view = stitchViewFor(page)
    const unread =
      levels.nav && documentId && pageId && !view
        ? stitchUnreadPages(levels.nav, documentId, pageId, focus?.levelId ?? null)
        : []
    const reason = stitchReasonFor({
      singlePage: true,
      page,
      view,
      unread: unread.length,
      levelsOff: levels.groupFor(pageId).disabledReason ?? null,
    })
    const { disabledReason: _disabledReason, ...rest } = stitchToggle
    return {
      ...rest,
      ...(reason ? { disabledReason: reason } : {}),
      tooltip: stitchReadError ?? (unread.length ? STITCH_REASONS.readFirst : undefined),
    }
  }
  runtime.commands.bind({ stitchActivate, stitchOff })
  // The Stitch button's error, cleared from the page's own control (`PageStitchReset`).
  const stitchErrorReset = useLatestHandlers({ reset: () => setStitchReadError(null) })
  return { activeStitch, stitchPaneOf, stitchToggle, stitchToggleForPage, stitchErrorReset }
}
