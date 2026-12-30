/**
 * A tile input for the tile tests: an idle PDF app with one document open in the active tab, no
 * tool, session or review running. Each callable is a stub; each value is the idle one.
 */
import { vi } from 'vitest'
import { createLiveOverlayStore } from '../../../overlay/live-overlay-store'
import { EMPTY_HIDE_ISOLATE, EMPTY_HIDE_ISOLATE_VIEW } from '../../../view/hide-isolate'
import type { PdfTileInput, PdfTileView } from './tile-input'

export const DOCUMENT_ID = 'doc-1'
export const PRESENTATION_ID = 'tab-1'

export function tileView(values: Partial<PdfTileView> = {}): PdfTileView {
  return {
    presentation: {
      id: PRESENTATION_ID,
      target: { kind: 'document', documentId: DOCUMENT_ID },
      camera: { zoom: 1 },
    },
    view: { documentId: DOCUMENT_ID, name: 'Plans', pages: [], records: { markups: [] } },
    documentId: DOCUMENT_ID,
    isActive: true,
    session: { viewOnly: () => null },
    ...values,
  } as unknown as PdfTileView
}

export function tileInput(values: Record<string, unknown> = {}): PdfTileInput {
  const none = new Set<string>()
  return {
    session: { viewOnly: () => null },
    pageStore: { getPresentation: vi.fn() },
    operations: { updateView: vi.fn() },
    sheetStores: {
      pageContentOf: vi.fn(),
      projectTab: () => null,
      viewOf: vi.fn(),
      run: vi.fn(),
    },
    failed: {},
    followedDocumentId: null,
    runFor: vi.fn(),
    activeId: DOCUMENT_ID,
    activePresentationId: PRESENTATION_ID,
    controllerRef: vi.fn(),
    notePopupsHiddenIn: none,
    valuesHiddenIn: none,
    linksShownIn: none,
    headerFootersHidden: none,
    frame: { units: 'mm', showScaleRegions: false, highlightFormFields: false },
    guideLinePrefs: { show: false, color: 'blue' },
    rulersOn: false,
    toolHost: { toolId: null, state: null },
    hostedTool: null,
    selectTextState: null,
    held: { alt: false },
    activeStack: null,
    selectedMarkups: [],
    sketchMarkupId: null,
    cropMarkupId: null,
    sketchRuns: false,
    fillRuns: false,
    formRuns: false,
    formState: null,
    countItemsOpen: null,
    selectedCountPoints: null,
    hideSimilarState: null,
    tool: 'select',
    inspectHold: { stays: false },
    menuSketch: null,
    contextMenu: vi.fn(),
    painter: { active: false },
    commandLine: { openFromContextMenu: vi.fn() },
    showModelOnSheet: false,
    modelOverlay: { items: new Map() },
    revisionPaneDrawn: null,
    revisionInVersions: false,
    liveOverlayState: { shown: createLiveOverlayStore().shown() },
    overlayPair: 'red-green',
    liveOverlayPane: null,
    currentPageId: null,
    visualSearch: { paneFor: () => null },
    hiddenDrawing: { overlayFor: vi.fn(), readOverlay: vi.fn() },
    pageIndexOverlays: new Map(),
    stitchSeam: { current: null },
    stitchPaneOf: () => null,
    projectCompareLayerOf: () => null,
    revisionStacksOf: () => null,
    sheetFoldsPane: () => null,
    formFieldsOf: () => null,
    formProposals: { state: { proposals: [], selectedIds: [] } },
    hideIsolateViewOf: () => EMPTY_HIDE_ISOLATE_VIEW,
    hideIsolateOf: () => EMPTY_HIDE_ISOLATE,
    hiddenOfPane: () => ({}),
    lockedIdsOf: () => null,
    newIdsOf: () => none,
    revealOf: () => false,
    placeIsolatePaneProps: () => ({ placeIsolate: null, fadeDrawing: null }),
    colorByOf: () => undefined,
    patternByOf: () => undefined,
    edgeHover: { set: vi.fn() },
    edgeTagsShown: () => false,
    selectedEdges: null,
    edgePicks: null,
    textEditing: null,
    ...values,
  } as unknown as PdfTileInput
}
