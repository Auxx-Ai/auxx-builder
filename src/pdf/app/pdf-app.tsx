import { useTemplateBooks } from '../takeoff/use-template-books'
import { createPdfCursorScale } from './cursor-scale'
import {
  createPdfHideSimilarTool,
  type HideSimilarPresets,
} from '../tools/hide-similar/hide-similar-tool'
import { useTileWindow } from '../../app-windows/tile-window-context'
import {
  type ComponentProps,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type Ref,
} from 'react'
import {
  type PdfMarkupPictureSource,
  PdfMarkupPicturesProvider,
} from '../markups/render/markup-pictures'
import type { PdfBox } from '../../integrations/pdf'
import { toast } from '../../ui/components/sonner'
import { useModelOverlay } from '../project/model-overlay'
import { useLiveOverlayState } from '../overlay/live-overlay-store'
import { STITCH_OVERLAY_REASON } from '../overlay/stitch-view'
import { useConfirm } from '../../ui/hooks/use-confirm'
import { useDarkMode } from '../../ui/lib/theme'
import { usePersistedPreference } from '../../ui/preference-storage'
import { browserStorage } from '../../shell/preference-values'
import { usePreference } from '../../shell/preferences/hooks'
import { applyKeymap } from '../../shell/actions/keys'
import { useAppKeymap } from '../../shell/keyboard/use-keymap'
import { AppFrame } from '../../shell/ui/app-frame'
import {
  useAgentOpenDocuments,
  cloudReviewerReason,
  cloudViewOnlyReason,
  useCloudDocuments,
} from '../../ui/cloud-document'
import { useAgentChangesSource } from '../../ui/cloud-agent-changes'
import {
  cloudDocumentPlace,
  type DocumentLocation,
  useCloudOrganizations,
  useCloudMoveTargets,
} from '../../ui/move-to-organization-dialog'
import { useDocumentFile } from '../../ui/document-file'
import { useRecentDocuments, WELCOME_RECENT_LIMIT } from '../../ui/recent-documents'
import { useLibraryEntries } from '../../shell/library-store'
import { pdfModifyModeRow } from './pdf-modify-fields'
import { barModes, fieldBarSwitches } from '../../shell/ui/bar-key-fields'
import { type ToolBarCommand } from '../../shell/ui/tool-status-bar'
import { useNarrow } from '../../ui/lib/viewport'
import {
  type PdfModifyHost,
  pdfModifyStatus,
  pdfModifyStore,
  pdfToolModes,
  usePdfModifyState,
} from '../edit'
import type { PdfConvertSettings } from '../commands/convert'
import { withSeamPieces } from '../commands/group-rules'
import { IMAGE_FILE_ACCEPT, PDF_IMAGE_CROP_TOOL_ID } from '../tools/image'
import {
  NOTE_POPUP_OPEN_COMMIT,
  type PdfNotePopupScope,
  popupCounts,
  setNotePopupsOpenMutation,
} from '../commands/note-popups'
import type { RowListChoiceMade } from '../../ui/row-list-menu'
import { PDF_SNAPSHOT_TOOL } from '../tools/snapshot'
import { pdfToolChestStore, toolChestActions, toolChestArmState } from '../tool-chest'
import { type TakeoffImportRequest } from './takeoff-import-dialog'
import { pdfTemplateStore, usePdfTemplates } from '../template/store'
import { isTakeoffKind } from '../model/takeoff'
import { pdfCommandRefusal } from '../inspector'
import type { PdfFieldRowsHost } from '../inspector/rows-table-view'
import { lendOpenProjectStores, openProjectStoreOf } from '../project/auto-links'
import { useVisualSearchRevisions } from '../visual-search/use-visual-search-revisions'
import type { PdfPageContext } from '../interaction/page-context-pick'
import { pdfSelectionStore, usePdfSelectionContent } from '../interaction/selection'
import {
  PdfContextMenu,
  PdfContextMenuEntries,
  type PdfSketchContextMenuEntry,
} from '../context-menu'
import type { PdfTextMarkupVariant } from '../model/markup'
import { pdfAuthorStore } from '../settings'
import { usePdfAuthor } from '../settings/use-pdf-author'
import { PDF_AGENT_BUSY_REASON } from '../agent/host'
import { createPdfAgentServices } from '../agent/app-services'
import type { PdfAgentContextInput } from './agent-context'
import { PageCurrent } from './page-current'
import { usePdfAgentHost } from '../agent/use-pdf-agent-host'
import { lendOpenPdfs } from '../agent/open-pdfs'
import { storeHolding } from '../store/store-holding'
import { useDrawingIndexService } from '../drawing-index/use-drawing-index'
import { legendSearch, useCountFromLegend } from '../visual-search/use-count-from-legend'
import { OverlayMenu } from './overlay-menu'
import { RevisionOverlayButton } from './revision-overlay-button'
import { NOT_AN_EDGE_CONTEXT_MM } from '../drawing/edge-overlay'
import { PDF_EDIT_FORM_TOOL_ID } from '../forms/authoring/edit-form-tool'
import { type FormDetectScope, useFormProposals } from '../forms/form-proposals'
import { type FormDetectPageRead, formDetectPageReader } from '../forms/detect-run'
import { type FormFieldProposal, NO_TABLE_MESSAGE, tableFillProposals } from '../forms/detect'
import { acceptFormProposalsMutation } from '../commands/form-detect'
import { pdfFormTabOrderStore, useShowPdfFormTabOrder } from '../forms/tab-order-badges'
import type { Point2 } from '../../geometry/vec2'
import { FORM_MODIFY_FIELD } from '../forms/authoring/session-edit'
import { formSessionRests, formSessionWiring } from './form-session-wiring'
import {
  appMarkupAuthor,
  appMarkupStyleDefaults,
  type PdfHostedTool,
  type PdfToolContext,
  type PdfToolStatusField,
  PDF_FINISH_FIELD,
} from '../tools/common'
import { usePdfToolHost, usePdfToolKeys, usePdfToolSnapAssist } from '../tools/host'
import {
  pageTextCache,
  PDF_SELECT_TEXT_TOOL_ID,
  type PdfTextEditRequest,
  pdfTextToolEditRequest,
  takeFindText,
} from '../tools/text'
import { deleteMarkupsMutation, LOCKED_MARKUP_MESSAGE } from '../commands/markups'
import { addDrawnZoneMutation } from '../commands/zones'
import type { PdfDrawnSlopeArrow } from '../inspector/field-rows-view'
import { type PdfZoneRequest } from '../tools/zone/draw-zone-tool'
import {
  createPdfFillAreaTool,
  FILL_LOCKED_MESSAGE,
  FILL_READY_FIELD,
  type FillAreaState,
  PDF_FILL_AREA_TOOL_ID,
} from '../tools/fill'
import { PDF_PAINT_BUCKET_TOOL_ID } from '../tools/paint-bucket'
import { PDF_TAG_EDGES_TOOL_ID } from '../tools/edge-tags/tag-edges-tool'
import { SNAP_TOOL_DEFAULTS } from '../../editor/snap/settings'
import { MarkupsListPanel } from '../list'
import { countPointsOffShapeIn } from '../measure/count-on-shape'
import {
  appMarkupTypeMemory,
  NO_MARKUP_TYPE,
  pinnedMarkupTypes,
  SNAPSHOT_TYPE_MEMORY_KEY,
  toolMarkupTypeId,
  typedMarkupStyles,
} from '../markup-types/tool-type'
import {
  type PdfRunLabelText,
  runLabelTextOf,
  toolLabelStatusField,
} from '../markup-types/tool-label'
import { applyLabelFontPatch, type PdfLabelFontPatch } from '../model/label-font'
import { markupDefaultLabelFont, rememberLabelFont } from '../settings/markup-defaults'
import { isTypedMarkupKind, markupTypeById } from '../model/markup-type'
import type { PdfLabelFont, PdfMarkupKind } from '../model/markup'
import {
  type EditSketchState,
  PDF_EDIT_SKETCH_TOOL_ID,
  SKETCH_COMMAND_FIELD,
  SKETCH_LOCKED_MESSAGE,
} from '../measure/sketch'
import { useDetectScalesOpener } from '../measure/ui'
import { type PdfMarkup } from '../model/markup'
import { type PdfDocument } from '../model/document'
import { createPdfEdgeHoverStore } from '../edit/edge-hover-store'
import type { PdfEdgeSelection } from '../edit/edge-picking'
import { hasTaggableEdges, isEdgeOf, type PdfEdgeTagMarkup } from '../model/edge-tags'
import {
  PDF_SKETCH_NODE_LABELS,
  pdfSketchNodeEntries,
  pdfSketchNodeValue,
  pdfSketchPointsMenuEntries,
  SKETCH_NODE_FIELD,
} from '../measure/sketch/sketch-session'
import { type PdfSketchPointsCommand, SKETCH_POINTS_FIELD } from '../measure/sketch/sketch-points'
import { type PdfContextNode } from '../edit/node-menu'
import { restorePdfBefore } from '../session/restore-before'
import {
  createPdfPointSnap,
  pageLineworkSnapContent,
  pdfGestureSnapSettings,
  PDF_SNAP_TOOLBAR_OPTIONS,
  pdfLineworkSnapChoices,
  pdfLineworkSnapSwitches,
  pdfGuideLineSnapSwitch,
  type PdfSnapContent,
  snapClassesRequestOf,
  usePdfLineworkSnapOptions,
  usePdfGuideLineSnap,
  usePdfSnapSettings,
  stitchSnapSource,
} from '../snap'
import { appVisualSearchSources } from '../visual-search/sources'
import type { VisualSearchMember } from '../visual-search/run'
import { useVisualSearch } from '../visual-search/use-visual-search'
import { PDF_VISUAL_SEARCH_TOOL_ID } from '../visual-search/tool'
import { isSupersededInRegister } from '../../persistence/project-register'
import { type FadeDrawingPreference, readFadeDrawing, writeFadeDrawing } from './place-isolate'
import { type HiddenDrawingMasks } from '../view/hidden-drawing'
import { useHiddenDrawing } from './use-hidden-drawing'
import {
  readTakeoffFocusPreference,
  statusRowTypeId,
  takeoffFocusConditionId,
  takeoffRunConditionId,
  writeTakeoffFocusPreference,
} from './takeoff-focus'
import { PDF_CALIBRATE_TOOL_ID } from '../tools/calibrate'
import { removePageScalesMutation } from '../commands/scale-pages'
import { type PdfCountItemMode } from '../interaction/count-items'
import type { useScaleSuggestions } from './scale-suggestions'
import { PageScaleSuggestionsProvider } from './page-scale-suggestions'
import { openPageIn, readContentPage } from './store-reads'
import { appCountPlacementMemory, countGripAlignment } from '../tools/measure/count'
import { appMeasureTypeMemory, PDF_MEASURE_TEXT_TOOL_ID } from '../tools/measure/dimension'
import { requestDimensionText } from '../edit/dimension-text-overlay'
import { followerPresentationId, markupsListPresentationId } from '../workspace/contracts'
import { markupGuideLink, takeoffContext } from '../guides/guide-links'
import { useEditSketchTakeoff3dPreview } from '../takeoff-3d/edit-sketch-preview'
import { PdfGuidesProvider, useMergedGuides } from '../guides/guides-context'
import { contentLinework, measurementSnapSource, watchedContentLinework } from './measure-wiring'
import { isPagedMode, rowOfPage, shownStack, stackPages } from '../view/page-layout'
import { type SheetFold } from '../view/page-folds'
import { NO_SHEET_FOLDS } from './sheet-folds'
import type { WorkspaceSurfaceIdentity } from '../../shell/workspace/contracts'
import { PDF_FILE_COMMANDS, type PdfFileCommandId } from '../session/file-commands'
import { documentFormValues } from '../forms/document-form'
import { formatValue as formatFormValue } from '../forms/formats'
import { resolveFormLinks } from '../forms/links'
import { FormLinkPicker } from '../inspector/form-link-picker'
import { formatSample } from '../forms/formats'
import { fieldPatchCommand } from '../forms/authoring/session-commands'
import { linkedWidgetValues } from '../forms/shown-values'
import { useFormLinkContext } from '../forms/use-form-links'
import { formDrawingOf } from '../forms/form-drawing'
import type { PdfFormButtonRunner } from '../forms/buttons'
import { signatureFieldBoxAt } from '../forms/field-values'
import { documentForm, type PdfDocumentForm } from '../forms/document-form'
import type { PdfFormWidgetInspectorPort } from '../inspector/form-widget-inspector'
import { formValueText } from '../forms/field-values'
import { pdfFormFocusStore, usePdfFormFocus } from '../forms/form-focus'
import { resolveWidget } from '../forms/form-layer'
import { usePdfSession } from '../session/use-pdf-session'
import { AUXX_EXTENSION } from '../../persistence/auxx-format'
import { usePlatform } from '../../platform/platform-context'
import { type PdfPageViewController } from '../view'
import { openPdfDocumentIds } from '../workspace/contracts'
import { activeBoardIdOf } from './board-wiring'
import { type PdfWorkspace } from '../workspace/state'
import { workspaceAllowsQuietPage } from '../workspace/page-quiet-eligibility'
import { usePdfViewSyncControls } from './view-sync-controls'
import { usePdfViewMotion } from '../workspace/view-motion'
import { usePdfWorkspace } from '../workspace/use-pdf-workspace'
import {
  useActiveTab,
  useActiveTabStatus,
  useDocumentLifecycle,
  useSheetStoresCore,
  useTabLifecycle,
  useTabsDocuments,
  useTabViewMaps,
} from './runtime/features/tabs-documents/use-tabs-documents'
import { PdfAppRuntimeProvider, usePdfAppRuntimeInstance } from './runtime/react/use-pdf-app'
import { formClipboardHasFields, subscribeFormClipboard } from '../forms/authoring/form-clipboard'
import { pdfResultsOf } from './runtime/results'
import { PdfActionBarHost } from './views/action-bar/pdf-action-bar-host'
import { PdfAppBody } from './views/body/pdf-app-body'
import {
  agentToolOf,
  endToolForAgentOf,
  liveAgentToolOf,
} from './runtime/features/tools-sessions/agent-tool'
import { toolCommitEnv } from './runtime/features/tools-sessions/commit-env'
import {
  drawingToolRunsOf,
  formSessionOf,
  measureToolRunsOf,
  paneToolCursorOf,
  selectTextStateOf,
  sketchSessionOf,
  snapHostActive,
} from './runtime/features/tools-sessions/tool-session'
import { toolCommandsOf } from './runtime/features/tools-sessions/tools-sessions'
import {
  useCountItemCommands,
  useCountItemPicks,
} from './runtime/features/tools-sessions/use-count-items'
import { useFormSession, useFormTabCycle } from './runtime/features/tools-sessions/use-form-session'
import { useMismatchPrompts } from './runtime/features/tools-sessions/use-mismatch-prompts'
import { useScaleCommands } from './runtime/features/tools-sessions/use-scale-commands'
import { useSketchCommands } from './runtime/features/tools-sessions/use-sketch-commands'
import {
  useCalibrationTools,
  useHostedTool,
  useTextTools,
} from './runtime/features/tools-sessions/use-tool-assembly'
import { useToolActivities } from './runtime/features/tools-sessions/use-tool-activities'
import { useToolCommands } from './runtime/features/tools-sessions/use-tools-sessions'
import './runtime/features/selection-editing/results'
import { useGroupsImages } from './runtime/features/selection-editing/use-groups-images'
import { useHighlights } from './runtime/features/selection-editing/use-highlights'
import { useMatchProperties } from './runtime/features/selection-editing/use-match-properties'
import { useNudge } from './runtime/features/selection-editing/use-nudge'
import { usePaste } from './runtime/features/selection-editing/use-paste'
import { usePasteEvents } from './runtime/features/selection-editing/use-paste-events'
import { usePasteState } from './runtime/features/selection-editing/use-paste-state'
import { useSelectionBar } from './runtime/features/selection-editing/use-selection-bar'
import { useSelectionReasons } from './runtime/features/selection-editing/use-selection-reasons'
import { useSimilarAndTypes } from './runtime/features/selection-editing/use-similar-and-types'
import { useSnapshotSignatures } from './runtime/features/selection-editing/use-snapshot-signatures'
import { useTextCommands } from './runtime/features/selection-editing/use-text-commands'
import { useTextSelection } from './runtime/features/selection-editing/use-text-selection'
import { visualSearchMembersOf } from './runtime/features/index-takeoff/index-takeoff-model'
import './runtime/features/index-takeoff/results'
import { takeoffTabsOf } from './runtime/features/index-takeoff/takeoff-tabs'
import { useCopyTakeoff } from './runtime/features/index-takeoff/use-copy-takeoff'
import { useIndexInspectHold } from './runtime/features/index-takeoff/use-index-inspect-hold'
import { useIndexLiveOverlay } from './runtime/features/index-takeoff/use-index-live-overlay'
import { useIndexOverlays } from './runtime/features/index-takeoff/use-index-overlays'
import {
  useIndexReviews,
  useTakeoffReviews,
} from './runtime/features/index-takeoff/use-index-reviews'
import { useIndexTakeoff } from './runtime/features/index-takeoff/use-index-takeoff'
import { useInspect } from './runtime/features/index-takeoff/use-inspect'
import { useLevelInputs } from './runtime/features/index-takeoff/use-level-inputs'
import { useRegionPick } from './runtime/features/index-takeoff/use-region-pick'
import { useRegionReviewCommands } from './runtime/features/index-takeoff/use-region-review'
import { useRoomDetection } from './runtime/features/index-takeoff/use-room-detection'
import { pdfActionStateOf } from './runtime/features/actions-keys/action-state'
import { pdfContextMenuParts } from './runtime/features/actions-keys/context-menu'
import './runtime/features/actions-keys/results'
import { pdfSelectionBarActions } from './runtime/features/actions-keys/selection-bar-actions'
import { usePdfBarHandlers } from './runtime/features/actions-keys/use-bar-handlers'
import { usePdfGettingStartedActions } from './runtime/features/actions-keys/use-getting-started-actions'
import { usePdfIndexPanelHandlers } from './runtime/features/actions-keys/use-index-panel-handlers'
import { usePdfActions } from './runtime/features/actions-keys/use-pdf-actions'
import { usePdfKeyLatest } from './runtime/features/actions-keys/use-pdf-key-latest'
import { usePdfKeyboard } from './runtime/features/actions-keys/use-pdf-keyboard'
import { usePdfRibbon } from './runtime/features/actions-keys/use-pdf-ribbon'
import { usePdfSheetBar } from './runtime/features/actions-keys/use-sheet-bar'
import { openLinkUrl } from '../links/use-pdf-links'
import {
  PDF_ACTION_DEFINITIONS,
  PDF_DIMENSION_TOOL_IDS,
  PDF_MARKUP_TOOLS,
  type PdfToolId,
  PDF_SKETCH_CONNECT_ACTION,
  PDF_SKETCH_MERGE_ACTION,
  PDF_SKETCH_MERGE_CENTER_ACTION,
} from './actions'
import { pageIndexOf } from './format'

import { appWindows } from '../../app-windows/registry'
import { usePdfKeepAlive } from './use-pdf-keep-alive'
import { useAppShown } from '../../shell/app-visibility'
import { previousVersionCompareRequest } from '../compare/compare-model'
import { useTakeoffMarkupLend } from './takeoff-markup-lend'
import { useFirstTakeoffGate } from './first-takeoff'
import { useTakeoffTile } from './takeoff-tile'
import { type AlignPagesRoute } from '../compare/document-source'
import { appDocumentSource } from './document-source'
import { revisionDepthsOf } from '../revisions/stack-edges'
import { useVersionViewSource } from './sheet-history'
import { useEditSketchDraft } from '../measure/sketch/edit-sketch-draft'
import { useSketchEdgeStates } from '../measure/sketch/sketch-edges'
import { type PdfPanePointer } from './pdf-pane'
import { formatQuantity } from '../checklist/checklist-section'
import type { SummaryAllowance } from '../takeoff/summary'
import { usePdfChecklist } from '../checklist/use-checklist'
import {
  createPagesBrowserStore,
  type PagesBrowserPlace,
} from '../panel/pages-browser/pages-browser-store'
import { createSheetBarHeights } from '../panel/sheet-bar'
import { usePdfSelectionOptions } from './use-pdf-selection-options'
import { usePdfSetMarkupsList } from './set-markups-list'
import { NO_PAGE_CONTENT } from '../store/file-store'
import { useSheetStoreAppSnapshot } from './use-sheet-stores'
import { pdfTextArrival } from './text-arrival'
// Sheets tab names for the shell. IS-2: Sheets tabs showing the set as issued.
import { projectOfSheetsTab } from '../../shell/project-sheets-route'
import { useShownProject } from '../../shell/shown-project'
import { useRunningCommandSwitchGuard } from '../../ui/running-command-switch-dialog'
import { waitUntil } from '../../shell/running-command-switch'
import { createSheetFileSource } from '../project/sheet-file-source'
import { PdfTypeSampleContext } from '../inspector/type-picker-field'
import { PdfKindIcon, pdfTypeIconById } from '../types-dialog/type-sample'
import { type PdfSelectionBarCommand } from '../selection-bar'
import { PdfPanelToggle } from './pdf-toolbars'
import { paletteMutation } from '../commands/palettes'
import {
  DocumentPaletteContext,
  type DocumentPalettes,
} from '../../ui/color-popover/palette-source'
import { DragSessionProvider } from '../../ui/drag/drag-session'
import { useSelectModifierCursor } from '../../ui/tool-cursor'
import { pagesBrowserSource } from './pages-browser-source'
import type { PdfPageOperations } from './ports'
import { type ConditionImportSources, type ConditionDialogRequest } from '../takeoff'
import { useHeldModifiers, useLatestHandlers } from './pdf-app-support/hooks'
import { markupCenter } from './pdf-app-support/markups-list-tile'
import type { PdfOneOffRun } from './pdf-app-support/one-off-run'
import type { PdfAppProps } from './pdf-app-support/props'
import { pdfPageOperations } from './derive/page-operations'
import { EDIT_TEXT_LOCKED_REASON, RESET_LOCKED_REASON } from './derive/selection-reasons'
import { useProjectCompare } from './runtime/features/project-revisions/use-project-compare'
import { useProjectRevisions } from './runtime/features/project-revisions/use-project-revisions'
import { useProjectSet } from './runtime/features/project-revisions/use-project-set'
import { useProjectSheetsRequests } from './runtime/features/project-revisions/use-project-sheets-requests'
import { useProjectSheetsTabs } from './runtime/features/project-revisions/use-project-sheets-tabs'
import { createFileDropDefault } from './app-commands/file-drop-default'
import { createFileHandlers } from './app-commands/file-handlers'
import { createFormDataCommands } from './app-commands/form-data-commands'
import { modifyModeHandlersFor } from './app-commands/modify-mode-handlers'
import { pdfHideIsolate } from './runtime/features/views-navigation/hide-isolate'
import { usePdfAppLinks } from './runtime/features/views-navigation/use-app-links'
import { usePdfFramePreferences } from './runtime/features/views-navigation/use-frame-preferences'
import { usePdfLinkPlaces } from './runtime/features/views-navigation/use-link-places'
import { usePdfNavigation } from './runtime/features/views-navigation/use-navigation'
import { usePdfSearchWiring } from './runtime/features/views-navigation/use-search-wiring'
import { usePdfSidebarFlags } from './runtime/features/views-navigation/use-sidebar-flags'
import { usePdfSidebarSections } from './runtime/features/views-navigation/use-sidebar-sections'
import { usePdfStitch } from './runtime/features/views-navigation/use-stitch'
import { useViewsNavigation } from './runtime/features/views-navigation/use-views-navigation'
import {
  goToPageInOf,
  hideIsolateMenuOf,
} from './runtime/features/views-navigation/views-navigation'
import './runtime/features/views-navigation/results'
import { usePagehideFlush } from './app-effects/use-pagehide-flush'
import { useFillAreaSource } from './app-effects/use-fill-area-source'
import { createDialogRequests, useDialogRequest } from './dialog-requests'
import { PdfTile } from './views/tile/pdf-tile'
import { PdfSurfaces } from './views/surfaces/pdf-surfaces'
// After every other import: Getting started is registered and the render probe set up where this
// module used to do it.
import { countPdfAppRender } from './pdf-app-support/pdf-app-init'
import { markupAuthor, refuseOr, typed } from './app-helpers'
import { PdfAppProviders } from './pdf-app-support/providers'

import { pdfAppBar } from './views/frame/pdf-app-bar'
import { PdfCanvas } from './views/frame/pdf-canvas'
import { PdfHeadlessControllers } from './views/frame/pdf-headless-controllers'
import { PdfInspectorPanel } from './views/frame/pdf-inspector-panel'
import { PdfLeftPanel } from './views/frame/pdf-left-panel'
import { PdfNotices } from './views/frame/pdf-notices'

export type { PdfAppProps } from './pdf-app-support/props'

/** A PDF page view (`PageView`), where `/` opens the command line. */
const PDF_PAGE_VIEW_SELECTOR = '[data-pdf-page-view]'
/** What takes the focus back from the ribbon: a board's canvas, a page view's canvas. */
const PDF_CANVAS = '[data-board-canvas], [data-pdf-page-canvas]'

/** The sketch session command each ribbon button previews on hover (SCM17). */
const SKETCH_POINTS_PREVIEW_OF: Readonly<Record<string, PdfSketchPointsCommand>> = Object.freeze({
  [PDF_SKETCH_CONNECT_ACTION]: 'connect',
  [PDF_SKETCH_MERGE_ACTION]: 'merge',
  [PDF_SKETCH_MERGE_CENTER_ACTION]: 'merge-center',
})

/** Desktop Locate file…: a PDF or an `.auxx` PDF document. */
/** Image from camera is offered where there is a touch screen. */
const CAMERA_OFFERED = typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0
/** The note popup entries of the page menu that act on its page. */
const NOTE_PAGE_ACTIONS: ReadonlySet<string> = new Set([
  'open-notes-on-page',
  'close-notes-on-page',
])
/** The reasons with which an action says the selection's lock refuses it. */
const LOCK_REFUSALS: ReadonlySet<string> = new Set([
  SKETCH_LOCKED_MESSAGE,
  EDIT_TEXT_LOCKED_REASON,
  RESET_LOCKED_REASON,
])

