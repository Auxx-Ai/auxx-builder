/**
 * The periodic file write (desktop app plan, owner decision 2 and D5): every N minutes the app
 * asks the renderer to write each document whose working copy changed since its file was last
 * written. N is a user setting: 1, 2, 5 (the default), 10 or 15 minutes, or Off (Save and close
 * only).
 */

/** The interval choices in minutes; null is Off. */
export const WRITE_INTERVAL_CHOICES: readonly (number | null)[] = [1, 2, 5, 10, 15, null]
export const DEFAULT_WRITE_INTERVAL_MINUTES = 5

/** A stored or requested interval as one of the choices; anything else is the default. */
export function normalizeWriteInterval(value: unknown): number | null {
  return WRITE_INTERVAL_CHOICES.includes(value as number | null)
    ? (value as number | null)
    : DEFAULT_WRITE_INTERVAL_MINUTES
}

/** The timers the scheduler runs on: the global ones, or a test's. */
export interface IntervalTimers {
  setInterval(callback: () => void, ms: number): unknown
  clearInterval(handle: unknown): void
}
const globalTimers: IntervalTimers = {
  setInterval: (callback, ms) => setInterval(callback, ms),
  clearInterval: (handle) => clearInterval(handle as ReturnType<typeof setInterval>),
}

/**
 * Calls `tick` every `minutes` (none while Off). Changing the interval starts the count again;
 * a tick that is still running when the next one is due is not doubled (the next one is skipped).
 */
export class FileWriteScheduler {
  private handle: unknown = null
  private running = false
  private current: number | null = null
  private readonly tick: () => Promise<void> | void
  private readonly timers: IntervalTimers
  constructor(tick: () => Promise<void> | void, timers: IntervalTimers = globalTimers) {
    this.tick = tick
    this.timers = timers
  }

  get minutes(): number | null {
    return this.current
  }

  /** Starts, restarts or stops (`null`) the periodic write. */
  setInterval(minutes: number | null): void {
    const next = normalizeWriteInterval(minutes)
    if (this.handle !== null) this.timers.clearInterval(this.handle)
    this.handle = null
    this.current = next
    if (next === null) return
    this.handle = this.timers.setInterval(() => void this.run(), next * 60_000)
  }

  stop(): void {
    if (this.handle !== null) this.timers.clearInterval(this.handle)
    this.handle = null
  }

  private async run(): Promise<void> {
    if (this.running) return
    this.running = true
    try {
      await this.tick()
    } catch {
      /* the renderer reports failed writes; the next tick tries again */
    } finally {
      this.running = false
    }
  }
}
