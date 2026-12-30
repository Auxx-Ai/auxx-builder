import { windowLayout } from './windows'
import type { WorkspaceState } from './contracts'

/** What a press of the maximize key does: show every tile of a window, or fill it with one tile. */
export type TileMaximizeChange =
  | { readonly kind: 'restore'; readonly windowId: string | null }
  | { readonly kind: 'maximize'; readonly windowId: string | null; readonly tileId: string }

/**
 * The maximize key's change. The tile is the one under the pointer, else the active tab's (the
 * pointer on a sidebar or the ribbon). A window with a maximized tile restores, wherever in that
 * window the pointer is. A window of one tile has nothing to maximize, as the tile's button is
 * disabled there.
 */
export function tileMaximizeChange(
  state: WorkspaceState<unknown>,
  pointerTileId: string | null,
): TileMaximizeChange | null {
  const tile =
    state.tiles.find((candidate) => candidate.id === pointerTileId) ??
    state.tiles.find((candidate) => candidate.presentationIds.includes(state.activePresentationId))
  if (!tile) return null
  const windowId = state.windows?.find((entry) => entry.tileIds.includes(tile.id))?.id ?? null
  const layout = windowLayout(state, windowId)
  if (layout.maximizedTileId) return { kind: 'restore', windowId }
  return layout.tiles.length < 2 ? null : { kind: 'maximize', windowId, tileId: tile.id }
}
