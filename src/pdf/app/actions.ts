/**
 * The PDF app's commands (PDF-1 brief, P1-h and decision 5): one `ActionDefinition` per command in
 * the shared registry (`src/shell/actions/registry.ts`), read by the menus, the command search, the
 * toolbars, the canvas keys and the shortcut table. Menus: File, Edit, View, Document, Markup (with
 * its tools) and Help; Measure arrives with its first tools.
 *
 * Select (`V`) beside Pan (`P`), the markup tools with Bluebeam's single keys where the letter is
 * free and a two-letter chord each, the Edit commands on markups (Cut, Copy, Paste, Delete, Select
 * All, Move, Copy, Rotate, Scale, Mirror, Array, Trim/Extend, Split, Offset, Align), Markup ›
 * Markup statuses, Tools › PDF author and File › Export PDF (⌘/Ctrl E) opening the export dialog.
 *
 * The Measure menu and the toolbar's measure tools (since pdf-area-and-zones.md: the Dimension
 * group with the Dimension split button, Calibrate and Scale region; the takeoff group with Linear,
 * Area, Perimeter and Count; Measure › Dimension holds the `DI` kinds), the chords `DI`, `LI` (was
 * `DP`), `DA`, `DE`, `DC`, `CA`, `SR`, `TY`, `ED`, `CS` and `MK` (chords only, builder chords where
 * the command is the same), Measure › Scales and Measurement types, Edit › Edit sketch and Create
 * Similar, View › Markups List (since the Markups List as a tile: the list in the bottom strip, no
 * separate tab command), View › Show › Scale regions.
 *
 * The selection bar adds Edit text (`ET`) and Reset to type.
 *
 * The context menu (PDF context menu plan): the commands of the right-click menu are also on the
 * `context` surface (`CONTEXT`) and placed by `src/pdf/context-menu/structure.ts`; Edit › Markup
 * properties came with it.
 *
 * Links (PDF-5 plan; P5-d): Markup › Links › Hyperlink (`HL`: a lone `H`, Text highlight, now waits
 * the shared chord delay as `R`, `C`, `N` and `E` do), Markup › Links › Edit link and Document ›
 * Back (Alt ←, `altKeyNames`). Markup › Links › Batch Link… (`BL`, L5; P5-f).
 *
 * Compare (PDF-5 plan; P5-i): Document › Compare (`CD`; `C` already waits for `CO`, `CS` and `CA`)
 * and Document › Remove compare results.
 *
 * Menu cleanup: an action's `menu` says which menu it is in; its place and the separators of Edit,
 * View, Document, Markup, Measure, Takeoff and Tools are `PDF_MENU_LAYOUT`'s, not the order of the
 * definitions (which the toolbars still follow).
 */
import { runningTool, toolChecked } from './tool-checked'
import type { PdfAlignCommand, PdfAlignReasons } from '../commands/align'
import {
  capabilityRefusal,
  PAGE_LIST_CAPABILITIES,
  type SheetStoreCapabilities,
  type SheetStoreCapability,
} from '../store/types'
import { SKETCH_BAR_KEYS } from '../../editor/sketch/bar-keys'
import { SKETCH_DIMENSION_TOOL } from '../../editor/sketch/dimension-tool'
import {
  SKETCH_MODIFY_LABELS,
  type SketchModifyToolKind,
} from '../../editor/sketch/modify-tools/messages'
import { SKETCH_TOOL_LABELS, type SketchToolKind } from '../../editor/sketch/policy'
import type { PdfSketchMode } from '../measure/sketch'
import { ARROW_NO_FIELD, SKETCH_ARROW_MODE } from '../measure/sketch/arrow-tool'
import { SKETCH_FOLD_MODE } from '../measure/sketch/fold-tool'
import {
  PDF_SKETCH_POINTS_LABELS,
  type PdfSketchPointsCommand,
} from '../measure/sketch/sketch-points'
import { FOLD_TEXTS } from '../measure/varying-folds'
import { PDF_SKETCH_MODIFY_ICON_IDS } from '../measure/sketch/modify-icons'
import type { PdfArrangeCommand } from '../commands/arrange'
import {
  PDF_CONVERT_TITLES,
  type PdfConvertMode,
  type PdfConvertTarget,
  pdfConvertActionId,
} from '../edit/convert'
import {
  DIMENSION_STRING_MESSAGES,
  type DimensionStringReasons,
} from '../commands/dimension-strings'
import { COPY_IMAGE_REASONS } from '../clipboard/copy-image'
import { SNAPSHOT_COLORS_REASONS } from '../snapshot-colors/commands'
import type { PdfImageCommand } from '../commands/image'
import { alignRowReason, PDF_ALIGN_ROWS, PDF_ARRANGE_ROWS } from './arrange-meta'
import { PDF_IMAGE_ROWS } from './image-meta'
import { PDF_COMBINE_ACTION_IDS, PDF_COMBINE_ROWS, pdfCombineActionId } from './combine-meta'
import { PDF_CONVERT_ROWS } from './convert-meta'
import {
  PDF_FORM_ACTIONS,
  PDF_FORM_MENU_IDS,
  type PdfFormActionState,
  type PdfFormRuntime,
} from './form-actions'
import { PDF_OVERLAY_ACTIONS, PDF_OVERLAY_MENU_IDS, PDF_OVERLAY_PREFIX } from './overlay-actions'
import { TAKEOFF_LABEL, TAKEOFF_TILE_KIND } from '../../takeoff/contract/tile'
import {
  PDF_SIMPLIFY_ACTION_ID,
  PDF_SIMPLIFY_CHORD,
  PDF_SIMPLIFY_UNAVAILABLE,
} from '../edit/simplify-meta'
import { agentPanelAction, askAgentAction } from '../../shell/agent/agent-actions'
import { workspaceSwitcherAction } from '../../shell/workspace-switcher-action'
import { offeredActions, TEMPLATE_SLOTS, templateSlotActionId } from './edition-actions'
import { TILE_WINDOW_ACTION_IDS, tileWindowActions } from '../../shell/tile-window-actions'
import {
  DOCUMENT_WINDOW_ACTION_IDS,
  documentWindowActions,
} from '../../shell/document-window-actions'
import { closeTabThenWindow, closeWindowOffered } from '../../shell/document-windows'
import {
  KEYBOARD_SETTINGS_ACTION_ID,
  keyboardSettingsAction,
} from '../../shell/keyboard/settings-keyboard'
import { registerKeyGestures } from '../../shell/keyboard/tables'
import { agentSelectionChip } from '../../shell/agent/context'
import { among, createMenuStructure, type MenuLayout } from '../../shell/actions/menu-structure'
import {
  HELP_SET_UP_LABEL,
  type HelpMenuIds,
  helpMenuGroups,
  helpTutorialsSubmenu,
} from '../../shell/help-menu'
import { openSubmenu, RECENT_SLOTS, recentActionId } from '../../shell/actions/open-menu'
import { PDF_FILE_LAYOUT, PDF_FILE_SUBMENUS } from './file-menu'

import type { ActionDefinition, HelpLayoutEntry } from '../../shell/actions/registry'
import { EXPAND_ACTIONS } from '../../shell/actions/expand-keys'
import { TILE_MAXIMIZE_ACTION } from '../../shell/actions/tile-keys'
import { toggleTileMaximize } from '../../shell/ui/workspace/tile-maximize-key'
import { chordsOf, letterKeysOf, type KeyBinding } from '../../shell/actions/keys'
import { runExpandCommand } from '../../ui/lib/expand/target'
import type { WorkspacePreset } from '../../shell/workspace/contracts'
import { isTwoUpMode } from '../view/page-layout'
import { PDF_PAGE_MODES, type PdfPageMode } from '../workspace/contracts'
import type { PdfAppearancePreference } from '../appearance/appearance'
import {
  PDF_APPEARANCE_ACTION_PREFIX,
  pdfAppearanceActionId,
  SHOW_ORIGINAL_COLORS_ACTION_ID,
} from '../appearance/appearance-ui'
import { PDF_APPEARANCE_CHOICES, PREFERENCE_DEFINITIONS } from '../../shell/preferences/registry'
import { VIEW_SYNC_MODE_LABELS, type ViewSyncMode } from '../workspace/view-sync'
import { PDF_PAGE_MODE_LABELS } from './format'
import type { MenuCommand } from '../../shell/ui/application-menu'
import type { PdfMarkupModifyTool } from '../edit/modify-target'
import type { PdfLineCommand } from '../edit/line-commands'
import type { PdfCombineOperation } from '../edit/combine'
import type { PdfTextMarkupVariant } from '../model/markup'
import { PDF_FILE_COMMANDS, type PdfFileCommandId } from '../session/file-commands'
import type { ColourIconId } from '../../ui/colour-icons/action-icon'
import { pdfContextMenuPlaces } from '../context-menu/structure'
import {
  NODE_COMMAND_UNAVAILABLE,
  PDF_NODE_COMMAND_LABELS,
  PDF_NODE_COMMANDS,
  type PdfNodeCommand,
} from '../edit/node-menu'
import { isBoardPdfToolId } from '../board/board-pdf-tool-ids'
import { PDF_BOARD_ACTIONS, type PdfBoardRuntime } from './board-actions'
import { PDF_SET_ACTIONS } from './set-actions'
import {
  SPLIT_MODE_ACTIONS,
  SPLIT_MODE_KEYS,
  SPLIT_MODE_KEY_GROUP,
  SPLIT_MODE_LABELS,
  type SplitModeKey,
} from '../../shell/actions/split-mode-keys'
import {
  BAR_SWITCH_ACTIONS,
  BAR_SWITCH_KEYS,
  type BarSwitch,
  type BarSwitchActionId,
} from '../../shell/actions/bar-switch-keys'
import {
  BAR_MODE_KEYS,
  BAR_MODE_LABELS,
  BAR_MODES,
  barModeActionId,
  barModeKeyGroup,
  type BarMode,
} from '../../shell/actions/bar-mode-keys'
import {
  HIDE_ISOLATE_LABEL,
  type HideIsolateCommand,
  hideIsolateCommandLabel,
} from '../view/hide-isolate'
import type { DrawingPreset } from '../drawing/similar-types'
import { DRAWING_PRESET_ACTION_IDS, DRAWING_PRESETS } from '../view/hidden-drawing'
import { PDF_ISOLATE_WINDOW_TOOL_ID } from './isolate-window-tool'
import { PDF_VISUAL_SEARCH_CHORD, PDF_VISUAL_SEARCH_TOOL_ID } from '../visual-search/tool'
import { ISOLATE_WINDOW_LABEL, ISOLATE_ZONE_LABEL, ISOLATE_ZONE_NO_ZONE } from './place-isolate'
import { PDF_HELP_PANEL_ACTIONS } from './help-panel-actions'
import { requestFirstRun } from '../../shell/first-run'
import { showGettingStarted } from '../../shell/getting-started/store'
import { openTutorial } from '../../shell/getting-started/tutorials'
import { goHome, homeAvailable, setUpAvailable } from '../../shell/home'
import {
  PDF_GETTING_STARTED_ACTION_ID,
  PDF_OPEN_SAMPLE_ACTION_ID,
  PDF_TUTORIAL_PREFIX,
  PDF_TUTORIALS,
  pdfTutorialActionId,
} from '../getting-started/ids'
import { pdfRibbonPlaces } from './ribbon-tabs'
import type { PdfPickGroupId } from '../interaction/pick-groups'
import {
  matchingPdfPreset,
  PDF_PICK_GROUP_LABELS,
  PDF_PICK_GROUPS,
  PDF_PICK_PRESETS,
} from '../interaction/pick-groups'
import {
  pdfPickGroupPickable,
  resetPdfSelectionOptions,
  setPdfPickGroupPickable,
  setPdfPickPreset,
} from './use-pdf-selection-options'
import {
  PDF_PICK_GROUP_ACTION_IDS,
  PDF_PICK_GUIDE_LINES_ACTION_ID,
  PDF_PICK_PRESET_ACTION_IDS,
  PDF_RESET_SELECTION_OPTIONS_ACTION_ID,
  PDF_SELECT_MULTIPLE_ACTION_ID,
  PDF_SELECTION_OPTION_ACTION_IDS,
  pdfPickGroupActionId,
  pdfPickPresetActionId,
} from './selection-option-commands'
import { SHARED_COMMAND_ICONS } from '../../shell/actions/shared-icons'
import { pdfSelectionFilterActions } from './selection-filter-action'

export const PDF_MENUS = [
  'File',
  'Edit',
  'View',
  'Document',
  'Project',
  'Markup',
  'Measure',
  'Takeoff',
  'Tools',
  'Help',
] as const
export type PdfMenu = (typeof PDF_MENUS)[number]
export type PdfMenuCommand = MenuCommand<PdfMenu>

/** What the PDF app's actions read to decide their state. */
export interface PdfActionState {
  /** The active tab's document is open and ready. */
  hasDocument: boolean
  /**
   * What the active tab's sheet store can do (`SheetStore.capabilities`): actions it cannot offer
   * are hidden and disabled with its message (`capabilityReason`). Absent: no store, every action.
   */
  capabilities?: SheetStoreCapabilities
  /** The active tab is a detail board (the camera commands act on it). */
  boardActive?: boolean
  canUndo: boolean
  canRedo: boolean
  /** The active tab's current page, from 0; null before the page view reports one. */
  pageIndex: number | null
  pageCount: number
  leftOpen: boolean
  rightOpen: boolean
  /** The side panel has something to show (a PDF tab; left: or a set); closed and fixed without. */
  canShowLeft: boolean
  canShowRight: boolean
  preset: WorkspacePreset | null
  /** The active tab's page display mode and cover page (decision 21); null with no tab. */
  pageMode: PdfPageMode | null
  coverPage: boolean
  /** The chosen PDF appearance; absent: the preference's default. */
  pdfAppearance?: PdfAppearancePreference
  /**
   * The active pane's Show original colors (PA5); null or absent with no page pane to apply it to.
   */
  showOriginalColors?: boolean | null
  /** The app can show the library (the route supplies it, P1-j). */
  canOpenLibrary: boolean
  /** File › Move to organization… is offered: a local PDF and an organization to move it to. */
  canMoveToOrganization?: boolean
  /**
   * Getting started and its tutorials are offered (not in the Shopify embed). Absent: not offered.
   */
  gettingStarted?: boolean
  /** The design app is available (the route supplies it): View › Switch to Design. */
  canSwitchToDesign: boolean
  /** Documents are files (desktop, `capabilities.userFiles`): Open file, Save, Save As, Show in Folder. */
  userFiles?: boolean
  /** The names of the documents opened last, newest first (File › Open; `RECENT_SLOTS`). */
  recentDocuments?: readonly string[]
  /**
   * The cost books of the shown project's takeoff templates (Takeoff › Set up, WB71); undefined
   * outside a project, where Set up is not offered.
   */
  takeoffTemplateBooks?: readonly string[]
  /** Why each File command is unavailable now (`PdfFileCommand.disabledReason`), or null. */
  fileReasons: Readonly<Record<PdfFileCommandId, string | null>>
  /** The File commands the active tab does not offer (`PdfFileCommand.shown`): hidden. */
  fileHidden?: ReadonlySet<PdfFileCommandId>
  /**
   * Project sheets: `tab` the active tab is a project's sheets, `addable` the active tab is a
   * library PDF that can be added to a project, `archives` the platform writes project archives
   * (desktop). Absent: none of them.
   */
  projectSheets?: { tab: boolean; addable: boolean; archives: boolean }
  /** The canvas tool: `select`, `pan`, `pdf-select-text` or a markup tool's id (`PDF_MARKUP_TOOLS`). */
  tool: PdfToolId
  /**
   * The Select text tool holds a text selection: Copy and the text markups act on it. The runtime
   * answers the same as `text.hasSelection()`.
   */
  textSelection: boolean
  /**
   * Search mode: the left panel's search field holds a query on a PDF tab. Find next and Find
   * previous are on only then. Absent: off.
   */
  searchMode?: boolean
  /** The text markup tool's variant (its split button's pressed row). */
  textVariant: PdfTextMarkupVariant
  /** The running Move, Copy, Rotate, Scale, Mirror or Array tool's title ("Move"), or null. */
  modifying: string | null
  /** Split runs on markups (Split or Knife): its Mode keys are live (`SPLIT_MODE_KEYS`: S, K). */
  splitModes?: boolean
  /**
   * The switch keys of the visible bar (`BAR_SWITCH_KEYS`: Repeat, Single and Multi of Align's and
   * Trim/Extend's bar, a markup tool's or a sketch session's): their keys are live.
   */
  barSwitches?: readonly BarSwitch[]
  /**
   * The mode keys of the visible bar (`BAR_MODE_KEYS`: Mirror, Copy, Array, Offset, Fillet/Chamfer,
   * Combine; a markup tool's or a sketch session's): their keys are live.
   */
  barModes?: readonly BarMode[]
  /**
   * A PDF sketch session runs (Edit sketch, a chain measure's run): the modify chords and menus
   * start the session's own tools.
   */
  sketchSession?: boolean
  /**
   * The running sketch session's tool, its machine's (`machine.tool`): a Draw tool, `modify`, the
   * dimension tool or a modify tool, which alone shows pressed while it runs (ES4). Null without a
   * session's machine, as in Fill area, which has no such tools.
   */
  sketchTool?: string | null
  /** The session edits a varying area, so its Fold tool is live (VF4). */
  sketchFolds?: boolean
  /** The session edits an area with a varying field, so its Slope arrow tool is live (VF32). */
  sketchArrows?: boolean
  /**
   * Why the session's Connect and Merge points are greyed now, or null (`pdfSketchPointsReasons`).
   * Absent without a session's machine.
   */
  sketchPoints?: { connect: string | null; merge: string | null }
  /** Markups selected in the active tab. */
  selectionCount: number
  /** The clipboard holds markups. */
  /**
   * The app's clipboard holds markups, or the browser lets the system clipboard be read on request
   * (an image there is only known on a paste).
   */
  canPaste: boolean
  /**
   * Why Edit sketch is not offered for the selection now, or null (`startPdfSketchSession`, a
   * count: `countItemModeRefusal`).
   */
  editSketchReason: string | null
  /**
   * Why Simplify is not offered for the selection now, or null: a node kind that is not locked is
   * selected. Absent: not offered.
   */
  simplifyReason?: string | null
  /** Why Edit text is not offered for the selection now, or null (one text box, callout or note). */
  editTextReason: string | null
  /** Why Fit box to text is not offered for the selection now, or null (text boxes, callouts). */
  fitBoxToTextReason: string | null
  /**
   * Why Add note and Remove note are not offered now, or null: one highlight, underline or
   * strikeout without (Add) or with (Remove) a note. Absent: not offered.
   */
  addNoteReason?: string | null
  removeNoteReason?: string | null
  /**
   * Why Add leader is not offered now, or null (one text box or callout); absent: not offered.
   */
  addLeaderReason?: string | null
  /**
   * Why Delete leader is not offered now, or null (a leader of the selected markup right-clicked,
   * L7); absent: not offered. Of the right-click menus only a leader's shows it.
   */
  deleteLeaderReason?: string | null
  /**
   * The entries of the node or edge right-clicked on the one selected chain markup, each with why
   * it cannot run (null: it can); an entry the node or edge does not offer is absent, as is the
   * whole map without such a right-click.
   */
  nodeReasons?: Partial<Record<PdfNodeCommand, string | null>>
  /** Why Reset to type is not offered now, or null (a selected measurement has own values). */
  resetToTypeReason: string | null
  /**
   * Why Label › Value only is not offered now, or null (a selected dimension or takeoff object);
   * absent: not offered.
   */
  valueOnlyLabelReason?: string | null
  /**
   * Why Reset label position is not offered now, or null (a selected markup's label was moved);
   * absent: not offered.
   */
  resetLabelPositionReason?: string | null
  /**
   * Why Make type from selection is not offered now, or null (markups of one kind that takes
   * types); absent: not offered.
   */
  makeMarkupTypeReason?: string | null
  /** Why Create Similar is not offered for the selection now, or null (`createSimilarRefusal`). */
  createSimilarReason: string | null
  /** Why Continue count is not offered for the selection now, or null; absent: not offered. */
  continueCountReason?: string | null
  /**
   * Why each command of a Linear dimension's string is not offered for the selection now
   * (`dimensionStringReasons`); absent: none is.
   */
  dimensionStringReasons?: DimensionStringReasons
  /** Why Turn all is not offered for the selection now (CI4), or null; absent: not offered. */
  turnAllReason?: string | null
  /** Why Reset values is not offered for the picked items, or null; absent: not offered. */
  resetItemValuesReason?: string | null
  /** Why Split items is not offered for the picked items, or null; absent: not offered. */
  splitCountItemsReason?: string | null
  /** Why Move to condition is not offered for the picked items, or null; absent: not offered. */
  moveCountItemsReason?: string | null
  /** Why Split by mark is not offered for the selection, or null; absent: not offered. */
  splitCountByMarkReason?: string | null
  /** Why Join counts is not offered for the selection, or null; absent: not offered. */
  joinCountsReason?: string | null
  /**
   * Why Find similar (Visual Search) is not offered for the selection, or null (one count or one
   * rectangle); absent: not offered.
   */
  findSimilarReason?: string | null
  /**
   * Why Join, Explode, Convert and Reverse are not offered for the selection now, or null
   * (`pdfLineCommandReason`); absent: all offered.
   */
  lineCommandReasons?: Readonly<Partial<Record<PdfLineCommand, string | null>>>
  /**
   * Why Merge, Subtract and Intersect are not offered for the selection now, or null
   * (`combineReason`); absent: not offered.
   */
  combineReasons?: Readonly<Partial<Record<PdfCombineOperation, string | null>>>
  /** Match properties (`MP`, the format painter `FP`) runs. */
  formatPainter: boolean
  /** The Markups List is open (in the bottom strip or any tile). */
  markupsListOpen: boolean
  /** The sidebar shows the takeoff Checklist section open (`CK`). */
  checklistOpen?: boolean
  /** View › Show › Scale regions (per browser). */
  showScaleRegions: boolean
  /** View › Show › Headers and footers (per tab; on by default). */
  showHeaderFooters?: boolean
  /** View › Show links (per tab, not saved). */
  showLinks?: boolean
  /** View › Show note popups (per document, not saved); absent: on. */
  showNotePopups?: boolean
  /** View › Comments: the Inspector's Comments view is open (PDF comments plan, C7). */
  commentsOpen?: boolean
  /**
   * The note popups (notes' and text markups' notes') open and closed on the current page (`page`;
   * the right-click's page in the context menu) and in the document (`all`); absent: none.
   */
  notePopups?: {
    page: { open: number; closed: number }
    all: { open: number; closed: number }
  }
  /** View › Link previews: on in this browser. */
  linkPreviews?: boolean
  /** View › Crosshairs: on for this person; absent: off. */
  crosshairs?: boolean
  /**
   * View › Sync tiles: the link's mode (null while not linked), and whether two pages tabs side by
   * side can be linked and by sheet; absent or null: no two pages tabs side by side.
   */
  viewSync?: { mode: ViewSyncMode | null; bySheet: boolean } | null
  /**
   * View › Show changes: the latest issue's changes outlined on a project's sheets, per user;
   * absent: not a project's sheets tab (not offered).
   */
  showChanges?: boolean
  /**
   * Why Next change / Previous change cannot run now, or null (changes are shown on the tab);
   * absent: not a project's sheets tab (not offered).
   */
  changeStepReason?: string | null
  /** View › Navigator › Navigator on page: the overlay on the pages is on. */
  navigatorOnPage?: boolean
  /** View › Navigator › Navigator in sidebar: the sidebar shows with its Navigator section open. */
  navigatorInSidebar?: boolean
  /** View › Page rail: the rail of page ticks on the pages is on. */
  pageRail?: boolean
  /** View › Sheet bar is on. */
  sheetBar?: boolean
  /** View › Rulers: the rulers on the page tiles. */
  rulers?: boolean
  /**
   * Guide lines: View › Show guide lines, the Select guide lines filter, and the selected guide
   * lines (all, and those not locked). Absent: not offered (a project view, whose store cannot keep
   * them yet).
   */
  guideLines?: { show: boolean; selected: number; unlocked: number }
  /**
   * The PDF pick groups turned off (`selection.pdfExcludedGroups`); absent: none.
   */
  excludedPickGroups?: readonly PdfPickGroupId[]
  /** Select Multiple (`SM`) is on: session state. */
  selectMultiple?: boolean
  /** View › Show zones: the Zones markup layer is visible. */
  showZones?: boolean
  /** View › Drawing index: its tile is open. */
  drawingIndexOpen?: boolean
  /** View › Cost: the Cost tile is open (`ES-3`). */
  costOpen?: boolean
  /** View › Agent activity: its tile is open. */
  agentActivityOpen?: boolean
  /** View › Guide: the Guide tile is open. */
  guideOpen?: boolean
  /**
   * View › 3D view: its tile is open; absent: not offered (no viewer lent, and it is not open).
   */
  takeoff3dOpen?: boolean
  /** The tile of the shown project is open; absent outside a project. */
  takeoffTileOpen?: boolean
  /**
   * View › Changes: the Changes tile is open; absent: not a project's sheets tab (not offered).
   */
  projectChangesOpen?: boolean
  /** View › Show › Drawing index: the index drawn on the pages in a review color. */
  showDrawingIndex?: boolean
  /** View › Show model on sheet: linked design levels drawn on their pages. */
  showModelOnSheet?: boolean
  /** View › Hide measurement values (per tab, not saved). */
  hideMeasurementValues?: boolean
  /** View › Show edge tags (per tab, not saved). */
  showEdgeTags?: boolean
  /** View › Color by in the active tab (TK17): a category set's id; absent: by condition. */
  colorBy?: string
  /** View › Pattern by in the active tab: a category set's id; absent: own patterns. */
  patternBy?: string
  /** The active document's category sets in order (Color by's entries, TK17). */
  categorySets?: readonly { id: string; name: string }[]
  /** The active document's file has form fields; absent: none. */
  hasFormFields?: boolean
  /** View › Highlight form fields (per browser, on by default). */
  highlightFormFields?: boolean
  /** The active document holds form values of its own (Document › Reset form, F3). */
  hasFormValues?: boolean
  /** The active document's import at open runs: editing waits. */
  importing: boolean
  /** Edit form (`FA-d`, `form-actions.ts`); absent: not running. */
  form?: PdfFormActionState
  /** Why Group and Ungroup are not offered for the selection now, or null (`groupCommandReason`). */
  groupReason: string | null
  ungroupReason: string | null
  /** Why Edit group is not offered now, or null (a group must be selected). */
  editGroupReason: string | null
  /** A group is open in Edit group. */
  editingGroup: boolean
  /** How many selected markups are locked (Lock and Unlock). */
  lockedCount: number
  /** Why each draw order command is not offered for the selection, or null (`arrangeAvailability`). */
  arrangeReasons: Record<PdfArrangeCommand, string | null>
  /**
   * Why each Align edge and Distribute axis is not offered for the selection, or null
   * (`alignAvailability`); absent: offered while something is selected.
   */
  alignReasons?: PdfAlignReasons
  /**
   * Why each image command is not offered for the selection, or null (`imageCommandReason`).
   */
  imageReasons: Record<PdfImageCommand, string | null>
  /** Why Copy as image is not offered for the selection, or null; absent: not offered. */
  copyImageReason?: string | null
  /**
   * Why Colors… is not offered for the selection, or null (snapshots only); absent: not offered.
   */
  snapshotColorsReason?: string | null
  /** The open PDF holds image markups: Image from this PDF has something to offer. */
  hasImages?: boolean
  /** A phone or tablet: Image from camera is offered. */
  camera?: boolean
  /**
   * The kinds the selection can be converted to or duplicated as (`convertTargets`); an empty list
   * hides the submenus.
   */
  convertTargets: readonly PdfConvertTarget[]
  duplicateTargets: readonly PdfConvertTarget[]
  /** Why Convert to is not offered beyond the targets (every selected markup locked), or null. */
  convertReason: string | null
  /** Tools › Tool Chest: the panel is shown in the sidebar. */
  toolChestOpen: boolean
  /** Takeoff › Summary: the Summary tab is open. */
  summaryOpen?: boolean
  /** A followed link can be gone back from (Document › Back, Alt ←). */
  linkBack?: boolean
  /**
   * Why Level below / Level above (⌥↓ / ⌥↑) cannot step now, or null; absent: no Levels group
   * (off).
   */
  levelDownReason?: string | null
  levelUpReason?: string | null
  /**
   * Why Go to sheet cannot run now, or null (the active tab is in a project with sheets); absent:
   * not offered.
   */
  goToSheetReason?: string | null
  /** Why Edit link is not offered for the selection now, or null (one link selected). */
  editLinkReason?: string | null
  /**
   * Why Follow link and Copy link target are not offered now, or null: one link selected, locked
   * or not (L2); a right-click on a link offers them for that link alone.
   */
  followLinkReason?: string | null
  /** The active document has Compare clouds (Remove compare results). */
  hasCompareResults?: boolean
  /** The active page has an earlier version (slip sheets): Compare with previous version (S5). */
  previousVersion?: boolean
  /** The active set (the Sets menu, `set-actions.ts`); null or absent: none. */
  set?: {
    /** The set is a cloud project: People and roles…. */
    cloud?: boolean
    /** The active tab's document is a member: Previous and Next sheet step from its page. */
    memberActive: boolean
    previousSheet: boolean
    nextSheet: boolean
  } | null
  /**
   * The active PDF's sets (document sets plan; the Sets menu's Add to set…, Remove from this set
   * and the setting); absent: no PDF tab is active.
   */
  documentSet?: {
    /** The shown set holds the active PDF: Remove from this set. */
    inShownSet: boolean
    /**
     * The active tab is a project's own view (its Sheets tab): Add to project… and Remove from this
     * project are not offered.
     */
    ownProject?: boolean
  } | null
  /**
   * The active tab's hidden set: why each command cannot run on the selection now (null: it can),
   * and which isolate would turn its dimmed objects hidden (HI10). Absent: no PDF tab.
   */
  hideIsolate?: {
    reasons: Readonly<Record<HideIsolateCommand | 'reset', string | null>>
    hardens: Readonly<Partial<Record<HideIsolateCommand, boolean>>>
    /** Why Isolate zone cannot run (the selection is not one zone), or null. */
    isolateZone?: string | null
    /**
     * Why the presets cannot run on the page (a scan, a page too dense, one without ordinals), or
     * null; a page not read yet has no reason.
     */
    presets?: string | null
  }
  /**
   * Reveal Hidden in the active tab: on or off, and why Show cannot run on the selection now (null:
   * it can). Absent: no PDF tab.
   */
  revealHidden?: { on: boolean; showReason: string | null }
  /**
   * View › Hide taken off: on while every condition with objects is hidden in the tab; `reason`
   * while the tab has no takeoff. Absent: no PDF tab.
   */
  hideTakenOff?: { on: boolean; reason: string | null }
}

type Runtime = PdfActionRuntime // the shared action factories' type argument below

