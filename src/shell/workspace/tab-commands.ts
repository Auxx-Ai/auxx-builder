/**
 * The commands of a tab's right-click menu in every app's workspace (Close others, Split right,
 * Move to new tile, Duplicate tab, Reopen closed tab): the layout a split
 * makes, the tabs each Close entry closes and where a closed tab goes back. Builder's, the PDF
 * app's and the Estimator's reducers each apply them with their own rules after.
 */
import {
  type ClosedEntry,
  type ClosedTab,
  type ClosedTabs,
  type ClosedTile,
  type TabSplit,
  WORKSPACE_MAX_TILES,
  type WorkspacePreset,
  type WorkspacePresentation,
  type WorkspaceState,
  type WorkspaceTile,
} from './contracts'
import {
  defaultRatios,
  presentationIdentity,
  presetTileCount,
  presetTiles,
  tilesOfWindow,
  windowOfPresentation,
  windowOfTile,
} from './selectors'
import { inWindow, tileWithoutTab, windowLayout } from './windows'

type Layout = Pick<WorkspaceState, 'preset' | 'tiles' | 'strip' | 'windows'>

/** A preset and its tiles in order, `null` standing for the new tile. */
interface SplitLayout {
  preset: WorkspacePreset
  order: (string | null)[]
}

/**
 * The layout a split of tile `tileId` makes, or why there is none. The layouts are the presets:
 * the new tile goes right of or below the tile where a preset has a tile there, and the others
 * keep their places relative to each other (Two side by side, the left tile split right: Three ·
 * large left, the new tile above the right one). `new` takes the first of right and below that
 * fits, from the tile, else from any tile (from the bottom strip, which never splits itself).
 */
export function splitLayout(
  state: Layout,
  tileId: string,
  split: TabSplit,
): SplitLayout | { reason: string } {
  const laidOut = presetTiles(state)
  if (laidOut.length >= WORKSPACE_MAX_TILES) return { reason: 'Four tiles at most' }
  if (split === 'new') {
    const sources = [tileId, ...laidOut.map((tile) => tile.id).filter((id) => id !== tileId)]
    for (const source of sources)
      for (const direction of ['right', 'down'] as const) {
        const layout = splitLayout(state, source, direction)
        if (!('reason' in layout)) return layout
      }
    return { reason: 'No room for a tile' }
  }
  const index = laidOut.findIndex((tile) => tile.id === tileId)
  if (index < 0) return { reason: 'The bottom tile does not split' }
  const [a, b, c] = laidOut.map((tile) => tile.id)
  const none = { reason: split === 'right' ? 'No room to the right' : 'No room below' }
  switch (state.preset) {
    case 'single':
      return { preset: split === 'right' ? 'side-by-side' : 'stacked', order: [a, null] }
    case 'side-by-side':
      if (index === 0)
        return { preset: split === 'right' ? 'large-left' : 'large-right', order: [a, null, b] }
      return split === 'down' ? { preset: 'large-left', order: [a, b, null] } : none
    case 'stacked':
      return split === 'right' ? { preset: 'large-right', order: [a, b, null] } : none
    case 'large-left':
      return index === 0 && split === 'down' ? { preset: 'grid', order: [a, null, b, c] } : none
    case 'large-right':
      return index === 2 && split === 'down' ? { preset: 'grid', order: [a, b, c, null] } : none
    default:
      return none
  }
}

/**
 * Why tab `presentationId` cannot be split, or null when it can: moved (the only tab of its tile
 * cannot leave it) or with `duplicate` copied into the new tile. A tab of a tile window splits in
 * that window's layout (tile windows plan, TW4).
 */
export function splitRefusal(
  state: Layout,
  presentationId: string,
  split: TabSplit,
  duplicate = false,
): string | null {
  const tile = state.tiles.find((candidate) => candidate.presentationIds.includes(presentationId))
  if (!tile) return 'The tab is closed'
  if (!duplicate && tile.presentationIds.length < 2) return 'The only tab of its tile'
  const own = state.windows?.find((entry) => entry.tileIds.includes(tile.id))
  const layout = splitLayout(
    own ? { preset: own.preset, tiles: tilesOfWindow(state, own.id) } : state,
    tile.id,
    split,
  )
  return 'reason' in layout ? layout.reason : null
}

