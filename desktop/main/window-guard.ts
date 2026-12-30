/**
 * Guards against windows opening in a loop, free of Electron so `window-guard.test.ts` runs it with
 * `node --test`.
 *
 * - **Burst guard** (`createWindowOpenGuard`): a document window the person did not ask for this
 *   moment (restored at launch, opened for an agent or a renderer's route, a file from the system
 *   or a second launch) is refused once `BURST_LIMIT` such windows were made within `BURST_MS`;
 *   the refusal is logged. Windows the person asks for (New window, a menu, a Dock or tray entry)
 *   are never refused, but count.
 * - **Window cap for tests** (`AUXX_DESKTOP_MAX_WINDOWS`, `windowCapFromEnv`): more app windows
 *   alive than the cap ends the app loudly (`overWindowCap`), so a loop in a test can never fill
 *   the screen. Unset: no cap.
 * - **Quiet windows for tests** (`AUXX_DESKTOP_QUIET_WINDOWS=1`, `quietWindowsFromEnv`): windows
 *   are made hidden and never shown or focused (`window-presence.ts`).
 */

/** Who asked for a new document window. */
export type WindowOpenTrigger =
  /** The person, this moment: New window, a menu, the Dock, the tray, a click in the app. */
  | 'user'
  /** A file or request from the system: Finder, Open With, a second launch, the command line. */
  | 'system'
  /** The windows of the last session, reopened at launch. */
  | 'restore'
  /** A renderer's request: a route's guard, an agent's open, Open in new window. */
  | 'renderer'

/** Adjustable policy: at most this many windows from triggers other than `user`… */
export const BURST_LIMIT = 12
/** …within this long. */
export const BURST_MS = 10_000

export interface WindowOpenGuard {
  /** Whether a new window for `trigger` may be made now; a refusal is logged by the caller. */
  allow(trigger: WindowOpenTrigger): boolean
}

export function createWindowOpenGuard(
  options: { limit?: number; windowMs?: number; now?: () => number } = {},
): WindowOpenGuard {
  const limit = options.limit ?? BURST_LIMIT
  const windowMs = options.windowMs ?? BURST_MS
  const now = options.now ?? Date.now
  /** When the recent windows were made (every trigger). */
  let made: number[] = []
  return {
    allow(trigger) {
      const at = now()
      made = made.filter((time) => at - time < windowMs)
      if (trigger !== 'user' && made.length >= limit) return false
      made.push(at)
      return true
    },
  }
}

const positiveInteger = (value: string | undefined): number | undefined => {
  if (!value) return undefined
  const number = Number(value)
  return Number.isInteger(number) && number > 0 ? number : undefined
}

/** The test cap of app windows alive (`AUXX_DESKTOP_MAX_WINDOWS`), or undefined: none. */
export const windowCapFromEnv = (env: Record<string, string | undefined>): number | undefined =>
  positiveInteger(env.AUXX_DESKTOP_MAX_WINDOWS)

/** Whether `alive` app windows are more than the cap allows. */
export const overWindowCap = (alive: number, cap: number | undefined): boolean =>
  cap !== undefined && alive > cap

/** Quiet test windows (`AUXX_DESKTOP_QUIET_WINDOWS=1`): hidden, never shown or focused. */
export const quietWindowsFromEnv = (env: Record<string, string | undefined>): boolean =>
  env.AUXX_DESKTOP_QUIET_WINDOWS === '1'
