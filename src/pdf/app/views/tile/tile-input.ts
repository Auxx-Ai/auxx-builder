/**
 * What a PDF tile reads: the slots of the PDF app's results board (`pdfTileBoardInput`, by the
 * root's names) and the values on no slot, which the root passes as `<PdfTile>` props
 * (`PdfTileRootInput`, by the root's names too). Plain TypeScript.
 */
import type { MutableRefObject, ReactNode, Ref } from 'react'
import type { WorkspaceSurfaceIdentity } from '../../../../shell/workspace/contracts'
import type { useConfirm } from '../../../../ui/hooks/use-confirm'
import type { PdfSketchContextMenuEntry } from '../../../context-menu'
import type { createPdfEdgeHoverStore } from '../../../edit/edge-hover-store'
import type { PdfContextNode } from '../../../edit/node-menu'
import type { useFormProposals } from '../../../forms/form-proposals'
import type { PdfPageContext } from '../../../interaction/page-context-pick'
import type { pdfSelectionStore, usePdfSelectionContent } from '../../../interaction/selection'
import type { PdfDocument } from '../../../model/document'
import type { PdfPresentation } from '../../../workspace/contracts'
import type { overlayColorsOf } from '../../../overlay/live-overlay'
import type { useLiveOverlayState } from '../../../overlay/live-overlay-store'
import type { useModelOverlay } from '../../../project/model-overlay'
import type { sharedSetEditor } from '../../../project/set-editor'
import type { usePdfSession } from '../../../session/use-pdf-session'
import type { ConditionDialogRequest } from '../../../takeoff'
import type { usePdfToolHost } from '../../../tools/host'
import type { PdfPageViewController } from '../../../view'
import type { useVisualSearch } from '../../../visual-search/use-visual-search'
import type { usePdfWorkspace } from '../../../workspace/use-pdf-workspace'
import type { PdfToolId } from '../../actions'
import type { DialogRequestSetter, DialogRequests } from '../../dialog-requests'
import type { useHeldModifiers } from '../../pdf-app-support/hooks'
import type { PdfOneOffRun } from '../../pdf-app-support/one-off-run'
import type { PdfPaneProps, PdfPanePointer } from '../../pdf-pane'
import type { createPdfCursorScale } from '../../cursor-scale'
import type { useHiddenDrawing } from '../../use-hidden-drawing'
import type { usePdfIndexPanelHandlers } from '../../runtime/features/actions-keys/use-index-panel-handlers'
import type { useIndexInspectHold } from '../../runtime/features/index-takeoff/use-index-inspect-hold'
import type { useIndexLiveOverlay } from '../../runtime/features/index-takeoff/use-index-live-overlay'
import type { useIndexOverlays } from '../../runtime/features/index-takeoff/use-index-overlays'
import type {
  useIndexReviews,
  useTakeoffReviews,
} from '../../runtime/features/index-takeoff/use-index-reviews'
import type { useIndexTakeoff } from '../../runtime/features/index-takeoff/use-index-takeoff'
import type { useInspect } from '../../runtime/features/index-takeoff/use-inspect'
import type { useLevelInputs } from '../../runtime/features/index-takeoff/use-level-inputs'
import type { useRegionPick } from '../../runtime/features/index-takeoff/use-region-pick'
import type {
  formSessionOf,
  selectTextStateOf,
  sketchSessionOf,
} from '../../runtime/features/tools-sessions/tool-session'
import type { hideIsolateMenuOf } from '../../runtime/features/views-navigation/views-navigation'
import type { useTakeoffTile } from '../../takeoff-tile'
import type { ComponentProps } from 'react'
import type { GuidePanel } from '../../../guides/guide-panel'
import type { SummaryPanel } from '../../../takeoff'
import type { useMergedGuides } from '../../../guides/guides-context'
import { pdfResultsOf } from '../../runtime/results'
import '../../runtime/features/actions-keys/results'
import '../../runtime/features/project-revisions/results'
import '../../runtime/features/selection-editing/results'
import '../../runtime/features/tabs-documents/results'
import '../../runtime/features/tools-sessions/results'
import '../../runtime/features/views-navigation/results'

type Workspace = ReturnType<typeof usePdfWorkspace>
type Inspect = ReturnType<typeof useInspect>
type IndexInspectHold = ReturnType<typeof useIndexInspectHold>
type IndexOverlays = ReturnType<typeof useIndexOverlays>
type IndexReviews = ReturnType<typeof useIndexReviews>
type IndexTakeoff = ReturnType<typeof useIndexTakeoff>
type IndexLiveOverlay = ReturnType<typeof useIndexLiveOverlay>
type SketchSession = ReturnType<typeof sketchSessionOf>
type FormSessionState = ReturnType<typeof formSessionOf>
type PaneDrawing = NonNullable<PdfPaneProps['drawing']>
type PaneEdges = NonNullable<PdfPaneProps['edges']>
type GuidePanelProps = ComponentProps<typeof GuidePanel>
type BoardInput = ReturnType<typeof pdfTileBoardInput>
type ProjectTab = NonNullable<ReturnType<BoardInput['sheetStores']['projectTab']>>