/** `state` laid out as `layout`, `added` as its new tile; the bottom strip stays last. */
function arranged<S extends WorkspaceState<unknown>>(
  state: S,
  tiles: WorkspaceTile[],
  layout: SplitLayout,
  added: WorkspaceTile,
): S {
  const byId = new Map(tiles.map((tile) => [tile.id, tile]))
  const strip = tiles.find((tile) => tile.id === state.strip?.tileId)
  return {
    ...state,
    preset: layout.preset,
    ratios: defaultRatios(layout.preset),
    tiles: [
      ...layout.order.map((id) => (id === null ? added : byId.get(id)!)),
      ...(strip ? [strip] : []),
    ],
    maximizedTileId: null,
  }
}

/**
 * The state with tab `presentationId` moved (given `copy`: the copy put) into a new tile `tileId`
 * placed by `split` in the tab's window, shown there and active; the state itself where
 * `splitRefusal` refuses.
 */
export function splitTab<S extends WorkspaceState<unknown>>(
  state: S,
  presentationId: string,
  split: TabSplit,
  tileId: string,
  copy?: S['presentations'][string],
): S {
  if (splitRefusal(state, presentationId, split, !!copy)) return state
  return inWindow(state, windowOfPresentation(state, presentationId), (layout) =>
    splitInLayout(layout, presentationId, split, tileId, copy),
  )
}

function splitInLayout<S extends WorkspaceState<unknown>>(
  state: S,
  presentationId: string,
  split: TabSplit,
  tileId: string,
  copy?: S['presentations'][string],
): S {
  const source = state.tiles.find((tile) => tile.presentationIds.includes(presentationId))!
  const layout = splitLayout(state, source.id, split) as SplitLayout
  const id = copy?.id ?? presentationId
  const tiles = copy
    ? state.tiles
    : state.tiles.map((tile) => (tile === source ? tileWithoutTab(tile, presentationId) : tile))
  return {
    ...arranged(state, tiles, layout, {
      id: tileId,
      presentationIds: [id],
      displayedPresentationId: id,
    }),
    presentations: copy ? { ...state.presentations, [id]: copy } : state.presentations,
    activePresentationId: id,
  }
}

/**
 * The state with `copy` (a copy of tab `presentationId`) put right after it in its tile, shown
 * there and active (the tab menu's Duplicate tab); the state itself when the tab is closed.
 */
export function duplicateTab<S extends WorkspaceState<unknown>>(
  state: S,
  presentationId: string,
  copy: S['presentations'][string],
): S {
  const source = state.tiles.find((tile) => tile.presentationIds.includes(presentationId))
  if (!source) return state
  const ids = [...source.presentationIds]
  ids.splice(ids.indexOf(presentationId) + 1, 0, copy.id)
  return {
    ...state,
    tiles: state.tiles.map((tile) =>
      tile === source ? { ...tile, presentationIds: ids, displayedPresentationId: copy.id } : tile,
    ),
    presentations: { ...state.presentations, [copy.id]: copy },
    activePresentationId: copy.id,
  }
}

/**
 * The tabs each Close entry of tab `presentationId`'s menu closes: the others of its tile, those
 * after it there, its whole tile, and every other tab above the bottom strip (the strip's tiles
 * follow the work and stay; empty for a tab of the strip), or of the tab's tile window.
 */
export function tabCloseGroups(
  state: Pick<WorkspaceState, 'tiles' | 'strip' | 'windows'>,
  presentationId: string,
): { others: string[]; right: string[]; tile: string[]; everywhere: string[] } {
  const tile = state.tiles.find((candidate) => candidate.presentationIds.includes(presentationId))
  if (!tile) return { others: [], right: [], tile: [], everywhere: [] }
  const ids = tile.presentationIds
  const inStrip = tile.id === state.strip?.tileId
  const windowId = windowOfTile(state, tile.id)
  return {
    others: ids.filter((id) => id !== presentationId),
    right: ids.slice(ids.indexOf(presentationId) + 1),
    tile: [...ids],
    // Every other tab of the tab's window (tile windows plan, TW4).
    everywhere: inStrip
      ? []
      : (windowId === null ? presetTiles(state) : tilesOfWindow(state, windowId))
          .flatMap((entry) => entry.presentationIds)
          .filter((id) => id !== presentationId),
  }
}

