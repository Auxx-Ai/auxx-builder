/**
 * Local workspace identity is independent of saved view and document history. The panes and tabs
 * of the app frame (PDF editor plan, section 2), generic over the camera `C` a presentation keeps;
 * each app supplies its camera (the design app's in `src/editor/workspace/contracts.ts`).
 */
import type { TakeoffTileTarget } from '../../takeoff/contract/tile'
import type { WindowBounds } from '../../app-windows/window-bounds'

export type WorkspacePreset =
  | 'single'
  | 'side-by-side'
  | 'stacked'
  | 'large-left'
  | 'large-right'
  /** A full-width tile on top, two side by side below (tile drop zones, DZ1). */
  | 'large-top'
  /** Two side by side on top, a full-width tile below (DZ1). */
  | 'large-bottom'
  | 'grid'
/** Every layout, in the layout menu's order. */
export const WORKSPACE_PRESETS: readonly WorkspacePreset[] = [
  'single',
  'side-by-side',
  'stacked',
  'large-left',
  'large-right',
  'large-top',
  'large-bottom',
  'grid',
]
/**
 * What a presentation shows: a saved view of the open document, a whole document (a PDF, for the
 * PDF workspace) or the Markups List (PDF workspace), which follows the document of the last active
 * pages tab ([Markups List as a tile](docs/plans/editor/pdf-markups-list-tile.md)), and the takeoff
 * Summary (PDF workspace) and the Drawing index (PDF workspace) and the Cost tile (PDF workspace),
 * which follow it the same way. The design editor opens view targets, and sheets: a page of a
 * library PDF shown read-only beside the design (IL-8 step 3), never the active presentation;
 * `pageId` null shows the first page.
 */
export type PresentationTarget =
  | { kind: 'view'; viewId: string }
  | { kind: 'document'; documentId: string }
  | { kind: 'markups-list' }
  | { kind: 'takeoff-summary' }
  | { kind: 'drawing-index' }
  | { kind: 'estimate-cost' }
  | { kind: 'agent-activity' }
  | { kind: 'takeoff-guide' }
  /** Takeoff in 3D, PDF workspace. */
  | { kind: 'takeoff-3d' }
  /** What changed in <issue>, PDF workspace. */
  | { kind: 'issue-impact' }
  /** The Changes tile, PDF workspace. */
  | { kind: 'project-changes' }
  | { kind: 'sheet'; documentId: string; pageId: string | null }
  /** A detail board in the PDF app. */
  | { kind: 'board'; documentId: string }
  /** The takeoff workbook in the PDF app. */
  | TakeoffTileTarget
export interface WorkspacePresentation<C = unknown> {
  id: string
  target: PresentationTarget
  camera: C
}
export interface WorkspaceTile {
  id: string
  presentationIds: string[]
  displayedPresentationId: string
}
/**
 * The bottom strip (Markups List as a tile, L2): one tile laid out full width under the others,
 * which `preset` and `ratios` lay out above it. It is an ordinary entry of `tiles` with tabs, and
 * it does not count toward `WORKSPACE_MAX_TILES` (L8). `ratio` is its share of the canvas height.
 */
export interface WorkspaceStrip {
  tileId: string
  ratio: number
}
/**
 * A tile window (tile windows plan, TW4, TW9, TW14): a window of its own holding a layout of
 * tiles, laid out by its own `preset` and `ratios` with at most `WORKSPACE_MAX_TILES` tiles. Its
 * tiles are entries of the workspace's `tiles` listed in `tileIds`; tiles no window lists are the
 * main window's. It has no bottom strip.
 */
export interface WorkspaceWindow {
  id: string
  /** Where the window was, on the display `displayId`. */
  bounds: WindowBounds
  /** The display the window was on; another display takes it when that one is gone (TW9). */
  displayId: string
  preset: WorkspacePreset
  /** As the workspace's `ratios`, for this window's tiles. */
  ratios: number[]
  /** The window's tiles, in layout order. */
  tileIds: string[]
  maximizedTileId: string | null
  /** The window is full screen (on macOS its own Space, TW14). */
  fullScreen: boolean
  /**
   * The main window's tile each of the window's tabs came from, by presentation id: where Move to
   * main window and closing the window put it back while that tile is open (TW6, Q1).
   */
  returnTileIds: Record<string, string>
}
/** A new tile window as the renderer asks for it (TW5): its id, chosen by the opener, and place. */
export interface WorkspaceWindowOpening {
  id: string
  bounds: WindowBounds
  displayId: string
  fullScreen?: boolean
}
/** Where a tile window is, as the platform reports it after a move, resize or full screen change. */
export type WorkspaceWindowPlacement = Pick<WorkspaceWindow, 'bounds' | 'displayId' | 'fullScreen'>
export interface WorkspaceState<C = unknown> {
  /** The open document (a design, or later a PDF) the layout belongs to. */
  documentId: string
  /** The main window's layout; tile windows have their own (`windows`). */
  preset: WorkspacePreset
  /** Primary divider, then left/right vertical dividers; all strictly between zero and one. */
  ratios: number[]
  /** Every tile, the main window's and the tile windows'. */
  tiles: WorkspaceTile[]
  presentations: Record<string, WorkspacePresentation<C>>
  /** One active presentation across every window (TW8). */
  activePresentationId: string
  /** The main window's maximized tile. */
  maximizedTileId: string | null
  /** The bottom strip; absent or null without one (the design app never has one). */
  strip?: WorkspaceStrip | null
  /** The tile windows; absent or empty with none. */
  windows?: WorkspaceWindow[]
}
export interface WorkspaceSurfaceIdentity {
  tileId: string
  presentationId: string
  target: PresentationTarget
  /** The target's view; undefined for a document target. */
  viewId: string | undefined
}
export type WorkspaceActivationCause =
  | 'header'
  | 'canvas'
  | 'wheel'
  | 'middle-drag'
  | 'keyboard'
  | 'open'
  /** A window took the focus (tile windows plan, TW8). */
  | 'window'
