/**
 * The PDF app's workspace reducer (PDF-1 brief, P1-h; plan). Tabs are documents: each presentation
 * shows one PDF and keeps its page, camera, view rotation, page mode and layer visibility. Panes
 * follow the shell's `WorkspaceLayout` presets. Unlike the design app's workspace, the PDF
 * workspace may be empty (no PDF open): the state is then `null`. The Markups List is one tab that
 * follows the document of the last active pages tab and opens in the shell's bottom strip.
 */
import {
  defaultRatios,
  mainTiles,
  normalizedPreset,
  presentationIdentity,
  presetTileCount,
  presetTiles,
  windowOfPresentation,
  windowOfTile,
} from '../../shell/workspace/selectors'
import {
  type ClosedTab,
  type ClosedTile,
  type TabEdgeDrop,
  type TabSetMove,
  type TabSplit,
  WORKSPACE_MAX_TILES,
  WORKSPACE_STRIP_DEFAULT_RATIO,
  type WorkspacePreset,
  type WorkspaceTile,
  type WorkspaceWindowOpening,
  type WorkspaceWindowPlacement,
} from '../../shell/workspace/contracts'
import { duplicateTab, restoreTab, restoreTile, splitTab } from '../../shell/workspace/tab-commands'
import { dropTab, tabToStrip } from '../../shell/workspace/tab-drop'
import { moveTabSet } from '../../shell/workspace/tab-set'
import {
  closeTabWindow,
  followMaximized,
  inWindow,
  windowToMainBesideStrip,
  moveTabToWindow,
  openTabWindow,
  placeTabWindow,
  settleWindows,
  tilesWithTabMoved,
  windowFocusTarget,
  withReturnTile,
} from '../../shell/workspace/windows'
import {
  boardDocumentId,
  followerPresentationId,
  isFollowerPresentation,
  type PdfFollowerKind,
  pagesDocumentId,
  PDF_WORKSPACE_ID,
  type PdfCamera,
  type PdfPresentation,
  type PdfPresentationTarget,
  takeoffTileTarget,
  type PdfViewRotation,
  type PdfWorkspaceState,
} from './contracts'
import type { TakeoffTileTarget } from '../../takeoff/contract/tile'

/** The workspace, or null with no PDF open. */
export type PdfWorkspace = PdfWorkspaceState | null

/**
 * A copy of pages tab `presentation` at its page and camera, showing `documentId` when given (a
 * Sheets tab's copy); null for any other tab (a follower is one of its kind).
 */
function copyOfPages(
  presentation: PdfPresentation | undefined,
  documentId?: string,
): PdfPresentation | null {
  if (!pagesDocumentId(presentation)) return null
  const copy: PdfPresentation = {
    ...structuredClone(presentation!),
    id: pdfWorkspaceId('presentation'),
  }
  // Show original colors is the pane's alone.
  delete copy.showOriginalColors
  return documentId ? { ...copy, target: { kind: 'document', documentId } } : copy
}

export function defaultPdfCamera(): PdfCamera {
  return { zoom: 1, pan: { x: 0, y: 0 } }
}

