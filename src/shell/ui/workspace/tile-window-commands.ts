/**
 * The tab commands of tile windows (tile windows plan, TW5): Move to new window, Duplicate in new
 * window and Move to main window, on a tab's menu and as bindable actions of each app
 * (`../../tile-window-actions.ts`) that run on the active tab. When each is offered and why it is
 * refused is one rule (`tileWindowCommandReason`); the workspace that can open windows (a desktop
 * app's, `useTileWindowController`) registers itself here for the actions while its app is shown (the router keeps a hidden app
 * mounted; the shown one's workspace owns the commands).
 */
import type { WorkspaceOperations, WorkspaceState } from '../../workspace/contracts'
import { windowOfPresentation } from '../../workspace/selectors'
import { newWindowRefusal } from '../../workspace/windows'

export type TileWindowCommand =
  | 'move-to-new-window'
  | 'duplicate-in-new-window'
  | 'move-to-main-window'

/** Move to main window's refusal for a tab of the main window. */
export const IN_MAIN_WINDOW = 'The tab is in the main window'

/**
 * Why tab `presentationId` cannot take `command` now, null when it can, undefined where the
 * command is not offered for it (the workspace has no tile windows, or does not copy the tab).
 */
export function tileWindowCommandReason(
  state: WorkspaceState,
  operations: WorkspaceOperations,
  command: TileWindowCommand,
  presentationId: string,
): string | null | undefined {
  if (command === 'move-to-main-window') {
    if (!operations.moveToWindow) return undefined
    return windowOfPresentation(state, presentationId) === null ? IN_MAIN_WINDOW : null
  }
  if (!operations.openWindow) return undefined
  const duplicate = command === 'duplicate-in-new-window'
  if (duplicate && !operations.canDuplicate?.(presentationId)) return undefined
  return newWindowRefusal(state, presentationId, duplicate)
}

/** The commands of the workspace that can open tile windows, on its active tab. */
export interface TileWindowCommands {
  reason(command: TileWindowCommand): string | null | undefined
  run(command: TileWindowCommand): void
}

let registered: TileWindowCommands | null = null

/** Registers the workspace's commands until the returned function runs (one workspace at a time). */
export function setTileWindowCommands(commands: TileWindowCommands): () => void {
  registered = commands
  return () => {
    if (registered === commands) registered = null
  }
}

/** The registered commands, or null without a workspace that opens tile windows. */
export function tileWindowCommands(): TileWindowCommands | null {
  return registered
}
