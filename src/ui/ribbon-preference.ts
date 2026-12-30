import { useSyncExternalStore } from 'react'
import { type PreferenceStore, preferenceStore } from '../shell/preferences/store'
import { browserStorage, readStored, writeJson } from './preference-storage'
import { SectionStateStore, useSectionStore } from './section-state'
import type { ToolbarDisplay } from './toolbar-display'

/**
 * The ribbon's saved state (panel state plan's store, `SectionStateStore`): per browser, one key
 * for the three apps. Whether the ribbon is collapsed to the tab row, shared by the three apps
 * (switching apps keeps it), and per app which tab was open (State). Version 1 saved the collapse
 * per app; a stored per-app `collapsed` is read once as the shared value (collapsed if any app
 * was).
 *
 * The Toolbar buttons setting is the preference `general.toolbarButtons`: `setDisplay` and
 * `useRibbonDisplay` read and write it, so it follows the account. The `display` that version 1 of
 * `auxx-ribbon` saved (taken over from the builder's `auxx-builder-toolbar-v1`) is that
 * preference's old key, moved once by the preferences' move, and no longer written here. No design,
 * PDF or estimate is touched.
 */
export const RIBBON_PREFERENCE_KEY = 'auxx-ribbon'
export const RIBBON_PREFERENCE_VERSION = 2

/** The apps with a ribbon (the shell's `SwitchDocumentKind`). */
export type RibbonAppKind = 'design' | 'pdf' | 'estimate'
const RIBBON_APPS: readonly RibbonAppKind[] = ['design', 'pdf', 'estimate']

/** One app's ribbon state. */
export interface RibbonAppState {
  /** The tab open last (an app tab's id, never a contextual tab); absent: the app's first tab. */
  tab?: string
}

export interface RibbonPreference {
  /** Collapsed to the tab row (R9) in every app; absent: expanded, the default. */
  collapsed?: boolean
  apps: Readonly<Partial<Record<RibbonAppKind, RibbonAppState>>>
}

export const DEFAULT_RIBBON_PREFERENCE: RibbonPreference = Object.freeze({
  apps: Object.freeze({}),
})

function parseAppState(value: unknown): RibbonAppState | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const { tab } = value as Record<string, unknown>
  return typeof tab === 'string' && tab ? { tab } : undefined
}

/** Version 1's per-app collapse: true if any app was collapsed, false if one was expanded. */
function legacyCollapsed(apps: Record<string, unknown>): boolean | undefined {
  const values = RIBBON_APPS.map(
    (app) => (apps[app] as Record<string, unknown> | undefined)?.collapsed,
  )
  if (values.includes(true)) return true
  return values.includes(false) ? false : undefined
}

/**
 * The stored value field by field: unknown apps and unreadable entries are dropped (a saved
 * `display` is the Toolbar buttons preference's old key, read by its move, not here). A version newer than this one keeps what these rules accept.
 */
export function parseRibbonPreference(value: unknown): RibbonPreference {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return DEFAULT_RIBBON_PREFERENCE
  const { apps, collapsed } = value as Record<string, unknown>
  const parsedApps: Partial<Record<RibbonAppKind, RibbonAppState>> = {}
  const readApps = apps && typeof apps === 'object' && !Array.isArray(apps)
  if (readApps)
    for (const app of RIBBON_APPS) {
      const state = parseAppState((apps as Record<string, unknown>)[app])
      if (state) parsedApps[app] = state
    }
  const shared =
    typeof collapsed === 'boolean'
      ? collapsed
      : readApps
        ? legacyCollapsed(apps as Record<string, unknown>)
        : undefined
  return { ...(shared !== undefined ? { collapsed: shared } : {}), apps: parsedApps }
}

/** The saved ribbon state. */
export function readRibbonPreference(storage: Pick<Storage, 'getItem'>): RibbonPreference {
  return readStored(
    storage,
    RIBBON_PREFERENCE_KEY,
    (raw) => (raw !== null ? parseRibbonPreference(JSON.parse(raw)) : DEFAULT_RIBBON_PREFERENCE),
    () => DEFAULT_RIBBON_PREFERENCE,
  )
}