let sequence = 0
export function pdfWorkspaceId(kind: 'tile' | 'presentation'): string {
  return `${kind}-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${++sequence}`}`
}

function createPresentation(target: PdfPresentationTarget, id: string): PdfPresentation {
  return {
    id,
    target,
    camera: defaultPdfCamera(),
    pageId: null,
    rotation: 0,
    pageMode: 'continuous',
    coverPage: false,
    layerVisibility: {},
  }
}

/** A tab showing the pages of `documentId`. */
export const createPdfPresentation = (
  documentId: string,
  id = pdfWorkspaceId('presentation'),
): PdfPresentation => createPresentation({ kind: 'document', documentId }, id)

/** A tab showing the detail board `documentId` (its page fields stay unused). */
export const createBoardPresentation = (
  documentId: string,
  id = pdfWorkspaceId('presentation'),
): PdfPresentation => createPresentation({ kind: 'board', documentId }, id)

/** The tab of `documentId` of `kind`: a PDF's pages or a board. */
const createTargetPresentation = (documentId: string, kind: 'document' | 'board') =>
  kind === 'board' ? createBoardPresentation(documentId) : createPdfPresentation(documentId)
/** The document a tab of `kind` shows, or null. */
const targetDocumentId = (
  presentation: PdfPresentation | undefined,
  kind: 'document' | 'board',
): string | null =>
  kind === 'board' ? boardDocumentId(presentation) : pagesDocumentId(presentation)

/** The Markups List tab (its page fields stay unused). */
export const createMarkupsListPresentation = (
  id = pdfWorkspaceId('presentation'),
): PdfPresentation => createPresentation({ kind: 'markups-list' }, id)

/** The takeoff Summary tab (its page fields stay unused). */
export const createSummaryPresentation = (id = pdfWorkspaceId('presentation')): PdfPresentation =>
  createPresentation({ kind: 'takeoff-summary' }, id)

/** The Drawing index tab (its page fields stay unused). */
export const createDrawingIndexPresentation = (
  id = pdfWorkspaceId('presentation'),
): PdfPresentation => createPresentation({ kind: 'drawing-index' }, id)

/** The Cost tile (`ES-3`; its page fields stay unused). */
export const createEstimateCostPresentation = (
  id = pdfWorkspaceId('presentation'),
): PdfPresentation => createPresentation({ kind: 'estimate-cost' }, id)

/** The Agent activity tile (its page fields stay unused). */
export const createAgentActivityPresentation = (
  id = pdfWorkspaceId('presentation'),
): PdfPresentation => createPresentation({ kind: 'agent-activity' }, id)
/** The Guide tile (its page fields stay unused). */
export const createGuidePresentation = (id = pdfWorkspaceId('presentation')): PdfPresentation =>
  createPresentation({ kind: 'takeoff-guide' }, id)

/** The Takeoff in 3D tile (its page fields stay unused). */
export const createTakeoff3dPresentation = (id = pdfWorkspaceId('presentation')): PdfPresentation =>
  createPresentation({ kind: 'takeoff-3d' }, id)

/** What changed in <issue> (its page fields stay unused). */
export const createIssueImpactPresentation = (
  id = pdfWorkspaceId('presentation'),
): PdfPresentation => createPresentation({ kind: 'issue-impact' }, id)

/** The Changes tile (its page fields stay unused). */
export const createProjectChangesPresentation = (
  id = pdfWorkspaceId('presentation'),
): PdfPresentation => createPresentation({ kind: 'project-changes' }, id)

/** One pane with one tab showing `documentId` (a PDF's pages, or a board with `kind` `board`). */
export function createPdfWorkspace(
  documentId: string,
  kind: 'document' | 'board' = 'document',
): PdfWorkspaceState {
  const presentation = createTargetPresentation(documentId, kind)
  return {
    documentId: PDF_WORKSPACE_ID,
    preset: 'single',
    ratios: defaultRatios('single'),
    tiles: [
      {
        id: pdfWorkspaceId('tile'),
        presentationIds: [presentation.id],
        displayedPresentationId: presentation.id,
      },
    ],
    presentations: { [presentation.id]: presentation },
    activePresentationId: presentation.id,
    maximizedTileId: null,
    strip: null,
    followedPresentationId: kind === 'board' ? null : presentation.id,
  }
}

/** What a tab keeps beside its camera, changed by the page view, the status bar and the panel. */
export type PdfPresentationPatch = Partial<
  Pick<
    PdfPresentation,
    | 'pageId'
    | 'rotation'
    | 'pageMode'
    | 'coverPage'
    | 'layerVisibility'
    | 'stitch'
    | 'showOriginalColors'
    | 'takeoff3dCamera'
    | 'takeoff3dSolidOpacity'
    | 'takeoff3dHiddenConditions'
    | 'takeoff3dHiddenColorValues'
  >
>

export type PdfWorkspaceAction =
  | { type: 'replace'; state: PdfWorkspace }
  /**
   * Opens `documentId`: activates a tab already showing it unless `newTile` or `newTab`. With
   * `background` (an agent's open, agent documents plan A8), a new tab goes behind the active one
   * in its pane and nothing is activated; a document with a tab already is left as it is.
   */
  | {
      type: 'open'
      documentId: string
      newTile?: boolean
      newTab?: boolean
      background?: boolean
      /** `board`: a detail board's tab; absent: a PDF's pages. */
      kind?: 'document' | 'board'
    }
  /**
   * Opens the Markups List in the bottom strip (L2), or activates it where it is; nothing without
   * a pages tab to follow.
   */
  | { type: 'open-list' }
  /** View › Markups List (`MK`, L4): closes the list wherever it is, else opens it. */
  | { type: 'toggle-list' }
  /**
   * Opens the takeoff Summary (`TS`) as a tab of the bottom strip beside the Markups List (a new
   * strip without one), or activates it where it is.
   */
  | { type: 'open-summary' }
  /** Closes the Summary wherever it is, else opens it. */
  | { type: 'toggle-summary' }
  /**
   * Opens the Drawing index (one tile) in the bottom strip beside the Markups List and the Summary,
   * or activates it where it is.
   */
  | { type: 'open-index' }
  /** View › Drawing index (`DX`): closes it wherever it is, else opens it. */
  | { type: 'toggle-index' }
  /** Opens the Cost tile (`ES-3`) in the bottom strip, or activates it where it is. */
  | { type: 'open-cost' }
  /** View › Cost: closes it wherever it is, else opens it. */
  | { type: 'toggle-cost' }
  /** View › Agent activity: closes it wherever it is, else opens it. */
  | { type: 'toggle-activity' }
  /** Opens the Guide tile in the bottom strip, or activates it where it is. */
  | { type: 'open-guide' }
  /** View › Guide (`GU`): closes it wherever it is, else opens it. */
  | { type: 'toggle-guide' }
  /** View › 3D view (`3D`): closes it wherever it is, else opens it. */
  /**
   * `keepActive`: the tab in use stays active, with its toolbar, as the tile opens beside it (not
   * where the tile would then not show: a filled layout).
   */
  | { type: 'toggle-takeoff-3d'; keepActive?: boolean }
  | { type: 'open-impact' }
  /** View › Changes (`CG`): closes it wherever it is, else opens it. */
  | { type: 'toggle-changes' }
  /**
   * Opens the takeoff workbook's tile of `target.projectId`, one per project: its tab set and
   * activated where it is, else a new tab, in a new tile with `newTile`.
   */
  | { type: 'open-takeoff'; target: TakeoffTileTarget; newTile?: boolean }
  | { type: 'activate'; presentationId: string }
  | { type: 'close'; presentationId: string }
  /** A tab's menu: closes several tabs (Close others, …). */
  | { type: 'close-many'; presentationIds: readonly string[] }
  /**
   * A tab's menu: moves a tab into a new tile, or with `duplicate` a copy of a pages tab at its
   * page and camera (a follower tile is one of its kind and is not copied). `copyDocumentId`: the
   * copy shows that document instead (a project's further Sheets tab: the app mints and forks it
   * first); absent, the same document.
   */
  | {
      type: 'split'
      presentationId: string
      split: TabSplit
      duplicate?: boolean
      copyDocumentId?: string
    }
  /** A tab's menu: Duplicate tab, a copy of a pages tab beside it in its tile (as `split`'s). */
  | { type: 'duplicate'; presentationId: string; copyDocumentId?: string }
  /** Reopen closed tab: the tab back where it was; a follower open again is activated instead. */
  | { type: 'restore'; closed: ClosedTab<PdfPresentation> }
  /** Reopen closed tab after a whole tile closed: its tabs back at once in one tile (TC9). */
  | { type: 'restore-tile'; closed: ClosedTile<PdfPresentation> }
  /** Closes every tab of the document (closed, moved to Trash or deleted). */
  | { type: 'close-document'; documentId: string }
  | { type: 'move'; presentationId: string; tileId: string; before?: string | null }
  /** A tab dropped on a tile's or a window's edge: alone in a new tile there (`tab-drop.ts`). */
  | { type: 'drop'; presentationId: string; drop: TabEdgeDrop }
  /**
   * Several selected tabs moved together, led by `lead` (tab multi-select, `moveTabSet`): each by
   * this reducer's own single-tab action (return tiles, the maximized tile follow); all or none.
   */
  | {
      type: 'move-tabs'
      presentationIds: readonly string[]
      lead: string
      move: TabSetMove
    }
  /** A follower dropped on the main window's bottom edge: into the bottom strip (DZ4). */
  | { type: 'to-strip'; presentationId: string }
  /** Lays out the main window, or tile window `windowId` (tile windows plan, TW4). */
  | { type: 'preset'; preset: WorkspacePreset; windowId?: string }
  | { type: 'ratios'; ratios: number[]; windowId?: string }
  | { type: 'strip-ratio'; ratio: number }
  /** Maximizes a tile in its window; null restores the main window, or tile window `windowId`. */
  | { type: 'maximize'; tileId: string | null; windowId?: string }
  /** The next tile of window `windowId` (null: the main window), by default the active tab's. */
  | { type: 'cycle'; direction: 1 | -1; windowId?: string | null }
  /**
   * Move to new window, or with `duplicate` Duplicate in new window (tile windows plan, TW5): the
   * tab, or a copy of a pages tab (showing `copyDocumentId` when given, as `split`'s), alone in
   * new tile window `window`, active.
   */
  | {
      type: 'open-window'
      presentationId: string
      window: WorkspaceWindowOpening
      duplicate?: boolean
      copyDocumentId?: string
    }
  /** Move to main window (null) or into tile window `windowId` (TW5, TW6). */
  | { type: 'move-to-window'; presentationId: string; windowId: string | null }
  /** Tile window `windowId` closed: its tabs back in the main window (TW6). */
  | { type: 'close-window'; windowId: string }
  /** A window took the focus: the tab it shows becomes active (TW8). */
  | { type: 'focus-window'; windowId: string | null; tileId?: string }
  /** A tile window moved, resized or went in or out of full screen (TW9, TW14). */
  | { type: 'place-window'; windowId: string; placement: Partial<WorkspaceWindowPlacement> }
  | { type: 'camera'; presentationId: string; camera: Partial<PdfCamera> }
  | { type: 'presentation'; presentationId: string; patch: PdfPresentationPatch }
  | { type: 'rotate'; presentationId: string; quarterTurns: number }

/** The view rotation after `quarterTurns` clockwise quarter turns (negative: counterclockwise). */
export function rotateView(rotation: PdfViewRotation, quarterTurns: number): PdfViewRotation {
  const turns = (((rotation / 90 + quarterTurns) % 4) + 4) % 4
  return (turns * 90) as PdfViewRotation
}

/** The main window's preset fitted to its tiles, and its maximized tile one of them. */
function normalizeTileCount(state: PdfWorkspaceState): PdfWorkspaceState {
  return {
    ...state,
    preset: normalizedPreset(state.preset, presetTiles(state).length),
    maximizedTileId: mainTiles(state).some((tile) => tile.id === state.maximizedTileId)
      ? state.maximizedTileId
      : null,
  }
}

const sameValue = (first: unknown, second: unknown): boolean => {
  if (first === second) return true
  if (!first || !second || typeof first !== 'object' || typeof second !== 'object') return false
  const a = first as Record<string, unknown>
  const b = second as Record<string, unknown>
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]))
  )
}

/** Removes presentations from the tiles; null when no tab is left. */
function withoutPresentations(
  state: PdfWorkspaceState,
  removed: ReadonlySet<string>,
): PdfWorkspace {
  if (!removed.size) return state
  const presentations = { ...state.presentations }
  for (const id of removed) delete presentations[id]
  if (!Object.keys(presentations).length) return null
  const activeTile = presentationIdentity(state)?.tileId
  const tiles = state.tiles
    .map((tile): WorkspaceTile => {
      const ids = tile.presentationIds.filter((id) => !removed.has(id))
      return {
        ...tile,
        presentationIds: ids,
        displayedPresentationId: removed.has(tile.displayedPresentationId)
          ? (ids[Math.max(0, tile.presentationIds.indexOf(tile.displayedPresentationId) - 1)] ??
            ids[0])
          : tile.displayedPresentationId,
      }
    })
    .filter((tile) => tile.presentationIds.length)
  const activePresentationId = removed.has(state.activePresentationId)
    ? (tiles.find((tile) => tile.id === activeTile) ?? tiles[0]).displayedPresentationId
    : state.activePresentationId
  return normalizeTileCount(
    windowToMainBesideStrip({ ...state, presentations, tiles, activePresentationId }),
  )
}

/** Tab `presentationId` shown and active, in the layout of its window (tile windows plan, TW8). */
function activate(state: PdfWorkspaceState, presentationId: string): PdfWorkspaceState {
  return inWindow(state, windowOfPresentation(state, presentationId), (layout) =>
    activateIn(layout, presentationId),
  )
}

function activateIn(state: PdfWorkspaceState, presentationId: string): PdfWorkspaceState {
  const identity = presentationIdentity(state, presentationId)
  if (!identity) return state
  const tile = state.tiles.find((candidate) => candidate.id === identity.tileId)!
  if (
    state.activePresentationId === presentationId &&
    tile.displayedPresentationId === presentationId &&
    (!state.maximizedTileId || state.maximizedTileId === identity.tileId)
  )
    return state
  return {
    ...state,
    activePresentationId: presentationId,
    tiles: state.tiles.map((candidate) =>
      candidate.id === identity.tileId
        ? { ...candidate, displayedPresentationId: presentationId }
        : candidate,
    ),
    maximizedTileId: state.maximizedTileId ? identity.tileId : null,
  }
}

function updatePresentation(
  state: PdfWorkspaceState,
  presentationId: string,
  update: (presentation: PdfPresentation) => PdfPresentation,
): PdfWorkspaceState {
  const presentation = state.presentations[presentationId]
  if (!presentation) return state
  const next = update(presentation)
  if (next === presentation) return state
  return { ...state, presentations: { ...state.presentations, [presentationId]: next } }
}

/**
 * Keeps what every action must leave true: the strip exists only beside other tiles and stays the
 * last tile; the Markups List closes with the last pages tab; `followedPresentationId` is the
 * active pages tab, else the one followed before while it is open, else one shown, else any.
 * Returns the state itself when nothing changes.
 */
function settle(state: PdfWorkspace): PdfWorkspace {
  if (!state) return state
  const pages = Object.values(state.presentations).filter((entry) => pagesDocumentId(entry))
  const followers = Object.values(state.presentations).filter(isFollowerPresentation)
  if (followers.length && !pages.length)
    return settle(withoutPresentations(state, new Set(followers.map((entry) => entry.id))))
  let next = settleWindows(state)
  if (next.strip) {
    // The strip is the main window's (tile windows plan, TW4): last of its tiles.
    const main = mainTiles(next)
    const stripTile = main.find((tile) => tile.id === next.strip!.tileId)
    if (!stripTile || main.length === 1) next = normalizeTileCount({ ...next, strip: null })
    else if (main.at(-1) !== stripTile) {
      const others = next.tiles.filter((tile) => !main.includes(tile))
      next = {
        ...next,
        tiles: [...main.filter((tile) => tile !== stripTile), stripTile, ...others],
      }
    }
  }
  const current = next
  const active = current.presentations[current.activePresentationId]
  const followed = pagesDocumentId(active)
    ? active.id
    : pages.some((entry) => entry.id === current.followedPresentationId)
      ? current.followedPresentationId
      : (current.tiles
          .map((tile) => tile.displayedPresentationId)
          .find((id) => pagesDocumentId(current.presentations[id])) ??
        pages[0]?.id ??
        null)
  return followed === current.followedPresentationId
    ? current
    : { ...current, followedPresentationId: followed }
}

/** The strip's share when the 3D tile opens it: its cube and toolbar need more than a list's rows. */
const TAKEOFF_3D_STRIP_RATIO = 0.5

/**
 * A follower tab (the Markups List, the Summary) in the bottom strip, or activated where it is
 * already open. With a strip open the new tab joins it, active there; the pages stay active.
 */
function openFollower(state: PdfWorkspace, kind: PdfFollowerKind): PdfWorkspace {
  if (!state || !state.followedPresentationId) return state
  const existing = followerPresentationId(state, kind)
  if (existing) return activate(state, existing)
  const list =
    kind === 'markups-list'
      ? createMarkupsListPresentation()
      : kind === 'takeoff-summary'
        ? createSummaryPresentation()
        : kind === 'estimate-cost'
          ? createEstimateCostPresentation()
          : kind === 'agent-activity'
            ? createAgentActivityPresentation()
            : kind === 'takeoff-guide'
              ? createGuidePresentation()
              : kind === 'takeoff-3d'
                ? createTakeoff3dPresentation()
                : kind === 'issue-impact'
                  ? createIssueImpactPresentation()
                  : kind === 'project-changes'
                    ? createProjectChangesPresentation()
                    : createDrawingIndexPresentation()
  const stripTile = state.strip && state.tiles.find((tile) => tile.id === state.strip!.tileId)
  if (stripTile)
    return {
      ...state,
      tiles: state.tiles.map((tile) =>
        tile === stripTile
          ? {
              ...tile,
              presentationIds: [...tile.presentationIds, list.id],
              displayedPresentationId: list.id,
            }
          : tile,
      ),
      presentations: { ...state.presentations, [list.id]: list },
      maximizedTileId: null,
    }
  const tile = {
    id: pdfWorkspaceId('tile'),
    presentationIds: [list.id],
    displayedPresentationId: list.id,
  }
  // The pages stay active: the list opens beside the work (as the dock did), not in front of it.
  return {
    ...state,
    tiles: [...state.tiles, tile],
    presentations: { ...state.presentations, [list.id]: list },
    strip: {
      tileId: tile.id,
      ratio: kind === 'takeoff-3d' ? TAKEOFF_3D_STRIP_RATIO : WORKSPACE_STRIP_DEFAULT_RATIO,
    },
    maximizedTileId: null,
  }
}

/** A new tab of `documentId` behind the active tab of its pane, unless the document has one. */
function openBehind(
  state: PdfWorkspaceState,
  documentId: string,
  kind: 'document' | 'board' = 'document',
): PdfWorkspaceState {
  if (
    Object.values(state.presentations).some((entry) => targetDocumentId(entry, kind) === documentId)
  )
    return state
  const presentation = createTargetPresentation(documentId, kind)
  let tileId = presentationIdentity(state)!.tileId
  if (tileId === state.strip?.tileId && state.followedPresentationId)
    tileId = presentationIdentity(state, state.followedPresentationId)?.tileId ?? tileId
  return {
    ...state,
    tiles: state.tiles.map((tile) =>
      tile.id === tileId
        ? { ...tile, presentationIds: [...tile.presentationIds, presentation.id] }
        : tile,
    ),
    presentations: { ...state.presentations, [presentation.id]: presentation },
  }
}

/** New tab `presentation`, active, in a new tile or in the pane of the active tab or its pages. */
function openNewTab(
  state: PdfWorkspaceState,
  presentation: PdfPresentation,
  newTile?: boolean,
): PdfWorkspaceState {
  const id = presentation.id
  // A document opened with the Markups List active goes beside the pages it follows, not into
  // the bottom strip.
  // In a tile window's layout (`reduce`) the active tab may be in another window.
  let activeTile = presentationIdentity(state)?.tileId
  if ((!activeTile || activeTile === state.strip?.tileId) && state.followedPresentationId)
    activeTile = presentationIdentity(state, state.followedPresentationId)?.tileId ?? activeTile
  activeTile ??= state.tiles[0].id
  const tiles =
    newTile && presetTiles(state).length < WORKSPACE_MAX_TILES
      ? [
          ...state.tiles,
          { id: pdfWorkspaceId('tile'), presentationIds: [id], displayedPresentationId: id },
        ]
      : state.tiles.map((tile) =>
          tile.id === activeTile
            ? {
                ...tile,
                presentationIds: [...tile.presentationIds, id],
                displayedPresentationId: id,
              }
            : tile,
        )
  return normalizeTileCount({
    ...state,
    tiles,
    presentations: { ...state.presentations, [id]: presentation },
    activePresentationId: id,
    maximizedTileId: state.maximizedTileId
      ? tiles.find((tile) => tile.presentationIds.includes(id))!.id
      : null,
  })
}

export function pdfWorkspaceReducer(state: PdfWorkspace, action: PdfWorkspaceAction): PdfWorkspace {
  return settle(reduce(state, action))
}

/**
 * Routes an action to the window it lays out (tile windows plan, TW4): `reduceLayout` sees that
 * window's layout alone through `inWindow`, and the tile window actions are the shell's.
 */
function reduce(state: PdfWorkspace, action: PdfWorkspaceAction): PdfWorkspace {
  if (!state) return reduceLayout(state, action)
  const layout = (windowId: string | null) =>
    inWindow(state, windowId, (scoped) => reduceLayout(scoped, action) ?? scoped)
  const activeWindow = () => windowOfPresentation(state, state.activePresentationId)
  switch (action.type) {
    case 'ratios':
    case 'preset':
      return layout(action.windowId ?? null)
    case 'maximize':
      return layout(
        action.tileId === null ? (action.windowId ?? null) : windowOfTile(state, action.tileId),
      )
    case 'cycle':
      return layout(action.windowId === undefined ? activeWindow() : action.windowId)
    case 'open': {
      if (action.background) break
      const kind = action.kind ?? 'document'
      const match =
        !action.newTile &&
        !action.newTab &&
        Object.values(state.presentations).some(
          (entry) => targetDocumentId(entry, kind) === action.documentId,
        )
      if (match) break
      // A new tab goes beside the pages the active tab follows when that is in the strip.
      const inStrip = presentationIdentity(state)?.tileId === state.strip?.tileId
      const host =
        inStrip && state.followedPresentationId
          ? state.followedPresentationId
          : state.activePresentationId
      return layout(windowOfPresentation(state, host))
    }
    case 'open-window': {
      const presentation = state.presentations[action.presentationId]
      if (!presentation) return state
      const copy = action.duplicate ? copyOfPages(presentation, action.copyDocumentId) : undefined
      if (copy === null) return state
      return openTabWindow(state, action.presentationId, action.window, pdfWorkspaceId('tile'), {
        ...(copy ? { copy } : {}),
        activate: true,
      })
    }
    case 'move-to-window':
      return moveTabToWindow(state, action.presentationId, action.windowId, true)
    case 'close-window':
      return closeTabWindow(state, action.windowId)
    case 'focus-window': {
      const target = windowFocusTarget(state, action.windowId, action.tileId)
      return target ? activate(state, target) : state
    }
    case 'place-window':
      return placeTabWindow(state, action.windowId, action.placement)
    case 'move-tabs':
      return moveTabSet(
        state,
        action.presentationIds,
        action.lead,
        action.move,
        (current, step) =>
          // A step never empties the workspace: it only moves tabs.
          pdfWorkspaceReducer(current, step) ?? current,
      )
    case 'drop':
      return normalizeTileCount(
        dropTab(state, action.presentationId, action.drop, pdfWorkspaceId('tile')),
      )
    case 'to-strip':
      return isFollowerPresentation(state.presentations[action.presentationId])
        ? tabToStrip(state, action.presentationId, pdfWorkspaceId('tile'))
        : state
  }
  return reduceLayout(state, action)
}

/** What each toggle opens or closes. */
const TOGGLED_FOLLOWERS = {
  'toggle-list': 'markups-list',
  'toggle-summary': 'takeoff-summary',
  'toggle-index': 'drawing-index',
  'toggle-cost': 'estimate-cost',
  'toggle-activity': 'agent-activity',
  'toggle-guide': 'takeoff-guide',
  'toggle-takeoff-3d': 'takeoff-3d',
  'toggle-changes': 'project-changes',
} as const satisfies Partial<Record<PdfWorkspaceAction['type'], PdfFollowerKind>>

/**
 * `pdfWorkspaceReducer` where one tile shows at a time (a phone): what a toggle opens comes to the
 * front, not beside the pages, and one open behind them is shown before a second tap closes it.
 */
export function oneTileReducer(state: PdfWorkspace, action: PdfWorkspaceAction): PdfWorkspace {
  if (!(action.type in TOGGLED_FOLLOWERS)) return pdfWorkspaceReducer(state, action)
  const kind = TOGGLED_FOLLOWERS[action.type as keyof typeof TOGGLED_FOLLOWERS]
  const open = state && followerPresentationId(state, kind)
  const next =
    open && state.activePresentationId !== open ? state : pdfWorkspaceReducer(state, action)
  const id = next && followerPresentationId(next, kind)
  return id ? activate(next, id) : next
}

/** One window's layout and the actions that work on every window at once. */
function reduceLayout(state: PdfWorkspace, action: PdfWorkspaceAction): PdfWorkspace {
  if (action.type === 'replace') return action.state
  if (action.type === 'open-list') return openFollower(state, 'markups-list')
  if (action.type === 'open-summary') return openFollower(state, 'takeoff-summary')
  if (action.type === 'open-index') return openFollower(state, 'drawing-index')
  if (action.type === 'open-cost') return openFollower(state, 'estimate-cost')
  if (action.type === 'open-guide') return openFollower(state, 'takeoff-guide')
  if (action.type === 'open-impact') return openFollower(state, 'issue-impact')
  if (action.type in TOGGLED_FOLLOWERS) {
    const kind = TOGGLED_FOLLOWERS[action.type as keyof typeof TOGGLED_FOLLOWERS]
    const id = state && followerPresentationId(state, kind)
    if (id) return withoutPresentations(state, new Set([id]))
    const opened = openFollower(state, kind)
    return opened && state && action.type === 'toggle-takeoff-3d' && action.keepActive
      ? { ...opened, activePresentationId: state.activePresentationId }
      : opened
  }
  if (action.type === 'open') {
    const kind = action.kind ?? 'document'
    if (!state) return createPdfWorkspace(action.documentId, kind)
    if (action.background) return openBehind(state, action.documentId, kind)
    if (!action.newTile && !action.newTab) {
      const matches = Object.values(state.presentations).filter(
        (entry) => targetDocumentId(entry, kind) === action.documentId,
      )
      const match =
        matches.find((entry) => entry.id === state.activePresentationId) ??
        matches.find((entry) =>
          state.tiles.some((tile) => tile.displayedPresentationId === entry.id),
        ) ??
        matches[0]
      if (match) return activate(state, match.id)
    }
    return openNewTab(state, createTargetPresentation(action.documentId, kind), action.newTile)
  }
  if (!state) return state
  switch (action.type) {
    case 'open-takeoff': {
      const { target } = action
      const open = Object.values(state.presentations).find(
        (entry) => takeoffTileTarget(entry)?.projectId === target.projectId,
      )
      if (!open)
        return openNewTab(
          state,
          createPresentation(target, pdfWorkspaceId('presentation')),
          action.newTile,
        )
      return activate(
        updatePresentation(state, open.id, (presentation) =>
          sameValue(presentation.target, target) ? presentation : { ...presentation, target },
        ),
        open.id,
      )
    }
    case 'activate':
      return activate(state, action.presentationId)
    case 'close':
      return state.presentations[action.presentationId]
        ? withoutPresentations(state, new Set([action.presentationId]))
        : state
    case 'close-many':
      return withoutPresentations(
        state,
        new Set(action.presentationIds.filter((id) => state.presentations[id])),
      )
    case 'split': {
      const presentation = state.presentations[action.presentationId]
      if (!presentation) return state
      if (!action.duplicate)
        return splitTab(state, action.presentationId, action.split, pdfWorkspaceId('tile'))
      const copy = copyOfPages(presentation, action.copyDocumentId)
      if (!copy) return state
      return splitTab(state, action.presentationId, action.split, pdfWorkspaceId('tile'), copy)
    }
    case 'duplicate': {
      const copy = copyOfPages(state.presentations[action.presentationId], action.copyDocumentId)
      return copy ? duplicateTab(state, action.presentationId, copy) : state
    }
    case 'restore': {
      const { presentation } = action.closed
      const open = state.presentations[presentation.id]
        ? presentation.id
        : isFollowerPresentation(presentation)
          ? followerPresentationId(state, presentation.target.kind as PdfFollowerKind)
          : null
      if (open) return activate(state, open)
      return restoreTab(state, action.closed, pdfWorkspaceId('tile'))
    }
    case 'restore-tile':
      return restoreTile(state, action.closed, pdfWorkspaceId('tile'), {
        openTab: (presentation) =>
          isFollowerPresentation(presentation)
            ? followerPresentationId(state, presentation.target.kind as PdfFollowerKind)
            : null,
        activate,
      })
    case 'close-document':
      return withoutPresentations(
        state,
        new Set(
          Object.values(state.presentations)
            .filter(
              (entry) =>
                pagesDocumentId(entry) === action.documentId ||
                boardDocumentId(entry) === action.documentId,
            )
            .map((entry) => entry.id),
        ),
      )
    case 'camera':
      return updatePresentation(state, action.presentationId, (presentation) =>
        Object.entries(action.camera).every(([key, value]) =>
          sameValue(presentation.camera[key as keyof PdfCamera], value),
        )
          ? presentation
          : { ...presentation, camera: { ...presentation.camera, ...action.camera } },
      )
    case 'presentation':
      return updatePresentation(state, action.presentationId, (presentation) =>
        Object.entries(action.patch).every(([key, value]) =>
          sameValue(presentation[key as keyof PdfPresentationPatch], value),
        )
          ? presentation
          : { ...presentation, ...action.patch },
      )
    case 'rotate':
      return updatePresentation(state, action.presentationId, (presentation) =>
        action.quarterTurns % 4 === 0
          ? presentation
          : { ...presentation, rotation: rotateView(presentation.rotation, action.quarterTurns) },
      )
    case 'ratios':
      return {
        ...state,
        ratios: [0, 1, 2].map((index) =>
          Number.isFinite(action.ratios[index])
            ? Math.max(0.05, Math.min(0.95, action.ratios[index]))
            : 0.5,
        ),
      }
    case 'strip-ratio': {
      if (!state.strip || !Number.isFinite(action.ratio)) return state
      const ratio = Math.max(0.05, Math.min(0.95, action.ratio))
      return ratio === state.strip.ratio ? state : { ...state, strip: { ...state.strip, ratio } }
    }
    case 'maximize': {
      const tile = state.tiles.find((candidate) => candidate.id === action.tileId)
      if (!tile) return state.maximizedTileId ? { ...state, maximizedTileId: null } : state
      return { ...activate(state, tile.displayedPresentationId), maximizedTileId: tile.id }
    }
    case 'cycle': {
      const activeTile = presentationIdentity(state)?.tileId
      const index = state.tiles.findIndex((tile) => tile.id === activeTile)
      const tile = state.tiles[(index + action.direction + state.tiles.length) % state.tiles.length]
      return tile ? activate(state, tile.displayedPresentationId) : state
    }
    case 'move': {
      const tiles = tilesWithTabMoved(
        state.tiles,
        action.presentationId,
        action.tileId,
        action.before,
      )
      if (!tiles) return state
      // Into a tile of another window too: a tab leaving the main window remembers its tile (TW6).
      const moved = followMaximized(
        { ...state, tiles, activePresentationId: action.presentationId },
        action.tileId,
      )
      return normalizeTileCount(withReturnTile(state, moved, action.presentationId))
    }
    case 'preset': {
      // A new pane shows a tab that was hidden, or the active document again (same PDF side by side).
      // The bottom strip is left as it is; the preset lays out the other tiles.
      const count = presetTileCount(action.preset)
      const laidOut = presetTiles(state)
      const stripTile = state.tiles.find((tile) => tile.id === state.strip?.tileId)
      const tiles = laidOut
        .slice(0, count)
        .map((tile) => ({ ...tile, presentationIds: [...tile.presentationIds] }))
      const presentations = { ...state.presentations }
      for (const tile of laidOut.slice(count))
        tiles[0].presentationIds.push(...tile.presentationIds)
      while (tiles.length < count) {
        const available = tiles
          .flatMap((tile) =>
            tile.presentationIds.filter((id) => id !== tile.displayedPresentationId),
          )
          .find((id) => id !== state.activePresentationId)
        let id: string
        if (available) {
          id = available
          for (const tile of tiles)
            tile.presentationIds = tile.presentationIds.filter((candidate) => candidate !== id)
        } else {
          const active =
            state.presentations[
              pagesDocumentId(state.presentations[state.activePresentationId])
                ? state.activePresentationId
                : state.followedPresentationId!
            ]
          const copy = createPdfPresentation(pagesDocumentId(active)!)
          // The copy starts where the active tab is, so the new pane shows the same page.
          presentations[copy.id] = {
            ...copy,
            camera: structuredClone(active.camera),
            pageId: active.pageId,
            rotation: active.rotation,
            pageMode: active.pageMode,
            coverPage: active.coverPage,
            layerVisibility: { ...active.layerVisibility },
          }
          id = copy.id
        }
        tiles.push({
          id: pdfWorkspaceId('tile'),
          presentationIds: [id],
          displayedPresentationId: id,
        })
      }
      const activeTile = tiles.find((tile) =>
        tile.presentationIds.includes(state.activePresentationId),
      )
      if (activeTile) activeTile.displayedPresentationId = state.activePresentationId
      return {
        ...state,
        preset: action.preset,
        ratios: defaultRatios(action.preset),
        tiles: stripTile ? [...tiles, stripTile] : tiles,
        presentations,
        maximizedTileId: null,
      }
    }
    default:
      return state
  }
}

/** The tab ids showing the pages of `documentId`. */
export function presentationsOfDocument(state: PdfWorkspace, documentId: string): string[] {
  return state
    ? Object.values(state.presentations)
        .filter((entry) => pagesDocumentId(entry) === documentId)
        .map((entry) => entry.id)
    : []
}
