/**
 * What the action state and the action runtime's contributions read from `pdf-app.tsx`'s render, by
 * the root's names. The root passes one object of its values each render; each contribution takes
 * the fields it uses. Types only, and none of React's.
 */
import type { TileWindow } from '../../../../../app-windows/tile-window-context'
import type { Setter } from '../../../../../runtime/core/cell-setter'
import type { FormAuthoringTool } from '../../../../../config/form-authoring-policy'
import type { DocumentFileHost, FileHost } from '../../../../../platform/platform'
import type { BarMode } from '../../../../../shell/actions/bar-mode-keys'
import type { BarSwitch } from '../../../../../shell/actions/bar-switch-keys'
import type { PdfAppearancePreference } from '../../../../../shell/preferences/registry'
import type { StatusField } from '../../../../../shell/ui/tool-status-bar'
import type { DocumentFile } from '../../../../../ui/document-file'
import type { useConfirm } from '../../../../../ui/hooks/use-confirm'
import type { RecentDocument } from '../../../../../ui/recent-documents'
import type { RowListChoiceMade } from '../../../../../ui/row-list-menu'
import type { BoardViewController } from '../../../../board/board-view'
import type { PdfClipboardBasePoint, PdfClipboardSourceView } from '../../../../clipboard/clipboard'
import type { PasteViewsContext } from '../../../../clipboard/paste-views'
import type { PdfAlignReasons } from '../../../../commands/align'
import type { PdfArrangeCommand } from '../../../../commands/arrange'
import type { PdfConvertSettings } from '../../../../commands/convert'
import type { DimensionStringReasons } from '../../../../commands/dimension-strings'
import type {
  imageCommandReasons,
  PdfDocumentImage,
  PdfImageCommand,
} from '../../../../commands/image'
import type { PdfNotePopupScope } from '../../../../commands/note-popups'
import type { CompareOptions, CompareRequest } from '../../../../compare/compare-model'
import type { AlignPagesRoute, DocumentSource } from '../../../../compare/document-source'
import type { PdfModifyHost } from '../../../../edit'
import type { PdfFormatPainterState } from '../../../../edit/format-painter'
import type { PdfModifyState } from '../../../../edit/modify-store'
import type { PdfContextNode, PdfNodeCommandSettings } from '../../../../edit/node-menu'
import type { EditFormState } from '../../../../forms/authoring/edit-form-tool'
import type { PdfFormFieldIndex } from '../../../../forms/field-cache'
import type { FormDataMember } from '../../../../forms/form-data-transfer'
import type { FormDetectScope } from '../../../../forms/form-proposals'
import type { PdfGuideLinePreferences } from '../../../../guide-lines/preferences'
import type { PdfRunCommand } from '../../../../inspector/run-command'
import type { PdfCountItemMode } from '../../../../interaction/count-items'
import type { PdfSelectionContent, PdfSelectionStore } from '../../../../interaction/selection'
import type { usePdfLinks } from '../../../../links/use-pdf-links'
import type { LeaderRef } from '../../../../markups/geometry/leaders'
import type { PdfSketchState } from '../../../../measure/sketch'
import type { PdfDocument, PdfPage } from '../../../../model/document'
import type { PdfGuideLine } from '../../../../model/guide-line'
import type { PdfMarkup, PdfTextMarkupVariant } from '../../../../model/markup'
import type {
  LiveOverlayPlacement,
  LiveOverlaySettings,
  LiveOverlayState,
  LiveOverlayView,
  OverlayColorsInForce,
} from '../../../../overlay/live-overlay'
import type { LiveOverlaySources } from '../../../../overlay/live-overlay-sources'
import type { OverlayRow } from '../../../../overlay/overlay-model'
import type { RevisionOverlayData } from '../../../../overlay/use-revision-overlay'
import type { PdfSidebarSections } from '../../../../panel/sidebar-sections'
import type { usePdfProjectIssues } from '../../../../project/issue-wiring'
import type { PdfFileCommandId } from '../../../../session/file-commands'
import type { PdfSession } from '../../../../session/pdf-session'
import type { PdfSignaturesDialogRequest } from '../../../../signatures/dialog/signatures-dialog'
import type { ProjectSheetStore } from '../../../../store/project-store'
import type { SheetStore } from '../../../../store/types'
import type { ConditionDialogRequest } from '../../../../takeoff'
import type { ConditionReuseRequest } from '../../../../takeoff/reuse-dialogs'
import type { SeamFrame } from '../../../../takeoff/seam-cut'
import type { TemplateBook } from '../../../../takeoff/use-template-books'
import type { ToolChestActions } from '../../../../tool-chest/actions'
import type {
  PdfAppStatusField,
  PdfHostedTool,
  PdfToolStatusField,
  PdfToolSteps,
} from '../../../../tools/common'
import type { PdfToolHost } from '../../../../tools/host/use-pdf-tool-host'
import type { SnapshotToolState } from '../../../../tools/snapshot/snapshot-tool'
import type { PdfSelectTextToolState, PdfTextEditRequest } from '../../../../tools/text'
import type { PdfTypesDialogRequest } from '../../../../types-dialog/types-dialog-model'
import type { PdfGoToPlacement, PdfPageViewController } from '../../../../view'
import type { HideIsolateCommand } from '../../../../view/hide-isolate'
import type { VisualSearchWiring } from '../../../../visual-search/use-visual-search'
import type { PdfPageMode, PdfPresentation } from '../../../../workspace/contracts'
import type { PdfWorkspace } from '../../../../workspace/state'
import type { PdfWorkspaceOperations } from '../../../../workspace/use-pdf-workspace'
import type { PdfDimensionStringCommand, PdfToolId } from '../../../actions'
import type { ClipboardBasePointKind } from '../../../app-commands/clipboard-base-point'
import type { useBoardWiring } from '../../../board-wiring'
import type { selectionReasons } from '../../../derive/selection-reasons'
import type { DialogRequestSetter } from '../../../dialog-requests'
import type { FormSessionWiring } from '../../../form-session-wiring'
import type { GoToSheet } from '../../../go-to-sheet'
import type { PdfLevels } from '../../../level-wiring'
import type { PdfOneOffRun } from '../../../pdf-app-support/one-off-run'
import type { PdfModifyModeRow } from '../../../pdf-modify-fields'
import type { PdfPanePointer } from '../../../pdf-pane'
import type { PdfPageOperations } from '../../../ports'
import type { PdfAppFramePreferences } from '../../../preferences'
import type { ProjectSheetTab } from '../../../project-sheet-tab'
import type { usePdfAppSet } from '../../../set-wiring'
import type { useTakeoffTile } from '../../../takeoff-tile'
import type { HiddenDrawing } from '../../../use-hidden-drawing'
import type { usePdfSelectionOptions } from '../../../use-pdf-selection-options'
import type { SheetStores } from '../../../use-sheet-stores'
import type { usePdfViewSyncControls } from '../../../view-sync-controls'