export function writeRibbonPreference(
  storage: Pick<Storage, 'setItem'>,
  preference: RibbonPreference,
): void {
  writeJson(storage, RIBBON_PREFERENCE_KEY, {
    version: RIBBON_PREFERENCE_VERSION,
    ...(preference.collapsed !== undefined ? { collapsed: preference.collapsed } : {}),
    apps: preference.apps,
  })
}

/** `preference` with `app`'s state changed by `change`; the same object when nothing changes. */
export function withRibbonApp(
  preference: RibbonPreference,
  app: RibbonAppKind,
  change: Partial<RibbonAppState>,
): RibbonPreference {
  const current = preference.apps[app] ?? {}
  const next = { ...current, ...change }
  if (next.tab === current.tab) return preference
  return { ...preference, apps: { ...preference.apps, [app]: next } }
}

/** The preferences the ribbon reads (the Toolbar buttons setting). */
export type RibbonPreferences = Pick<PreferenceStore, 'get' | 'set' | 'subscribe'>

/** The ribbon's saved state, read once and written once per task after changes. */
export class RibbonPreferenceStore extends SectionStateStore<RibbonPreference> {
  readonly #preferences: RibbonPreferences | undefined

  constructor(
    storage: Pick<Storage, 'getItem' | 'setItem'> = browserStorage(),
    schedule?: (flush: () => void) => void,
    /** The browser's preferences unless a test passes its own (taken on first use). */
    preferences?: RibbonPreferences,
  ) {
    super({
      read: () => readRibbonPreference(storage),
      write: (value) => writeRibbonPreference(storage, value),
      schedule,
    })
    this.#preferences = preferences
  }

  /** The preferences holding the Toolbar buttons setting. */
  readonly preferences = (): RibbonPreferences => this.#preferences ?? preferenceStore()

  /** The Toolbar buttons setting (R12, R18; the preference `general.toolbarButtons`). */
  readonly display = (): ToolbarDisplay => this.preferences().get('general.toolbarButtons')

  /** Collapses the ribbon to its tab row or expands it, in every app (R9: chevron, tab double-click, ⌃F1). */
  readonly setCollapsed = (collapsed: boolean) =>
    this.update((value) => (value.collapsed === collapsed ? value : { ...value, collapsed }))

  /** Remembers `app`'s open tab (an app tab; a contextual tab is never saved, R10). */
  readonly setTab = (app: RibbonAppKind, tab: string) =>
    this.update((value) => withRibbonApp(value, app, { tab }))

  /** Sets the Toolbar buttons setting (R12, R18): writes the preference (Large buttons is a reset). */
  readonly setDisplay = (display: ToolbarDisplay) => {
    this.preferences().set('general.toolbarButtons', display)
  }
}

let shared: RibbonPreferenceStore | undefined

/** The store of this browser tab, shared by the three apps' ribbons; made on first use. */
export function ribbonPreferenceStore(): RibbonPreferenceStore {
  shared ??= new RibbonPreferenceStore()
  return shared
}

/** Whether the ribbon is collapsed (R9, the same in every app), following changes. */
export const useRibbonCollapsed = (
  store: RibbonPreferenceStore = ribbonPreferenceStore(),
): boolean => useSectionStore(store, (value) => !!value?.collapsed)

/** `app`'s saved open tab (undefined: none saved, the app's first tab), following changes. */
export const useRibbonTab = (
  app: RibbonAppKind,
  store: RibbonPreferenceStore = ribbonPreferenceStore(),
): string | undefined => useSectionStore(store, (value) => value?.apps[app]?.tab)

/**
 * The Toolbar buttons setting (R12, R18), following changes: Preferences, View › Toolbar buttons,
 * another tab or, signed in, another device.
 */
export const useRibbonDisplay = (
  store: RibbonPreferenceStore = ribbonPreferenceStore(),
): ToolbarDisplay =>
  useSyncExternalStore(store.preferences().subscribe, store.display, store.display)
