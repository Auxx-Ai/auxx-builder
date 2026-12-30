/**
 * New window and Close window in each app's action registry (with the in-app Windows section of
 * `DW-5`): ⇧⌘/Ctrl+Shift N and ⇧⌘/Ctrl+Shift W by default, rebindable as every action, in ⌘K and
 * the `/` command line through the apps' menu actions, and on the ribbon's View tab in a Window
 * group (each app gives the place). New window is offered on desktop and the web (a browser tab on
 * Home there); Close window on desktop only; neither in the Shopify embed (`documentWindowsMode`).
 *
 * The apps add the definitions to their own lists, as `tileWindowActions`.
 */
import type { ActionDefinition } from './actions/registry'
import type { KeyBinding } from './actions/keys'
import { closeWindow, closeWindowOffered, newWindow, newWindowOffered } from './document-windows'

export const NEW_WINDOW_ACTION_ID = 'window-new'
export const CLOSE_WINDOW_ACTION_ID = 'window-close'

/** The actions' ids, in menu order; also the ids the apps share for keymaps (KB2). */
export const DOCUMENT_WINDOW_ACTION_IDS = [NEW_WINDOW_ACTION_ID, CLOSE_WINDOW_ACTION_ID] as const

/** The default keys (DW9, DW13). */
export const NEW_WINDOW_BINDING: KeyBinding = { mod: true, shift: true, key: 'n' }
export const CLOSE_WINDOW_BINDING: KeyBinding = { mod: true, shift: true, key: 'w' }

/** New window and Close window for menu `menu` (each app's View). */
export function documentWindowActions<S, R, T, I, M extends string>(
  menu: M,
  icons: { newWindow?: I; closeWindow?: I } = {},
): ActionDefinition<S, R, T, I, M>[] {
  return [
    {
      id: NEW_WINDOW_ACTION_ID,
      menu,
      label: 'New window',
      command: 'window.new',
      bindings: [NEW_WINDOW_BINDING],
      help: { text: 'Open a new window on Home' },
      ...(icons.newWindow !== undefined && { icon: icons.newWindow }),
      surfaces: ['menu'],
      visible: () => newWindowOffered(),
      modes: { walk: true, sections: true },
      run: () => newWindow(),
    },
    {
      id: CLOSE_WINDOW_ACTION_ID,
      menu,
      label: 'Close window',
      command: 'window.close',
      bindings: [CLOSE_WINDOW_BINDING],
      help: { text: 'Close this window, writing its files first' },
      ...(icons.closeWindow !== undefined && { icon: icons.closeWindow }),
      surfaces: ['menu'],
      visible: () => closeWindowOffered(),
      modes: { walk: true, sections: true },
      run: () => closeWindow(),
    },
  ]
}
