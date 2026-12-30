/**
 * Navigation and the camera (moved from `pdf-app.tsx`), React-free: zoom, Go to page and its reveal
 * of a hidden sheet, text and condition locate, the Zones section's go to, select, show only and
 * isolate, the Markups List and Comments rows, the Form fields section's click and the page mode.
 * Made once per render where the root declared `zoomTo`, with that render's values, as the closures
 * it replaces.
 *
 * A page the scroll filter hides is revealed first; the retry once the page is laid out calls the
 * command port (`runtime.commands.goToPage` and its kin), which runs the latest binding, as the
 * `latestX.current` bridges did. `usePdfNavigation` binds them.
 */
import { deviceLayout } from '../../../../../ui/lib/device-layout'
import type { PdfBox } from '../../../../../integrations/pdf'
import { openProjectSheets } from '../../../../../shell/project-sheets-route'
import { toast } from '../../../../../ui/components/sonner'
import type { useBoardWiring } from '../../../board-wiring'
import type { PdfDocumentForm } from '../../../../forms/document-form'
import { pdfFormFocusStore } from '../../../../forms/form-focus'
import { documentWidgetFillable } from '../../../../forms/tab-order'
import type { PdfSelectionStore } from '../../../../interaction/selection'
import { markupPopupNote } from '../../../../markups/geometry/note-popup'
import type { PdfNotePopupScope } from '../../../../commands/note-popups'
import type { PdfDocument } from '../../../../model/document'
import { findPdfPage } from '../../../../model/page-versions'
import { ZONES_LAYER_ID } from '../../../../model/zone'
import type { PagesBrowserStore } from '../../../../panel/pages-browser/pages-browser-store'
import type { PdfSidebarSections } from '../../../../panel/sidebar-sections'
import type { SheetStore } from '../../../../store/types'
import { categoryValueReader } from '../../../../takeoff/category-hide-isolate'
import { CONDITION_LOCATE_COVER_PX } from '../../../../takeoff/condition-locate'
import type { ConditionPlace } from '../../../../takeoff/condition-places'
import { goToZone, isZoneRow, selectZones, type ZoneGoHost } from '../../../../takeoff/zone-go'
import { type ZonePanelZone, zoneDrawStart, zoneSheetLimit } from '../../../../takeoff/zone-panel'
import type { PdfHostedTool } from '../../../../tools/common'
import { drawZoneStartingOn, PDF_DRAW_ZONE_TOOL_ID } from '../../../../tools/zone/draw-zone-tool'
import { clampPdfZoom, type PdfGoToPlacement } from '../../../../view'
import { type HideIsolateState, resolveMarkup } from '../../../../view/hide-isolate'
import type { PdfPageViewController } from '../../../../view/page-view'
import { pdfLiveCameras } from '../../../../workspace/camera-store'
import type { PdfPageMode, PdfPresentation } from '../../../../workspace/contracts'
import type { PdfWorkspace } from '../../../../workspace/state'
import type { PdfWorkspaceOperations } from '../../../../workspace/use-pdf-workspace'
import type { PdfToolId } from '../../../actions'
import { controllerOr } from '../../../app-helpers'
import { markupCenter } from '../../../pdf-app-support/markups-list-tile'
import type { PdfOneOffRun } from '../../../pdf-app-support/one-off-run'
import type { PdfAppFramePreferences } from '../../../preferences'
import type { SheetStores } from '../../../use-sheet-stores'
import type { PdfAppRuntime } from '../../core'
import type { ViewsNavigation } from './views-navigation'

