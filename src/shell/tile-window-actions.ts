/**
 * Tile window commands in each app's action registry (tile windows plan, TW5): Move tab to new
 * window, Duplicate tab in new window and Move tab to main window, on the active tab. No keys by
 * default; as actions of the registry they are bindable in Preferences › Keyboard and found by
 * command search. They run through the workspace that opens tile windows (`setTileWindowCommands`,
 * the desktop app's), so they are hidden elsewhere (the web, the Shopify embed, the Estimator) and
 * while no document is open. The tab's own menu offers the same commands on any tab
 * (`workspace-tab-menu.tsx`).
 *
 * The apps add the definitions to their own lists, as `workspaceSwitcherAction`, with the ribbon
 * place of their View tab's window group.
 */
import type { ActionDefinition } from './actions/registry'
import { type TileWindowCommand, tileWindowCommands } from './ui/workspace/tile-window-commands'

/** The actions' ids, in menu order; also the ids the two apps share for keymaps (KB2). */
export const TILE_WINDOW_ACTION_IDS = [
  'tile-window-move',
  'tile-window-duplicate',
  'tile-window-main',
] as const

const ACTIONS: readonly {
  id: (typeof TILE_WINDOW_ACTION_IDS)[number]
  command: TileWindowCommand
  label: string
  help: string
}[] = [
  {
    id: 'tile-window-move',
    command: 'move-to-new-window',
    label: 'Move tab to new window',
    help: 'Move the active tab into a window of its own',
  },
  {
    id: 'tile-window-duplicate',
    command: 'duplicate-in-new-window',
    label: 'Duplicate tab in new window',
    help: 'Open a copy of the active tab in a window of its own',
  },
  {
    id: 'tile-window-main',
    command: 'move-to-main-window',
    label: 'Move tab to main window',
    help: 'Move the active tab from its window back into the main window',
  },
]

/** The three actions for menu `menu` (each app's View). */
export function tileWindowActions<S, R, T, I, M extends string>(
  menu: M,
): ActionDefinition<S, R, T, I, M>[] {
  return ACTIONS.map(({ id, command, label, help }) => ({
    id,
    menu,
    label,
    command: id,
    help: { text: help },
    surfaces: ['menu'],
    // Shown where the workspace opens windows and offers the command on the active tab.
    visible: () => tileWindowCommands()?.reason(command) !== undefined,
    disabled: () => tileWindowCommands()?.reason(command) !== null,
    disabledReason: () => tileWindowCommands()?.reason(command) ?? null,
    modes: { sections: true },
    run: () => tileWindowCommands()?.run(command),
  }))
}