export type WorkspacePreflight = { allowed: true } | { allowed: false; reason: string }
export interface WorkspaceCommandOwner {
  presentationId: string
  viewId: string
  pointerId?: number
}
export interface WorkspaceOperations<C = unknown> {
  activate: (presentationId: string, cause?: WorkspaceActivationCause) => void
  openView: (viewId: string, newTile?: boolean) => void
  closePresentation: (presentationId: string) => void
  /**
   * Moves the tab into tile `tileId`, before tab `before` (null: at the end); within its own tile
   * only with `before` given, which reorders it.
   */
  movePresentation: (presentationId: string, tileId: string, before?: string | null) => void
  /** Lays out the main window, or tile window `windowId` (TW4). */
  setPreset: (preset: WorkspacePreset, windowId?: string) => void
  /** The main window's dividers, or tile window `windowId`'s. */
  setRatios: (ratios: number[], windowId?: string) => void
  /** Resizes the bottom strip; required where the workspace can have one. */
  setStripRatio?: (ratio: number) => void
  /** Maximizes a tile in its window; null restores the main window's layout, or `windowId`'s. */
  maximize: (tileId: string | null, windowId?: string) => void
  /** The next tile of a window: `windowId`'s (null: the main window), else the active tab's. */
  cycle: (direction?: 1 | -1, windowId?: string | null) => void
  updateCamera: (presentationId: string, camera: Partial<C>) => void
  /** A tab's menu (`tab-commands.ts`): closes several tabs, as `closePresentation` closes each. */
  closePresentations?: (presentationIds: readonly string[]) => void
  /** A tab's menu: moves a tab, or with `duplicate` a copy of it, into a new tile. */
  splitPresentation?: (presentationId: string, split: TabSplit, duplicate?: boolean) => void
  /**
   * A tab dropped on a tile's edge or a window's outer edge (tile drop zones): moved into a new
   * tile there, as `dropRefusal` allows. Absent: drops only add tabs to tiles.
   */
  dropPresentation?: (presentationId: string, drop: TabEdgeDrop) => void
  /**
   * Whether a tab belongs to the bottom strip (DZ4: the Markups List, the Summary, the Estimator's
   * Issues, …); absent: the workspace has no strip.
   */
  isStripTab?: (presentationId: string) => boolean
  /** A strip tab dropped on the main window's outer bottom edge: into the strip, made if none. */
  moveToStrip?: (presentationId: string) => void
  /** A tab's menu: whether Duplicate in new tile copies this tab; absent: no tab is copied. */
  canDuplicate?: (presentationId: string) => boolean
  /** A tab's menu: Duplicate tab, a copy of a tab `canDuplicate` allows beside it in its tile. */
  duplicatePresentation?: (presentationId: string) => void
  /** Reopen closed tab: puts a closed tab back, or activates it while it is open. */
  restorePresentation?(closed: ClosedTab<WorkspacePresentation<C>>): void
  /**
   * Reopen closed tab after a whole tile closed (tile close, TC9): its tabs back at once in one
   * tile, the same one shown. Absent: the tabs are remembered one by one.
   */
  restoreTile?(closed: ClosedTile<WorkspacePresentation<C>>): void
  /** Why the app refuses to close tabs `presentationIds` (TC17), or null; absent: it never does. */
  closeRefusal?: (presentationIds: readonly string[]) => string | null
  /**
   * Move to new window, or with `duplicate` Duplicate in new window (tile windows plan, TW5): the
   * tab, or a copy of it where `canDuplicate` allows, alone in new tile window `window`, active.
   * The opener opens the window itself first (`Platform.tileWindows.open` with `window.id`); a
   * refused move (`newWindowRefusal`) changes nothing. Absent: the workspace has no tile windows.
   */
  openWindow?: (presentationId: string, window: WorkspaceWindowOpening, duplicate?: boolean) => void
  /**
   * Moves a tab into another window: the main window (null; Move to main window, TW5) at the tile
   * it came from while that tile is open, else the active tab's tile there; or tile window
   * `windowId`, at its maximized or first tile. Onto a given tile: `movePresentation`.
   */
  moveToWindow?: (presentationId: string, windowId: string | null) => void
  /**
   * Several selected tabs moved together (tab multi-select, TMSQ5, TMSQ6): `lead` goes first as its
   * own move would, the others join its tile beside it in the order of `presentationIds`, and the
   * tile shows `lead`; the active tab stays the one that was active. All or nothing: where any tab
   * cannot move, nothing changes (`moveTabSet`). Absent: the workspace moves tabs one at a time.
   */
  moveTabs?: (presentationIds: readonly string[], lead: string, move: TabSetMove) => void
  /** A tile window closed (TW6): its tabs back in the main window, at the tiles they came from. */
  closeWindow?: (windowId: string) => void
  /**
   * A window took the focus (TW8): the tab its tile `tileId` shows (the tile with the focus, when
   * the opener knows it), else the tab of its maximized or first tile, becomes the active
   * presentation; nothing changes while the active tab is in that window already. The main
   * window: null.
   */
  focusWindow?: (windowId: string | null, tileId?: string) => void
  /** A tile window moved, resized or went in or out of full screen (TW9, TW14). */
  placeWindow?: (windowId: string, placement: Partial<WorkspaceWindowPlacement>) => void
}
/**
 * Where a set of selected tabs goes together (tab multi-select, `WorkspaceOperations.moveTabs`):
 * into tile `tileId` before tab `before` (null or absent: at the end); a split or an edge drop
 * into one new tile; one new tile window; or another window (`moveToWindow`'s place).
 */
