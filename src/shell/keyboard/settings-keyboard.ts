/**
 * `KY`: the shared action `settings.keyboard` in the three apps' tables (command
 * `settings.keyboard`, Global scope: unique against every scope), opening Settings › Preferences ›
 * Keyboard. The shell's settings dialog registers the opener (`setKeyboardSettingsOpener`,
 * `shell-settings-dialog.tsx`); `KB-1b` fills the page. Outside the shell (the Shopify embed, no
 * Preferences) nothing opens.
 */
import type { ActionDefinition } from '../actions/registry'
import { HELP_SHORTCUTS_LABEL } from '../help-menu'
import type { AppKeyScope } from './bindings'

export const KEYBOARD_SETTINGS_ACTION_ID = 'settings.keyboard'
/** The command (and row id) of the action in every app; a global command (`GLOBAL_COMMANDS`). */
export const KEYBOARD_SETTINGS_COMMAND = 'settings.keyboard'
/** The chord, free in the builder and the PDF app on October 26; the Estimator's first chord. */
export const KEYBOARD_SETTINGS_CHORD = 'ky'

let opener: (() => void) | null = null

/** The runtime hook: what `KY` and the action run (null: nothing to open). Returns the unset. */
export function setKeyboardSettingsOpener(open: (() => void) | null): () => void {
  opener = open
  return () => {
    if (opener === open) opener = null
  }
}

/** The filter the page opens with: an app's (Help › Keyboard shortcuts), else All. */
export type KeyboardPageFilterRequest = AppKeyScope | 'all'

let requested: { filter: KeyboardPageFilterRequest; serial: number } = { filter: 'all', serial: 0 }
const requestListeners = new Set<() => void>()

/** The last filter asked for, with a serial that grows on every opening (the page applies it). */
export const keyboardPageRequest = () => requested

/** Listens to openings; returns the stop. */
export function subscribeKeyboardPageRequest(listener: () => void): () => void {
  requestListeners.add(listener)
  return () => requestListeners.delete(listener)
}

/**
 * Opens Settings › Preferences › Keyboard, filtered to `filter` (Help › Keyboard shortcuts and its
 * chord `KY` give the open app's, KB7); false when no settings dialog can open here (the embed).
 */
export function openKeyboardSettings(filter: KeyboardPageFilterRequest = 'all'): boolean {
  if (!opener) return false
  requested = { filter, serial: requested.serial + 1 }
  for (const listener of [...requestListeners]) listener()
  opener()
  return true
}

/** Whether an opener is registered (none in the embed). */
export const keyboardSettingsAvailable = () => opener !== null

/**
 * The action in an app's table: Help › Keyboard shortcuts, the one shortcuts entry of the Help
 * menu (`src/shell/help-menu.ts`), which shows its chord (`KY`, or what the person recorded). The
 * entry and the chord open the page on the app's `filter`.
 */
export function keyboardSettingsAction<S, R, T, I, M extends string>(
  menu: M,
  filter: KeyboardPageFilterRequest,
  icon?: I,
): ActionDefinition<S, R, T, I, M> {
  return {
    id: KEYBOARD_SETTINGS_ACTION_ID,
    command: KEYBOARD_SETTINGS_COMMAND,
    menu,
    label: HELP_SHORTCUTS_LABEL,
    bindings: [{ chord: KEYBOARD_SETTINGS_CHORD }],
    help: { text: 'Open Settings › Preferences › Keyboard' },
    ...(icon !== undefined && { icon }),
    surfaces: ['menu'],
    // Not inside an edit session: its `K` would make the sketch bar's `K` (Pick lines) wait.
    modes: { walk: true, sections: true },
    run: () => void openKeyboardSettings(filter),
  }
}