const NO_HIDDEN_LAYERS: ReadonlySet<string> = new Set()

/** The text bar's command labels that differ from their menu entries. */
const TEXT_BAR_LABELS: Partial<Record<PdfSelectionBarCommand, string>> = {
  'copy-text': 'Copy',
  'search-text': 'Search',
  'text-selection-replace': 'Replace',
}

/** How long ⇧⌘/Ctrl V waits for its `paste` event before reading the clipboard itself, ms. */
const PASTE_SPECIAL_EVENT_WAIT_MS = 150

/**
 * The PDF app (PDF-1 brief, P1-h; plan): the shared app frame filled with the PDF app's app bar,
 * menus, toolbars, panes of document tabs, left panel, Inspector and status bar, over the PDF
 * session (`src/pdf/session`) and the page view (`src/pdf/view`).
 */
export function PdfApp({
  documentId: routeDocumentId,
  boardId: routeBoardId,
  onActiveBoardChange,
  initialFiles,
  setRequest,
  newPdfRequest,
  markupsRequest,
  pageRequest,
  onActiveDocumentChange,
  onAllClosed,
  closingIntoProject = false,
  onCloseRefused,
  onRouteTabClosed,
  onOpenProjectOverview,
  onOpenDesign,
  onNewDesign,
  onOpenDesignBackup,
  onSwitchToDesign,
  onSwitchToEstimator,
  onOpenEstimatorDocument,
  renderLeftPanel,
}: PdfAppProps) {
  countPdfAppRender()
  // The PDF app runtime: one per mount, attached on mount (`window.pdfApp` in development).
  const runtime = usePdfAppRuntimeInstance()
  // Views and navigation: the holders and command bindings the code below reads.
  const viewsNavigation = useViewsNavigation(runtime)
  pdfResultsOf(runtime).publish('viewsNavigation', viewsNavigation)
  const { concealedIds, stitchSeam, stitchSnapView, stitchNarrow } = viewsNavigation
  // The user's keys: a keymap change renders the app again, and the menus, ribbon, help rows and
  // command line print from the keyed table (the same array per keymap, `applyKeymap`).
  useAppKeymap('pdf', PDF_ACTION_DEFINITIONS)
  const keyedDefinitions = applyKeymap(PDF_ACTION_DEFINITIONS, 'pdf')
  const { session, version } = usePdfSession()
  const platform = usePlatform()
  const { files, library, documentFiles, imports, target, assets } = platform
  // The registers sheet files and member PDFs belong to: handed-over sheets, links and Compare of
  // `sf-` documents, auto-setup links.
  const sheetFiles = useMemo(
    () => createSheetFileSource({ library, storage: platform.projectSheets }),
    [library, platform.projectSheets],
  )
  // Getting started, its tutorials and the sample: not in the Shopify embed.
  const gettingStarted = target !== 'shopify'
  const gettingStartedEntries = useLibraryEntries(gettingStarted ? library : null).entries
  // Stamps and images draw their files from this tab's session.
  const pictureSource = useMemo<PdfMarkupPictureSource | null>(
    () =>
      session
        ? {
            bytes: (assetId) => session.assetBytes(assetId),
            subscribe: (listener) => assets.subscribe(listener),
          }
        : null,
    [session, assets],
  )
  const withPictures = (pane: ReactNode) => (
    <PdfMarkupPicturesProvider source={pictureSource}>{pane}</PdfMarkupPicturesProvider>
  )
  // Tabs and documents: the feature's API; what it reads but does not own is read at call time
  // (getters for the names declared below).
  const tabsDocuments = useTabsDocuments(runtime, {
    get session() {
      return session
    },
    get operations() {
      return operations
    },
    platform,
    get activeId() {
      return activeId
    },
    get confirm() {
      return confirm
    },
    get headerRef() {
      return headerRef
    },
    get noTemplateOnce() {
      return noTemplateOnce
    },
    get setNoTemplateOnce() {
      return setNoTemplateOnce
    },
    get setExportOpen() {
      return setExportOpen
    },
    get setNewOpen() {
      return setNewOpen
    },
    get setImagePages() {
      return setImagePages
    },
    get setTemplateSave() {
      return setTemplateSave
    },
    get setApplyTemplate() {
      return setApplyTemplate
    },
    get openTakeoffImport() {
      return openTakeoffImport
    },
    formLinkContext: () => latestFormLinkContext.current,
    get cloudDocument() {
      return cloudDocument
    },
    onOpenDesign,
    onOpenEstimatorDocument,
    onSwitchToDesign,
    onOpenDesignBackup,
  })
  pdfResultsOf(runtime).publish('tabsDocuments', tabsDocuments)
  const quietPageChangeRef = useRef<
    (presentationId: string, workspace: PdfWorkspace) => boolean | 'until-rest'
  >(() => false)
  const quietPageChange = useCallback(
    (presentationId: string, currentWorkspace: PdfWorkspace) =>
      quietPageChangeRef.current(presentationId, currentWorkspace),
    [],
  )
  const {
    state: workspace,
    operations,
    pageStore,
  } = usePdfWorkspace({
    copyDocumentOf: (documentId, pageId) => tabsDocuments.copyDocumentOf(documentId, pageId),
    quietPageChange,
  })
  // Every open presentation's live camera is watched, so the drawing index's background run waits
  // while a view moves.
  usePdfViewMotion(
    useMemo(() => Object.keys(workspace?.presentations ?? {}), [workspace?.presentations]),
  )
  // The frame preference (`usePdfFramePreferences`): units, the dock migration, `updateFrame`.
  const framePreferences = usePdfFramePreferences({ workspace, operations })
  pdfResultsOf(runtime).publish('framePreferences', framePreferences)
  const { frame, setProjectFrameUnits, followedPresentationId, updateFrame } = framePreferences
  const narrow = useNarrow()
  const dark = useDarkMode()
  const [confirm, ConfirmDialog] = useConfirm()
  const [libraryOpen, setLibraryOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [pageFieldOpen, setPageFieldOpen] = useState(false)
  const [query, setQuery] = useState('')
  // The sidebar sections and the View switches (`usePdfSidebarFlags`).
  const sidebarFlags = usePdfSidebarFlags({ query })
  pdfResultsOf(runtime).publish('sidebarFlags', sidebarFlags)
  const {
    sidebarSections,
    checklistSectionOpen,
    setSidebarSearchFocus,
    boardReferencesSectionOpen,
    pdfNavigatorSectionOpen,
    boardNavigatorSectionOpen,
    toolChestShown,
    navigatorOnPage,
    pageRailOn,
    sheetBarOn,
    rulersOn,
    guideLinePrefs,
    latestGuideLinePrefs,
    linkPreviewsOn,
    crosshairsOn,
  } = sidebarFlags
  // Selection options: the pick groups turned off and the skip Select All honours (PSO9).
  const selectionOptions = usePdfSelectionOptions()
  // Select Multiple: session state, never saved; the menu's first row, `SM` and the button's
  // pressed state. Starting a tool turns it off (below, after the modify state).
  const [selectMultiple, setSelectMultiple] = useState(false)
  // Kept stable for the memoized scene toolbar.
  const sceneSelectionOptions = useMemo(
    () => ({ selectMultiple: { on: selectMultiple, onChange: setSelectMultiple } }),
    [selectMultiple],
  )
  // Page highlights and arrival flashes: the `selection-editing` feature.
  const highlightsResult = useHighlights(runtime)
  pdfResultsOf(runtime).publish('selectionEditingHighlights', highlightsResult)
  const { highlights, setHighlights, linkFlash, flashLinkRegion, objectsFlash, flashObjects } =
    highlightsResult
  const sheetStoresCore = useSheetStoresCore(runtime, tabsDocuments, {
    session,
    platform,
    stitchSeam,
  })
  pdfResultsOf(runtime).publish('sheetStoresCore', sheetStoresCore)
  const { failed, readers, sheetStores, sheetQueryOf } = sheetStoresCore
  const headerRef = useRef<HTMLElement>(null)
  /** The canvas tool (Select by default) and the text markup tool's variant to start with. */
  const [tool, setTool] = useState<PdfToolId>('select')
  const [textVariant, setTextVariant] = useState<PdfTextMarkupVariant>('highlight')
  const [dialogRequests] = useState(createDialogRequests)
  const [, setStatusesOpen] = useDialogRequest(dialogRequests, 'statusesOpen')
  /** Page labels from region: the drawn region and its text read, or null. */
  const [, setLabelsRequest] = useDialogRequest(dialogRequests, 'labelsRequest')
  /** Markup › Links › Batch Link: the dialog is open. */
  const [, setBatchLinkOpen] = useDialogRequest(dialogRequests, 'batchLinkOpen')
  /** Document › Align pages…: the pair the dialog shows, or null. */
  const [, setAlignRequest] = useDialogRequest(dialogRequests, 'alignRequest')
  /** Align… of a project's revision flag: the revision whose alignment to confirm. */
  const [, setRevisionAlign] = useDialogRequest(dialogRequests, 'revisionAlign')
  /** File › Add to project: the dialog is open for the active PDF. */
  const [, setAddToProjectOpen] = useDialogRequest(dialogRequests, 'addToProjectOpen')
  // Links made by themselves after intake: an undo step of the project's open tab.
  useEffect(() => lendOpenProjectStores(openProjectStoreOf(sheetStores)), [sheetStores])
  // The view a two-point pick fits to the project grid (Drawing index › Pick fit…).
  const [, setFitPick] = useDialogRequest(dialogRequests, 'fitPick')
  const [overlayRows, setOverlayRows] = useDialogRequest(dialogRequests, 'overlayRows')
  /** Sets › Slip sheet…: the dialog is open (on the active PDF until P5-l's sets). */
  const [, setSlipSheetOpen] = useDialogRequest(dialogRequests, 'slipSheetOpen')
  // File › Import › Form data's report.
  const [, setFormDataReportShown] = useDialogRequest(dialogRequests, 'formDataReportShown')
  /** An earlier page version shown read-only (S4 Versions), or null. */
  const [versionView, setVersionView] = useState<{
    documentId: string
    pageId: string
    /** Framed once it opens (an older issue's change from the Changes tile). */
    frameBox?: PdfBox
  } | null>(null)
  /** A sheet's revision stack unfolded side by side, or null. */
  const [stackView, setStackView] = useState<{
    documentId: string
    pageId: string
  } | null>(null)
  /**
   * The fold lines of a project's sheets tab over `pages` (its view's), one object until they
   * change (`ProjectSheetTab.sheetFolds`); none for any other tab.
   */
  const sheetFoldsOf = (documentId: string | null, pages: readonly { id: string }[]) =>
    (documentId ? sheetStores.projectTab(documentId)?.sheetFolds(pages) : null) ?? NO_SHEET_FOLDS
  const sheetFoldsPane = (documentId: string, pages: readonly { id: string }[]) => {
    const tab = sheetStores.projectTab(documentId)
    const folds = sheetFoldsOf(documentId, pages)
    return tab && folds.length
      ? { folds, onToggle: (fold: SheetFold) => tab.toggleFold(fold) }
      : null
  }
  /** A project tab's revision stacks: depths from the register, the control unfolds. */
  const revisionStacksOf = (documentId: string) => {
    const store = sheetStores.projectTab(documentId)?.store()
    return store?.sheetRevisions
      ? {
          depths: revisionDepthsOf(store, documentId),
          onUnfold: (pageId: string) => setStackView({ documentId, pageId }),
        }
      : null
  }
  // Compare and versions: Document › Compare…, Compare's clouds on project tabs, View › Show
  // changes and the Changes tile header, Compare of versions, Download a local version.
  const projectCompare = useProjectCompare(runtime, {
    sheetStores,
    session,
    files,
    get activeId() {
      return activeId
    },
    get activeDocument() {
      return activeDocument
    },
    get revisionOverlayState() {
      return revisionOverlayState
    },
    documentSource: () => documentSource(),
    formLinkContext: () => latestFormLinkContext.current,
  })
  pdfResultsOf(runtime).publish('projectCompare', projectCompare)
  const {
    setCompareRequest,
    compareOptions,
    setCompareOptions,
    compareResults,
    setCompareResults,
    compareLayerInclude,
    setCompareLayerInclude,
    showChanges,
    setShowChanges,
    projectChanges,
    projectCompareLayerOf,
    compareVersions,
    removeCompareResults,
    hasPreviousVersion,
  } = projectCompare
  const [exportOpen, setExportOpen] = useDialogRequest(dialogRequests, 'exportOpen')
  const [, setNewOpen] = useDialogRequest(dialogRequests, 'newOpen')
  // New › PDF in the design app's library: the New PDF dialog, once per request.
  useEffect(() => {
    if (newPdfRequest) setNewOpen(true)
  }, [newPdfRequest])
  /** The text of an existing markup being edited in place (double-click), or null. */
  const [textEditing, setTextEditing] = useState<{
    presentationId: string
    markupId: string
    request: PdfTextEditRequest
    /**
     * The highlights Note on a text selection just made: closing the popup empty (Escape, or a
     * commit with no text) removes them with their note.
     */
    fresh?: readonly string[]
  } | null>(null)
  /** Bumped after a clipboard write (Paste's state reads the clipboard). */
  const [, setClipboardVersion] = useState(0)
  /** Bumped when a page's text arrives for the text highlight tool. */
  const [textVersion, setTextVersion] = useState(0)
  /** Bumped when the Select text tool's bar changes the text markup style. */
  const [textStyleVersion, setTextStyleVersion] = useState(0)
  const pointer = useRef<(PdfPanePointer & { presentationId: string }) | null>(null)
  /** Paste Special: the open menu and the pointer and key notes. */
  const pasteStateResult = usePasteState(runtime)
  pdfResultsOf(runtime).publish('selectionEditingPasteState', pasteStateResult)
  const {
    setPasteSpecialMenu,
    clientPointer,
    pasteSpecialPressed,
    pasteAltHeld,
    pastePaperSizePressed,
  } = pasteStateResult
  /** Aligned to selected sheets…: the picker as it was opened. */
  const [, setPasteSheets] = useDialogRequest(dialogRequests, 'pasteSheets')
  /** Levels… of Aligned to selected levels: the targets the Level picker dialog lists. */
  const [, setPasteLevelsTargets] = useDialogRequest(dialogRequests, 'pasteLevelsTargets')
  /**
   * Where the open context menu was asked for (PDF context menu plan): its Paste lands there, the
   * pointer having left the canvas for the menu. Null beside the pages and for the Markups List.
   */
  const contextPoint = useRef<(PdfPanePointer & { presentationId: string }) | null>(null)
  /** The page under that right-click (the page menu's Page submenu), or null. */
  const [contextPageId, setContextPageId] = useState<string | null>(null)
  /** A link right-clicked with the Select tool without selecting it: its menu. */
  const [contextLinkId, setContextLinkId] = useState<string | null>(null)
  /** A leader of the selected text box or callout right-clicked (L7): its menu's Delete leader. */
  const [contextLeader, setContextLeader] = useState<PdfPageContext['leader'] | null>(null)
  /**
   * A node or an edge of the one selected chain markup right-clicked: its menu's entries first.
   */
  const [contextNode, setContextNode] = useState<PdfContextNode | null>(null)
  /** Where a right-click fell while a sketch session ran: its menu. */
  const [contextSketchAt, setContextSketchAt] = useState<{
    pageId: string
    point: { x: number; y: number }
    mmPerPixel: number
  } | null>(null)
  /** The Markups List row the context menu was opened on (Go to markup), or null. */
  const [contextRowId, setContextRowId] = useState<string | null>(null)
  /**
   * A page whose label the Pages section is asked to rename (the page menu's Rename), or to show;
   * `to` is the list that takes it: the section, or the bar standing in for it (SHB6).
   */
  const [pageReveal, setPageReveal] = useState<{
    pageId: string
    rename: boolean
    to: PagesBrowserPlace
  } | null>(null)
  /** The last page point the pointer was over (kept when it leaves): Calibrate's list target. */
  const lastHover = useRef<{
    pageId: string
    point: { x: number; y: number }
  } | null>(null)
  /** A tool started for one run (Edit sketch, Create Similar, Continue), shown under its id. */
  const [oneOff, setOneOff] = useState<PdfOneOffRun | null>(null)
  // PDF-3 dialogs: Calibrate (its request), Scales, Measurement types.
  const [calibrateRequest, setCalibrateRequest] = useDialogRequest(
    dialogRequests,
    'calibrateRequest',
  )
  const [, setScalesOpen] = useDialogRequest(dialogRequests, 'scalesOpen')
  // Scales across pages: the Pages panel's selection, Copy scale, Detect scales. In a store per
  // presentation: a change of selection draws the list only.
  const [pagesBrowserState] = useState(createPagesBrowserStore)
  // What each tile's bottom sheet bar takes, heard here once per snap (`tileBandBottomPx`).
  const [sheetBarHeights] = useState(createSheetBarHeights)
  useSyncExternalStore(sheetBarHeights.subscribe, sheetBarHeights.version, sheetBarHeights.version)
  const [, setHiddenRuleRequest] = useDialogRequest(dialogRequests, 'hiddenRuleRequest')
  const [copyScaleRequest, setCopyScaleRequest] = useDialogRequest(
    dialogRequests,
    'copyScaleRequest',
  )
  // Copy takeoff to pages: its dialog.
  const [copyTakeoffRequest, setCopyTakeoffRequest] = useDialogRequest(
    dialogRequests,
    'copyTakeoffRequest',
  )
  const [detectRequest, setDetectRequest] = useDialogRequest(dialogRequests, 'detectRequest')
  useDetectScalesOpener(setDetectRequest)
  // Headers and footers: the dialog, and the tabs where View › Show › Headers and footers is off.
  const [headerFootersOpen, setHeaderFootersOpen] = useDialogRequest(
    dialogRequests,
    'headerFootersOpen',
  )
  const [headerFootersHidden, setHeaderFootersHidden] = useState<ReadonlySet<string>>(
    () => new Set(),
  )
  const headerFooterAuthor = usePdfAuthor().name ?? ''
  /** The Types dialog: what it opens on; null: closed. */
  const [, setTypesDialog] = useDialogRequest(dialogRequests, 'typesDialog')
  /** The Signatures dialog: what it opens on, and whether its Done arms the Signature tool. */
  const [, setSignaturesDialog] = useDialogRequest(dialogRequests, 'signaturesDialog')
  /** The selected scale region of the active tab (Select tool), or null. */
  const [selectedRegionId, setSelectedRegionId] = useState<string | null>(null)
  /** The Zone sets dialog. Zones are markups (A7): selected as markups. */
  const [, setZoneSetsOpen] = useDialogRequest(dialogRequests, 'zoneSetsOpen')
  /** The category set the Categories dialog opens on (Edit categories…, Manage categories…). */
  const [, setZoneSetsAt] = useDialogRequest(dialogRequests, 'zoneSetsAt')
  /** The condition dialog beneath, told of values renamed or deleted (its draft's defaults). */
  const categoryValueListener = useRef<
    ((setId: string, from: string, to: string | null) => void) | null
  >(null)
  const openCategoriesAt = (
    setId: string,
    onValueChanged?: (setId: string, from: string, to: string | null) => void,
  ) => {
    categoryValueListener.current = onValueChanged ?? null
    setZoneSetsAt(setId)
    setZoneSetsOpen(true)
  }
  // The per-tab view maps: `tabCell`s with the setters and lookups of their `useState`s.
  const tabViewMaps = useTabViewMaps(tabsDocuments, {
    get activePresentationId() {
      return activePresentationId
    },
  })
  pdfResultsOf(runtime).publish('tabViewMaps', tabViewMaps)
  const {
    valuesHiddenIn,
    setValuesHiddenIn,
    linksShownIn,
    setLinksShownIn,
    notePopupsHiddenIn,
    setNotePopupsHiddenIn,
    commentsOpenIn,
    setCommentsOpen,
    colorByOf,
    colorActiveTabBy,
    patternByOf,
    patternActiveTabBy,
    takeoffTabs,
    setTakeoffTabs,
    categoryTabs,
    setCategoryTabs,
    zoneScopeTabs,
    setZoneScopeTabs,
    hideIsolateOf,
    updateHideIsolate,
    pickLocksOf,
    updatePickLocks,
    lockedIdsOf,
    setRevealTabs,
    revealOf,
    newHiddenTabs,
    newIdsOf,
  } = tabViewMaps
  /** Draw zone's requests reach the app through this (the tool is built once). */
  const zoneRequest = useRef<(request: PdfZoneRequest) => void>(() => {})
  /** The selected points of the one selected count (Delete removes them). */
  const [countPoints, setCountPoints] = useState<{
    markupId: string
    indexes: number[]
  } | null>(null)
  /**
   * The count open in item mode: Edit sketch on a count. Its picks are `countPoints`;
   * `countItemsOpen` below is the mode while it still fits what the app shows.
   */
  const [countItemMode, setCountItemMode] = useState<PdfCountItemMode | null>(null)
  /** The selected holes of the one selected area, by loop (HF15: Hole ›, the Inspector's rows). */
  const [holePicks, setHolePicks] = useState<{
    markupId: string
    loops: number[]
  } | null>(null)
  /**
   * The picked edges of the one selected area, perimeter or Linear and the edge under the pointer:
   * the Inspector's Edges section, right-click › Edge tags.
   */
  const [edgePicks, setEdgePicks] = useState<PdfEdgeSelection | null>(null)
  /** Not state: only the pane reads it as it changes (`usePdfEdgeHover`), so a hover renders no app. */
  const [edgeHover] = useState(createPdfEdgeHoverStore)
  /** View › Show edge tags, per tab (ET9); not saved. */
  const [edgeTagsShownIn, setEdgeTagsShownIn] = useState<ReadonlySet<string>>(() => new Set())
  /** The status bar's scale under the cursor (set only when its text changes). */
  const [cursorScale] = useState(createPdfCursorScale)
  const [snapSettings, setSnapSettings] = usePdfSnapSettings()
  /** Join dashed lines and Snap to hatching (`auxx-pdf-linework-snap`), read by each snap query. */
  const [lineworkSnapOptions, setLineworkSnapOptions] = usePdfLineworkSnapOptions()
  /** The snap menu's Guide lines switch (RG13), read by each snap query. */
  const [guideLineSnap, setGuideLineSnap] = usePdfGuideLineSnap()
  const latestGuideLineSnap = useRef(guideLineSnap)
  latestGuideLineSnap.current = guideLineSnap
  const latestLineworkSnapOptions = useRef(lineworkSnapOptions)
  latestLineworkSnapOptions.current = lineworkSnapOptions
  const held = useHeldModifiers()
  /** Bumped when a page's linework state changes (the dense-page notice). */
  const [lineworkVersion, setLineworkVersion] = useState(0)
  // Takeoff: the section's state, the condition dialog, and per tab the totals' page scope and the
  // conditions whose objects are hidden (view state, never saved).
  const [conditionDialog, setConditionDialog] = useDialogRequest(dialogRequests, 'conditionDialog')
  // Move to condition's question: the items going, until a condition is picked.
  const [countMoveRequest, setCountMoveRequest] = useDialogRequest(
    dialogRequests,
    'countMoveRequest',
  )
  // Add note… pinned to a sheet or a condition: the project of the open PDF's checklist.
  const [pinnedNote, setPinnedNote] = useDialogRequest(dialogRequests, 'pinnedNote')
  // Import conditions…, condition templates and Conditions for new PDFs.
  const [conditionReuse, setConditionReuse] = useDialogRequest(dialogRequests, 'conditionReuse')
  // Save as template… / Update template… (File menu, the library).
  const [templateSave, setTemplateSave] = useDialogRequest(dialogRequests, 'templateSave')
  // Apply template… and "None this time" for the next PDF created.
  const [applyTemplate, setApplyTemplate] = useDialogRequest(dialogRequests, 'applyTemplate')
  /** Import takeoff project: the dialog's request; the last one kept to resume. */
  const [takeoffImport, setTakeoffImport] = useDialogRequest(dialogRequests, 'takeoffImport')
  const lastTakeoffImport = useRef<TakeoffImportRequest | null>(null)
  const openTakeoffImport = (request: TakeoffImportRequest) => {
    lastTakeoffImport.current = request
    setTakeoffImport(request)
  }
  /** Markups a takeoff import's report asked to show, once their document is the active one. */
  const pendingTakeoffReveal = useRef<{
    documentId: string
    ids: readonly string[]
  } | null>(null)
  const [takeoffRevealTick, setTakeoffRevealTick] = useState(0)
  const [noTemplateOnce, setNoTemplateOnce] = useState(false)
  const conditionSources = useMemo<ConditionImportSources | null>(
    () =>
      session && {
        listLibrary: () => library.listLibrary(),
        readLibrary: (id) => session.readLibraryDocument(id),
        readAuxx: (bytes) => session.readAuxxDocument(bytes),
        pickAuxx: async () => (await files.pickFiles(AUXX_EXTENSION))[0] ?? null,
      },
    [session, library, files],
  )
  // Fade drawing: on or off and its strength, per browser.
  const [fadeDrawing, setFadeDrawing] = useState<FadeDrawingPreference>(() =>
    readFadeDrawing(browserStorage()),
  )
  useEffect(() => writeFadeDrawing(browserStorage(), fadeDrawing), [fadeDrawing])

  const activeTab = useActiveTab(runtime, { workspace, sheetStores })
  pdfResultsOf(runtime).publish('activeTab', activeTab)
  const { activeId, activeView, activePresentationId } = activeTab
  // The active tab's board; null when the active tab is no board. The rest of the board wiring is
  // `useBoardWiring`, below.
  const activeBoardId = activeBoardIdOf(workspace)
  // Desktop (desktop app plan, D5): the active tab's file; null on the web.
  const documentFile = useDocumentFile('pdf', activeId, () =>
    session && activeId ? session.flush(activeId) : Promise.resolve(true),
  )
  const activeTabStatus = useActiveTabStatus(tabsDocuments, {
    ...activeTab,
    session,
    sheetStores,
    pageStore,
  })
  pdfResultsOf(runtime).publish('activeTabStatus', activeTabStatus)
  const {
    cloudDocument,
    viewOnly,
    noSheets,
    editRefusal,
    openRecent,
    switchToDesign,
    leaveForEstimator,
    activeStore,
    activeDocument,
    activeProjectId,
  } = activeTabStatus
  // "Changed by an agent while closed": the band under the app bar of a cloud PDF, or of a local
  // PDF the in-app runner edited, whose Restore to before saves the copy kept before the burst as
  // the PDF's next revision.
  const agentChangesSource = useAgentChangesSource(cloudDocument, activeId, {
    library,
    async restoreBody(before) {
      if (!activeId || !session) throw new Error('No PDF is open.')
      if (!(await session.flush(activeId))) throw new Error('The PDF could not be saved first.')
      await restorePdfBefore(library, activeId, before)
    },
  })
  // The names follow the shared library listing's own change events, not the session's version,
  // which moves with every edit and tab switch.
  const recentWithActive = useRecentDocuments(
    'pdf',
    activeId,
    openRecent,
    undefined,
    WELCOME_RECENT_LIMIT + 1,
    true,
  )
  const recentDocuments = useRecentDocuments(
    'pdf',
    activeId,
    openRecent,
    undefined,
    WELCOME_RECENT_LIMIT,
    false,
    false,
    'pdf',
  )
  // A bar's search outlives its tile being off view (a maximized tile), not its tab.
  const presentationIds = workspace?.presentations
  useEffect(() => {
    if (presentationIds) pagesBrowserState.retain(Object.keys(presentationIds))
  }, [presentationIds, pagesBrowserState])
  // Asked of the bar with none on the tab (hidden, or its tile not shown): nothing would take it.
  useEffect(() => {
    if (pageReveal?.to !== 'bar') return
    if (!activePresentationId || !sheetBarHeights.shows(activePresentationId)) setPageReveal(null)
  }, [pageReveal, activePresentationId, sheetBarOn, sheetBarHeights])
  const activePresentation =
    (activePresentationId && workspace?.presentations[activePresentationId]) || null
  const active = activeId && session ? session.get(activeId) : undefined
  // A board tab shows the board, never the PDF behind it: the followed PDF stays open as `active`
  // (its session, readers and clip sources, the Inspector), while the chrome (the sidebar's
  // document sections and Navigator, the status bar's PDF items, the scene toolbar) reads
  // `chromeView` (below), none on a board tab.
  const boardShown = !!activeBoardId
  // Search mode and the sidebar's tab-change resets (`usePdfSearchWiring`).
  const searchWiring = usePdfSearchWiring({
    boardShown,
    query,
    setQuery,
    frame,
    pdfNavigatorSectionOpen,
    boardNavigatorSectionOpen,
    workspace,
    sidebarSections,
  })
  pdfResultsOf(runtime).publish('searchWiring', searchWiring)
  const { pdfSearchActive, navigatorSectionId, navigatorSectionOpen } = searchWiring
  const shownIds = useMemo(() => (workspace ? openPdfDocumentIds(workspace) : []), [workspace])
  const shownKey = shownIds.join('\u0000')
  useSheetStoreAppSnapshot(sheetStores, activeId, shownIds)
  // The person's user room (agent documents plan): every PDF tab, the active one marked. SG-15b: a
  // project's Sheets tab under the project's id, so calls naming the project reach it (its tab id
  // `sheets.<pid>` still routes, `namesOpenDocument`).
  useAgentOpenDocuments(
    'pdf',
    useMemo(
      () =>
        shownIds.map((id) => ({
          libraryId: sheetStores.projectIdOf(id) ?? id,
          kind: 'pdf' as const,
          active: id === activeId,
        })),
      [shownIds, activeId, sheetStores],
    ),
  )
  // The agent's view of the tabs is registered by `useBoardWiring`.

  // Markups of the active tab: its selection, its modify tool, the hidden markup layers.
  const selection = activePresentationId ? pdfSelectionStore(activePresentationId) : null
  // Not the hover: what shows it subscribes itself (`PdfPane`, `PdfPageView`), and this renders the app.
  const selected = usePdfSelectionContent(selection)
  const modifyStore = activePresentationId ? pdfModifyStore(activePresentationId) : null
  const modifyState = usePdfModifyState(modifyStore)
  // Starting a tool, a modify tool among them, turns Select Multiple off (PSO3, as SO21).
  const toolRuns = (tool !== 'select' && tool !== 'pan') || !!modifyState.session
  useEffect(() => {
    if (toolRuns) setSelectMultiple(false)
  }, [toolRuns])
  const modifyStatus = pdfModifyStatus(modifyState)
  // The chrome reads the active store's view (SH7), not the session's record: a single PDF's
  // document or a project tab's sheets (`sheets.<pid>`, which has no session record); none on a
  // board tab. File-only parts (the reader, form fields) stay on the session and are absent there.
  const chromeView = boardShown ? null : activeDocument
  // Move to organization (File menu, the save status, PDF settings' Location row): a local PDF
  // while the person has an organization to move it to.
  const cloudDocuments = useCloudDocuments()
  const canMoveToOrganization = useCloudMoveTargets(activeId, 'pdf').length > 0
  const [moveToOrganizationOpen, setMoveToOrganizationOpen] = useState(false)
  const cloudOrganizations = useCloudOrganizations()
  const documentLocation: DocumentLocation | undefined = !cloudDocuments
    ? undefined
    : cloudDocument
      ? {
          text: cloudDocument.status.organizationName || 'A workspace',
          place: cloudDocumentPlace(cloudOrganizations, cloudDocument.status.orgId),
        }
      : {
          text: documentFile ? 'A file on this computer' : 'This browser',
          place: 'device',
          onMove: canMoveToOrganization ? () => setMoveToOrganizationOpen(true) : undefined,
        }
  const hiddenLayerIds = useMemo(
    () =>
      activeDocument
        ? new Set(activeDocument.layers.filter((layer) => !layer.visible).map((layer) => layer.id))
        : NO_HIDDEN_LAYERS,
    [activeDocument?.layers],
  )

  // The page views' controllers, by tab.
  const controllers = useRef(new Map<string, PdfPageViewController>())
  const controllerRefs = useRef(new Map<string, Ref<PdfPageViewController | null>>())
  const controllerRef = (presentationId: string) => {
    let ref = controllerRefs.current.get(presentationId)
    if (!ref) {
      ref = (controller: PdfPageViewController | null) => {
        if (controller) controllers.current.set(presentationId, controller)
        else controllers.current.delete(presentationId)
      }
      controllerRefs.current.set(presentationId, ref)
    }
    return ref
  }
  const activeController = () =>
    activePresentationId ? controllers.current.get(activePresentationId) : undefined

  const documentLifecycle = useDocumentLifecycle(tabsDocuments, {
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
  })
  pdfResultsOf(runtime).publish('documentLifecycle', documentLifecycle)
  const { formFieldCache, formFieldsRead, formFieldsOf, shownSetMembers } = documentLifecycle
  // While a project is shown its tabs are the project's: the PDFs and boards open outside it are
  // put aside when it shows and come back, unfocused, when no project shows. The active tab stays
  // (the shell shows a project for its focused member only). A project being made (the Projects
  // dialog adds the open PDFs as it shows it) is read a moment later, and a tab put aside that the
  // library then lists as a member comes back at once.
  const shownProjectId = useShownProject()
  const takeoffTile = useTakeoffTile(workspace, operations, shownProjectId)
  // Takeoff › Set up: the shown project's templates by book (WB71, WB36).
  const templateBooks = useTemplateBooks(shownProjectId)
  // WB81: New condition, the first takeoff action, meets the picker of a template-free project.
  const firstTakeoff = useFirstTakeoffGate(shownProjectId)
  const openConditionDialog = useCallback(
    (request: ConditionDialogRequest) => {
      if (request.mode === 'new') firstTakeoff(() => setConditionDialog(request))
      // Editing a condition opens it in the Types dialog's pane, wherever it is asked from, so a
      // condition has one editor.
      else if (request.mode === 'edit') {
        setConditionDialog(null)
        setTypesDialog({ typeId: request.typeId })
      } else setConditionDialog(request)
    },
    [firstTakeoff],
  )
  useTakeoffMarkupLend({
    session,
    sheetStores,
    library: platform.library,
    cloudStatus: (id) => cloudDocuments?.status(id) ?? null,
    shownProjectId,
  })
  // A running sketch session or Edit form asks Finish / Cancel / Stay before a switch (WS10).
  const runningCommandSwitchDialog = useRunningCommandSwitchGuard(() => {
    const running = runtime.commands.runningCommand()
    if (!running.runs) return null
    return {
      finish: () => {
        running.finish()
        return waitUntil(() => !runtime.commands.runningCommand().runs)
      },
      cancel: running.cancel,
    }
  }, useAppShown())
  const tabLifecycle = useTabLifecycle(tabsDocuments, {
    workspace,
    session,
    operations,
    library,
    listing: documentLifecycle.listing,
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
  })
  pdfResultsOf(runtime).publish('tabLifecycle', tabLifecycle)
  const { openPdfSample, host, openFiles, runFileCommand } = tabLifecycle

  /**
   * Images that become pages wait here for the page size dialog: a new PDF of them, or pages
   * inserted into `documentId` at `index` (`done`: the added page ids).
   */
  const [imagePages, setImagePages] = useDialogRequest(dialogRequests, 'imagePages')

  // ── Markup tools (P2-h, P2-i): one hosted tool for the app, run in the active tab ──────────
  const activePages = activeDocument?.pages
  // What the active tab's pages are drawn and read from (Seam 2): text, linework and snapping.
  const activeContentOf = sheetStores.pageContentOf(activeId)
  const latestContentOf = useRef(activeContentOf)
  latestContentOf.current = activeContentOf
  const textReadInterest = useRef({
    contentOf: activeContentOf,
    textTool: tool === 'pdf-text-markup' || tool === PDF_SELECT_TEXT_TOOL_ID,
    scaleUi: tool === PDF_CALIBRATE_TOOL_ID || !!calibrateRequest,
  })
  textReadInterest.current = {
    contentOf: activeContentOf,
    textTool: tool === 'pdf-text-markup' || tool === PDF_SELECT_TEXT_TOOL_ID,
    scaleUi: tool === PDF_CALIBRATE_TOOL_ID || !!calibrateRequest,
  }
  const pageText = useMemo(() => {
    if (activeContentOf === NO_PAGE_CONTENT) return null
    return pageTextCache({
      contentOf: activeContentOf,
      onLoad: pdfTextArrival(
        activeContentOf,
        () => textReadInterest.current,
        () => setTextVersion((version) => version + 1),
      ),
    })
  }, [activeContentOf])
  // The text highlight and Select text tools read the current page's text and its neighbors' as
  // soon as they start, so the first drag finds the text loaded (a drag on a page still loading
  // asks for another).
  const currentPageId = activePresentation?.pageId ?? null
  /** Event handlers always take the displayed page, including between React commits. */
  const currentPageNow = () =>
    activePresentationId ? pageStore.getPage(activePresentationId) : null
  // Without the file the page text is still loading (the tool says so).
  // One set of measured character offsets (canvas `measureText`) for the tools, the selection's
  // drawing and its commands, so carets, quads and highlights agree.
  const textToolset = useTextTools(pageText)
  pdfResultsOf(runtime).publish('textTools', textToolset)
  const { runOffsets, textTools, selectTextTool } = textToolset
  const hasActiveDocument = !!activeDocument
  const calibration = useCalibrationTools({ tool, setCalibrateRequest, zoneRequest })
  pdfResultsOf(runtime).publish('calibrationTools', calibration)
  const { calibrationTools } = calibration
  // The action bar's presets: the tool outlives a render, the page does not.
  const hideSimilarPresets = useRef<HideSimilarPresets>({ buttons: () => [], toggle: () => {} })
  const [hideSimilarTool] = useState(() =>
    createPdfHideSimilarTool({
      buttons: () => hideSimilarPresets.current.buttons(),
      toggle: (preset) => hideSimilarPresets.current.toggle(preset),
    }),
  )
  const hosted = useHostedTool(runtime, {
    tool,
    hasActiveDocument,
    oneOff,
    selectTextTool,
    hideSimilarTool,
    textTools,
    calibrationTools,
  })
  pdfResultsOf(runtime).publish('hostedTool', hosted)
  const { baseHostedTool, hostedTool } = hosted
  // The active tab's pages as its page view lays them out (in a paged mode, the shown row).
  const activeRotation = activePresentation?.rotation
  const activePageMode = activePresentation?.pageMode
  const activeCoverPage = activePresentation?.coverPage ?? false
  // A project tab's fold lines: the same folds as its page view's.
  const activeFolds = activePages ? sheetFoldsOf(activeId, activePages) : NO_SHEET_FOLDS
  const activeLayout = useMemo(
    () =>
      activePages && activeRotation !== undefined && activePageMode !== undefined
        ? stackPages(
            activePages,
            activeRotation,
            { mode: activePageMode, coverPage: activeCoverPage },
            undefined,
            activeFolds,
          )
        : null,
    [activePages, activeRotation, activePageMode, activeCoverPage, activeFolds],
  )
  // Keyed by the shown row's first page, so the window changes with its row only.
  const activeWindowPageId =
    activeLayout && isPagedMode(activeLayout.arrangement.mode)
      ? (rowOfPage(activeLayout, activePresentation?.pageId ?? null)?.slots[0]?.pageId ?? null)
      : null
  const activeStack = useMemo(
    () => (activeLayout ? shownStack(activeLayout, activeWindowPageId) : null),
    [activeLayout, activeWindowPageId],
  )
  // Content snapping (M5): each page's linework (read once per page, off the main thread) and the
  // measurements of the page, beside the markups. SG-2: on whenever the tab's pages have content
  // (a project tab's from each sheet file), not only with a reader of the tab's own.
  const lineworkOn = activeContentOf !== NO_PAGE_CONTENT
  const lineworkWatch = useMemo(
    () => watchedContentLinework(() => setLineworkVersion((n) => n + 1)),
    [],
  )
  useEffect(() => () => lineworkWatch.stop(), [lineworkWatch])
  const layerVisibility = useRef(activePresentation?.layerVisibility)
  layerVisibility.current = activePresentation?.layerVisibility
  const latestDocument = useRef(activeDocument)
  latestDocument.current = activeDocument
  // The project's edge rules per page for the snap classes (set below, with the index's set).
  const snapRulesOf = useRef<(pageId: string) => ReturnType<typeof snapClassesRequestOf>>(undefined)
  // The tab's own drawing hidden: the masks, the pick `HS-4` sets.
  const hiddenDrawingPageIds = useMemo(
    () => activeDocument?.pages.map((page) => page.id) ?? [],
    [activeDocument?.pages],
  )
  const hiddenDrawing = useHiddenDrawing({
    presentationId: activePresentationId,
    currentPageId,
    currentPage: currentPageNow,
    stateOf: hideIsolateOf,
    update: updateHideIsolate,
    contentOf: activeContentOf,
    lineworkOf: lineworkWatch.linework(activeContentOf),
    reveal: !!activePresentationId && revealOf(activePresentationId),
    snapRequestOf: (pageId) => snapRulesOf.current?.(pageId),
    layerOn: (layerId) => layerVisibility.current?.[layerId],
    lineworkVersion,
    pageIds: hiddenDrawingPageIds,
  })
  hideSimilarPresets.current = {
    buttons: hiddenDrawing.presetButtons,
    toggle: hiddenDrawing.togglePreset,
  }
  const activeHiddenMasks = useRef<HiddenDrawingMasks | null>(null)
  activeHiddenMasks.current = activePresentationId
    ? hiddenDrawing.masksOf(activePresentationId)
    : null
  /** A pane's `hiddenOf`: none while its tab hides no drawing items. */
  const hiddenOfPane = (presentationId: string) => {
    const masks = hiddenDrawing.masksOf(presentationId)
    return masks ? { hiddenOf: masks.hiddenOf } : {}
  }
  const snapContent = useMemo(
    (): PdfSnapContent => ({
      ...(lineworkOn
        ? pageLineworkSnapContent(
            lineworkWatch.linework((pageId) => latestContentOf.current(pageId)),
            {
              visibility: () => layerVisibility.current,
              measurements: measurementSnapSource,
              lineworkOptions: () => latestLineworkSnapOptions.current,
              snapRules: (pageId) => snapRulesOf.current?.(pageId),
              // HS4: hidden drawing items leave snapping, line picks and printed dimensions.
              hiddenOf: (pageId) => activeHiddenMasks.current?.maskOf(pageId) ?? null,
            },
          )
        : { measurements: measurementSnapSource }),
      // Hidden and dimmed markups are never snapped to.
      concealedIds: () => concealedIds.current,
      // Guide lines (RG13): the snap menu's switch, and only while they show.
      guideLines: () => latestGuideLineSnap.current && latestGuideLinePrefs.current.show,
      // A stitched pane snaps to its own cell and the neighbours near the cursor, through their
      // fits.
      stitch: stitchSnapSource(() => stitchSnapView.current),
    }),
    [lineworkOn, lineworkWatch],
  )
  // Count points with no filled shape under them, on the pages whose linework is already read
  // (nothing is read for it): the Markups List flags them.
  const markupsListShown = !!workspace && markupsListPresentationId(workspace) !== null
  const shownLayers = activePresentation?.layerVisibility
  const offShapePoints = useMemo(() => {
    void lineworkVersion
    if (!markupsListShown || !lineworkOn || !activeDocument) return undefined
    const linework = lineworkWatch.linework(activeContentOf)
    return countPointsOffShapeIn(activeDocument, (pageId) => {
      const page = linework(pageId)
      return page ? page.cache.peek(page.pageIndex, shownLayers, { hatch: false }) : null
    })
  }, [
    markupsListShown,
    lineworkOn,
    lineworkWatch,
    activeDocument,
    activeContentOf,
    shownLayers,
    lineworkVersion,
  ])
  const pointSnap = useMemo(
    () =>
      createPdfPointSnap({
        content: () => snapContent,
        settings: () => snapSettings,
      }),
    [snapContent, snapSettings],
  )
  // Align to linework of a count point's turn grip, read at the drag.
  const countAlignment = useMemo(
    () => (markup: PdfMarkup, center: { x: number; y: number }, mmPerPixel: number) =>
      latestDocument.current && appCountPlacementMemory.get().align
        ? countGripAlignment(latestDocument.current, snapContent, markup, center, mmPerPixel)
        : null,
    [snapContent],
  )
  // Markup types: the type the running tool draws its kind with, read once per run's render
  // (`pinnedMarkupTypes`), and the styles it reads (the type's while one is picked).
  const [markupTypeTick, setMarkupTypeTick] = useState(0)
  const runMarkupTypeId = useMemo(() => {
    void markupTypeTick
    return pinnedMarkupTypes((kind) => {
      if (!activeDocument) return null
      // The Paint bucket picks its own type (PB8) and remembers it apart from Polygon's (PB9).
      if (tool === PDF_PAINT_BUCKET_TOOL_ID) return null
      if (oneOff && 'markupTypeId' in oneOff)
        return oneOff.markupTypeId &&
          markupTypeById(activeDocument.records, oneOff.markupTypeId, kind)
          ? oneOff.markupTypeId
          : null
      // The Snapshot tool remembers its stamp Type apart from the Stamp tool's.
      return toolMarkupTypeId(
        activeDocument,
        kind,
        appMarkupTypeMemory,
        tool === PDF_SNAPSHOT_TOOL.id ? SNAPSHOT_TYPE_MEMORY_KEY : undefined,
      )
    })
  }, [activeDocument, oneOff, markupTypeTick, tool])
  // The label font of the running tool's labelled kind: one set in its bar during the run; else a
  // Create Similar run's, the picked type's or the remembered one.
  const [runLabelFont, setRunLabelFont] = useState<{
    tool: PdfToolId
    kind: PdfMarkupKind
    font: PdfLabelFont | undefined
  } | null>(null)
  const runLabelFontOf = (kind: PdfMarkupKind) =>
    runLabelFont && runLabelFont.tool === tool && runLabelFont.kind === kind ? runLabelFont : null
  /** The label font a new markup of `kind` takes from the run (undefined: none, its type's). */
  const newLabelFont = (kind: PdfMarkupKind): PdfLabelFont | undefined => {
    const set = runLabelFontOf(kind)
    if (set) return set.font
    if (oneOff?.styles) return oneOff.labelFont
    if (runMarkupTypeId(kind)) return undefined
    return markupDefaultLabelFont(kind)
  }
  /** The label font the bar shows for `kind`: the new markups' own, else their type's. */
  const shownLabelFont = (kind: PdfMarkupKind): PdfLabelFont | undefined => {
    const own = newLabelFont(kind)
    if (own || runLabelFontOf(kind) || oneOff?.styles) return own
    const typeId = runMarkupTypeId(kind)
    return typeId && activeDocument
      ? markupTypeById(activeDocument.records, typeId, kind)?.labelFont
      : undefined
  }
  /**
   * The Label button of `kind`'s tool: the font shown, marked while a picked type's run sets a font
   * of its own, and the run's text over the type it follows (BP8).
   */
  const toolLabelField = (kind: PdfMarkupKind): PdfToolStatusField => {
    const followedId = runMarkupTypeId(kind)
    const followed =
      followedId && activeDocument
        ? markupTypeById(activeDocument.records, followedId, kind)
        : undefined
    return toolLabelStatusField(activeDocument, kind, {
      font: shownLabelFont(kind),
      setFont: runLabelFontOf(kind),
      text: newLabelText,
      followed,
      runStyled: !!oneOff?.styles,
      style: runStyles.read(kind),
    })
  }
  // The label text typed in the running tool's bar: on every markup of the run, and gone with it.
  // Never remembered: a label worded for one job.
  const [runLabelText, setRunLabelText] = useState<PdfRunLabelText | null>(null)
  const newLabelText = runLabelTextOf(runLabelText, tool, oneOff?.labelText)
  /** A label font part changed in the bar: the run's value; remembered while untyped (MT7). */
  const setToolLabelFont = (kind: PdfMarkupKind, patch: PdfLabelFontPatch) => {
    const font = applyLabelFontPatch(shownLabelFont(kind), patch)
    setRunLabelFont({ tool, kind, font })
    if (!oneOff?.styles && !runMarkupTypeId(kind)) rememberLabelFont(kind, font)
  }
  const runStyles = useMemo(
    () =>
      typedMarkupStyles(oneOff?.styles ?? appMarkupStyleDefaults, activeDocument, (kind) =>
        oneOff?.styles ? null : runMarkupTypeId(kind),
      ),
    [oneOff, activeDocument?.records.markupTypes, runMarkupTypeId],
  )
  // The Signature tool fits a signature into a signature field's box.
  const activeFormFields = formFieldsOf(activeDocument)
  // The form field focused in the active tab: the Inspector's Form field section (`FORM-e`).
  const activeFormFocus = usePdfFormFocus(
    activePresentationId ? pdfFormFocusStore(activePresentationId) : null,
  ).focus
  const focusedFormField = activeFormFocus ? resolveWidget(activeFormFields, activeFormFocus) : null
  // The Form fields section (`FA-h`): the active document's fields.
  const activeDocumentForm = useMemo(
    () => (activeDocument ? documentForm(activeDocument, activeFormFields) : null),
    [activeDocument, activeFormFields],
  )
  // What the active document's data links read (FA35, FA36): drawing, export and Save.
  const activeFormLinkContext = useFormLinkContext(activeDocument ?? null, activeDocumentForm)
  const latestFormLinkContext = useRef(activeFormLinkContext)
  latestFormLinkContext.current = activeFormLinkContext
  // The form drawing of every open reader (`FORM-c`; form authoring FA18).
  useEffect(() => {
    if (!session || !formFieldCache) return
    // The open documents' sources stay cached, however many are open.
    formFieldCache.pin(
      Object.keys(readers).flatMap((id) => session.get(id)?.document.source.assetId ?? []),
    )
    for (const [id, reader] of Object.entries(readers)) {
      const document = session.get(id)?.document
      if (!document) continue
      const fields = formFieldCache.state(document.source.assetId)
      const index = fields.status === 'ready' ? fields.index : null
      const drawing = formDrawingOf(reader)
      // An owned form (FA18) is drawn by Auxx over a reader without widgets, its text fields
      // formatted (FA27).
      drawing.setOwnedForm(document.records.form)
      // Buttons' images (FA28) from this tab's session, as stamps' pictures.
      drawing.setImageSource(pictureSource)
      drawing.setFormatValue(document.records.form ? formatFormValue : undefined)
      drawing.setFields(index)
      // Data links (FA35; the active document's with its Set and sheets, others' with today and
      // the person) and calculated fields (FA26) draw their values; page-dependent links per widget.
      const form = documentForm(document, index)
      const links = form.fields.some((field) => field.link)
        ? resolveFormLinks(
            document,
            form,
            id === activeId
              ? activeFormLinkContext
              : {
                  now: activeFormLinkContext.now,
                  user: activeFormLinkContext.user ?? null,
                },
          )
        : null
      drawing.setFormValues(documentFormValues(document, index, links))
      drawing.setWidgetValues(linkedWidgetValues(links))
    }
  }, [
    session,
    version,
    readers,
    formFieldCache,
    formFieldsRead,
    activeId,
    activeFormLinkContext,
    pictureSource,
  ])
  const toolContext = useMemo(
    (): PdfToolContext | null =>
      activeDocument && activeStack
        ? {
            document: activeDocument,
            stack: activeStack,
            hiddenLayerIds,
            snapContent,
            styles: runStyles,
            paperUnits: frame.units,
            ...(modifyStore ? { toolModes: pdfToolModes(modifyStore) } : {}),
            ...(activeFormFields?.hasFields
              ? {
                  signatureFieldAt: (pageId: string, point: { x: number; y: number }) =>
                    signatureFieldBoxAt(activeFormFields, activeDocument.pages, pageId, point),
                }
              : {}),
          }
        : null,
    // `textVersion`: a page's text arrived, so a new context redraws the text highlight's preview.
    [
      activeDocument,
      activeStack,
      hiddenLayerIds,
      textVersion,
      snapContent,
      runStyles,
      frame.units,
      modifyStore,
      activeFormFields,
    ],
  )
  const lastContext = useRef<PdfToolContext | null>(null)
  if (toolContext) lastContext.current = toolContext
  /** One atomic command on the document `documentId`: its store's `run` (saved and redrawn). */
  const runFor = sheetStores.runFor
  const runCommand = runFor(activeId)
  // Count from legend: the page menu's entry over a legend view, and its dialog.
  const countFromLegend = useCountFromLegend({
    document: activeDocument,
    store: activeStore,
    contextPageId,
    // The page's own file through the store's content (a project tab's sheet file).
    readPage: (pageId) =>
      activeId && activeStore
        ? readContentPage(activeStore, { documentId: activeId, pageId })
        : null,
    // The legend's rows searched across the set (`SSR-2`'s walk), from the legend's page.
    search: legendSearch({
      sources: appVisualSearchSources,
      origin: () =>
        activeDocument
          ? {
              documentId: activeDocument.documentId,
              pageId: contextPageId ?? currentPageNow(),
            }
          : null,
      members: () => visualSearchMembers(),
      keepPage: (documentId, pageId) => visualSearchKeepPage(documentId, pageId),
    }),
    apply: runCommand,
    author: markupAuthor,
  })
  // The takeoff checklist of the open PDF's Set, or its own.
  const checklist = usePdfChecklist({
    document: (activeId && activeView()) || null,
    // A project's Sheets tab reads its project's checklist; links name each sheet's file.
    store: activeStore,
    projectId: activeProjectId,
    library,
    run: runCommand,
  })
  const noteProjectId = checklist?.owner.set?.documentId ?? null
  // The checklist's Assumed allowances as rows of their condition in the Summary.
  const checklistAllowanceRows = checklist?.allowanceRows
  const summaryAllowances = useMemo(() => {
    const byCondition = new Map<string, SummaryAllowance[]>()
    for (const row of checklistAllowanceRows ?? []) {
      const list = byCondition.get(row.conditionId) ?? []
      list.push({
        itemId: row.itemId,
        title: row.title,
        text: `${formatQuantity(row.quantity)}${row.unit ? ` ${row.unit}` : ''}`,
        value: row.quantity,
        unit: row.unit ?? '',
      })
      byCondition.set(row.conditionId, list)
    }
    return byCondition
  }, [checklistAllowanceRows])

  /** Compare with previous version: the dialog on a page and its earlier version. */
  const comparePreviousVersion = (documentId: string, pageId: string) => {
    // Through the resolver: on a project tab every earlier revision of the sheet is there.
    const document = documentSource().document(documentId) ?? sheetStores.viewOf(documentId)
    const request = document && previousVersionCompareRequest(document, pageId, compareOptions)
    if (request) setCompareRequest(request)
  }
  // What Compare, Overlay Pages and Align pages pick from and read: the session's PDFs and the open
  // project tabs' sheets with every revision.
  const documentSource = () =>
    appDocumentSource({
      session,
      sheetStores,
      storage: platform.projectSheets,
    })
  // The Versions view's source: a PDF's earlier version, or on a project tab any earlier revision
  // of the sheet with its snapshot markups (the sheet's revision stack).
  const versionSource = useVersionViewSource({
    session,
    sheetStores,
    storage: platform.projectSheets,
    view: versionView,
  })
  // The open views (the session's PDFs, then the open project tabs), a page's content in them (its
  // own file), and the open view showing a page named by its own document (a project tab shows its
  // sheet files' pages), for Pick fit and Batch Link (Align pages leaves the tabs out).
  const openViewIds = () => [...(session?.openIds ?? []), ...sheetStores.projectTabs.openIds()]
  const openViews = () => openViewIds().flatMap((id) => sheetStores.viewOf(id) ?? [])
  /** The store of an open view, never opening one (`storeFor` would open a project tab). */
  const openStoreOf = (id: string) => (openViewIds().includes(id) ? sheetStores.storeFor(id) : null)
  const viewPageContent = (documentId: string, pageId: string) =>
    sheetStores.pageContentOf(documentId)(pageId)
  const openPageOf = (ref: { documentId: string; pageId: string }) =>
    openPageIn(
      openViewIds().map((id) => [id, sheetStores.storeFor(id)] as const),
      ref,
    )
  // Align pages: a project sheet's two revisions go to the register's revision alignment.
  const routeAlignPages = (route: AlignPagesRoute | null) => {
    if (route?.kind === 'pages') setAlignRequest(route.request)
    else if (route?.kind === 'revision') setRevisionAlign(route.target)
    else if (route?.kind === 'refused') toast.error(route.message)
  }
  // The active document's color palettes for every color popover: each change is one command,
  // undone and autosaved like any other edit.
  const paletteRun = useRef(runCommand)
  paletteRun.current = runCommand
  const activePalettes = activeDocument?.colorPalettes
  const documentPalettes = useMemo<DocumentPalettes | null>(
    () =>
      activeId
        ? {
            palettes: activePalettes ?? [],
            run: (command) => paletteRun.current(paletteMutation(command)),
          }
        : null,
    [activeId, activePalettes],
  )

  /** The Pages section's operations on a document; refusals are said in a toast. */
  const pageOperationsFor = (documentId: string | null): PdfPageOperations | undefined =>
    pdfPageOperations(documentId, {
      session,
      sheetStores,
      files,
      toastError: (message) => toast.error(message),
      setImagePages,
      setVersionView,
      comparePreviousVersion,
    })
  const pageOperations = pageOperationsFor(activeId)
  // Bound by `useToolCommands` below (after `cropped`); stable, so earlier code may hold them.
  const { startTool, endTool, toolDone, startHostedTool, startPaintBucket } =
    toolCommandsOf(runtime)
  // The router keeps this app mounted and hidden after leaving its routes (app-switching-
  // performance.md): hidden, its tool ends, its edits are saved, its keys, paste and agent host are
  // let go and its page tiles trimmed after a while.
  const shown = usePdfKeepAlive(session, endTool)
  // The app's own window: frames waiting for state, the sidebar's queries, the paste menu's centre.
  const tileWindow = useTileWindow()
  /** How markups are committed to the active document: by a tool, or by a text selection command. */
  const commitEnv = toolCommitEnv({
    activeId,
    session,
    sheetStores,
    activeStore,
    activeView,
    stitchSeam,
    newLabelText,
    newLabelFont,
    runMarkupTypeId,
    author: appMarkupAuthor(),
    styles: runStyles,
    confirm,
  })
  const dimensionSplitPieces = useRef<readonly string[] | null>(null)
  // The app's Undo for a tool's notice that offers it (a sketch's Finish closed gaps, SLP8); set
  // once the action runtime below is built.
  const noticeUndo = useRef<() => void>(() => {})
  const toolHost = usePdfToolHost<unknown>({
    tool: toolContext ? hostedTool : null,
    // Only read while a tool runs, which needs a document.
    context: (toolContext ?? lastContext.current) as PdfToolContext,
    commit: commitEnv,
    onDone: toolDone,
    // A reopened Count gives its points back to the saved step.
    redoDocument: () => {
      if (activeId) sheetStores.redo(activeId)
    },
    // ⇧ L: once placed, the dimension is selected and its text opens with Replace on; the run ends.
    onCommit: (result) => {
      // Split… (DS10): both pieces selected once the cut is written.
      const pieces = dimensionSplitPieces.current
      dimensionSplitPieces.current = null
      if (pieces && result.status === 'committed') selection?.select(pieces)
      if (tool !== PDF_MEASURE_TEXT_TOOL_ID || result.status !== 'committed') return
      const id = result.ids.at(-1)
      if (!id) return
      toolDone()
      selection?.select([id])
      requestDimensionText({ markupId: id, replace: true })
    },
    // A session left with what it could not keep (an invalid sketch) says so.
    onLeaveRefused: (message) => toast.error(message),
    // What a session ended on and the person should know (a markup put back). Finish closing gaps
    // by itself says so with Undo.
    onNotice: (message, options) =>
      options?.undo
        ? toast.success(message, {
            action: { label: 'Undo', onClick: () => noticeUndo.current() },
          })
        : toast.warning(message),
    // Tab took a Detect helper whose end is off screen.
    onReveal: ({ pageId, point }) => activeController()?.reveal?.(pageId, point),
    // A sketch session's Show issue frames the problem.
    onFrame: ({ pageId, box, maxPxPerMm }) =>
      activeController()?.fitBox(pageId, box, maxPxPerMm ? { maxPxPerMm } : undefined),
  })
  const toolHostSend = toolHost.send
  useMismatchPrompts(runtime, { runCommand, activeDocument, toolHostSend })
  // While Edit sketch runs, or a tool drawing in a sketch session (Area, Perimeter, Draw zone and
  // Polygon and Linear), ⌘/Ctrl Z, ⇧ ⌘/Ctrl Z and Delete act on the sketch (its own undo), the
  // modify chords and menus start the session's own tools and ⌘/Ctrl Enter finishes it. Draw zone
  // holds its session in `inner`. (The shape tools keep a sketch-engine `sketch` too; only a PDF
  // sketch session has a machine.)
  const {
    toolSketch,
    fillRuns,
    sketchRuns,
    sketchTool,
    sketchFolds,
    sketchArrows,
    menuSketch,
    toolSteps,
    sessionHistory,
    sketchSteps,
  } = sketchSessionOf(toolHost, activeDocument)
  useEditSketchTakeoff3dPreview(
    toolHost.toolId === PDF_EDIT_SKETCH_TOOL_ID ? (toolHost.state as EditSketchState) : null,
  )
  const sketchMenuEntries: PdfSketchContextMenuEntry[] =
    menuSketch &&
    contextSketchAt &&
    (menuSketch.pageId === null || menuSketch.pageId === contextSketchAt.pageId)
      ? pdfSketchNodeEntries(menuSketch, contextSketchAt.point, contextSketchAt.mmPerPixel)
          .map(
            (command): PdfSketchContextMenuEntry => ({
              id: command,
              label: PDF_SKETCH_NODE_LABELS[command],
              run: () =>
                toolHostSend(
                  typed(
                    SKETCH_NODE_FIELD,
                    pdfSketchNodeValue(command, contextSketchAt.point, contextSketchAt.mmPerPixel),
                  ),
                ),
            }),
          )
          .concat(
            // Connect and Merge points on a selected node.
            pdfSketchPointsMenuEntries(
              menuSketch,
              contextSketchAt.point,
              contextSketchAt.mmPerPixel,
            ).map((entry) => ({
              id: `sketch-${entry.command}`,
              label: entry.label,
              shortcut: entry.shortcut,
              disabledReason: entry.disabledReason,
              run: () => toolHostSend(typed(SKETCH_POINTS_FIELD, entry.command)),
            })),
          )
      : []
  // The pointer's snap settings: the user's (`auxx-pdf-snap`) with the held modifiers (Shift
  // inverts orthogonal, Alt suspends), as the builder's tools; with them Tab cycling through the
  // snaps under the cursor and acquired tracking points.
  const drawingHost = usePdfToolSnapAssist({
    host: toolHost,
    context: toolContext,
    settings: snapSettings,
    // Select text snaps to nothing: Tab is not taken to step through snaps under its cursor.
    // Edit form resting in Select: Tab steps through the field boxes (FA21).
    active: snapHostActive(toolHost),
  })
  // A sketch session's own undo and redo, for the toolbar and the menu (the keys reach it first).
  const sketchHistory = (value: 'undo' | 'redo') =>
    toolHost.send(typed(SKETCH_COMMAND_FIELD, value))
  // Letters the running tool claims (`PdfHostedTool.keys`) go to it ahead of the app's chords,
  // which drop a chord letter typed before (`resetPdfLetters`, set by `usePdfKeys` below).
  const resetPdfLetters = useRef<() => void>(() => {})
  usePdfToolKeys(drawingHost.send, !!toolHost.toolId, sketchRuns, toolSteps.back, {
    keys: () => toolHost.keys?.() ?? [],
    claimed: () => resetPdfLetters.current(),
  })
  // The text markup tool starts with the variant its menu row or split button asked for, or its
  // picked type's (a restart on a Type pick, `markupTypeTick`).
  useEffect(() => {
    void markupTypeTick
    if (toolHost.toolId === 'pdf-text-markup') toolHost.send(typed('variant', textVariant))
  }, [toolHost.toolId, textVariant, toolHost.send, markupTypeTick])
  // ── Calibrate's Scale list (PDF-3 plan) ──────────
  const calibrateRuns = toolHost.toolId === PDF_CALIBRATE_TOOL_ID
  const visualSearchRuns = toolHost.toolId === PDF_VISUAL_SEARCH_TOOL_ID
  // Commands take the latest page-local suggestion reader without subscribing the shell.
  const scaleSuggestionsRef = useRef<ReturnType<typeof useScaleSuggestions>>(() => [])
  const runningVariant =
    toolHost.toolId === 'pdf-text-markup'
      ? ((toolHost.state as { variant?: PdfTextMarkupVariant } | null)?.variant ?? textVariant)
      : textVariant
  const textEdit = toolHost.toolId ? pdfTextToolEditRequest(toolHost.toolId, toolHost.state) : null
  // ── Select text: the tool's selection, read from its state ─────── View state of the active tab:
  // it goes with the tool (another tool, another tab, a page edit).
  const selectTextState = selectTextStateOf(toolHost)
  const textSelection = selectTextState?.selection ?? null
  /** A tool that draws runs: Select text snaps to nothing, and its Shift and Alt are its own. */
  const drawingToolRuns = drawingToolRunsOf(toolHost)
  // Agents: the open PDF's host and tools while it is open. An agent edit while a drawing tool or a
  // modify session runs ends it first, as Escape would; one holding unfinished input, or a text
  // edit, refuses the edit and names it.
  const agentTool = agentToolOf(drawingToolRuns, toolHost.toolId, modifyState.session)
  const agentToolInput = { toolHost, agentTool, modifyStore, textEditing }
  /** What runs now (read between renders: an agent edit may have just ended it). */
  const liveAgentTool = () => liveAgentToolOf(agentToolInput)
  const endToolForAgent = (dryRun: boolean) => endToolForAgentOf(agentToolInput, dryRun)
  usePdfAgentHost(
    // A PDF, or a project's sheets (its store: queries, content, commands and Undo).
    activeId && (active || activeStore) && shown ? activeId : null,
    activeId && session
      ? {
          document: () => activeView() ?? null,
          // A cloud PDF is named by its cloud id too.
          cloudDocumentId: () => cloudDocument?.status.documentId ?? null,
          // A Sheets tab is named by its organization project's cloud id too.
          projectCloudId: () => {
            const projectId = sheetStores.projectIdOf(activeId)
            return projectId ? (cloudDocuments?.status(projectId)?.documentId ?? null) : null
          },
          // The tab's PDF layers: the agent's Detect reads only the shown ones (FA30).
          layerVisibility: () => layerVisibility.current,
          history: () => session.get(activeId)?.history ?? null,
          // Render_page draws image markups with their files.
          assetBytes: (assetId) => session.assetBytes(assetId),
          busy: () => (liveAgentTool() || textEditing ? PDF_AGENT_BUSY_REASON : null),
          endActiveTool: ({ dryRun }) => endToolForAgent(dryRun),
          activeTool: () => liveAgentTool() ?? (textEditing ? 'text-edit' : null),
          run: (mutate, options) => sheetStores.run(activeId, mutate, options),
          // The tab's sheet store (SH7): the tools' queries, page contents and commands.
          store: () => sheetStores.storeFor(activeId),
          // An agent edit returns once it is saved, or refused while saving is paused.
          save: () => sheetStores.saveNow(activeId),
          savePaused: () => session.savePaused(activeId),
          // The set's edge rules as Fill area and Detect rooms and walls read them.
          edgeRules: async () => regionEdgeRules ?? null,
          undo: () => sheetStores.undo(activeId),
          redo: () => sheetStores.redo(activeId),
          selection: () => selection?.get().ids ?? [],
          select: (ids) => selection?.select(ids),
          activePageId: currentPageNow,
          author: () => pdfAuthorStore().current(),
          reader: () => session.reader(activeId),
          // Pages, assets, the library, templates and export.
          services: () =>
            createPdfAgentServices({
              session,
              library,
              files,
              documentFiles,
              documentId: activeId,
              author: () => pdfAuthorStore().getSnapshot().name ?? null,
              store: () => sheetStores.storeFor(activeId),
              // Agents' images through the same import as a drop.
              imageCodec,
              // The images the Auxx cloud fetched by URL, downloaded by this session.
              ...(platform.cloud ? { cloud: platform.cloud.client } : {}),
            }),
        }
      : null,
  )
  // The Agent panel's context: the page, the selected markups, "@", 📷, Show me.
  const pageAgentContext: Omit<PdfAgentContextInput, 'pageId'> = {
    documentId: activeId && (active || activeStore) && shown && !boardShown ? activeId : null,
    document: activeDocument,
    selectedIds: selected.ids,
    // The whole file's reader only for a PDF on its own (a project tab's pages are read through
    // `content`).
    reader: () =>
      activeId && session && activeStore?.capabilities.optionalContent
        ? session.reader(activeId)
        : null,
    content: (pageId) =>
      activeId && activeStore?.openContent
        ? activeStore.openContent({ documentId: activeId, pageId })
        : Promise.resolve(null),
    author: () => pdfAuthorStore().current(),
    showMarkups: (document, ids) => showTakeoffObjects(document, ids),
    goToPage: (pageId) => runtime.commands.goToPage(pageId),
    // Chips name each page's sheet file, and "Show me" finds results naming one.
    store: activeStore,
    projectId: activeProjectId,
  }
  /**
   * The open tab an agent's Sheets id reads: the tab itself when it is open, else its project's
   * last active Sheets tab (a closed `~key` tab, the first tab's id while only further tabs are
   * open); any other id as it is. Lookups never open a tab.
   */
  const agentSheetsTab = (id: string): string => {
    const projectId = projectOfSheetsTab(id)
    if (!projectId || sheetStores.projectTab(id)) return id
    return sheetStores.projectTabs.lastActive(projectId) ?? id
  }
  // The PDF read tools read a PDF open in another tab live, through the session's reader.
  useEffect(
    () =>
      session
        ? lendOpenPdfs({
            document: (id) => sheetStores.viewOf(agentSheetsTab(id)) ?? null,
            reader: (id) => session.reader(id),
            author: () => pdfAuthorStore().current(),
            store: (id) => sheetStores.storeFor(agentSheetsTab(id)),
            // An open document's project (`storeFor` of a closed project tab would open it).
            projectOf: (id) =>
              session.get(id) || sheetStores.projectTabs.openIds().includes(id)
                ? sheetStores.projectIdOf(id)
                : null,
            // An open project's store only (`storeFor` would open a tab): its session's, shared by
            // every Sheets tab of the project.
            projectStore: (projectId) =>
              sheetStores.projectTabs.sessionOf(projectId)?.store() ?? null,
            // The agent reads a project in its last active Sheets tab.
            projectTabOf: (projectId) => sheetStores.projectTabs.lastActive(projectId),
            // The open project tab holding a sheet file (`sf-…`), never opening one.
            storeHolding: (documentId) =>
              storeHolding(
                sheetStores.projectTabs.openIds().map((id) => sheetStores.projectTab(id)?.store()),
                documentId,
              ),
          })
        : undefined,
    [session],
  )
  // A cloud project's Reviewer (PA6): its open Sheets tabs take markups, comments and statuses only
  // (the project store's edit gate); a Viewer's are view only (the store's history). Again whenever
  // a status changes and after every render (a project tab opened since).
  useEffect(() => {
    const apply = () => {
      for (const tabId of sheetStores.projectTabs.openIds()) {
        const projectId = sheetStores.projectIdOf(tabId)
        const store = sheetStores.projectTabs.sessionOf(projectId)?.store()
        const status = projectId ? (cloudDocuments?.status(projectId) ?? null) : null
        store?.setReviewer(projectId ? cloudReviewerReason(status, true) : null)
        // A Viewer's (or a lapsed workspace's) project sheets are view only, as its PDFs are.
        store?.setViewOnly(projectId ? cloudViewOnlyReason(status, true) : null)
      }
    }
    apply()
    return cloudDocuments?.subscribe(apply)
  })
  // The drawing index: a drawing set opened is indexed in the background, the page in view first;
  // after the open PDFs are lent, so the run reads the live document. The service registers lazily:
  // a PDF opened before it is ready is indexed when it is.
  const indexService = useDrawingIndexService()
  useEffect(() => {
    if (!activeId || !hasActiveDocument || !indexService) return
    void indexService.opened(activeId, currentPageNow())
  }, [activeId, hasActiveDocument, indexService])
  // Select text's selection, its highlights and commands: the `selection-editing` feature.
  const textSelectionResult = useTextSelection(runtime, {
    selectTextState,
    textSelection,
    pageText,
    activePages,
    runOffsets,
    textVersion,
    textStyleVersion,
    activeStack,
    toolHost,
    highlights,
    linkFlash,
    objectsFlash,
    activeId,
    activePresentationId,
    activeView,
    activeContentOf,
    sheetStores,
    currentPageNow,
    commitEnv,
    setClipboardVersion,
    setTextEditing,
    get startTool() {
      return startTool
    },
    get openFind() {
      return openFind
    },
    get openMarkupText() {
      return openMarkupText
    },
  })
  pdfResultsOf(runtime).publish('selectionEditingTextSelection', textSelectionResult)
  const {
    textSelectionPages,
    textSelectionChars,
    textMarkupStyle,
    copyTextSelection,
    selectAllText,
    markupTextSelection,
    searchTextSelection,
    noteTextSelection,
    calloutTextSelection,
    replaceTextSelection,
  } = textSelectionResult
  /**
   * Find: the left panel opens (an overlay on narrow windows and phones, as the layout shows it)
   * with its search field focused and its text selected; text selected on the page with Select text
   * becomes the query first (one line, trimmed), else the field keeps its last query. On a board
   * tab, the board's search. From a tile window, the main window's panel (tile windows have none,
   * TW7).
   */
  const openFind = () => {
    const text = takeFindText(textSelectionPages, boardShown)
    if (text) setQuery(text)
    sidebarSections.setEditing(false)
    updateFrame({ leftOpen: true })
    setSidebarSearchFocus((count) => count + 1)
  }
  // The tool the toolbar shows pressed: a Measure (`DI`) run shows the kind it measures now.
  const shownTool: PdfToolId =
    toolHost.toolId && (PDF_DIMENSION_TOOL_IDS as readonly string[]).includes(toolHost.toolId)
      ? `pdf-${(toolHost.state as { kind?: string } | null)?.kind ?? 'measure-length'}`
      : tool
  const measureToolRuns = measureToolRunsOf(toolHost)
  // An Edit sketch session hides the markup it edits (the session draws it).
  const sketchMarkupId =
    toolHost.toolId === PDF_EDIT_SKETCH_TOOL_ID
      ? ((toolHost.state as EditSketchState | null)?.sketch?.markupId ?? null)
      : // Fill area on a selected Area (F11) draws the Area as its selection.
        toolHost.toolId === PDF_FILL_AREA_TOOL_ID
        ? ((toolHost.state as FillAreaState | null)?.target?.markupId ?? null)
        : null
  // Edit sketch on an existing object: the Inspector stays on it, though the selection is empty,
  // with the draft of what Finish would save.
  const sketchDraft = useEditSketchDraft(
    activeDocument,
    toolHost.toolId === PDF_EDIT_SKETCH_TOOL_ID ? (toolHost.state as EditSketchState | null) : null,
  )
  const sketchInspected = useMemo(
    () => (sketchDraft ? [sketchDraft.markupId] : null),
    [sketchDraft?.markupId],
  )
  // The edges selected in that session, a section of their own above its rows.
  const sketchEdges = useSketchEdgeStates(
    sketchDraft,
    toolHost.toolId === PDF_EDIT_SKETCH_TOOL_ID ? (toolHost.state as EditSketchState | null) : null,
  )
  // A crop session hides the image it edits too (the session draws it whole and cropped), and
  // selects it again when it ends: a tool releases the selection when it starts.
  const cropMarkupId =
    toolHost.toolId === PDF_IMAGE_CROP_TOOL_ID
      ? ((toolHost.state as { markupId?: string } | null)?.markupId ?? null)
      : null
  // The markup a session edits is out of the selection while it runs, whichever route tries to
  // select it (the Markups List, Select All): Delete, Cut and the other selection commands read
  // the selection, and Finish would write to a markup they had taken away.
  const sessionMarkupId = sketchMarkupId ?? cropMarkupId
  useLayoutEffect(() => {
    if (!selection || !sessionMarkupId) return
    selection.setUnselectable(sessionMarkupId)
    return () => selection.setUnselectable(null)
  }, [selection, sessionMarkupId])
  // A Finish that puts its markup back returns to it (SI4) once the document holds it: selected any
  // sooner, the page view's `retain` would drop it as the session's end redraws the markups.
  const selectWhenPutBack = useRef<{ presentationId: string; ids: readonly string[] } | null>(null)
  useEffect(() => {
    const pending = selectWhenPutBack.current
    if (!pending || !activeDocument) return
    const { markups } = activeDocument.records
    if (!pending.ids.every((id) => markups.some((markup) => markup.id === id))) return
    selectWhenPutBack.current = null
    pdfSelectionStore(pending.presentationId).select([...withSeamPieces(markups, pending.ids)])
  }, [activeDocument])
  const cropped = useRef<string | null>(null)
  useEffect(() => {
    if (toolHost.toolId === PDF_IMAGE_CROP_TOOL_ID || !cropped.current) return
    selection?.select([cropped.current])
    cropped.current = null
  }, [toolHost.toolId])
  // Another tab: its own tool state; a drawing tool ends (it drew on the previous tab's pages).
  const toolCommands = useToolCommands(runtime, activePresentationId, {
    modifySession: modifyState.session,
    editRefusal,
    activeId,
    session,
    sheetStores,
    cloudDocuments,
    selection,
    oneOff,
    setOneOff,
    setTool,
    setSelectedRegionId,
    setCountPoints,
    setHolePicks,
    setEdgePicks,
    setRunLabelFont,
    setRunLabelText,
    get fillSource() {
      return fillSource
    },
    concealedIds,
    activeDocument,
    error: (message) => toast.error(message),
  })
  pdfResultsOf(runtime).publish('toolCommands', toolCommands)
  // A page's content arrived (a project tab's sheet file opened): the linework state and the
  // off-shape flags read again, only while something shows them.
  const lineworkShown = drawingToolRuns || markupsListShown
  useEffect(
    () =>
      lineworkShown ? activeStore?.onContent(() => setLineworkVersion((n) => n + 1)) : undefined,
    [lineworkShown, activeStore],
  )

  const modifyHost = (): PdfModifyHost | null =>
    modifyStore && selection && activeId && session
      ? {
          store: modifyStore,
          selection,
          run: runCommand,
          context: () => ({
            document: activeView() ?? activeDocument!,
            ids: selection.get().ids,
            hiddenLayerIds,
          }),
        }
      : null
  const editInput = () => {
    const document = activeId ? activeView() : undefined
    return document && selection
      ? {
          document,
          selection,
          run: runCommand,
          pageId: currentPageNow(),
          // Cut, Copy and Paste across the sheets of the stitched plan.
          stitch: stitchSeam.current?.tabId === activeId ? stitchSeam.current.frame : null,
        }
      : null
  }
  const refused = (refusal: string | null) => {
    refuseOr(refusal)
  }
  // File's form data entries (FA38): `appSet` is declared further down, so it is read when a command runs.
  const { formDataMember, formDataSetMembers, importFormData } = createFormDataCommands({
    session,
    activeId,
    files,
    sheetStores,
    runFor,
    formFieldCache,
    appSet: () => appSet,
    setFormDataReportShown,
  })
  const startMarkupTool = (id: string) => {
    const row = PDF_MARKUP_TOOLS.find((candidate) => candidate.id === id)
    if (!row) return
    if (row.variant) setTextVariant(row.variant)
    if (row.tool === PDF_PAINT_BUCKET_TOOL_ID) return startPaintBucket()
    startTool(row.tool)
  }
  const runToolBarCommand = (command: ToolBarCommand) => {
    if (command.run === 'enter') return toolHost.send({ type: 'enter' })
    // Remove last point (CL12): what Backspace sends the run.
    if (command.run === 'step-back') return toolHost.send({ type: 'step-back' })
    // Edit form's modify tool, Align or Match properties ends; the session stays (FA21).
    if (command.run === 'reset-draft' && toolHost.toolId === PDF_EDIT_FORM_TOOL_ID)
      return toolHost.send(typed(FORM_MODIFY_FIELD, 'cancel'))
    // Any other tool drops its draft and stays armed, as its Escape (the Paint bucket's picks, PB18).
    if (command.run === 'reset-draft') return toolHost.send({ type: 'escape' })
    // A drawing tool's red Drop: the draft goes unsaved, where Escape would save it (TF6).
    if (command.run === 'drop-draft') return toolHost.send({ type: 'drop-draft' })
    // A sketch session's Finish: its inner tool ends and the session finishes.
    if (command.run === 'finish') return toolHost.send(typed(PDF_FINISH_FIELD, true))
    toolHost.send({ type: 'cancel' })
    toolDone()
  }

  // ── Measure ─────────────────────────────────────────────────────────────────────────
  const selectionReasonsResult = useSelectionReasons(runtime, {
    activeId,
    activeView,
    selected,
    activeDocument,
    activePresentation,
    stitchSeam,
    contextLeader,
    contextNode,
    modifyStore,
  })
  pdfResultsOf(runtime).publish('selectionEditingSelectionReasons', selectionReasonsResult)
  const {
    selectedMarkupList,
    selectedMarkups,
    dimensionDocument,
    dimensionReasons,
    simplifyPlan,
    guideLinesOffered,
    selectedGuides,
    sketchPiece,
    editSketchReason,
    createSimilarReason,
    continueCountReason,
    turnAllReason,
    simplifyReason,
    lineCommandReasons,
    combineReasons,
    combineKeepers,
    editTextReason,
    fitBoxToTextReason,
    noteTarget,
    addNoteReason,
    removeNoteReason,
    addLeaderReason,
    leaderMarkup,
    deleteLeaderReason,
    nodeMarkup,
    nodeSettings,
    nodeReasons,
    resetToTypeReason,
    selectionLocked,
    resetLabelPositionReason,
    arrangeReasons,
    alignReasons,
    convertTargetList,
    duplicateTargetList,
    convertReason,
  } = selectionReasonsResult
  /** The target kinds' current tool settings: the remembered style, or the remembered type. */
  const convertSettings = (): PdfConvertSettings => ({
    style: (kind) => appMarkupStyleDefaults.read(kind),
    typeId: (kind) =>
      activeDocument ? appMeasureTypeMemory.read(activeDocument.documentId, kind) : null,
  })
  // ── Match properties (`MP`, `FP` its alias) ──
  const matchPropertiesResult = useMatchProperties(runtime, {
    sheetStores,
    runFor,
    activeId,
    endTool,
    selectedMarkupList,
    toolHost,
    modifyState,
    shown,
  })
  pdfResultsOf(runtime).publish('selectionEditingMatchProperties', matchPropertiesResult)
  const { painter, startFormatPainter } = matchPropertiesResult

  // ── Arrow-key nudge ───────────────────────────────────────────────────── At rest (no tool,
  // modify tool or painter), the arrows move the selected markups by a step from the zoom, in the
  // direction they point on screen; in a sketch session its selected points. A run of presses on
  // one selection is one undo step (the session's own undo in a sketch).
  const nudgeResult = useNudge(runtime, {
    activePresentation,
    activeId,
    session,
    activeDocument,
    get formRuns() {
      return formRuns
    },
    get formState() {
      return formState
    },
    get formSessionForm() {
      return formSessionForm
    },
    get formWiring() {
      return formWiring
    },
    sketchRuns,
    toolSketch,
    toolHost,
    modifyState,
    painter,
    selected,
    activeView,
    sheetStores,
    activeController,
  })
  pdfResultsOf(runtime).publish('selectionEditingNudge', nudgeResult)
  // With nothing selected and no tool, the arrows go through the pages (Acrobat, Preview): ← and →
  // step a page (a spread side by side), ↑ and ↓ too in the paged modes and scroll in the
  // continuous ones (⇧: further). A step shows the page reached for a moment.
  const sketchCommands = useSketchCommands(runtime, {
    activeId,
    activePresentationId,
    activePresentation,
    activeController,
    activeView,
    tool,
    setTool,
    setCountItemMode,
    selectWhenPutBack,
    get setDrawnSlopeArrow() {
      return setDrawnSlopeArrow
    },
  })
  pdfResultsOf(runtime).publish('sketchCommands', sketchCommands)
  const { openCountItems, editSketch, drawSlopeArrow } = sketchCommands

  // Draw zone's requests: a zone markup (with no choice field yet, the first field made with it,
  // one undo step; `addDrawnZoneMutation`). The zone's author is asked for as a tool's markup's
  // (the first markup's dialog).
  zoneRequest.current = (request) => {
    const run = runCommand
    void markupAuthor().then((author) => {
      refused(run(addDrawnZoneMutation(request, { author })))
    })
  }
  // A field's row opens Edit sketch on the Slope arrow tool; a click on the arrow on its fields
  // (VF41).
  const [drawnSlopeArrow, setDrawnSlopeArrow] = useState<PdfDrawnSlopeArrow | null>(null)

  // ── Edit form (`FA-d`) ───────────────────────────────────── One hosted tool per session
  // (`createPdfEditFormTool`); its commands run on the document it started on, inside one history
  // session that Finish squashes and Cancel undoes.
  const { formRuns, formState } = formSessionOf(toolHost)
  // The active pane's tool cursor: the paintbrush while Match properties runs (on markups or in
  // Edit form), else the running modify tool's or hosted tool's, else in Select at rest the
  // selection modifier's (`useSelectModifierCursor`: + for ⌘/Ctrl, − for Shift). The pipette's is
  // the pane's own.
  const atRest = tool === 'select' && !toolHost.toolId && !modifyState.session && !painter.active
  const selectModifierCursor = useSelectModifierCursor(atRest, 'pdf')
  const paneToolCursor = paneToolCursorOf({
    host: toolHost,
    hostedTool,
    formRuns,
    formState,
    painter,
    modifySession: modifyState.session,
    atRest,
    selectModifierCursor,
  })
  const formSession = useFormSession(runtime, {
    formRuns,
    session,
    activeId,
    sheetStores,
    send: toolHost.send,
    formFieldsOf,
    pageText,
    latestDocument,
    get editFormReason() {
      return editFormReason
    },
    get runFormTableFill() {
      return runFormTableFill
    },
    error: (message) => toast.error(message),
    sketchRuns,
    runToolBarCommand,
  })
  pdfResultsOf(runtime).publish('formSession', formSession)
  const {
    formSessionDocument,
    formChest,
    runFormSessionCommand,
    startFormSession,
    armChestFormFields,
  } = formSession
  // Detect and Table fill (FA30, FA31, `FA-i`): the session's proposals, strip and overlay.
  const formProposals = useFormProposals()
  const [formDetectScope, setFormDetectScope] = useState<FormDetectScope>('this')
  /** The page reader of Detect and Table fill over the active tab's text and linework. */
  const formDetectRead = (): FormDetectPageRead | null => {
    if (!pageText || !lineworkOn || !latestDocument.current) return null
    const now = () => latestDocument.current
    return formDetectPageReader({
      text: pageText,
      // Each page's linework through its content, not the tab's own reader.
      lineworkOf: contentLinework((pageId) => latestContentOf.current(pageId)),
      visibility: () => layerVisibility.current,
      form: () => {
        const document = now()
        return document ? documentForm(document, formFieldsOf(document)) : { pageWidgets: () => [] }
      },
    })
  }
  const formNamesTaken = () => {
    const document = latestDocument.current
    return document ? documentForm(document, formFieldsOf(document)).fields.map((f) => f.name) : []
  }
  const runFormDetect = (scope: FormDetectScope = formDetectScope) => {
    const read = formDetectRead()
    const document = latestDocument.current
    if (!read || !document) return void toast.error('The page is still loading.')
    const pageId = currentPageNow()
    const pageIds =
      scope === 'all'
        ? document.pages.map((page) => page.id)
        : scope === 'selected'
          ? selectedPagesNow()
          : pageId
            ? [pageId]
            : []
    if (!pageIds.length) return void toast.error('Select pages in the Pages panel first.')
    void formProposals.detect(pageIds, read, { taken: formNamesTaken() })
  }
  const runFormTableFill = (pageId: string, point: Point2) => {
    const read = formDetectRead()
    if (!read) return void toast.error('The page is still loading.')
    void read(pageId).then((page) => {
      if (!page) return void toast.error(NO_TABLE_MESSAGE)
      const result = tableFillProposals(page, point, {
        taken: formNamesTaken(),
      })
      if (!result.ok) return void toast.error(result.reason)
      formProposals.showTable(result.proposals, result.columns)
    })
  }
  const acceptFormProposals = (proposals: FormFieldProposal[]) => {
    const document = latestDocument.current
    return runFormSessionCommand(
      acceptFormProposalsMutation(proposals, {
        fileFields: document ? (formFieldsOf(document)?.form ?? null) : null,
      }),
    )
  }
  // The Tab order switch (FA33): one app flag the badges read (`FA-h`).
  const formTabOrderShown = useShowPdfFormTabOrder()
  useEffect(() => {
    if (formRuns) return
    // Leaving the session: no badges, no proposals, no armed Tool Chest tool.
    pdfFormTabOrderStore.set(false)
    formProposals.clear()
    formChest.current = null
    // `clear` is a new function each render; the session's end is what matters.
  }, [formRuns])
  const editFormReason = !activeDocument
    ? 'Open a PDF first'
    : editRefusal
      ? editRefusal
      : activeFormFields?.form.encrypted
        ? 'This PDF is encrypted: its form cannot be edited.'
        : null
  // Field boxes as items (FA21, `FA-e`): the Edit commands, chords and panels go to the session.
  // The Paste entries follow the form clipboard (`canPaste`): a write renders the root.
  useSyncExternalStore(subscribeFormClipboard, formClipboardHasFields, formClipboardHasFields)
  const formSessionForm = () => {
    const document = formSessionDocument.current
      ? sheetStores.viewOf(formSessionDocument.current)
      : undefined
    return document ? documentForm(document, formFieldsOf(document)) : null
  }
  const formWiring = formSessionWiring({
    send: (field, value) => toolHost.send(typed(field, value)),
    state: () => (formRuns ? formState : null),
    form: formSessionForm,
    pageId: currentPageNow,
    pointer: () =>
      pointer.current && pointer.current.presentationId === activePresentationId
        ? pointer.current
        : null,
    confirm,
    error: (message) => toast.error(message),
  })
  /**
   * The Inspector's slots for field boxes (FA27, FA28, FA35): `FA-j`'s Value from picker with what
   * the link shows now, `FA-f`'s format sample, `FA-k`'s Button section (pages and Choose image).
   */
  const formInspectorSlots = (
    form: PdfDocumentForm,
  ): Pick<
    PdfFormWidgetInspectorPort,
    'valueFrom' | 'formatSample' | 'pages' | 'chooseButtonImage'
  > => {
    const documentId = formSessionDocument.current
    const document = documentId ? sheetStores.viewOf(documentId) : undefined
    if (!document) return { formatSample }
    const context = latestFormLinkContext.current
    const resolution = form.fields.some((field) => field.link)
      ? resolveFormLinks(document, form, context)
      : null
    const selectedIds = formState?.selection ?? []
    return {
      formatSample,
      pages: document.pages,
      valueFrom: (fieldIds) => {
        const fields = fieldIds.flatMap((id) => form.fieldById(id) ?? [])
        if (!fields.length) return null
        const links = fields.map((field) => field.link)
        const first = links[0]
        const mixed = links.some((link) => JSON.stringify(link) !== JSON.stringify(first))
        const resolved = fields.length === 1 ? resolution?.byName.get(fields[0].name) : undefined
        const typedOnly = fields.some((field) => field.calculate)
          ? 'A calculated field takes no other value.'
          : undefined
        return (
          <FormLinkPicker
            document={document}
            link={first}
            mixed={mixed}
            disabled={!!viewOnly || fields.some((field) => field.widgets.some((w) => w.locked))}
            {...(typedOnly ? { typedOnly } : {})}
            {...(resolved
              ? resolved.unresolved
                ? { unresolved: resolved.unresolved }
                : { shown: formValueText(resolved.value) }
              : {})}
            inSet={!!context.set}
            onChange={(link) =>
              formWiring.run(fieldPatchCommand(selectedIds, { link: link ?? undefined }))
            }
          />
        )
      },
      chooseButtonImage: (fieldIds) => {
        void (async () => {
          const picked = await files.pickFiles(IMAGE_FILE_ACCEPT, false)
          const [image] = await storeImages(picked.slice(0, 1))
          if (!image) return
          if (image.mediaType !== 'image/png' && image.mediaType !== 'image/jpeg')
            return void toast.error('A button image must be a PNG or JPEG file.')
          const now = formSessionForm()
          if (!now) return
          const refusal = formWiring.run(
            fieldPatchCommand(selectedIds, (fieldId) => {
              const field = now.fieldById(fieldId)
              const button = field?.record?.button ?? {
                label: field?.name ?? '',
                action: { kind: 'reset' as const },
              }
              return fieldIds.includes(fieldId)
                ? { button: { ...button, imageAssetId: image.assetId } }
                : {}
            }),
          )
          refuseOr(refusal)
        })()
      },
    }
  }
  // A right-click on a field box outside the session (its context menu's Edit form).
  const [contextFormWidget, setContextFormWidget] = useState<{
    documentId: string
    widgetId: string
  } | null>(null)
  // Tab and Shift+Tab step through the boxes of the page while the session rests in Select.
  useFormTabCycle(
    shown,
    formRuns && formSessionRests(formState)
      ? (step) => {
          formWiring.cycle(step)
          return true
        }
      : null,
  )
  const sendFormSwitch = (field: string, on: boolean) => toolHost.send(typed(field, on))
  // A tab change leaves the session (it edits the document it started on), keeping its changes.
  useEffect(() => {
    if (formRuns && formSessionDocument.current && formSessionDocument.current !== activeId)
      endTool()
  })
  // Text and dimension commands (Edit text, a double-click, DS10): the `selection-editing` feature.
  const textCommandsResult = useTextCommands(runtime, {
    endTool,
    sheetStores,
    runFor,
    runCommand,
    setTextEditing,
    selectedMarkupList,
    activeDocument,
    activePresentationId,
    editTextReason,
    dimensionReasons,
    dimensionDocument,
    selected,
    selection,
    dimensionSplitPieces,
    startHostedTool,
    toolHost,
    edgeHover,
    updateFrame,
    openCountItems,
    editSketch,
    get runImageCommand() {
      return runImageCommand
    },
  })
  pdfResultsOf(runtime).publish('selectionEditingTextCommands', textCommandsResult)
  const { openMarkupText, editText, dimensionString } = textCommandsResult
  /**
   * Opens or closes the note popups of `scope` in the active document: saved, no undo step (Q1).
   */
  const setNotePopupsIn = (scope: PdfNotePopupScope, open: boolean) => {
    if (!activeId) return
    const refusal = pdfCommandRefusal(
      sheetStores.run(activeId, setNotePopupsOpenMutation(scope, open), NOTE_POPUP_OPEN_COMMIT),
    )
    refuseOr(refusal)
  }
  const countItemCommands = useCountItemCommands(runtime, {
    activeDocument,
    activePresentationId,
    countPoints,
    get selectedCountPoints() {
      return selectedCountPoints
    },
    get countItemsOpen() {
      return countItemsOpen
    },
    countMoveRequest,
    setCountMoveRequest,
    setCountPoints,
    setCountItemMode,
    setHolePicks,
    selectedIds: selected.ids,
    selectedMarkupList,
    runCommand,
    turnAllReason,
    continueCountReason,
  })
  pdfResultsOf(runtime).publish('countItemCommands', countItemCommands)
  const {
    continueCount,
    turnAll,
    splitCountItems,
    moveCountItems,
    splitCountByMark,
    joinCounts,
    resetItemValues,
    startAddLeader,
  } = countItemCommands
  // Create Similar, the running tool's markup type, the Types dialog and the categories.
  const similarAndTypes = useSimilarAndTypes(runtime, {
    activeDocument,
    selectedMarkupList,
    startTool,
    // Declared further down (the signature commands).
    get startSignatureRun() {
      return startSignatureRun
    },
    setTextVariant,
    textTools,
    baseHostedTool,
    oneOff,
    tool,
    setMarkupTypeTick,
    setTypesDialog,
    runCommand,
    openCategoriesAt,
    setZoneSetsAt,
    setZoneSetsOpen,
    toolHost,
  })
  pdfResultsOf(runtime).publish('selectionEditingSimilarAndTypes', similarAndTypes)
  const { createSimilar, startSimilarRun, runTypedKind, openTypes, setStickyValue } =
    similarAndTypes
  // The type pickers' entry icons: the type's kind icon with its color dot; None the kind's icon
  // alone (the running tool's kind, else the selection's).
  const typeSampleOf = (typeId: string): ReactNode => {
    if (typeId !== NO_MARKUP_TYPE) return activeDocument && pdfTypeIconById(activeDocument, typeId)
    const kind =
      runTypedKind ?? selectedMarkupList().find((markup) => isTypedMarkupKind(markup.kind))?.kind
    return kind && isTypedMarkupKind(kind) ? <PdfKindIcon kind={kind} color={null} /> : undefined
  }
  // ── Groups, stamps, images, Snapshot and the Tool Chest ──────────────────────────────
  const groupsImagesResult = useGroupsImages(runtime, {
    session,
    sheetStores,
    runFor,
    activeId,
    activePresentationId,
    activeDocument,
    selection,
    selected,
    files,
    documentFiles,
    imports,
    imagePages,
    setImagePages,
    noTemplateOnce,
    host,
    selectedMarkupList,
    currentPageNow,
    startHostedTool,
    endTool,
    pointer,
    cropped,
  })
  pdfResultsOf(runtime).publish('selectionEditingGroupsImages', groupsImagesResult)
  const {
    editGroupState,
    groupReason,
    ungroupReason,
    editGroupReason,
    imageCodec,
    storeImages,
    pickImages,
    openSnapshotColors,
    setRecentImagesOpen,
    recentImages,
    copySelectionAsImage,
    pickStampFile,
    placeImageFiles,
    imageReasons,
    runImageCommand,
  } = groupsImagesResult
  /**
   * The app's default for files dropped outside every drop target: PDFs and `.auxx` files open (on
   * desktop from their paths: a PDF stays linked to its file), images open as one new PDF, a `.rvt`
   * in Import Revit file for a new design.
   */
  const fileDropDefault = createFileDropDefault({ documentFiles, openTakeoffImport, openFiles })
  // Snapshot, Page labels from region and Signatures.
  const snapshotSignaturesResult = useSnapshotSignatures(runtime, {
    session,
    sheetStores,
    activeId,
    activeDocument,
    hiddenLayerIds,
    hiddenDrawing,
    latestFormLinkContext,
    setClipboardVersion,
    setLabelsRequest,
    setSignaturesDialog,
    startHostedTool,
  })
  pdfResultsOf(runtime).publish('selectionEditingSnapshotSignatures', snapshotSignaturesResult)
  const { snapshotTool, labelRegionTool, startSignatureRun, startSignature } =
    snapshotSignaturesResult
  const toolChestStore = pdfToolChestStore()
  const templateStore = pdfTemplateStore(library)
  const templateList = usePdfTemplates(templateStore)
  // The other apps' libraries change templates too, and the store does not hear this page's own
  // writes: read them again whenever the app is shown.
  useEffect(() => {
    if (shown && templateStore.get().loaded) void templateStore.reload()
  }, [shown, templateStore])
  const newPdfTemplateName =
    templateList.templates.find((t) => t.documentId === templateList.defaultId)?.name ?? null
  /** The tool the Tool Chest armed, kept across renders (`toolChestActions` is made again). */
  const chestArm = useRef(toolChestArmState()).current
  /** The hosted tool the Tool Chest last started (its run is the armed tool while it runs). */
  const chestHosted = useRef<PdfHostedTool<unknown> | null>(null)
  /** The session's asset bytes for tool pictures, one function across renders. */
  const sessionRef = useRef(session)
  sessionRef.current = session
  const chestAssetBytes = useCallback(
    async (assetId: string) => sessionRef.current?.assetBytes(assetId) ?? null,
    [],
  )
  const chest = toolChestActions(
    {
      store: toolChestStore,
      document: () => (activeId ? (activeView() ?? null) : null),
      selection: () => selection?.get().ids ?? [],
      run: (mutation) => runCommand(mutation),
      author: markupAuthor,
      putAsset: async (bytes, mime) => session?.putAsset(bytes, mime),
      assetBytes: async (assetId) => (session ? session.assetBytes(assetId) : null),
      readAnnotations: async (bytes) => {
        const { readPdfAnnotationsInWorker } = await import(
          '../../integrations/pdf/annotations-worker'
        )
        return readPdfAnnotationsInWorker(bytes)
      },
      pickFile: async (accept) => (await files.pickFiles(accept))[0] ?? null,
      download: (bytes, fileName, mime) => void files.saveFile(bytes, fileName, mime),
      arm: (tool) => {
        chestHosted.current = tool
        startHostedTool(tool)
      },
      armDraw: (source, wrap) =>
        startSimilarRun(source, (tool) => {
          const wrapped = wrap(tool)
          chestHosted.current = wrapped
          return wrapped
        }),
      // A form fields tool (FA37) is placed or drawn in the Edit form session.
      armFormFields: (tool, use) => armChestFormFields(tool, use),
      select: (ids) => selection?.select(ids),
      notify: (message) => toast(message),
    },
    chestArm,
  )
  /**
   * Field boxes selected in Edit form (FA37): Add to Tool Chest captures them as one form fields
   * tool instead of the markups.
   */
  const chestFormSelection = formRuns && !formState?.preview ? (formState?.selection ?? []) : []
  const chestAddSelection = (setId?: string): string | null => {
    if (!chestFormSelection.length) return chest.addSelection(setId)
    const document = latestDocument.current
    return chest.addFormFields(chestFormSelection, {
      fileFields: document ? (formFieldsOf(document)?.form ?? null) : null,
      ...(setId ? { setId } : {}),
    })
  }
  const chestPanelActions = chestFormSelection.length
    ? { ...chest, addSelection: chestAddSelection }
    : chest
  /** The Tool Chest tool running now (Draw or Place), highlighted in the panel, or null. */
  const chestRunning = !!chestHosted.current && oneOff?.tool === chestHosted.current
  const armedChestTool = chestRunning ? chest.armedTool() : null
  useEffect(() => {
    if (chestRunning) return
    chestHosted.current = null
    chestArm.armed = null
  }, [chestRunning, chestArm])
  useToolActivities(runtime, { tool, toolHost, agentTool, toolSketch, chestRunning })
  const chestReport = (refusal: string | null | Promise<string | null>) =>
    void Promise.resolve(refusal).then((message) => message && toast.error(message))

  // ── Takeoff ─────────────────────────────────────────────────
  /** The active condition: the one the running tool draws with (K5). */
  const activeConditionId = oneOff?.conditionId ?? null
  // Focus while active: the bar's switch, saved per browser; the condition the run draws with now
  // (its bar's Type field) stays at full strength.
  const [takeoffFocus, setTakeoffFocus] = usePersistedPreference(
    readTakeoffFocusPreference,
    writeTakeoffFocusPreference,
  )
  const runConditionId = activeConditionId
    ? (statusRowTypeId(toolHost.statusRow) ?? activeConditionId)
    : null
  // Focus's own source: the panel's active condition, else the Condition of a takeoff tool started
  // from the toolbar or a chord (`activeConditionId` keeps meaning "activated from the panel").
  const focusRunConditionId = takeoffRunConditionId(
    activeConditionId,
    formRuns ? null : toolHost.statusRow,
    (typeId) => {
      const type = activeDocument?.records.measurementTypes.find((t) => t.id === typeId)
      return !!type && isTakeoffKind(type.kind)
    },
  )
  const focusConditionId = takeoffFocusConditionId(focusRunConditionId, takeoffFocus)
  // WB81: a takeoff run started by a condition or a tool is a first takeoff action too; it runs on.
  const takeoffRunning = !!focusRunConditionId
  useEffect(() => {
    if (takeoffRunning) firstTakeoff(() => {})
  }, [takeoffRunning, firstTakeoff])
  const {
    takeoffTab,
    updateTakeoffTab,
    categoryTab,
    zoneScope,
    updateZoneScope,
    updateCategoryTab,
    activateCondition,
  } = takeoffTabsOf({
    activePresentationId,
    takeoffTabs,
    setTakeoffTabs,
    categoryTabs,
    setCategoryTabs,
    zoneScopeTabs,
    setZoneScopeTabs,
    activeConditionId,
    activeDocument,
    endTool,
    startTool,
  })
  // ── Hide/Isolate (`pdfHideIsolate`) ─────────────────
  const hideIsolate = pdfHideIsolate(runtime, {
    hideIsolateOf,
    revealOf,
    activePresentationId,
    focusConditionId,
    newIdsOf,
    activeDocument,
    activeStore,
    newHiddenTabs,
    selected,
    hiddenDrawing,
    selectedMarkups,
    currentPageId,
    selection,
    updateHideIsolate,
    setRevealTabs,
    activeId,
    fadeDrawing,
    setFadeDrawing,
  })
  pdfResultsOf(runtime).publish('hideIsolate', hideIsolate)
  const {
    hideIsolateViewOf,
    activeHideIsolate,
    activeQuery,
    hideIsolateSummaryNow,
    hideIsolateState,
    runHideIsolate,
    toggleRevealHidden,
    revealedSelection,
    showHiddenSelection,
    showHiddenMarkups,
    hideIsolateCategory,
    resetHideIsolate,
    isolateZone,
    isolateWindowTool,
    takenOffWithObjects,
    hideTakenOffOn,
    toggleTakenOff,
    conditionName,
  } = hideIsolate
  // The markups a takeoff import's report row named, once their document is active.
  useEffect(() => {
    const pending = pendingTakeoffReveal.current
    if (!pending || !activeDocument || activeDocument.documentId !== pending.documentId) return
    if (!selection) return
    pendingTakeoffReveal.current = null
    showTakeoffObjects(activeDocument, pending.ids)
  }, [activeDocument, selection, takeoffRevealTick])
  /** A Summary row: select its objects and show the first (with the page count when several). */
  const showTakeoffObjects = (document: PdfDocument, ids: readonly string[]) => {
    if (activeId !== document.documentId || !selection) return
    const wanted = new Set(ids)
    const markups = document.records.markups.filter((markup) => wanted.has(markup.id))
    if (!markups.length) return
    showHiddenMarkups(document, ids)
    selection.select(markups.map((markup) => markup.id))
    runtime.commands.goToPage(markups[0].pageId, markupCenter(markups[0]), 'centre')
    const pages = new Set(markups.map((markup) => markup.pageId)).size
    if (pages > 1)
      toast(`${markups.length} objects on ${pages} pages`, {
        id: 'pdf-takeoff-objects',
      })
  }

  // Markups the Estimator's takeoff sheet asks for, selected once their PDF is active.
  const markupsPending = useRef<PdfAppProps['markupsRequest']>(null)
  useEffect(() => {
    markupsPending.current = markupsRequest ?? null
  }, [markupsRequest])
  useEffect(() => {
    const request = markupsPending.current
    if (!request || !selection || activeDocument?.documentId !== request.documentId) return
    if (activeId !== request.documentId) return
    markupsPending.current = null
    showTakeoffObjects(activeDocument, request.markupIds)
  })

  const scaleCommands = useScaleCommands(runtime, {
    activeDocument,
    activeId,
    activePresentationId,
    activeStore,
    setCalibrateRequest,
    setCopyScaleRequest,
    setDetectRequest,
    lastHover,
    currentPageNow,
    toolState: toolHost.state,
    pagesBrowserState,
    units: frame.units,
    scaleSuggestionsRef,
    runCommand,
  })
  pdfResultsOf(runtime).publish('scaleCommands', scaleCommands)
  const { chooseScale, selectedPagesNow, setScaleForPages, copyScaleFrom, detectScales } =
    scaleCommands
  // Picks are positions: when the count's items change under them they would name others (undo).
  const countItemPicks = useCountItemPicks({
    countPoints,
    setCountPoints,
    countItemMode,
    setCountItemMode,
    activeDocument,
    activePresentationId,
    selectedIds: selected.ids,
    selectTool: tool === 'select' && !toolHost.toolId && !modifyState.session,
  })
  pdfResultsOf(runtime).publish('countItemPicks', countItemPicks)
  const { selectedCountPoints, countItemsOpen } = countItemPicks
  // The picked holes only stay while their area is the one selected markup.
  const selectedHoles =
    holePicks && selected.ids.length === 1 && selected.ids[0] === holePicks.markupId
      ? holePicks.loops
      : null
  // The picked edges too (ET8), those the markup still has.
  const edgeMarkup =
    edgePicks && selected.ids.length === 1 && selected.ids[0] === edgePicks.markupId
      ? activeDocument?.records.markups.find((markup) => markup.id === edgePicks.markupId)
      : undefined
  const selectedEdges = useMemo(
    () =>
      edgePicks && edgeMarkup && hasTaggableEdges(edgeMarkup.kind)
        ? edgePicks.edges.filter((edge) => isEdgeOf(edgeMarkup as PdfEdgeTagMarkup, edge))
        : null,
    [edgePicks, edgeMarkup],
  )
  /**
   * Tagged edges draw their stripes (ET9): View › Show edge tags in the tab, or while an area,
   * perimeter or Linear is selected. `ET-3`: also while the Tag edges tool runs.
   */
  const edgeTagsShown = (presentationId: string, isActive: boolean) =>
    edgeTagsShownIn.has(presentationId) ||
    (isActive &&
      (tool === PDF_TAG_EDGES_TOOL_ID ||
        // Edit sketch draws the tags of the edited measurement's segments.
        toolHost.toolId === PDF_EDIT_SKETCH_TOOL_ID ||
        selectedMarkups.some((markup) => hasTaggableEdges(markup.kind))))
  const selectedRegion =
    selectedRegionId && activeDocument?.records.calibrations.some((c) => c.id === selectedRegionId)
      ? selectedRegionId
      : null
  const pages = activeDocument?.pages ?? []
  const pageIndex = activePresentation ? pageIndexOf(pages, activePresentation.pageId) : null
  const fileState = session && { session, activeDocumentId: activeId, activeStore }
  const fileReasons = Object.fromEntries(
    PDF_FILE_COMMANDS.map((command) => [
      command.id,
      fileState ? command.disabledReason(fileState) : 'Loading',
    ]),
  ) as Record<PdfFileCommandId, string | null>
  // What the active tab does not offer (a project's sheets: Export PDF, Rename, Trash).
  const fileHidden = new Set(
    fileState
      ? PDF_FILE_COMMANDS.filter((command) => command.shown?.(fileState) === false).map(
          (command) => command.id,
        )
      : [],
  )
  // ── Links (P5-d): following, the Back stack, the Link tool and its dialog ────
  const linkPlaces = usePdfLinkPlaces(runtime, {
    activeDocument,
    sheetStores,
    activeId,
    tileWindow,
    activeController,
    activePresentationId,
    operations,
    flashLinkRegion,
    activePresentation,
    startHostedTool,
    // Declared below (`usePdfAppLinks`): read when the pending place's effect runs.
    get links() {
      return links
    },
    documentFiles,
    files,
    activeStore,
    sheetFiles,
  })
  pdfResultsOf(runtime).publish('linkPlaces', linkPlaces)
  const { pendingLinkPlace, revealHidden, linkFiles, showPlace, showPlaceInNewTab } = linkPlaces
  // Project sheets requests (`PS-7` wiring): moved as they were.
  useProjectSheetsRequests({
    activeId,
    sheetStores,
    shownIds,
    shownKey,
    session,
    operations,
    get projectIssues() {
      return projectIssues
    },
    sidebarSections,
    updateFrame,
    showPlace,
  })
  // The project tab's window: the page in view and a margin load their records, sizes and sheet
  // files, and are raised in the intake index queue (`showWindow`); again when the scroll changes.
  const activeProjectTab = sheetStores.projectTab(activeId)
  // The active Sheets tab is its project's last active: requests go to it, and its filter is the
  // shared store's default.
  useEffect(() => sheetStores.projectTabs.activate(activeId), [activeId, activeProjectTab])
  // Synced scrolling: the chain button on the divider, the status bar chip and View › Sync tiles.
  /** The tile filling the layout (maximized, compact), where a tile opened beside it would not show. */
  const filledTileId = useRef<string | null>(null)
  const viewSync = usePdfViewSyncControls(workspace, {
    viewOf: (id) => sheetStores.viewOf(id),
    projectTab: (id) => sheetStores.projectTab(id),
  })
  // The followed Sheets tab; STB-4: the Sheets tab names.
  const projectSheetsTabs = useProjectSheetsTabs({ activeId, workspace, sheetStores })
  pdfResultsOf(runtime).publish('projectSheetsTabs', projectSheetsTabs)
  const activeProjectStore = activeProjectTab?.store() ?? null
  // Project tabs save their sheets when the page hides or is left (as the session's documents).
  usePagehideFlush(sheetStores)
  // PRM-10's page request, the Link tool, following and link previews (`usePdfAppLinks`).
  const appLinks = usePdfAppLinks(runtime, {
    pageRequest,
    showPlace,
    sheetFiles,
    sheetStores,
    openStoreOf,
    library,
    currentPageNow,
    activeId,
    activePresentation,
    activeStack,
    showPlaceInNewTab,
    runFor,
    linkFiles,
    pendingLinkPlace,
    startHostedTool,
    startTool,
    toolHost,
    cropMarkupId,
  })
  pdfResultsOf(runtime).publish('appLinks', appLinks)
  const { links } = appLinks
  // Sets, Go to sheet, units, issues, detail boards, the level stack and the side panels.
  const projectSet = useProjectSet(runtime, {
    platform,
    session,
    version,
    library,
    files,
    documentFiles,
    assets,
    workspace,
    operations,
    pageStore,
    sheetStores,
    sheetFiles,
    activeId,
    activeBoardId,
    activeDocument,
    activeStore,
    activeProjectId,
    activePresentation,
    activePresentationId,
    followedPresentationId,
    shownProjectId,
    shownIds,
    readers,
    failed,
    pages,
    pageIndex,
    currentPageNow,
    query,
    dark,
    frame,
    updateFrame,
    setProjectFrameUnits,
    sidebarSections,
    setSidebarSearchFocus,
    boardShown,
    boardReferencesSectionOpen,
    recentWithActive,
    cloudDocuments,
    linkFiles,
    showPlace,
    revealHidden,
    openStoreOf,
    startHostedTool,
    showTakeoffObjects,
    setFitPick,
    shownSetMembers,
    markupsPending,
    compareVersions,
    setCompareRequest,
    compareOptions,
    routeDocumentId,
    routeBoardId,
    setRequest,
    onOpenProjectOverview,
    onOpenDesign,
    onOpenEstimatorDocument,
    get actionRuntime() {
      return actionRuntime
    },
    get goToPage() {
      return goToPage
    },
    get leaveForEstimator() {
      return leaveForEstimator
    },
    get autoSetupEnvironment() {
      return autoSetupEnvironment
    },
  })
  pdfResultsOf(runtime).publish('projectSet', projectSet)
  const {
    appSet,
    goToSheet,
    projectIssues,
    boards,
    levelStack,
    canShowLeft,
    leftOpen,
    canShowRight,
    rightOpen,
    setRightOpen,
  } = projectSet
  /** Shows the sidebar with its Navigator section open. */
  const showNavigatorSection = () => {
    updateFrame({ leftOpen: true })
    sidebarSections.reveal(navigatorSectionId)
  }
  // Visual Search: the tool, Find similar, the section, the pane's overlay and Review bar, Count
  // as; the run over the active tab's linework and text caches. Visual Search's scope Set (P7): the
  // active set's PDF members in set order, its current revisions only; the section and Count from
  // legend alike.
  function visualSearchMembers(): VisualSearchMember[] {
    return visualSearchMembersOf({
      activeId,
      activeDocument,
      activeProjectId,
      set: appSet.state.set,
      members: appSet.state.members,
    })
  }
  function visualSearchKeepPage(documentId: string, pageId: string): boolean {
    return !isSupersededInRegister(appSet.state.set?.sheets, documentId, pageId)
  }
  // Saved Visual Searches re-run on new and revised sheets: the footer and the section.
  const visualSearchRevisions = useVisualSearchRevisions({
    document: activeDocument,
  })
  const visualSearch = useVisualSearch({
    saved: {
      live: visualSearchRevisions,
      apply: (changes) => applyVisualSearchChanges(changes),
      goToPage: (pageId) => runtime.commands.goToPage(pageId),
    },
    document: activeDocument,
    // Each page's linework through its content: a project tab has no reader of its own.
    sources: pageText
      ? {
          linework: contentLinework((pageId) => latestContentOf.current(pageId)),
          visibility: () => layerVisibility.current,
        }
      : null,
    searchSources: appVisualSearchSources,
    members: visualSearchMembers(),
    keepPage: visualSearchKeepPage,
    currentPageId,
    currentPage: currentPageNow,
    toolId: toolHost.toolId,
    startTool: startHostedTool,
    run: runCommand,
    author: appMarkupAuthor(),
    fitBox: (pageId, box) => activeController()?.fitBox(pageId, box),
    showSection: () => {
      updateFrame({ leftOpen: true })
      sidebarSections.reveal('visualSearch')
    },
  })
  // The Markups List across the set (P5-m): the Scope switch and the members' rows.
  const setList = usePdfSetMarkupsList({
    setSession: appSet.setSession,
    state: appSet.state,
    session,
    version,
    shownIds,
    showPlace,
    // On its Sheets tab, the project's own sheets are part of the Project scope.
    ownView:
      activeId && activeStore && activeDocument && activeProjectId === appSet.state.set?.documentId
        ? { documentId: activeId, name: activeDocument.name, store: activeStore }
        : null,
  })
  // The Drawing index: its tile, its overlay on the pages (View › Show › Drawing index, per app
  // session), the tab and row shown, read while either is shown.
  const drawingIndexOpen =
    !!workspace && followerPresentationId(workspace, 'drawing-index') !== null
  const [showDrawingIndex, setShowDrawingIndex] = useState(false)
  // Home's Checklist and Findings cards: the route's set lands on the Checklist section (opened and
  // scrolled to once drawn) or the Drawing index, which lists the set's findings.
  useEffect(() => {
    const section = setRequest?.section
    if (section === 'findings') {
      if (!drawingIndexOpen) operations.openDrawingIndex()
      return
    }
    if (section !== 'checklist') return
    sidebarSections.reveal('checklist')
    let tries = 0
    const timer = window.setInterval(() => {
      // Its first child: in the ordered sidebar the wrapper takes no box.
      const element = tileWindow.document.querySelector('.pdf-checklist > *')
      if (element || ++tries > 20) window.clearInterval(timer)
      element?.scrollIntoView({ block: 'start' })
    }, 150)
    return () => window.clearInterval(timer)
  }, [setRequest])
  // View › Show model on sheet: the set's linked design levels on their pages.
  const [showModelOnSheet, setShowModelOnSheet] = useState(false)
  const {
    indexTab,
    setIndexTab,
    indexSelection,
    setIndexSelection,
    regionReview,
    roomReview,
    detectRoomsOpen,
    setDetectRoomsOpen,
  } = useIndexReviews()
  // The dialogs read the Selected pages as they render (`selectedPagesNow`), and a selection draws
  // only its lists. Open, a dialog hears it: a list in another window stays live under a modal one.
  const selectedPagesShown =
    exportOpen ||
    headerFootersOpen ||
    detectRoomsOpen ||
    !!calibrateRequest ||
    !!copyScaleRequest ||
    !!copyTakeoffRequest ||
    !!detectRequest
  const subscribeSelectedPages = useCallback(
    (listener: () => void) =>
      selectedPagesShown ? pagesBrowserState.subscribeSelectedPages(listener) : () => undefined,
    [pagesBrowserState, selectedPagesShown],
  )
  const readSelectedPages = () =>
    selectedPagesShown && activePresentationId
      ? pagesBrowserState.selectedPages(activePresentationId)
      : null
  useSyncExternalStore(subscribeSelectedPages, readSelectedPages, readSelectedPages)
  const { copyReview, reopenScheduleTakeoff, setReopenScheduleTakeoff, takeoffReview } =
    useTakeoffReviews({
      activeId,
      activeDocument,
      activePresentationId,
      pageStore,
      drawingIndexOpen,
      operations,
      setIndexTab,
      get indexData() {
        return indexData
      },
      get goToPage() {
        return runtime.commands.goToPage
      },
    })
  // The takeoff guides: the Guide tile (`GU`) and the Guide sections read the library's guides with
  // the takeoff's project layers, at its phase.
  const guideOpen = !!workspace && followerPresentationId(workspace, 'takeoff-guide') !== null
  const guideTakeoff = useMemo(
    () => (activeDocument ? takeoffContext(activeDocument, appSet.state.set) : {}),
    [activeDocument, appSet.state.set],
  )
  const takeoffGuides = useMergedGuides(guideTakeoff.state)
  const [guideFocus, setGuideFocus] = useState<string | null>(null)
  const guideLink = activeDocument ? markupGuideLink(activeDocument, selected.ids) : null
  const guideLinkKey = guideLink?.entryIds.join(' ') ?? ''
  // A new selection follows the selection again (an entry opened from a row stays until then).
  const selectedKey = selected.ids.join(' ')
  const openedGuideEntry = useRef<string | null>(null)
  useEffect(() => {
    if (openedGuideEntry.current) {
      openedGuideEntry.current = null
      return
    }
    setGuideFocus(null)
  }, [selectedKey, guideLinkKey])
  const guidesPort = useMemo(
    () => ({
      guides: takeoffGuides,
      openEntry: (entryId: string) => {
        openedGuideEntry.current = entryId
        setGuideFocus(entryId)
        operations.openGuide()
      },
    }),
    [takeoffGuides, operations],
  )
  // The Levels group of the scene toolbar reads the index of the project's PDFs, or of a project's
  // sheets (the store has a project).
  const levelsInProject =
    !!activeId &&
    (!!activeStore?.query.scope ||
      !!appSet.state.set?.members.some((member) => member.documentId === activeId))
  // Live overlays: the index is read while they are on, once the Overlay menu was opened, and while
  // Overlay Pages is open (its default alignment is the grid fit, LG9).
  const liveOverlayState = useLiveOverlayState()
  // The overlays' color pair.
  const overlayPair = usePreference('pdfMarkup.overlayColors', 'pdf')
  const pdfAppearance = usePreference('general.pdfAppearance', 'pdf')
  const overlayLegendOn = usePreference('pdfMarkup.overlayLegend', 'pdf')
  const { inspectHold, indexData, indexControls } = useIndexInspectHold({
    tool,
    setTool,
    setOneOff,
    hasActiveDocument,
    boardShown,
    noSheets,
    modifySession: modifyState.session,
    toolHost,
    regionReview,
    roomReview,
    takeoffReview,
    levelsInProject,
    liveOverlayState,
    overlayRows,
    drawingIndexOpen,
    showDrawingIndex,
    showModelOnSheet,
    activeId,
    sheetStores,
    library,
    appSet,
    activePresentation,
    pageStore,
    activePresentationId,
    get inspectState() {
      return inspectState
    },
    get inspections() {
      return inspections
    },
  })
  const { levelAspects, levelCenter, levelIndexes } = useLevelInputs({
    activeStack,
    activePresentation,
    activeDocument,
    latestDocument,
    indexData,
    activeId,
    sheetStores,
  })
  const {
    inspectState,
    inspectLength,
    inspectArea,
    inspections,
    inspectHover,
    readInspectLevels,
    inspectAction,
    setInspectAction,
    openInspectEvidence,
    inspectTakeoff,
    runInspectAction,
    hideSimilarState,
    hideSimilar,
    hideSimilarCardOffset,
    setHideSimilarCardOffset,
    openHideSimilar,
  } = useInspect({
    toolHost,
    units: frame.units,
    activePresentationId,
    activeId,
    activeDocument,
    activeStore,
    activeView,
    inspectHold,
    openPageOf,
    sheetStores,
    levelIndexes,
    indexData,
    indexControls,
    indexService,
    links,
    onOpenDesign,
    openConditionDialog,
    visualSearch,
    refused,
    currentPageId,
    pageStore,
    hiddenDrawing,
    startTool,
  })
  const {
    levels,
    indexSheetLinks,
    indexItemDocuments,
    activeViewDocuments,
    regionIndexes,
    regionIndex,
    regionReviewProposals,
    regionEdgeRules,
    edgeRulesKey,
    reviewEdgesPageId,
    fillEdgePage,
    pageIndexOverlays,
  } = useIndexOverlays({
    indexData,
    levelsInProject,
    levelIndexes,
    activeId,
    activePresentationId,
    pageStore,
    activePresentation,
    liveOverlayState,
    activeStore,
    levelCenter,
    levelAspects,
    currentPageNow,
    activeLayout,
    activeStack,
    links,
    stitchNarrow,
    showDrawingIndex,
    activeDocument,
    activeQuery,
    activePages,
    regionReview,
    snapRulesOf,
    currentPageId,
    toolHost,
    roomReview,
    copyReview,
    takeoffReview,
    get regionPageOf() {
      return regionPageOf
    },
  })
  const modelOverlay = useModelOverlay({
    enabled: showModelOnSheet,
    documentId: activeId,
    store: activeStore,
    set: indexData.set,
    library,
  })
  useEffect(() => {
    if (showModelOnSheet && modelOverlay.note) toast.info(modelOverlay.note)
  }, [showModelOnSheet, modelOverlay.note])
  const { liveOverlay, liveOverlayPane } = useIndexLiveOverlay({
    levels,
    liveOverlayState,
    levelIndexes,
    indexData,
    activeId,
    currentPageId,
    activeStore,
    library,
    assets,
    sheetStores,
    session,
    overlayPair,
  })
  // Revisions, changes and versions: the revision overlay, the Changes toggle and rows, the sheets
  // tab's status notes, Rev ▾ and the Versions view's toolbar.
  const projectRevisions = useProjectRevisions(runtime, {
    sheetStores,
    session,
    activeId,
    activeStore,
    activeProjectTab,
    pageStore,
    activePresentationId,
    currentPageNow,
    activeController,
    get goToPage() {
      return goToPage
    },
    versionView,
    setVersionView,
    versionSource,
    liveOverlay,
    liveOverlayState,
    overlayPair,
    projectChanges,
    projectCompareLayerOf,
    setShowChanges,
    activeLayout,
    activeFolds,
    tileWindow,
    projectIssues,
  })
  pdfResultsOf(runtime).publish('projectRevisions', projectRevisions)
  const {
    revisionOverlayState,
    revisionOverlay,
    stepProjectChange,
    changeStepReason,
    changesToggleForPage,
    revisionProject,
    versionOnTab,
    revisionInIssuedSet,
    revisionToggleForPage,
    checkRevisionLinksOfView,
    revisionMenuForPage,
  } = projectRevisions
  // Stitch view (`usePdfStitch`).
  const stitch = usePdfStitch(runtime, {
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
  })
  pdfResultsOf(runtime).publish('stitch', stitch)
  const { activeStitch, stitchToggle } = stitch
  // The Levels group with the Overlay menu in its slot, after Aspect, Rev ▾ before it, and Stitch
  // after it. Stable forwarding callbacks let the page-local controls read the latest project and
  // actions.
  const pageRevisionHandlers = useLatestHandlers({
    toggle: revisionToggleForPage,
    changes: changesToggleForPage,
    menu: revisionMenuForPage,
  })
  const levelsGroup = useMemo(
    () => ({
      ...levels.group,
      before: (
        <PageCurrent store={pageStore} presentationId={activePresentationId}>
          {(pageId) => (
            <RevisionOverlayButton
              model={pageRevisionHandlers.toggle(pageId)}
              changes={pageRevisionHandlers.changes(pageId)}
              onCheckLinks={checkRevisionLinksOfView}
            />
          )}
        </PageCurrent>
      ),
      overlay: (
        <PageCurrent store={pageStore} presentationId={activePresentationId} cameraRest>
          {(pageId) => (
            <OverlayMenu
              model={(() => {
                const menu = liveOverlay.forPage(pageId, levels.focusNow()).menu
                return activeStitch ? { ...menu, reason: STITCH_OVERLAY_REASON } : menu
              })()}
              otherViews={levels.otherViewsFor(pageId)}
              revisions={pageRevisionHandlers.menu(pageId)}
            />
          )}
        </PageCurrent>
      ),
      stitch: stitchToggle,
    }),
    [
      levels.group,
      levels.otherViews,
      liveOverlay,
      activeStitch,
      pageStore,
      activePresentationId,
      pageRevisionHandlers,
      activeId,
      revisionProject,
      revisionOverlayState,
      revisionOverlay.model,
      versionOnTab,
      revisionInIssuedSet,
      projectChanges,
      compareResults,
      compareLayerInclude,
      showChanges,
      stitchToggle,
    ],
  )
  const {
    openScheduleTakeoff,
    planTakeoffCategoriesFor,
    applyTakeoffCategories,
    showIndexPlace,
    selectIndexItem,
    selectedIndexId,
    indexJob,
    autoSetupEnvironment,
    autoSetup,
    applyAutoSetup,
    applyVisualSearchChanges,
    openAutoSetupDialog,
  } = useIndexTakeoff({
    indexService,
    sheetStores,
    indexData,
    indexSheetLinks,
    runFor,
    activeId,
    activeDocument,
    get goToPage() {
      return runtime.commands.goToPage
    },
    showPlace,
    roomReview,
    takeoffReview,
    copyReview,
    regionReview,
    setIndexTab,
    setIndexSelection,
    indexItemDocuments,
    drawingIndexOpen,
    operations,
    indexSelection,
    library,
    session,
    sheetFiles,
    detectScales,
    setBatchLinkOpen,
    startHostedTool,
    labelRegionTool,
  })
  const {
    showReview,
    regionPageIds,
    detectRegions,
    acceptRegions,
    rejectRegionProposals,
    regionPageOf,
    facePageData,
  } = useRegionReviewCommands({
    runtime,
    regionReview,
    roomReview,
    activeId,
    activeStore,
    activeView,
    selectedPagesNow,
    currentPageNow,
    indexControls,
    indexService,
    indexData,
    sheetStores,
    runFor,
    selection,
    get goToPage() {
      return runtime.commands.goToPage
    },
    confirm,
    regionEdgeRules,
    regionReviewProposals,
    regionIndex,
  })
  pdfResultsOf(runtime).publish('indexTakeoff', { showReview, regionPageOf, facePageData })
  const fillSource = useFillAreaSource({
    // The Paint bucket reads the same pages and maps.
    ready: () => {
      if (toolHost.toolId === PDF_FILL_AREA_TOOL_ID || toolHost.toolId === PDF_PAINT_BUCKET_TOOL_ID)
        toolHost.send(typed(FILL_READY_FIELD, true))
    },
    load: async (documentId, pageId) => {
      const data = await facePageData(documentId, pageId)
      if (!data) return null
      const { tables: _tables, ...rest } = data
      return { ...rest, views: data.views.map((view) => ({ boxMm: view.boxMm })) }
    },
    // What the tab hides of its sheets is no edge for Fill area and the Paint bucket.
    hidden: hiddenDrawing.edgesHidden,
  })
  /** `FA`: Fill area, on the selected Area when one is selected (F11), with the active condition. */
  const startFillArea = () => {
    const document = activeId ? activeView() : undefined
    if (!document) return
    const picked = selectedMarkupList()
    const area = picked.length === 1 && picked[0].kind === 'measure-area' ? picked[0] : null
    if (area?.locked) return void toast.error(FILL_LOCKED_MESSAGE)
    const documentId = document.documentId
    const fill = createPdfFillAreaTool({
      conditionId: activeConditionId,
      markupId: area?.id ?? null,
      source: fillSource,
      // Not an edge from Fill area's Edges overlay (S9).
      notAnEdge: (pageId, segment, read) =>
        void notAnEdgeRef.current(documentId, pageId, segment, read),
    })
    startHostedTool(fill)
  }
  const { runRoomDetection, roomStrip } = useRoomDetection({
    activeId,
    activeDocument,
    sheetStores,
    indexService,
    indexControls,
    roomReview,
    showReview,
    facePageData,
    runFor,
    get goToPage() {
      return runtime.commands.goToPage
    },
    chooseScale,
    startFillArea,
  })
  const { indexPagePoint, notAnEdgeRef, notAnEdgeAt, edgesShownOn, edgeChipView, regionStrip } =
    useRegionPick({
      activeId,
      activeDocument,
      activeStore,
      activeView,
      sheetStores,
      indexData,
      indexControls,
      regionReview,
      regionPageOf,
      detectRegions,
      acceptRegions,
      rejectRegionProposals,
      regionIndex,
      regionIndexes,
      regionReviewProposals,
      edgeRulesKey,
      reviewEdgesPageId,
      fillEdgePage,
      hiddenDrawing,
      levels,
      runFor,
      confirm,
      get goToPage() {
        return runtime.commands.goToPage
      },
      toolHost,
      fillSource,
      activePresentationId,
    })
  const {
    copyTakeoffTo,
    runCopyTakeoff,
    reviewPastedToLevels,
    copyReviewStrip,
    takeoffReviewStrip,
  } = useCopyTakeoff({
    activeId,
    activeDocument,
    sheetStores,
    indexService,
    indexData,
    indexSheetLinks,
    levels,
    runFor,
    copyReview,
    takeoffReview,
    selection,
    get goToPage() {
      return runtime.commands.goToPage
    },
    setCopyTakeoffRequest,
  })
  const selectedLinkReason =
    selectedMarkups.length !== 1 || selectedMarkups[0].kind !== 'link'
      ? 'Select one link first'
      : selectedMarkups[0].locked
        ? LOCKED_MARKUP_MESSAGE
        : null

  /** What the running markup modify tool's keyed fields run (its bar and its keys). */
  const modifyModeHandlers = modifyModeHandlersFor(modifyStore)
  /**
   * The keyed fields of the visible bar, which the switch keys (`BAR_SWITCH_KEYS`) and mode keys
   * (`BAR_MODE_KEYS`) click: a hosted tool's row (a sketch session's modify tools, Combine) through
   * its typed input, else the running markup modify tool's (`pdfModifyModeRow`). Under the rich
   * text bar (an editor open) the keys do nothing: that is read when a key runs
   * (`activeRichTextEditor`), so opening an editor does not render the app.
   */
  const hostedKeyFields = toolHost.statusRow ? (toolHost.statusRow.row?.fields ?? []) : null
  const emitHostedKeyField = (field: PdfToolStatusField, value: string | boolean) =>
    toolHost.send(typed('field' in field ? field.field : null, value))
  const modifyKeyRow =
    !hostedKeyFields && modifyState.session && modifyModeHandlers
      ? pdfModifyModeRow(modifyState.session, modifyModeHandlers)
      : null
  const shownBarSwitches = hostedKeyFields
    ? fieldBarSwitches(hostedKeyFields)
    : fieldBarSwitches(modifyKeyRow?.fields)
  const shownBarModes = hostedKeyFields ? barModes(hostedKeyFields) : barModes(modifyKeyRow?.fields)

  // Note popups open and closed: the current page's and the document's.
  const activeMarkups = activeDocument?.records.markups ?? null
  const notePopupState = useMemo(
    () =>
      activeMarkups
        ? {
            page: currentPageId
              ? popupCounts(activeMarkups, { kind: 'page', pageId: currentPageId })
              : { open: 0, closed: 0 },
            all: popupCounts(activeMarkups, { kind: 'all' }),
          }
        : undefined,
    [activeMarkups, currentPageId],
  )
  const actionState = pdfActionStateOf({
    onOpenDesign,
    onSwitchToDesign,
    session,
    documentFiles,
    gettingStarted,
    workspace,
    frame,
    checklistSectionOpen,
    toolChestShown,
    navigatorOnPage,
    pageRailOn,
    sheetBarOn,
    rulersOn,
    guideLinePrefs,
    selectionOptions,
    selectMultiple,
    showChanges,
    headerFootersHidden,
    valuesHiddenIn,
    linksShownIn,
    notePopupsHiddenIn,
    commentsOpenIn,
    linkPreviewsOn,
    crosshairsOn,
    colorByOf,
    patternByOf,
    edgeTagsShownIn,
    revealOf,
    activeId,
    activeBoardId,
    documentFile,
    recentDocuments,
    activePresentationId,
    activePresentation,
    boardShown,
    pdfSearchActive,
    navigatorSectionOpen,
    selected,
    modifyState,
    modifyStatus,
    activeStore,
    activeDocument,
    canMoveToOrganization,
    takeoffTile,
    templateBooks,
    currentPageId,
    hiddenDrawing,
    activeFormFields,
    sketchRuns,
    sketchTool,
    sketchFolds,
    sketchArrows,
    menuSketch,
    toolSteps,
    sessionHistory,
    sketchSteps,
    runningVariant,
    textSelectionChars,
    shownTool,
    selectedMarkups,
    dimensionReasons,
    guideLinesOffered,
    selectedGuides,
    editSketchReason,
    createSimilarReason,
    continueCountReason,
    turnAllReason,
    simplifyReason,
    lineCommandReasons,
    combineReasons,
    editTextReason,
    fitBoxToTextReason,
    addNoteReason,
    removeNoteReason,
    addLeaderReason,
    deleteLeaderReason,
    nodeReasons,
    resetToTypeReason,
    selectionLocked,
    resetLabelPositionReason,
    arrangeReasons,
    alignReasons,
    convertTargetList,
    duplicateTargetList,
    convertReason,
    painter,
    formRuns,
    formState,
    formTabOrderShown,
    editFormReason,
    contextFormWidget,
    editGroupState,
    groupReason,
    ungroupReason,
    editGroupReason,
    recentImages,
    imageReasons,
    hideIsolateState,
    revealedSelection,
    takenOffWithObjects,
    hideTakenOffOn,
    selectedCountPoints,
    pages,
    pageIndex,
    fileReasons,
    fileHidden,
    viewSync,
    activeProjectStore,
    links,
    appSet,
    goToSheet,
    boards,
    canShowLeft,
    leftOpen,
    canShowRight,
    rightOpen,
    visualSearch,
    drawingIndexOpen,
    showDrawingIndex,
    showModelOnSheet,
    guideOpen,
    liveOverlayState,
    pdfAppearance,
    overlayLegendOn,
    levels,
    liveOverlayPane,
    revisionOverlay,
    changeStepReason,
    selectedLinkReason,
    shownBarSwitches,
    shownBarModes,
    notePopupState,
    hasPreviousVersion,
    CAMERA_OFFERED,
  })
  pdfResultsOf(runtime).publish('pdfActionState', actionState)

  // Navigation and the camera (`usePdfNavigation`): `goToPage` and its kin are bound on the command
  // port here; code above calls `runtime.commands.goToPage`.
  const navigation = usePdfNavigation(runtime, {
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
    openConditionDialog,
  })
  pdfResultsOf(runtime).publish('navigation', navigation)
  const {
    activeBoard,
    zoomTo,
    goToPage,
    conditionLocateStep,
    focusFirstConditionRow,
    locateConditionPage,
    goToZoneById,
    selectZonesOf,
    showOnlySheetsOf,
    isolateZoneById,
    drawZoneFrom,
    endConditionLocate,
    goToListMarkup,
    fieldSourceActions,
    setPageMode,
  } = navigation

  // OP27, OP28: the table of a Rows field runs its commands here, and a paste's toast has Undo.
  // CA7: a project's Sheets tab knows its project; a member PDF on its own tab is listed in the set.
  const fieldRowsProjectId =
    activeProjectId ??
    (appSet.state.set?.members.some((member) => member.documentId === activeId)
      ? appSet.state.set.documentId
      : null)
  const fieldRowsHostLatest = useRef({
    run: runCommand,
    activeId,
    projectId: fieldRowsProjectId,
  })
  fieldRowsHostLatest.current = { run: runCommand, activeId, projectId: fieldRowsProjectId }
  const fieldRowsHost = useMemo<PdfFieldRowsHost>(
    () => ({
      run: (mutation) => fieldRowsHostLatest.current.run(mutation),
      undo: () => {
        const id = fieldRowsHostLatest.current.activeId
        if (id) sheetStores.undo(id)
      },
      projectId: () => fieldRowsHostLatest.current.projectId,
    }),
    [sheetStores],
  )

  // ── Paste, Copy and Cut with Base Point and Paste Special ───────────────────
  const pasteResult = usePaste(runtime, {
    session,
    sheetStores,
    activeId,
    activePresentationId,
    activePresentation,
    activeDocument,
    activeStore,
    activeProjectTab,
    activeView,
    levels,
    tileWindow,
    pageOperations,
    editInput,
    currentPageNow,
    selectedPagesNow,
    selectedMarkupList,
    startTool,
    setClipboardVersion,
    goToPage,
    reviewPastedToLevels,
    get pagesBrowserSourceOf() {
      return pagesBrowserSourceOf
    },
    placeImageFiles,
    openMarkupText,
    setPasteSheets,
    setPasteLevelsTargets,
    setPasteSpecialMenu,
    clientPointer,
    pasteAltHeld,
  })
  pdfResultsOf(runtime).publish('selectionEditingPaste', pasteResult)
  const {
    pasteFrom,
    pasteFromMenu,
    clipboardViewOf,
    startClipboardBasePoint,
    pasteViewsContext,
    pasteSpecialRows,
    openPasteSpecial,
    choosePasteSpecial,
  } = pasteResult

  const pdfActions = usePdfActions(runtime, {
    runtimeDeps: {
      session,
      files,
      documentFiles,
      workspace,
      operations,
      frame,
      updateFrame,
      confirm,
      setLibraryOpen,
      setPageFieldOpen,
      sidebarSections,
      navigatorOnPage,
      pageRailOn,
      rulersOn,
      guideLinePrefs,
      selectionOptions,
      setSelectMultiple,
      stitchSeam,
      sheetStores,
      setTool,
      setStatusesOpen,
      setBatchLinkOpen,
      setAddToProjectOpen,
      setOverlayRows,
      setSlipSheetOpen,
      setCompareRequest,
      compareOptions,
      showChanges,
      setShowChanges,
      setTextEditing,
      setClipboardVersion,
      pointer,
      contextPoint,
      contextLeader,
      contextNode,
      setScalesOpen,
      setHeaderFootersOpen,
      setHeaderFootersHidden,
      setTypesDialog,
      setSignaturesDialog,
      setZoneSetsOpen,
      setValuesHiddenIn,
      setLinksShownIn,
      setNotePopupsHiddenIn,
      commentsOpenIn,
      setCommentsOpen,
      linkPreviewsOn,
      crosshairsOn,
      colorActiveTabBy,
      patternActiveTabBy,
      countPoints,
      setCountPoints,
      setEdgeTagsShownIn,
      setConditionReuse,
      lockedIdsOf,
      concealedIds,
      activeId,
      activeBoardId,
      documentFile,
      recentDocuments,
      activePresentationId,
      activePresentation,
      navigatorSectionId,
      navigatorSectionOpen,
      selection,
      activeDocument,
      setMoveToOrganizationOpen,
      hiddenLayerIds,
      activeController,
      shownProjectId,
      takeoffTile,
      templateBooks,
      openConditionDialog,
      openPdfSample,
      runFileCommand,
      currentPageNow,
      hiddenDrawing,
      runFor,
      runCommand,
      comparePreviousVersion,
      documentSource,
      routeAlignPages,
      removeCompareResults,
      pageOperations,
      endTool,
      tileWindow,
      toolHost,
      sketchRuns,
      toolSteps,
      sessionHistory,
      sketchHistory,
      selectTextState,
      textSelectionChars,
      copyTextSelection,
      selectAllText,
      markupTextSelection,
      openFind,
      searchTextSelection,
      noteTextSelection,
      calloutTextSelection,
      replaceTextSelection,
      modifyHost,
      editInput,
      refused,
      formDataMember,
      formDataSetMembers,
      importFormData,
      startTool,
      startHostedTool,
      startMarkupTool,
      selectedMarkupList,
      selectedMarkups,
      guideLinesOffered,
      selectedGuides,
      sketchPiece,
      noteTarget,
      addNoteReason,
      removeNoteReason,
      nodeSettings,
      convertSettings,
      startFormatPainter,
      editSketch,
      formRuns,
      formState,
      runFormDetect,
      startFormSession,
      formWiring,
      contextFormWidget,
      sendFormSwitch,
      setNotePopupsIn,
      editText,
      continueCount,
      dimensionString,
      turnAll,
      splitCountItems,
      moveCountItems,
      splitCountByMark,
      joinCounts,
      resetItemValues,
      createSimilar,
      openTypes,
      pickImages,
      openSnapshotColors,
      setRecentImagesOpen,
      copySelectionAsImage,
      pickStampFile,
      runImageCommand,
      snapshotTool,
      labelRegionTool,
      startSignature,
      chest,
      chestAddSelection,
      chestReport,
      runHideIsolate,
      toggleRevealHidden,
      showHiddenSelection,
      resetHideIsolate,
      isolateZone,
      isolateWindowTool,
      toggleTakenOff,
      selectedPagesNow,
      setScaleForPages,
      copyScaleFrom,
      detectScales,
      startAddLeader,
      selectedCountPoints,
      countItemsOpen,
      activeProjectTab,
      filledTileId,
      viewSync,
      links,
      appSet,
      goToSheet,
      projectIssues,
      boards,
      canShowLeft,
      leftOpen,
      canShowRight,
      rightOpen,
      setRightOpen,
      showNavigatorSection,
      visualSearch,
      setShowDrawingIndex,
      setShowModelOnSheet,
      setDetectRoomsOpen,
      levels,
      stepProjectChange,
      checkRevisionLinksOfView,
      regionPageIds,
      detectRegions,
      startFillArea,
      copyTakeoffTo,
      hostedKeyFields,
      emitHostedKeyField,
      modifyKeyRow,
      activeBoard,
      zoomTo,
      goToPage,
      focusFirstConditionRow,
      setPageMode,
      switchToDesign,
      pasteFromMenu,
      clipboardViewOf,
      startClipboardBasePoint,
      pasteViewsContext,
      openPasteSpecial,
      choosePasteSpecial,
    },
    actionState,
    keyedDefinitions,
    pageStore,
    viewOnly,
    editRefusal,
    activePresentationId,
    activeBoardId,
    currentPageNow,
    hiddenDrawing,
    noticeUndo,
    toolHost,
    sketchRuns,
    pages,
    appSet,
    levels,
    activeMarkups,
    hasPreviousVersion,
    // `startTool`'s reviewer reason, as it computes it (the `reviewer` gate, start-tool surface).
    reviewerReason: () => {
      const reviewerProject = activeId ? sheetStores.projectIdOf(activeId) : null
      return (
        (activeId && session?.reviewer(activeId)) ||
        (reviewerProject
          ? cloudReviewerReason(cloudDocuments?.status(reviewerProject) ?? null, true)
          : null)
      )
    },
    SKETCH_POINTS_PREVIEW_OF,
  })
  pdfResultsOf(runtime).publish('pdfActions', pdfActions)
  const {
    actionRuntime,
    actions,
    toolbarItems,
    liveNavigationLatest,
    liveNavigationSources,
    toggleLeft,
    toggleRight,
  } = pdfActions
  // The ribbon (`ribbon-tabs.ts`): the old tool row's docks on its tab row, the contextual tabs
  // while Edit form or a sketch session runs, lent through `AppFrame`.
  const ribbonDocks = useMemo(
    () => ({
      start: (
        <PdfPanelToggle
          side="left"
          open={leftOpen}
          disabledReason={canShowLeft ? undefined : 'Open a PDF first'}
          onToggle={toggleLeft}
        />
      ),
      end: (
        <PdfPanelToggle
          side="right"
          open={rightOpen}
          disabledReason={canShowRight ? undefined : 'Open a PDF first'}
          onToggle={toggleRight}
        />
      ),
    }),
    [leftOpen, rightOpen, canShowLeft, canShowRight, toggleLeft, toggleRight],
  )
  const { ribbon } = usePdfRibbon({
    fillRuns,
    pdfAppearance,
    actionState,
    actions,
    toolbarItems,
    ribbonDocks,
    PDF_CANVAS,
  })
  const toolbarSnap = useMemo(
    () => ({
      settings: snapSettings,
      onChange: setSnapSettings,
      tool: drawingToolRuns ? ('sketch' as const) : null,
      gesture: pdfGestureSnapSettings(snapSettings, held),
      modifiers: {
        ortho: drawingToolRuns && held.shift,
        suspend: drawingToolRuns && held.alt,
      },
      defaultAngle: SNAP_TOOL_DEFAULTS.sketch.angle,
      disabled: !hasActiveDocument,
      ...PDF_SNAP_TOOLBAR_OPTIONS,
      switches: [
        ...pdfLineworkSnapSwitches(lineworkSnapOptions, setLineworkSnapOptions),
        pdfGuideLineSnapSwitch(guideLineSnap, setGuideLineSnap),
      ],
      choices: pdfLineworkSnapChoices(lineworkSnapOptions, setLineworkSnapOptions),
    }),
    [
      guideLineSnap,
      setGuideLineSnap,
      snapSettings,
      setSnapSettings,
      drawingToolRuns,
      held,
      hasActiveDocument,
      lineworkSnapOptions,
      setLineworkSnapOptions,
    ],
  )
  // Getting started's step buttons run the resolved action; agents run the agent-safe actions.
  const { runGettingStartedAction } = usePdfGettingStartedActions({
    actions,
  })
  // The selection bar: last in the action bar, its commands PDF actions. Inside Edit group it is
  // the selected members' bar, shown in the Edit group bar. While the Select text tool runs it is
  // that tool's bar (`text`), with or without a selection.
  const selectionBarResult = useSelectionBar(runtime, {
    activeDocument,
    activeId,
    selected,
    selection,
    sheetStores,
    runCommand,
    setTextStyleVersion,
    editInput,
    editGroupState,
    selectedEdges,
    countItemsOpen,
    selectedCountPoints,
    selectTextState,
    textMarkupStyle,
    textSelectionChars,
    actionState,
    actionRuntime,
    alignReasons,
    combineKeepers,
    keyedDefinitions,
    simplifyPlan,
    dimensionDocument,
  })
  pdfResultsOf(runtime).publish('selectionEditingSelectionBar', selectionBarResult)
  // Delete selected runs the Delete action, refused as it is.
  const deleteDefinition = keyedDefinitions.find((definition) => definition.id === 'delete')
  const deleteReason = deleteDefinition?.disabledReason?.(actionState) ?? null
  const deleteCapability = deleteReason
    ? { allowed: false, reason: deleteReason }
    : { allowed: true }
  const selectionBarActions = pdfSelectionBarActions({
    keyedDefinitions,
    sheetStores,
    activeId,
    toolHost,
    runningVariant,
    editInput,
    refused,
    dimensionDocument,
    simplifyPlan,
    combineKeepers,
    alignReasons,
    actionState,
    actionRuntime,
    TEXT_BAR_LABELS,
  })
  pdfResultsOf(runtime).publish('pdfSelectionBarActions', selectionBarActions)

  // ── The context menu (PDF context menu plan) ────────────────────────────────────────────────
  // The menu bar's actions: Paste lands at the point of the right-click, and an action the
  // selection's lock refuses names the lock as the menu's other refused entries do. A link
  // right-clicked without selecting it: its three entries act on it alone.
  const {
    markupsContextTarget,
    contextTarget,
    contextActions,
    paneContextActions,
    contextChoice,
    contextCondition,
    contextCategories,
    contextHole,
    contextEdgeTags,
    contextSelect,
    contextPageEntries,
  } = pdfContextMenuParts({
    updateFrame,
    sidebarSections,
    sheetStores,
    sheetQueryOf,
    setVersionView,
    contextPoint,
    contextPageId,
    contextLinkId,
    contextLeader,
    contextNode,
    setPageReveal,
    setZoneSetsOpen,
    setZoneSetsAt,
    openCategoriesAt,
    setEdgePicks,
    setPinnedNote,
    activeId,
    activePresentation,
    selection,
    selected,
    activeStore,
    activeDocument,
    currentPageNow,
    hiddenDrawing,
    runCommand,
    countFromLegend,
    noteProjectId,
    pageOperations,
    tileWindow,
    refused,
    selectedMarkupList,
    selectedMarkups,
    leaderMarkup,
    nodeMarkup,
    selectionLocked,
    setNotePopupsIn,
    selectedCountPoints,
    selectedHoles,
    selectedEdges,
    links,
    goToPage,
    pasteFromMenu,
    actions,
    NOTE_PAGE_ACTIONS,
    LOCK_REFUSALS,
  })
  pdfResultsOf(runtime).publish('pdfContextMenu', {
    markupsContextTarget,
    contextTarget,
    contextActions,
    paneContextActions,
    contextChoice,
    contextCondition,
    contextCategories,
    contextHole,
    contextEdgeTags,
    contextSelect,
    contextPageEntries,
  })
  // The menu's entries read the selection's fields and conditions: built when it opens, not with
  // each render of the app (`PdfContextMenu`).
  const contextMenu = (list: boolean) => (
    <PdfContextMenu
      target={list ? markupsContextTarget : contextTarget}
      entries={() => (
        <PdfContextMenuEntries
          actions={list ? contextActions : paneContextActions}
          target={list ? markupsContextTarget : contextTarget}
          // The command line at the right-click on a page (not in the Markups List).
          onCommandLine={list ? undefined : commandLine.openFromContextMenu}
          {...(!list && activeId && contextPageId && edgesShownOn(contextPageId)
            ? {
                // Not an edge (S9) on the line under the right-click, with the Edges overlay on.
                notAnEdge: () => {
                  const at = contextPoint.current
                  if (at && activeId)
                    void notAnEdgeAt(activeId, at.pageId, at.point, NOT_AN_EDGE_CONTEXT_MM)
                },
              }
            : {})}
          {...(list && contextRowId
            ? {
                goTo: () => {
                  if (activeId) goToListMarkup(activeId, contextRowId)
                },
              }
            : {})}
          status={
            activeDocument
              ? contextChoice(activeDocument.markupStatuses, 'statusId', {
                  label: 'Markup statuses',
                  run: () => setStatusesOpen(true),
                })
              : undefined
          }
          layer={activeDocument ? contextChoice(activeDocument.layers, 'layerId') : undefined}
          condition={activeDocument ? contextCondition(activeDocument) : undefined}
          categories={activeDocument ? contextCategories(activeDocument) : undefined}
          hole={activeDocument && !list ? contextHole(activeDocument) : undefined}
          edgeTags={activeDocument && !list ? contextEdgeTags(activeDocument) : undefined}
          select={activeDocument ? contextSelect(activeDocument) : undefined}
          page={list ? [] : contextPageEntries()}
          // Paste Special ▸: Place at cursor is the clicked point.
          {...(list
            ? {}
            : {
                pasteSpecial: {
                  rows: pasteSpecialRows(0),
                  onChoose: (choice: RowListChoiceMade) =>
                    choosePasteSpecial(choice, contextPoint.current),
                },
              })}
        />
      )}
    />
  )

  const { latest, sketchCommand } = usePdfKeyLatest({
    setSelectedRegionId,
    selected,
    runCommand,
    toolHost,
    sketchRuns,
    sessionHistory,
    refused,
    selectedRegion,
    actionState,
    actionRuntime,
  })
  // ⌘/Ctrl V, ⇧⌘/Ctrl V and ⌥⌘/Ctrl V through the `paste` event.
  const pasteEventsResult = usePasteEvents(runtime, {
    actionState,
    formWiring,
    pointer,
    pasteSpecialPressed,
    pastePaperSizePressed,
    openPasteSpecial,
    pasteFrom,
    shown,
    clientPointer,
    pasteAltHeld,
  })
  pdfResultsOf(runtime).publish('selectionEditingPasteEvents', pasteEventsResult)
  const pdfKeyboard = usePdfKeyboard(runtime, {
    setPaletteOpen,
    pasteSpecialPressed,
    pastePaperSizePressed,
    modifyState,
    tileWindow,
    toolHost,
    resetPdfLetters,
    painter,
    actionState,
    conditionLocateStep,
    liveNavigationLatest,
    liveNavigationSources,
    latest,
    PDF_PAGE_VIEW_SELECTOR,
    PASTE_SPECIAL_EVENT_WAIT_MS,
  })
  pdfResultsOf(runtime).publish('pdfKeyboard', pdfKeyboard)
  const { commandLine } = pdfKeyboard

  /**
   * The Markups List (M6) of the followed document: the selection of the pages tab markup editing
   * works in, both ways; a plain row click goes to the markup's page, centered.
   */
  const markupsList = (document: PdfDocument) => {
    const documentId = document.documentId
    const store = activePresentationId && activeId === documentId ? selection : null
    return (
      <MarkupsListPanel
        document={document}
        query={sheetQueryOf(document)}
        cascades={sheetStores.storeFor(documentId)!.cascades}
        selectedIds={store ? selected.ids : []}
        sessionMarkupId={sessionMarkupId}
        run={runFor(documentId)}
        onSelect={(ids, modifier) => store?.select(ids, modifier)}
        onGoTo={(markupId, show) => goToListMarkup(documentId, markupId, show)}
        onDelete={(ids) => refused(runFor(documentId)(deleteMarkupsMutation(ids)))}
        // As the keys on the page, a session's own first: the document's history under a session
        // can take away the markup it edits.
        onUndo={() => {
          if (!(documentId === activeId && sketchCommand?.('undo'))) sheetStores.undo(documentId)
        }}
        onRedo={() => {
          if (!(documentId === activeId && sketchCommand?.('redo'))) sheetStores.redo(documentId)
        }}
        onContextRow={(markupId) => {
          // The row click's rule: a row of the selection keeps it, another row is selected alone.
          if (store && !store.has(markupId)) store.select([markupId])
          contextPoint.current = null
          setContextRowId(markupId)
        }}
        onMessage={(message) => toast.error(message)}
        onOpenNote={(markupId) => {
          // A formatted note's Comments cell: the note in the Inspector.
          if (store && !(store.has(markupId) && selected.ids.length === 1)) store.select([markupId])
          updateFrame({ rightOpen: true })
        }}
        set={setList.listSet}
        {...(offShapePoints && documentId === activeId ? { offShapePoints } : {})}
        selectedCountPoints={
          store && countPoints && selectedCountPoints
            ? { markupId: countPoints.markupId, indexes: selectedCountPoints }
            : null
        }
        onSelectCountPoint={(markupId, index, toggle) => {
          // A point row: its count alone with that point, as a grip click.
          const markup = document.records.markups.find((item) => item.id === markupId)
          if (!store || markup?.kind !== 'measure-count') return
          const point = markup.geometry.points[index]
          if (!point) return
          if (!store.has(markupId) || selected.ids.length !== 1) store.select([markupId])
          setCountPoints((current) => {
            const kept = toggle && current?.markupId === markupId ? current.indexes : []
            const indexes = kept.includes(index)
              ? kept.filter((i) => i !== index)
              : [...kept, index]
            return { markupId, indexes }
          })
          goToPage(markup.pageId, point, 'centre')
        }}
      />
    )
  }

  // Push buttons in fill (form authoring FA28, `FA-k`): Reset form is Document › Reset form, Print
  // the Export dialog (the app has no print path of its own), Open link the links' URL handling.
  const formButtons: Omit<PdfFormButtonRunner, 'goToPage'> = {
    resetForm: () => actionRuntime.document.resetForm?.(),
    print: () => setExportOpen(true),
    openUrl: openLinkUrl,
    refused: (message) => toast.error(message),
  }
  /** `goToPage` in a tile's own pane (the active tile's also widens a filter hiding the page). */
  const goToPageIn = goToPageInOf({ activePresentationId, goToPage, controllers, operations })
  /**
   * What the pages browser reads of a presentation, active or not: the left panel's and every
   * tile's sheet bar's. A page reveal goes to the one list it was asked of.
   */
  const pagesBrowserSourceOf = (presentationId: string, place: PagesBrowserPlace = 'bar') =>
    pagesBrowserSource(
      {
        presentation: (id) => pageStore.getPresentation(id),
        activePresentationId,
        activeDocumentId: activeId,
        viewOf: (id) => sheetStores.viewOf(id),
        reader: (id) => readers[id] ?? null,
        contentOf: (id) => sheetStores.pageContentOf(id),
        runFor: (id) => runFor(id),
        pageOperations: pageOperationsFor,
        scales: (id) => ({
          setScale: (pageIds) => setScaleForPages(pageIds),
          copyScaleFrom: (pageIds) => copyScaleFrom(pageIds),
          copyTakeoff: (sourcePageId, pageIds) => copyTakeoffTo(pageIds, sourcePageId),
          removeScale: (pageIds) => refused(runFor(id)(removePageScalesMutation(pageIds))),
          detectScales: (pageIds) => detectScales(pageIds),
        }),
        goToPageIn,
        projectTab: (id) => sheetStores.projectTab(id),
        capabilities: (id) => sheetStores.storeFor(id)?.capabilities,
        activeConditionId: runConditionId,
        pageReveal:
          pageReveal?.to === place
            ? {
                pageId: pageReveal.pageId,
                rename: pageReveal.rename,
                done: () => setPageReveal(null),
              }
            : null,
        browserState: pagesBrowserState,
      },
      presentationId,
    )
  const activePagesSource =
    chromeView && activePresentation ? pagesBrowserSourceOf(activePresentation.id, 'section') : null
  const { sheetBarHost } = usePdfSheetBar({
    updateFrame,
    sidebarSections,
    sheetBarHeights,
    actions,
  })
  // The tab's Hide/Isolate menu: the bottom bar's button and the frame label open this one.
  const hideIsolateMenu = hideIsolateMenuOf({
    activePresentation,
    hideIsolateSummaryNow,
    actions,
    activeHideIsolate,
    activeHiddenMasks,
    hiddenDrawing,
    activeDocument,
    setHiddenRuleRequest,
    conditionName,
    updateHideIsolate,
  })
  // The Drawing index under `memo`: its handlers kept, the page in view read when used.
  const indexPanelControls = useLatestHandlers(indexControls)
  const { indexPanelHandlers } = usePdfIndexPanelHandlers({
    activeStore,
    currentPageNow,
    levelStack,
    setShowDrawingIndex,
    setReopenScheduleTakeoff,
    takeoffReview,
    openScheduleTakeoff,
    planTakeoffCategoriesFor,
    applyTakeoffCategories,
    showIndexPlace,
  })
  const renderPresentation = (identity: WorkspaceSurfaceIdentity) => (
    <PdfTile
      identity={identity}
      session={session}
      pageStore={pageStore}
      operations={operations}
      dark={dark}
      confirm={confirm}
      selection={selection}
      selected={selected}
      takeoffTile={takeoffTile}
      withPictures={withPictures}
      markupsList={markupsList}
      contextMenu={contextMenu}
      indexData={indexData}
      indexControls={indexControls}
      indexPanelControls={indexPanelControls}
      indexPanelHandlers={indexPanelHandlers}
      activeViewDocuments={activeViewDocuments}
      indexTab={indexTab}
      setIndexTab={setIndexTab}
      indexSelection={indexSelection}
      setIndexSelection={setIndexSelection}
      showDrawingIndex={showDrawingIndex}
      reopenScheduleTakeoff={reopenScheduleTakeoff}
      setFitPick={setFitPick}
      takeoffGuides={takeoffGuides}
      guideTakeoff={guideTakeoff}
      guideLink={guideLink}
      guideFocus={guideFocus}
      setGuideFocus={setGuideFocus}
      selectMultiple={selectMultiple}
      setSelectMultiple={setSelectMultiple}
      sketchRuns={sketchRuns}
      showTakeoffObjects={showTakeoffObjects}
      setRevisionAlign={setRevisionAlign}
      openConditionDialog={openConditionDialog}
      summaryAllowances={summaryAllowances}
      hideSimilarState={hideSimilarState}
      hideSimilar={hideSimilar}
      hideSimilarCardOffset={hideSimilarCardOffset}
      setHideSimilarCardOffset={setHideSimilarCardOffset}
      inspections={inspections}
      inspectLength={inspectLength}
      inspectArea={inspectArea}
      inspectHover={inspectHover}
      readInspectLevels={readInspectLevels}
      openInspectEvidence={openInspectEvidence}
      inspectTakeoff={inspectTakeoff}
      runInspectAction={runInspectAction}
      openHideSimilar={openHideSimilar}
      inspectHold={inspectHold}
      levelIndexes={levelIndexes}
      setOneOff={setOneOff}
      setTool={setTool}
      toolHost={toolHost}
      hiddenDrawing={hiddenDrawing}
      tool={tool}
      controllerRef={controllerRef}
      activeStack={activeStack}
      drawingHost={drawingHost}
      textEdit={textEdit}
      selectTextState={selectTextState}
      held={held}
      pointSnap={pointSnap}
      countAlignment={countAlignment}
      snapContent={snapContent}
      measureToolRuns={measureToolRuns}
      fillRuns={fillRuns}
      menuSketch={menuSketch}
      sketchMenuEntries={sketchMenuEntries}
      formRuns={formRuns}
      formState={formState}
      sketchMarkupId={sketchMarkupId}
      cropMarkupId={cropMarkupId}
      focusConditionId={focusConditionId}
      paneToolCursor={paneToolCursor}
      textEditing={textEditing}
      showNavigatorSection={showNavigatorSection}
      pointer={pointer}
      contextPoint={contextPoint}
      lastHover={lastHover}
      cursorScale={cursorScale}
      setContextSketchAt={setContextSketchAt}
      setContextPageId={setContextPageId}
      setContextLinkId={setContextLinkId}
      setContextLeader={setContextLeader}
      setContextNode={setContextNode}
      setContextFormWidget={setContextFormWidget}
      selectedRegion={selectedRegion}
      setSelectedRegionId={setSelectedRegionId}
      showModelOnSheet={showModelOnSheet}
      modelOverlay={modelOverlay}
      liveOverlay={liveOverlay}
      liveOverlayPane={liveOverlayPane}
      liveOverlayState={liveOverlayState}
      overlayPair={overlayPair}
      levels={levels}
      currentPageId={currentPageId}
      activeProjectStore={activeProjectStore}
      revisionStacksOf={revisionStacksOf}
      sheetFoldsPane={sheetFoldsPane}
      visualSearch={visualSearch}
      pageIndexOverlays={pageIndexOverlays}
      selectedIndexId={selectedIndexId}
      selectIndexItem={selectIndexItem}
      indexPagePoint={indexPagePoint}
      formProposals={formProposals}
      acceptFormProposals={acceptFormProposals}
      library={library}
      formButtons={formButtons}
      hiddenOfPane={hiddenOfPane}
      hideIsolateMenu={hideIsolateMenu}
      headerFootersHidden={headerFootersHidden}
      headerFooterAuthor={headerFooterAuthor}
      selectedHoles={selectedHoles}
      selectedEdges={selectedEdges}
      edgePicks={edgePicks}
      setEdgePicks={setEdgePicks}
      edgeHover={edgeHover}
      edgeTagsShown={edgeTagsShown}
      setCountPoints={setCountPoints}
      setCountItemMode={setCountItemMode}
    />
  )

  // The action bar of the followed pages tab, drawn in its tile (`renderActions` in the body).
  const actionBar = (
    <PdfActionBarHost
      inspectTakeoff={inspectTakeoff}
      regionStrip={regionStrip}
      roomStrip={roomStrip}
      edgeChipView={edgeChipView}
      copyReviewStrip={copyReviewStrip}
      takeoffReviewStrip={takeoffReviewStrip}
      formRuns={formRuns}
      formProposals={formProposals}
      formDetectScope={formDetectScope}
      setFormDetectScope={setFormDetectScope}
      runFormDetect={runFormDetect}
      acceptFormProposals={acceptFormProposals}
      selected={selected}
      menuSketch={menuSketch}
      runCommand={runCommand}
      toolHost={toolHost}
      focusRunConditionId={focusRunConditionId}
      takeoffFocus={takeoffFocus}
      setTakeoffFocus={setTakeoffFocus}
      runMarkupTypeId={runMarkupTypeId}
      toolLabelField={toolLabelField}
      setRunLabelText={setRunLabelText}
      tool={tool}
      setRunLabelFont={setRunLabelFont}
      setToolLabelFont={setToolLabelFont}
      formWiring={formWiring}
      runToolBarCommand={runToolBarCommand}
      calibrateRuns={calibrateRuns}
      visualSearchRuns={visualSearchRuns}
      refused={refused}
      countFromLegend={countFromLegend}
      modifyStatus={modifyStatus}
      modifyState={modifyState}
      modifyStore={modifyStore}
      modifyModeHandlers={modifyModeHandlers}
      modifyHost={modifyHost}
      activePresentation={activePresentation}
    />
  )
  const status = activeId && session ? session.status(activeId) : null
  const body = (
    <PdfAppBody
      workspace={workspace}
      operations={operations}
      pageStore={pageStore}
      session={session}
      takeoffTile={takeoffTile}
      renderPresentation={renderPresentation}
      pagesBrowserSourceOf={pagesBrowserSourceOf}
      sheetBarHost={sheetBarHost}
      sheetBarHeights={sheetBarHeights}
      platform={platform}
      active={active}
      documentFiles={documentFiles}
      viewSync={viewSync}
      filledTileId={filledTileId}
      toolbarSnap={toolbarSnap}
      boardShown={boardShown}
      levelsGroup={levelsGroup}
      levels={levels}
      sceneSelectionOptions={sceneSelectionOptions}
      activeBoardId={activeBoardId}
      actionBar={actionBar}
      closingIntoProject={closingIntoProject}
      gettingStarted={gettingStarted}
      recentDocuments={recentDocuments}
      onOpenDesign={onOpenDesign}
      setLibraryOpen={setLibraryOpen}
      newPdfTemplateName={newPdfTemplateName}
      noTemplateOnce={noTemplateOnce}
      setNoTemplateOnce={setNoTemplateOnce}
    />
  )

  // The sidebar's Takeoff, Categories and Zones, each under `memo` (`usePdfSidebarSections`).
  const sidebarSectionsWiring = usePdfSidebarSections({
    activeDocument,
    runCommand,
    updateTakeoffTab,
    activateCondition,
    selection,
    locateConditionPage,
    flashObjects,
    endConditionLocate,
    setApplyTemplate,
    noteProjectId,
    setPinnedNote,
    sidebarSections,
    activePresentation,
    updateHideIsolate,
    updatePickLocks,
    updateCategoryTab,
    colorActiveTabBy,
    patternActiveTabBy,
    setStickyValue,
    openCategoriesAt,
    hideIsolateCategory,
    goToZoneById,
    selectZonesOf,
    showOnlySheetsOf,
    updateZoneScope,
    isolateZoneById,
    drawZoneFrom,
    activeStore,
    editRefusal,
    activeHideIsolate,
    pickLocksOf,
  })
  pdfResultsOf(runtime).publish('sidebarSections', sidebarSectionsWiring)

  // The bar's values are lent to the shell, whose ribbon row renders with each one that changes.
  const { barHandlers } = usePdfBarHandlers({
    onSwitchToEstimator,
    setLibraryOpen,
    activeStore,
    switchToDesign,
    leaveForEstimator,
  })

  // A continuous scroll across pages does not render the app at each boundary: the page's own
  // controls follow `pageStore`. Only the unannotated standalone viewer has all of them scoped; in a
  // project or with markups the rest (Inspector's Page, note counts, previous version) catch up in
  // one render when the view rests. A tool, a selection, an overlay or an open menu reads the page
  // while it moves, so each still renders at once.
  quietPageChangeRef.current = (presentationId, currentWorkspace) => {
    const quiet =
      presentationId === activePresentationId &&
      workspaceAllowsQuietPage(currentWorkspace, presentationId, activeId) &&
      !!activeLayout &&
      !isPagedMode(activeLayout.arrangement.mode) &&
      !levels.jumpedTo &&
      !drawingIndexOpen &&
      !showDrawingIndex &&
      !activeStitch &&
      !liveOverlay.on &&
      !liveOverlayState.wanted &&
      !revisionOverlayState &&
      !toolHost.toolId &&
      !modifyState.session &&
      selected.ids.length === 0 &&
      hiddenDrawing.entries.length === 0 &&
      !pendingLinkPlace.current &&
      !appWindows().some((win) => win.document.querySelector('[role="dialog"], [role="menu"]'))
    if (!quiet) return false
    const standalone =
      !activeProjectId &&
      !appSet.state.set &&
      !levelsInProject &&
      !indexData.set &&
      (activeMarkups?.length ?? 0) === 0
    return standalone ? true : 'until-rest'
  }
  const fileHandlers = createFileHandlers({
    session,
    activeId,
    host,
    documentSource,
    files,
    documentFiles,
    library,
    sheetStores,
    formLinkContext: () => latestFormLinkContext.current,
    setCompareOptions,
    setCompareResults,
    setCompareLayerInclude,
    sidebarSections,
  })
  const app = (
    <PageScaleSuggestionsProvider
      pageStore={pageStore}
      presentationId={activePresentationId}
      document={activeDocument ?? null}
      store={activeStore}
      pageText={pageText}
      textVersion={textVersion}
      scaleUi={calibrateRuns || !!calibrateRequest}
      sink={scaleSuggestionsRef}
    >
      <PdfGuidesProvider value={guidesPort}>
        <PdfHeadlessControllers
          input={{
            pageStore,
            activeProjectTab,
            activeProjectStore,
            pageAgentContext,
            hiddenDrawingPageIds,
            hiddenDrawing,
            pageText,
            tool,
            calibrateRuns,
            keyedDefinitions,
            ribbon,
            setPaletteOpen,
          }}
        />
        <PdfAppFrame
          palettes={documentPalettes}
          typeSample={typeSampleOf}
          fileDrop={fileDropDefault}
          appBar={pdfAppBar(runtime, {
            headerRef,
            ribbon,
            paletteOpen,
            setPaletteOpen,
            active,
            session,
            status,
            documentFile,
            canMoveToOrganization,
            setMoveToOrganizationOpen,
            confirm,
            operations,
            barHandlers,
            onSwitchToDesign,
            onSwitchToEstimator,
            onOpenDesign,
            recentWithActive,
          })}
          notices={
            <PdfNotices
              input={{
                session,
                version,
                library,
                files,
                onOpenDesign,
                onNewDesign,
                onOpenEstimatorDocument,
                operations,
                ConfirmDialog,
                libraryOpen,
                setLibraryOpen,
                setTypesDialog,
                openCategoriesAt,
                conditionDialog,
                setConditionDialog,
                countMoveRequest,
                setCountMoveRequest,
                pinnedNote,
                setPinnedNote,
                conditionReuse,
                setConditionReuse,
                templateSave,
                setTemplateSave,
                applyTemplate,
                setApplyTemplate,
                takeoffImport,
                setTakeoffImport,
                lastTakeoffImport,
                pendingTakeoffReveal,
                setTakeoffRevealTick,
                conditionSources,
                agentChangesSource,
                shownProjectId,
                openConditionDialog,
                runningCommandSwitchDialog,
                runCommand,
                toolChestStore,
                templateStore,
                indexControls,
                inspections,
                inspectAction,
                setInspectAction,
              }}
            />
          }
          leftOpen={leftOpen}
          onLeftOpenChange={(open) => updateFrame({ leftOpen: open })}
          rightOpen={rightOpen}
          onRightOpenChange={setRightOpen}
          leftWidth={frame.leftWidth}
          onLeftWidthChange={(width) => updateFrame({ leftWidth: width })}
          rightWidth={frame.rightWidth}
          onRightWidthChange={(width) => updateFrame({ rightWidth: width })}
          left={
            <PdfLeftPanel
              input={{
                renderLeftPanel,
                onOpenDesign,
                workspace,
                operations,
                pageStore,
                narrow,
                dark,
                setLibraryOpen,
                query,
                setQuery,
                headerFootersHidden,
                headerFooterAuthor,
                setConditionReuse,
                recentWithActive,
                activePresentation,
                boardShown,
                selection,
                selected,
                chromeView,
                activeController,
                openConditionDialog,
                activeFolds,
                activeFormFields,
                activeDocumentForm,
                runCommand,
                checklist,
                noteProjectId,
                toolHost,
                formRuns,
                formState,
                editFormReason,
                toolChestStore,
                templateStore,
                chestAssetBytes,
                chestFormSelection,
                chestPanelActions,
                armedChestTool,
                activeConditionId,
                focusRunConditionId,
                takeoffTab,
                categoryTab,
                zoneScope,
                visualSearch,
                pagesBrowserSourceOf,
                activePagesSource,
              }}
            />
          }
          canvas={
            <PdfCanvas
              input={{
                gettingStarted,
                workspace,
                operations,
                pageStore,
                pageFieldOpen,
                setPageFieldOpen,
                sceneSelectionOptions,
                cursorScale,
                lineworkSnapOptions,
                activeBoardId,
                activePresentation,
                boardShown,
                selection,
                selected,
                chromeView,
                activeContentOf,
                drawingToolRuns,
                pages,
                viewSync,
                visualSearchRevisions,
                indexData,
                levels,
                levelsGroup,
                indexJob,
                autoSetup,
                applyAutoSetup,
                applyVisualSearchChanges,
                openAutoSetupDialog,
                toolbarSnap,
                deleteDefinition,
                deleteCapability,
                hideIsolateMenu,
                actionBar,
                body,
              }}
            />
          }
          right={
            <PdfInspectorPanel
              input={{
                session,
                operations,
                pageStore,
                narrow,
                setVersionView,
                textEditing,
                openCategoriesAt,
                active,
                selection,
                selected,
                hiddenLayerIds,
                activeFormFields,
                focusedFormField,
                runCommand,
                checklist,
                comparePreviousVersion,
                toolHost,
                sketchDraft,
                sketchInspected,
                sketchEdges,
                formRuns,
                formState,
                formSessionForm,
                formWiring,
                formInspectorSlots,
                selectedHoles,
                selectedEdges,
              }}
            />
          }
          surfaces={
            <PdfSurfaces
              dialogRequests={dialogRequests}
              session={session}
              dark={dark}
              pageStore={pageStore}
              activeBoardId={activeBoardId}
              documentLocation={documentLocation}
              moveToOrganizationOpen={moveToOrganizationOpen}
              setMoveToOrganizationOpen={setMoveToOrganizationOpen}
              versionView={versionView}
              setVersionView={setVersionView}
              versionSource={versionSource}
              stackView={stackView}
              setStackView={setStackView}
              documentSource={documentSource}
              routeAlignPages={routeAlignPages}
              liveOverlay={liveOverlay}
              fileHandlers={fileHandlers}
              openViews={openViews}
              viewPageContent={viewPageContent}
              openPageOf={openPageOf}
              openStoreOf={openStoreOf}
              indexData={indexData}
              indexControls={indexControls}
              hiddenDrawing={hiddenDrawing}
              detectRoomsOpen={detectRoomsOpen}
              setDetectRoomsOpen={setDetectRoomsOpen}
              runRoomDetection={runRoomDetection}
              selectedMarkups={selectedMarkups}
              runCopyTakeoff={runCopyTakeoff}
              levels={levels}
              countFromLegend={countFromLegend}
              headerFooterAuthor={headerFooterAuthor}
              categoryValueListener={categoryValueListener}
              openCategoriesAt={openCategoriesAt}
              visualSearch={visualSearch}
              newPdfTemplateName={newPdfTemplateName}
            />
          }
        />
      </PdfGuidesProvider>
    </PageScaleSuggestionsProvider>
  )
  // Each dialog's Pages… lists the active tab's pages or sheets.
  return (
    <PdfAppRuntimeProvider runtime={runtime}>
      <PdfAppProviders
        gettingStarted={
          gettingStarted
            ? {
                app: 'pdf',
                document: activeDocument,
                documentId: activeId,
                entries: gettingStartedEntries,
                runAction: runGettingStartedAction,
              }
            : null
        }
        fieldSourceActions={fieldSourceActions}
        drawSlopeArrow={drawSlopeArrow}
        drawnSlopeArrow={drawnSlopeArrow}
        pagesSource={activePagesSource}
        fieldRowsHost={fieldRowsHost}
        paperUnits={frame.units}
      >
        {app}
      </PdfAppProviders>
    </PdfAppRuntimeProvider>
  )
}

/** The app frame with the active document's color palettes for every color popover and the drag */
function PdfAppFrame({
  palettes,
  typeSample,
  ...props
}: ComponentProps<typeof AppFrame> & {
  palettes: DocumentPalettes | null
  /** The type pickers' entry icons (`PdfTypeSampleContext`). */
  typeSample: (typeId: string) => ReactNode
}) {
  return (
    <DocumentPaletteContext.Provider value={palettes}>
      <PdfTypeSampleContext.Provider value={typeSample}>
        {/* Drags of markups onto Takeoff conditions (tree list drag plan). */}
        <DragSessionProvider>
          <AppFrame {...props} />
        </DragSessionProvider>
      </PdfTypeSampleContext.Provider>
    </DocumentPaletteContext.Provider>
  )
}