export interface NavigationInput {
  boards: Pick<ReturnType<typeof useBoardWiring>, 'activeController'>
  activeBoardId: string | null
  workspace: PdfWorkspace | null
  activePresentation: PdfPresentation | null
  activeController: () => PdfPageViewController | undefined
  operations: PdfWorkspaceOperations
  activePresentationId: string | null
  revealHidden: (pageId: string, then: () => void) => boolean
  activeStore: SheetStore | null
  activeDocument: PdfDocument | null
  newIdsOf: (presentationId: string) => ReadonlySet<string>
  activeHideIsolate: HideIsolateState
  revealOf: (presentationId: string) => boolean
  flashObjects: (pageId: string, boxes: readonly PdfBox[]) => void
  selection: PdfSelectionStore | null
  sheetStores: SheetStores
  activeId: string | null
  pagesBrowserState: PagesBrowserStore
  sidebarSections: PdfSidebarSections
  updateFrame: (patch: Partial<PdfAppFramePreferences>) => void
  calibrationTools: Readonly<Record<string, PdfHostedTool<unknown>>>
  startTool: (id: PdfToolId, run?: PdfOneOffRun | null) => unknown
  showHiddenMarkups: (document: PdfDocument, ids: readonly string[]) => void
  setNotePopupsIn: (scope: PdfNotePopupScope, open: boolean) => void
  activeDocumentForm: PdfDocumentForm | null
}

