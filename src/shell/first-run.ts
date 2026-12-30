/**
 * The first run and the home screen's preferences: one preference per browser, `auxx-first-run-v1`,
 * beside Getting started's (`auxx-getting-started-v1`):
 *
 * - `finishedAt`, `skippedAt`: the wizard or the first visit (first-visit.ts, H16) was finished, or
 *   the first visit was left for Home, in this browser;
 * - `mode`: how the person chose to work on the wizard's first page, on this device or with the
 *   team in the cloud (H12);
 * - `cloudReminderDismissedAt`: the home screen's cloud reminder was dismissed (H14);
 * - `software`: the answer to "Which software do you use most?", which picks the selection preset
 *   (`presetForSoftware`); asked again by Help › Set up Auxx…;
 * - `openLastAtStartup`: "Open the last document at startup" (H15), off by default. Since the
 *   preferences delivery the preference `startup.openLast` (UP6): `current()` reads it there and
 *   `setOpenLastAtStartup` writes it there; the old field is read once by the move and left as it
 *   was for one release.
 *
 * With the rules that read it: where the wizard starts
 * (`firstRunPages`), when the cloud reminder shows (`cloudReminderShows`), and the requests that
 * open the wizard (`requestFirstRun`: Help › Set up Auxx…, the first visit's Sign in, the
 * reminder's Turn on…). Listeners follow changes of this page and of other tabs (the
 * `storage` event). Pure apart from the store; no React here.
 */
import { browserStorage, readJson, writeJson } from './preference-values'
import { createPreferenceStore, type PreferenceStore, preferenceStore } from './preferences/store'
import { applyPreset, presetForSoftware, type SoftwareAnswer } from './preferences/presets'

export const FIRST_RUN_KEY = 'auxx-first-run-v1'

/** How the person works (the wizard's first page): on this device, or with the team in the cloud. */
export type FirstRunMode = 'device' | 'cloud'

export interface FirstRunState {
  /** ISO 8601 when the wizard was finished; null while it was not. */
  readonly finishedAt: string | null
  /** ISO 8601 when the wizard was skipped; null while it was not. */
  readonly skippedAt: string | null
  /** The way of working chosen on the wizard's first page; null while none was. */
  readonly mode: FirstRunMode | null
  /** ISO 8601 when the home screen's cloud reminder was dismissed (H14); null while shown. */
  readonly cloudReminderDismissedAt: string | null
  /** The first-run question's answer (UP13); null while not answered. */
  readonly software: SoftwareAnswer | null
  /** ISO 8601 when the first visit was first shown (H16); null: this browser never saw it. */
  readonly firstVisitAt: string | null
  /** ISO 8601 when the selection keys question was answered or dismissed in the app (H20). */
  readonly keysAskedAt: string | null
  /** ISO 8601 when Saved in this browser was told (H20). */
  readonly savedNoteAt: string | null
  /**
   * `/` on a page's first load opens the last document instead of the home screen (H15); the
   * preference `startup.openLast` in the store's `current()` (UP6).
   */
  readonly openLastAtStartup: boolean
}

export const EMPTY_FIRST_RUN: FirstRunState = Object.freeze({
  finishedAt: null,
  skippedAt: null,
  mode: null,
  cloudReminderDismissedAt: null,
  software: null,
  firstVisitAt: null,
  keysAskedAt: null,
  savedNoteAt: null,
  openLastAtStartup: false,
})

const text = (value: unknown) => (typeof value === 'string' ? value : null)

/** The state of a stored value; whatever does not fit is dropped, never thrown. */
export function parseFirstRun(value: unknown): FirstRunState {
  if (!value || typeof value !== 'object') return EMPTY_FIRST_RUN
  const raw = value as Record<string, unknown>
  return {
    finishedAt: text(raw.finishedAt),
    skippedAt: text(raw.skippedAt),
    mode: raw.mode === 'device' || raw.mode === 'cloud' ? raw.mode : null,
    cloudReminderDismissedAt: text(raw.cloudReminderDismissedAt),
    software:
      raw.software === 'revit' || raw.software === 'bluebeam' || raw.software === 'other'
        ? raw.software
        : null,
    firstVisitAt: text(raw.firstVisitAt),
    keysAskedAt: text(raw.keysAskedAt),
    savedNoteAt: text(raw.savedNoteAt),
    openLastAtStartup: raw.openLastAtStartup === true,
  }
}

/**
 * The cloud as the rules read it: `off` where the target or host has none (the wizard's account
 * page and the reminder are not offered), else the session's status (`unreachable`: signed in
 * before, the server did not answer).
 */
export type FirstRunCloud = 'off' | 'checking' | 'signed-out' | 'signed-in' | 'unreachable'

/** The wizard's pages (H12): how to work, the account, then the start. */
export type FirstRunPage = 'software' | 'mode' | 'account' | 'start'

/**
 * The pages the wizard walks for `mode` (H12): Which software do you use most? first, everywhere
 * (UP13); How do you want to work? and Your account only where the cloud is on, Your account only
 * for With your team; then Let's start. A phone skips the software question, which only picks
 * selection keys; Settings still has it.
 */
export function firstRunPages(
  cloudOn: boolean,
  mode: FirstRunMode | null,
  phone = false,
): FirstRunPage[] {
  const pages: FirstRunPage[] = phone ? [] : ['software']
  if (cloudOn) pages.push('mode')
  if (cloudOn && mode === 'cloud') pages.push('account')
  return [...pages, 'start']
}

/**
 * Whether the home screen's cloud reminder shows (H14): where the cloud is on, never while signed
 * in (nor while the session is checked), not once dismissed, and not for someone who chose to work
 * with the team.
 */