/** What the actions run against: the app's handlers. */
export interface PdfActionRuntime {
  /** The active detail board's commands (`board-actions.ts`); absent: no board wiring. */
  board?: PdfBoardRuntime
  file: {
    /** Runs a File command; its promise settles when the command has run. */
    run(id: PdfFileCommandId): unknown
    library(): void
    /** Opens Move to organization for the active PDF. */
    moveToOrganization?(): void
    /** Opens the recent document of a slot (`PdfActionState.recentDocuments`). */
    openRecent(slot: number): void
    /**
     * Moving between modes: Add to project, project archives (the sheets' export is File › Export
     * PDF…).
     */
    project?: {
      addToProject(): void
      exportArchive(): void
      importArchive(): void
    }
    /** Desktop: the active document's file (desktop app plan, D5). */
    documentFile?: {
      open(): void
      save(): void
      saveAs(): void
      reveal(): void
    }
  }
  history: { undo(): void; redo(): void }
  /**
   * Find: the left panel opened with its search field focused and selected (the text selected on
   * the page as the query first), and stepping through the text hits in search mode. Absent: no
   * find (a stand-in runtime).
   */
  find?: {
    open(): void
    step(step: 1 | -1): void
  }
  /**
   * Select Multiple (`SM`): the session's switch. Absent: not offered (a stand-in runtime).
   */
  selection?: {
    toggleMultiple(): void
    setMultiple(on: boolean): void
  }
  /** Guide lines; absent: not offered. */
  guideLines?: {
    /** Edit › Guide line (`GL`): the Guide line tool. */
    tool(): void
    /** Edit › Flip orientation: the selected guide lines turned a quarter about their middle (RG8). */
    flip(): void
    /** Edit › Copy guide lines to pages…: the dialog (RG9). */
    copyToPages(): void
    /** Edit › Copy guide lines to level above / below. */
    copyToLevel(which: 'above' | 'below'): void
  }
  view: {
    zoomBy(factor: number): void
    actualSize(): void
    fitPage(): void
    fitWidth(): void
    rotate(quarterTurns: number): void
    /** The active tab's page display mode (decision 21). */
    pageMode(mode: PdfPageMode): void
    /** Side-by-side modes: the first page alone, on or off. */
    toggleCoverPage(): void
    /** View › PDF appearance: the personal preference. */
    pdfAppearance?(choice: PdfAppearancePreference): void
    /** Show original colors in the active pane (PA5): temporary, the preference unchanged. */
    toggleShowOriginalColors?(): void
    pan(): void
    toggleLeft(): void
    toggleRight(): void
    /** The app switcher's Design side. */
    switchToDesign(): void
    layout(preset: WorkspacePreset): void
    /** View › Show › Headers and footers in the active tab. */
    toggleHeaderFooters(): void
    /** View › Show links in the active tab. */
    toggleShowLinks?(): void
    /** View › Show note popups for the active document. */
    toggleNotePopups?(): void
    /** View › Comments: opens or closes the Inspector's Comments view (PDF comments plan, C7). */
    toggleComments?(): void
    /**
     * Open all notes on page, Close all notes on page and Close all notes: saved without an undo
     * step (Q1).
     */
    setNotePopups?(scope: 'page' | 'all', open: boolean): void
    toggleLinkPreviews?(): void
    /** View › Crosshairs: lines at the mouse on the page tiles. */
    toggleCrosshairs?(): void
    /**
     * View › Sync tiles: `toggle` links the tiles as the chain button does, a mode links them in
     * it, null unlinks them.
     */
    syncTiles?(mode: ViewSyncMode | null | 'toggle'): void
    /** View › Show changes on a project's sheets, per user. */
    toggleShowChanges?(): void
    /** View › Navigator: the overlay on the pages, per browser (`NV`). */
    toggleNavigatorOnPage?(): void
    /** View › Navigator: the sidebar's Navigator section; opening it shows the sidebar. */
    toggleNavigatorInSidebar?(): void
    /** View › Page rail: the rail on the pages, per browser (`RA`). */
    togglePageRail?(): void
    /** View › Sheet bar: a bar in every pages tile, per browser (`SB`). */
    toggleSheetBar?(): void
    /** View › Rulers: rulers on the page tiles, per browser (`RU`). */
    toggleRulers?(): void
    /** View › Show guide lines (RG5, `GV`), per browser. */
    toggleGuideLines?(): void
    /** View › Highlight form fields, per browser. */
    toggleFormHighlight?(): void
    /**
     * View › Color by in the active tab: the active document's category set at `slot` (in order),
     * or null for by condition. Not saved.
     */
    colorBy?(slot: number | null): void
    /**
     * View › Pattern by in the active tab: the active document's category set at `slot` (in order),
     * or null for own patterns. Not saved.
     */
    patternBy?(slot: number | null): void
  }
  document: {
    page(step: 'first' | 'previous' | 'next' | 'last'): void
    goToPage(): void
    /** Go to sheet: the picker over the project's register (`go-to-sheet.tsx`). */
    goToSheet?(): void
    /** Next change (1) / Previous change (-1) on a project's sheets. */
    stepChange?(direction: 1 | -1): void
    properties(): void
    /** Document › Headers and footers…. */
    headersFooters(): void
    /** Page labels from region: draw the rectangle, then the preview dialog. */
    labelsFromRegion(): void
    /** Insert pages from images: after the current page. */
    insertPagesFromImages(): void
    /** Compare…: the dialog on the active page and its likely older page. */
    compare(): void
    /**
     * Compare with previous version: the dialog on the active page (newer) and the earlier version
     * a slip sheet replaced (older).
     */
    comparePreviousVersion(): void
    /**
     * Remove compare results: the runs of the selected clouds, else the active document's newest
     * run, in every open PDF.
     */
    removeCompareResults(): void
    /** Align pages…: the dialog on the active page and its likely older page. */
    alignPages(): void
    /** Overlay pages…: pages of open PDFs stacked in colors as a new PDF. */
    overlayPages(): void
    /** Sets › Slip sheet…: the review dialog, on the active set or PDF. */
    slipSheet(): void
    /**
     * Project › Bring in issue…: an uploaded or existing PDF slipped in as an issue, the issue
     * toast's review.
     */
    bringInIssue?(): void
    /** Project › Drawing register…: sheets, issues, What changed, transmittals. */
    drawingRegister?(): void
    /** Project › Check revision links…. */
    checkRevisionLinks?(): void
    /** Document › Reset form…: asks, then removes every value as one undo step. */
    resetForm?(): void
    /** File › Export › Form data: the values as CSV, FDF or XFDF. */
    exportFormData?(format: 'csv' | 'fdf' | 'xfdf'): void
    /** File › Export › Project form data as CSV (FA38): one row per member PDF. */
    exportSetFormData?(): void
    /** File › Import › Form data (FA38): CSV, FDF or XFDF filled by name, one undo step. */
    importFormData?(): void
  }
  /** Edit form and its field tools (`FA-d`, `form-actions.ts`). */
  form?: PdfFormRuntime
  help: {
    /** Help › Open sample: the sample plan set. */
    openSample?(): void
  }
  /** The Sets menu (`set-actions.ts`). */
  set: {
    /** Sets…: the Sets dialog, on the shown set. */
    openDialog(): void
    /** Previous (`-1`) or next (`1`) sheet across the set's members. */
    step(direction: -1 | 1): void
    /** Desktop: writes the set's file. */
    save(): void
    close(): void
    /** Export set…: every member as a PDF into a folder (desktop) or a `.zip`. */
    exportSet(): void
    /** People and roles… of a cloud project. */
    people?(): void
    /** Add to set…: the active PDF into a set of the library, then that set shown. */
    addActiveToSet(): void
    /** Remove from this set: the active PDF out of the shown set; nothing is deleted. */
    removeActiveFromSet(): void
  }
  tools: {
    /** The Select tool (the default): picks, grips, marquee. */
    select(): void
    /** The Select text tool (`⇧ T`): selects the PDF's own text. */
    selectText(): void
    inspect?(): void
    /** Hide similar (`HS`): picks the PDF's own drawing to hide in this tab. */
    hideSimilar?(): void
    /** Starts a markup tool (`PDF_MARKUP_TOOLS`); a text markup row passes its variant. */
    markup(id: PdfMarkupToolId): void
    /** The Stamp tool with the standard stamps. */
    stamp(): void
    /** Picks a PDF, PNG or JPEG file and places it as a custom stamp. */
    stampFromFile(): void
    /** Picks a PNG or JPEG file and places it as an image. */
    image(): void
    /** Image from this PDF: a dialog of the images it holds, to place one again. */
    imageFromDocument(): void
    /** Image from camera (phones and tablets): a photo taken now, then the Image tool. */
    imageFromCamera(): void
    /** The Snapshot tool: a page region is copied as a snapshot stamp, placed by Paste. */
    snapshot(): void
    /** Clip to board: a page region drawn becomes a live clip on a board picked then. */
    clipToBoard(): void
    /** The running Snapshot or Scale region draws its region as a rectangle or a polygon. */
    regionShape(shape: 'rectangle' | 'polygon'): void
    /** The running Split's Mode (S Split, K Knife): as its button's click. */
    splitMode(mode: SplitModeKey): void
    /** A switch key: the visible bar's Repeat, Single or Multi, as its click. */
    barSwitch(name: BarSwitch): void
    /** A mode key: the visible bar's field that names the mode, as its click. */
    barMode(mode: BarMode): void
    /** `A` while a chain drawing tool runs: Arc from Line, Line from Arc. */
    arcToggle(): void
    /** `CM`: the Combine tool; absent: not offered. */
    combine?(): void
    /**
     * The Signature tool with the last used signature; with none saved, the Signatures dialog on a
     * new signature, whose Done arms the tool.
     */
    signature(): void
    /** The Signatures dialog on its list (G4). */
    signatures(): void
  }
  /**
   * The Select text tool's selection: what Copy, Select All and the text markup actions ask before
   * they act on markups or start a tool (T4).
   */
  text: {
    /** The Select text tool runs. */
    active(): boolean
    /** It holds a text selection. */
    hasSelection(): boolean
    /** The selection's text to the system clipboard, as plain text. */
    copy(): void
    /** All text of the current page. */
    selectAll(): void
    /**
     * One text markup per page over the selection, as one undo step; the selection is cleared and
     * the tool stays on (T9).
     */
    markup(variant: PdfTextMarkupVariant): void
    /** Opens the left panel with the selection's text as the search text; the selection stays. */
    search(): void
    /**
     * A note at the selection's end holding its text, as one undo step; the selection is cleared
     * and the tool stays on (T9, T12).
     */
    note(): void
    /**
     * Starts the callout tool with its leader at the selection and the selection's text: the next
     * click or drag places the box (T12). The Select text tool comes back when it ends.
     */
    callout(): void
    /**
     * Replace text: masks in the page's color over the selection and its text box in place, one
     * group "Replaced text", one undo step; the selection is cleared and the text box opens for
     * editing, its text selected. The PDF's own text stays under it.
     */
    replace(): void
  }
  /** Takeoff. */
  takeoff?: {
    /** `TK`: opens the sidebar on the Takeoff section and focuses it. */
    conditions(): void
    /** `CK`: opens the sidebar on the Checklist section, or closes the section. */
    checklist?(): void
    /** New condition…: the condition dialog. */
    newCondition(): void
    /**
     * Set up (WB71): the template of book slot `slot` (`takeoffTemplateBooks`) as a tile, or with
     * no slot the one Set up (the picker for a project with none, else its template).
     */
    setUp?(slot?: number): void
    /** Add a template… (WB36): the picker for another trade's template. */
    addTemplate?(): void
    /** `TS`: opens the Summary in the bottom strip, or closes it. */
    toggleSummary(): void
    /** Import conditions…: from another PDF, an `.auxx` or a template. */
    importConditions?(): void
    /** Conditions for new PDFs…: the default template of this browser. */
    newPdfConditions?(): void
    /**
     * Detect slab regions: the regions pass on this page or the selected pages and the review of
     * its proposals.
     */
    detectRegions?(): void
    /**
     * Detect rooms and walls…: the dialog, then the rooms pass on the pages chosen and the review
     * of its proposals.
     */
    detectRooms?(): void
    /** Copy takeoff to pages…: the Copy takeoff dialog from this page. */
    copyTakeoff?(): void
  }
  /** The Tool Chest (`toolChestActions`). */
  toolChest: {
    toggle(): void
    addSelection(): void
    importFromDocument(): void
    importFromPdfFile(): void
    importToolsFile(): void
    exportSets(): void
  }
  edit: {
    delete(): void
    cut(): void
    copy(): void
    /** Copy and Cut with Base Point: the base point tool on the selection. */
    copyWithBasePoint(): void
    cutWithBasePoint(): void
    paste(): void
    /** Paste Special…: the paste options at the cursor. */
    pasteSpecial(): void
    /** Paste Aligned to Current Page: Paste Special's row of that name, without the menu. */
    pasteCurrentPage(): void
    /** Paste at Paper Size (⌥⌘/Ctrl V): Paste without the real-size scaling. */
    pastePaperSize(): void
    selectAll(): void
    modify(tool: PdfMarkupModifyTool): void
    /**
     * A sketch session's Draw tool: the bar's Draw field set to `mode` (`sketch-bar-*`; `DI` sends
     * the Dimension mode). Nothing outside a session.
     */
    sketchMode(mode: PdfSketchMode | typeof SKETCH_FOLD_MODE | typeof SKETCH_ARROW_MODE): void
    /**
     * Connect, Merge points or Merge at center in the running sketch session; nothing outside a
     * session.
     */
    sketchPoints(command: PdfSketchPointsCommand): void
    /** Create Similar (`CS`): the selection's tool with its type and style for one run. */
    createSimilar(): void
    /** Continue count: the Count tool adding points to the selected count. */
    continueCount(): void
    /** A command of the selected Linear dimension's string. */
    dimensionString(command: PdfDimensionStringCommand): void
    /** Turn all: every item of the selected Rectangular count, one undo step (CI4). */
    turnAll(): void
    /** Reset values: the picked items of a count back on its own values, one undo step. */
    resetItemValues(): void
    /** Split items: the picked items become a new count, one undo step. */
    splitCountItems(): void
    /** Move to condition: asks for a Count condition, then the picked items go to it. */
    moveCountItems(): void
    /** Split by mark: the selected count becomes one count per distinct mark, one undo step. */
    splitCountByMark(): void
    /** Join counts: the selected counts become the first of them, one undo step (CI13). */
    joinCounts(): void
    /** Edit sketch (`ED`) of the selected area, perimeter or Linear; a count opens item mode. */
    editSketch(): void
    /**
     * Simplify (`SN`): the safe cleanup of every selected node markup, one undo step, said in a
     * toast with Undo.
     */
    simplify(): void
    /** Join, Explode, Convert or Reverse on the selection, one undoable step. */
    lineCommand(command: PdfLineCommand): void
    /**
     * Merge, Subtract or Intersect of the selection, one undoable step; the first selected markup
     * is the keeper unless `keeperId` names another (CB4).
     */
    combine(operation: PdfCombineOperation, keeperId?: string): void
    /** Edit text (`ET`) of the selected text box, callout or note, in place. */
    editText(): void
    /** Fit box to text: the selected text boxes' and callouts' boxes to their text's height. */
    fitBoxToText(): void
    /** Add note (N17): an empty note on the selected text markup, its popup open for typing. */
    addNote(): void
    /** Remove note (N17): the selected text markup's note taken away, the highlight kept. */
    removeNote(): void
    /** Add leader: a leader run on the one selected text box or callout (L6). */
    addLeader(): void
    /** Delete leader: the leader the context menu was opened on (L7). */
    deleteLeader(): void
    /** An entry of the node or edge menu on the node or edge right-clicked. */
    node(command: PdfNodeCommand): void
    /** Convert to (`convert`) or Duplicate as: the selection as `target`, one undoable command. */
    convert(target: PdfConvertTarget, mode: PdfConvertMode): void
    /**
     * Match properties (`MP`, `FP` its alias): with one markup selected it is the source at once;
     * else the next click on one picks it up.
     */
    formatPainter(): void
  }
  markups: {
    statuses(): void
    author(): void
    /** View › Markups List: opens the list in the bottom strip, or closes it wherever it is. */
    toggleList(): void
    /** Markup groups: Group, Ungroup, Edit group and Finish group edit. */
    group(): void
    ungroup(): void
    editGroup(): void
    finishGroupEdit(): void
    /** Lock (`true`) or unlock the selected markups, one undoable command. */
    lock(locked: boolean): void
    /** Bring to front, Bring forward, Send backward or Send to back: one undoable command. */
    arrange(command: PdfArrangeCommand): void
    /** Align or Distribute the selected markups: one undoable command. */
    align(command: PdfAlignCommand): void
    /** Crop, Flip, Rotate 90°, Replace, Save image as or a reset on the selected images. */
    image(command: PdfImageCommand): void
    /** Copy as image: the selected image or picture stamp to the system clipboard. */
    copyImage(): void
    /** Colors…: the color mode dialog for the selected snapshots. */
    snapshotColors?(): void
    /** The selected markups' properties: opens the Inspector. */
    properties(): void
    /** Markup › Markup types…: the dialog, at the selection's type. */
    types?(): void
    /** Make type from selection (MT4): a new type from the selection's look, then its page. */
    makeType?(): void
    /** Label › Value only: the selection's labels show the value alone. */
    valueOnlyLabel?(): void
    /** Reset label position (LB20): the selection's moved labels back at their default places. */
    resetLabelPosition?(): void
  }
  /** Links. */
  links: {
    /** The Link tool (`HL`). */
    tool(): void
    /** The link dialog for the selected link. */
    editLink(): void
    /** Follows the selected link (as a click on it does). */
    follow(): void
    /** Copy link target: the selected link's URL or a readable page or document reference. */
    copyTarget(): void
    /** Returns to the place before the last followed link. */
    back(): void
    /** Markup › Links › Batch Link… (L5): the dialog over the open PDFs, the active one checked. */
    batchLink(): void
  }
  /** The scene toolbar's Levels group. */
  levels?: {
    /** To the level below or above in this discipline and aspect, the grid spot kept. */
    step(direction: 'down' | 'up'): void
  }
  measure: {
    /** Starts a measure tool (`PDF_MEASURE_TOOLS`). */
    tool(id: PdfMeasureToolId): void
    scales(): void
    /** Detect scales…: every page's own scale from its text and `/VP` data. */
    detectScales(): void
    /** Set scale for pages…: the Calibrate dialog on the Pages panel's selection. */
    setScaleForPages(): void
    /** Copy scale from…: the Copy scale dialog on the Pages panel's selection. */
    copyScaleFrom(): void
    /**
     * The Measurement types dialog; with a measurement selected, at its type (a takeoff
     * measurement: the condition dialog on its condition).
     */
    types(): void
    /** Reset to type: every own value of the selected measurements follows its type again. */
    resetToType(): void
    toggleScaleRegions(): void
    /** View › Hide measurement values (per tab). */
    toggleHideValues?(): void
    /** View › Show edge tags (per tab). */
    toggleEdgeTags?(): void
  }
  /** Visual Search. */
  visualSearch?: {
    /** `VS`: the tool; a box around one symbol becomes the template. */
    tool(): void
    /** Find similar: the selected count's or rectangle's box becomes the template, searched. */
    findSimilar(): void
  }
  /** Zones. */
  /** The Drawing index. */
  drawingIndex?: {
    /** `DX`: opens the Drawing index in the bottom strip, or closes it. */
    toggle(): void
    /** View › Show › Drawing index: the index on the pages, on or off. */
    toggleOverlay(): void
    /** View › Show model on sheet: the linked design levels on their pages, on or off. */
    toggleModelOverlay?(): void
  }
  /** The Cost tile (`ES-3`). */
  cost?: {
    /** `CT`: opens the Cost tile in the bottom strip, or closes it. */
    toggle(): void
  }
  /** The Agent activity tile. */
  agentActivity?: {
    /** `AG`: opens the Agent activity tile in the bottom strip, or closes it. */
    toggle(): void
  }
  /** The Guide tile. */
  guide?: {
    /** `GU`: opens the Guide tile in the bottom strip, or closes it. */
    toggle(): void
  }
  /** The Takeoff in 3D tile. */
  takeoff3d?: {
    /** `3D`: opens the tile in the bottom strip, or closes it. */
    toggle(): void
  }
  /** The takeoff workbook's tile; absent outside a project (WB2). */
  takeoffTile?: {
    /** `TW`: opens the tile of the shown project, or activates it. */
    open(): void
  }
  /** The Changes tile. */
  projectChanges?: {
    /** `CH`: opens the Changes tile in the bottom strip, or closes it. */
    toggle(): void
  }
  /** The active tab's hidden set: session only, not undoable. */
  hideIsolate?: {
    /** Hide or isolate the selection (`HH`, `HI`, `HC`, `IC`). */
    apply(command: HideIsolateCommand): void
    /** `HR`: empties the tab's set. */
    reset(): void
    /** Isolate zone: everything outside the selected zone dims. */
    isolateZone?(): void
    /** Isolate window: starts the box pick; everything outside the box dims. */
    isolateWindow?(): void
    /** A preset: the page's drawing items of a kind hidden. */
    preset?(preset: DrawingPreset): void
  }
  /** Reveal Hidden in the active tab: session only. */
  revealHidden?: {
    /** `RH`: Reveal Hidden on or off. */
    toggle(): void
    /** Show: the selection's hidden or dimmed markups shown again (their entries removed). */
    show(): void
  }
  /** View › Hide taken off: every condition of the tab hidden, or shown again. */
  hideTakenOff?: { toggle(): void }
  zones?: {
    /** Takeoff › Fields… (was Categories…, Zone sets…): the Fields dialog. */
    sets(): void
    /** `ZN`: starts Draw zone. */
    draw(): void
    /** `TE`: starts Tag edges. */
    tagEdges(): void
    /** View › Show zones: shows or hides the Zones markup layer (one undoable step). */
    toggleShow(): void
  }
}

/** The measure tools' action ids (the Measure menu; plan, "Keys"). */
export type PdfMeasureToolId =
  | 'pdf-calibrate'
  | 'pdf-scale-region'
  | 'pdf-measure'
  | 'pdf-measure-text'
  | 'pdf-measure-length'
  | 'pdf-measure-angle'
  | 'pdf-measure-radius'
  | 'pdf-measure-diameter'
  | 'pdf-measure-arc-length'
  | 'pdf-measure-polylength'
  | 'pdf-measure-area'
  | 'pdf-fill-area'
  | 'pdf-measure-perimeter'
  | 'pdf-measure-count'

/**
 * The toolbar groups of the measure tools: Dimension, Calibrate and Scale region; the takeoff tools
 * Linear, Area, Perimeter and Count.
 */
export type PdfMeasureToolbarGroup = 'dimension' | 'takeoff'

/** One measure tool row: menu label, chord, icon and toolbar place. */
export interface PdfMeasureToolRow {
  id: PdfMeasureToolId
  label: string
  /**
   * Its keys (`ActionDefinition.bindings`): the chord, and Bluebeam's ⇧ ⌘ L and ⇧ Alt L for
   * Dimension (a letter with Alt by its `code`), ⇧ L for Dimension with text.
   */
  bindings?: readonly KeyBinding[]
  icon: ColourIconId
  /** Its place in the toolbar (plan, "Keys"; A12); absent: the menu only. */
  toolbar?: {
    group: PdfMeasureToolbarGroup
    order: number
    /** The split button it sits behind (the Dimension kinds, A11). */
    menu?: string
    /** Its tooltip where the label says too little. */
    title?: string
    /** The action whose keys its button shows where it has none of its own (`DI`). */
    keysOf?: string
  }
  help: string
  /** A separator above it in its menu or submenu. */
  separator?: boolean
}

/** The toolbar's Dimension split button (A11): the `DI` kinds, the last used one on the button. */
export const PDF_DIMENSION_TOOLBAR_MENU = 'dimension'

const dimensionSlot = (order: number, kind: string) => ({
  group: 'dimension' as const,
  order,
  menu: PDF_DIMENSION_TOOLBAR_MENU,
  title: `Dimension: ${kind}`,
  keysOf: 'pdf-measure',
})

/**
 * The Measure menu's tools in order: the toolbar's Dimension group (the Dimension split button of
 * the `DI` kinds Linear, Angle, Radius, Diameter and Arc length, then Calibrate and Scale region)
 * and its takeoff group (Linear, Area, Perimeter, Count). `DI` starts Dimension with the Kind it
 * last measured; the kinds' own rows start it in that kind. The word "Length" names no tool: the
 * dimension kind is Linear, and the polylength kind (`measure-polylength`) is Linear too, the
 * takeoff tool (`LI`).
 */
export const PDF_MEASURE_TOOLS: readonly PdfMeasureToolRow[] = [
  {
    id: 'pdf-calibrate',
    label: 'Calibrate',
    bindings: [{ chord: 'ca' }],
    icon: 'calibrate-scale',
    toolbar: { group: 'dimension', order: 10 },
    help: 'Calibrate a page or scale region by two points',
  },
  {
    id: 'pdf-scale-region',
    label: 'Scale region',
    bindings: [{ chord: 'sr' }],
    icon: 'scale-region',
    toolbar: { group: 'dimension', order: 11 },
    help: 'Draw a scale region with its own scale',
  },
  {
    id: 'pdf-measure',
    label: 'Dimension (last kind)',
    // Bluebeam's Length keys: ⇧ ⌘ L on a Mac, ⇧ Alt L on Windows.
    bindings: [
      { chord: 'di' },
      { mod: true, shift: true, key: 'l' },
      { alt: true, shift: true, key: 'l', code: 'KeyL' },
    ],
    icon: 'dimension',
    help: 'Dimension with the last kind (Linear, Angle, Radius, Diameter, Arc length)',
  },
  {
    // pdf-dimension-edit.md (DE13): a Linear dimension whose text opens with Replace on once
    // placed: Bluebeam's ⇧ L speed, but a real dimension that keeps measuring.
    id: 'pdf-measure-text',
    label: 'Dimension with text',
    bindings: [{ shift: true, key: 'l' }],
    icon: 'dimension',
    help: 'Dimension a length, then type the text it shows instead of its value',
  },
  {
    id: 'pdf-measure-length',
    label: 'Linear',
    icon: 'dimension',
    toolbar: dimensionSlot(0, 'Linear'),
    separator: true,
    help: 'Dimension a length or a string of lengths',
  },
  {
    id: 'pdf-measure-angle',
    label: 'Angle',
    icon: 'angular-dimension',
    toolbar: dimensionSlot(1, 'Angle'),
    help: 'Dimension an angle',
  },
  {
    id: 'pdf-measure-radius',
    label: 'Radius',
    icon: 'radius-dimension',
    toolbar: dimensionSlot(2, 'Radius'),
    help: 'Dimension a radius',
  },
  {
    id: 'pdf-measure-diameter',
    label: 'Diameter',
    icon: 'diameter-dimension',
    toolbar: dimensionSlot(3, 'Diameter'),
    help: 'Dimension a diameter',
  },
  {
    id: 'pdf-measure-arc-length',
    label: 'Arc length',
    icon: 'arc-length-dimension',
    toolbar: dimensionSlot(4, 'Arc length'),
    help: 'Dimension the length of an arc',
  },
  {
    id: 'pdf-measure-polylength',
    label: 'Linear',
    bindings: [{ chord: 'li' }],
    icon: 'takeoff-linear',
    toolbar: { group: 'takeoff', order: 0 },
    help: 'Measure along a path (takeoff)',
  },
  {
    id: 'pdf-measure-area',
    label: 'Area',
    bindings: [{ chord: 'da' }],
    icon: 'takeoff-area',
    toolbar: { group: 'takeoff', order: 1 },
    help: 'Measure an area with cutouts',
  },
  // Fill area: rooms filled from the drawing in a session, beside Area.
  {
    id: 'pdf-fill-area',
    label: 'Fill area',
    bindings: [{ chord: 'fa' }],
    // Its own takeoff variant of the bucket.
    icon: 'fill-area',
    toolbar: { group: 'takeoff', order: 2 },
    help: 'Fill rooms from the drawing as Areas (a session with Add, Subtract and Intersect)',
  },
  {
    id: 'pdf-measure-perimeter',
    label: 'Perimeter',
    bindings: [{ chord: 'de' }],
    icon: 'takeoff-perimeter',
    toolbar: { group: 'takeoff', order: 3 },
    help: 'Measure a perimeter',
  },
  {
    id: 'pdf-measure-count',
    label: 'Count',
    bindings: [{ chord: 'dc' }],
    icon: 'takeoff-count',
    toolbar: { group: 'takeoff', order: 4 },
    help: 'Count items with one click each',
  },
]

/** The ids of the Measure › Dimension submenu (A11): `DI`, then its kinds. */
export const PDF_DIMENSION_MENU_IDS = [
  'pdf-measure',
  'pdf-measure-text',
  'pdf-measure-length',
  'pdf-measure-angle',
  'pdf-measure-radius',
  'pdf-measure-diameter',
  'pdf-measure-arc-length',
] as const satisfies readonly PdfMeasureToolId[]

/** The Measure tools whose Kind field switches among the `DI` kinds (one hosted tool each). */
export const PDF_DIMENSION_TOOL_IDS: readonly PdfMeasureToolId[] = PDF_DIMENSION_MENU_IDS

/** The markup tools' action ids (decision 5 of PDF-1: the Markup menu). */
export type PdfMarkupToolId =
  | 'pdf-pen'
  | 'pdf-highlighter'
  | 'pdf-text-markup'
  | 'pdf-text-markup-underline'
  | 'pdf-text-markup-strikeout'
  | 'pdf-text-box'
  | 'pdf-callout'
  | 'pdf-cloud'
  | 'pdf-line'
  | 'pdf-arrow'
  | 'pdf-polyline'
  | 'pdf-polygon'
  | 'pdf-rectangle'
  | 'pdf-ellipse'
  | 'pdf-paint-bucket'
  | 'pdf-note'

/**
 * The canvas tools: Select, Pan, Select text, the hosted markup and measure tools (by their
 * `PdfHostedTool.id`), and the tools started for one run (Edit sketch, Create Similar, Continue:
 * their own ids).
 */
export type PdfToolId =
  | 'select'
  | 'pan'
  | typeof PDF_SELECT_TEXT_TOOL
  | PdfHostedToolId
  | PdfMeasureToolId
  | (string & {})

/** The Select text tool's id (its `PdfHostedTool.id`, `PDF_SELECT_TEXT_TOOL_ID`). */
export const PDF_SELECT_TEXT_TOOL = 'pdf-select-text'

/** The hosted tools' ids (the text markup rows share `pdf-text-markup`). */
export type PdfHostedToolId = Exclude<
  PdfMarkupToolId,
  'pdf-text-markup-underline' | 'pdf-text-markup-strikeout'
>

/** One markup tool row: menu label, keys, icon and toolbar place (brief, "Key table"). */
export interface PdfMarkupToolRow {
  id: PdfMarkupToolId
  /** The hosted tool it starts. */
  tool: PdfHostedToolId
  /** The text markup variant it starts with. */
  variant?: PdfTextMarkupVariant
  label: string
  key?: string
  chord?: string
  icon: ColourIconId
  /** The toolbar split button of its variants. */
  menu?: string
  help: string
}

/**
 * The markup tools in the toolbar's order (brief P2-m: Pen, Highlight, Text box, Callout, Cloud,
 * Line, Arrow, Polyline, Polygon, Rectangle, Ellipse, Note), single keys where the table gives
 * them; `R` and `C` also start chords (`RR`, `RL`, `RO`, `RE`; `CO`) and so wait the shared delay.
 */
