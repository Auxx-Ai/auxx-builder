/**
 * View: zoom, panels, page modes and the view toggles. Contributed to the PDF action runtime
 * (`./contributions.ts`), moved from `pdf-app.tsx`'s `actionRuntime` literal as it was.
 */
import { setPdfAppearance } from '../../../../appearance/appearance-ui'
import { pdfGuideLinePreferences } from '../../../../guide-lines/preferences'
import { setCrosshairsOn } from '../../../../settings/crosshairs'
import { setLinkPreviewsOn } from '../../../../settings/link-previews'
import { zoneChoiceFields } from '../../../../takeoff/zones'
import { setPdfRulersShown } from '../../../../view/rulers-preference'
import { pdfLiveCameras } from '../../../../workspace/camera-store'
import { rotateView } from '../../../../workspace/state'
import { toggleInSet } from '../../../app-helpers'
import { updatePdfNavigator } from '../../../navigator-preference'
import { setPdfPageRail } from '../../../page-rail-preference'
import { togglePdfSheetBar } from '../../../sheet-bar-preference'
import type { PdfActionRuntimeDeps } from './action-deps'
import { contributeActions, type PdfActionContribution } from './contributions'

export function pdfViewActions(deps: PdfActionRuntimeDeps): PdfActionContribution[] {
  const {
    workspace,
    operations,
    frame,
    updateFrame,
    sidebarSections,
    navigatorOnPage,
    pageRailOn,
    rulersOn,
    guideLinePrefs,
    setTool,
    showChanges,
    setShowChanges,
    setHeaderFootersHidden,
    setLinksShownIn,
    setNotePopupsHiddenIn,
    commentsOpenIn,
    setCommentsOpen,
    linkPreviewsOn,
    crosshairsOn,
    colorActiveTabBy,
    patternActiveTabBy,
    activeId,
    activeBoardId,
    activePresentationId,
    activePresentation,
    navigatorSectionId,
    navigatorSectionOpen,
    activeDocument,
    activeController,
    currentPageNow,
    setNotePopupsIn,
    viewSync,
    canShowLeft,
    leftOpen,
    canShowRight,
    rightOpen,
    setRightOpen,
    showNavigatorSection,
    activeBoard,
    zoomTo,
    setPageMode,
    switchToDesign,
  } = deps
  return [
    contributeActions('view', {
      zoomBy: (factor) => {
        if (activeBoardId) return void activeBoard()?.zoomBy(factor)
        if (activePresentation)
          zoomTo(
            (pdfLiveCameras.get(activePresentation.id) ?? activePresentation.camera).zoom * factor,
          )
      },
      actualSize: () => zoomTo(1),
      fitPage: () => (activeBoardId ? activeBoard()?.fit() : activeController()?.fitPage()),
      fitWidth: () => (activeBoardId ? activeBoard()?.fit() : activeController()?.fitWidth()),
      rotate: (quarterTurns) => {
        if (!workspace || !activePresentation) return
        const controller = activeController()
        if (controller) controller.rotateView(rotateView(activePresentation.rotation, quarterTurns))
        else operations.rotate(activePresentation.id, quarterTurns)
      },
      pageMode: (mode) => setPageMode(mode, activePresentation?.coverPage ?? false),
      toggleCoverPage: () =>
        activePresentation &&
        setPageMode(activePresentation.pageMode, !activePresentation.coverPage),
      pdfAppearance: setPdfAppearance,
      toggleShowOriginalColors: () =>
        activePresentation &&
        operations.updatePresentation(activePresentation.id, {
          showOriginalColors: !activePresentation.showOriginalColors,
        }),
      pan: () => setTool('pan'),
      toggleLeft: () => canShowLeft && updateFrame({ leftOpen: !frame.leftOpen }),
      toggleRight: () => canShowRight && setRightOpen(!rightOpen),
      switchToDesign: () => void switchToDesign(),
      layout: (preset) => operations.setPreset(preset),
      toggleLinkPreviews: () => setLinkPreviewsOn(!linkPreviewsOn),
      toggleCrosshairs: () => setCrosshairsOn(!crosshairsOn),
      syncTiles: viewSync.run,
      toggleShowChanges: () => setShowChanges(!showChanges),
      toggleNavigatorOnPage: () => updatePdfNavigator({ overlay: !navigatorOnPage }),
      togglePageRail: () => setPdfPageRail(!pageRailOn),
      toggleSheetBar: () => togglePdfSheetBar(),
      toggleRulers: () => setPdfRulersShown(!rulersOn),
      toggleGuideLines: () => pdfGuideLinePreferences().set({ show: !guideLinePrefs.show }),
      toggleNavigatorInSidebar: () => {
        if (leftOpen && navigatorSectionOpen) sidebarSections.setOpen(navigatorSectionId, false)
        else showNavigatorSection()
      },
      toggleShowLinks: () => {
        const id = activePresentationId
        if (!id) return
        setLinksShownIn((shown) => toggleInSet(shown, id))
      },
      // View › Comments, per document for the session (PDF comments plan, C7); opens the Inspector.
      toggleComments: () => {
        if (!activeId) return
        const open = !commentsOpenIn.has(activeId) || !rightOpen
        setCommentsOpen(activeId, open)
        if (open && !rightOpen) updateFrame({ rightOpen: true })
      },
      // View › Show note popups, per document for the session.
      toggleNotePopups: () => {
        const id = activeId
        if (!id) return
        setNotePopupsHiddenIn((hidden) => toggleInSet(hidden, id))
      },
      setNotePopups: (scope, open) => {
        const pageId = currentPageNow()
        if (scope === 'page' && pageId) setNotePopupsIn({ kind: 'page', pageId }, open)
        else if (scope === 'all') setNotePopupsIn({ kind: 'all' }, open)
      },
      toggleHeaderFooters: () => {
        const id = activePresentation?.id
        if (!id) return
        setHeaderFootersHidden((hidden) => toggleInSet(hidden, id))
      },
      toggleFormHighlight: () => updateFrame({ highlightFormFields: !frame.highlightFormFields }),
      colorBy: (slot) => {
        if (!activeDocument) return
        const set = slot === null ? undefined : zoneChoiceFields(activeDocument)[slot]
        colorActiveTabBy(set?.id ?? null)
      },
      patternBy: (slot) => {
        if (!activeDocument) return
        const set = slot === null ? undefined : zoneChoiceFields(activeDocument)[slot]
        patternActiveTabBy(set?.id ?? null)
      },
    }),
  ]
}
