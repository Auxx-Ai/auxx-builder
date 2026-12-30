/**
 * Device overrides' pure parts: which rows have a value on this device only, giving a row one (the
 * ⋯ menu's "Use a different value on this device"), where a row's control writes while it has one,
 * and what the row offers. Through the store's `setOverride` / `clearOverride` only. No React.
 *
 * Signed out there is no account value for an override to differ from, so the ⋯ menu offers none
 * (a decision of `UP-3b`, for the owner's confirmation); an override kept from before a sign-out
 * (UP15) still shows its chip, which names this device's saved value and clears the override.
 */
import {
  type PreferenceApp,
  type PreferenceId,
  type PreferenceStore,
  type PreferenceValues,
  PREFERENCE_IDS,
  PREFERENCE_DEFINITIONS,
} from '../../preferences'

/** The row has a value on this device only (for any app). */
export function hasPreferenceOverride(store: PreferenceStore, id: PreferenceId): boolean {
  return Object.hasOwn(store.snapshot().overrides, id)
}

/**
 * The shown rows with an override, in the registry's order: This device › Overrides and its count.
 * Overrides of ids this release does not know or does not show stay in the store but are not listed.
 */
export function overriddenPreferenceIds(store: PreferenceStore): PreferenceId[] {
  const overrides = store.snapshot().overrides
  return PREFERENCE_IDS.filter(
    (id) => Object.hasOwn(overrides, id) && PREFERENCE_DEFINITIONS[id].shown !== false,
  )
}

/**
 * "Use a different value on this device": the override starts from the values in use, so nothing
 * changes until the control is changed; a split row gets one per app.
 */
export function startPreferenceOverride(store: PreferenceStore, id: PreferenceId): void {
  if (store.state(id).split) {
    for (const app of ['builder', 'pdf'] as const) store.setOverride(id, store.get(id, app), app)
    return
  }
  store.setOverride(id, store.get(id))
}

/**
 * A row's control changed `app`'s value (`app` given on a split row only): the override while the
 * row has one, else the saved value (the account's signed in).
 */
export function writePreferenceRow<K extends PreferenceId>(
  store: PreferenceStore,
  id: K,
  value: PreferenceValues[K],
  app?: PreferenceApp,
): boolean {
  if (store.state(id, app).overridden) return store.setOverride(id, value, app)
  return store.set(id, value, app)
}

/**
 * What a row's ⋯ menu offers for this device: `clear` while it has an override (Use account value,
 * or signed out Use saved value), `start` signed in without one, nothing signed out.
 */
export function deviceOverrideAction(
  store: PreferenceStore,
  id: PreferenceId,
  signedIn: boolean,
): 'start' | 'clear' | null {
  if (hasPreferenceOverride(store, id)) return 'clear'
  return signedIn ? 'start' : null
}

/** This device › Overrides' sidebar label: "Overrides (n)" with any, else "Overrides". */
export function overridesPageLabel(count: number): string {
  return count > 0 ? `Overrides (${count})` : 'Overrides'
}