export const PDF_MARKUP_TOOLS: readonly PdfMarkupToolRow[] = [
  {
    id: 'pdf-pen',
    tool: 'pdf-pen',
    label: 'Pen',
    chord: 'mf',
    icon: 'pen',
    menu: 'pen',
    help: 'Draw freehand',
  },
  {
    id: 'pdf-highlighter',
    tool: 'pdf-highlighter',
    label: 'Highlighter pen',
    chord: 'mh',
    icon: 'highlighter-pen',
    menu: 'pen',
    help: 'Highlight freehand',
  },
  {
    id: 'pdf-text-markup',
    tool: 'pdf-text-markup',
    variant: 'highlight',
    label: 'Text highlight',
    key: 'h',
    chord: 'th',
    icon: 'text-highlight',
    menu: 'text-markup',
    help: 'Highlight the PDF’s text',
  },
  {
    id: 'pdf-text-markup-underline',
    tool: 'pdf-text-markup',
    variant: 'underline',
    label: 'Underline',
    icon: 'underline',
    menu: 'text-markup',
    help: 'Underline the PDF’s text',
  },
  {
    id: 'pdf-text-markup-strikeout',
    tool: 'pdf-text-markup',
    variant: 'strikeout',
    label: 'Strikeout',
    icon: 'strikeout',
    menu: 'text-markup',
    help: 'Strike out the PDF’s text',
  },
  {
    id: 'pdf-text-box',
    tool: 'pdf-text-box',
    label: 'Text box',
    key: 'w',
    chord: 'tx',
    icon: 'text-box',
    help: 'Add a text box',
  },
  {
    id: 'pdf-callout',
    tool: 'pdf-callout',
    label: 'Callout',
    key: 'q',
    chord: 'tc',
    icon: 'callout',
    help: 'Add a callout',
  },
  {
    id: 'pdf-cloud',
    tool: 'pdf-cloud',
    label: 'Cloud',
    key: 'c',
    chord: 'mc',
    icon: 'cloud',
    help: 'Draw a cloud',
  },
  {
    id: 'pdf-line',
    tool: 'pdf-line',
    label: 'Line',
    key: 'l',
    chord: 'ml',
    icon: 'line',
    menu: 'line',
    help: 'Draw a line',
  },
  {
    id: 'pdf-arrow',
    tool: 'pdf-arrow',
    label: 'Arrow',
    key: 'a',
    chord: 'ma',
    icon: 'arrow',
    menu: 'line',
    help: 'Draw an arrow',
  },
  {
    id: 'pdf-polyline',
    tool: 'pdf-polyline',
    label: 'Polyline',
    key: 'n',
    chord: 'mn',
    icon: 'polyline',
    help: 'Draw a polyline',
  },
  {
    id: 'pdf-polygon',
    tool: 'pdf-polygon',
    label: 'Polygon',
    chord: 'mg',
    icon: 'polygon',
    help: 'Draw a polygon',
  },
  {
    id: 'pdf-rectangle',
    tool: 'pdf-rectangle',
    label: 'Rectangle',
    key: 'r',
    chord: 'mr',
    icon: 'rectangle',
    menu: 'rectangle',
    help: 'Draw a rectangle',
  },
  {
    id: 'pdf-ellipse',
    tool: 'pdf-ellipse',
    label: 'Ellipse',
    key: 'e',
    chord: 'me',
    icon: 'ellipse',
    menu: 'rectangle',
    help: 'Draw an ellipse',
  },
  // Paint bucket: in the shapes' split button after Rectangle and Ellipse; in the Markup menu after
  // Polygon and Cloud.
  {
    id: 'pdf-paint-bucket',
    tool: 'pdf-paint-bucket',
    label: 'Paint bucket',
    chord: 'pb',
    icon: 'paint-bucket',
    menu: 'rectangle',
    help: 'Fill a closed shape of the drawing or the markups with a polygon',
  },
  {
    id: 'pdf-note',
    tool: 'pdf-note',
    label: 'Note',
    chord: 'tn',
    icon: 'note',
    help: 'Add a note',
  },
]

/**
 * Runs a markup tool row. With a text selection of the Select text tool, the rows that have a
 * command on it run that instead of starting their tool: a text markup row (Text highlight on `H`
 * and `TH`, Underline, Strikeout) marks the selection up, Note (`TN`) puts a note at it and Callout
 * (`TC`, `Q`) starts its callout. Every other case starts the row's tool.
 */
export function runMarkupToolRow(runtime: PdfActionRuntime, row: PdfMarkupToolRow): void {
  const onSelection = runtime.text.hasSelection()
  if (onSelection && row.variant) runtime.text.markup(row.variant)
  else if (onSelection && row.id === 'pdf-note') runtime.text.note()
  else if (onSelection && row.id === 'pdf-callout') runtime.text.callout()
  else runtime.tools.markup(row.id)
}

/** The text markups as commands on the Select text tool's selection, in the bar's order. */
export const PDF_TEXT_SELECTION_MARKUPS = [
  {
    id: 'text-selection-highlight',
    variant: 'highlight',
    label: 'Highlight',
    icon: 'text-highlight',
  },
  { id: 'text-selection-underline', variant: 'underline', label: 'Underline', icon: 'underline' },
  { id: 'text-selection-strikeout', variant: 'strikeout', label: 'Strikeout', icon: 'strikeout' },
] as const satisfies readonly {
  id: string
  variant: PdfTextMarkupVariant
  label: string
  icon: ColourIconId
}[]

/** Whether a markup row is the running tool (a text markup row: with its variant). */
export const markupToolPressed = (row: PdfMarkupToolRow, state: PdfActionState): boolean =>
  state.tool === row.tool && (!row.variant || state.textVariant === row.variant)

/** A PDF action: the shared definition, its keys in `bindings`. */
export type PdfActionDefinition = ActionDefinition<
  PdfActionState,
  PdfActionRuntime,
  PdfActionState,
  ColourIconId,
  PdfMenu
>

/** Add note and Remove note without a reason from the app: nothing to take them. */
const NO_NOTE_TARGET = 'Select one highlight, underline or strikeout.'
const noteReason = (reason: string | null | undefined) =>
  reason === undefined ? NO_NOTE_TARGET : reason

/** The zoom step of Zoom In and Zoom Out. */
export const PDF_ZOOM_STEP = 1.25

/**
 * Single keys kept for the tools of later phases so the PDF app's keys do not change under the
 * user. `v` was kept for Select, which PDF-2 gives it; none is kept now.
 */
export const PDF_RESERVED_KEYS: readonly string[] = []

/** Icons and keys of the File commands, beside their rows in `PDF_FILE_COMMANDS`. */
const FILE_EXTRAS: Record<PdfFileCommandId, Partial<PdfActionDefinition>> = {
  // Bluebeam's word for a template finds its entries.
  'pdf.file.save-template': { icon: 'save-template', keywords: ['profiles'] },
  'pdf.file.update-template': { icon: 'save-revision', keywords: ['profiles'] },
  'pdf.file.new': {
    icon: 'doc-pdf',
    separator: true,
    bindings: [{ chord: 'nd' }],
    help: { text: 'Start a new PDF of blank pages' },
  },
  'pdf.file.open': { icon: SHARED_COMMAND_ICONS.openPdf },
  'pdf.file.import': {
    icon: 'doc-pdf',
    bindings: [{ chord: 'im' }],
    help: { text: 'Import a PDF or an .auxx backup' },
  },
  'pdf.file.import-takeoff': {
    icon: 'takeoff',
    help: { text: 'Import an On-Screen Takeoff project as a project of PDFs' },
  },
  'pdf.file.export-pdf': {
    icon: SHARED_COMMAND_ICONS.exportPdf,
    bindings: [{ chord: 'ef' }, { mod: true, key: 'e' }, { mod: true, key: 'p' }],
    // ⌘/Ctrl P too, in place of the browser's Print (the app prints by exporting).
    help: { text: 'Export the PDF with its markups' },
  },
  'pdf.file.apply-template': { icon: 'apply-takeoff-template', keywords: ['profiles'] },
  'pdf.file.rename': { icon: 'edit-text' },
  'pdf.file.close': { icon: SHARED_COMMAND_ICONS.closeDocument },
  // The last row of File › Document ▸, after a separator, as the builder's Delete design….
  'pdf.file.trash': { icon: 'delete', separator: true, destructive: true },
}

const NO_DOCUMENT = 'Open a PDF first'
/** Markup editing waits while Edit form runs. */
export const FORM_SESSION_REASON = 'Finish or cancel Edit form first'
/** Why the form commands are off. */
const NO_FORM_FIELDS = 'This PDF has no form fields'
/** Editing waits for the import at open. */
export const PDF_IMPORTING_REASON = 'The markups are still being imported'
/** Drawing tools and Pan wait while a modify tool (Move, Copy, Rotate, Scale, Mirror, Array) runs (brief P2-j). */
const modifyingReason = (state: PdfActionState) =>
  state.modifying ? `Finish or cancel ${state.modifying} first` : null
/** What drawing and editing wait for: the import at open, then a running modify tool. */
const busyReason = (state: PdfActionState) =>
  state.importing
    ? PDF_IMPORTING_REASON
    : state.form?.session
      ? FORM_SESSION_REASON
      : modifyingReason(state)
/** Why a drawing tool cannot start now (Draw zone's, and its + in the Zones section). */
export const toolReason = (state: PdfActionState) =>
  state.hasDocument ? busyReason(state) : NO_DOCUMENT
/** Clip to board: on a board tab it picks a source instead of drawing (BW3), so it always runs there. */
const boardClipReason = (state: PdfActionState) => (state.boardActive ? null : toolReason(state))
const NOTHING_SELECTED = 'Select markups first'
/** The modify tools a sketch session has (`PDF_SKETCH_MODIFY_TOOLS`); the others wait for it. */
export const SKETCH_SESSION_MODIFY_TOOLS: ReadonlySet<string> = new Set([
  'move',
  'copy',
  'array',
  'rotate',
  'scale',
  'mirror',
  'mirror-draw',
  'align',
  'trim',
  'split',
  'offset',
])
export const SKETCH_SESSION_REASON = 'Finish or cancel the sketch first'
/**
 * The markup tools that share a name with a sketch session's Draw tool: disabled while the session
 * runs, as their keys belong to the session's tools (K4).
 */
const SKETCH_NAMESAKE_TOOLS: ReadonlySet<string> = new Set([
  'pdf-rectangle',
  'pdf-ellipse',
  'pdf-line',
])
/**
 * A markup tool's reason: the busy reasons, then the sketch for K2's namesakes. A board tab runs
 * the markup tools it offers (`BOARD_PDF_TOOL_IDS`) on the board.
 */
const markupToolReason = (state: PdfActionState, id: string) =>
  state.boardActive && isBoardPdfToolId(id)
    ? null
    : (toolReason(state) ??
      (state.sketchSession && SKETCH_NAMESAKE_TOOLS.has(id) ? SKETCH_SESSION_REASON : null))
/**
 * The sketch session's Draw tools as keys: the builder's sketch bar keys (`SKETCH_BAR_KEYS`: L
 * Line, R Rectangle, C Circle, A Arc, E Ellipse, K Pick lines, V Modify), live only while a sketch
 * session runs (`session-keys.ts`), where they win over the global letters.
 */
export const PDF_SKETCH_BAR_ACTIONS = [
  { id: 'sketch-bar-line', tool: 'chain' },
  { id: 'sketch-bar-rectangle', tool: 'rectangle' },
  { id: 'sketch-bar-circle', tool: 'circle' },
  { id: 'sketch-bar-arc', tool: 'arc' },
  { id: 'sketch-bar-ellipse', tool: 'ellipse' },
  { id: 'sketch-bar-pick-lines', tool: 'pick' },
  { id: 'sketch-bar-modify', tool: 'modify' },
] as const satisfies readonly { id: string; tool: SketchToolKind | 'modify' }[]

/**
 * Dimension on the Edit sketch tab (ES5). `DI` stays on `pdf-measure`, which routes to the same
 * tool in a session; this button has its own id because an action has one ribbon place and only
 * shows that key.
 */
export const PDF_SKETCH_DIMENSION_ACTION = 'sketch-bar-dimension'
/** Fold on the Edit sketch tab: a varying area's fold lines. */
export const PDF_SKETCH_FOLD_ACTION = 'sketch-bar-fold'
/** Slope arrow on the Edit sketch tab, beside Fold. */
export const PDF_SKETCH_ARROW_ACTION = 'sketch-bar-slope-arrow'
/**
 * The session's modify tools on the Edit sketch tab (ES1, ES6): their own actions, as `modify-*`
 * sit on the Modify tab and an action has one ribbon place (M4). No keys: the chords stay on
 * `modify-*`, which these show (`keysOf`), and no menu or search entry.
 */
export const PDF_SKETCH_MODIFY_ACTIONS = (
  [
    'move',
    'copy',
    'rotate',
    'mirror',
    'mirror-draw',
    'scale',
    'array',
    'trim',
    'split',
    'offset',
    'align',
  ] as const satisfies readonly SketchModifyToolKind[]
).map((tool) => ({ id: `sketch-bar-modify-${tool}`, tool }))
/**
 * Connect (`J`) and Merge points (`⇧J`, ▾ Merge at center) of the sketch session: on the Edit
 * sketch tab after Split, live only in a session (`session-keys.ts`). `J` is a bar key, so it wins
 * over a preset's `J` (Bluebeam's Dynamic Fill) only there and outside sessions nothing changes.
 */
export const PDF_SKETCH_CONNECT_ACTION = 'sketch-connect'
export const PDF_SKETCH_MERGE_ACTION = 'sketch-merge-points'
export const PDF_SKETCH_MERGE_CENTER_ACTION = 'sketch-merge-center'
/** Shorter than the builder's tool names, as on the session's bar. */
const SKETCH_MODIFY_ACTION_LABELS: Readonly<Partial<Record<SketchModifyToolKind, string>>> = {
  array: 'Array',
  mirror: 'Mirror',
}

/** The names of the switch keys' actions (the builder's `BAR_SWITCH_LABELS`). */
const BAR_SWITCH_LABELS: Readonly<Record<BarSwitch, string>> = {
  repeat: 'Repeat',
  single: 'Single',
  multi: 'Multi',
}

/** The tools whose bar offers a Rectangle or Polygon region (Snapshot, Scale region). */
export const PDF_REGION_SHAPE_TOOLS: ReadonlySet<string> = new Set([
  'pdf-snapshot',
  'pdf-scale-region',
  'pdf-board-clip',
])
/** R and P pick the region's shape while one of `PDF_REGION_SHAPE_TOOLS` runs. */
export const PDF_REGION_SHAPE_BAR_ACTIONS = [
  { id: 'region-shape-rectangle', shape: 'rectangle', barKey: 'r', label: 'Rectangle region' },
  { id: 'region-shape-polygon', shape: 'polygon', barKey: 'p', label: 'Polygon region' },
] as const
/**
 * The tools whose drawing takes an Arc mode on `A` outside a sketch session; in a session `A` is
 * the session's Arc (`sketch-bar-arc`).
 */
export const PDF_ARC_MODE_TOOLS: ReadonlySet<string> = new Set([
  'pdf-measure-area',
  'pdf-measure-perimeter',
  'pdf-measure-polylength',
  'pdf-draw-zone',
  'pdf-polyline',
  'pdf-polygon',
])
/** `A` while one of `PDF_ARC_MODE_TOOLS` draws: a key only, live while one runs. */
export const PDF_ARC_MODE_ACTION_ID = 'draw-arc-mode'
const NO_SKETCH_SESSION = 'Edit a sketch first'
/** A tool of the Edit sketch tab: live in a session, pressed while it is the session's tool (ES4). */
const sketchTabAction = (tool: string) => ({
  ...toolChecked((s) => s.sketchTool === tool),
  disabled: (s: PdfActionState) => !s.sketchSession,
  disabledReason: (s: PdfActionState) => (s.sketchSession ? null : NO_SKETCH_SESSION),
})
/** The modify tools Edit form runs on field boxes; the others wait. */
export const FORM_SESSION_MODIFY_TOOLS: ReadonlySet<string> = new Set([
  'move',
  'copy',
  'array',
  'rotate',
  'scale',
  'mirror',
  'mirror-draw',
  'align',
])
/** In Edit form, the Edit commands act on the selected field boxes (FA21). */
const formSelectionReason = (state: PdfActionState) =>
  state.form?.selectionCount ? null : 'Select form fields first'
/** The selection's reason: the field boxes' in Edit form, else the markups'. */
const editSelectionReason = (state: PdfActionState) =>
  state.form?.session ? formSelectionReason(state) : selectionReason(state)
/** A modify tool's reason: in a sketch session the session's own tool (none for the others). */
const modifyToolReason = (
  state: PdfActionState,
  tool: string,
  reason: (state: PdfActionState) => string | null,
) =>
  state.form?.session
    ? FORM_SESSION_MODIFY_TOOLS.has(tool)
      ? null
      : FORM_SESSION_REASON
    : state.sketchSession
      ? SKETCH_SESSION_MODIFY_TOOLS.has(tool)
        ? null
        : SKETCH_SESSION_REASON
      : reason(state)
const selectionReason = (state: PdfActionState) =>
  !state.hasDocument ? NO_DOCUMENT : state.selectionCount ? busyReason(state) : NOTHING_SELECTED
/** Join, Explode, Convert and Reverse: the selection's refusal, then the command's own. */
const lineCommandReason = (state: PdfActionState, command: PdfLineCommand) =>
  selectionReason(state) ?? state.lineCommandReasons?.[command] ?? null
/** Merge, Subtract and Intersect: the selection's refusal, then `combineReason`'s. */
const COMBINE_UNAVAILABLE = 'Select two or more closed shapes to combine.'
const combineActionReason = (state: PdfActionState, operation: PdfCombineOperation) =>
  selectionReason(state) ?? offered(state.combineReasons?.[operation], COMBINE_UNAVAILABLE)
/** A selection command with its own refusal (Create Similar, Edit sketch, the group commands). */
/** The commands of a Linear dimension's string. */
export type PdfDimensionStringCommand = keyof DimensionStringReasons
const PDF_DIMENSION_STRING_ROWS: readonly {
  id: string
  command: PdfDimensionStringCommand
  label: string
  help: string
  icon: ColourIconId
  /** Select string writes nothing: a view-only document and a running edit keep it. */
  edits: boolean
}[] = [
  {
    id: 'dimension-select-string',
    command: 'selectString',
    label: 'Select string',
    help: 'Select the other segments of the selected dimension string',
    icon: 'dimension',
    edits: false,
  },
  {
    id: 'dimension-continue-start',
    command: 'continueStart',
    label: 'Continue from start',
    help: 'Add segments before the start of this dimension string',
    icon: 'dimension',
    edits: true,
  },
  {
    id: 'dimension-continue-end',
    command: 'continueEnd',
    label: 'Continue from end',
    help: 'Add segments after the end of this dimension string',
    icon: 'dimension',
    edits: true,
  },
  {
    id: 'dimension-split',
    command: 'split',
    label: 'Split…',
    help: 'Cut this dimension in two at a point between its witnesses',
    icon: 'split',
    edits: true,
  },
  {
    id: 'dimension-merge',
    command: 'merge',
    label: 'Merge',
    help: 'Make two dimensions that meet on one line one dimension',
    icon: 'merge-points',
    edits: true,
  },
]
const dimensionStringReason = (
  state: PdfActionState,
  row: (typeof PDF_DIMENSION_STRING_ROWS)[number],
) => {
  const reason = offered(
    state.dimensionStringReasons?.[row.command],
    DIMENSION_STRING_MESSAGES.selectLength,
  )
  return row.edits ? editReason(state, reason) : !state.hasDocument ? NO_DOCUMENT : reason
}
/** Add leader and Delete leader without their reasons. */
const ADD_LEADER_UNAVAILABLE = 'Select one text box or callout.'
const DELETE_LEADER_UNAVAILABLE = 'Right-click a leader.'
/** The node and edge menus' icons. */
const NODE_COMMAND_ICONS: Readonly<Record<PdfNodeCommand, ColourIconId>> = {
  'add-node': 'edit-shape',
  'delete-node': 'delete',
  'split-here': 'split',
  'make-arc': 'arc',
  'straighten-edge': 'line',
  'fillet-corner': 'fillet',
}
/** An optional reason: absent (`undefined`) is `unavailable`; null stays null (offered). */
const offered = (reason: string | null | undefined, unavailable: string) =>
  reason === undefined ? unavailable : reason
const editReason = (state: PdfActionState, reason: string | null) =>
  !state.hasDocument ? NO_DOCUMENT : (busyReason(state) ?? reason)
/** Why Label › Value only is not offered (null: it is; absent from the state: nothing to take it). */
const valueOnlyReason = (state: PdfActionState) =>
  state.valueOnlyLabelReason === undefined
    ? 'Select a dimension or a takeoff object.'
    : state.valueOnlyLabelReason
/** Why Reset label position is not offered (absent from the state: no label was moved). */
const resetLabelReason = (state: PdfActionState) =>
  state.resetLabelPositionReason === undefined
    ? 'No label of the selection was moved.'
    : state.resetLabelPositionReason
/** Why Lock (`lock`) or Unlock is not offered: nothing to lock, or nothing locked. */
const lockReason = (state: PdfActionState, lock: boolean) =>
  selectionReason(state) ??
  (lock
    ? state.lockedCount === state.selectionCount
      ? 'The selected markups are locked'
      : null
    : state.lockedCount
      ? null
      : 'No selected markup is locked')
/** Why a guide-line command on the selection is not offered: none selected, or every one locked. */
const guideLineReason = (state: PdfActionState, changes: boolean) =>
  editReason(state, null) ??
  (!state.guideLines?.selected
    ? 'Select guide lines first'
    : changes && !state.guideLines.unlocked
      ? 'The selected guide lines are locked'
      : null)
/** The draw order goes first on the keys it shares with the list keys (`keyFallbackOf`). */
const PDF_EXPAND_KEY_FIRST: Readonly<Record<string, string>> = {
  'list.collapse-all': 'pdf.sendBackward',
  'list.expand-all': 'pdf.bringForward',
}

/** Why a draw order command is not offered: no selection, or the selection's own reason. */
const arrangeReason = (state: PdfActionState, command: PdfArrangeCommand) =>
  selectionReason(state) ?? state.arrangeReasons[command]
/** Why an Align or Distribute row is not offered: no selection, or the selection's own reason. */
const alignReason = (state: PdfActionState, command: PdfAlignCommand) =>
  selectionReason(state) ??
  (state.alignReasons ? alignRowReason(state.alignReasons, command) : null)
/** Why Copy as image is not offered: no selection, or not one image or picture stamp. */
const copyImageReason = (state: PdfActionState) =>
  selectionReason(state) ??
  (state.copyImageReason === undefined ? COPY_IMAGE_REASONS.one : state.copyImageReason)
/** Why Colors… is not offered: no selection, or no snapshot among it. */
const snapshotColorsReason = (state: PdfActionState) =>
  selectionReason(state) ??
  (state.snapshotColorsReason === undefined
    ? SNAPSHOT_COLORS_REASONS.none
    : state.snapshotColorsReason)
/** Why an image command is not offered: no selection, a running modify tool, or its own reason. */
const imageReason = (state: PdfActionState, command: PdfImageCommand) =>
  selectionReason(state) ?? state.imageReasons[command]
/** Why Convert to or Duplicate as is not offered: no selection; Convert, every markup locked. */
const convertReason = (state: PdfActionState, mode: PdfConvertMode) =>
  selectionReason(state) ?? (mode === 'convert' ? state.convertReason : null)
/** The Link tool's id (`PDF_LINK_TOOL_ID` of `src/pdf/tools/link`). */
export const PDF_LINK_ACTION_ID = 'pdf-link'
const NO_LINK_SELECTED = 'Select one link first'
const editLinkReason = (state: PdfActionState) =>
  editReason(state, state.editLinkReason === undefined ? NO_LINK_SELECTED : state.editLinkReason)
const followLinkReason = (state: PdfActionState) =>
  !state.hasDocument
    ? NO_DOCUMENT
    : state.followLinkReason === undefined
      ? NO_LINK_SELECTED
      : state.followLinkReason
const linkBackReason = (state: PdfActionState) =>
  state.linkBack ? null : 'No followed link to go back from'

/** Why ⌥↓ / ⌥↑ cannot step, or null. */
const levelStepReason = (state: PdfActionState, direction: 'down' | 'up'): string | null => {
  const reason = direction === 'down' ? state.levelDownReason : state.levelUpReason
  return reason === undefined ? 'Open a PDF of a project first' : reason
}
/** A command on the Select text tool's selection (Copy text). */
const NO_TEXT_SELECTED = 'Select text first'
const textSelectionReason = (state: PdfActionState) =>
  !state.hasDocument ? NO_DOCUMENT : state.textSelection ? null : NO_TEXT_SELECTED
/** A text markup over the selection: an edit, so it also waits as the drawing tools do. */
const textMarkupReason = (state: PdfActionState) => textSelectionReason(state) ?? busyReason(state)
/** Find next and previous: only in search mode. */
const findReason = (state: PdfActionState) =>
  state.searchMode ? null : 'Type in the search field first (⌘/Ctrl F)'
const selectTextRuns = (state: PdfActionState) => state.tool === PDF_SELECT_TEXT_TOOL
const noDocument = (state: PdfActionState) => !state.hasDocument
const noDocumentReason = (state: PdfActionState) => (state.hasDocument ? null : NO_DOCUMENT)
const DOCUMENT = { disabled: noDocument, disabledReason: noDocumentReason } as const
const noPagePane = (s: PdfActionState) => s.showOriginalColors == null
const chosenPdfAppearance = (s: PdfActionState) =>
  s.pdfAppearance ?? PREFERENCE_DEFINITIONS['general.pdfAppearance'].default
/** Camera commands: a PDF tab or a board tab. */
const noView = (state: PdfActionState) => !state.hasDocument && !state.boardActive
const noViewReason = (state: PdfActionState) => (noView(state) ? NO_DOCUMENT : null)
const VIEW = { disabled: noView, disabledReason: noViewReason } as const
const COMMAND = ['menu'] as const
/** A command that is also an entry of the right-click menu (`src/pdf/context-menu/structure.ts`). */
const CONTEXT = ['menu', 'context'] as const

const pageStepDisabled = (state: PdfActionState, step: 'first' | 'previous' | 'next' | 'last') =>
  !state.hasDocument ||
  state.pageIndex === null ||
  (step === 'first' || step === 'previous'
    ? state.pageIndex <= 0
    : state.pageIndex >= state.pageCount - 1)
const pageStepReason = (state: PdfActionState, step: 'first' | 'previous' | 'next' | 'last') =>
  !state.hasDocument
    ? NO_DOCUMENT
    : state.pageIndex === null
      ? 'The pages are still loading'
      : step === 'first' || step === 'previous'
        ? 'This is the first page'
        : 'This is the last page'

const pageStep = (
  id: string,
  label: string,
  step: 'first' | 'previous' | 'next' | 'last',
  icon: ColourIconId,
  /** The page key, the page view's own (not matched by the app's keys). */
  key: string,
): PdfActionDefinition => ({
  id,
  menu: 'Document',
  label,
  externalKeys: [{ key }],
  icon,
  surfaces: COMMAND,
  disabled: (s) => pageStepDisabled(s, step),
  disabledReason: (s) => pageStepReason(s, step),
  run: (rt) => rt.document.page(step),
})

const LAYOUTS: readonly { preset: WorkspacePreset; label: string }[] = [
  { preset: 'single', label: 'Single view' },
  { preset: 'side-by-side', label: 'Two side by side' },
  { preset: 'stacked', label: 'Two stacked' },
  { preset: 'large-left', label: 'Three · large left' },
  { preset: 'large-right', label: 'Three · large right' },
  { preset: 'large-top', label: 'Three · large top' },
  { preset: 'large-bottom', label: 'Three · large bottom' },
  { preset: 'grid', label: 'Four views' },
]
const LAYOUT_PREFIX = 'Layout: '
/** View › Sync tiles' entries, cut in the submenu. */
const SYNC_TILES_PREFIX = 'Sync tiles: '
const SYNC_TILES_UNAVAILABLE = 'Show two pages tabs in tiles side by side'
const PAGE_MODE_PREFIX = 'Page mode: '
/** View › PDF appearance's choices, cut in the submenu. */
const PDF_APPEARANCE_PREFIX = 'PDF appearance: '
/** The split button's face, whichever choice its icon shows. */
const PDF_APPEARANCE_TEXT = 'PDF appearance'
const COLOR_BY_PREFIX = 'Color by: '
const PATTERN_BY_PREFIX = 'Pattern by: '
/** The category sets View › Color by offers (TK17); more are reached through the Summary. */
export const COLOR_BY_SLOTS = 8

/** The Hide/Isolate commands in menu order: View › Hide/Isolate, the context menu, the bottom bar. */
export const HIDE_ISOLATE_ACTION_IDS: readonly string[] = [
  'hide-element',
  'isolate-element',
  'hide-condition',
  'isolate-condition',
  'isolate-zone',
  'isolate-window',
  'hide-isolate-reset',
]

/** Reveal Hidden and Show: View › Hide/Isolate, Show in the context menu. */
export const REVEAL_HIDDEN_ACTION_IDS: readonly string[] = ['reveal-hidden', 'show-hidden']

/** The View › Hide/Isolate submenu: the commands, the presets (HS7) before Reset, Reveal Hidden. */
const HIDE_ISOLATE_MENU_IDS: readonly string[] = [
  ...HIDE_ISOLATE_ACTION_IDS.slice(0, -1),
  ...DRAWING_PRESET_ACTION_IDS,
  ...HIDE_ISOLATE_ACTION_IDS.slice(-1),
  ...REVEAL_HIDDEN_ACTION_IDS,
]

/** Why a Hide/Isolate command cannot run now, or null. */
const hideIsolateReason = (
  state: PdfActionState,
  command: HideIsolateCommand | 'reset',
): string | null =>
  !state.hasDocument || !state.hideIsolate ? NO_DOCUMENT : state.hideIsolate.reasons[command]

/** Why Isolate zone cannot run now, or null. */
const isolateZoneReason = (state: PdfActionState): string | null =>
  !state.hasDocument || !state.hideIsolate
    ? NO_DOCUMENT
    : state.hideIsolate.isolateZone === undefined
      ? ISOLATE_ZONE_NO_ZONE
      : state.hideIsolate.isolateZone

/** Why the presets cannot run now (HS7), or null. */
const drawingPresetReason = (state: PdfActionState): string | null =>
  !state.hasDocument || !state.hideIsolate ? NO_DOCUMENT : (state.hideIsolate.presets ?? null)

/** The Hide/Isolate commands shared with the builder's temporary hide/isolate (KB2). */
const SHARED_HIDE_COMMANDS: Readonly<Record<HideIsolateCommand, string>> = {
  'hide-element': 'hide.element',
  'isolate-element': 'isolate.element',
  'hide-condition': 'hide.category',
  'isolate-condition': 'isolate.category',
}

/** The line modify tools the builder has too (KB2): Trim/Extend, Split, Knife, Offset, Align. */
const SHARED_LINE_TOOLS: ReadonlySet<string> = new Set([
  'trim',
  'split',
  'knife',
  'offset',
  'align',
])

/** Why Open all notes on page, Close all notes on page or Close all notes has nothing to do. */
function noteOpenReason(state: PdfActionState, scope: 'page' | 'all', open: boolean) {
  if (!state.hasDocument) return NO_DOCUMENT
  const counts = state.notePopups?.[scope]
  if (counts && (open ? counts.closed : counts.open) > 0) return null
  const where = scope === 'page' ? 'on this page' : 'in this PDF'
  return open ? `No closed note ${where}` : `No open note ${where}`
}

/**
 * Open all notes on page, Close all notes on page, Close all notes: View and the right-click menu
 * (the page's there).
 */
const noteOpenAction = (
  id: string,
  label: string,
  scope: 'page' | 'all',
  open: boolean,
): PdfActionDefinition => ({
  id,
  menu: 'View',
  label,
  surfaces: CONTEXT,
  disabled: (s) => noteOpenReason(s, scope, open) !== null,
  disabledReason: (s) => noteOpenReason(s, scope, open),
  run: (rt) => rt.view.setNotePopups?.(scope, open),
})

/** One Hide/Isolate command: View › Hide/Isolate, the context menu's submenu, a chord. */
const hideIsolateAction = (
  id: string,
  chord: string,
  text: string,
  command: HideIsolateCommand,
): PdfActionDefinition => ({
  id,
  agentSafe: true,
  menu: 'View',
  label: (s) => hideIsolateCommandLabel(command, !!s.hideIsolate?.hardens[command]),
  bindings: [{ chord }],
  command: SHARED_HIDE_COMMANDS[command],
  help: { text },
  surfaces: CONTEXT,
  disabled: (s) => hideIsolateReason(s, command) !== null,
  disabledReason: (s) => hideIsolateReason(s, command),
  // The keys refuse a disabled action (`usePdfKeys`); the runtime checks the selection again.
  run: (rt) => rt.hideIsolate?.apply(command),
})

