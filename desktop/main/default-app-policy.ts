/**
 * The default PDF app's rules, free of Electron so they are unit tested: the card's saved state on
 * this computer, when the card may show, and Windows' Settings pages and registry answers.
 * `default-app.ts` does the asking.
 */
import type {
  DefaultPdfAppAnswer,
  DefaultPdfAppSettingsPage,
} from '../../src/platform/default-pdf-app.ts'

/** Given to the preload when the platform can have a default PDF app (macOS and Windows). */
export const DEFAULT_APP_ARGUMENT = '--auxx-default-pdf-app=1'

/** IPC channels between the preload and `default-app.ts`. */
export const DEFAULT_APP_CHANNELS = Object.freeze({
  /** invoke → `DefaultPdfAppStatus` */
  status: 'auxx:default-app:status',
  /** invoke → `MakeDefaultPdfAppResult` */
  makeDefault: 'auxx:default-app:make-default',
  /** invoke with a `DefaultPdfAppAnswer` → `DefaultPdfAppStatus` */
  answer: 'auxx:default-app:answer',
})

/** Not now asks again no sooner than this (Q2). */
export const ASK_AGAIN_AFTER_DAYS = 14
const DAY_MS = 24 * 60 * 60 * 1000

/** The installer's ProgId for `.pdf` (`desktop/build/installer.nsh`). */
export const WINDOWS_PDF_PROGID = 'AuxxBuilder.pdf'
/** The installer's `RegisteredApplications` name, which Settings' app page is opened by. */
export const WINDOWS_REGISTERED_NAME = 'Auxx Builder'
/** Windows 11's first build: Settings opens an app's own Default apps page from there on. */
const WINDOWS_11_BUILD = 22000

/** The card's state, saved in `default-app.json` in the app's data folder (DP7). */
export interface DefaultAppState {
  /** Don't ask again, or the Preferences switch off. */
  readonly never: boolean
  /** When Not now was last answered (milliseconds), or null. */
  readonly notNowAt: number | null
}

export const INITIAL_DEFAULT_APP_STATE: DefaultAppState = Object.freeze({
  never: false,
  notNowAt: null,
})

/** The saved state; the initial one when missing or unreadable. */
export function parseDefaultAppState(raw: string | null): DefaultAppState {
  if (!raw) return INITIAL_DEFAULT_APP_STATE
  try {
    const value = JSON.parse(raw) as Record<string, unknown> | null
    if (!value || typeof value !== 'object') return INITIAL_DEFAULT_APP_STATE
    return {
      never: value.never === true,
      notNowAt:
        typeof value.notNowAt === 'number' && Number.isFinite(value.notNowAt)
          ? value.notNowAt
          : null,
    }
  } catch {
    return INITIAL_DEFAULT_APP_STATE
  }
}

/** The state after `answer` at `now`; `shown` changes nothing saved (it is per app session). */
export function applyDefaultAppAnswer(
  state: DefaultAppState,
  answer: DefaultPdfAppAnswer,
  now: number,
): DefaultAppState {
  switch (answer) {
    case 'not-now':
      return { ...state, notNowAt: now }
    case 'never':
      return { ...state, never: true }
    case 'ask':
      return { never: false, notNowAt: null }
    case 'shown':
      return state
  }
}

/** DP3: the card may show when all of these hold. */
export function shouldAskDefaultApp(input: {
  state: DefaultAppState
  isDefault: boolean
  canChange: boolean
  askedThisSession: boolean
  now: number
}): boolean {
  const { state, now } = input
  if (input.isDefault || !input.canChange || input.askedThisSession || state.never) return false
  return state.notNowAt === null || now - state.notNowAt >= ASK_AGAIN_AFTER_DAYS * DAY_MS
}

/** Which Settings page Windows can open, from `os.release()` ("10.0.22631"). */
export function windowsSettingsPage(release: string): Exclude<DefaultPdfAppSettingsPage, 'none'> {
  const build = Number(release.split('.')[2])
  return Number.isFinite(build) && build >= WINDOWS_11_BUILD ? 'app' : 'general'
}

export function windowsSettingsUrl(page: 'app' | 'general'): string {
  return page === 'app'
    ? `ms-settings:defaultapps?registeredAppUser=${encodeURIComponent(WINDOWS_REGISTERED_NAME)}`
    : 'ms-settings:defaultapps'
}

/** A value from `reg query … /v <name>` output (" ProgId REG_SZ AcroExch.Document.DC"). */
export function regQueryValue(stdout: string, name: string): string | null {
  for (const line of stdout.split(/\r?\n/)) {
    const match = /^\s+(.+?)\s{2,}REG_\w+\s{2,}(.*)$/.exec(line)
    if (match && match[1]!.toLowerCase() === name.toLowerCase()) return match[2]!.trim() || null
  }
  return null
}

/**
 * The macOS helper's answer to `get` (`desktop/default-app-helper/main.swift`): the default app's
 * path, name and bundle id, one per line; null when none.
 */
export function parseMacDefaultApp(
  stdout: string,
): { path: string; name: string; bundleId: string } | null {
  const [path, name, bundleId] = stdout.split('\n').map((line) => line.trim())
  return path ? { path, name: name || path, bundleId: bundleId ?? '' } : null
}