export function navigationFor(
  runtime: PdfAppRuntime,
  input: NavigationInput,
  holders: Pick<ViewsNavigation, 'conditionLocateCamera'>,
) {
  const {
    boards,
    activeBoardId,
    workspace,
    activePresentation,
    activeController,
    operations,
    activePresentationId,
    revealHidden,
    activeStore,
    activeDocument,
    newIdsOf,
    activeHideIsolate,
    revealOf,
    flashObjects,
    selection,
    sheetStores,
    activeId,
    pagesBrowserState,
    sidebarSections,
    updateFrame,
    calibrationTools,
    startTool,
    showHiddenMarkups,
    setNotePopupsIn,
    activeDocumentForm,
  } = input
  const { conditionLocateCamera } = holders
  // A board tab's camera is its canvas's: the toolbar, menus and status bar zoom it.
  const activeBoard = boards.activeController
  const zoomTo = (zoom: number) => {
    const board = activeBoard()
    if (activeBoardId) return void board?.zoomTo(clampPdfZoom(zoom))
    if (!workspace || !activePresentation) return
    const controller = activeController()
    if (controller) controller.zoomTo(zoom)
    else
      operations.updateCamera(activePresentationId!, {
        zoom: clampPdfZoom(zoom),
      })
  }
  const goToPage = (
    pageId: string,
    pointMm?: { x: number; y: number },
    placement?: PdfGoToPlacement,
  ) => {
    if (!workspace) return
    // A page the scroll filter hides is shown first (a project tab widens its filter).
    if (revealHidden(pageId, () => runtime.commands.goToPage(pageId, pointMm, placement))) return
    controllerOr(
      activeController(),
      operations,
      activePresentationId,
      (controller) => controller.goToPage(pageId, pointMm, placement),
      { pageId },
    )
  }
  /** A text hit located (FN26 to FN30): flown to with the ring, its page shown first if hidden. */
  const locateText = (pageId: string, boxMm: PdfBox) => {
    if (!workspace) return
    if (revealHidden(pageId, () => runtime.commands.locateText(pageId, boxMm))) return
    controllerOr(
      activeController(),
      operations,
      activePresentationId,
      (controller) => controller.locate(pageId, boxMm),
      { pageId },
    )
  }
  const shownCamera = () =>
    activePresentation
      ? (pdfLiveCameras.get(activePresentation.id) ?? activePresentation.camera)
      : null
  /**
   * A page holding a condition's objects, or `box` of it (a category's object): fitted beside the
   * popover, its sheet shown first.
   */
  const locateConditionPage = (place: ConditionPlace, box?: PdfBox) => {
    if (!workspace) return
    if (revealHidden(place.pageId, () => runtime.commands.locateConditionPage(place, box))) return
    controllerOr(
      activeController(),
      operations,
      activePresentationId,
      (controller) => {
        controller.setInsetLeft(CONDITION_LOCATE_COVER_PX)
        controller.fitBox(
          place.pageId,
          box ?? { minX: 0, minY: 0, maxX: place.widthMm, maxY: place.heightMm },
        )
      },
      { pageId: place.pageId },
    )
    conditionLocateCamera.current = shownCamera()
  }
  /** A zone's row: `box` of its page fitted, its sheet shown first. */
  const showZonePlace = (place: ConditionPlace, box: PdfBox, then: () => void) => {
    if (!workspace) return
    if (revealHidden(place.pageId, () => runtime.commands.showZonePlace(place, box, then))) return
    controllerOr(
      activeController(),
      operations,
      activePresentationId,
      (controller) => {
        controller.setInsetLeft(0)
        controller.fitBox(place.pageId, box)
      },
      { pageId: place.pageId },
    )
    then()
  }
  /** What the Zones section's clicks need of the active tab (`zone-go.ts`). */
  const zoneGoHost = (): ZoneGoHost | null => {
    if (!activeStore || !activePresentationId) return null
    const presentationId = activePresentationId
    // Absent is not off, as the pane draws and the section's eyes read.
    const layerOff = !!activeDocument?.layers.some(
      (layer) => layer.id === ZONES_LAYER_ID && !layer.visible,
    )
    return {
      query: activeStore.query,
      ensureLoaded: (refs) => activeStore.ensureLoaded(refs),
      isHidden: (markup) => {
        if (layerOff) return true
        if (newIdsOf(presentationId).has(markup.id)) return false
        const { visibility } = resolveMarkup(activeHideIsolate, markup, {
          reveal: revealOf(presentationId),
          ...(activeDocument ? { markupValuesOf: categoryValueReader(activeDocument) } : {}),
        })
        return visibility === 'hidden' || visibility === 'dimmed'
      },
      show: (place, box, then) => runtime.commands.showZonePlace(place, box, then),
      flash: flashObjects,
      select: (ids) => selection?.select(ids),
    }
  }
  /** A zone fitted, flashed and selected wherever it lies (ZS9): `markups()` lists no zones. */
  const goToZoneById = (zoneId: string) => {
    const host = zoneGoHost()
    if (host) void goToZone(host, zoneId)
  }
  /** Select zones on a value: their sheets brought into the tab's view and loaded (ZS2, ZS9). */
  const selectZonesOf = (zones: readonly ZonePanelZone[]) => {
    const host = zoneGoHost()
    if (!host || !activeDocument) return
    const outside = zones
      .map((zone) => zone.pageId)
      .filter((pageId) => !findPdfPage(activeDocument, pageId))
    if (outside.length) sheetStores.revealPages(activeId, outside)
    void selectZones(
      host,
      zones.map((zone) => zone.id),
      zones.map((zone) => zone.ref),
    ).then((count) => {
      if (!count) toast.message('Those zones are hidden in this tab.')
    })
  }
  /**
   * Show only these sheets on a value (ZS12): a snapshot. A project's goes as a request does, so the
   * chip and the bar's count show it and it works with the Sheets section hidden; sheets the user hid
   * join for now, and the view moves only if the sheet being read leaves. A plain PDF's is the Pages
   * list's page limit.
   */
  const showOnlySheetsOf = (value: { name: string; zones: readonly ZonePanelZone[] }) => {
    const { sheetIds, pageIds } = zoneSheetLimit(value.zones)
    const tab = sheetStores.projectTab(activeId)
    if (tab) {
      if (!sheetIds.length) return
      const { asOfIssueId } = tab.filter()
      const filter = { ...(asOfIssueId ? { asOfIssueId } : {}), sheetIds }
      const stays = !!activePresentation?.pageId && pageIds.includes(activePresentation.pageId)
      tab.revealSheets(sheetIds)
      const asked = openProjectSheets({
        projectId: tab.projectId,
        tabId: tab.documentId,
        filter,
        ...(stays ? {} : { sheetId: sheetIds[0] }),
      })
      if (!asked) tab.setFilter(filter)
      return
    }
    if (!activePresentationId || !pageIds.length) return
    pagesBrowserState.setPageLimit(activePresentationId, { label: value.name, pageIds })
    if (sidebarSections.reveals('pages')) {
      updateFrame({ leftOpen: true })
      sidebarSections.reveal('pages')
    }
  }
  /** Isolate zone on a zone's row: its record may lie on a sheet not loaded yet. */
  const isolateZoneById = (zoneId: string) => {
    void activeStore?.query.records([zoneId]).then(([zone]) => {
      if (zone?.kind === 'zone') runtime.commands.isolateZoneRecord(zone)
    })
  }
  /** The Zones section's +: plain Draw zone, or on a value, the next free one if it is taken (ZS14). */
  const drawZoneFrom = (value: { fieldId: string; name: string; pageId: string | null } | null) => {
    const base = calibrationTools[PDF_DRAW_ZONE_TOOL_ID]
    if (!value || !activeDocument || !base) return startTool(PDF_DRAW_ZONE_TOOL_ID)
    const start = zoneDrawStart(activeDocument, value.fieldId, value.name, value.pageId)
    if (start.note) toast.message(start.note)
    startTool(PDF_DRAW_ZONE_TOOL_ID, {
      tool: drawZoneStartingOn(base, value.fieldId, start.value),
    })
  }
  const endConditionLocate = () => {
    const located = conditionLocateCamera.current
    conditionLocateCamera.current = null
    const camera = shownCamera()
    const controller = activeController()
    controller?.setInsetLeft(0)
    // A view the user has moved since stays where it is.
    if (
      located &&
      camera &&
      camera.zoom === located.zoom &&
      camera.pan.x === located.pan.x &&
      camera.pan.y === located.pan.y
    )
      controller?.fitPage()
  }
  /**
   * A Markups List row's markup framed on its page; a hidden or dimmed markup is shown again first.
   * A row of a sheet the scroll filter hides (project tab) widens the view first, then frames the
   * markup in the view that holds it.
   */
  const goToListMarkup = (documentId: string, markupId: string, show = false) => {
    if (show && activePresentationId && deviceLayout() === 'phone')
      operations.activate(activePresentationId)
    const view = sheetStores.viewOf(documentId)
    const markup = view?.records.markups.find((item) => item.id === markupId)
    if (view && markup) {
      showHiddenMarkups(view, [markup.id])
      goToPage(markup.pageId, markupCenter(markup), 'centre')
      return
    }
    const query = sheetStores.queryOf(documentId)
    const row = query?.markups({ ids: [markupId] })[0]
    if (row) {
      revealHidden(row.pageId, () => runtime.commands.goToListMarkup(documentId, markupId))
      return
    }
    // A zone has no markup row: on a sheet not in the view it goes as the Zones section's click does.
    if (documentId === activeId && query && isZoneRow(query, markupId)) goToZoneById(markupId)
  }

  /**
   * A Comments view row (PDF comments plan, C9): the markup shown (revealed when hidden) and
   * selected, as a Markups List row; a note's popup opens too (saved, no undo step, as N7).
   */
  const goToComment = (markupId: string) => {
    if (!activeId) return
    selection?.select([markupId])
    goToListMarkup(activeId, markupId)
    const markup = activeDocument?.records.markups.find((item) => item.id === markupId)
    const note = markup ? markupPopupNote(markup) : null
    if (note && !note.popup.open) setNotePopupsIn({ kind: 'markups', ids: [markupId] }, true)
  }

  /** The Form fields section's click outside the session (FA34): the field shown, in fill focused. */
  const goToFormField = (pageId: string, widgetId: string) => {
    const entry = activeDocumentForm?.widgetById(widgetId)
    if (!entry) return
    const box = entry.widget.box
    goToPage(pageId, { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }, 'centre')
    const file = entry.widget.fileWidget
    if (!file || !activePresentationId || !documentWidgetFillable(entry.field, entry.widget)) return
    pdfFormFocusStore(activePresentationId).focus(
      {
        name: entry.field.name,
        pageId,
        sourceIndex: file.sourceIndex,
        annotIndex: file.annotIndex,
      },
      { editing: entry.field.kind === 'text' },
    )
  }

  /** The active tab's page mode (decision 21): through its page view, which keeps the page. */
  const setPageMode = (pageMode: PdfPageMode, coverPage: boolean) => {
    if (!workspace || !activePresentation) return
    const controller = activeController()
    if (controller) controller.setPageMode(pageMode, coverPage)
    else
      operations.updatePresentation(activePresentation.id, {
        pageMode,
        coverPage,
      })
  }
  return {
    activeBoard,
    zoomTo,
    goToPage,
    locateText,
    locateConditionPage,
    showZonePlace,
    goToZoneById,
    selectZonesOf,
    showOnlySheetsOf,
    isolateZoneById,
    drawZoneFrom,
    endConditionLocate,
    goToListMarkup,
    goToComment,
    goToFormField,
    setPageMode,
  }
}