export type TabSetMove =
  | { kind: 'tile'; tileId: string; before?: string | null }
  | { kind: 'split'; split: TabSplit }
  | { kind: 'drop'; drop: TabEdgeDrop }
  | { kind: 'window'; window: WorkspaceWindowOpening }
  | { kind: 'to-window'; windowId: string | null }
/** Where a tab's split puts the new tile: right of the tab's tile, below it, or where there is room. */
export type TabSplit = 'right' | 'down' | 'new'
/** A side of a tile or of a window's tiles a tab is dropped on (tile drop zones). */
export type TabDropSide = 'left' | 'right' | 'top' | 'bottom'
/**
 * A tab dropped on an edge: of tile `tileId`, splitting it, or (`tileId` null) on the outer edge of
 * window `windowId`'s tiles (null: the main window), across all of them (DZ2).
 */
export interface TabEdgeDrop {
  tileId: string | null
  windowId: string | null
  side: TabDropSide
}
/** A closed tab as Reopen closed tab puts it back: itself, its tile and its place there. */
export interface ClosedTab<P extends WorkspacePresentation = WorkspacePresentation> {
  presentation: P
  tileId: string
  index: number
}
/** A whole tile as Reopen closed tab puts it back (tile close, TC9): one entry, never split. */
export interface ClosedTile<P extends WorkspacePresentation = WorkspacePresentation> {
  tileId: string
  tabs: P[]
  displayedPresentationId: string
  /** The tile window it was in; null: the main window. */
  windowId: string | null
  /** Its share of the height where it was the bottom strip; null: it was laid out by the preset. */
  stripRatio: number | null
  /** Its place in its window's preset; back there while only this tile is missing from it. */
  place: { preset: WorkspacePreset; ratios: number[]; index: number } | null
}
/**
 * Selected tabs closed together (tab multi-select, TMSQ7): one entry, so one Reopen closed tab puts
 * them all back at their places, in `batch` order (lowest index first within a tile).
 */
export interface ClosedTabs<P extends WorkspacePresentation = WorkspacePresentation> {
  batch: ClosedTab<P>[]
}
/** What Reopen closed tab keeps: tabs closed one by one, selected tabs closed together, whole tiles. */
export type ClosedEntry<P extends WorkspacePresentation = WorkspacePresentation> =
  | ClosedTab<P>
  | ClosedTabs<P>
  | ClosedTile<P>
/** Tiles laid out by the preset; the bottom strip is extra. */
export const WORKSPACE_MAX_TILES = 4
/** The bottom strip's share of the canvas height when it opens. */
export const WORKSPACE_STRIP_DEFAULT_RATIO = 0.3
/**
 * The builder's workspace preference. 2: `documentId` and presentation targets; 3: the tile
 * windows (`windows`, tile windows plan TW9; a version 2 entry has none). Older entries are
 * upgraded as they are read.
 */
export const WORKSPACE_PREFERENCE_VERSION = 3

export const viewTarget = (viewId: string): PresentationTarget => ({ kind: 'view', viewId })
export const sheetTarget = (
  documentId: string,
  pageId: string | null = null,
): PresentationTarget => ({
  kind: 'sheet',
  documentId,
  pageId,
})
/** Whether a presentation shows a sheet (a PDF page beside the design), which is never active. */
export const isSheetPresentation = (
  presentation: Pick<WorkspacePresentation, 'target'> | undefined | null,
): boolean => presentation?.target.kind === 'sheet'
/** The view a presentation shows, or undefined for a document target or a missing presentation. */
export const presentationViewId = (
  presentation: Pick<WorkspacePresentation, 'target'> | undefined | null,
): string | undefined =>
  presentation?.target.kind === 'view' ? presentation.target.viewId : undefined
