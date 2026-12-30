/**
 * Tile windows in the workspace (tile windows plan, TW4 to TW9): tabs moved or copied into windows
 * of their own, moved between windows and back, a window's own layout, the one active tab across
 * windows and the saved windows recovered. Every app's reducer applies these with its own rules
 * (the builder keeps a view active, the PDF app its followed tab), as with `tab-commands.ts`.
 *
 * A tile window lists its tiles in `WorkspaceWindow.tileIds`; every other tile is the main
 * window's. The reducers' layout code works on one window at a time: `inWindow` gives it the
 * window's layout as a workspace of its own (its tiles, preset, ratios and maximized tile) and
 * writes the result back, so the presets, splits and the tile limit apply per window unchanged.
 * `settleWindows` keeps what every action must leave true and runs after each one.
 */
import type { WindowBounds } from '../../app-windows/window-bounds'
import {
  WORKSPACE_MAX_TILES,
  WORKSPACE_PRESETS,
  type WorkspacePreset,
  type WorkspaceState,
  type WorkspaceTile,
  type WorkspaceWindow,
  type WorkspaceWindowOpening,
  type WorkspaceWindowPlacement,
} from './contracts'
import {
  defaultRatios,
  mainTiles,
  normalizedPreset,
  presetTiles,
  tilesOfWindow,
  windowOfTile,
} from './selectors'

type Workspace = WorkspaceState<unknown>

