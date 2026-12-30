/**
 * Maximize or restore tile, one row so the three apps offer the same command with the same key,
 * linked in Preferences by `command`. Each app adds its surfaces and its run
 * (`toggleTileMaximize`); keys only, as the tile is the one under the pointer.
 *
 * Pure.
 */
import { effectiveBindings, type KeyBinding, type KeyScope, shownShortcut } from './keys'

export const TILE_MAXIMIZE_ACTION_ID = 'tile.maximize'

export const TILE_MAXIMIZE_ACTION = {
  id: TILE_MAXIMIZE_ACTION_ID,
  command: TILE_MAXIMIZE_ACTION_ID,
  label: 'Maximize or restore tile',
  bindings: [{ key: 'f' }] as readonly KeyBinding[],
  help: { text: 'Fill the window with the tile under the pointer, or show every tile again' },
}

/** The key the tile's button shows: the scope's first (a person may have changed or removed it). */
export const tileMaximizeShortcut = (scope: KeyScope): string | undefined =>
  shownShortcut({
    id: TILE_MAXIMIZE_ACTION_ID,
    bindings: effectiveBindings(scope, TILE_MAXIMIZE_ACTION),
  })
