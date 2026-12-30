/**
 * The self-update's rules (desktop app plan), apart from Electron so they can be tested with `node
 * --test`: when the updater runs at all, when it checks, how electron-updater's events become the
 * renderer's `UpdateStatus`, and whether Restart to update may restart. `updater.ts` wires them to
 * electron-updater; the preload imports only the channel names.
 */
import type { RestartToUpdateResult, UpdateStatus } from '../../src/platform/update-status.ts'

/** The argument the main process passes to the preload when updates are on (`additionalArguments`). */
export const UPDATES_ARGUMENT = '--auxx-updates=1'

/** IPC channels between the preload and `updater.ts`. */
export const UPDATE_CHANNELS = Object.freeze({
  /** invoke → `UpdateStatus` */
  status: 'auxx:update:status',
  /** main → renderer, with an `UpdateStatus` */
  changed: 'auxx:update:changed',
  /** invoke → `RestartToUpdateResult` */
  restart: 'auxx:update:restart',
})

/** The first check waits for the app to settle; then one check every few hours. */
export const FIRST_CHECK_DELAY_MS = 15_000
export const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000

/** Set to `1` to turn updates off in a packaged app (a managed machine, a test of a build). */
export const DISABLE_UPDATES_ENV = 'AUXX_DISABLE_AUTO_UPDATE'

export interface UpdaterContext {
  /** `app.isPackaged`: false under `pnpm start:desktop` and `pnpm dev:desktop`. */
  isPackaged: boolean
  platform: NodeJS.Platform
  env: Readonly<Record<string, string | undefined>>
}

/** Updates run only in a packaged macOS or Windows app, unless turned off by the environment. */
export function updaterEnabled({ isPackaged, platform, env }: UpdaterContext): boolean {
  if (!isPackaged) return false
  if (platform !== 'darwin' && platform !== 'win32') return false
  return env[DISABLE_UPDATES_ENV] !== '1'
}

/** A check starts only when none is running and no update waits for its restart. */
export function shouldCheck(status: UpdateStatus): boolean {
  return status.state === 'idle' || status.state === 'error'
}

/** What electron-updater reports, reduced to what the status needs. */
export type UpdaterEvent =
  | { type: 'checking-for-update' }
  | { type: 'update-available'; version: string }
  | { type: 'update-not-available' }
  | { type: 'download-progress'; percent: number }
  | { type: 'update-downloaded'; version: string }
  | { type: 'error'; message: string }

export function reduceUpdateStatus(status: UpdateStatus, event: UpdaterEvent): UpdateStatus {
  // A downloaded update stays ready: a later failed or empty check does not take it back.
  if (status.state === 'ready' && event.type !== 'update-downloaded') return status
  switch (event.type) {
    case 'checking-for-update':
      return { state: 'checking' }
    case 'update-available':
      return { state: 'downloading', version: event.version, percent: 0 }
    case 'update-not-available':
      return { state: 'idle' }
    case 'download-progress': {
      const version = status.state === 'downloading' ? status.version : ''
      const percent = Math.max(0, Math.min(100, Number.isFinite(event.percent) ? event.percent : 0))
      return { state: 'downloading', version, percent }
    }
    case 'update-downloaded':
      return { state: 'ready', version: event.version }
    case 'error':
      return { state: 'error', message: event.message }
  }
}

/**
 * Restart to update: only a downloaded update, and never while a file has unwritten changes (the
 * user writes them, or closes the file, and asks again).
 */
export function decideRestart(
  status: UpdateStatus,
  unwrittenChanges: boolean,
): RestartToUpdateResult {
  if (status.state !== 'ready') return { restarting: false, reason: 'not-ready' }
  if (unwrittenChanges) return { restarting: false, reason: 'unwritten-changes' }
  return { restarting: true }
}

export interface Timers {
  setTimeout(callback: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

/**
 * Runs `check` once after `FIRST_CHECK_DELAY_MS`, then every `CHECK_INTERVAL_MS` after the previous
 * check settled (a slow check never overlaps the next). Returns the stop function.
 */
export function scheduleChecks(
  check: () => Promise<void>,
  timers: Timers = globalThis as unknown as Timers,
  firstDelayMs = FIRST_CHECK_DELAY_MS,
  intervalMs = CHECK_INTERVAL_MS,
): () => void {
  let stopped = false
  let handle: unknown
  const run = (delay: number): void => {
    handle = timers.setTimeout(() => {
      void check()
        .catch(() => {})
        .finally(() => {
          if (!stopped) run(intervalMs)
        })
    }, delay)
  }
  run(firstDelayMs)
  return () => {
    stopped = true
    timers.clearTimeout(handle)
  }
}