/** What Reopen closed tab needs of tabs `presentationIds`, taken before they close. */
export function closedTabs<P extends WorkspacePresentation>(
  state: Pick<WorkspaceState, 'tiles'> & { presentations: Record<string, P> },
  presentationIds: readonly string[],
): ClosedTab<P>[] {
  return presentationIds.flatMap((id) => {
    const tile = state.tiles.find((candidate) => candidate.presentationIds.includes(id))
    const presentation = state.presentations[id]
    return tile && presentation
      ? [{ presentation, tileId: tile.id, index: tile.presentationIds.indexOf(id) }]
      : []
  })
}

/**
 * What Reopen closed tab needs of selected tabs `presentationIds` closed together (TMSQ7): one
 * entry, its tabs lowest index first, so restoring them in order puts each back at its place.
 */
export function closedTabSet<P extends WorkspacePresentation>(
  state: Pick<WorkspaceState, 'tiles'> & { presentations: Record<string, P> },
  presentationIds: readonly string[],
): ClosedTabs<P> {
  return { batch: closedTabs(state, presentationIds).sort((a, b) => a.index - b.index) }
}

/**
 * The state with closed tab `closed` back, shown and active: at its place in its tile while that
 * tile is open (in whichever window), else in a new tile `tileId` where the active tab's window
 * has room, else in the active tab's tile (above the strip). The caller activates a tab that is
 * open already instead.
 */
export function restoreTab<S extends WorkspaceState<unknown>>(
  state: S,
  closed: ClosedTab<S['presentations'][string]>,
  tileId: string,
): S {
  const windowId = state.tiles.some((tile) => tile.id === closed.tileId)
    ? windowOfTile(state, closed.tileId)
    : windowOfPresentation(state, state.activePresentationId)
  return inWindow(state, windowId, (layout) => restoreInLayout(layout, closed, tileId))
}

function restoreInLayout<S extends WorkspaceState<unknown>>(
  state: S,
  closed: ClosedTab<S['presentations'][string]>,
  tileId: string,
): S {
  const { presentation } = closed
  const id = presentation.id
  const presentations = { ...state.presentations, [id]: presentation }
  const home = state.tiles.find((tile) => tile.id === closed.tileId)
  const insert = (tile: WorkspaceTile, index: number): WorkspaceTile => {
    const ids = [...tile.presentationIds]
    ids.splice(Math.min(index, ids.length), 0, id)
    return { ...tile, presentationIds: ids, displayedPresentationId: id }
  }
  if (home)
    return {
      ...state,
      presentations,
      tiles: state.tiles.map((tile) => (tile === home ? insert(tile, closed.index) : tile)),
      activePresentationId: id,
      maximizedTileId:
        state.maximizedTileId && state.maximizedTileId !== home.id ? null : state.maximizedTileId,
    }
  const laidOut = presetTiles(state)
  const activeTile = presentationIdentity(state)?.tileId
  const host = laidOut.find((tile) => tile.id === activeTile) ?? laidOut[0] ?? state.tiles[0]
  const layout = splitLayout(state, host.id, 'new')
  if (!('reason' in layout))
    return {
      ...arranged(state, state.tiles, layout, {
        id: tileId,
        presentationIds: [id],
        displayedPresentationId: id,
      }),
      presentations,
      activePresentationId: id,
    }
  return {
    ...state,
    presentations,
    tiles: state.tiles.map((tile) =>
      tile === host ? insert(tile, tile.presentationIds.length) : tile,
    ),
    activePresentationId: id,
    maximizedTileId: null,
  }
}

/** How many closed tabs Reopen closed tab keeps. */
export const CLOSED_TABS_KEPT = 20

/** Shown on the `x` of the last tile where the host has nowhere to close to (TC17: the embed). */
export const LAST_TILE_CLOSE_REASON = 'This workspace keeps its last tile.'

/**
 * Whether closing tile `tileId` empties the workspace: no other tile is left in any window but the
 * bottom strip, which goes with it (tile close, TC14, TC15). The strip's own tile never does.
 */
export function tileClosesWorkspace(
  state: Pick<WorkspaceState, 'tiles' | 'strip'>,
  tileId: string,
): boolean {
  const strip = state.strip?.tileId
  return tileId !== strip && state.tiles.every((tile) => tile.id === tileId || tile.id === strip)
}

