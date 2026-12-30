/**
 * The shapes of preferences: a definition per preference in the registry, the device store
 * `auxx-preferences-v1` and what resolution answers. Types only.
 */

/**
 * The apps a preference can apply to (UP1, UP8). `'estimator'` since the keyboard's preference; a
 * linked row that can be split is still the builder and the PDF app (`PREFERENCE_APPS`).
 */
export type PreferenceApp = 'builder' | 'pdf' | 'estimator'

/** The apps of a linked row (UP8). */
export const PREFERENCE_APPS: readonly PreferenceApp[] = ['builder', 'pdf']

/**
 * Which apps a preference applies to: one app; both, a linked row that can be split (UP8); or
 * `'all'`, one value for every app and the shell (Theme, Toolbar buttons, startup), never split.
 */
export type PreferenceApps =
  | readonly [PreferenceApp]
  | readonly [PreferenceApp, PreferenceApp]
  | 'all'

/** The Preferences section's pages. */
export type PreferencePageId =
  | 'general'
  | 'selection'
  | 'snapping'
  | 'units'
  | 'pdf-markup'
  | 'keyboard'
  | 'saving'

export interface PreferencePage {
  id: PreferencePageId
  label: string
  /** The page's line under its title. */
  description: string
}

/** Where today's value is read once (the move from the old keys). */
export interface LegacyPreferenceSource<T> {
  /** The old `localStorage` key. */
  key: string
  /** The value in `raw` (the stored text, null when none), or undefined when it holds none. */
  read: (raw: string | null) => T | undefined
}

export interface PreferenceDefinition<T> {
  /** Stable id, saved on the device and in the account: `'selection.modifiers'`. */
  id: string
  page: PreferencePageId
  /** The card the row sits in (UP7). */
  group: string
  label: string
  description?: string
  apps: PreferenceApps
  default: T
  /** The value when `value` is a valid one, else undefined (stored and received values pass here). */
  validate: (value: unknown) => T | undefined
  /** The old key, or old keys in order (the first that holds a value is moved). */
  legacy?: LegacyPreferenceSource<T> | readonly LegacyPreferenceSource<T>[]
  /**
   * False for a preference synced but edited where it is today, not in the dialog ("Synced, not
   * shown"); shown by default.
   */
  shown?: boolean
  /**
   * How this device's override combines with the saved value (absent: the override replaces it).
   * The keyboard's rows are merged row by row (KB12, `mergeKeyboardOverride`).
   */
  mergeOverride?: (base: T, override: T) => T
}

/**
 * One saved value: a value for every app of the preference, or, once a linked row is split (UP8),
 * one per app. `updatedAt` (ms since the epoch) orders writes: the newest wins (UP3).
 */
export type PreferenceEntryValue =
  | { value: unknown }
  | { perApp: Partial<Record<PreferenceApp, unknown>> }

export type PreferenceEntry = PreferenceEntryValue & { updatedAt: number }

/** `auxx-preferences-v1` on the device. */
export interface StoredPreferences {
  version: 1
  /** This device's values signed out; the account's cache signed in. Only values set by hand. */
  values: Record<string, PreferenceEntry>
  /** Values for this device only, over `values` (UP11). */
  overrides: Record<string, PreferenceEntry>
  /** Ids written while signed in and not yet acknowledged by the account (UP3). */
  pending: string[]
  /**
   * When a pending id was reset to its default (its value deleted), so the reset is sent with its
   * own time; dropped once sent. An addition to the plan's shape inside version 1.
   */
  cleared?: Record<string, number>
  /** Whose cache `values` is; absent signed out (UP15 keeps the values on sign-out). */
  accountUserId?: string
}

/** Which layer the value used comes from: override, else value, else default. */
export type PreferenceSource = 'override' | 'value' | 'default'

/** A preference as a row shows it for one app. */
export interface PreferenceState<T> {
  value: T
  source: PreferenceSource
  /** The value without the device override (the account's or the device's, else the default). */
  baseValue: T
  /** The row's values are split per app (UP8). */
  split: boolean
  /** The device override, when there is one (UP11). */
  overridden: boolean
}