/**
 * The actions a view-only PDF keeps (a cloud viewer's copy): other documents, Export PDF, selection
 * and copying, the select tools, navigation, panels and view settings of this browser, the person's
 * own Tool Chest and signatures, and help. Every other action changes the document and is disabled
 * with the view-only reason; the document's history refuses such an edit anyway
 * (`DocumentHistory.setViewOnly`), so this list is the UI's half only.
 */
const PDF_VIEW_ONLY_ACTIONS: ReadonlySet<string> = new Set([
  'pdf.file.new',
  'pdf.file.open',
  'pdf.file.import',
  'pdf.file.import-takeoff',
  'pdf.file.export-pdf',
  'pdf.file.close',
  'desktop-file-open',
  'desktop-file-save-as',
  'desktop-file-reveal',
  'library',
  'switch-to-design',
  'select',
  'select-text',
  'inspect',
  'hide-similar',
  'pan',
  'select-all',
  // Selection options: personal preferences and session state.
  ...PDF_SELECTION_OPTION_ACTION_IDS,
  'copy-to-clipboard',
  'copy-text',
  'search-text',
  'find',
  'find-next',
  'find-previous',
  'image-copy',
  'copy-link-target',
  'follow-link',
  'link-back',
  'level-down',
  'level-up',
  'go-to-page',
  'go-to-sheet',
  'zoom-in',
  'zoom-out',
  'actual-size',
  'fit-page',
  'fit-width',
  'rotate-view-counterclockwise',
  'rotate-view-clockwise',
  'cover-page',
  'show-header-footers',
  'show-links',
  'show-note-popups',
  'link-previews',
  'crosshairs',
  'show-scale-regions',
  'hide-measurement-values',
  'show-edge-tags',
  ...HIDE_ISOLATE_MENU_IDS,
  'hide-taken-off',
  ...TILE_WINDOW_ACTION_IDS,
  ...DOCUMENT_WINDOW_ACTION_IDS,
  'left-panel',
  'inspector',
  'comments',
  'markups-list',
  'markup-properties',
  'takeoff-summary',
  'drawing-index',
  'estimate-cost',
  'agent-activity',
  'takeoff-guide',
  'takeoff-3d',
  'takeoff-workbook',
  'project-changes',
  // The Agent panel: a view-only PDF can still be asked about (its edits are refused as any).
  'agent-panel',
  'ask-agent',
  'show-drawing-index',
  'show-model-on-sheet',
  ...PDF_OVERLAY_MENU_IDS,
  'tool-chest',
  'tool-set-from-document',
  'tool-set-from-pdf-file',
  'import-tool-sets',
  'export-tool-sets',
  'signatures',
  'pdf-author',
  KEYBOARD_SETTINGS_ACTION_ID,
  // The Help center, About and Performance change nothing in the document.
  ...PDF_HELP_PANEL_ACTIONS.map(({ id }) => id),
  PDF_GETTING_STARTED_ACTION_ID,
  PDF_OPEN_SAMPLE_ACTION_ID,
  // The home screen and the first-run wizard.
  'home',
  'set-up-auxx',
  ...PDF_TUTORIALS.map(({ id }) => pdfTutorialActionId(id)),
])
/** Whether a view-only PDF keeps action `id` (`PDF_VIEW_ONLY_ACTIONS`, recent files, page modes, layouts). */
export const pdfViewOnlyAllows = (id: string): boolean =>
  PDF_VIEW_ONLY_ACTIONS.has(id) ||
  id.startsWith('open-recent-') ||
  id.startsWith('page-mode-') ||
  id.startsWith('layout-') ||
  id.startsWith(PDF_APPEARANCE_ACTION_PREFIX) ||
  id === SHOW_ORIGINAL_COLORS_ACTION_ID
/** The reason a view-only PDF's editing actions show. */
export const PDF_VIEW_ONLY_REASON = 'This PDF is view only'
/**
 * The reason a project's Sheets tab with no sheet to show (its "No sheets" stand-in page) refuses
 * and disables the actions a view-only PDF does: there is no page to draw on.
 */
export const PDF_NO_SHEETS_REASON = 'No sheets to edit: bring in drawings first'

/** The actions opening a tile of the bottom strip, in the status bar's Tiles menu's order. */
export const PDF_STRIP_TILE_ACTION_IDS: readonly string[] = [
  'markups-list',
  'takeoff-summary',
  'drawing-index',
  'estimate-cost',
  'agent-activity',
  'takeoff-guide',
  'takeoff-3d',
  'project-changes',
]

/**
 * The PDF tools and commands a board tab never runs: Measure, Dimension, Calibrate and Takeoff,
 * Link, the form tools, the text selection tools, the modify tools and the markup tools the board
 * does not offer (`BOARD_PDF_TOOL_IDS`), and Rotate view (BW4). On a board tab they are hidden from
 * the toolbars, disabled in the menus and their keys do nothing (`pdfKeyLive`), so none of them
 * starts on the PDF behind the board.
 */
export const PDF_NOT_ON_BOARD_IDS: ReadonlySet<string> = new Set([
  ...PDF_MEASURE_TOOLS.map((row) => row.id),
  'pdf-draw-zone',
  'pdf-tag-edges',
  PDF_LINK_ACTION_ID,
  'batch-link',
  ...PDF_FORM_ACTIONS.map((action) => action.id),
  'select-text',
  'inspect',
  'hide-similar',
  'copy-text',
  ...PDF_TEXT_SELECTION_MARKUPS.map((row) => row.id),
  'text-selection-note',
  'text-selection-callout',
  'text-selection-replace',
  ...PDF_MARKUP_TOOLS.filter((row) => !isBoardPdfToolId(row.id)).map((row) => row.id),
  'pdf-stamp',
  'pdf-image',
  'pdf-snapshot',
  'pdf-signature',
  'modify-move',
  'modify-copy',
  'modify-rotate',
  'modify-scale',
  'modify-mirror',
  'modify-mirror-draw',
  'modify-array',
  'modify-trim',
  'modify-split',
  'modify-knife',
  'pdf-combine',
  'modify-offset',
  'modify-align',
  'modify-fillet',
  'join',
  'explode',
  'convert-polygon',
  'convert-polyline',
  'reverse',
  ...PDF_COMBINE_ACTION_IDS,
  ...PDF_ARRANGE_ROWS.map((row) => row.id),
  ...PDF_ALIGN_ROWS.map((row) => row.id),
  'rotate-view-counterclockwise',
  'rotate-view-clockwise',
])
/** The scene toolbar's buttons a board leaves out but whose keys it keeps (BW4, Q5: Fit width). */
const BOARD_HIDDEN_BUTTON_IDS: ReadonlySet<string> = new Set(['fit-width'])
export const NOT_ON_BOARD_REASON = 'Not on a detail board: switch to a PDF tab'

/**
 * The actions a sheet store may not offer: each names the store capability it needs and what it is
 * called in the store's message. A project's sheets tab hides their buttons and disables their menu
 * rows with `sheetStoreUnavailableMessage`; no action asks which mode it is in.
 */
const CAPABILITY_ACTIONS: Readonly<
  Record<
    string,
    { capability: SheetStoreCapability | readonly SheetStoreCapability[]; what: string }
  >
> = {
  'insert-pages-from-images': { capability: 'insertPages', what: 'Inserting pages' },
  'slip-sheet': { capability: 'slipSheet', what: 'Slip sheets' },
  'headers-footers': { capability: 'headerFooters', what: 'Headers and footers' },
  'show-header-footers': { capability: 'headerFooters', what: 'Headers and footers' },
  'reset-form': { capability: 'forms', what: 'Form fields' },
  'highlight-form-fields': { capability: 'forms', what: 'Form fields' },
  'edit-form': { capability: 'forms', what: 'Form fields' },
  'edit-form-field': { capability: 'forms', what: 'Form fields' },
  // A snapshot is cut from the page's own file; page labels are written into the page list.
  'pdf-snapshot': { capability: 'snapshotSourceBytes', what: 'Snapshot' },
  'document-page-labels-from-region': {
    capability: PAGE_LIST_CAPABILITIES,
    what: 'Changing page labels',
  },
}
/** The capability an action needs (form actions by their `form-` ids), or undefined. */
export const actionCapability = (id: string) =>
  CAPABILITY_ACTIONS[id] ??
  (id.startsWith('form-') ? { capability: 'forms' as const, what: 'Form fields' } : undefined)

/** Why the active store cannot run action `id` now, or null (no store: nothing refused here). */
export function capabilityReason(state: PdfActionState, id: string): string | null {
  const needed = actionCapability(id)
  return needed ? capabilityRefusal(state.capabilities, needed.capability, needed.what) : null
}

/** The table's actions under the active store's capabilities (`capabilityReason`). */
const withStoreCapabilities = (definitions: readonly PdfActionDefinition[]) =>
  definitions.map((definition): PdfActionDefinition => {
    if (!actionCapability(definition.id)) return definition
    const { toolbar, disabled, disabledReason, id } = definition
    return {
      ...definition,
      ...(toolbar && {
        toolbar: {
          ...toolbar,
          hidden: (s) => capabilityReason(s, id) !== null || !!toolbar.hidden?.(s),
        },
      }),
      disabled: (s) => capabilityReason(s, id) !== null || !!disabled?.(s),
      disabledReason: (s) => capabilityReason(s, id) ?? disabledReason?.(s) ?? null,
    }
  })

/** The board visibility of the table's actions (BW2, BW4): `PDF_NOT_ON_BOARD_IDS` off on a board. */
const withBoardChrome = (definitions: readonly PdfActionDefinition[]) =>
  definitions.map((definition): PdfActionDefinition => {
    const notOnBoard = PDF_NOT_ON_BOARD_IDS.has(definition.id)
    if (!notOnBoard && !BOARD_HIDDEN_BUTTON_IDS.has(definition.id)) return definition
    const { toolbar, disabled, disabledReason } = definition
    return {
      ...definition,
      ...(toolbar && {
        toolbar: { ...toolbar, hidden: (s) => !!s.boardActive || !!toolbar.hidden?.(s) },
      }),
      ...(notOnBoard && {
        disabled: (s) => !!s.boardActive || !!disabled?.(s),
        disabledReason: (s) =>
          s.boardActive ? NOT_ON_BOARD_REASON : (disabledReason?.(s) ?? null),
      }),
    }
  })

/**
 * The ribbon places of the table's actions (`ribbon-tabs.ts`): File's and Help's entries live in
 * File and the settings tile's Help (`home`); every other menu entry is a button (`toolbar.tab`,
 * `group`, `order`, `size`, `menu` from the table; a menu-only action gets a slot from its own
 * state) or a row of its group's list (`ribbon`). The scene toolbar's slots (Select, Pan, Undo,
 * Redo, the camera; M14) stay as they are beside a list place.
 */
const withPdfRibbonPlaces = (definitions: readonly PdfActionDefinition[]) => {
  const places = pdfRibbonPlaces()
  return offeredActions(definitions).map((definition): PdfActionDefinition => {
    if (definition.menu === 'File' || definition.menu === 'Help')
      return { ...definition, home: definition.menu === 'File' ? 'file' : 'help' }
    const place = places.get(definition.id)
    if (!place) return definition
    if (place.kind === 'list')
      return {
        ...definition,
        ribbon: {
          tab: place.tab,
          group: place.group,
          ...(place.section !== undefined ? { section: place.section } : {}),
        },
      }
    const { visible, disabled, disabledReason, checked, label } = definition
    const base: Partial<NonNullable<PdfActionDefinition['toolbar']>> = definition.toolbar ?? {
      ...(typeof label === 'function' ? { label } : {}),
      ...(visible ? { hidden: (s: PdfActionState) => !visible(s) } : {}),
      disabled: (s: PdfActionState) => !!disabled?.(s),
      ...(disabledReason ? { disabledReason } : {}),
      ...(checked ? { pressed: checked } : {}),
    }
    // The table decides the split button: a slot's old `menu` goes unless the table names one.
    const { menu: _menu, group: _group, disabled: slotDisabled, ...slot } = base
    return {
      ...definition,
      ...(!definition.icon && place.icon ? { icon: place.icon } : {}),
      ...(place.submenu
        ? { ribbon: { tab: place.tab, group: place.group, section: place.submenu, submenu: true } }
        : {}),
      toolbar: {
        ...slot,
        disabled: slotDisabled ?? (() => false),
        tab: place.tab,
        group: place.group,
        order: place.order,
        ...(place.size ? { size: place.size } : {}),
        ...(place.menu ? { menu: place.menu } : {}),
        ...(place.picture ? { picture: place.picture } : {}),
      },
    }
  })
}

/**
 * The command toggling one pick group: "Pick zones" …, checked while the group is pickable.
 */
const pickGroupAction = (group: PdfPickGroupId): PdfActionDefinition => {
  const label = PDF_PICK_GROUP_LABELS[group].toLowerCase()
  return {
    id: pdfPickGroupActionId(group),
    agentSafe: true,
    menu: 'Edit',
    label: `Pick ${label}`,
    help: { text: `Turn picking ${label} on or off (Selection options)` },
    surfaces: COMMAND,
    checked: (s) => !s.excludedPickGroups?.includes(group),
    run: () => setPdfPickGroupPickable(group, !pdfPickGroupPickable(group)),
  }
}