/**
 * Why tile `tileId` cannot close, or null (TC17): the app refuses its tabs, or it is the last tile
 * and the host has no close (`canCloseLast`). The tile's `x`, Close all in tile and the `x` of a
 * tile's only tab share it.
 */
export function tileCloseRefusal(
  state: Pick<WorkspaceState, 'tiles' | 'strip'>,
  tileId: string,
  host: {
    canCloseLast: boolean
    refusal?: (presentationIds: readonly string[]) => string | null
  },
): string | null {
  const tile = state.tiles.find((candidate) => candidate.id === tileId)
  if (!tile) return null
  const refusal = host.refusal?.(tile.presentationIds)
  if (refusal) return refusal
  return !host.canCloseLast && tileClosesWorkspace(state, tileId) ? LAST_TILE_CLOSE_REASON : null
}

/** What Reopen closed tab needs of whole tile `tileId`, taken before it closes (TC9). */
export function closedTile<S extends WorkspaceState<unknown>>(
  state: S,
  tileId: string,
): ClosedTile<S['presentations'][string]> | null {
  const tile = state.tiles.find((candidate) => candidate.id === tileId)
  if (!tile) return null
  const windowId = windowOfTile(state, tileId)
  const inStrip = tileId === state.strip?.tileId
  const layout = windowLayout(state, windowId)
  return {
    tileId,
    tabs: tile.presentationIds.flatMap(
      (id) => state.presentations[id] ?? [],
    ) as S['presentations'][string][],
    displayedPresentationId: tile.displayedPresentationId,
    windowId,
    stripRatio: inStrip ? state.strip!.ratio : null,
    place: inStrip
      ? null
      : {
          preset: layout.preset,
          ratios: layout.ratios,
          index: presetTiles(layout).findIndex((entry) => entry.id === tileId),
        },
  }
}

/** The tabs of a closed entry: a tab closed alone, selected tabs closed together, a whole tile. */
function entryTabIds(entry: ClosedEntry): string[] {
  if ('batch' in entry) return entry.batch.map((tab) => tab.presentation.id)
  if ('tabs' in entry) return entry.tabs.map((tab) => tab.id)
  return [entry.presentation.id]
}

const entryTabCount = (entry: ClosedEntry) => entryTabIds(entry).length

/**
 * The closed entries with `added` after them, within `limit` tabs: the oldest entries go whole, so
 * a tile or a set of tabs closed together never splits at the limit (TC9, TMSQ7), and the newest
 * stays however many tabs it has.
 */
export function rememberClosed(
  kept: readonly ClosedEntry[],
  added: readonly ClosedEntry[],
  limit = CLOSED_TABS_KEPT,
): ClosedEntry[] {
  const entries = [...kept, ...added]
  let total = entries.reduce((sum, entry) => sum + entryTabCount(entry), 0)
  while (entries.length > 1 && total > limit) total -= entryTabCount(entries.shift()!)
  return entries
}

/** The entry Reopen closed tab brings back: the last closed with a tab not open again. */
export function reopenEntry(
  closed: readonly ClosedEntry[],
  presentations: Readonly<Record<string, unknown>>,
): ClosedEntry | undefined {
  return [...closed].reverse().find((entry) => entryTabIds(entry).some((id) => !presentations[id]))
}

/**
 * The tabs the menu of several selected tabs `presentationIds` closes besides them (tab
 * multi-select, TMSQ5): the others of their tile (an unselected shown tab too), and every other
 * tab of their window above the bottom strip (empty for tabs of the strip), as `tabCloseGroups`.
 */
export function tabSetCloseGroups(
  state: Pick<WorkspaceState, 'tiles' | 'strip' | 'windows'>,
  presentationIds: readonly string[],
): { others: string[]; everywhere: string[] } {
  if (!presentationIds.length) return { others: [], everywhere: [] }
  const groups = tabCloseGroups(state, presentationIds[0])
  const outside = (id: string) => !presentationIds.includes(id)
  return { others: groups.others.filter(outside), everywhere: groups.everywhere.filter(outside) }
}

