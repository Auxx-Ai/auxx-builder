/**
 * The keymap in components: each app calls `useAppKeymap` with its table once at its root. It hands
 * the table to the keyboard layer, starts keeping the keymaps in step with `keyboard.bindings`
 * (`startKeyboardBindings`), and re-renders the app whenever a keymap changes, so menus, the
 * ribbon, tooltips, the command line and the help rows (which print through `applyKeymap`) show the
 * keys in effect at once. The version it returns goes into the memo and effect dependencies that
 * print or match keys.
 */
import { useLayoutEffect, useSyncExternalStore } from 'react'
import { currentKeymapVersion, subscribeKeymap } from '../actions/keys'
import type { AppKeyScope } from './bindings'
import { startKeyboardBindings } from './resolve'
import { type KeyRowDefinition, registerKeyTable } from './tables'

/** The keymap version, re-rendering on every change. */
export function useKeymapVersion(): number {
  return useSyncExternalStore(subscribeKeymap, currentKeymapVersion, currentKeymapVersion)
}

/** Registers an app's table, keeps its keymap resolved, and returns the keymap version. */
export function useAppKeymap(scope: AppKeyScope, definitions: readonly KeyRowDefinition[]): number {
  // Before the first paint, so it already prints the user's keys (the keymap change re-renders).
  useLayoutEffect(() => {
    registerKeyTable(scope, definitions)
    startKeyboardBindings()
  }, [scope, definitions])
  return useKeymapVersion()
}
