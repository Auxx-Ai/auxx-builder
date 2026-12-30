/**
 * A fake `RecorderEnv` for the recorder's tests: a manual clock, timers and animation frames that run
 * only when the test advances them.
 */
import type { RecorderEnv } from './recorder'
import type { LagSnapshot, SessionSummary, TelemetryStore } from './types'

interface Timer {
  id: number
  due: number
  every: number | null
  callback: () => void
}

export interface FakeEnv extends RecorderEnv {
  /** Sets the clock without running anything. */
  setNow(time: number): void
  /** Moves the clock forward, running timers that fall due in order. */
  advance(ms: number): void
  /** Runs the animation frames requested so far at the current time (one frame). */
  frame(): void
  pendingFrames(): number
}

export function createFakeEnv({
  timeOrigin = 1_000_000,
  raf = true,
}: {
  timeOrigin?: number
  raf?: boolean
} = {}): FakeEnv {
  let now = 0
  let nextId = 1
  let timers: Timer[] = []
  let frames: ((time: number) => void)[] = []
  const add = (callback: () => void, ms: number, every: number | null) => {
    const timer = { id: nextId++, due: now + ms, every, callback }
    timers.push(timer)
    return timer.id
  }
  const clear = (handle: unknown) => {
    timers = timers.filter((t) => t.id !== handle)
  }
  return {
    now: () => now,
    epochNow: () => timeOrigin + now,
    timeOrigin,
    setTimeout: (callback, ms) => add(callback, ms, null),
    clearTimeout: clear,
    setInterval: (callback, ms) => add(callback, ms, ms),
    clearInterval: clear,
    requestAnimationFrame: raf
      ? (callback) => {
          frames.push(callback)
          return frames.length
        }
      : null,
    measure: null,
    randomId: () => `id-${nextId++}`,
    browser: () => ({ userAgent: 'test', devicePixelRatio: 1 }),
    build: { version: 'test', commit: 'test', mode: 'development' },
    setNow(time) {
      now = time
    },
    advance(ms) {
      const until = now + ms
      for (;;) {
        const next = timers
          .filter((t) => t.due <= until)
          .sort((a, b) => a.due - b.due || a.id - b.id)[0]
        if (!next) break
        now = Math.max(now, next.due)
        if (next.every === null) clear(next.id)
        else next.due += next.every
        next.callback()
      }
      now = until
    },
    frame() {
      const run = frames
      frames = []
      for (const callback of run) callback(now)
    },
    pendingFrames: () => frames.length,
  }
}

/** A store that keeps what it is given, by id, in memory. */
export function createMemoryStore() {
  const snapshots = new Map<string, LagSnapshot>()
  const sessions = new Map<string, SessionSummary>()
  let sessionPuts = 0
  const store: TelemetryStore = {
    putSnapshot: async (snapshot) => {
      snapshots.set(snapshot.id, snapshot)
    },
    listSnapshots: async () => [...snapshots.values()],
    putSession: async (summary) => {
      sessionPuts++
      sessions.set(summary.sessionId, summary)
    },
    listSessions: async () => [...sessions.values()],
    clear: async () => {
      snapshots.clear()
      sessions.clear()
    },
  }
  return { store, snapshots, sessions, sessionPuts: () => sessionPuts }
}