export const PDF_ACTION_DEFINITIONS: readonly PdfActionDefinition[] = withStoreCapabilities(
  withBoardChrome(
    withPdfRibbonPlaces([
      // File's order and groups are `PDF_MENU_LAYOUT`'s: New PDF, Library and Open ▸ | Save, Save
      // As | Import ▸, Export ▸ | Document ▸, Close Document.
      {
        id: 'library',
        command: 'library',
        menu: 'File',
        label: 'Library',
        icon: 'doc-folder',
        // ⌘/Ctrl O opens the library, as in the builder (`isOpenDesign`), in a browser and on desktop.
        bindings: [{ mod: true, key: 'o' }],
        help: { text: 'Open the library' },
        surfaces: COMMAND,
        visible: (s) => s.canOpenLibrary,
        run: (rt) => rt.file.library(),
      },
      // File: the session's commands (`PDF_FILE_COMMANDS`). Open PDF sits in File › Open
      // (`openSubmenu`): the documents opened last, then Open PDF and, on desktop, Open file.
      ...PDF_FILE_COMMANDS.flatMap((command): PdfActionDefinition[] => {
        const action: PdfActionDefinition = {
          id: command.id,
          menu: 'File',
          // Menu labels carry no trailing "…" (UI style guide, section 7).
          label: command.label.replace(/…$/, ''),
          ...(command.separator ? { separator: true } : {}),
          ...FILE_EXTRAS[command.id],
          surfaces: COMMAND,
          ...(command.shown ? { visible: (s) => !s.fileHidden?.has(command.id) } : {}),
          disabled: (s) => s.fileReasons[command.id] !== null,
          disabledReason: (s) => s.fileReasons[command.id],
          run: (rt) => rt.file.run(command.id),
        }
        // Close: ⌘/Ctrl W on desktop only (in a browser it closes the tab), as Close Design.
        if (command.id === 'pdf.file.close')
          return [
            { ...action, visible: (s) => !s.userFiles && !s.fileHidden?.has(command.id) },
            {
              ...action,
              id: 'desktop-file-close',
              command: 'file.close',
              bindings: [{ mod: true, key: 'w' }],
              help: { text: 'Close the PDF (desktop app)' },
              visible: (s) => !!s.userFiles && !s.fileHidden?.has(command.id),
              // DW13: with no tab left the window closes, so ⌘W stays live without a tab.
              disabled: (s) => s.fileReasons[command.id] !== null && !closeWindowOffered(),
              disabledReason: (s) => (closeWindowOffered() ? null : s.fileReasons[command.id]),
              run: (rt) => void closeTabThenWindow(() => rt.file.run(command.id)),
            },
            // File › Home: the home screen; hidden where there is none.
            {
              id: 'home',
              menu: 'File',
              label: 'Home',
              surfaces: COMMAND,
              visible: () => homeAvailable(),
              run: () => goHome(),
            },
          ]
        if (command.id !== 'pdf.file.open') return [action]
        return [
          ...RECENT_SLOTS.map(
            (slot): PdfActionDefinition => ({
              id: recentActionId(slot),
              menu: 'File',
              label: (s) => s.recentDocuments?.[slot] ?? '',
              surfaces: COMMAND,
              visible: (s) => slot < (s.recentDocuments?.length ?? 0),
              run: (rt) => rt.file.openRecent(slot),
            }),
          ),
          { ...action, separator: true },
          // Desktop (desktop app plan, D5): documents are files; the system's Open dialog.
          {
            id: 'desktop-file-open',
            menu: 'File',
            label: 'Open file',
            icon: 'doc-folder-open',
            surfaces: COMMAND,
            visible: (s) => !!s.userFiles,
            run: (rt) => rt.file.documentFile?.open(),
          },
        ]
      }),
      // Project sheets: a PDF added to a project as sheets, and on desktop the project archive with
      // its sheet files. The sheets export from File › Export PDF…. Add to project sits in File ›
      // Document ▸, the archive in Import ▸ and Export ▸.
      {
        id: 'project-add-pdf',
        menu: 'File',
        label: 'Add to project',
        icon: 'doc-project',
        help: { text: 'Split this PDF into a project’s sheets, its markups with them' },
        surfaces: COMMAND,
        visible: (s) => !!s.projectSheets?.addable,
        run: (rt) => rt.file.project?.addToProject(),
      },
      {
        id: 'project-archive-export',
        menu: 'File',
        label: 'Export project archive',
        icon: 'export-project',
        help: { text: 'The project with its sheet files and markups as one .auxx file' },
        surfaces: COMMAND,
        visible: (s) => !!s.projectSheets?.tab && s.projectSheets.archives,
        run: (rt) => rt.file.project?.exportArchive(),
      },
      {
        id: 'project-archive-import',
        menu: 'File',
        label: 'Import project archive',
        icon: 'doc-project',
        help: { text: 'A project archive (.auxx) with its sheet files' },
        surfaces: COMMAND,
        visible: (s) => !!s.projectSheets?.archives,
        run: (rt) => rt.file.project?.importArchive(),
      },
      // Desktop (desktop app plan, D5): ⌘S and ⇧⌘S are taken by the desktop document host before the
      // app sees them; these rows put them in the File menu.
      {
        id: 'desktop-file-save',
        command: 'file.save',
        // The desktop file layer's key (`document-files.ts`), taken before the app's.
        externalKeys: [{ mod: true, key: 's' }],
        menu: 'File',
        label: 'Save',
        separator: true,
        icon: SHARED_COMMAND_ICONS.save,
        surfaces: COMMAND,
        visible: (s) => !!s.userFiles,
        ...DOCUMENT,
        run: (rt) => rt.file.documentFile?.save(),
      },
      {
        id: 'desktop-file-save-as',
        command: 'file.save-as',
        externalKeys: [{ mod: true, shift: true, key: 's' }],
        menu: 'File',
        label: 'Save As',
        icon: SHARED_COMMAND_ICONS.saveAs,
        surfaces: COMMAND,
        visible: (s) => !!s.userFiles,
        ...DOCUMENT,
        run: (rt) => rt.file.documentFile?.saveAs(),
      },
      {
        id: 'desktop-file-reveal',
        menu: 'File',
        label: 'Show in Folder',
        icon: SHARED_COMMAND_ICONS.revealInFolder,
        surfaces: COMMAND,
        visible: (s) => !!s.userFiles,
        ...DOCUMENT,
        run: (rt) => rt.file.documentFile?.reveal(),
      },
      // The cloud: the active PDF to one of the person's organizations; in File › Document ▸.
      {
        id: 'move-to-organization',
        menu: 'File',
        label: 'Move to workspace…',
        icon: SHARED_COMMAND_ICONS.moveToWorkspace,
        surfaces: COMMAND,
        visible: (s) => !!s.canMoveToOrganization,
        ...DOCUMENT,
        run: (rt) => rt.file.moveToOrganization?.(),
      },
      // Form data in File › Export ▸ and Import ▸ (`FA-l`).
      ...(
        [
          [
            'csv',
            'Export form data as CSV',
            'The form values as one header row of names and one row',
          ],
          ['fdf', 'Export form data as FDF', 'The form values as FDF (Acrobat form data)'],
          ['xfdf', 'Export form data as XFDF', 'The form values as XFDF (XML form data)'],
        ] as const
      ).map(
        ([format, label, text], index): PdfActionDefinition => ({
          id: `form-data-export-${format}`,
          menu: 'File',
          label,
          icon: format === 'csv' ? 'export-spreadsheet' : 'form-fields',
          ...(index === 0 ? { separator: true } : {}),
          help: { text },
          surfaces: COMMAND,
          disabled: (s) => !s.hasDocument || !s.hasFormFields,
          disabledReason: (s) =>
            !s.hasDocument ? NO_DOCUMENT : s.hasFormFields ? null : NO_FORM_FIELDS,
          run: (rt) => rt.document.exportFormData?.(format),
        }),
      ),
      {
        id: 'form-data-export-set-csv',
        menu: 'File',
        label: 'Export project form data as CSV',
        icon: 'export-spreadsheet',
        help: { text: 'The form values of every PDF of the project, one CSV row each' },
        surfaces: COMMAND,
        visible: (s) => !!s.set,
        run: (rt) => rt.document.exportSetFormData?.(),
      },
      {
        id: 'form-data-import',
        menu: 'File',
        label: 'Import form data',
        icon: 'form-fields',
        separator: true,
        help: {
          text: 'Fill the form from CSV, FDF or XFDF by field name (one undo step)',
        },
        surfaces: COMMAND,
        disabled: (s) => !s.hasDocument || !s.hasFormFields || !!busyReason(s),
        disabledReason: (s) =>
          !s.hasDocument ? NO_DOCUMENT : !s.hasFormFields ? NO_FORM_FIELDS : busyReason(s),
        run: (rt) => rt.document.importFormData?.(),
      },
      // Edit
      {
        id: 'undo',
        command: 'undo',
        menu: 'Edit',
        label: 'Undo',
        bindings: [{ mod: true, key: 'z' }],
        help: { text: 'Undo' },
        icon: SHARED_COMMAND_ICONS.undo,
        surfaces: COMMAND,
        disabled: (s) => !s.canUndo,
        toolbar: { group: 'history', disabled: (s) => !s.canUndo },
        run: (rt) => rt.history.undo(),
      },
      {
        id: 'redo',
        command: 'redo',
        menu: 'Edit',
        label: 'Redo',
        bindings: [
          { mod: true, key: 'z', shift: true },
          { mod: true, key: 'y' },
        ],
        help: { text: 'Redo' },
        icon: SHARED_COMMAND_ICONS.redo,
        surfaces: COMMAND,
        disabled: (s) => !s.canRedo,
        toolbar: { group: 'history', disabled: (s) => !s.canRedo },
        run: (rt) => rt.history.redo(),
      },
      {
        id: 'cut',
        command: 'clipboard.cut',
        menu: 'Edit',
        label: 'Cut',
        separator: true,
        bindings: [{ mod: true, key: 'x' }],
        icon: 'cut',
        surfaces: CONTEXT,
        disabled: (s) => editSelectionReason(s) !== null,
        disabledReason: editSelectionReason,
        run: (rt) => rt.edit.cut(),
      },
      {
        id: 'copy-to-clipboard',
        command: 'clipboard.copy',
        menu: 'Edit',
        label: 'Copy to Clipboard',
        bindings: [{ mod: true, key: 'c' }],
        icon: 'copy-clipboard',
        surfaces: CONTEXT,
        // ⌘/Ctrl C copies the text selection while the Select text tool holds one.
        disabled: (s) => !s.textSelection && editSelectionReason(s) !== null,
        disabledReason: (s) => (s.textSelection ? null : editSelectionReason(s)),
        run: (rt) => (rt.text.hasSelection() ? rt.text.copy() : rt.edit.copy()),
      },
      // Copy and Cut with Base Point: the base point is picked; on the Edit menu and in the command
      // search, not on the right-click menu.
      {
        id: 'pdf-clipboard-copy-base-point',
        command: 'clipboard.copy-base-point',
        menu: 'Edit',
        label: 'Copy with Base Point',
        bindings: [{ mod: true, key: 'c', shift: true }],
        help: { text: 'Copy the selected markups with a picked base point' },
        icon: 'copy-clipboard',
        surfaces: COMMAND,
        disabled: (s) => selectionReason(s) !== null,
        disabledReason: selectionReason,
        run: (rt) => rt.edit.copyWithBasePoint(),
      },
      {
        id: 'pdf-clipboard-cut-base-point',
        command: 'clipboard.cut-base-point',
        menu: 'Edit',
        label: 'Cut with Base Point',
        bindings: [{ mod: true, key: 'x', shift: true }],
        help: { text: 'Cut the selected markups with a picked base point' },
        icon: 'cut',
        surfaces: COMMAND,
        disabled: (s) => selectionReason(s) !== null,
        disabledReason: selectionReason,
        run: (rt) => rt.edit.cutWithBasePoint(),
      },
      // The Select text tool's commands, listed while it runs: its bar's buttons, and the same
      // actions for the menu and the command search.
      {
        id: 'copy-text',
        // ⌘/Ctrl C copies the selected text where Select text runs (`copy-to-clipboard` routes it).
        keysOf: 'copy-to-clipboard',
        menu: 'Edit',
        label: 'Copy text',
        help: {
          text: 'With Select text: copy the selected text, as text and as a text box to paste here',
        },
        icon: 'copy-clipboard',
        surfaces: COMMAND,
        visible: selectTextRuns,
        disabled: (s) => textSelectionReason(s) !== null,
        disabledReason: textSelectionReason,
        run: (rt) => rt.text.copy(),
      },
      ...PDF_TEXT_SELECTION_MARKUPS.map(
        ({ id, variant, label, icon }): PdfActionDefinition => ({
          id,
          repeatable: true,
          menu: 'Edit',
          label,
          icon,
          surfaces: COMMAND,
          visible: selectTextRuns,
          disabled: (s) => textMarkupReason(s) !== null,
          disabledReason: textMarkupReason,
          run: (rt) => rt.text.markup(variant),
        }),
      ),
      {
        // Find as Find with the selection: the selection in the field, focused.
        id: 'search-text',
        menu: 'Edit',
        label: 'Search for text',
        icon: 'find',
        surfaces: COMMAND,
        visible: selectTextRuns,
        disabled: (s) => textSelectionReason(s) !== null,
        disabledReason: textSelectionReason,
        run: (rt) => rt.text.search(),
      },
      {
        // `TN` and `TC` reach these through the Note and Callout rows (`runMarkupToolRow`, T4).
        id: 'text-selection-note',
        menu: 'Edit',
        label: 'Note',
        icon: 'note',
        surfaces: COMMAND,
        visible: selectTextRuns,
        disabled: (s) => textMarkupReason(s) !== null,
        disabledReason: textMarkupReason,
        run: (rt) => rt.text.note(),
      },
      {
        id: 'text-selection-callout',
        menu: 'Edit',
        label: 'Callout',
        icon: 'callout',
        surfaces: COMMAND,
        visible: selectTextRuns,
        disabled: (s) => textMarkupReason(s) !== null,
        disabledReason: textMarkupReason,
        run: (rt) => rt.text.callout(),
      },
      {
        // pdf-text-reuse.md, `PTR-3`: a cover in markups, not a change to the file.
        id: 'text-selection-replace',
        menu: 'Edit',
        label: 'Replace text',
        help: {
          text: 'Cover the selected text with a box in the page’s color and a text box to type in. The PDF’s own text stays underneath: search, other viewers and deleting the cover show it again',
        },
        icon: 'find-replace',
        surfaces: COMMAND,
        visible: selectTextRuns,
        disabled: (s) => textMarkupReason(s) !== null,
        disabledReason: textMarkupReason,
        run: (rt) => rt.text.replace(),
      },
      {
        id: 'paste',
        command: 'clipboard.paste',
        menu: 'Edit',
        label: 'Paste',
        bindings: [{ mod: true, key: 'v' }],
        help: {
          text: 'Paste a copied image or markups at the cursor, else in place',
        },
        icon: 'paste',
        surfaces: CONTEXT,
        disabled: (s) =>
          !s.hasDocument || !(s.form?.session ? s.form.canPaste : s.canPaste) || !!s.modifying,
        disabledReason: (s) =>
          !s.hasDocument
            ? NO_DOCUMENT
            : !s.canPaste
              ? 'The clipboard holds no markups'
              : modifyingReason(s),
        run: (rt) => rt.edit.paste(),
      },
      // Paste Special: ⌘/Ctrl V pastes at once; ⇧⌘/Ctrl V opens the paste options.
      {
        id: 'pdf-paste-special',
        menu: 'Edit',
        label: 'Paste Special…',
        bindings: [{ mod: true, key: 'v', shift: true }],
        help: {
          text: 'Paste Special: at the cursor, in place, or aligned to pages',
        },
        icon: 'paste',
        surfaces: COMMAND,
        disabled: (s) => !s.hasDocument || !s.canPaste || !!s.modifying,
        disabledReason: (s) =>
          !s.hasDocument
            ? NO_DOCUMENT
            : !s.canPaste
              ? 'The clipboard holds no markups'
              : modifyingReason(s),
        run: (rt) => rt.edit.pasteSpecial(),
      },
      // Paste Special's Aligned to current page as its own command: on the Edit menu, the ribbon's
      // list and the page's right-click menu beside Paste.
      {
        id: 'pdf-paste-current-page',
        menu: 'Edit',
        label: 'Paste Aligned to Current Page',
        help: {
          text: 'Paste on this page, aligned to the page the markups were copied from',
        },
        icon: 'paste',
        surfaces: CONTEXT,
        disabled: (s) => !s.hasDocument || !s.canPaste || !!s.modifying,
        disabledReason: (s) =>
          !s.hasDocument
            ? NO_DOCUMENT
            : !s.canPaste
              ? 'The clipboard holds no markups'
              : modifyingReason(s),
        run: (rt) => rt.edit.pasteCurrentPage(),
      },
      // Paste at paper size: ⌘/Ctrl V keeps real size between pages of different scales; ⌥⌘/Ctrl V
      // pastes as before, at the copy's paper size.
      {
        id: 'pdf-paste-paper-size',
        menu: 'Edit',
        label: 'Paste at Paper Size',
        bindings: [{ mod: true, key: 'v', code: 'KeyV', alt: true }],
        help: {
          text: 'Paste at the cursor at paper size, not scaled to keep real size',
        },
        icon: 'paste',
        surfaces: COMMAND,
        disabled: (s) => !s.hasDocument || !s.canPaste || !!s.modifying,
        disabledReason: (s) =>
          !s.hasDocument
            ? NO_DOCUMENT
            : !s.canPaste
              ? 'The clipboard holds no markups'
              : modifyingReason(s),
        run: (rt) => rt.edit.pastePaperSize(),
      },
      {
        id: 'delete',
        command: 'delete',
        menu: 'Edit',
        label: 'Delete Selected',
        bindings: [{ key: 'Delete' }, { key: 'Backspace' }],
        help: { text: 'Delete the selected markups' },
        icon: 'delete',
        surfaces: CONTEXT,
        disabled: (s) => editSelectionReason(s) !== null,
        disabledReason: editSelectionReason,
        run: (rt) => rt.edit.delete(),
      },
      ...pdfSelectionFilterActions(modifyingReason),
      // Selection options as commands: Select Multiple (`SM`, PSO3), a toggle per pick group, a row
      // per preset and Reset, bindable in Preferences › Keyboard and found by ⌘K and `/`, with no
      // keys but `SM`. Personal preferences and session state, not document edits, so a view-only
      // PDF keeps them.
      {
        id: PDF_SELECT_MULTIPLE_ACTION_ID,
        menu: 'Edit',
        label: 'Select Multiple',
        bindings: [{ chord: 'sm' }],
        help: {
          text: 'Each click adds to the selection; a click on a selected markup takes it out',
        },
        surfaces: COMMAND,
        checked: (s) => !!s.selectMultiple,
        run: (rt) => rt.selection?.toggleMultiple(),
      },
      ...PDF_PICK_GROUPS.filter((group) => group.id !== 'guide-lines').map((group) =>
        pickGroupAction(group.id),
      ),
      ...PDF_PICK_PRESETS.map(
        (preset): PdfActionDefinition => ({
          id: pdfPickPresetActionId(preset.id),
          agentSafe: true,
          menu: 'Edit',
          label: `Pickable: ${preset.label}`,
          help: { text: `Pick only what ${preset.label} lists (Selection options)` },
          surfaces: COMMAND,
          checked: (s) => matchingPdfPreset(s.excludedPickGroups ?? []) === preset.id,
          run: () => setPdfPickPreset(preset),
        }),
      ),
      {
        id: PDF_RESET_SELECTION_OPTIONS_ACTION_ID,
        menu: 'Edit',
        label: 'Reset selection options',
        help: { text: 'Every pick group back on and every selection switch back to its default' },
        surfaces: COMMAND,
        // PSO13: the stored switches, and the session's Select Multiple turned off.
        run: (rt) => {
          resetPdfSelectionOptions()
          rt.selection?.setMultiple(false)
        },
      },
      // Find: ⌘/Ctrl F in every keymap, never the browser's find bar (`usePdfFindKeys`); Find next
      // and previous step the text hits while search mode lasts, with ⌘/Ctrl G and ⇧⌘/Ctrl G as
      // search-mode bindings over Group and Ungroup (FN2, FN15).
      {
        id: 'find',
        menu: 'Edit',
        label: 'Find',
        bindings: [{ mod: true, key: 'f' }],
        help: { text: 'Search the pages, bookmarks, text and markups (the selected text first)' },
        icon: 'find',
        surfaces: COMMAND,
        run: (rt) => rt.find?.open(),
      },
      {
        id: 'find-next',
        agentSafe: true,
        menu: 'Edit',
        label: 'Find next',
        bindings: [{ mod: true, key: 'g', while: 'search' }, { key: 'F3' }],
        externalKeys: [{ key: 'Enter' }],
        help: { text: 'The next text hit of the search (Enter in the search field)' },
        icon: 'move-down',
        surfaces: COMMAND,
        disabled: (s) => findReason(s) !== null,
        disabledReason: findReason,
        run: (rt) => rt.find?.step(1),
      },
      {
        id: 'find-previous',
        agentSafe: true,
        menu: 'Edit',
        label: 'Find previous',
        bindings: [
          { mod: true, key: 'g', shift: true, while: 'search' },
          { key: 'F3', shift: true },
        ],
        externalKeys: [{ key: 'Enter', shift: true }],
        help: { text: 'The previous text hit of the search (⇧Enter in the search field)' },
        icon: 'move-up',
        surfaces: COMMAND,
        disabled: (s) => findReason(s) !== null,
        disabledReason: findReason,
        run: (rt) => rt.find?.step(-1),
      },
      ...(
        [
          ['move', 'Move', 'mv', 'move', 'Move the selected markups'],
          // `CC` as in the builder (chordAliases there).
          ['copy', 'Copy', 'co', 'copy', 'Copy the selected markups', ['cc']],
          ['rotate', 'Rotate', 'ro', 'rotate', 'Rotate the selected markups'],
          ['scale', 'Scale', 're', 'scale', 'Scale the selected markups'],
          [
            'mirror',
            'Mirror, pick axis',
            'mm',
            'mirror-pick',
            'Mirror the selected markups about a picked edge (Copy keeps the originals)',
          ],
          [
            'mirror-draw',
            'Mirror, draw axis',
            'dm',
            'mirror-draw',
            'Mirror the selected markups about an axis drawn with two points (Copy keeps the originals)',
          ],
          [
            'array',
            'Linear Array',
            'ar',
            'array',
            'Copy the selected markups in a row: count with spacing or fit',
          ],
        ] as const
      ).map(
        ([tool, label, chord, icon, text, chordAliases], index): PdfActionDefinition => ({
          id: `modify-${tool}`,
          // The builder's Move, Copy, Rotate, Scale, Mirror and Array (KB2).
          command: tool,
          menu: 'Edit',
          label,
          separator: index === 0,
          bindings: [{ chord }, ...(chordAliases ?? []).map((alias) => ({ chord: alias }))],
          help: { text },
          icon,
          surfaces: CONTEXT,
          // No selection needed: without one the tool starts in its selection step.
          disabled: (s) => modifyToolReason(s, tool, toolReason) !== null,
          disabledReason: (s) => modifyToolReason(s, tool, toolReason),
          run: (rt) => rt.edit.modify(tool),
        }),
      ),
      // Convert to and Duplicate as: one action per target kind in two Edit submenus, listed only
      // while every selected markup can become that kind. No chord.
      ...(['convert', 'duplicate'] as const).flatMap((mode) =>
        PDF_CONVERT_ROWS.map(
          (row, index): PdfActionDefinition => ({
            id: pdfConvertActionId(mode, row.target),
            menu: 'Edit',
            label: row.label,
            separator: index > 0 && row.heading !== PDF_CONVERT_ROWS[index - 1].heading,
            icon: row.icon,
            surfaces: CONTEXT,
            visible: (s) =>
              (mode === 'convert' ? s.convertTargets : s.duplicateTargets).includes(row.target),
            disabled: (s) => convertReason(s, mode) !== null,
            disabledReason: (s) => convertReason(s, mode),
            run: (rt) => rt.edit.convert(row.target, mode),
          }),
        ),
      ),
      // The line tools pick lines on a page: no selection needed.
      ...(
        [
          [
            'trim',
            'Trim/Extend',
            'tr',
            'trim-extend',
            'Trim or extend lines, polylines and lengths to a corner or to a boundary (a markup edge or a line of the drawing)',
          ],
          [
            'split',
            'Split',
            'sp',
            'split',
            'Split a line, polyline or Linear at a point, or cut a piece out',
          ],
          [
            'knife',
            'Knife',
            'kn',
            'knife',
            'Split in Knife mode: draw a cut through areas, perimeters, zones and shapes (polygons, clouds, rectangles, ellipses) to separate them into pieces',
          ],
          [
            'offset',
            'Offset',
            'of',
            'offset',
            'Offset a line, shape or area by a distance (Copy keeps the original)',
          ],
          ['align', 'Align', 'al', 'align', 'Move a markup edge or end onto a reference line'],
          [
            'fillet',
            'Fillet/Chamfer',
            'fl',
            'fillet',
            'Round a corner of a polyline, polygon or chain measurement with an arc, or cut it straight',
          ],
        ] as const
      ).map(
        ([tool, label, chord, icon, text]): PdfActionDefinition => ({
          id: `modify-${tool}`,
          ...(SHARED_LINE_TOOLS.has(tool) ? { command: tool } : {}),
          menu: 'Edit',
          label,
          bindings: [{ chord }],
          help: { text },
          icon,
          surfaces: CONTEXT,
          disabled: (s) => modifyToolReason(s, tool, toolReason) !== null,
          disabledReason: (s) => modifyToolReason(s, tool, toolReason),
          run: (rt) => rt.edit.modify(tool),
        }),
      ),
      // The Combine tool: picks closed markups by click and drag and merges, subtracts or
      // intersects them on Enter; no selection needed. Edit › Modify after the Knife. `CM`: C
      // already waits (Cloud, `CO`, `CG`, `CN`), so no key gains a wait (A5).
      {
        id: 'pdf-combine',
        repeatable: true,
        menu: 'Edit',
        label: 'Combine',
        bindings: [{ chord: 'cm' }],
        help: {
          text: 'Pick closed shapes, areas, perimeters or zones by click or drag, then Enter merges, subtracts or intersects them',
        },
        icon: 'combine',
        surfaces: COMMAND,
        ...runningTool('pdf-combine'),
        disabled: (s) => toolReason(s) !== null,
        disabledReason: toolReason,
        run: (rt) => rt.tools.combine?.(),
      },
      // Join, Explode, Convert and Reverse act on the selection at once.
      ...(
        [
          [
            'join',
            'Join',
            'jn',
            'connect',
            'Join lines, arrows and polylines that meet end to end into one polyline (or polygon)',
          ],
          ['explode', 'Explode', 'xp', 'split', 'Break polylines and polygons into lines'],
          [
            'convert-polygon',
            'Close to polygon',
            'cg',
            'polygon',
            'Turn rectangles, clouds and polylines into polygons',
          ],
          [
            'convert-polyline',
            'Open to polyline',
            'cn',
            'polyline',
            'Turn polygons, rectangles and clouds into polylines',
          ],
          [
            'reverse',
            'Reverse',
            'rs',
            'flip-orientation',
            'Swap the start and end of lines and arrows (the arrowhead moves to the other end), or run polylines and Linear measurements the other way',
          ],
        ] as const
      ).map(
        ([command, label, chord, icon, text], index): PdfActionDefinition => ({
          id: command,
          menu: 'Edit',
          label,
          separator: index === 0,
          ...(chord ? { bindings: [{ chord }] } : {}),
          help: { text },
          icon,
          surfaces: CONTEXT,
          disabled: (s) => lineCommandReason(s, command) !== null,
          disabledReason: (s) => lineCommandReason(s, command),
          run: (rt) => rt.edit.lineCommand(command),
        }),
      ),
      // Combine shapes: Merge, Subtract and Intersect on the selection.
      ...PDF_COMBINE_ROWS.map(
        ({ operation, label, icon, text }, index): PdfActionDefinition => ({
          id: pdfCombineActionId(operation),
          menu: 'Edit',
          label,
          separator: index === 0,
          help: { text },
          icon,
          surfaces: CONTEXT,
          disabled: (s) => combineActionReason(s, operation) !== null,
          disabledReason: (s) => combineActionReason(s, operation),
          run: (rt) => rt.edit.combine(operation),
        }),
      ),
      {
        id: 'create-similar',
        command: 'create-similar',
        repeatable: true,
        menu: 'Edit',
        label: 'Create Similar',
        separator: true,
        bindings: [{ chord: 'cs' }],
        help: { text: 'Draw another markup like the selected one' },
        icon: 'create-similar',
        surfaces: CONTEXT,
        disabled: (s) => editReason(s, s.createSimilarReason) !== null,
        disabledReason: (s) => editReason(s, s.createSimilarReason),
        run: (rt) => rt.edit.createSimilar(),
      },
      {
        id: 'continue-count',
        menu: 'Edit',
        label: 'Continue count',
        externalKeys: [{ key: 'Enter' }],
        help: { text: 'Add points to the selected count (Enter with the count selected)' },
        icon: 'takeoff-count',
        surfaces: CONTEXT,
        disabled: (s) =>
          editReason(s, offered(s.continueCountReason, 'Select one count.')) !== null,
        disabledReason: (s) => editReason(s, offered(s.continueCountReason, 'Select one count.')),
        run: (rt) => rt.edit.continueCount(),
      },
      ...PDF_DIMENSION_STRING_ROWS.map(
        (row): PdfActionDefinition => ({
          id: row.id,
          menu: 'Edit',
          label: row.label,
          help: { text: row.help },
          icon: row.icon,
          surfaces: CONTEXT,
          disabled: (s) => dimensionStringReason(s, row) !== null,
          disabledReason: (s) => dimensionStringReason(s, row),
          run: (rt) => rt.edit.dimensionString(row.command),
        }),
      ),
      {
        id: 'turn-all',
        menu: 'Edit',
        label: 'Turn all',
        help: { text: 'Turn every item of the selected Rectangular count by 90°' },
        icon: 'rotate',
        surfaces: CONTEXT,
        disabled: (s) =>
          editReason(s, offered(s.turnAllReason, 'Select one Rectangular count.')) !== null,
        disabledReason: (s) =>
          editReason(s, offered(s.turnAllReason, 'Select one Rectangular count.')),
        run: (rt) => rt.edit.turnAll(),
      },
      {
        id: 'reset-item-values',
        menu: 'Edit',
        label: 'Reset values',
        help: { text: 'Give the picked items of a count back the count’s own values' },
        icon: 'reset-hide-isolate',
        surfaces: CONTEXT,
        disabled: (s) =>
          editReason(s, offered(s.resetItemValuesReason, 'Pick items of one count.')) !== null,
        disabledReason: (s) =>
          editReason(s, offered(s.resetItemValuesReason, 'Pick items of one count.')),
        run: (rt) => rt.edit.resetItemValues(),
      },
      {
        id: 'split-count-items',
        menu: 'Edit',
        label: 'Split items',
        help: { text: 'Make the picked items of a count a new count of its condition' },
        icon: 'split',
        surfaces: CONTEXT,
        disabled: (s) =>
          editReason(s, offered(s.splitCountItemsReason, 'Pick items of one count.')) !== null,
        disabledReason: (s) =>
          editReason(s, offered(s.splitCountItemsReason, 'Pick items of one count.')),
        run: (rt) => rt.edit.splitCountItems(),
      },
      {
        id: 'move-count-items',
        menu: 'Edit',
        label: 'Move to condition',
        help: { text: 'Send the picked items of a count to another Count condition' },
        icon: 'move',
        surfaces: CONTEXT,
        disabled: (s) =>
          editReason(s, offered(s.moveCountItemsReason, 'Pick items of one count.')) !== null,
        disabledReason: (s) =>
          editReason(s, offered(s.moveCountItemsReason, 'Pick items of one count.')),
        run: (rt) => rt.edit.moveCountItems(),
      },
      {
        id: 'split-count-by-mark',
        menu: 'Edit',
        label: 'Split by mark',
        help: { text: 'Make one count per mark of the selected count' },
        icon: 'tag',
        surfaces: CONTEXT,
        disabled: (s) =>
          editReason(s, offered(s.splitCountByMarkReason, 'Select one count.')) !== null,
        disabledReason: (s) =>
          editReason(s, offered(s.splitCountByMarkReason, 'Select one count.')),
        run: (rt) => rt.edit.splitCountByMark(),
      },
      {
        id: 'join-counts',
        menu: 'Edit',
        label: 'Join counts',
        help: {
          text: 'Make the selected counts of one condition on one page one count; values that differ stay on their items',
        },
        icon: 'connect',
        surfaces: CONTEXT,
        disabled: (s) =>
          editReason(s, offered(s.joinCountsReason, 'Select two or more counts.')) !== null,
        disabledReason: (s) =>
          editReason(s, offered(s.joinCountsReason, 'Select two or more counts.')),
        run: (rt) => rt.edit.joinCounts(),
      },
      {
        id: 'edit-sketch',
        externalKeys: ['double-click'],
        repeatable: true,
        menu: 'Edit',
        label: 'Edit sketch',
        bindings: [{ chord: 'ed' }],
        help: {
          text: 'Edit the sketch of an area, perimeter, Linear, polyline, polygon, cloud or polygon link, or pick the items of a count',
        },
        icon: 'edit-sketch',
        surfaces: CONTEXT,
        disabled: (s) => editReason(s, s.editSketchReason) !== null,
        disabledReason: (s) => editReason(s, s.editSketchReason),
        run: (rt) => rt.edit.editSketch(),
      },
      // Simplify: the safe cleanup on the selection. `SM` is Select Multiple in both apps, so the
      // chord is `SN` (Simplify Nodes).
      {
        id: PDF_SIMPLIFY_ACTION_ID,
        menu: 'Edit',
        label: 'Simplify',
        bindings: [{ chord: PDF_SIMPLIFY_CHORD }],
        help: {
          text: 'Remove the nodes on straight edges and doubled nodes of the selected outlines and lines; area and length stay',
        },
        icon: 'edit-shape',
        surfaces: CONTEXT,
        // In a sketch session it runs the session's Simplify, whatever is selected.
        disabled: (s) =>
          !s.sketchSession &&
          editReason(s, offered(s.simplifyReason, PDF_SIMPLIFY_UNAVAILABLE)) !== null,
        disabledReason: (s) =>
          s.sketchSession
            ? null
            : editReason(s, offered(s.simplifyReason, PDF_SIMPLIFY_UNAVAILABLE)),
        run: (rt) => rt.edit.simplify(),
      },
      {
        id: 'edit-text',
        externalKeys: ['double-click'],
        menu: 'Edit',
        label: 'Edit text',
        bindings: [{ chord: 'et' }],
        help: { text: 'Edit the text of a text box, callout or note in place' },
        icon: 'edit-text',
        surfaces: CONTEXT,
        disabled: (s) => editReason(s, s.editTextReason) !== null,
        disabledReason: (s) => editReason(s, s.editTextReason),
        run: (rt) => rt.edit.editText(),
      },
      {
        id: 'fit-box-to-text',
        externalKeys: ['double-click a box grip'],
        menu: 'Edit',
        label: 'Fit box to text',
        bindings: [{ alt: true, key: 'z', code: 'KeyZ' }],
        // `KeyZ`: matched by code, as macOS turns Alt Z into another character.
        help: {
          text: 'Fit the width and height of a text box or callout to its text',
        },
        icon: 'text-box',
        surfaces: CONTEXT,
        disabled: (s) => editReason(s, s.fitBoxToTextReason) !== null,
        disabledReason: (s) => editReason(s, s.fitBoxToTextReason),
        run: (rt) => rt.edit.fitBoxToText(),
      },
      // A highlight's, underline's or strikeout's note; the Inspector has both.
      {
        id: 'add-note',
        menu: 'Edit',
        label: 'Add note',
        help: { text: 'Give the selected highlight, underline or strikeout a note' },
        icon: 'note',
        surfaces: CONTEXT,
        disabled: (s) => editReason(s, noteReason(s.addNoteReason)) !== null,
        disabledReason: (s) => editReason(s, noteReason(s.addNoteReason)),
        run: (rt) => rt.edit.addNote(),
      },
      {
        id: 'remove-note',
        menu: 'Edit',
        label: 'Remove note',
        help: { text: 'Take the note off the selected highlight, underline or strikeout' },
        icon: 'delete',
        surfaces: CONTEXT,
        disabled: (s) => editReason(s, noteReason(s.removeNoteReason)) !== null,
        disabledReason: (s) => editReason(s, noteReason(s.removeNoteReason)),
        run: (rt) => rt.edit.removeNote(),
      },
      // Leaders of text boxes and callouts: Add leader on the Edit menu and the selection's
      // right-click menu; Delete leader on the Edit menu (for the leader last right-clicked) and in
      // a leader's own right-click menu.
      {
        id: 'add-leader',
        externalKeys: ['Right-click a text box or callout'],
        menu: 'Edit',
        label: 'Add leader',
        help: {
          text: 'Add a leader to a text box or callout; it leaves the side nearest the pointer',
        },
        icon: 'callout',
        surfaces: CONTEXT,
        disabled: (s) => editReason(s, offered(s.addLeaderReason, ADD_LEADER_UNAVAILABLE)) !== null,
        disabledReason: (s) => editReason(s, offered(s.addLeaderReason, ADD_LEADER_UNAVAILABLE)),
        run: (rt) => rt.edit.addLeader(),
      },
      {
        id: 'delete-leader',
        externalKeys: ['⇧-click its tip'],
        menu: 'Edit',
        label: 'Delete leader',
        icon: 'delete',
        surfaces: CONTEXT,
        disabled: (s) =>
          editReason(s, offered(s.deleteLeaderReason, DELETE_LEADER_UNAVAILABLE)) !== null,
        disabledReason: (s) =>
          editReason(s, offered(s.deleteLeaderReason, DELETE_LEADER_UNAVAILABLE)),
        run: (rt) => rt.edit.deleteLeader(),
      },
      // The node and edge menus: on the node or edge the right-click found on the one selected
      // chain markup; on Edit after the leaders, as Delete leader.
      ...PDF_NODE_COMMANDS.map(
        (command): PdfActionDefinition => ({
          id: command,
          menu: 'Edit',
          label: PDF_NODE_COMMAND_LABELS[command],
          icon: NODE_COMMAND_ICONS[command],
          surfaces: CONTEXT,
          disabled: (s) =>
            editReason(s, offered(s.nodeReasons?.[command], NODE_COMMAND_UNAVAILABLE)) !== null,
          disabledReason: (s) =>
            editReason(s, offered(s.nodeReasons?.[command], NODE_COMMAND_UNAVAILABLE)),
          run: (rt) => rt.edit.node(command),
        }),
      ),
      // Match properties: the format painter for every kind; `FP` stays its alias. On the Edit menu
      // and, as its twin below, on the Markup menu.
      {
        id: 'match-properties',
        command: 'match-properties',
        repeatable: true,
        menu: 'Edit',
        label: 'Match properties',
        bindings: [{ chord: 'mp' }, { chord: 'fp' }],
        help: {
          text: 'Copy a markup’s style to others (click or drag over each; Escape ends)',
        },
        icon: 'match-type',
        surfaces: CONTEXT,
        ...toolChecked((s) => s.formatPainter),
        // In Edit form: Match properties on field boxes (FA21).
        disabled: (s) => !s.form?.session && toolReason(s) !== null,
        disabledReason: (s) => (s.form?.session ? null : toolReason(s)),
        run: (rt) => rt.edit.formatPainter(),
      },
      {
        id: 'markup-match-properties',
        keysOf: 'match-properties',
        menu: 'Markup',
        label: 'Match properties',
        icon: 'match-type',
        surfaces: COMMAND,
        ...toolChecked((s) => s.formatPainter),
        disabled: (s) => toolReason(s) !== null,
        disabledReason: toolReason,
        run: (rt) => rt.edit.formatPainter(),
      },
      {
        id: 'pdf-author',
        command: 'settings',
        menu: 'Tools',
        label: 'PDF author',
        separator: true,
        bindings: [{ mod: true, key: ',' }],
        help: { text: 'Open the PDF settings (author name)' },
        icon: 'settings',
        surfaces: COMMAND,
        run: (rt) => rt.markups.author(),
      },
      // View
      {
        id: 'zoom-in',
        command: 'zoom.in',
        agentSafe: true,
        menu: 'View',
        label: 'Zoom In',
        bindings: [
          { key: '=' },
          { mod: true, key: '=' },
          { mod: true, key: '+' },
          { mod: true, key: '+', shift: true },
          { mod: true, key: '=', shift: true },
        ],
        icon: SHARED_COMMAND_ICONS.zoomIn,
        surfaces: COMMAND,
        ...VIEW,
        toolbar: {
          group: 'camera',
          order: 2,
          label: 'Zoom in',
          disabled: noView,
          disabledReason: noViewReason,
        },
        run: (rt) => rt.view.zoomBy(PDF_ZOOM_STEP),
      },
      {
        id: 'zoom-out',
        command: 'zoom.out',
        agentSafe: true,
        menu: 'View',
        label: 'Zoom Out',
        bindings: [{ key: '-' }, { mod: true, key: '-' }],
        icon: SHARED_COMMAND_ICONS.zoomOut,
        surfaces: COMMAND,
        ...VIEW,
        toolbar: {
          group: 'camera',
          order: 1,
          label: 'Zoom out',
          disabled: noView,
          disabledReason: noViewReason,
        },
        run: (rt) => rt.view.zoomBy(1 / PDF_ZOOM_STEP),
      },
      {
        id: 'actual-size',
        agentSafe: true,
        menu: 'View',
        label: 'Actual size',
        bindings: [{ mod: true, key: '0' }],
        surfaces: CONTEXT,
        ...VIEW,
        run: (rt) => rt.view.actualSize(),
      },
      {
        id: 'fit-page',
        command: 'zoom.fit',
        agentSafe: true,
        menu: 'View',
        label: 'Fit page',
        // `0` alone, as Fit in the builder (a named key: single keys are letters).
        bindings: [{ key: '0' }, { chord: 'zf' }],
        help: { text: 'Fit the page in the view' },
        icon: SHARED_COMMAND_ICONS.fit,
        surfaces: CONTEXT,
        ...VIEW,
        toolbar: {
          group: 'camera',
          order: 3,
          // On a board it fits the board's content (BW4).
          label: (s) => (s.boardActive ? 'Fit board' : 'Fit page'),
          disabled: noView,
          disabledReason: noViewReason,
        },
        run: (rt) => rt.view.fitPage(),
      },
      {
        id: 'fit-width',
        agentSafe: true,
        menu: 'View',
        label: 'Fit width',
        bindings: [{ chord: 'zw' }],
        help: { text: 'Fit the page width in the view' },
        icon: 'page-side-by-side',
        surfaces: CONTEXT,
        ...DOCUMENT,
        toolbar: {
          group: 'camera',
          order: 4,
          disabled: noDocument,
          disabledReason: noDocumentReason,
        },
        run: (rt) => rt.view.fitWidth(),
      },
      {
        id: 'link-back',
        agentSafe: true,
        menu: 'Document',
        label: 'Back',
        bindings: [{ alt: true, key: 'ArrowLeft' }],
        help: { text: 'Back to where the last followed link was clicked' },
        icon: 'page-previous',
        surfaces: COMMAND,
        disabled: (s) => linkBackReason(s) !== null,
        disabledReason: linkBackReason,
        run: (rt) => rt.links.back(),
      },
      // Levels and grids: beside Back, each step on Back's stack. Nudge keys ignore Alt on the
      // canvas, so ⌥↑ / ⌥↓ are free.
      {
        id: 'level-down',
        agentSafe: true,
        menu: 'Document',
        label: 'Level below',
        bindings: [{ alt: true, key: 'ArrowDown' }],
        help: {
          text: 'The level below or above in this discipline, at the same grid spot',
        },
        icon: 'move-down',
        surfaces: COMMAND,
        disabled: (s) => levelStepReason(s, 'down') !== null,
        disabledReason: (s) => levelStepReason(s, 'down'),
        run: (rt) => rt.levels?.step('down'),
      },
      {
        id: 'level-up',
        agentSafe: true,
        menu: 'Document',
        label: 'Level above',
        bindings: [{ alt: true, key: 'ArrowUp' }],
        icon: 'move-up',
        surfaces: COMMAND,
        disabled: (s) => levelStepReason(s, 'up') !== null,
        disabledReason: (s) => levelStepReason(s, 'up'),
        run: (rt) => rt.levels?.step('up'),
      },
      {
        id: 'rotate-view-counterclockwise',
        agentSafe: true,
        menu: 'View',
        label: 'Rotate view counterclockwise',
        separator: true,
        bindings: [{ chord: 'rl' }],
        help: { text: 'Rotate the view 90° counterclockwise' },
        icon: 'rotate',
        surfaces: CONTEXT,
        ...DOCUMENT,
        toolbar: {
          group: 'camera',
          order: 5,
          label: 'Rotate view counterclockwise',
          disabled: noDocument,
          disabledReason: noDocumentReason,
        },
        run: (rt) => rt.view.rotate(-1),
      },
      {
        id: 'rotate-view-clockwise',
        agentSafe: true,
        menu: 'View',
        label: 'Rotate view clockwise',
        bindings: [{ chord: 'rr' }],
        help: { text: 'Rotate the view 90° clockwise' },
        icon: 'rotate',
        surfaces: CONTEXT,
        ...DOCUMENT,
        toolbar: {
          group: 'camera',
          order: 6,
          label: 'Rotate view clockwise',
          disabled: noDocument,
          disabledReason: noDocumentReason,
        },
        run: (rt) => rt.view.rotate(1),
      },
      // Decision 21: Bluebeam's page display modes, one radio submenu, and its Show cover page.
      ...PDF_PAGE_MODES.map(
        (mode, index): PdfActionDefinition => ({
          id: `page-mode-${mode}`,
          agentSafe: true,
          menu: 'View',
          label: `${PAGE_MODE_PREFIX}${PDF_PAGE_MODE_LABELS[mode]}`,
          separator: index === 0,
          surfaces: COMMAND,
          ...DOCUMENT,
          checked: (s) => s.pageMode === mode,
          // The ribbon split's tile (its picture is the table's): the label without the prefix.
          toolbar: {
            group: 'page',
            ...DOCUMENT,
            pressed: (s) => s.pageMode === mode,
            menuRow: { role: 'radio', label: PDF_PAGE_MODE_LABELS[mode] },
          },
          run: (rt) => rt.view.pageMode(mode),
        }),
      ),
      // A personal display choice: open with no document, and in a view-only PDF.
      ...PDF_APPEARANCE_CHOICES.map(
        ({ value, label }, index): PdfActionDefinition => ({
          id: pdfAppearanceActionId(value),
          menu: 'View',
          label: `${PDF_APPEARANCE_PREFIX}${label}`,
          separator: index === 0,
          surfaces: COMMAND,
          checked: (s) => chosenPdfAppearance(s) === value,
          toolbar: {
            group: 'page',
            text: PDF_APPEARANCE_TEXT,
            disabled: () => false,
            pressed: (s) => chosenPdfAppearance(s) === value,
            menuRow: { role: 'radio', label },
          },
          run: (rt) => rt.view.pdfAppearance?.(value),
        }),
      ),
      // PA5: a command with its row on the Keyboard page and no chord of its own.
      {
        id: SHOW_ORIGINAL_COLORS_ACTION_ID,
        menu: 'View',
        label: 'Show original colors',
        surfaces: COMMAND,
        checked: (s) => !!s.showOriginalColors,
        disabled: noPagePane,
        disabledReason: (s) => (noPagePane(s) ? NO_DOCUMENT : null),
        toolbar: {
          group: 'page',
          text: PDF_APPEARANCE_TEXT,
          disabled: noPagePane,
          disabledReason: (s) => (noPagePane(s) ? NO_DOCUMENT : null),
          pressed: (s) => !!s.showOriginalColors,
          menuRow: { role: 'checkbox', separator: true },
        },
        run: (rt) => rt.view.toggleShowOriginalColors?.(),
      },
      {
        id: 'cover-page',
        agentSafe: true,
        menu: 'View',
        label: 'Show cover page',
        surfaces: COMMAND,
        checked: (s) => s.coverPage,
        disabled: (s) => !s.hasDocument || !isTwoUpMode(s.pageMode ?? 'continuous'),
        disabledReason: (s) =>
          !s.hasDocument
            ? NO_DOCUMENT
            : isTwoUpMode(s.pageMode ?? 'continuous')
              ? null
              : 'Only in the side-by-side page modes',
        run: (rt) => rt.view.toggleCoverPage(),
      },
      {
        id: 'show-header-footers',
        agentSafe: true,
        menu: 'View',
        label: 'Show headers and footers',
        separator: true,
        surfaces: COMMAND,
        ...DOCUMENT,
        checked: (s) => s.showHeaderFooters !== false,
        run: (rt) => rt.view.toggleHeaderFooters(),
      },
      // View › Show links: every link outlined in this tab, hidden ones included, for checking what
      // exists; not saved, no link changes.
      {
        id: 'show-links',
        agentSafe: true,
        menu: 'View',
        label: 'Show links',
        surfaces: COMMAND,
        ...DOCUMENT,
        checked: (s) => !!s.showLinks,
        run: (rt) => rt.view.toggleShowLinks?.(),
      },
      // View › Show note popups: every open popup hidden, per document for the session; what is
      // saved stays.
      {
        id: 'show-note-popups',
        agentSafe: true,
        menu: 'View',
        label: 'Show note popups',
        surfaces: COMMAND,
        ...DOCUMENT,
        checked: (s) => s.showNotePopups !== false,
        run: (rt) => rt.view.toggleNotePopups?.(),
      },
      // Open and close note popups: saved, no undo step (Q1). Also in the page's right-click menu,
      // for the page under it.
      noteOpenAction('open-notes-on-page', 'Open all notes on page', 'page', true),
      noteOpenAction('close-notes-on-page', 'Close all notes on page', 'page', false),
      noteOpenAction('close-all-notes', 'Close all notes', 'all', false),
      // View › Link previews: hovering a link previews its target; on by default, remembered per
      // browser.
      {
        id: 'link-previews',
        agentSafe: true,
        menu: 'View',
        label: 'Link previews',
        surfaces: COMMAND,
        checked: (s) => s.linkPreviews ?? true,
        run: (rt) => rt.view.toggleLinkPreviews?.(),
      },
      // project-sheets-review.md, "Bulletin review" 2: the latest issue's changes as light outlines
      // on a project's sheets (on by default, per user), stepped through in reading order with Next
      // change and Previous change. Only on a project's sheets tab.
      {
        id: 'show-changes',
        agentSafe: true,
        menu: 'View',
        label: 'Show changes',
        surfaces: COMMAND,
        visible: (s) => s.showChanges !== undefined,
        checked: (s) => !!s.showChanges,
        run: (rt) => rt.view.toggleShowChanges?.(),
      },
      {
        id: 'next-change',
        agentSafe: true,
        menu: 'View',
        label: 'Next change',
        help: { text: 'Frame the next change on a project’s sheets' },
        surfaces: COMMAND,
        visible: (s) => s.changeStepReason !== undefined,
        disabled: (s) => s.changeStepReason !== null,
        disabledReason: (s) => s.changeStepReason ?? null,
        run: (rt) => rt.document.stepChange?.(1),
      },
      {
        id: 'previous-change',
        agentSafe: true,
        menu: 'View',
        label: 'Previous change',
        help: { text: 'Frame the previous change on a project’s sheets' },
        surfaces: COMMAND,
        visible: (s) => s.changeStepReason !== undefined,
        disabled: (s) => s.changeStepReason !== null,
        disabledReason: (s) => s.changeStepReason ?? null,
        run: (rt) => rt.document.stepChange?.(-1),
      },
      // View › Navigator: the overlay on the page tiles (on by default, `NV`) and the sidebar's
      // Navigator section, each switched on its own.
      {
        id: 'navigator-on-page',
        agentSafe: true,
        menu: 'View',
        label: 'Navigator on page',
        bindings: [{ chord: 'nv' }],
        help: {
          text: 'Show or hide the Navigator (the page and the part in view) on the pages',
        },
        surfaces: COMMAND,
        checked: (s) => s.navigatorOnPage ?? true,
        run: (rt) => rt.view.toggleNavigatorOnPage?.(),
      },
      {
        id: 'navigator-in-sidebar',
        agentSafe: true,
        menu: 'View',
        label: 'Navigator in sidebar',
        surfaces: COMMAND,
        checked: (s) => !!s.navigatorInSidebar,
        disabled: (s) => !s.canShowLeft,
        disabledReason: (s) => (s.canShowLeft ? null : NO_DOCUMENT),
        run: (rt) => rt.view.toggleNavigatorInSidebar?.(),
      },
      // View › Sync tiles: the chain button's toggle (`SY`) and its modes, on the two pages tabs
      // side by side.
      {
        id: 'sync-tiles',
        agentSafe: true,
        menu: 'View',
        label: `${SYNC_TILES_PREFIX}Link tiles`,
        bindings: [{ chord: 'sy' }],
        help: {
          text: 'Link or unlink the two tiles side by side so they scroll together (by sheet where it can)',
        },
        icon: 'hyperlink',
        surfaces: COMMAND,
        checked: (s) => !!s.viewSync?.mode,
        disabled: (s) => !s.viewSync,
        disabledReason: (s) => (s.viewSync ? null : SYNC_TILES_UNAVAILABLE),
        run: (rt) => rt.view.syncTiles?.('toggle'),
      },
      ...(['sheet', 'page', null] as const).map(
        (mode, index): PdfActionDefinition => ({
          id: `sync-tiles-${mode ?? 'off'}`,
          agentSafe: true,
          menu: 'View',
          label: `${SYNC_TILES_PREFIX}${mode ? VIEW_SYNC_MODE_LABELS[mode] : 'Off'}`,
          separator: index === 0,
          surfaces: COMMAND,
          checked: (s) => !!s.viewSync && (s.viewSync.mode ?? null) === mode,
          disabled: (s) => !s.viewSync || (mode === 'sheet' && !s.viewSync.bySheet),
          disabledReason: (s) =>
            !s.viewSync
              ? SYNC_TILES_UNAVAILABLE
              : mode === 'sheet' && !s.viewSync.bySheet
                ? 'Only for two Sheets tabs of one project'
                : null,
          run: (rt) => rt.view.syncTiles?.(mode),
        }),
      ),
      // View › Page rail: page ticks at each tile's top right, on by default.
      {
        id: 'page-rail',
        agentSafe: true,
        menu: 'View',
        label: 'Page rail',
        bindings: [{ chord: 'ra' }],
        help: {
          text: 'Show or hide the Page rail (a tick per page and the part in view) on the pages',
        },
        surfaces: COMMAND,
        checked: (s) => s.pageRail ?? true,
        run: (rt) => rt.view.togglePageRail?.(),
      },
      // View › Sheet bar: off by default.
      {
        id: 'sheet-bar',
        agentSafe: true,
        menu: 'View',
        label: 'Sheet bar',
        bindings: [{ chord: 'sb' }],
        help: {
          text: 'Show or hide the sheet bar (the sheets or pages, with their filters) in each pages tile',
        },
        surfaces: COMMAND,
        checked: (s) => s.sheetBar ?? false,
        run: (rt) => rt.view.toggleSheetBar?.(),
      },
      // View › Show guide lines: on by default.
      {
        id: 'show-guide-lines',
        agentSafe: true,
        menu: 'View',
        label: 'Show guide lines',
        bindings: [{ chord: 'gv' }],
        help: {
          text: 'Show or hide the guide lines on the pages; hidden guide lines are not snapped to',
        },
        icon: 'show-guide-lines',
        surfaces: COMMAND,
        visible: (s) => !!s.guideLines,
        checked: (s) => s.guideLines?.show ?? true,
        run: (rt) => rt.view.toggleGuideLines?.(),
      },
      // View › Crosshairs: a personal view habit, off by default.
      {
        id: 'crosshairs',
        agentSafe: true,
        menu: 'View',
        label: 'Crosshairs',
        bindings: [{ chord: 'xh' }],
        help: {
          text: 'Show or hide two thin lines across the page that meet at the mouse, for following a row or a grid line',
        },
        surfaces: COMMAND,
        checked: (s) => !!s.crosshairs,
        run: (rt) => rt.view.toggleCrosshairs?.(),
      },
      // View › Rulers: off by default.
      {
        id: 'rulers',
        agentSafe: true,
        menu: 'View',
        label: 'Rulers',
        bindings: [{ chord: 'ru' }],
        help: {
          text: 'Show or hide the rulers along the top and left of the pages, in real units where the page is calibrated',
        },
        surfaces: COMMAND,
        checked: (s) => !!s.rulers,
        run: (rt) => rt.view.toggleRulers?.(),
      },
      {
        id: 'show-scale-regions',
        agentSafe: true,
        menu: 'View',
        label: 'Show scale regions',
        surfaces: COMMAND,
        checked: (s) => s.showScaleRegions,
        run: (rt) => rt.measure.toggleScaleRegions(),
      },
      {
        // No measurement label is drawn in this tab; values stay in the Inspector and lists.
        id: 'hide-measurement-values',
        agentSafe: true,
        menu: 'View',
        label: 'Hide measurement values',
        surfaces: COMMAND,
        checked: (s) => !!s.hideMeasurementValues,
        ...DOCUMENT,
        run: (rt) => rt.measure.toggleHideValues?.(),
      },
      // View › Color by: one radio submenu, Condition and a slot per category set (the first
      // `COLOR_BY_SLOTS`), drawn per tab and not saved.
      {
        id: 'color-by-condition',
        agentSafe: true,
        menu: 'View',
        label: `${COLOR_BY_PREFIX}Condition`,
        separator: true,
        surfaces: COMMAND,
        checked: (s) => !s.colorBy,
        ...DOCUMENT,
        run: (rt) => rt.view.colorBy?.(null),
      },
      ...Array.from(
        { length: COLOR_BY_SLOTS },
        (_, slot): PdfActionDefinition => ({
          id: `color-by-set-${slot + 1}`,
          agentSafe: true,
          menu: 'View',
          label: (s) =>
            `${COLOR_BY_PREFIX}${s.categorySets?.[slot]?.name ?? `Category set ${slot + 1}`}`,
          surfaces: COMMAND,
          visible: (s) => !!s.categorySets?.[slot],
          checked: (s) => !!s.colorBy && s.colorBy === s.categorySets?.[slot]?.id,
          ...DOCUMENT,
          run: (rt) => rt.view.colorBy?.(slot),
        }),
      ),
      // View › Pattern by: as Color by, the values' hatches on takeoff objects that take one;
      // Condition keeps their own. Per tab, not saved.
      {
        id: 'pattern-by-condition',
        agentSafe: true,
        menu: 'View',
        label: `${PATTERN_BY_PREFIX}Condition`,
        surfaces: COMMAND,
        checked: (s) => !s.patternBy,
        ...DOCUMENT,
        run: (rt) => rt.view.patternBy?.(null),
      },
      ...Array.from(
        { length: COLOR_BY_SLOTS },
        (_, slot): PdfActionDefinition => ({
          id: `pattern-by-set-${slot + 1}`,
          agentSafe: true,
          menu: 'View',
          label: (s) =>
            `${PATTERN_BY_PREFIX}${s.categorySets?.[slot]?.name ?? `Category set ${slot + 1}`}`,
          surfaces: COMMAND,
          visible: (s) => !!s.categorySets?.[slot],
          checked: (s) => !!s.patternBy && s.patternBy === s.categorySets?.[slot]?.id,
          ...DOCUMENT,
          run: (rt) => rt.view.patternBy?.(slot),
        }),
      ),
      {
        id: 'show-zones',
        agentSafe: true,
        menu: 'View',
        label: 'Show zones',
        surfaces: COMMAND,
        checked: (s) => !!s.showZones,
        ...DOCUMENT,
        run: (rt) => rt.zones?.toggleShow(),
      },
      {
        // pdf-edge-tags.md, ET9: tagged edges draw their stripes in this tab (they also show while an
        // area, perimeter or Linear is selected).
        id: 'show-edge-tags',
        agentSafe: true,
        menu: 'View',
        label: 'Show edge tags',
        surfaces: COMMAND,
        checked: (s) => !!s.showEdgeTags,
        ...DOCUMENT,
        run: (rt) => rt.measure.toggleEdgeTags?.(),
      },
      // Hide/Isolate: the tab's hidden set, session only.
      hideIsolateAction(
        'hide-element',
        'hh',
        'Hide the selected markups in this tab until reset',
        'hide-element',
      ),
      hideIsolateAction(
        'isolate-element',
        'hi',
        'Dim every other markup in this tab; again: hide them',
        'isolate-element',
      ),
      hideIsolateAction(
        'hide-condition',
        'hc',
        "Hide the selected takeoff objects' conditions in this tab until reset",
        'hide-condition',
      ),
      hideIsolateAction(
        'isolate-condition',
        'ic',
        "Dim every other condition's objects in this tab; again: hide them",
        'isolate-condition',
      ),
      // Isolate by place: a place entry of the tab's set.
      {
        id: 'isolate-zone',
        agentSafe: true,
        menu: 'View',
        label: ISOLATE_ZONE_LABEL,
        help: { text: 'Dim every markup outside the selected zone in this tab' },
        surfaces: CONTEXT,
        disabled: (s) => isolateZoneReason(s) !== null,
        disabledReason: isolateZoneReason,
        run: (rt) => rt.hideIsolate?.isolateZone?.(),
      },
      {
        id: 'isolate-window',
        menu: 'View',
        label: ISOLATE_WINDOW_LABEL,
        help: {
          text: 'Drag a box on the page; every markup outside it dims in this tab',
        },
        surfaces: COMMAND,
        ...runningTool(PDF_ISOLATE_WINDOW_TOOL_ID),
        ...DOCUMENT,
        run: (rt) => rt.hideIsolate?.isolateWindow?.(),
      },
      // The presets: a drawing entry of the tab's set, session only.
      ...DRAWING_PRESETS.map(
        ({ actionId, label, preset }, index): PdfActionDefinition => ({
          id: actionId,
          menu: 'View',
          label,
          ...(index === 0 ? { separator: true } : {}),
          help: { text: `${label} on this page, in this tab until reset` },
          surfaces: CONTEXT,
          disabled: (s) => drawingPresetReason(s) !== null,
          disabledReason: drawingPresetReason,
          run: (rt) => rt.hideIsolate?.preset?.(preset),
        }),
      ),
      {
        id: 'hide-isolate-reset',
        command: 'hide.reset',
        agentSafe: true,
        menu: 'View',
        label: 'Reset hide/isolate',
        bindings: [{ chord: 'hr' }],
        help: { text: 'Show everything this tab hides or dims again' },
        surfaces: CONTEXT,
        disabled: (s) => hideIsolateReason(s, 'reset') !== null,
        disabledReason: (s) => hideIsolateReason(s, 'reset'),
        run: (rt) => rt.hideIsolate?.reset(),
      },
      // Reveal Hidden: the tab's hidden and dimmed markups drawn and pickable, session only; Show
      // removes what hides the selection.
      {
        id: 'reveal-hidden',
        agentSafe: true,
        menu: 'View',
        label: 'Reveal hidden',
        separator: true,
        bindings: [{ chord: 'rh' }],
        help: {
          text: 'Draw what this tab hides or dims, tinted, so it can be picked and shown',
        },
        surfaces: COMMAND,
        checked: (s) => !!s.revealHidden?.on,
        disabled: (s) => !s.hasDocument || !s.revealHidden,
        disabledReason: (s) => (!s.hasDocument || !s.revealHidden ? NO_DOCUMENT : null),
        run: (rt) => rt.revealHidden?.toggle(),
      },
      {
        id: 'show-hidden',
        agentSafe: true,
        menu: 'View',
        label: 'Show',
        surfaces: CONTEXT,
        disabled: (s) => !s.hasDocument || !s.revealHidden || s.revealHidden.showReason !== null,
        disabledReason: (s) =>
          !s.hasDocument || !s.revealHidden ? NO_DOCUMENT : s.revealHidden.showReason,
        run: (rt) => rt.revealHidden?.show(),
      },
      {
        // takeoff-hide-isolate.md, "What's left": what is not measured yet stands out.
        id: 'hide-taken-off',
        agentSafe: true,
        menu: 'View',
        label: 'Hide taken off',
        help: {
          text: 'Hide every takeoff object in this tab, so the linework not measured yet stands out',
        },
        surfaces: COMMAND,
        checked: (s) => !!s.hideTakenOff?.on,
        disabled: (s) => !s.hasDocument || !s.hideTakenOff || s.hideTakenOff.reason !== null,
        disabledReason: (s) =>
          !s.hasDocument || !s.hideTakenOff ? NO_DOCUMENT : s.hideTakenOff.reason,
        run: (rt) => rt.hideTakenOff?.toggle(),
      },
      {
        // pdf-forms.md, F6: every fillable field tinted, required ones outlined; never exported.
        id: 'highlight-form-fields',
        menu: 'View',
        label: 'Highlight form fields',
        help: {
          text: 'Tint the fields you can fill; required ones get a red outline. Click one in Select to fill it',
        },
        surfaces: COMMAND,
        checked: (s) => !!s.hasFormFields && s.highlightFormFields !== false,
        disabled: (s) => !s.hasDocument || !s.hasFormFields,
        disabledReason: (s) =>
          !s.hasDocument ? NO_DOCUMENT : s.hasFormFields ? null : NO_FORM_FIELDS,
        run: (rt) => rt.view.toggleFormHighlight?.(),
      },
      {
        // The default tool: picks, grips, marquee; a primary drag no longer pans.
        id: 'select',
        command: 'select',
        menu: 'Tools',
        label: 'Select',
        separator: true,
        bindings: [{ key: 'v' }],
        help: { text: 'Select markups' },
        icon: SHARED_COMMAND_ICONS.select,
        surfaces: COMMAND,
        ...runningTool('select'),
        toolbar: {
          group: 'navigation',
          order: 1,
          disabled: () => false,
          pressed: (s) => s.tool === 'select',
        },
        run: (rt) => rt.tools.select(),
      },
      // The expand and collapse keys: keys only, as a menu has no list to point at. Fully collapse
      // and expand share ⌘/Ctrl [ and ] with the draw order, which goes first.
      ...EXPAND_ACTIONS.map(
        ({ command, ...action }): PdfActionDefinition => ({
          ...action,
          ...(PDF_EXPAND_KEY_FIRST[action.id]
            ? { keyFallbackOf: PDF_EXPAND_KEY_FIRST[action.id] }
            : {}),
          command: action.id,
          menu: 'View',
          surfaces: [],
          run: () => void runExpandCommand(command),
        }),
      ),
      // Maximize or restore the tile under the pointer: keys only.
      {
        ...TILE_MAXIMIZE_ACTION,
        menu: 'View',
        surfaces: [],
        run: () => void toggleTileMaximize(),
      },
      // A sketch session's Draw tools: keys only, no menu or toolbar entry.
      ...PDF_SKETCH_BAR_ACTIONS.map(
        ({ id, tool }): PdfActionDefinition => ({
          id,
          label: tool === 'modify' ? 'Modify' : SKETCH_TOOL_LABELS[tool],
          barKey: SKETCH_BAR_KEYS[tool],
          surfaces: [],
          ...sketchTabAction(tool),
          run: (rt) => rt.edit.sketchMode(tool),
        }),
      ),
      // The tab's Dimension and modify tools (ES5, ES6): buttons only.
      {
        id: PDF_SKETCH_DIMENSION_ACTION,
        label: 'Dimension',
        icon: 'dimension',
        keysOf: 'pdf-measure',
        keyRow: false,
        surfaces: [],
        ...sketchTabAction(SKETCH_DIMENSION_TOOL),
        run: (rt) => rt.edit.sketchMode(SKETCH_DIMENSION_TOOL),
      },
      {
        id: PDF_SKETCH_FOLD_ACTION,
        label: 'Fold',
        icon: 'fold',
        keyRow: false,
        surfaces: [],
        checked: (s) => s.sketchTool === SKETCH_FOLD_MODE,
        disabled: (s) => !s.sketchFolds,
        disabledReason: (s) =>
          s.sketchFolds ? null : s.sketchSession ? FOLD_TEXTS.noArea : NO_SKETCH_SESSION,
        run: (rt) => rt.edit.sketchMode(SKETCH_FOLD_MODE),
      },
      {
        id: PDF_SKETCH_ARROW_ACTION,
        label: 'Slope arrow',
        icon: 'slope-arrow',
        keyRow: false,
        surfaces: [],
        checked: (s) => s.sketchTool === SKETCH_ARROW_MODE,
        disabled: (s) => !s.sketchArrows,
        disabledReason: (s) =>
          s.sketchArrows ? null : s.sketchSession ? ARROW_NO_FIELD : NO_SKETCH_SESSION,
        run: (rt) => rt.edit.sketchMode(SKETCH_ARROW_MODE),
      },
      ...PDF_SKETCH_MODIFY_ACTIONS.map(
        ({ id, tool }): PdfActionDefinition => ({
          id,
          label: SKETCH_MODIFY_ACTION_LABELS[tool] ?? SKETCH_MODIFY_LABELS[tool],
          icon: PDF_SKETCH_MODIFY_ICON_IDS[tool],
          keysOf: `modify-${tool}`,
          keyRow: false,
          surfaces: [],
          ...sketchTabAction(tool),
          run: (rt) => rt.edit.modify(tool),
        }),
      ),
      // Connect and Merge points: the tab's Edit group.
      {
        id: PDF_SKETCH_CONNECT_ACTION,
        label: PDF_SKETCH_POINTS_LABELS.connect,
        icon: 'connect',
        barKey: 'j',
        help: {
          text: 'Join the two selected nodes with a straight line; in Line, close the chain',
        },
        surfaces: [],
        disabled: (s) => !s.sketchPoints || s.sketchPoints.connect !== null,
        disabledReason: (s) => (s.sketchPoints ? s.sketchPoints.connect : NO_SKETCH_SESSION),
        run: (rt) => rt.edit.sketchPoints('connect'),
      },
      {
        id: PDF_SKETCH_MERGE_ACTION,
        label: PDF_SKETCH_POINTS_LABELS.merge,
        icon: 'merge-points',
        bindings: [{ shift: true, key: 'j' }],
        help: { text: 'Make the two selected nodes one, where the first one selected is' },
        surfaces: [],
        disabled: (s) => !s.sketchPoints || s.sketchPoints.merge !== null,
        disabledReason: (s) => (s.sketchPoints ? s.sketchPoints.merge : NO_SKETCH_SESSION),
        run: (rt) => rt.edit.sketchPoints('merge'),
      },
      {
        id: PDF_SKETCH_MERGE_CENTER_ACTION,
        label: PDF_SKETCH_POINTS_LABELS['merge-center'],
        icon: 'merge-center',
        help: { text: 'Make the two selected nodes one, halfway between them' },
        surfaces: [],
        disabled: (s) => !s.sketchPoints || s.sketchPoints.merge !== null,
        disabledReason: (s) => (s.sketchPoints ? s.sketchPoints.merge : NO_SKETCH_SESSION),
        run: (rt) => rt.edit.sketchPoints('merge-center'),
      },
      // The Arc mode of the chain drawing tools: a key only, live while one runs.
      {
        id: PDF_ARC_MODE_ACTION_ID,
        label: 'Arc segment',
        barKey: 'a',
        // Never live with the session's own A (`sketch-bar-arc`): outside sessions only.
        barKeyGroup: 'arc-mode',
        surfaces: [],
        disabled: (s) => !PDF_ARC_MODE_TOOLS.has(s.tool),
        run: (rt) => rt.tools.arcToggle(),
      },
      // Snapshot's and Scale region's shape: keys only, live while one runs.
      ...PDF_REGION_SHAPE_BAR_ACTIONS.map(
        ({ id, shape, barKey, label }): PdfActionDefinition => ({
          id,
          label,
          barKey,
          barKeyGroup: 'region-shape',
          surfaces: [],
          disabled: (s) => !PDF_REGION_SHAPE_TOOLS.has(s.tool),
          run: (rt) => rt.tools.regionShape(shape),
        }),
      ),
      // Split's Mode: S and K pick Split or Knife, keys only, live while it runs.
      ...(Object.entries(SPLIT_MODE_ACTIONS) as [string, SplitModeKey][]).map(
        ([id, mode]): PdfActionDefinition => ({
          id,
          label: SPLIT_MODE_LABELS[mode],
          barKey: SPLIT_MODE_KEYS[mode],
          barKeyGroup: SPLIT_MODE_KEY_GROUP,
          surfaces: [],
          disabled: (s) => !s.splitModes,
          run: (rt) => rt.tools.splitMode(mode),
        }),
      ),
      // The builder's switch keys: R, S and M toggle Repeat, Single and Multi of Align's and
      // Trim/Extend's bar, keys only, live while the switch shows (`pdfKeyLive`).
      ...(Object.entries(BAR_SWITCH_ACTIONS) as [BarSwitchActionId, BarSwitch][]).map(
        ([id, name]): PdfActionDefinition => ({
          id,
          label: BAR_SWITCH_LABELS[name],
          barKey: BAR_SWITCH_KEYS[name],
          barKeyGroup: 'switch',
          surfaces: [],
          disabled: (s) => !s.barSwitches?.includes(name),
          run: (rt) => rt.tools.barSwitch(name),
        }),
      ),
      // The builder's mode keys: Mirror, Copy, Array and Offset as the builder, and Fillet/Chamfer
      // and Combine, keys only, live while the field shows (`pdfKeyLive`).
      ...BAR_MODES.map(
        (mode): PdfActionDefinition => ({
          id: barModeActionId(mode),
          label: BAR_MODE_LABELS[mode],
          barKey: BAR_MODE_KEYS[mode],
          barKeyGroup: barModeKeyGroup(mode),
          surfaces: [],
          disabled: (s) => !s.barModes?.includes(mode),
          run: (rt) => rt.tools.barMode(mode),
        }),
      ),
      {
        // A primary drag pans (Space or the middle button pan in every tool).
        id: 'pan',
        command: 'pan',
        menu: 'Tools',
        label: 'Pan',
        bindings: [{ key: 'p' }],
        help: { text: 'Pan' },
        icon: SHARED_COMMAND_ICONS.pan,
        surfaces: COMMAND,
        ...runningTool('pan'),
        disabled: (s) => !!s.modifying,
        disabledReason: modifyingReason,
        toolbar: {
          group: 'navigation',
          order: 2,
          disabled: (s) => !!s.modifying,
          disabledReason: modifyingReason,
          pressed: (s) => s.tool === 'pan',
        },
        run: (rt) => rt.view.pan(),
      },
      {
        // Selects the PDF's own text (Bluebeam's Select Text); markups are not picked while it runs.
        id: 'select-text',
        menu: 'Tools',
        label: 'Select text',
        bindings: [{ shift: true, key: 't' }],
        help: { text: 'Select the PDF’s text' },
        icon: 'edit-text',
        surfaces: COMMAND,
        ...toolChecked(selectTextRuns),
        disabled: (s) => !!s.modifying,
        disabledReason: modifyingReason,
        toolbar: {
          group: 'navigation',
          order: 3,
          disabled: (s) => !!s.modifying,
          disabledReason: modifyingReason,
          pressed: selectTextRuns,
        },
        run: (rt) => rt.tools.selectText(),
      },
      {
        id: 'inspect',
        menu: 'Tools',
        label: 'Inspect',
        bindings: [{ chord: 'in' }],
        help: { text: 'Inspect an item or window with source evidence' },
        icon: 'find',
        surfaces: COMMAND,
        ...runningTool('pdf-inspect'),
        disabled: (s) => !s.hasDocument || !!s.modifying,
        disabledReason: (s) => (!s.hasDocument ? NO_DOCUMENT : modifyingReason(s)),
        toolbar: {
          group: 'navigation',
          order: 4,
          pressed: (s) => s.tool === 'pdf-inspect',
          disabled: (s) => !s.hasDocument || !!s.modifying,
        },
        run: (rt) => rt.tools.inspect?.(),
      },
      {
        id: 'hide-similar',
        menu: 'Tools',
        label: 'Hide similar',
        bindings: [{ chord: 'hs' }],
        help: {
          text: 'Pick lines or labels of the drawing and hide the ones like them in this tab',
        },
        icon: 'hide-element',
        surfaces: COMMAND,
        ...runningTool('pdf-hide-similar'),
        disabled: (s) => !s.hasDocument || !!s.modifying,
        disabledReason: (s) => (!s.hasDocument ? NO_DOCUMENT : modifyingReason(s)),
        toolbar: {
          group: 'navigation',
          order: 5,
          pressed: (s) => s.tool === 'pdf-hide-similar',
          disabled: (s) => !s.hasDocument || !!s.modifying,
        },
        run: (rt) => rt.tools.hideSimilar?.(),
      },
      ...LAYOUTS.map(
        ({ preset, label }, index): PdfActionDefinition => ({
          id: `layout-${preset}`,
          menu: 'View',
          label: `${LAYOUT_PREFIX}${label}`,
          separator: index === 0,
          surfaces: COMMAND,
          ...DOCUMENT,
          checked: (s) => s.preset === preset,
          // The ribbon split's tile (its picture is the table's): the label without the prefix.
          toolbar: {
            group: 'page',
            ...DOCUMENT,
            pressed: (s) => s.preset === preset,
            menuRow: { role: 'radio', label },
          },
          run: (rt) => rt.view.layout(preset),
        }),
      ),
      {
        id: 'left-panel',
        agentSafe: true,
        menu: 'View',
        label: 'Sidebar',
        separator: true,
        icon: 'panel-sidebar',
        surfaces: COMMAND,
        checked: (s) => s.leftOpen,
        disabled: (s) => !s.canShowLeft,
        disabledReason: (s) => (s.canShowLeft ? null : NO_DOCUMENT),
        run: (rt) => rt.view.toggleLeft(),
      },
      {
        id: 'inspector',
        agentSafe: true,
        menu: 'View',
        label: 'Inspector',
        icon: SHARED_COMMAND_ICONS.inspector,
        surfaces: COMMAND,
        checked: (s) => s.rightOpen,
        disabled: (s) => !s.canShowRight,
        disabledReason: (s) => (s.canShowRight ? null : NO_DOCUMENT),
        run: (rt) => rt.view.toggleRight(),
      },
      // View › Comments (PDF comments plan, C7): the document's notes and comments in the
      // Inspector, under a Properties › Comments breadcrumb. No key yet.
      {
        id: 'comments',
        agentSafe: true,
        menu: 'View',
        label: 'Comments',
        help: { text: 'List the notes and comments of this document in the Inspector' },
        icon: 'panel-comments',
        surfaces: COMMAND,
        ...toolChecked((s) => !!s.commentsOpen),
        ...DOCUMENT,
        run: (rt) => rt.view.toggleComments?.(),
      },
      // PDF editor plan, "App switcher": the app bar's app switcher as a menu entry.
      {
        id: 'switch-to-design',
        menu: 'View',
        label: 'Switch to Design',
        separator: true,
        surfaces: COMMAND,
        visible: (s) => s.canSwitchToDesign,
        run: (rt) => rt.view.switchToDesign(),
      },
      // Document
      pageStep('previous-page', 'Previous page', 'previous', 'page-previous', 'ArrowLeft'),
      pageStep('next-page', 'Next page', 'next', 'page-next', 'ArrowRight'),
      pageStep('first-page', 'First page', 'first', 'page-first', 'Home'),
      pageStep('last-page', 'Last page', 'last', 'page-last', 'End'),
      {
        id: 'go-to-page',
        menu: 'Document',
        label: 'Go to page',
        bindings: [{ chord: 'gp' }],
        help: { text: 'Type a page number or label' },
        surfaces: COMMAND,
        ...DOCUMENT,
        run: (rt) => rt.document.goToPage(),
      },
      // project-sheets-review.md, "Jump and project search": a picker over the project's register,
      // on a project's sheets tab and its other tabs.
      {
        id: 'go-to-sheet',
        menu: 'Document',
        label: 'Go to sheet…',
        bindings: [{ chord: 'gs' }],
        help: { text: 'Type a sheet number or title in a project' },
        surfaces: COMMAND,
        visible: (s) => s.goToSheetReason !== undefined,
        disabled: (s) => s.goToSheetReason !== null,
        disabledReason: (s) => s.goToSheetReason ?? null,
        run: (rt) => rt.document.goToSheet?.(),
      },
      {
        id: 'headers-footers',
        menu: 'Document',
        label: 'Headers and footers…',
        icon: 'headers-footers',
        separator: true,
        surfaces: CONTEXT,
        ...DOCUMENT,
        run: (rt) => rt.document.headersFooters(),
      },
      {
        id: 'document-properties',
        menu: 'Document',
        label: 'Properties',
        surfaces: CONTEXT,
        ...DOCUMENT,
        run: (rt) => rt.document.properties(),
      },
      {
        id: 'markup-statuses',
        menu: 'Markup',
        label: 'Markup statuses',
        icon: 'checklist',
        surfaces: COMMAND,
        ...DOCUMENT,
        run: (rt) => rt.markups.statuses(),
      },
      {
        id: 'insert-pages-from-images',
        menu: 'Document',
        label: 'Insert pages from images…',
        icon: 'insert-image-pages',
        separator: true,
        surfaces: COMMAND,
        disabled: (s) => !s.hasDocument || s.pageIndex === null || !!busyReason(s),
        disabledReason: (s) =>
          !s.hasDocument
            ? NO_DOCUMENT
            : s.pageIndex === null
              ? 'The pages are still loading'
              : busyReason(s),
        run: (rt) => rt.document.insertPagesFromImages(),
      },
      {
        id: 'document-page-labels-from-region',
        menu: 'Document',
        label: 'Page labels from region',
        icon: 'page-labels',
        surfaces: COMMAND,
        disabled: (s) => !s.hasDocument || s.pageIndex === null || !!busyReason(s),
        disabledReason: (s) =>
          !s.hasDocument
            ? NO_DOCUMENT
            : s.pageIndex === null
              ? 'The pages are still loading'
              : busyReason(s),
        run: (rt) => rt.document.labelsFromRegion(),
      },
      {
        id: 'compare',
        repeatable: true,
        menu: 'Document',
        label: 'Compare',
        bindings: [{ chord: 'cd' }],
        help: { text: 'Cloud the changes between an older and a newer page or PDF' },
        separator: true,
        surfaces: COMMAND,
        disabled: (s) => !s.hasDocument || !!busyReason(s),
        disabledReason: toolReason,
        run: (rt) => rt.document.compare(),
      },
      {
        id: 'compare-previous-version',
        menu: 'Document',
        label: 'Compare with previous version',
        // Also in the page's right-click menu, where the page has an earlier version.
        surfaces: CONTEXT,
        disabled: (s) => !s.hasDocument || !s.previousVersion || !!busyReason(s),
        disabledReason: (s) =>
          toolReason(s) ?? (s.previousVersion ? null : 'This page has no earlier version'),
        run: (rt) => rt.document.comparePreviousVersion(),
      },
      {
        id: 'remove-compare-results',
        menu: 'Document',
        label: 'Remove compare results',
        // In the right-click menu over selected clouds only (`compareClouds` of the menu's target).
        surfaces: CONTEXT,
        disabled: (s) => !s.hasDocument || !s.hasCompareResults || !!busyReason(s),
        disabledReason: (s) =>
          toolReason(s) ?? (s.hasCompareResults ? null : 'This PDF has no compare results'),
        run: (rt) => rt.document.removeCompareResults(),
      },
      {
        id: 'align-pages',
        menu: 'Document',
        label: 'Align pages',
        surfaces: COMMAND,
        ...DOCUMENT,
        run: (rt) => rt.document.alignPages(),
      },
      {
        id: 'overlay-pages',
        repeatable: true,
        menu: 'Document',
        label: 'Overlay pages',
        bindings: [{ chord: 'op' }],
        help: { text: 'Stack pages in colors as a new PDF with a layer per page' },
        surfaces: COMMAND,
        ...DOCUMENT,
        run: (rt) => rt.document.overlayPages(),
      },
      {
        // pdf-forms.md, F3: every value the document holds removed, the file's own values shown again.
        id: 'reset-form',
        menu: 'Document',
        label: 'Reset form…',
        help: { text: 'Put back the form values the PDF file holds (one undo step)' },
        surfaces: COMMAND,
        disabled: (s) => !s.hasDocument || !s.hasFormFields || !s.hasFormValues || !!busyReason(s),
        disabledReason: (s) =>
          !s.hasDocument
            ? NO_DOCUMENT
            : !s.hasFormFields
              ? NO_FORM_FIELDS
              : !s.hasFormValues
                ? 'No form field has been filled in Auxx'
                : busyReason(s),
        run: (rt) => rt.document.resetForm?.(),
      },
      // Edit form and the Form toolbar (`FA-d`).
      ...PDF_FORM_ACTIONS,
      // Detail boards' tools on a board tab.
      ...PDF_BOARD_ACTIONS,
      // Sets: the Sets dialog, sets of PDFs and their sheets.
      ...PDF_SET_ACTIONS,
      // Sets: slip sheets; on the set's members, else on the active PDF.
      {
        id: 'slip-sheet',
        menu: 'Project',
        label: 'Slip sheet…',
        surfaces: COMMAND,
        disabled: (s) => toolReason(s) !== null,
        disabledReason: toolReason,
        run: (rt) => rt.document.slipSheet(),
      },
      // Issues and the drawing register: on the shown project.
      {
        id: 'bring-in-issue',
        menu: 'Project',
        label: 'Bring in issue…',
        surfaces: COMMAND,
        disabled: (s) => !s.set || !!busyReason(s),
        disabledReason: (s) => (s.set ? busyReason(s) : 'Open a project with Projects… first'),
        run: (rt) => rt.document.bringInIssue?.(),
      },
      {
        id: 'drawing-register',
        menu: 'Project',
        label: 'Drawing register…',
        surfaces: COMMAND,
        disabled: (s) => !s.set,
        disabledReason: (s) => (s.set ? null : 'Open a project with Projects… first'),
        run: (rt) => rt.document.drawingRegister?.(),
      },
      {
        id: 'check-revision-links',
        menu: 'Project',
        label: 'Check revision links…',
        surfaces: COMMAND,
        disabled: (s) => !s.set,
        disabledReason: (s) => (s.set ? null : 'Open a project with Projects… first'),
        run: (rt) => rt.document.checkRevisionLinks?.(),
      },
      // Markup: the tools (brief P2-m; toolbar group `markup`, split buttons by `menu`).
      ...PDF_MARKUP_TOOLS.map(
        (row, index): PdfActionDefinition => ({
          id: row.id,
          repeatable: true,
          menu: 'Markup',
          label: row.label,
          // The single key first: it is the one shown (`W or TX`).
          bindings: [
            ...(row.key ? [{ key: row.key }] : []),
            ...(row.chord ? [{ chord: row.chord }] : []),
          ],
          help: {
            text: row.help,
          },
          icon: row.icon,
          surfaces: COMMAND,
          ...toolChecked((s) => markupToolPressed(row, s)),
          disabled: (s) => markupToolReason(s, row.id) !== null,
          disabledReason: (s) => markupToolReason(s, row.id),
          toolbar: {
            group: 'markup',
            order: index,
            ...(row.menu ? { menu: row.menu } : {}),
            disabled: (s) => markupToolReason(s, row.id) !== null,
            disabledReason: (s) => markupToolReason(s, row.id),
            pressed: (s) => markupToolPressed(row, s),
          },
          run: (rt) => runMarkupToolRow(rt, row),
        }),
      ),
      // Links: the Link tool and Edit link; no toolbar button.
      {
        id: PDF_LINK_ACTION_ID,
        repeatable: true,
        menu: 'Markup',
        label: 'Hyperlink',
        separator: true,
        bindings: [{ chord: 'hl' }],
        help: { text: 'Draw a link to a page, another PDF or a web address' },
        icon: 'hyperlink',
        surfaces: COMMAND,
        ...runningTool(PDF_LINK_ACTION_ID),
        disabled: (s) => toolReason(s) !== null,
        disabledReason: toolReason,
        run: (rt) => rt.links.tool(),
      },
      {
        id: 'follow-link',
        menu: 'Markup',
        label: 'Follow link',
        icon: 'hyperlink',
        surfaces: CONTEXT,
        disabled: (s) => followLinkReason(s) !== null,
        disabledReason: followLinkReason,
        run: (rt) => rt.links.follow(),
      },
      {
        id: 'edit-link',
        menu: 'Markup',
        label: 'Edit link…',
        icon: 'hyperlink',
        surfaces: CONTEXT,
        disabled: (s) => editLinkReason(s) !== null,
        disabledReason: editLinkReason,
        run: (rt) => rt.links.editLink(),
      },
      {
        id: 'copy-link-target',
        menu: 'Markup',
        label: 'Copy link target',
        icon: 'copy-clipboard',
        surfaces: CONTEXT,
        disabled: (s) => followLinkReason(s) !== null,
        disabledReason: followLinkReason,
        run: (rt) => rt.links.copyTarget(),
      },
      {
        id: 'markups-list',
        agentSafe: true,
        menu: 'View',
        label: 'Markups List',
        separator: true,
        bindings: [{ chord: 'mk' }],
        help: { text: 'Open or close the Markups List in a tile under the pages' },
        icon: 'panel-markups-list',
        surfaces: COMMAND,
        ...toolChecked((s) => s.markupsListOpen),
        ...DOCUMENT,
        run: (rt) => rt.markups.toggleList(),
      },
      // The Drawing index: one tile in the bottom strip, and its overlay on the pages. `DI` is
      // Measure › Dimension, so the chord is `DX`.
      {
        id: 'drawing-index',
        agentSafe: true,
        menu: 'View',
        label: 'Drawing index',
        bindings: [{ chord: 'dx' }],
        help: {
          text: 'Open or close the Drawing index (sheets, tables, findings) in a tile under the pages',
        },
        icon: 'panel-drawing-index',
        surfaces: COMMAND,
        ...toolChecked((s) => !!s.drawingIndexOpen),
        ...DOCUMENT,
        run: (rt) => rt.drawingIndex?.toggle(),
      },
      // The Cost tile (`ES-3`): the lines of the Set's estimate whose sources are on this page, one
      // tile in the bottom strip.
      {
        id: 'estimate-cost',
        agentSafe: true,
        menu: 'View',
        label: 'Cost',
        bindings: [{ chord: 'ct' }],
        help: {
          text: 'Open or close the Cost tile (the estimate lines priced from this page) under the pages',
        },
        icon: 'doc-estimate',
        surfaces: COMMAND,
        ...toolChecked((s) => !!s.costOpen),
        ...DOCUMENT,
        run: (rt) => rt.cost?.toggle(),
      },
      // The Changes tile: a project's drawing changes and the markups to check, every sheet, one
      // tile in the bottom strip; only on a project's sheets tab. `CG` (the plan's chord) is Close
      // to polygon, so the chord is `CH`.
      {
        id: 'project-changes',
        agentSafe: true,
        menu: 'View',
        label: 'Changes',
        bindings: [{ chord: 'ch' }],
        help: {
          text: 'Open or close the Changes tile (what the issues changed and the markups to check) under the pages',
        },
        icon: 'show-changes',
        surfaces: COMMAND,
        visible: (s) => s.projectChangesOpen !== undefined,
        ...toolChecked((s) => !!s.projectChangesOpen),
        ...DOCUMENT,
        run: (rt) => rt.projectChanges?.toggle(),
      },
      // The Agent activity tile: what an agent read of the takeoff guides and resolved of the
      // checklist this session, one tile in the bottom strip.
      {
        id: 'agent-activity',
        agentSafe: true,
        menu: 'View',
        label: 'Agent activity',
        bindings: [{ chord: 'ag' }],
        help: {
          text: 'Open or close Agent activity (the guide entries an agent read and the checklist items it resolved) under the pages',
        },
        icon: SHARED_COMMAND_ICONS.agentActivity,
        surfaces: COMMAND,
        ...toolChecked((s) => !!s.agentActivityOpen),
        ...DOCUMENT,
        run: (rt) => rt.agentActivity?.toggle(),
      },
      // The Agent panel (in-app agent plan, IA23): View › Agent (`AI`), the same panel in every app;
      // hidden while the agent is off. Right-click › Ask agent about this on selected markups.
      agentPanelAction<PdfActionState, Runtime, PdfActionState, ColourIconId, PdfMenu>(
        'View',
        SHARED_COMMAND_ICONS.agent,
      ),
      // View › Move tab to new window and the other tile window commands.
      ...tileWindowActions<PdfActionState, Runtime, PdfActionState, ColourIconId, PdfMenu>('View'),
      // View › New window and Close window.
      ...documentWindowActions<PdfActionState, Runtime, PdfActionState, ColourIconId, PdfMenu>(
        'View',
        { newWindow: 'new-window', closeWindow: SHARED_COMMAND_ICONS.close },
      ),
      // File › Switch workspace…: no chord here, `W` is Text box and must not wait for a second
      // letter.
      workspaceSwitcherAction<PdfActionState, Runtime, PdfActionState, ColourIconId, PdfMenu>(
        'File',
        SHARED_COMMAND_ICONS.workspaceSwitcher,
        { chord: false },
      ),
      askAgentAction<PdfActionState, Runtime, PdfActionState, ColourIconId, PdfMenu>(
        'Edit',
        (s) => s.selectionCount > 0,
        // The selected markups with a line each (IA10), from the PDF app's agent context.
        () =>
          agentSelectionChip() ?? {
            id: 'selection:pdf',
            kind: 'selection',
            label: 'Selected markups',
            data: { app: 'pdf' },
          },
        SHARED_COMMAND_ICONS.agent,
      ),
      // The Guide tile: the takeoff guide entries of the selected markup's condition, or the
      // guide's index; one tile in the bottom strip.
      {
        id: 'takeoff-guide',
        agentSafe: true,
        menu: 'View',
        label: 'Guide',
        bindings: [{ chord: 'gu' }],
        help: {
          text: "Open or close the Guide tile (the takeoff guide entries of the selected markup's condition) under the pages",
        },
        icon: SHARED_COMMAND_ICONS.guide,
        surfaces: COMMAND,
        ...toolChecked((s) => !!s.guideOpen),
        ...DOCUMENT,
        run: (rt) => rt.guide?.toggle(),
      },
      // Takeoff in 3D: the active sheet's takeoff drawn read-only by the builder's scene; one tile
      // in the bottom strip, following the sheet.
      {
        id: 'takeoff-3d',
        agentSafe: true,
        menu: 'View',
        label: '3D view',
        bindings: [{ chord: '3d' }],
        help: {
          text: "Open or close the 3D view (the active sheet's takeoff as solids, read-only) under the pages",
        },
        icon: 'iso-view',
        surfaces: COMMAND,
        visible: (s) => s.takeoff3dOpen !== undefined,
        ...toolChecked((s) => !!s.takeoff3dOpen),
        ...DOCUMENT,
        // The scene toolbar's "3D" button (`PdfSceneToolbar`), beside its row in the ribbon's list.
        toolbar: {
          group: 'view-3d',
          hidden: (s) => s.takeoff3dOpen === undefined,
          pressed: (s) => !!s.takeoff3dOpen,
          disabled: DOCUMENT.disabled,
          disabledReason: DOCUMENT.disabledReason,
        },
        run: (rt) => rt.takeoff3d?.toggle(),
      },
      // The takeoff workbook: the project's tile tab.
      {
        id: TAKEOFF_TILE_KIND,
        agentSafe: true,
        menu: 'View',
        label: TAKEOFF_LABEL,
        bindings: [{ chord: 'tw' }],
        help: { text: 'Open the project’s takeoff as a tab' },
        icon: 'takeoff',
        surfaces: COMMAND,
        visible: (s) => s.takeoffTileOpen !== undefined,
        ...toolChecked((s) => !!s.takeoffTileOpen),
        ...DOCUMENT,
        run: (rt) => rt.takeoffTile?.open(),
      },
      {
        id: 'show-drawing-index',
        agentSafe: true,
        menu: 'View',
        label: 'Show drawing index',
        surfaces: COMMAND,
        checked: (s) => !!s.showDrawingIndex,
        ...DOCUMENT,
        run: (rt) => rt.drawingIndex?.toggleOverlay(),
      },
      // The model on the sheet: every page a sheet link of the PDF's set ties to a design level
      // draws that level's plan cut.
      {
        id: 'show-model-on-sheet',
        agentSafe: true,
        menu: 'View',
        label: 'Show model on sheet',
        surfaces: COMMAND,
        checked: (s) => !!s.showModelOnSheet,
        ...DOCUMENT,
        run: (rt) => rt.drawingIndex?.toggleModelOverlay?.(),
      },
      // Live overlays: View › Overlay, `overlay-actions.ts`.
      ...PDF_OVERLAY_ACTIONS,
      // Markup groups: ⌘/Ctrl G and ⇧ ⌘/Ctrl G as the builder's Group and Ungroup; `GP` is Go to
      // page here, so Group's chord is `GR`. Edit group takes `EG` (`ED` is Edit sketch).
      {
        id: 'group',
        command: 'group',
        repeatable: true,
        agentSafe: true,
        menu: 'Edit',
        label: 'Group',
        separator: true,
        bindings: [{ chord: 'gr' }, { mod: true, key: 'g' }],
        help: { text: 'Group the selected markups' },
        icon: 'group',
        surfaces: CONTEXT,
        disabled: (s) => editReason(s, s.groupReason) !== null,
        disabledReason: (s) => editReason(s, s.groupReason),
        run: (rt) => rt.markups.group(),
      },
      {
        id: 'ungroup',
        command: 'ungroup',
        repeatable: true,
        agentSafe: true,
        menu: 'Edit',
        label: 'Ungroup',
        bindings: [{ chord: 'ug' }, { mod: true, key: 'g', shift: true }],
        help: { text: 'Ungroup the selected groups one level' },
        icon: 'ungroup',
        surfaces: CONTEXT,
        disabled: (s) => editReason(s, s.ungroupReason) !== null,
        disabledReason: (s) => editReason(s, s.ungroupReason),
        run: (rt) => rt.markups.ungroup(),
      },
      {
        id: 'edit-group',
        externalKeys: ['double-click'],
        menu: 'Edit',
        label: 'Edit group',
        bindings: [{ chord: 'eg' }],
        help: { text: 'Edit the selected group: its markups select one by one' },
        icon: 'edit-group',
        surfaces: CONTEXT,
        disabled: (s) => editReason(s, s.editGroupReason) !== null,
        disabledReason: (s) => editReason(s, s.editGroupReason),
        run: (rt) => rt.markups.editGroup(),
      },
      {
        id: 'finish-group-edit',
        externalKeys: [{ key: 'Escape' }],
        menu: 'Edit',
        label: 'Finish group edit',
        surfaces: CONTEXT,
        disabled: (s) => !s.editingGroup,
        disabledReason: (s) => (s.editingGroup ? null : 'No group is being edited'),
        run: (rt) => rt.markups.finishGroupEdit(),
      },
      // Lock and Unlock: also the Inspector header's padlock. No chord: `L` is the Line tool's key,
      // so the builder's `LK` would make it wait.
      {
        id: 'lock-markups',
        agentSafe: true,
        menu: 'Edit',
        label: 'Lock',
        separator: true,
        icon: 'lock',
        surfaces: CONTEXT,
        disabled: (s) => lockReason(s, true) !== null,
        disabledReason: (s) => lockReason(s, true),
        run: (rt) => rt.markups.lock(true),
      },
      {
        id: 'unlock-markups',
        agentSafe: true,
        menu: 'Edit',
        label: 'Unlock',
        icon: 'unlock',
        surfaces: CONTEXT,
        disabled: (s) => lockReason(s, false) !== null,
        disabledReason: (s) => lockReason(s, false),
        run: (rt) => rt.markups.lock(false),
      },
      // Guide lines. Lock and Unlock above take selected guide lines too; Move, Copy, Array,
      // Rotate, Mirror, Offset and Align act on them.
      {
        id: 'guide-line-tool',
        menu: 'Edit',
        label: 'Guide line',
        separator: true,
        bindings: [{ chord: 'gl' }],
        help: {
          text: 'Place a horizontal or vertical guide line by a click or a typed position (Space turns it)',
        },
        icon: 'guide-line',
        surfaces: COMMAND,
        visible: (s) => !!s.guideLines,
        disabled: (s) => editReason(s, null) !== null,
        disabledReason: (s) => editReason(s, null),
        run: (rt) => rt.guideLines?.tool(),
      },
      {
        // The Guide lines pick group's command: RG12's Select guide lines, a checked row of the
        // ribbon's Guide lines group.
        ...pickGroupAction('guide-lines'),
        help: {
          text: 'Let clicks and windows select guide lines; off, they pass through to what lies under them and only Tab reaches them',
        },
        icon: 'show-guide-lines',
        visible: (s) => !!s.guideLines,
      },
      {
        id: 'flip-guide-lines',
        menu: 'Edit',
        label: 'Flip orientation',
        help: { text: 'Turn the selected guide lines between horizontal and vertical' },
        icon: 'flip-orientation',
        surfaces: COMMAND,
        visible: (s) => !!s.guideLines?.selected,
        disabled: (s) => guideLineReason(s, true) !== null,
        disabledReason: (s) => guideLineReason(s, true),
        run: (rt) => rt.guideLines?.flip(),
      },
      {
        id: 'copy-guide-lines-to-pages',
        menu: 'Edit',
        label: 'Copy guide lines to pages…',
        help: {
          text: 'Copy the selected guide lines, or all of the page’s, to other pages at the same place',
        },
        icon: 'copy',
        surfaces: COMMAND,
        visible: (s) => !!s.guideLines,
        disabled: (s) => editReason(s, null) !== null,
        disabledReason: (s) => editReason(s, null),
        run: (rt) => rt.guideLines?.copyToPages(),
      },
      ...(['above', 'below'] as const).map(
        (which): PdfActionDefinition => ({
          id: `copy-guide-lines-to-level-${which}`,
          menu: 'Edit',
          label: `Copy guide lines to level ${which}`,
          help: {
            text: `Copy the selected guide lines, or all of the page’s, to the plan view of the level ${which}, placed by the grid`,
          },
          icon: 'copy',
          surfaces: COMMAND,
          visible: (s) => !!s.guideLines,
          disabled: (s) => editReason(s, null) !== null,
          disabledReason: (s) => editReason(s, null),
          run: (rt) => rt.guideLines?.copyToLevel(which),
        }),
      ),
      // Draw order: ⌘/Ctrl with a bracket, matched by key code so Shift keeps it.
      ...PDF_ARRANGE_ROWS.map(
        (row, index): PdfActionDefinition => ({
          id: row.id,
          menu: 'Edit',
          label: row.label,
          bindings: [row.binding],
          help: {
            text: `${row.label}: change what covers what`,
          },
          icon: row.iconId,
          surfaces: CONTEXT,
          toolbar: {
            group: 'arrange',
            order: index,
            menu: 'arrange',
            disabled: (s) => arrangeReason(s, row.command) !== null,
            disabledReason: (s) => arrangeReason(s, row.command),
          },
          disabled: (s) => arrangeReason(s, row.command) !== null,
          disabledReason: (s) => arrangeReason(s, row.command),
          run: (rt) => rt.markups.arrange(row.command),
        }),
      ),
      // Align and Distribute (agent-control-v2.md decision 5): after the draw order in Edit ›
      // Arrange, the right-click menu and the toolbar's Arrange menu; no shortcut, no pointer step,
      // so an agent may run them on the selection too.
      ...PDF_ALIGN_ROWS.map(
        (row, index): PdfActionDefinition => ({
          id: row.id,
          agentSafe: true,
          menu: 'Edit',
          label: row.label,
          ...(row.separator ? { separator: true } : {}),
          icon: row.iconId,
          surfaces: CONTEXT,
          toolbar: {
            group: 'arrange',
            order: PDF_ARRANGE_ROWS.length + index,
            menu: 'arrange',
            disabled: (s) => alignReason(s, row.command) !== null,
            disabledReason: (s) => alignReason(s, row.command),
          },
          disabled: (s) => alignReason(s, row.command) !== null,
          disabledReason: (s) => alignReason(s, row.command),
          run: (rt) => rt.markups.align(row.command),
        }),
      ),
      {
        id: 'image-copy',
        menu: 'Edit',
        label: 'Copy as image',
        icon: 'copy-clipboard',
        surfaces: CONTEXT,
        disabled: (s) => copyImageReason(s) !== null,
        disabledReason: copyImageReason,
        run: (rt) => rt.markups.copyImage(),
      },
      // Colors… on snapshots: the selection bar, the right-click menu and the Inspector's Snapshot
      // section.
      {
        id: 'snapshot-colors',
        menu: 'Edit',
        label: 'Colors…',
        icon: 'original-colors',
        surfaces: CONTEXT,
        disabled: (s) => snapshotColorsReason(s) !== null,
        disabledReason: snapshotColorsReason,
        run: (rt) => rt.markups.snapshotColors?.(),
      },
      // Placed images: Crop, Flip, Rotate 90°, Replace, Save image as, resets.
      ...PDF_IMAGE_ROWS.map(
        (row): PdfActionDefinition => ({
          id: row.id,
          menu: 'Edit',
          label: row.label,
          // Edit › Image: the transforms, the file commands, the resets.
          ...(row.id === 'image-replace' || row.id === 'image-reset-crop'
            ? { separator: true }
            : {}),
          ...(row.chord
            ? {
                bindings: [{ chord: row.chord }],
                externalKeys: ['double-click'],
                help: { text: row.text },
              }
            : {}),
          icon: row.iconId,
          surfaces: CONTEXT,
          disabled: (s) => imageReason(s, row.command) !== null,
          disabledReason: (s) => imageReason(s, row.command),
          run: (rt) => rt.markups.image(row.command),
        }),
      ),
      {
        id: 'markup-properties',
        menu: 'Edit',
        label: 'Markup properties',
        icon: 'parameters',
        surfaces: CONTEXT,
        disabled: (s) => !s.hasDocument || !s.selectionCount,
        disabledReason: (s) =>
          !s.hasDocument ? NO_DOCUMENT : s.selectionCount ? null : NOTHING_SELECTED,
        run: (rt) => rt.markups.properties(),
      },
      // Measure: the tools (toolbar group `measure`), then the dialogs.
      ...PDF_MEASURE_TOOLS.map(
        (row): PdfActionDefinition => ({
          id: row.id,
          repeatable: true,
          menu: 'Measure',
          label: row.label,
          ...(row.separator ? { separator: true } : {}),
          ...(row.bindings ? { bindings: row.bindings, help: { text: row.help } } : {}),
          icon: row.icon,
          surfaces: COMMAND,
          ...runningTool(row.id),
          disabled: (s) => toolReason(s) !== null,
          disabledReason: toolReason,
          ...(row.toolbar !== undefined
            ? {
                toolbar: {
                  group: row.toolbar.group,
                  order: row.toolbar.order,
                  ...(row.toolbar.menu ? { menu: row.toolbar.menu } : {}),
                  ...(row.toolbar.title ? { title: row.toolbar.title } : {}),
                  ...(row.toolbar.keysOf ? { keysOf: row.toolbar.keysOf } : {}),
                  disabled: (s: PdfActionState) => toolReason(s) !== null,
                  disabledReason: toolReason,
                  pressed: (s: PdfActionState) => s.tool === row.id,
                },
              }
            : {}),
          run: (rt) => rt.measure.tool(row.id),
        }),
      ),
      // Visual Search: the tool and Find similar.
      {
        id: PDF_VISUAL_SEARCH_TOOL_ID,
        repeatable: true,
        menu: 'Measure',
        label: 'Visual Search',
        separator: true,
        bindings: [{ chord: PDF_VISUAL_SEARCH_CHORD }],
        help: {
          text: 'Visual Search: box one symbol, find the others like it, count them',
        },
        icon: 'visual-search',
        surfaces: COMMAND,
        ...runningTool(PDF_VISUAL_SEARCH_TOOL_ID),
        disabled: (s) => toolReason(s) !== null,
        disabledReason: toolReason,
        run: (rt) => rt.visualSearch?.tool(),
      },
      {
        id: 'visual-search-find-similar',
        menu: 'Measure',
        label: 'Find similar',
        icon: 'visual-search',
        surfaces: CONTEXT,
        disabled: (s) => !s.hasDocument || offered(s.findSimilarReason, NOTHING_SELECTED) !== null,
        disabledReason: (s) =>
          !s.hasDocument ? NO_DOCUMENT : offered(s.findSimilarReason, NOTHING_SELECTED),
        run: (rt) => rt.visualSearch?.findSimilar(),
      },
      {
        id: 'measure-scales',
        menu: 'Measure',
        label: 'Scales',
        separator: true,
        icon: 'set-scale',
        surfaces: COMMAND,
        ...DOCUMENT,
        run: (rt) => rt.measure.scales(),
      },
      {
        id: 'measure-detect-scales',
        menu: 'Measure',
        label: 'Detect scales…',
        icon: 'detect-scales',
        surfaces: COMMAND,
        ...DOCUMENT,
        run: (rt) => rt.measure.detectScales(),
      },
      {
        id: 'measure-set-scale-pages',
        menu: 'Measure',
        label: 'Set scale for pages…',
        icon: 'set-scale',
        surfaces: COMMAND,
        ...DOCUMENT,
        run: (rt) => rt.measure.setScaleForPages(),
      },
      {
        id: 'measure-copy-scale',
        menu: 'Measure',
        label: 'Copy scale from…',
        icon: 'set-scale',
        surfaces: COMMAND,
        ...DOCUMENT,
        run: (rt) => rt.measure.copyScaleFrom(),
      },
      {
        id: 'measurement-types',
        menu: 'Measure',
        label: 'Measurement types',
        bindings: [{ chord: 'ty' }],
        help: {
          text: 'Open the Types dialog at the selected markup’s or measurement’s type (a condition in its own dialog)',
        },
        icon: 'markup-types',
        surfaces: COMMAND,
        ...DOCUMENT,
        run: (rt) => rt.measure.types(),
      },
      // Markup types.
      {
        id: 'markup-types',
        menu: 'Markup',
        label: 'Markup types…',
        icon: 'markup-types',
        surfaces: COMMAND,
        ...DOCUMENT,
        run: (rt) => rt.markups.types?.(),
      },
      {
        id: 'make-markup-type',
        menu: 'Markup',
        label: 'Make type from selection',
        icon: 'make-type',
        surfaces: CONTEXT,
        disabled: (s) =>
          editReason(s, s.makeMarkupTypeReason ?? 'Select markups of one kind.') !== null,
        disabledReason: (s) =>
          editReason(s, s.makeMarkupTypeReason ?? 'Select markups of one kind.'),
        run: (rt) => rt.markups.makeType?.(),
      },
      {
        id: 'label-value-only',
        menu: 'Measure',
        label: 'Value only',
        icon: 'tag',
        surfaces: CONTEXT,
        help: {
          text: 'Set the label of the selected dimensions and takeoff objects to the value alone',
        },
        disabled: (s) => editReason(s, valueOnlyReason(s)) !== null,
        disabledReason: (s) => editReason(s, valueOnlyReason(s)),
        run: (rt) => rt.markups.valueOnlyLabel?.(),
      },
      {
        id: 'reset-measurements-to-type',
        menu: 'Measure',
        label: 'Reset to type',
        icon: 'markup-types',
        surfaces: CONTEXT,
        disabled: (s) => editReason(s, s.resetToTypeReason) !== null,
        disabledReason: (s) => editReason(s, s.resetToTypeReason),
        run: (rt) => rt.measure.resetToType(),
      },
      // Reset label position: moved labels back at their default places.
      {
        id: 'reset-label-position',
        menu: 'Markup',
        label: 'Reset label position',
        icon: 'reset-hide-isolate',
        surfaces: CONTEXT,
        disabled: (s) => editReason(s, resetLabelReason(s)) !== null,
        disabledReason: (s) => editReason(s, resetLabelReason(s)),
        run: (rt) => rt.markups.resetLabelPosition?.(),
      },
      // Takeoff: the Conditions panel and the Summary.
      {
        id: 'takeoff-conditions',
        menu: 'Takeoff',
        label: 'Conditions',
        bindings: [{ chord: 'tk' }],
        help: { text: 'Open the Takeoff section of the sidebar' },
        icon: 'conditions',
        surfaces: COMMAND,
        ...DOCUMENT,
        run: (rt) => rt.takeoff?.conditions(),
      },
      // The takeoff checklist.
      {
        id: 'takeoff-checklist',
        agentSafe: true,
        menu: 'Takeoff',
        label: 'Checklist',
        bindings: [{ chord: 'ck' }],
        help: {
          text: 'Open or close the Checklist section of the sidebar: the takeoff guide’s items to find, assume, exclude or ask about',
        },
        icon: 'checklist',
        surfaces: COMMAND,
        ...toolChecked((s) => !!s.checklistOpen),
        ...DOCUMENT,
        run: (rt) => rt.takeoff?.checklist?.(),
      },
      {
        id: 'takeoff-new-condition',
        menu: 'Takeoff',
        label: 'New condition…',
        icon: 'new-condition',
        surfaces: COMMAND,
        ...DOCUMENT,
        run: (rt) => rt.takeoff?.newCondition(),
      },
      // Set up (the Summary's buttons moved here): one entry per book when the project holds
      // several trades' templates, else the one Set up; Add a template after.
      {
        id: 'takeoff-set-up',
        menu: 'Takeoff',
        label: 'Set up takeoff…',
        icon: 'apply-takeoff-template',
        surfaces: COMMAND,
        visible: (s) => !!s.takeoffTemplateBooks && s.takeoffTemplateBooks.length < 2,
        run: (rt) => rt.takeoff?.setUp?.(),
      },
      ...TEMPLATE_SLOTS.map(
        (slot): PdfActionDefinition => ({
          id: templateSlotActionId(slot),
          menu: 'Takeoff',
          label: (s) => `Set up takeoff: ${s.takeoffTemplateBooks?.[slot] ?? ''}`,
          icon: 'apply-takeoff-template',
          surfaces: COMMAND,
          visible: (s) =>
            (s.takeoffTemplateBooks?.length ?? 0) > 1 &&
            slot < (s.takeoffTemplateBooks?.length ?? 0),
          run: (rt) => rt.takeoff?.setUp?.(slot),
        }),
      ),
      {
        id: 'takeoff-add-template',
        menu: 'Takeoff',
        label: 'Add a template…',
        surfaces: COMMAND,
        visible: (s) => (s.takeoffTemplateBooks?.length ?? 0) > 0,
        run: (rt) => rt.takeoff?.addTemplate?.(),
      },
      {
        id: 'takeoff-import-conditions',
        menu: 'Takeoff',
        label: 'Import conditions…',
        icon: 'import-data',
        surfaces: COMMAND,
        ...DOCUMENT,
        run: (rt) => rt.takeoff?.importConditions?.(),
      },
      {
        id: 'takeoff-new-pdf-conditions',
        menu: 'Takeoff',
        label: 'Conditions for new PDFs…',
        icon: 'conditions',
        surfaces: COMMAND,
        run: (rt) => rt.takeoff?.newPdfConditions?.(),
      },
      {
        id: 'takeoff-summary',
        menu: 'Takeoff',
        label: 'Summary',
        separator: true,
        bindings: [{ chord: 'ts' }],
        help: { text: 'Open or close the takeoff Summary in a tile under the pages' },
        icon: 'est-variables',
        surfaces: COMMAND,
        ...toolChecked((s) => !!s.summaryOpen),
        ...DOCUMENT,
        run: (rt) => rt.takeoff?.toggleSummary(),
      },
      // Takeoff › zones.
      {
        id: 'pdf-draw-zone',
        repeatable: true,
        menu: 'Takeoff',
        label: 'Draw zone',
        separator: true,
        bindings: [{ chord: 'zn' }],
        help: { text: 'Draw a zone that splits takeoff objects by region' },
        icon: 'draw-zone',
        surfaces: COMMAND,
        ...runningTool('pdf-draw-zone'),
        disabled: (s) => toolReason(s) !== null,
        disabledReason: toolReason,
        run: (rt) => rt.zones?.draw(),
      },
      // Takeoff › Tag edges (`ET` is Edit text's).
      {
        id: 'pdf-tag-edges',
        repeatable: true,
        menu: 'Takeoff',
        label: 'Tag edges',
        bindings: [{ chord: 'te' }],
        help: {
          text: 'Add edge tags to edges of areas, perimeters and Linears; Alt removes',
        },
        icon: 'tag-edges',
        surfaces: COMMAND,
        ...runningTool('pdf-tag-edges'),
        disabled: (s) => toolReason(s) !== null,
        disabledReason: toolReason,
        run: (rt) => rt.zones?.tagEdges(),
      },
      {
        id: 'takeoff-zone-sets',
        menu: 'Takeoff',
        label: 'Fields…',
        icon: 'condition-fields',
        surfaces: COMMAND,
        ...DOCUMENT,
        run: (rt) => rt.zones?.sets(),
      },
      // Takeoff › Detect slab regions.
      {
        id: 'takeoff-detect-regions',
        menu: 'Takeoff',
        label: 'Detect slab regions',
        separator: true,
        icon: 'detect-slab',
        surfaces: COMMAND,
        ...DOCUMENT,
        run: (rt) => rt.takeoff?.detectRegions?.(),
      },
      // Takeoff › Detect rooms and walls….
      {
        id: 'takeoff-detect-rooms',
        repeatable: true,
        menu: 'Takeoff',
        label: 'Detect rooms and walls…',
        bindings: [{ chord: 'rw' }],
        help: {
          text: 'Detect the rooms, walls and doors of floor plans, then review them',
        },
        icon: 'detect-rooms-walls',
        surfaces: COMMAND,
        ...DOCUMENT,
        run: (rt) => rt.takeoff?.detectRooms?.(),
      },
      // Takeoff › Copy takeoff to pages….
      {
        id: 'takeoff-copy-to-pages',
        menu: 'Takeoff',
        label: 'Copy takeoff to pages…',
        icon: 'copy',
        surfaces: COMMAND,
        ...DOCUMENT,
        run: (rt) => rt.takeoff?.copyTakeoff?.(),
      },
      // Tools: stamps, images, Snapshot (B8) and the Tool Chest (B6).
      {
        id: 'pdf-stamp',
        repeatable: true,
        menu: 'Markup',
        label: 'Stamp',
        bindings: [{ chord: 'ms' }],
        help: { text: 'Place a standard stamp (Approved, Reviewed, …)' },
        icon: 'stamp',
        surfaces: COMMAND,
        ...runningTool('pdf-stamp'),
        disabled: (s) => toolReason(s) !== null,
        disabledReason: toolReason,
        run: (rt) => rt.tools.stamp(),
      },
      {
        id: 'pdf-stamp-from-file',
        menu: 'Markup',
        label: 'Stamp from file',
        icon: 'stamp-file',
        surfaces: COMMAND,
        disabled: (s) => toolReason(s) !== null,
        disabledReason: toolReason,
        run: (rt) => rt.tools.stampFromFile(),
      },
      {
        id: 'pdf-image',
        repeatable: true,
        menu: 'Markup',
        label: 'Image',
        bindings: [{ chord: 'mi' }],
        help: { text: 'Place images from files, one per click' },
        icon: 'image',
        surfaces: COMMAND,
        ...runningTool('pdf-image'),
        disabled: (s) => toolReason(s) !== null,
        disabledReason: toolReason,
        run: (rt) => rt.tools.image(),
      },
      {
        id: 'pdf-image-recent',
        menu: 'Markup',
        label: 'Image from this PDF…',
        icon: 'image-from-pdf',
        surfaces: COMMAND,
        disabled: (s) => toolReason(s) !== null || !s.hasImages,
        disabledReason: (s) =>
          toolReason(s) ?? (s.hasImages ? null : 'This PDF holds no image yet'),
        run: (rt) => rt.tools.imageFromDocument(),
      },
      {
        id: 'pdf-image-camera',
        menu: 'Markup',
        label: 'Image from camera',
        icon: 'image-camera',
        surfaces: COMMAND,
        visible: (s) => !!s.camera,
        disabled: (s) => toolReason(s) !== null,
        disabledReason: toolReason,
        run: (rt) => rt.tools.imageFromCamera(),
      },
      {
        id: 'pdf-snapshot',
        menu: 'Markup',
        label: 'Snapshot',
        bindings: [{ key: 'g' }],
        help: { text: 'Copy a region of the page as a snapshot stamp, to paste' },
        icon: 'snapshot',
        surfaces: COMMAND,
        ...runningTool('pdf-snapshot'),
        disabled: (s) => toolReason(s) !== null,
        disabledReason: toolReason,
        run: (rt) => rt.tools.snapshot(),
      },
      // Detail boards: a region of the page as a live clip on a board; in Tools and its own Boards
      // group of the top toolbar, so it is found without its chord.
      {
        id: 'pdf-board-clip',
        repeatable: true,
        menu: 'Tools',
        label: 'Clip to board',
        bindings: [{ chord: 'cb' }],
        help: {
          text: 'Draw a region of the page and place it as a live clip on a board',
        },
        icon: 'clip-to-board',
        surfaces: COMMAND,
        ...runningTool('pdf-board-clip'),
        disabled: (s) => boardClipReason(s) !== null,
        disabledReason: boardClipReason,
        toolbar: {
          group: 'board',
          title: 'Clip to board: draw a region of the page to place on a board',
          disabled: (s) => boardClipReason(s) !== null,
          disabledReason: boardClipReason,
          pressed: (s) => s.tool === 'pdf-board-clip',
        },
        run: (rt) => rt.tools.clipToBoard(),
      },
      // Signatures: a picture of a signature placed as a stamp, never a digital one.
      {
        id: 'pdf-signature',
        repeatable: true,
        menu: 'Markup',
        label: 'Signature',
        separator: true,
        bindings: [{ chord: 'si' }],
        help: {
          text: 'Place your saved signature: a picture of it, which does not certify the document',
        },
        icon: 'signature',
        surfaces: COMMAND,
        ...runningTool('pdf-signature'),
        disabled: (s) => toolReason(s) !== null,
        disabledReason: toolReason,
        run: (rt) => rt.tools.signature(),
      },
      {
        id: 'signatures',
        menu: 'Markup',
        label: 'Signatures',
        icon: 'signature',
        surfaces: COMMAND,
        run: (rt) => rt.tools.signatures(),
      },
      {
        id: 'tool-chest',
        menu: 'Tools',
        label: 'Tool Chest',
        separator: true,
        bindings: [{ chord: 'tt' }],
        help: { text: 'Show or hide the Tool Chest in the sidebar' },
        icon: 'panel-tool-chest',
        surfaces: COMMAND,
        ...toolChecked((s) => s.toolChestOpen),
        run: (rt) => rt.toolChest.toggle(),
      },
      {
        id: 'add-to-tool-chest',
        menu: 'Tools',
        label: 'Add to Tool Chest',
        bindings: [{ chord: 'at' }],
        help: {
          text: 'Add the selected markups (in Edit form, the selected fields) to the Tool Chest as one tool',
        },
        icon: 'tool-set',
        surfaces: CONTEXT,
        // In Edit form the selected field boxes (FA37).
        disabled: (s) => !(s.form?.session && s.form.selectionCount) && selectionReason(s) !== null,
        disabledReason: (s) =>
          s.form?.session && s.form.selectionCount ? null : selectionReason(s),
        run: (rt) => rt.toolChest.addSelection(),
      },
      {
        id: 'tool-set-from-document',
        menu: 'Tools',
        label: 'Import tool set from this PDF',
        surfaces: COMMAND,
        ...DOCUMENT,
        run: (rt) => rt.toolChest.importFromDocument(),
      },
      {
        id: 'tool-set-from-pdf-file',
        menu: 'Tools',
        label: 'Import tool set from a PDF file',
        surfaces: COMMAND,
        run: (rt) => rt.toolChest.importFromPdfFile(),
      },
      {
        id: 'import-tool-sets',
        menu: 'Tools',
        label: 'Import tool sets',
        surfaces: COMMAND,
        run: (rt) => rt.toolChest.importToolsFile(),
      },
      {
        id: 'export-tool-sets',
        menu: 'Tools',
        label: 'Export tool sets',
        surfaces: COMMAND,
        run: (rt) => rt.toolChest.exportSets(),
      },
      // Batch Link: links every page label and callout of the chosen PDFs.
      {
        id: 'batch-link',
        repeatable: true,
        menu: 'Markup',
        label: 'Batch Link',
        separator: true,
        bindings: [{ chord: 'bl' }],
        help: {
          text: 'Link every sheet label and callout to its page, after a review',
        },
        icon: 'hyperlink',
        surfaces: COMMAND,
        disabled: (s) => toolReason(s) !== null,
        disabledReason: toolReason,
        run: (rt) => rt.links.batchLink(),
      },
      // Help: Getting started, the sample and the tutorials, then the shortcuts. The menu's order
      // and groups are `PDF_MENU_LAYOUT`'s (`helpMenuGroups`), the tutorials and the sample its
      // Tutorials submenu.
      {
        id: PDF_GETTING_STARTED_ACTION_ID,
        menu: 'Help',
        label: 'Getting started',
        icon: SHARED_COMMAND_ICONS.gettingStarted,
        surfaces: COMMAND,
        visible: (s) => !!s.gettingStarted,
        run: () => showGettingStarted('pdf'),
      },
      // Help › Set up Auxx…: the first-run wizard again.
      {
        id: 'set-up-auxx',
        menu: 'Help',
        label: HELP_SET_UP_LABEL,
        surfaces: COMMAND,
        visible: () => setUpAvailable(),
        run: () => requestFirstRun(),
      },
      {
        id: PDF_OPEN_SAMPLE_ACTION_ID,
        menu: 'Help',
        label: 'Open sample',
        // The last row of Help › Tutorials, after the tutorials (`PDF_HELP_IDS`).
        separator: true,
        icon: 'doc-pdf',
        surfaces: COMMAND,
        visible: (s) => !!s.gettingStarted,
        run: (rt) => rt.help.openSample?.(),
      },
      ...PDF_TUTORIALS.map(
        ({ id, title }): PdfActionDefinition => ({
          id: pdfTutorialActionId(id),
          menu: 'Help',
          label: `${PDF_TUTORIAL_PREFIX}${title}`,
          icon: 'guide-entry',
          surfaces: COMMAND,
          visible: (s) => !!s.gettingStarted,
          run: () => void openTutorial(id),
        }),
      ),
      // Help › Keyboard shortcuts, `KY`: Preferences › Keyboard on the PDF filter.
      keyboardSettingsAction<PdfActionState, Runtime, PdfActionState, ColourIconId, PdfMenu>(
        'Help',
        'pdf',
        SHARED_COMMAND_ICONS.keyboardSettings,
      ),
      ...PDF_HELP_PANEL_ACTIONS,
    ]),
  ),
)