/**
 * Why the selected tabs `presentationIds`, led by `lead`, cannot go into a new tile by `split`, or
 * null: as `splitRefusal` for the lead, and every tab of a tile cannot leave it together.
 */
export function tabSetSplitRefusal(
  state: Layout,
  presentationIds: readonly string[],
  lead: string,
  split: TabSplit,
): string | null {
  const tile = state.tiles.find((candidate) => candidate.presentationIds.includes(lead))
  if (tile?.presentationIds.every((id) => presentationIds.includes(id)))
    return 'Every tab of its tile'
  return splitRefusal(state, lead, split)
}

/**
 * The state with closed tile `closed` back at once, active (TC9): at its place in the preset while
 * only it is missing there, else in a new tile `tileId` where its window has room, else its tabs
 * join the active tab's tile. A bottom tile goes back to the bottom. Tabs open again are passed
 * over, also those `openTab` names as open under another id (one tab per PDF, one Markups List);
 * with all of them open, `activate` takes the one the tile showed.
 */
export function restoreTile<S extends WorkspaceState<unknown>>(
  state: S,
  closed: ClosedTile<S['presentations'][string]>,
  tileId: string,
  options: {
    openTab?: (presentation: S['presentations'][string]) => string | null | undefined
    activate: (state: S, presentationId: string) => S
  },
): S {
  const openOf = (presentation: S['presentations'][string]) =>
    state.presentations[presentation.id]
      ? presentation.id
      : (options.openTab?.(presentation) ?? null)
  const tabs = closed.tabs.filter((tab) => !openOf(tab))
  const wanted =
    closed.tabs.find((tab) => tab.id === closed.displayedPresentationId) ?? closed.tabs[0]
  if (!tabs.length) {
    const open = wanted && openOf(wanted)
    return open ? options.activate(state, open) : state
  }
  const displayed = tabs.includes(wanted) ? wanted.id : tabs[0].id
  const windowId =
    closed.stripRatio !== null
      ? null
      : closed.windowId && state.windows?.some((entry) => entry.id === closed.windowId)
        ? closed.windowId
        : windowOfPresentation(state, state.activePresentationId)
  return inWindow(state, windowId, (layout) =>
    restoreTileInLayout(layout, closed, tabs, displayed, tileId),
  )
}

function restoreTileInLayout<S extends WorkspaceState<unknown>>(
  state: S,
  closed: ClosedTile<S['presentations'][string]>,
  tabs: readonly S['presentations'][string][],
  displayed: string,
  tileId: string,
): S {
  const ids = tabs.map((tab) => tab.id)
  const back: S = {
    ...state,
    presentations: {
      ...state.presentations,
      ...Object.fromEntries(tabs.map((tab) => [tab.id, tab])),
    },
    activePresentationId: displayed,
  }
  const added: WorkspaceTile = {
    id: tileId,
    presentationIds: ids,
    displayedPresentationId: displayed,
  }
  const joined = (host: WorkspaceTile): S => ({
    ...back,
    tiles: state.tiles.map((tile) =>
      tile === host
        ? {
            ...tile,
            presentationIds: [...tile.presentationIds, ...ids],
            displayedPresentationId: displayed,
          }
        : tile,
    ),
    maximizedTileId: null,
  })
  const strip = state.tiles.find((tile) => tile.id === state.strip?.tileId)
  if (closed.stripRatio !== null) {
    if (strip) return joined(strip)
    return {
      ...back,
      tiles: [...state.tiles, added],
      strip: { tileId, ratio: closed.stripRatio },
      maximizedTileId: null,
    }
  }
  const laidOut = presetTiles(state)
  const { place } = closed
  if (place && place.index >= 0 && laidOut.length === presetTileCount(place.preset) - 1)
    return {
      ...back,
      preset: place.preset,
      ratios: place.ratios,
      tiles: [
        ...laidOut.slice(0, place.index),
        added,
        ...laidOut.slice(place.index),
        ...(strip ? [strip] : []),
      ],
      maximizedTileId: null,
    }
  const activeTile = presentationIdentity(state)?.tileId
  const host = laidOut.find((tile) => tile.id === activeTile) ?? laidOut[0] ?? state.tiles[0]
  const layout = splitLayout(state, host.id, 'new')
  return 'reason' in layout ? joined(host) : arranged(back, state.tiles, layout, added)
}
