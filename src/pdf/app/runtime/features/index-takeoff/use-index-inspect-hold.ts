/**
 * Hold Alt to inspect and the drawing index read, at the root's place of `inspectHold`: the hold
 * past `startTool`, then `useDrawingIndex` with its 13 reasons to read.
 */
import { useRef } from 'react'
import { useDrawingIndex } from '../../../../drawing-index/use-drawing-index'
import { pdfFormatPainter } from '../../../../edit'
import { pdfPipetteStore } from '../../../../interaction/pipette'
import { liveOverlayOn } from '../../../../overlay/live-overlay'
import type { useLiveOverlayState } from '../../../../overlay/live-overlay-store'
import type { PdfHostedTool } from '../../../../tools/common'
import { PDF_FILL_AREA_TOOL_ID } from '../../../../tools/fill'
import { useInspectHold } from '../../../../tools/inspect/inspect-hold'
import type { useInspectSession } from '../../../../tools/inspect/inspect-session'
import {
  PDF_INSPECT_TOOL_ID,
  type PdfInspectToolState,
  pdfInspectHoldTool,
} from '../../../../tools/inspect/inspect-tool'
import type { PdfOneOffRun } from '../../../pdf-app-support/one-off-run'
import type {
  AppSet,
  PageStore,
  PdfToolId,
  RegionReview,
  RoomReview,
  SheetStores,
  TakeoffReview,
  ToolHost,
} from './root-types'

export interface IndexInspectHoldInput {
  tool: PdfToolId
  setTool: (tool: PdfToolId) => void
  setOneOff: (run: PdfOneOffRun | null) => void
  hasActiveDocument: boolean
  boardShown: boolean
  noSheets: string | boolean | null
  modifySession: unknown
  toolHost: ToolHost
  regionReview: RegionReview
  roomReview: RoomReview
  takeoffReview: TakeoffReview
  levelsInProject: boolean
  liveOverlayState: ReturnType<typeof useLiveOverlayState>
  overlayRows: unknown
  drawingIndexOpen: boolean
  showDrawingIndex: boolean
  showModelOnSheet: boolean
  activeId: string | null
  sheetStores: SheetStores
  library: Parameters<typeof useDrawingIndex>[0]['library']
  appSet: AppSet
  activePresentation: { pageId?: string | null } | null | undefined
  pageStore: PageStore
  activePresentationId: string | null
  /** Declared later in the root: read when the hold asks. */
  readonly inspectState: PdfInspectToolState | null
  readonly inspections: ReturnType<typeof useInspectSession>
}

export function useIndexInspectHold(input: IndexInspectHoldInput) {
  const { tool, setTool, setOneOff, toolHost, regionReview, roomReview, takeoffReview } = input
  const { hasActiveDocument, boardShown, noSheets, liveOverlayState } = input
  const { activeId, sheetStores, activePresentation } = input
  // Hold Alt to inspect: past `startTool`, so that the selection, the region and a view-only PDF
  // are as they were when Alt comes up.
  const inspectHoldReturn = useRef<PdfToolId>('select')
  const inspectHold = useInspectHold({
    canHold: () =>
      (tool === 'select' || tool === 'pan') &&
      hasActiveDocument &&
      !boardShown &&
      !noSheets &&
      !input.modifySession &&
      !toolHost.toolId &&
      !pdfFormatPainter().get().active &&
      !pdfPipetteStore.get().request &&
      // Alt-click there says a line is not an edge (S9).
      !(regionReview.state.open && regionReview.state.showEdges),
    running: toolHost.toolId === PDF_INSPECT_TOOL_ID,
    plainTool: tool === 'select' || tool === 'pan',
    inspectTool: tool === PDF_INSPECT_TOOL_ID,
    busy: () => toolHost.busy,
    start: () => {
      inspectHoldReturn.current = tool
      setOneOff({
        tool: pdfInspectHoldTool as unknown as PdfHostedTool<unknown>,
        returnTo: tool,
      })
      setTool(PDF_INSPECT_TOOL_ID)
    },
    end: () => {
      setOneOff(null)
      setTool(inspectHoldReturn.current)
    },
    // Its windows too: the last one may have come with the render that ends the run.
    hasCards: () =>
      !!input.inspectState?.windows.length ||
      input.inspections.session.getSnapshot().entries.some((entry) => entry.visible),
    dismiss: () => {
      const { entries } = input.inspections.session.getSnapshot()
      const loose = entries.some((entry) => entry.visible && !entry.pinned)
      if (loose) input.inspections.session.sync([])
      return loose
    },
  })
  const [indexData, indexControls] = useDrawingIndex({
    // Fill area reads the index's views and the set's edge rules.
    enabled:
      input.levelsInProject ||
      liveOverlayOn(liveOverlayState.state) ||
      liveOverlayState.wanted ||
      !!input.overlayRows ||
      input.drawingIndexOpen ||
      input.showDrawingIndex ||
      input.showModelOnSheet ||
      regionReview.state.open ||
      roomReview.state.open ||
      takeoffReview.open ||
      toolHost.toolId === PDF_FILL_AREA_TOOL_ID ||
      toolHost.toolId === PDF_INSPECT_TOOL_ID ||
      inspectHold.stays,
    documentId: activeId,
    openDocument: (id) => sheetStores.viewOf(id) ?? null,
    library: input.library,
    setState: input.appSet.state,
    // A project's sheets tab (SR18): its scroll filter (In view) and the page in view (On page).
    projectTab: (id) => sheetStores.projectTab(id),
    pageId: activePresentation?.pageId ?? null,
    pageStore: input.pageStore,
    presentationId: input.activePresentationId,
    onPageProjectedInPanel: true,
  })
  return { inspectHold, indexData, indexControls }
}