const CONVERT_IDS = (mode: PdfConvertMode) =>
  PDF_CONVERT_ROWS.map((row) => pdfConvertActionId(mode, row.target))
const PAGE_MODE_IDS = PDF_PAGE_MODES.map((mode) => `page-mode-${mode}`)
const LAYOUT_IDS = LAYOUTS.map(({ preset }) => `layout-${preset}`)
const PDF_APPEARANCE_IDS = PDF_APPEARANCE_CHOICES.map(({ value }) => pdfAppearanceActionId(value))
/** View › Navigator's two switches. */
const NAVIGATOR_IDS = ['navigator-on-page', 'navigator-in-sidebar']
const SYNC_TILES_IDS = ['sync-tiles', 'sync-tiles-sheet', 'sync-tiles-page', 'sync-tiles-off']
const TEXT_SELECTION_IDS = [
  'copy-text',
  ...PDF_TEXT_SELECTION_MARKUPS.map(({ id }) => id),
  'text-selection-note',
  'text-selection-callout',
  'text-selection-replace',
  'search-text',
]
const TRANSFORM_IDS = [
  'modify-move',
  'modify-copy',
  'modify-rotate',
  'modify-scale',
  'modify-mirror',
  'modify-mirror-draw',
  'modify-array',
]
const MODIFY_IDS = [
  'modify-trim',
  'modify-split',
  'modify-knife',
  'pdf-combine',
  'modify-offset',
  'modify-align',
  'modify-fillet',
  'join',
  'explode',
  'convert-polygon',
  'convert-polyline',
  'reverse',
]
const ARRANGE_IDS = [...PDF_ARRANGE_ROWS, ...PDF_ALIGN_ROWS].map((row) => row.id)
const GROUP_IDS = ['group', 'ungroup', 'edit-group', 'finish-group-edit']
const LOCK_IDS = ['lock-markups', 'unlock-markups']
const IMAGE_IDS = PDF_IMAGE_ROWS.map((row) => row.id)
const COLOR_BY_IDS = [
  'color-by-condition',
  ...Array.from({ length: COLOR_BY_SLOTS }, (_, slot) => `color-by-set-${slot + 1}`),
]
const PATTERN_BY_IDS = [
  'pattern-by-condition',
  ...Array.from({ length: COLOR_BY_SLOTS }, (_, slot) => `pattern-by-set-${slot + 1}`),
]
const SHOW_IDS = [
  'show-header-footers',
  'show-links',
  'show-note-popups',
  'show-scale-regions',
  'show-zones',
  'show-edge-tags',
  'show-drawing-index',
  'show-model-on-sheet',
]
const STAMP_IDS = ['pdf-stamp', 'pdf-stamp-from-file']
const PLACE_IMAGE_IDS = ['pdf-image', 'pdf-image-recent', 'pdf-image-camera', 'pdf-snapshot']
const LINK_IDS = [PDF_LINK_ACTION_ID, 'follow-link', 'edit-link', 'copy-link-target', 'batch-link']

