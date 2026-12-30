import {
  presentationViewId,
  type WorkspacePreset,
  type WorkspaceState,
  type WorkspaceSurfaceIdentity,
  type WorkspaceTile,
} from './contracts'

export const presetTileCount = (preset: WorkspacePreset): number =>
  preset === 'single' ? 1 : preset === 'grid' ? 4 : preset.startsWith('large-') ? 3 : 2

export const defaultRatios = (preset: WorkspacePreset): number[] => [
  preset === 'large-left' || preset === 'large-top'
    ? 2 / 3
    : preset === 'large-right' || preset === 'large-bottom'
      ? 1 / 3
      : 0.5,
  0.5,
  0.5,
]

export function presentationIdentity(
  state: WorkspaceState,
  presentationId = state.activePresentationId,
): WorkspaceSurfaceIdentity | null {
  const tile = state.tiles.find((candidate) => candidate.presentationIds.includes(presentationId))
  const presentation = state.presentations[presentationId]
  return tile && presentation
    ? {
        tileId: tile.id,
        presentationId,
        target: presentation.target,
        viewId: presentationViewId(presentation),
      }
    : null
}

/**
 * The preset for `count` tiles, keeping `preset` where it lays out that many (two tiles stay
 * stacked, three stay large right) and the first of its kind otherwise.
 */
export const normalizedPreset = (preset: WorkspacePreset, count: number): WorkspacePreset =>
  count <= 1
    ? 'single'
    : count === 2
      ? preset === 'stacked'
        ? 'stacked'
        : 'side-by-side'
      : count === 3
        ? preset.startsWith('large-')
          ? preset
          : 'large-left'
        : 'grid'

type WindowedTiles = Pick<WorkspaceState, 'tiles' | 'windows'>

/** The ids of the tiles a tile window lists (tile windows plan, TW4). */
const windowTileIds = (state: Pick<WorkspaceState, 'windows'>): Set<string> =>
  new Set(state.windows?.flatMap((entry) => entry.tileIds))

/** The main window's tiles: every tile no tile window lists, the bottom strip's included. */
export const mainTiles = (state: WindowedTiles): WorkspaceTile[] => {
  if (!state.windows?.length) return state.tiles
  const listed = windowTileIds(state)
  return state.tiles.filter((tile) => !listed.has(tile.id))
}

/**
 * The tiles the main window's preset lays out: its tiles but the bottom strip's. Tile windows lay
 * out their own (`tilesOfWindow`).
 */
export const presetTiles = (
  state: Pick<WorkspaceState, 'tiles' | 'strip' | 'windows'>,
): WorkspaceTile[] => {
  const tiles = mainTiles(state)
  return state.strip ? tiles.filter((tile) => tile.id !== state.strip!.tileId) : tiles
}

/** The tiles of tile window `windowId` in layout order, or the main window's for null. */
export function tilesOfWindow(state: WindowedTiles, windowId: string | null): WorkspaceTile[] {
  if (windowId === null) return mainTiles(state)
  const found = state.windows?.find((entry) => entry.id === windowId)
  if (!found) return []
  const byId = new Map(state.tiles.map((tile) => [tile.id, tile]))
  return found.tileIds.flatMap((id) => byId.get(id) ?? [])
}

/** The tile window tile `tileId` is in; null for the main window's (or a tile that is not open). */
export const windowOfTile = (
  state: Pick<WorkspaceState, 'windows'>,
  tileId: string,
): string | null => state.windows?.find((entry) => entry.tileIds.includes(tileId))?.id ?? null

/** The tile window showing tab `presentationId`; null for the main window (or a closed tab). */
export function windowOfPresentation(state: WindowedTiles, presentationId: string): string | null {
  const tile = state.tiles.find((candidate) => candidate.presentationIds.includes(presentationId))
  return tile ? windowOfTile(state, tile.id) : null
}
