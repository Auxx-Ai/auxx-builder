/**
 * The tiles and panels (cost, agent activity, guide, takeoff 3D and tile, changes, drawing index)
 * and hiding (hide and isolate, taken off, visual search, reveal hidden, zones). Contributed to the
 * PDF action runtime (`./contributions.ts`), moved from `pdf-app.tsx`'s `actionRuntime` literal as
 * it was.
 */
import { setZonesLayerVisibleMutation } from '../../../../commands/layers'
import { ZONES_LAYER_ID } from '../../../../model/zone'
import { PDF_TAG_EDGES_TOOL_ID } from '../../../../tools/edge-tags/tag-edges-tool'
import { PDF_DRAW_ZONE_TOOL_ID } from '../../../../tools/zone/draw-zone-tool'
import type { PdfActionRuntimeDeps } from './action-deps'
import { contributeActions, type PdfActionContribution } from './contributions'

export function pdfPanelActions(deps: PdfActionRuntimeDeps): PdfActionContribution[] {
  const {
    operations,
    contextPoint,
    setZoneSetsOpen,
    activeDocument,
    takeoffTile,
    currentPageNow,
    hiddenDrawing,
    runCommand,
    refused,
    startTool,
    startHostedTool,
    selectedMarkups,
    runHideIsolate,
    toggleRevealHidden,
    showHiddenSelection,
    resetHideIsolate,
    isolateZone,
    isolateWindowTool,
    toggleTakenOff,
    filledTileId,
    visualSearch,
    setShowDrawingIndex,
    setShowModelOnSheet,
  } = deps
  return [
    contributeActions('cost', { toggle: () => operations.toggleCost() }),
    contributeActions('agentActivity', { toggle: () => operations.toggleAgentActivity() }),
    contributeActions('guide', { toggle: () => operations.toggleGuide() }),
    contributeActions('takeoff3d', {
      toggle: () => operations.toggleTakeoff3d(filledTileId.current === null),
    }),
    contributeActions('takeoffTile', takeoffTile.action ?? undefined),
    contributeActions('projectChanges', { toggle: () => operations.toggleProjectChanges() }),
    contributeActions('drawingIndex', {
      toggle: () => operations.toggleDrawingIndex(),
      toggleOverlay: () => setShowDrawingIndex((shown) => !shown),
      toggleModelOverlay: () => setShowModelOnSheet((shown) => !shown),
    }),
    contributeActions('hideIsolate', {
      apply: runHideIsolate,
      reset: resetHideIsolate,
      isolateZone,
      isolateWindow: () => startHostedTool(isolateWindowTool),
      preset: (preset) => void hiddenDrawing.runPreset(preset, currentPageNow()),
    }),
    contributeActions('hideTakenOff', { toggle: toggleTakenOff }),
    contributeActions('visualSearch', {
      tool: visualSearch.startTool,
      findSimilar: () =>
        visualSearch.findSimilar(selectedMarkups, contextPoint.current?.point ?? null),
    }),
    contributeActions('revealHidden', { toggle: toggleRevealHidden, show: showHiddenSelection }),
    contributeActions('zones', {
      sets: () => setZoneSetsOpen(true),
      draw: () => startTool(PDF_DRAW_ZONE_TOOL_ID),
      tagEdges: () => startTool(PDF_TAG_EDGES_TOOL_ID),
      // View › Show zones: the Zones layer's visibility (A8; saved and undoable as every layer's).
      toggleShow: () => {
        const shown = !!activeDocument?.layers.some(
          (layer) => layer.id === ZONES_LAYER_ID && layer.visible,
        )
        refused(runCommand(setZonesLayerVisibleMutation(!shown)))
      },
    }),
  ]
}