let sequence = 0
/** A new tile window's id, minted by the opener before it opens the window (TW5). */
export function workspaceWindowId(): string {
  return `window-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${++sequence}`}`
}

/** A tile without tab `presentationId`, the tab before it shown in its place. */
export function tileWithoutTab(tile: WorkspaceTile, presentationId: string): WorkspaceTile {
  const ids = tile.presentationIds.filter((id) => id !== presentationId)
  return {
    ...tile,
    presentationIds: ids,
    displayedPresentationId:
      tile.displayedPresentationId === presentationId
        ? (ids[Math.max(0, tile.presentationIds.indexOf(presentationId) - 1)] ?? ids[0])
        : tile.displayedPresentationId,
  }
}

/**
 * The tiles with tab `presentationId` moved into tile `tileId` and shown there: before tab
 * `before`, at the end when `before` is null or not in that tile. Within its own tile the tab is
 * only reordered, and only when `before` is given (null: to the end). A tile left empty is
 * dropped. Null when nothing changes or either tile is missing.
 */
export function tilesWithTabMoved(
  tiles: readonly WorkspaceTile[],
  presentationId: string,
  tileId: string,
  before?: string | null,
): WorkspaceTile[] | null {
  const source = tiles.find((tile) => tile.presentationIds.includes(presentationId))
  const target = tiles.find((tile) => tile.id === tileId)
  if (
    !source ||
    !target ||
    before === presentationId ||
    (source === target && before === undefined)
  )
    return null
  const moved = tiles.map((tile) => (tile === source ? tileWithoutTab(tile, presentationId) : tile))
  const into = moved[tiles.indexOf(target)]
  const at = before ? into.presentationIds.indexOf(before) : -1
  const ids = [...into.presentationIds]
  ids.splice(at < 0 ? ids.length : at, 0, presentationId)
  if (
    source === target &&
    ids.every((id, index) => id === target.presentationIds[index]) &&
    target.displayedPresentationId === presentationId
  )
    return null
  moved[tiles.indexOf(target)] = {
    ...into,
    presentationIds: ids,
    displayedPresentationId: presentationId,
  }
  return moved.filter((tile) => tile.presentationIds.length)
}

/**
 * The layout of window `windowId` (null: the main window) as a workspace of its own: its tiles
 * only, its preset, ratios and maximized tile, no bottom strip in a tile window and no `windows`.
 */
export function windowLayout<S extends Workspace>(state: S, windowId: string | null): S {
  if (windowId === null) return { ...state, tiles: mainTiles(state), windows: undefined }
  const found = state.windows?.find((entry) => entry.id === windowId)
  return {
    ...state,
    preset: found?.preset ?? 'single',
    ratios: found?.ratios ?? defaultRatios('single'),
    maximizedTileId: found?.maximizedTileId ?? null,
    tiles: tilesOfWindow(state, windowId),
    ...('strip' in state ? { strip: null } : {}),
    windows: undefined,
  }
}

/** `state` with window `windowId`'s layout replaced by `layout` (one `windowLayout` gave, changed). */
export function withWindowLayout<S extends Workspace>(
  state: S,
  windowId: string | null,
  layout: S,
): S {
  const before = new Set(tilesOfWindow(state, windowId).map((tile) => tile.id))
  const others = state.tiles.filter((tile) => !before.has(tile.id))
  if (windowId === null)
    return { ...layout, tiles: [...layout.tiles, ...others], windows: state.windows }
  return {
    ...layout,
    preset: state.preset,
    ratios: state.ratios,
    maximizedTileId: state.maximizedTileId,
    ...('strip' in state ? { strip: state.strip } : {}),
    tiles: [...others, ...layout.tiles],
    windows: state.windows?.map((entry) =>
      entry.id === windowId
        ? {
            ...entry,
            preset: layout.preset,
            ratios: layout.ratios,
            maximizedTileId: layout.maximizedTileId,
            tileIds: layout.tiles.map((tile) => tile.id),
          }
        : entry,
    ),
  }
}

/**
 * `update` applied to window `windowId`'s layout (null: the main window), written back; the state
 * itself when `update` changes nothing or the window is not open. Without tile windows `update`
 * gets the state as it is.
 */
export function inWindow<S extends Workspace>(
  state: S,
  windowId: string | null,
  update: (layout: S) => S,
): S {
  if (!state.windows?.length) return windowId === null ? update(state) : state
  if (windowId !== null && !state.windows.some((entry) => entry.id === windowId)) return state
  const layout = windowLayout(state, windowId)
  const next = update(layout)
  return next === layout ? state : withWindowLayout(state, windowId, next)
}

const sameRecord = (a: Record<string, string>, b: Record<string, string>) => {
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key])
}

/**
 * Keeps what every action must leave true of the tile windows; the state itself when nothing
 * changes. A window lists only open tiles, each in one window, and closes with its last tile; its
 * preset fits its tile count and its maximized tile is its own; `returnTileIds` follow each tab
 * to the window it is in and name only open tiles of the main window. The main window keeps at
 * least one tile: left with none, the first tile window's layout becomes the main window's. The
 * main window's preset and maximized tile are checked as each app's reducer does.
 */
export function settleWindows<S extends Workspace>(state: S): S {
  if (!state.windows) return state
  const byId = new Map(state.tiles.map((tile) => [tile.id, tile]))
  const claimed = new Set<string>()
  let windows = state.windows.map((entry) => {
    const tileIds = entry.tileIds.filter((id) => byId.has(id) && !claimed.has(id))
    for (const id of tileIds) claimed.add(id)
    return tileIds.length === entry.tileIds.length ? entry : { ...entry, tileIds }
  })
  let { preset, ratios, maximizedTileId, tiles } = state
  if (state.tiles.every((tile) => claimed.has(tile.id))) {
    const first = windows.find((entry) => entry.tileIds.length)
    if (first) {
      ;({ preset, ratios, maximizedTileId } = first)
      const promoted = new Set(first.tileIds)
      tiles = [
        ...first.tileIds.map((id) => byId.get(id)!),
        ...tiles.filter((tile) => !promoted.has(tile.id)),
      ]
      windows = windows.filter((entry) => entry !== first)
    }
  }
  windows = windows.filter((entry) => entry.tileIds.length)
  const listed = new Set(windows.flatMap((entry) => entry.tileIds))
  const main = tiles.filter((tile) => !listed.has(tile.id))
  const mainIds = new Set(main.map((tile) => tile.id))
  const homes = new Map(state.windows.flatMap((entry) => Object.entries(entry.returnTileIds)))
  windows = windows.map((entry) => {
    const returnTileIds: Record<string, string> = {}
    for (const id of entry.tileIds)
      for (const presentationId of byId.get(id)!.presentationIds) {
        const home = homes.get(presentationId)
        if (home && mainIds.has(home)) returnTileIds[presentationId] = home
      }
    const windowPreset = normalizedPreset(entry.preset, entry.tileIds.length)
    const maximized =
      entry.maximizedTileId && entry.tileIds.includes(entry.maximizedTileId)
        ? entry.maximizedTileId
        : null
    return windowPreset === entry.preset &&
      maximized === entry.maximizedTileId &&
      sameRecord(returnTileIds, entry.returnTileIds)
      ? entry
      : { ...entry, preset: windowPreset, maximizedTileId: maximized, returnTileIds }
  })
  const laidOut = main.filter((tile) => tile.id !== state.strip?.tileId).length
  preset = normalizedPreset(preset, laidOut)
  if (maximizedTileId && !mainIds.has(maximizedTileId)) maximizedTileId = null
  if (
    preset === state.preset &&
    ratios === state.ratios &&
    maximizedTileId === state.maximizedTileId &&
    tiles === state.tiles &&
    windows.length === state.windows.length &&
    windows.every((entry, index) => entry === state.windows![index])
  )
    return state
  return { ...state, preset, ratios, maximizedTileId, tiles, windows }
}

/**
 * After tabs closed (tile close, TC14, TC15): a main window left with only its bottom strip takes
 * the first tile window's layout, as `settleWindows` does with no tile left at all, so the bottom
 * tile is not left alone. Only for a close: a tab moved out to a window leaves the strip as the
 * main window's tile. The state itself otherwise.
 */
export function windowToMainBesideStrip<S extends Workspace>(state: S): S {
  if (!state.strip || !state.windows?.length || presetTiles(state).length) return state
  const byId = new Map(state.tiles.map((tile) => [tile.id, tile]))
  const first = state.windows.find((entry) => entry.tileIds.some((id) => byId.has(id)))
  if (!first) return state
  const promoted = new Set(first.tileIds)
  return {
    ...state,
    preset: first.preset,
    ratios: first.ratios,
    maximizedTileId: first.maximizedTileId,
    tiles: [
      ...first.tileIds.flatMap((id) => byId.get(id) ?? []),
      ...state.tiles.filter((tile) => !promoted.has(tile.id)),
    ],
    windows: state.windows.filter((entry) => entry !== first),
  }
}

/** The tabs of the main window's tiles, the bottom strip's included. */
const mainTabCount = (state: Workspace) =>
  mainTiles(state).reduce((count, tile) => count + tile.presentationIds.length, 0)

/**
 * Why tab `presentationId` cannot move (with `duplicate`: be copied) into a new tile window, or
 * null when it can: the main window keeps one tab, and a tile window's only tab is already alone.
 */
export function newWindowRefusal(
  state: Workspace,
  presentationId: string,
  duplicate = false,
): string | null {
  const tile = state.tiles.find((candidate) => candidate.presentationIds.includes(presentationId))
  if (!tile) return 'The tab is closed'
  if (duplicate) return null
  const windowId = windowOfTile(state, tile.id)
  if (windowId === null) return mainTabCount(state) < 2 ? 'The only tab of the main window' : null
  return tilesOfWindow(state, windowId).length === 1 && tile.presentationIds.length === 1
    ? 'The only tab of its window'
    : null
}

/**
 * The state with tab `presentationId` (given `copy`: the copy) alone in tile `tileId` of a new tile
 * window `opening` laid out as `single` (TW4), active when `activate`; the state itself where
 * `newWindowRefusal` refuses or a window `opening.id` is open already. A tab leaving a tile of the
 * main window remembers it (`returnTileIds`, TW6).
 */
export function openTabWindow<S extends Workspace>(
  state: S,
  presentationId: string,
  opening: WorkspaceWindowOpening,
  tileId: string,
  options: { copy?: S['presentations'][string]; activate: boolean },
): S {
  const { copy, activate } = options
  if (newWindowRefusal(state, presentationId, !!copy)) return state
  if (state.windows?.some((entry) => entry.id === opening.id)) return state
  const source = state.tiles.find((tile) => tile.presentationIds.includes(presentationId))!
  const sourceWindow = windowOfTile(state, source.id)
  const id = copy?.id ?? presentationId
  const home =
    sourceWindow === null
      ? source.id
      : state.windows?.find((entry) => entry.id === sourceWindow)?.returnTileIds[presentationId]
  const tiles = copy
    ? state.tiles
    : state.tiles
        .map((tile) => (tile === source ? tileWithoutTab(tile, presentationId) : tile))
        .filter((tile) => tile.presentationIds.length)
  const added: WorkspaceWindow = {
    id: opening.id,
    bounds: { ...opening.bounds },
    displayId: opening.displayId,
    preset: 'single',
    ratios: defaultRatios('single'),
    tileIds: [tileId],
    maximizedTileId: null,
    fullScreen: opening.fullScreen ?? false,
    returnTileIds: home ? { [id]: home } : {},
  }
  return {
    ...state,
    tiles: [...tiles, { id: tileId, presentationIds: [id], displayedPresentationId: id }],
    presentations: copy ? { ...state.presentations, [id]: copy } : state.presentations,
    activePresentationId: activate ? id : state.activePresentationId,
    windows: [...(state.windows ?? []), added],
  }
}

/**
 * Where tab `presentationId` goes back in the main window (TW6, Q1): the tile it came from while
 * that tile is open, else the active tab's tile there, else the main window's first tile.
 */
function mainReturnTile(state: Workspace, presentationId: string): string | undefined {
  const main = mainTiles(state)
  const home = state.windows?.find((entry) => presentationId in entry.returnTileIds)?.returnTileIds[
    presentationId
  ]
  if (home && main.some((tile) => tile.id === home)) return home
  const laidOut = presetTiles(state)
  const active = laidOut.find((tile) => tile.presentationIds.includes(state.activePresentationId))
  return (active ?? laidOut[0] ?? main[0])?.id
}

/**
 * `next` (the state after tab `presentationId` moved) with the main window's tile it left in
 * `before` remembered by the tile window it went to (TW6). Apps call it after their own `move`.
 */
export function withReturnTile<S extends Workspace>(before: S, next: S, presentationId: string): S {
  const source = before.tiles.find((tile) => tile.presentationIds.includes(presentationId))
  if (!source || windowOfTile(before, source.id) !== null) return next
  const target = next.tiles.find((tile) => tile.presentationIds.includes(presentationId))
  const windowId = target && windowOfTile(next, target.id)
  if (!windowId) return next
  return {
    ...next,
    windows: next.windows?.map((entry) =>
      entry.id === windowId
        ? { ...entry, returnTileIds: { ...entry.returnTileIds, [presentationId]: source.id } }
        : entry,
    ),
  }
}

/** Tab `presentationId` moved to the end of tile `tileId`, shown there when `show`. */
function transferTab<S extends Workspace>(
  state: S,
  presentationId: string,
  tileId: string,
  show: boolean,
): S {
  const source = state.tiles.find((tile) => tile.presentationIds.includes(presentationId))
  if (!source || source.id === tileId || !state.tiles.some((tile) => tile.id === tileId))
    return state
  const tiles = state.tiles
    .map((tile) =>
      tile.id === tileId
        ? {
            ...tile,
            presentationIds: [...tile.presentationIds, presentationId],
            displayedPresentationId: show ? presentationId : tile.displayedPresentationId,
          }
        : tile === source
          ? tileWithoutTab(tile, presentationId)
          : tile,
    )
    .filter((tile) => tile.presentationIds.length)
  return withReturnTile(state, { ...state, tiles }, presentationId)
}

/**
 * The state with the maximized tile of tile `tileId`'s window moved to it, where that window has
 * one maximized (a tab moved or shown there stays in view); the state itself otherwise.
 */
export function followMaximized<S extends Workspace>(state: S, tileId: string): S {
  const windowId = windowOfTile(state, tileId)
  if (windowId === null)
    return state.maximizedTileId && state.maximizedTileId !== tileId
      ? { ...state, maximizedTileId: tileId }
      : state
  const found = state.windows!.find((entry) => entry.id === windowId)!
  if (!found.maximizedTileId || found.maximizedTileId === tileId) return state
  return {
    ...state,
    windows: state.windows!.map((entry) =>
      entry === found ? { ...entry, maximizedTileId: tileId } : entry,
    ),
  }
}

/**
 * The state with tab `presentationId` moved into window `windowId`: the main window (null) at
 * `mainReturnTile`, a tile window at its maximized or first tile; shown there, active when
 * `activate`. The state itself when the tab is in that window already, the window is not open, or
 * the tab is the main window's last.
 */
export function moveTabToWindow<S extends Workspace>(
  state: S,
  presentationId: string,
  windowId: string | null,
  activate: boolean,
): S {
  const source = state.tiles.find((tile) => tile.presentationIds.includes(presentationId))
  if (!source) return state
  const from = windowOfTile(state, source.id)
  if (from === windowId) return state
  if (from === null && mainTabCount(state) < 2) return state
  const target =
    windowId === null
      ? mainReturnTile(state, presentationId)
      : (() => {
          const found = state.windows?.find((entry) => entry.id === windowId)
          return found && (found.maximizedTileId ?? found.tileIds[0])
        })()
  if (!target) return state
  const moved = followMaximized(transferTab(state, presentationId, target, true), target)
  return activate ? { ...moved, activePresentationId: presentationId } : moved
}

/**
 * The state with tile window `windowId` closed (TW6, Q1): each of its tabs back in the main
 * window at `mainReturnTile`, behind the tabs shown there, except the active tab, which is shown;
 * the window gone. The state itself when the window is not open.
 */
export function closeTabWindow<S extends Workspace>(state: S, windowId: string): S {
  if (!state.windows?.some((entry) => entry.id === windowId)) return state
  const active = state.activePresentationId
  let next = state
  for (const presentationId of tilesOfWindow(state, windowId).flatMap(
    (tile) => tile.presentationIds,
  )) {
    const target = mainReturnTile(next, presentationId)
    if (!target) return state
    next = transferTab(next, presentationId, target, presentationId === active)
    if (presentationId === active) next = followMaximized(next, target)
  }
  return { ...next, windows: next.windows?.filter((entry) => entry.id !== windowId) }
}

/**
 * The tab focusing window `windowId` (null: the main window) activates (TW8): the tab tile
 * `tileId` shows when given and in that window; else none while the active tab is in that window
 * already; else the tab of its maximized tile, else of its first tile, that `activatable` allows
 * (the builder's sheets never become active). Null: nothing to activate.
 */
export function windowFocusTarget(
  state: Workspace,
  windowId: string | null,
  tileId?: string,
  activatable: (presentationId: string) => boolean = () => true,
): string | null {
  const tiles = tilesOfWindow(state, windowId)
  const pick = (tile: WorkspaceTile | undefined) =>
    tile && activatable(tile.displayedPresentationId) ? tile.displayedPresentationId : null
  if (tileId !== undefined) {
    const chosen = pick(tiles.find((tile) => tile.id === tileId))
    if (chosen) return chosen
  }
  if (tiles.some((tile) => tile.presentationIds.includes(state.activePresentationId))) return null
  const maximized =
    windowId === null
      ? state.maximizedTileId
      : state.windows?.find((entry) => entry.id === windowId)?.maximizedTileId
  return (
    pick(tiles.find((tile) => tile.id === maximized)) ??
    tiles.map(pick).find((id): id is string => id !== null) ??
    null
  )
}

const sameBounds = (a: WindowBounds, b: WindowBounds) =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height

/** The state with tile window `windowId` placed (TW9, TW14); the state itself when nothing changes. */
export function placeTabWindow<S extends Workspace>(
  state: S,
  windowId: string,
  placement: Partial<WorkspaceWindowPlacement>,
): S {
  const found = state.windows?.find((entry) => entry.id === windowId)
  if (!found) return state
  const bounds = placement.bounds && validBounds(placement.bounds) ? placement.bounds : found.bounds
  const displayId = placement.displayId ?? found.displayId
  const fullScreen = placement.fullScreen ?? found.fullScreen
  if (
    sameBounds(bounds, found.bounds) &&
    displayId === found.displayId &&
    fullScreen === found.fullScreen
  )
    return state
  return {
    ...state,
    windows: state.windows!.map((entry) =>
      entry === found ? { ...entry, bounds: { ...bounds }, displayId, fullScreen } : entry,
    ),
  }
}

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0

/** Whether `value` is a window's rectangle: finite, with a positive size. */
function validBounds(value: unknown): value is WindowBounds {
  return (
    object(value) &&
    finite(value.x) &&
    finite(value.y) &&
    finite(value.width) &&
    finite(value.height) &&
    value.width > 0 &&
    value.height > 0
  )
}

const PRESETS = WORKSPACE_PRESETS

/**
 * The tile windows of a saved workspace preference (TW9), repaired where they can be: an entry
 * without an id or with bad bounds is dropped, a window keeps only tiles of `tiles` no earlier
 * window took (its first `WORKSPACE_MAX_TILES`) and is dropped with none; the tiles of a dropped
 * window are the main window's again. Its preset follows its tile count, bad ratios are the
 * preset's. `returnTileIds` are kept as saved for `settleWindows` to check.
 */
export function recoverWorkspaceWindows(
  saved: unknown,
  tiles: readonly WorkspaceTile[],
): WorkspaceWindow[] {
  if (!Array.isArray(saved)) return []
  const open = new Set(tiles.map((tile) => tile.id))
  const claimed = new Set<string>()
  const ids = new Set<string>()
  const windows: WorkspaceWindow[] = []
  for (const raw of saved) {
    if (!object(raw) || !text(raw.id) || ids.has(raw.id) || !validBounds(raw.bounds)) continue
    if (!Array.isArray(raw.tileIds)) continue
    const tileIds = raw.tileIds
      .filter((id): id is string => typeof id === 'string' && open.has(id) && !claimed.has(id))
      .filter((id, index, all) => all.indexOf(id) === index)
      .slice(0, WORKSPACE_MAX_TILES)
    if (!tileIds.length) continue
    ids.add(raw.id)
    for (const id of tileIds) claimed.add(id)
    const savedPreset = PRESETS.includes(raw.preset as WorkspacePreset)
      ? (raw.preset as WorkspacePreset)
      : 'single'
    const preset = normalizedPreset(savedPreset, tileIds.length)
    const returnTileIds: Record<string, string> = {}
    if (object(raw.returnTileIds))
      for (const [presentationId, tileId] of Object.entries(raw.returnTileIds))
        if (text(tileId)) returnTileIds[presentationId] = tileId
    windows.push({
      id: raw.id,
      bounds: {
        x: raw.bounds.x,
        y: raw.bounds.y,
        width: raw.bounds.width,
        height: raw.bounds.height,
      },
      displayId: typeof raw.displayId === 'string' ? raw.displayId : '',
      preset,
      ratios:
        Array.isArray(raw.ratios) &&
        raw.ratios.length >= 3 &&
        raw.ratios.every((ratio) => finite(ratio) && ratio > 0 && ratio < 1)
          ? (raw.ratios.slice(0, 3) as number[])
          : defaultRatios(preset),
      tileIds,
      maximizedTileId:
        typeof raw.maximizedTileId === 'string' && tileIds.includes(raw.maximizedTileId)
          ? raw.maximizedTileId
          : null,
      fullScreen: raw.fullScreen === true,
      returnTileIds,
    })
  }
  return windows
}