const TOOL_SET_IDS = [
  'tool-set-from-document',
  'tool-set-from-pdf-file',
  'import-tool-sets',
  'export-tool-sets',
]

/** The Help menu's actions by role (`src/shell/help-menu.ts`). */
const PDF_HELP_IDS: HelpMenuIds = {
  helpCenter: 'help-center',
  gettingStarted: PDF_GETTING_STARTED_ACTION_ID,
  tutorials: PDF_TUTORIALS.map(({ id }) => pdfTutorialActionId(id)),
  sample: PDF_OPEN_SAMPLE_ACTION_ID,
  shortcuts: KEYBOARD_SETTINGS_ACTION_ID,
  performance: 'performance',
  setUp: 'set-up-auxx',
  about: 'about',
}

/**
 * The menus group by group: Edit holds what is done to the selection, View how the document is
 * looked at, Markup what is placed on a page, Tools the pointer tools and the Tool Chest. Help is
 * every app's (`helpMenuGroups`). File is the workspace tile's order: the tile lifts New PDF to its
 * top and Library and Open ▸'s files into its Library pane, and leaves out Home and Switch
 * workspace… (its own rows). Set follows the order of `PDF_ACTION_DEFINITIONS`.
 */
export const PDF_MENU_LAYOUT: MenuLayout<PdfMenu> = {
  Help: helpMenuGroups(PDF_HELP_IDS),
  File: PDF_FILE_LAYOUT,
  Edit: [
    ['undo', 'redo'],
    [
      'cut',
      'pdf-clipboard-cut-base-point',
      'copy-to-clipboard',
      'pdf-clipboard-copy-base-point',
      'image-copy',
      'paste',
      'pdf-paste-special',
      'pdf-paste-current-page',
      'pdf-paste-paper-size',
      'delete',
      'select-all',
      'filter-selection',
    ],
    // Selection options.
    [
      PDF_SELECT_MULTIPLE_ACTION_ID,
      ...PDF_PICK_GROUP_ACTION_IDS,
      ...PDF_PICK_PRESET_ACTION_IDS,
      PDF_RESET_SELECTION_OPTIONS_ACTION_ID,
    ],
    // Find.
    ['find', 'find-next', 'find-previous'],
    TEXT_SELECTION_IDS,
    [
      ...TRANSFORM_IDS,
      ...MODIFY_IDS,
      ...PDF_COMBINE_ACTION_IDS,
      ...CONVERT_IDS('convert'),
      ...CONVERT_IDS('duplicate'),
    ],
    // Colors… on snapshots after the image commands.
    [...ARRANGE_IDS, ...GROUP_IDS, ...LOCK_IDS, ...IMAGE_IDS, 'snapshot-colors'],
    [
      'guide-line-tool',
      PDF_PICK_GUIDE_LINES_ACTION_ID,
      'flip-guide-lines',
      'copy-guide-lines-to-pages',
      'copy-guide-lines-to-level-above',
      'copy-guide-lines-to-level-below',
    ],
    [
      'edit-sketch',
      'edit-text',
      'fit-box-to-text',
      'add-leader',
      'delete-leader',
      'add-note',
      'remove-note',
      ...PDF_NODE_COMMANDS,
      // Simplify with the node commands.
      PDF_SIMPLIFY_ACTION_ID,
      'create-similar',
      'continue-count',
      ...PDF_DIMENSION_STRING_ROWS.map((row) => row.id),
      'turn-all',
      'reset-item-values',
      'split-count-items',
      'move-count-items',
      'split-count-by-mark',
      'join-counts',
      'match-properties',
    ],
    ['ask-agent', 'markup-properties'],
  ],
  View: [
    ['zoom-in', 'zoom-out', 'actual-size', 'fit-page', 'fit-width'],
    ['rotate-view-counterclockwise', 'rotate-view-clockwise'],
    [...PAGE_MODE_IDS, 'cover-page'],
    [...PDF_APPEARANCE_IDS, SHOW_ORIGINAL_COLORS_ACTION_ID],
    SHOW_IDS,
    // Note popups.
    ['open-notes-on-page', 'close-notes-on-page', 'close-all-notes'],
    ['show-changes', 'next-change', 'previous-change'],
    [...PDF_OVERLAY_MENU_IDS],
    [
      'hide-measurement-values',
      'highlight-form-fields',
      'link-previews',
      'page-rail',
      'sheet-bar',
      'crosshairs',
      'rulers',
      'show-guide-lines',
    ],
    [...HIDE_ISOLATE_MENU_IDS, 'hide-taken-off'],
    [...COLOR_BY_IDS, ...PATTERN_BY_IDS],
    LAYOUT_IDS,
    NAVIGATOR_IDS,
    SYNC_TILES_IDS,
    TILE_WINDOW_ACTION_IDS,
    DOCUMENT_WINDOW_ACTION_IDS,
    [
      'left-panel',
      'inspector',
      'comments',
      'markups-list',
      'drawing-index',
      'estimate-cost',
      'agent-activity',
      'takeoff-guide',
      'takeoff-3d',
      TAKEOFF_TILE_KIND,
      'project-changes',
      'agent-panel',
    ],
    ['switch-to-design'],
  ],
  Document: [
    [
      'previous-page',
      'next-page',
      'first-page',
      'last-page',
      'go-to-page',
      'go-to-sheet',
      'link-back',
      'level-down',
      'level-up',
    ],
    ['headers-footers', 'document-properties'],
    ['insert-pages-from-images', 'document-page-labels-from-region'],
    [
      'compare',
      'compare-previous-version',
      'remove-compare-results',
      'align-pages',
      'overlay-pages',
    ],
    ['edit-form', ...PDF_FORM_MENU_IDS, 'reset-form'],
  ],
  Markup: [
    ['pdf-pen', 'pdf-highlighter'],
    ['pdf-text-markup', 'pdf-text-markup-underline', 'pdf-text-markup-strikeout'],
    ['pdf-text-box', 'pdf-callout', 'pdf-note'],
    ['pdf-line', 'pdf-arrow', 'pdf-polyline'],
    ['pdf-rectangle', 'pdf-ellipse', 'pdf-polygon', 'pdf-cloud', 'pdf-paint-bucket'],
    [...STAMP_IDS, ...PLACE_IMAGE_IDS, 'pdf-signature'],
    LINK_IDS,
    ['markup-match-properties', 'markup-types', 'make-markup-type', 'reset-label-position'],
    ['markup-statuses', 'signatures'],
  ],
  Measure: [
    [
      'pdf-calibrate',
      'pdf-scale-region',
      'measure-scales',
      'measure-detect-scales',
      'measure-set-scale-pages',
      'measure-copy-scale',
    ],
    PDF_DIMENSION_MENU_IDS,
    [
      'pdf-measure-polylength',
      'pdf-measure-area',
      'pdf-fill-area',
      'pdf-measure-perimeter',
      'pdf-measure-count',
      // Visual Search.
      PDF_VISUAL_SEARCH_TOOL_ID,
      'visual-search-find-similar',
    ],
    ['measurement-types', 'reset-measurements-to-type', 'label-value-only'],
  ],
  Takeoff: [
    [
      'takeoff-conditions',
      'takeoff-checklist',
      'takeoff-new-condition',
      'takeoff-import-conditions',
    ],
    ['takeoff-summary'],
    ['takeoff-set-up', ...TEMPLATE_SLOTS.map(templateSlotActionId), 'takeoff-add-template'],
    ['pdf-draw-zone', 'pdf-tag-edges', 'takeoff-zone-sets'],
    ['takeoff-detect-regions', 'takeoff-detect-rooms', 'takeoff-copy-to-pages'],
    ['takeoff-new-pdf-conditions'],
  ],
  // The Sets menu: the dialog, the active PDF's sets, the shown set's.
  Project: [
    ['sets-dialog', 'set-people'],
    ['set-add-active', 'set-remove-active'],
    ['set-previous-sheet', 'set-next-sheet'],
    ['set-export', 'slip-sheet'],
    ['bring-in-issue', 'drawing-register', 'check-revision-links'],
    ['set-close', 'set-save'],
  ],
  Tools: [
    ['select', 'pan', 'select-text', 'inspect', 'hide-similar'],
    ['tool-chest', 'add-to-tool-chest', ...TOOL_SET_IDS],
    ['pdf-author'],
    ['pdf-board-clip'],
    // A detail board's tools, shown on a board tab only.
    PDF_BOARD_ACTIONS.map((action) => action.id),
  ],
}