export interface PdfActionStateDeps {
  onOpenDesign: ((designId: string) => void) | undefined
  onSwitchToDesign: (() => void) | undefined
  session: PdfSession | null
  documentFiles: DocumentFileHost | undefined
  gettingStarted: boolean
  workspace: PdfWorkspace
  frame: PdfAppFramePreferences
  checklistSectionOpen: boolean
  toolChestShown: boolean
  navigatorOnPage: boolean
  pageRailOn: boolean
  sheetBarOn: boolean
  rulersOn: boolean
  guideLinePrefs: Readonly<PdfGuideLinePreferences>
  selectionOptions: ReturnType<typeof usePdfSelectionOptions>
  selectMultiple: boolean
  showChanges: boolean
  headerFootersHidden: ReadonlySet<string>
  valuesHiddenIn: ReadonlySet<string>
  linksShownIn: ReadonlySet<string>
  notePopupsHiddenIn: ReadonlySet<string>
  commentsOpenIn: ReadonlySet<string>
  linkPreviewsOn: boolean
  crosshairsOn: boolean
  colorByOf: (
    presentationId: string | null,
    document: PdfDocument | null | undefined,
  ) => string | undefined
  patternByOf: (
    presentationId: string | null,
    document: PdfDocument | null | undefined,
  ) => string | undefined
  edgeTagsShownIn: ReadonlySet<string>
  revealOf: (presentationId: string) => boolean
  activeId: string | null
  activeBoardId: string | null
  documentFile: DocumentFile | null
  recentDocuments: readonly RecentDocument[]
  activePresentationId: string | null
  activePresentation: PdfPresentation | null
  boardShown: boolean
  pdfSearchActive: boolean
  navigatorSectionOpen: boolean
  selected: PdfSelectionContent
  modifyState: PdfModifyState
  modifyStatus: { title: string; prompt: string; message: string } | null
  activeStore: SheetStore | null
  activeDocument: PdfDocument | null
  canMoveToOrganization: boolean
  takeoffTile: ReturnType<typeof useTakeoffTile>
  templateBooks: readonly TemplateBook[] | undefined
  currentPageId: string | null
  hiddenDrawing: HiddenDrawing
  activeFormFields: PdfFormFieldIndex | null
  sketchRuns: boolean
  sketchTool: string | null
  sketchFolds: boolean
  sketchArrows: boolean
  menuSketch: PdfSketchState | null
  toolSteps: Readonly<PdfToolSteps>
  sessionHistory: boolean
  sketchSteps: Readonly<PdfToolSteps>
  runningVariant: 'highlight' | 'underline' | 'strikeout'
  textSelectionChars: number
  shownTool: PdfToolId
  selectedMarkups: PdfMarkup[]
  dimensionReasons: DimensionStringReasons | undefined
  guideLinesOffered: boolean
  selectedGuides: PdfGuideLine[]
  editSketchReason: string | null
  createSimilarReason: string | null
  continueCountReason: string | null
  turnAllReason: string | null
  simplifyReason: string | null
  lineCommandReasons: Record<
    'join' | 'reverse' | 'explode' | 'convert-polygon' | 'convert-polyline',
    string | null
  >
  combineReasons: Record<'merge' | 'subtract' | 'intersect', string | null>
  editTextReason: string | null
  fitBoxToTextReason: string | null
  addNoteReason: string | null
  removeNoteReason: string | null
  addLeaderReason: string | null
  deleteLeaderReason: string | null
  nodeReasons:
    | Partial<
        Record<
          | 'add-node'
          | 'delete-node'
          | 'split-here'
          | 'make-arc'
          | 'straighten-edge'
          | 'fillet-corner',
          string | null
        >
      >
    | undefined
  resetToTypeReason: string | null
  selectionLocked: boolean
  resetLabelPositionReason: string | null
  arrangeReasons:
    | Record<PdfArrangeCommand, string | null>
    | { readonly front: null; readonly forward: null; readonly backward: null; readonly back: null }
  alignReasons: PdfAlignReasons | undefined
  convertTargetList: ReturnType<typeof selectionReasons>['convertTargetList']
  duplicateTargetList: ReturnType<typeof selectionReasons>['duplicateTargetList']
  convertReason: string | null
  painter: PdfFormatPainterState
  formRuns: boolean
  formState: EditFormState | null
  formTabOrderShown: boolean
  editFormReason: string | null
  contextFormWidget: { documentId: string; widgetId: string } | null
  editGroupState: string | null
  groupReason: string | null
  ungroupReason: string | null
  editGroupReason: string | null
  recentImages: PdfDocumentImage[]
  imageReasons: ReturnType<typeof imageCommandReasons>
  hideIsolateState:
    | {
        reasons: Readonly<Record<HideIsolateCommand | 'reset', string | null>>
        hardens: Readonly<Partial<Record<HideIsolateCommand, boolean>>>
        isolateZone?: string | null
        presets?: string | null
      }
    | undefined
  revealedSelection: () => PdfMarkup[]
  takenOffWithObjects: string[]
  hideTakenOffOn: boolean
  selectedCountPoints: number[] | null
  pages: PdfPage[]
  pageIndex: number | null
  fileReasons: Record<PdfFileCommandId, string | null>
  fileHidden: Set<PdfFileCommandId>
  viewSync: ReturnType<typeof usePdfViewSyncControls>
  activeProjectStore: ProjectSheetStore | null
  links: ReturnType<typeof usePdfLinks>
  appSet: ReturnType<typeof usePdfAppSet>
  goToSheet: GoToSheet
  boards: ReturnType<typeof useBoardWiring>
  canShowLeft: boolean
  leftOpen: boolean
  canShowRight: boolean
  rightOpen: boolean
  visualSearch: VisualSearchWiring
  drawingIndexOpen: boolean
  showDrawingIndex: boolean
  showModelOnSheet: boolean
  guideOpen: boolean
  liveOverlayState: { state: LiveOverlayState; shown: LiveOverlayState; wanted: boolean }
  pdfAppearance: PdfAppearancePreference
  overlayLegendOn: boolean
  levels: PdfLevels
  liveOverlayPane: {
    views: ReadonlyMap<string, readonly LiveOverlayView[]>
    settings: LiveOverlaySettings
    colors: OverlayColorsInForce
    placement: LiveOverlayPlacement
    sources: LiveOverlaySources
    onSwipe: (change: { swipe?: number; swipeAxis?: 'x' | 'y' }) => void
  } | null
  revisionOverlay: RevisionOverlayData
  changeStepReason: string | null | undefined
  selectedLinkReason:
    | 'A locked markup cannot be changed. Unlock it first.'
    | 'Select one link first'
    | null
  shownBarSwitches: BarSwitch[]
  shownBarModes: BarMode[]
  notePopupState:
    | { page: { open: number; closed: number }; all: { open: number; closed: number } }
    | undefined
  hasPreviousVersion: (pageId: string | null) => boolean
  /** A module constant of `pdf-app.tsx`. */
  CAMERA_OFFERED: boolean
}