/**
 * What a tile reads of the results board. Called in a tile's render, after the root's render
 * published every slot below, so each value is the one the root's local of that name holds.
 */
export function pdfTileBoardInput(runtime: object) {
  const results = pdfResultsOf(runtime)
  const { failed, sheetStores, sheetQueryOf, withProjectSheets } = results.read('sheetStoresCore')
  const { activeId, activePresentationId } = results.read('activeTab')
  const { activeStore } = results.read('activeTabStatus')
  const { frame, updateFrame } = results.read('framePreferences')
  const { rulersOn, guideLinePrefs } = results.read('sidebarFlags')
  const {
    valuesHiddenIn,
    linksShownIn,
    notePopupsHiddenIn,
    setCommentsOpen,
    colorByOf,
    colorActiveTabBy,
    patternByOf,
    hideIsolateOf,
    lockedIdsOf,
    revealOf,
    newIdsOf,
  } = results.read('tabViewMaps')
  const { stitchSeam } = results.read('viewsNavigation')
  const { hideIsolateViewOf, runHideIsolate, placeIsolatePaneProps } = results.read('hideIsolate')
  const { hostedTool } = results.read('hostedTool')
  const { paneHighlights } = results.read('selectionEditingTextSelection')
  const { selectedMarkups } = results.read('selectionEditingSelectionReasons')
  const { painter, formatPainterClick, formatPainterMarquee } = results.read(
    'selectionEditingMatchProperties',
  )
  const { editSketch } = results.read('sketchCommands')
  const { formPreviewPort } = results.read('formSession')
  const { formFieldsOf } = results.read('documentLifecycle')
  const { markupDoubleClick, commitMarkupText, cancelMarkupText } = results.read(
    'selectionEditingTextCommands',
  )
  const { continueCountOnEnter, turnSelection, gripClick } = results.read('countItemCommands')
  const { manageCategories, guideCategories } = results.read('selectionEditingSimilarAndTypes')
  const { chooseScale } = results.read('scaleCommands')
  const { selectedCountPoints, countItemsOpen } = results.read('countItemPicks')
  const { followedDocumentId } = results.read('projectSheetsTabs')
  const { projectCompareLayerOf } = results.read('projectCompare')
  const { links, linkPreviews } = results.read('appLinks')
  const { appSet, projectIssues, boards, rightOpen } = results.read('projectSet')
  const { revisionOverlay, revisionPaneDrawn, goToProjectChange, revisionInVersions } =
    results.read('projectRevisions')
  const { stitchPaneOf } = results.read('stitch')
  const { goToListMarkup } = results.read('navigation')
  const { commandLine } = results.read('pdfKeyboard')
  return {
    failed,
    sheetStores,
    sheetQueryOf,
    withProjectSheets,
    // The root's `runFor` is this method, taken off `sheetStores` once.
    runFor: sheetStores.runFor,
    activeId,
    activePresentationId,
    activeStore,
    frame,
    updateFrame,
    rulersOn,
    guideLinePrefs,
    valuesHiddenIn,
    linksShownIn,
    notePopupsHiddenIn,
    setCommentsOpen,
    colorByOf,
    colorActiveTabBy,
    patternByOf,
    hideIsolateOf,
    lockedIdsOf,
    revealOf,
    newIdsOf,
    stitchSeam,
    hideIsolateViewOf,
    runHideIsolate,
    placeIsolatePaneProps,
    hostedTool,
    paneHighlights,
    selectedMarkups,
    painter,
    formatPainterClick,
    formatPainterMarquee,
    editSketch,
    formPreviewPort,
    formFieldsOf,
    markupDoubleClick,
    commitMarkupText,
    cancelMarkupText,
    continueCountOnEnter,
    turnSelection,
    gripClick,
    manageCategories,
    guideCategories,
    chooseScale,
    selectedCountPoints,
    countItemsOpen,
    followedDocumentId,
    projectCompareLayerOf,
    links,
    linkPreviews,
    appSet,
    projectIssues,
    boards,
    rightOpen,
    revisionOverlay,
    revisionPaneDrawn,
    goToProjectChange,
    revisionInVersions,
    stitchPaneOf,
    goToListMarkup,
    commandLine,
  }
}