export function cloudReminderShows(state: FirstRunState, cloud: FirstRunCloud): boolean {
  return cloud === 'signed-out' && !state.cloudReminderDismissedAt && state.mode !== 'cloud'
}

export interface FirstRunStore {
  /** The current state (a new object after every change, for `useSyncExternalStore`). */
  current(): FirstRunState
  /** Calls `listener` after every change (this page or another tab); returns the unsubscribe. */
  subscribe(listener: () => void): () => void
  /** The wizard finished (Take me home, a project made, a sample opened). */
  finish(): void
  /** Skip on any page; a later finish clears it. */
  skip(): void
  setMode(mode: FirstRunMode): void
  /**
   * The first-run question's answer (UP13), applying its preset (Revit or Bluebeam; Other none)
   * each time, also when the answer is the one saved (the preset may have been changed since).
   */
  setSoftware(answer: SoftwareAnswer): void
  dismissCloudReminder(): void
  /** The first visit was shown, the keys asked, the saved note told: each kept once. */
  mark(moment: 'firstVisitAt' | 'keysAskedAt' | 'savedNoteAt'): void
  setOpenLastAtStartup(on: boolean): void
}

export function createFirstRunStore({
  storage,
  now = () => new Date(),
  watchOtherTabs = typeof window !== 'undefined',
  preferences,
}: {
  storage?: Pick<Storage, 'getItem' | 'setItem'>
  now?: () => Date
  /** Follow the `storage` event of other tabs (default in a browser). */
  watchOtherTabs?: boolean
  /**
   * Where `startup.openLast` lives: the browser's preferences, or with a `storage` given (tests)
   * a store on that storage. Made before the first read, so the move from the old field runs first.
   */
  preferences?: PreferenceStore
} = {}): FirstRunStore {
  const prefs = preferences ?? (storage ? createPreferenceStore({ storage }) : preferenceStore())
  const saved = storage ?? browserStorage()
  /** The stored `openLastAtStartup`, written back unchanged (the old key stays for one release). */
  let legacyOpenLast = false
  const read = (): FirstRunState => {
    const stored = readJson(saved, FIRST_RUN_KEY, parseFirstRun, () => EMPTY_FIRST_RUN)
    legacyOpenLast = stored.openLastAtStartup
    return withPreference(stored)
  }
  const withPreference = (next: FirstRunState): FirstRunState => {
    const openLast = prefs.get('startup.openLast')
    return next.openLastAtStartup === openLast ? next : { ...next, openLastAtStartup: openLast }
  }
  let state = read()
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of [...listeners]) listener()
  }
  const write = (next: FirstRunState) => {
    state = next
    writeJson(saved, FIRST_RUN_KEY, { ...next, openLastAtStartup: legacyOpenLast })
    notify()
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key !== FIRST_RUN_KEY && event.key !== null) return
    state = read()
    notify()
  }
  /** The preference changed (here, another tab or, signed in, another device). */
  const onPreferences = () => {
    const next = withPreference(state)
    if (next === state) return
    state = next
    notify()
  }
  let stopPreferences: (() => void) | null = null
  return {
    current: () => state,
    subscribe(listener) {
      if (listeners.size === 0) {
        if (watchOtherTabs) window.addEventListener('storage', onStorage)
        stopPreferences = prefs.subscribe(onPreferences)
        onPreferences()
      }
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (listeners.size > 0) return
        if (watchOtherTabs) window.removeEventListener('storage', onStorage)
        stopPreferences?.()
        stopPreferences = null
      }
    },
    finish: () => write({ ...state, finishedAt: now().toISOString(), skippedAt: null }),
    skip() {
      if (state.finishedAt) return
      write({ ...state, skippedAt: now().toISOString() })
    },
    setMode(mode) {
      if (state.mode !== mode) write({ ...state, mode })
    },
    setSoftware(answer) {
      const preset = presetForSoftware(answer)
      if (preset) applyPreset(preset, prefs)
      if (state.software !== answer) write({ ...state, software: answer })
    },
    dismissCloudReminder() {
      if (!state.cloudReminderDismissedAt)
        write({ ...state, cloudReminderDismissedAt: now().toISOString() })
    },
    mark(moment) {
      if (!state[moment]) write({ ...state, [moment]: now().toISOString() })
    },
    setOpenLastAtStartup(on) {
      if (state.openLastAtStartup === on) return
      prefs.set('startup.openLast', on)
      onPreferences()
    },
  }
}

let shared: FirstRunStore | null = null

/** The page's one store (the home screen, the wizard and Account settings share it). */
export function firstRunStore(): FirstRunStore {
  shared ??= createFirstRunStore()
  return shared
}

// ── Requests to open the wizard ──────────────────────────────────────────────

/** An open request: the page to start on (absent: the first of its pages). */
export interface FirstRunRequest {
  page?: FirstRunPage
}

let pending: FirstRunRequest | null = null
const requestListeners = new Set<(request: FirstRunRequest) => void>()

/**
 * Opens the first-run wizard (Help › Set up Auxx…, the first visit's Sign in, the cloud reminder's Turn on… on `account`). Kept until a host takes it when none listens
 * yet (the host mounts with the router).
 */
export function requestFirstRun(request: FirstRunRequest = {}): void {
  if (requestListeners.size === 0) pending = request
  for (const listener of [...requestListeners]) listener(request)
}

/** Calls `listener` on each request, the one waiting first; returns the unsubscribe. */
export function onFirstRunRequest(listener: (request: FirstRunRequest) => void): () => void {
  requestListeners.add(listener)
  if (pending) {
    const waiting = pending
    pending = null
    listener(waiting)
  }
  return () => {
    requestListeners.delete(listener)
  }
}