export interface PdfActionRuntimeDeps {
  session: PdfSession | null
  files: FileHost
  documentFiles: DocumentFileHost | undefined
  workspace: PdfWorkspace
  operations: PdfWorkspaceOperations
  frame: PdfAppFramePreferences
  updateFrame: (patch: Partial<PdfAppFramePreferences>) => void
  confirm: ReturnType<typeof useConfirm>[0]
  setLibraryOpen: Setter<boolean>
  setPageFieldOpen: Setter<boolean>
  sidebarSections: PdfSidebarSections
  navigatorOnPage: boolean
  pageRailOn: boolean
  rulersOn: boolean
  guideLinePrefs: Readonly<PdfGuideLinePreferences>
  selectionOptions: ReturnType<typeof usePdfSelectionOptions>
  setSelectMultiple: Setter<boolean>
  stitchSeam: { current: { tabId: string; frame: SeamFrame } | null }
  sheetStores: SheetStores
  setTool: Setter<PdfToolId>
  setStatusesOpen: DialogRequestSetter<boolean>
  setBatchLinkOpen: DialogRequestSetter<boolean>
  setAddToProjectOpen: DialogRequestSetter<boolean>
  setOverlayRows: DialogRequestSetter<OverlayRow[] | null>
  setSlipSheetOpen: DialogRequestSetter<boolean>
  setCompareRequest: Setter<CompareRequest | null>
  compareOptions: CompareOptions | undefined
  showChanges: boolean
  setShowChanges: (on: boolean) => void
  setTextEditing: Setter<{
    presentationId: string
    markupId: string
    request: PdfTextEditRequest
    fresh?: readonly string[]
  } | null>
  setClipboardVersion: Setter<number>
  pointer: { current: (PdfPanePointer & { presentationId: string }) | null }
  contextPoint: { current: (PdfPanePointer & { presentationId: string }) | null }
  contextLeader: ({ markupId: string } & LeaderRef) | null | undefined
  contextNode: PdfContextNode | null
  setScalesOpen: DialogRequestSetter<boolean>
  setHeaderFootersOpen: DialogRequestSetter<boolean>
  setHeaderFootersHidden: Setter<ReadonlySet<string>>
  setTypesDialog: DialogRequestSetter<PdfTypesDialogRequest | null>
  setSignaturesDialog: DialogRequestSetter<{
    request: PdfSignaturesDialogRequest
    armOnDone: boolean
  } | null>
  setZoneSetsOpen: DialogRequestSetter<boolean>
  setValuesHiddenIn: Setter<ReadonlySet<string>>
  setLinksShownIn: Setter<ReadonlySet<string>>
  setNotePopupsHiddenIn: Setter<ReadonlySet<string>>
  commentsOpenIn: ReadonlySet<string>
  setCommentsOpen: (documentId: string, open: boolean) => void
  linkPreviewsOn: boolean
  crosshairsOn: boolean
  colorActiveTabBy: (setId: string | null) => void
  patternActiveTabBy: (setId: string | null) => void
  countPoints: { markupId: string; indexes: number[] } | null
  setCountPoints: Setter<{ markupId: string; indexes: number[] } | null>
  setEdgeTagsShownIn: Setter<ReadonlySet<string>>
  setConditionReuse: DialogRequestSetter<ConditionReuseRequest | null>
  lockedIdsOf: (presentationId: string, document: PdfDocument) => ReadonlySet<string>
  concealedIds: { current: ReadonlySet<string> | null }
  activeId: string | null
  activeBoardId: string | null
  documentFile: DocumentFile | null
  recentDocuments: readonly RecentDocument[]
  activePresentationId: string | null
  activePresentation: PdfPresentation | null
  navigatorSectionId: 'navigator' | 'boardNavigator'
  navigatorSectionOpen: boolean
  selection: PdfSelectionStore | null
  activeDocument: PdfDocument | null
  setMoveToOrganizationOpen: Setter<boolean>
  hiddenLayerIds: ReadonlySet<string>
  activeController: () => PdfPageViewController | undefined
  shownProjectId: string | null
  takeoffTile: ReturnType<typeof useTakeoffTile>
  templateBooks: readonly TemplateBook[] | undefined
  openConditionDialog: (request: ConditionDialogRequest) => void
  openPdfSample: () => void
  /** Its promise settles when the command has run (`PdfActionRuntime.file.run`). */
  runFileCommand: (id: PdfFileCommandId) => unknown
  currentPageNow: () => string | null
  hiddenDrawing: HiddenDrawing
  runFor: (id: string | null | undefined) => PdfRunCommand
  runCommand: PdfRunCommand
  comparePreviousVersion: (documentId: string, pageId: string) => void
  documentSource: () => DocumentSource
  routeAlignPages: (route: AlignPagesRoute | null) => void
  removeCompareResults: (runId: string) => void
  pageOperations: PdfPageOperations | undefined
  endTool: () => void
  tileWindow: TileWindow
  toolHost: PdfToolHost
  sketchRuns: boolean
  toolSteps: Readonly<PdfToolSteps>
  sessionHistory: boolean
  sketchHistory: (value: 'undo' | 'redo') => void
  selectTextState: PdfSelectTextToolState | null
  textSelectionChars: number
  copyTextSelection: () => void
  selectAllText: () => void
  markupTextSelection: (variant: PdfTextMarkupVariant) => void
  openFind: () => void
  searchTextSelection: () => void
  noteTextSelection: () => void
  calloutTextSelection: () => void
  replaceTextSelection: () => Promise<void>
  modifyHost: () => PdfModifyHost | null
  editInput: () => {
    document: PdfDocument
    selection: PdfSelectionStore
    run: PdfRunCommand
    pageId: string | null
    stitch: SeamFrame | null
  } | null
  refused: (refusal: string | null) => void
  formDataMember: (documentId: string) => Promise<FormDataMember | null>
  formDataSetMembers: () => Promise<FormDataMember[]>
  importFormData: () => Promise<void>
  startTool: (id: PdfToolId, run?: PdfOneOffRun | null) => void
  startHostedTool: (tool: { id: string }, run?: Omit<PdfOneOffRun, 'tool'>) => void
  startMarkupTool: (id: string) => void
  selectedMarkupList: () => PdfMarkup[]
  selectedMarkups: PdfMarkup[]
  guideLinesOffered: boolean
  selectedGuides: PdfGuideLine[]
  sketchPiece: PdfMarkup | null
  noteTarget: ReturnType<typeof selectionReasons>['noteTarget']
  addNoteReason: string | null
  removeNoteReason: string | null
  nodeSettings: PdfNodeCommandSettings
  convertSettings: () => PdfConvertSettings
  startFormatPainter: () => void
  editSketch: (
    markupId: string,
    options?: { startFold?: boolean; startArrow?: string; openArrow?: string },
  ) => void
  formRuns: boolean
  formState: EditFormState | null
  runFormDetect: (scope?: FormDetectScope) => void
  startFormSession: (
    tool: FormAuthoringTool | null,
    extra?: { chest?: EditFormState['chest']; selection?: readonly string[] },
  ) => void
  formWiring: FormSessionWiring
  contextFormWidget: { documentId: string; widgetId: string } | null
  sendFormSwitch: (field: string, on: boolean) => void
  setNotePopupsIn: (scope: PdfNotePopupScope, open: boolean) => void
  editText: () => void
  continueCount: () => void
  dimensionString: (command: PdfDimensionStringCommand) => void
  turnAll: () => void
  splitCountItems: () => void
  moveCountItems: () => void
  splitCountByMark: () => void
  joinCounts: () => void
  resetItemValues: () => void
  createSimilar: () => void
  openTypes: () => void
  pickImages: (camera?: boolean) => Promise<void>
  openSnapshotColors: () => void
  setRecentImagesOpen: Setter<boolean>
  copySelectionAsImage: () => Promise<void>
  pickStampFile: () => Promise<void>
  runImageCommand: (command: PdfImageCommand, ids?: readonly string[]) => Promise<void>
  snapshotTool: PdfHostedTool<SnapshotToolState>
  labelRegionTool: PdfHostedTool<SnapshotToolState>
  startSignature: () => void
  chest: ToolChestActions
  chestAddSelection: (setId?: string) => string | null
  chestReport: (refusal: string | null | Promise<string | null>) => void
  runHideIsolate: (command: HideIsolateCommand) => void
  toggleRevealHidden: () => void
  showHiddenSelection: () => void
  resetHideIsolate: () => void
  isolateZone: () => void
  isolateWindowTool: PdfHostedTool<SnapshotToolState>
  toggleTakenOff: () => void
  selectedPagesNow: () => string[]
  setScaleForPages: (pageIds?: readonly string[]) => void
  copyScaleFrom: (pageIds?: readonly string[]) => void
  detectScales: (pageIds?: readonly string[]) => void
  startAddLeader: () => void
  selectedCountPoints: number[] | null
  countItemsOpen: PdfCountItemMode | null
  activeProjectTab: ProjectSheetTab | null
  filledTileId: { current: string | null }
  viewSync: ReturnType<typeof usePdfViewSyncControls>
  links: ReturnType<typeof usePdfLinks>
  appSet: ReturnType<typeof usePdfAppSet>
  goToSheet: GoToSheet
  projectIssues: ReturnType<typeof usePdfProjectIssues>
  boards: ReturnType<typeof useBoardWiring>
  canShowLeft: boolean
  leftOpen: boolean
  canShowRight: boolean
  rightOpen: boolean
  setRightOpen: (open: boolean) => void
  showNavigatorSection: () => void
  visualSearch: VisualSearchWiring
  setShowDrawingIndex: Setter<boolean>
  setShowModelOnSheet: Setter<boolean>
  setDetectRoomsOpen: Setter<boolean>
  levels: PdfLevels
  stepProjectChange: (direction: 1 | -1) => void
  checkRevisionLinksOfView: () => void
  regionPageIds: () => string[]
  detectRegions: (pageIds?: string[]) => void
  startFillArea: () => void
  copyTakeoffTo: (pageIds?: readonly string[], sourcePageId?: string) => void
  hostedKeyFields: readonly StatusField<PdfAppStatusField>[] | null
  emitHostedKeyField: (field: PdfToolStatusField, value: string | boolean) => void
  modifyKeyRow: PdfModifyModeRow | null
  activeBoard: () => BoardViewController | undefined
  zoomTo: (zoom: number) => void
  goToPage: (
    pageId: string,
    pointMm?: { x: number; y: number },
    placement?: PdfGoToPlacement,
  ) => void
  focusFirstConditionRow: { current: (() => void) | null }
  setPageMode: (pageMode: PdfPageMode, coverPage: boolean) => void
  switchToDesign: () => Promise<void>
  pasteFromMenu: (
    at: (PdfPanePointer & { presentationId: string }) | null,
    keepPaperSize?: boolean,
  ) => Promise<void>
  clipboardViewOf: (basePoint: PdfClipboardBasePoint) => PdfClipboardSourceView | null
  startClipboardBasePoint: (kind: ClipboardBasePointKind) => void
  pasteViewsContext: () => PasteViewsContext
  openPasteSpecial: (
    images: File[],
    at: (PdfPanePointer & { presentationId: string }) | null,
  ) => void
  choosePasteSpecial: (
    choice: RowListChoiceMade,
    at: (PdfPanePointer & { presentationId: string }) | null,
    images?: File[],
  ) => void
}