/** The tile input keys the board gives (`pdfTileBoardInput`). */
export type PdfTileBoardKey = keyof BoardInput

/** What the root still passes a tile: values on no feature's slot, by the root's names. */
export interface PdfTileRootInput {
  session: ReturnType<typeof usePdfSession>['session']
  pageStore: Workspace['pageStore']
  operations: Workspace['operations']
  dark: boolean
  confirm: ReturnType<typeof useConfirm>[0]
  selection: ReturnType<typeof pdfSelectionStore> | null
  selected: Pick<ReturnType<typeof usePdfSelectionContent>, 'ids'>
  takeoffTile: ReturnType<typeof useTakeoffTile>
  withPictures: (pane: ReactNode) => ReactNode
  /** The Markups List of a document (the root's `markupsList`). */
  markupsList: (document: PdfDocument) => ReactNode
  /** The context menu (the root's `contextMenu`): the Markups List's or the pages'. */
  contextMenu: (list: boolean) => ReactNode
  // The Drawing index tile.
  indexData: IndexInspectHold['indexData']
  indexControls: IndexInspectHold['indexControls']
  indexPanelControls: IndexInspectHold['indexControls']
  indexPanelHandlers: ReturnType<typeof usePdfIndexPanelHandlers>['indexPanelHandlers']
  activeViewDocuments: IndexOverlays['activeViewDocuments']
  indexTab: IndexReviews['indexTab']
  setIndexTab: IndexReviews['setIndexTab']
  indexSelection: IndexReviews['indexSelection']
  setIndexSelection: IndexReviews['setIndexSelection']
  showDrawingIndex: boolean
  reopenScheduleTakeoff: ReturnType<typeof useTakeoffReviews>['reopenScheduleTakeoff']
  setFitPick: DialogRequestSetter<DialogRequests['fitPick']>
  // The Guide tile.
  takeoffGuides: ReturnType<typeof useMergedGuides>
  guideTakeoff: { phase?: GuidePanelProps['phase'] }
  guideLink: GuidePanelProps['link']
  guideFocus: GuidePanelProps['focus']
  setGuideFocus: GuidePanelProps['onFocus']
  // The Takeoff in 3D, Cost, Changes and Summary tiles.
  selectMultiple: boolean
  setSelectMultiple: (on: boolean) => void
  sketchRuns: SketchSession['sketchRuns']
  showTakeoffObjects: (document: PdfDocument, ids: readonly string[]) => void
  setRevisionAlign: DialogRequestSetter<DialogRequests['revisionAlign']>
  openConditionDialog: (request: ConditionDialogRequest) => void
  summaryAllowances: ComponentProps<typeof SummaryPanel>['allowances']
  // Inspect and Hide Similar over the active pane.
  hideSimilarState: Inspect['hideSimilarState']
  hideSimilar: Inspect['hideSimilar']
  hideSimilarCardOffset: Inspect['hideSimilarCardOffset']
  setHideSimilarCardOffset: Inspect['setHideSimilarCardOffset']
  inspections: Inspect['inspections']
  inspectLength: Inspect['inspectLength']
  inspectArea: Inspect['inspectArea']
  inspectHover: Inspect['inspectHover']
  readInspectLevels: Inspect['readInspectLevels']
  openInspectEvidence: Inspect['openInspectEvidence']
  inspectTakeoff: Inspect['inspectTakeoff']
  runInspectAction: Inspect['runInspectAction']
  openHideSimilar: Inspect['openHideSimilar']
  inspectHold: IndexInspectHold['inspectHold']
  levelIndexes: ReturnType<typeof useLevelInputs>['levelIndexes']
  setOneOff: (run: PdfOneOffRun | null) => void
  setTool: (tool: PdfToolId) => void
  // The page pane: tools and sessions.
  toolHost: ReturnType<typeof usePdfToolHost<unknown>>
  hiddenDrawing: ReturnType<typeof useHiddenDrawing>
  tool: PdfToolId
  controllerRef: (presentationId: string) => Ref<PdfPageViewController | null>
  activeStack: PaneDrawing['stack'] | null
  drawingHost: PaneDrawing['host']
  textEdit: PaneDrawing['textEdit']
  selectTextState: ReturnType<typeof selectTextStateOf>
  held: ReturnType<typeof useHeldModifiers>
  pointSnap: NonNullable<PdfPaneProps['snap']>
  countAlignment: PdfPaneProps['countAlignment']
  snapContent: PdfPaneProps['snapContent']
  measureToolRuns: boolean
  fillRuns: SketchSession['fillRuns']
  menuSketch: SketchSession['menuSketch']
  sketchMenuEntries: PdfSketchContextMenuEntry[]
  formRuns: FormSessionState['formRuns']
  formState: FormSessionState['formState']
  sketchMarkupId: string | null
  cropMarkupId: string | null
  focusConditionId: string | null
  paneToolCursor: PdfPaneProps['toolCursor']
  textEditing: Parameters<BoardInput['commitMarkupText']>[2] | null
  // The page pane: pointer and context menu.
  showNavigatorSection: () => void
  pointer: MutableRefObject<(PdfPanePointer & { presentationId: string }) | null>
  contextPoint: MutableRefObject<(PdfPanePointer & { presentationId: string }) | null>
  lastHover: MutableRefObject<{ pageId: string; point: { x: number; y: number } } | null>
  cursorScale: ReturnType<typeof createPdfCursorScale>
  setContextSketchAt: (
    at: { pageId: string; point: { x: number; y: number }; mmPerPixel: number } | null,
  ) => void
  setContextPageId: (pageId: string | null) => void
  setContextLinkId: (linkId: string | null) => void
  setContextLeader: (leader: PdfPageContext['leader'] | null) => void
  setContextNode: (node: PdfContextNode | null) => void
  setContextFormWidget: (widget: { documentId: string; widgetId: string } | null) => void
  selectedRegion: string | null
  setSelectedRegionId: (id: string | null) => void
  // The page pane: overlays, the index and the project.
  showModelOnSheet: boolean
  modelOverlay: ReturnType<typeof useModelOverlay>
  liveOverlay: IndexLiveOverlay['liveOverlay']
  liveOverlayPane: IndexLiveOverlay['liveOverlayPane']
  liveOverlayState: ReturnType<typeof useLiveOverlayState>
  overlayPair: Parameters<typeof overlayColorsOf>[1]['pair']
  levels: IndexOverlays['levels']
  currentPageId: string | null
  activeProjectStore: ReturnType<ProjectTab['store']> | null
  revisionStacksOf: (documentId: string) => PdfPaneProps['revisionStacks']
  sheetFoldsPane: (
    documentId: string,
    pages: readonly { id: string }[],
  ) => PdfPaneProps['sheetFolds']
  visualSearch: ReturnType<typeof useVisualSearch>
  pageIndexOverlays: IndexOverlays['pageIndexOverlays']
  selectedIndexId: IndexTakeoff['selectedIndexId']
  selectIndexItem: IndexTakeoff['selectIndexItem']
  indexPagePoint: ReturnType<typeof useRegionPick>['indexPagePoint']
  // The page pane: forms.
  formProposals: ReturnType<typeof useFormProposals>
  acceptFormProposals: (
    proposals: ReturnType<typeof useFormProposals>['state']['proposals'],
  ) => string | null
  library: Parameters<typeof sharedSetEditor>[0]
  formButtons: NonNullable<PdfPaneProps['formButtons']>
  // The page pane: Hide/Isolate and the tab's view options.
  hiddenOfPane: (presentationId: string) => Pick<PdfPaneProps, 'hiddenOf'>
  hideIsolateMenu: ReturnType<typeof hideIsolateMenuOf>
  headerFootersHidden: ReadonlySet<string>
  headerFooterAuthor: string
  // The page pane: selection, edges and count items.
  selectedHoles: PdfPaneProps['selectedHoles']
  selectedEdges: NonNullable<PaneEdges['picked']>['edges'] | null
  edgePicks: { markupId: string; edges: NonNullable<PaneEdges['picked']>['edges'] } | null
  setEdgePicks: (picks: {
    markupId: string
    edges: NonNullable<PaneEdges['picked']>['edges']
  }) => void
  edgeHover: ReturnType<typeof createPdfEdgeHoverStore>
  edgeTagsShown: (presentationId: string, isActive: boolean) => boolean
  setCountPoints: (points: { markupId: string; indexes: number[] }) => void
  setCountItemMode: (mode: null) => void
}

/** Everything a tile reads: the board's slots and the root's props. */
export type PdfTileInput = BoardInput & PdfTileRootInput

/** The props of `<PdfTile>`: the surface it renders and what the root passes. */
export interface PdfTileProps extends PdfTileRootInput {
  identity: WorkspaceSurfaceIdentity
}

/** A document tile's surface, resolved by the router (`renderPdfTile`) before an entry renders. */
export interface PdfTileView {
  presentation: PdfPresentation
  /** The document's store's view: what the presentation shows. */
  view: PdfDocument
  documentId: string
  /** Whether the tile is the active tab's. */
  isActive: boolean
  session: NonNullable<PdfTileRootInput['session']>
}