/**
 * The PDF app's menu structure: File's Open, Import, Export and Document submenus, View's layouts and page modes as
 * radio submenus, the submenus of Edit, Markup and Tools; Help searches every menu.
 */
export const pdfMenuStructure = createMenuStructure<PdfMenuCommand>(
  [
    openSubmenu('pdf.file.open', 'desktop-file-open'),
    ...PDF_FILE_SUBMENUS,
    { menu: 'Edit', title: 'Selected text', has: among(...TEXT_SELECTION_IDS) },
    { menu: 'Document', title: 'Form tools', has: among(...PDF_FORM_MENU_IDS) },
    // The builder's titles: Transform, Modify, Group, Lock/Unlock.
    { menu: 'Edit', title: 'Transform', has: among(...TRANSFORM_IDS) },
    { menu: 'Edit', title: 'Modify', has: among(...MODIFY_IDS) },
    // Combine shapes: Merge, Subtract, Intersect.
    { menu: 'Edit', title: 'Combine shapes', has: among(...PDF_COMBINE_ACTION_IDS) },
    ...(['convert', 'duplicate'] as const).map((mode) => ({
      menu: 'Edit' as const,
      title: PDF_CONVERT_TITLES[mode],
      has: among(...CONVERT_IDS(mode)),
    })),
    { menu: 'Edit', title: 'Arrange', has: among(...ARRANGE_IDS) },
    { menu: 'Edit', title: 'Group', has: among(...GROUP_IDS) },
    { menu: 'Edit', title: 'Lock/Unlock', has: among(...LOCK_IDS) },
    { menu: 'Edit', title: 'Image', has: among(...IMAGE_IDS), gated: 'all' },
    {
      menu: 'View',
      title: 'Page mode',
      has: among(...PAGE_MODE_IDS),
      gated: true,
      radio: { prefix: PAGE_MODE_PREFIX },
    },
    {
      menu: 'View',
      title: 'PDF appearance',
      has: among(...PDF_APPEARANCE_IDS),
      radio: { prefix: PDF_APPEARANCE_PREFIX },
    },
    { menu: 'View', title: 'Show', has: among(...SHOW_IDS), prefix: 'Show ' },
    {
      menu: 'View',
      title: 'Overlay',
      has: among(...PDF_OVERLAY_MENU_IDS),
      prefix: PDF_OVERLAY_PREFIX,
    },
    {
      menu: 'View',
      title: HIDE_ISOLATE_LABEL,
      has: among(...HIDE_ISOLATE_MENU_IDS),
    },
    {
      menu: 'View',
      title: 'Color by',
      has: among(...COLOR_BY_IDS),
      gated: true,
      radio: { prefix: COLOR_BY_PREFIX },
    },
    {
      menu: 'View',
      title: 'Pattern by',
      has: among(...PATTERN_BY_IDS),
      gated: true,
      radio: { prefix: PATTERN_BY_PREFIX },
    },
    { menu: 'View', title: 'Navigator', has: among(...NAVIGATOR_IDS) },
    {
      menu: 'View',
      title: 'Sync tiles',
      has: among(...SYNC_TILES_IDS),
      prefix: SYNC_TILES_PREFIX,
      keywords: ['synchronize', 'scroll together', 'link'],
    },
    {
      menu: 'View',
      title: 'Layout',
      has: among(...LAYOUT_IDS),
      gated: true,
      radio: { prefix: LAYOUT_PREFIX },
    },
    { menu: 'Markup', title: 'Stamp', has: among(...STAMP_IDS) },
    { menu: 'Markup', title: 'Image', has: among(...PLACE_IMAGE_IDS) },
    { menu: 'Markup', title: 'Links', has: among(...LINK_IDS) },
    { menu: 'Tools', title: 'Tool sets', has: among(...TOOL_SET_IDS) },
    { menu: 'Measure', title: 'Dimension', has: among(...PDF_DIMENSION_MENU_IDS) },
    helpTutorialsSubmenu<PdfMenuCommand>(PDF_HELP_IDS),
  ],
  PDF_MENUS,
  PDF_MENU_LAYOUT,
)

/** The shortcut table of Help › Keyboard shortcuts. */
export const PDF_HELP_LAYOUT: readonly HelpLayoutEntry[] = [
  { keys: '⌘ / Ctrl K', text: 'Search commands' },
  {
    keys: '← / → or Page Up / Page Down',
    text: 'Previous or next page (the arrows with nothing selected and no tool running)',
  },
  {
    keys: '↑ / ↓ (⇧: further)',
    text: 'Continuous: scroll the pages; Single page, Side by side: previous or next page',
  },
  { keys: 'Home / End or ⌘ ↑ / ⌘ ↓', text: 'First or last page' },
  { keys: '= and - (or with ⌘ / Ctrl)', text: 'Zoom in and out' },
  { keys: '⌘ / Ctrl 0', text: 'Actual size' },
  {
    keys: 'Arrow keys / ⇧ Arrow keys',
    text: 'With markups selected: nudge them (Shift: a larger step)',
  },
  { keys: 'Wheel', text: 'Scroll the pages; with ⌘ / Ctrl, zoom' },
  { keys: 'Wheel past the page', text: 'Single page, Side by side: next or previous page' },
  { keys: 'Middle drag', text: 'Pan' },
  { keys: 'Hold ⌥ / Alt', text: 'Over a page in Select or Pan: Inspect until released' },
  {
    keys: '⌘ / Ctrl B, I, U; ⇧ ⌘ / Ctrl X',
    text: 'While editing text: bold, italic, underline, strikethrough',
  },
  {
    keys: '⇧ ⌘ / Ctrl . and ,',
    text: 'While editing text: superscript and subscript',
  },
  {
    keys: '⇧ ⌘ / Ctrl 8 and 7; Tab, ⇧ Tab',
    text: 'While editing text: bullets and numbering; indent and outdent a list item',
  },
  { keys: '⌘ / Ctrl Enter', text: 'While editing text: accept (Escape cancels)' },
  {
    keys: 'Tab / ⇧ Tab',
    text: 'In a form field: next or previous field, then the next page (Enter commits, Escape cancels)',
  },
  {
    keys: 'Space',
    text: 'On a form checkbox or radio button: tick or choose; the arrow keys step a radio group or dropdown',
  },
  { actions: 'remaining' },
]

// The fixed rows at the foot of Preferences › Keyboard.
registerKeyGestures('pdf', () =>
  PDF_HELP_LAYOUT.flatMap((entry) => ('keys' in entry ? [entry] : [])),
)

/**
 * Consistency of the PDF table beyond the shared `registryProblems` (which checks the bindings of
 * the PDF scope and the reserved keys, KB6): no single key or chord on a reserved key, every action
 * on the `context` surface placed by the right-click menu's structure (none falls out of the menu
 * silently), and every action of a menu in `PDF_MENU_LAYOUT` placed by it once.
 */
export function pdfActionProblems(definitions: readonly PdfActionDefinition[]): string[] {
  const problems: string[] = []
  for (const definition of definitions) {
    for (const key of letterKeysOf(definition))
      if (PDF_RESERVED_KEYS.includes(key)) problems.push(`${definition.id}: key ${key} is reserved`)
    for (const chord of chordsOf(definition))
      if (PDF_RESERVED_KEYS.includes(chord[0]))
        problems.push(`${definition.id}: chord ${chord} starts with a reserved key`)
    if (definition.surfaces.includes('context') && !pdfContextMenuPlaces(definition.id))
      problems.push(`${definition.id}: on the context surface but not placed in the context menu`)
  }
  problems.push(
    ...pdfMenuStructure.layoutProblems(
      definitions.flatMap(({ id, menu, surfaces }) => (menu ? [{ id, menu, surfaces }] : [])),
    ),
  )
  return problems
}
