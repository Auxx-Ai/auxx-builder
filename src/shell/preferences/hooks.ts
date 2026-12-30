/**
 * Preferences in components: `usePreference(id, app)` re-renders when the value changes, in this
 * tab, another tab (the `storage` event) or, signed in, another device (the room's writes reach the
 * store).
 */
import { useSyncExternalStore } from 'react'
import { PREFERENCE_DEFINITIONS, type PreferenceId, type PreferenceValues } from './registry'
import { type PreferenceStore, preferenceStore } from './store'
import type { PreferenceApp, PreferenceState } from './types'

/** The value `app` uses. `store` is the browser's unless a test passes its own. */
export function usePreference<K extends PreferenceId>(
  id: K,
  app?: PreferenceApp,
  store: PreferenceStore = preferenceStore(),
): PreferenceValues[K] {
  return useSyncExternalStore(
    store.subscribe,
    () => store.get(id, app),
    () => PREFERENCE_DEFINITIONS[id].default as PreferenceValues[K],
  )
}

/** The value with its source, split and override state, for a row (the same object until changed). */
export function usePreferenceState<K extends PreferenceId>(
  id: K,
  app?: PreferenceApp,
  store: PreferenceStore = preferenceStore(),
): PreferenceState<PreferenceValues[K]> {
  return useSyncExternalStore(
    store.subscribe,
    () => store.state(id, app),
    () => store.state(id, app),
  )
}
