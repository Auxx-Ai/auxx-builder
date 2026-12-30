/**
 * When a task shows: only once it has run `ACTIVITY_SHOW_DELAY_MS`, so quick work never flickers,
 * and, once shown, for at least `ACTIVITY_MIN_SHOWN_MS`, so a task that ends just after it appeared
 * does not blink. A shown task that ended stays in `shown` in its ended state until its time is up.
 *
 * The presenter follows the store a timer tick later, never inside the store's change: a source may
 * report while React renders. While tasks tick it follows at most once per
 * `ACTIVITY_NOTIFY_INTERVAL_MS`: every notification can render the surfaces, and a burst of progress
 * reports must not turn into a burst of renders (a 4.1 s frame was traced to this timer, UR).
 */
import type { ActivitySnapshot, ActivityStore, ActivityTask } from './activity-store'

export const ACTIVITY_SHOW_DELAY_MS = 400
export const ACTIVITY_MIN_SHOWN_MS = 300
/** The shortest time between two notifications caused by store changes (show and hide times are kept exactly). */
export const ACTIVITY_NOTIFY_INTERVAL_MS = 100

/** The clock and timers the presenter uses; tests pass fake ones. */
export interface ActivityTimers {
  now(): number
  setTimeout(callback: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

export const defaultActivityTimers: ActivityTimers = {
  now: () => performance.now(),
  setTimeout: (callback, ms) => setTimeout(callback, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

export interface ActivityView {
  /** Tasks the surfaces show: running past the delay, or ended within their minimum time. Oldest first. */
  readonly shown: readonly ActivityTask[]
  /** The store's running tasks (no delay): `aria-busy`, the task list. */
  readonly running: readonly ActivityTask[]
  /** The store's ended tasks, newest first. */
  readonly recent: readonly ActivityTask[]
}

export interface ActivityPresenter {
  /** The same object until something changes. */
  snapshot(): ActivityView
  subscribe(listener: () => void): () => void
  /** Stops following the store and its timers. */
  dispose(): void
}

const EMPTY_VIEW: ActivityView = Object.freeze({ shown: [], running: [], recent: [] })

const sameList = (a: readonly ActivityTask[], b: readonly ActivityTask[]) =>
  a.length === b.length && a.every((task, index) => task === b[index])

/**
 * The shown tasks at `now`. `shownAt` holds when each shown task appeared and is updated in place:
 * running tasks past the delay join it, ended ones past their minimum leave it.
 */
export function shownActivities(
  store: ActivitySnapshot,
  shownAt: Map<number, number>,
  last: Map<number, ActivityTask>,
  now: number,
): { shown: ActivityTask[]; wake: number | null } {
  const shown: ActivityTask[] = []
  let wake: number | null = null
  const later = (at: number) => {
    wake = wake === null ? at : Math.min(wake, at)
  }
  const runningIds = new Set<number>()
  for (const task of store.running) {
    runningIds.add(task.id)
    const due = task.startedAt + ACTIVITY_SHOW_DELAY_MS
    if (!shownAt.has(task.id)) {
      if (now < due) {
        later(due)
        continue
      }
      shownAt.set(task.id, now)
    }
    last.set(task.id, task)
    shown.push(task)
  }
  for (const [id, at] of [...shownAt]) {
    if (runningIds.has(id)) continue
    const until = at + ACTIVITY_MIN_SHOWN_MS
    if (now >= until) {
      shownAt.delete(id)
      last.delete(id)
      continue
    }
    const ended = store.recent.find((task) => task.id === id) ?? last.get(id)
    if (!ended) continue
    last.set(id, ended)
    shown.push(ended)
    later(until)
  }
  shown.sort((a, b) => a.startedAt - b.startedAt || a.id - b.id)
  return { shown, wake }
}

/** A presenter over `store` on `timers`. */
export function createActivityPresenter(
  store: ActivityStore,
  timers: ActivityTimers = defaultActivityTimers,
): ActivityPresenter {
  const shownAt = new Map<number, number>()
  const last = new Map<number, ActivityTask>()
  const listeners = new Set<() => void>()
  let view = EMPTY_VIEW
  let timer: unknown
  let wakeAt: number | null = null
  let queued: unknown
  let notifiedAt = Number.NEGATIVE_INFINITY
  let unsubscribe: (() => void) | null = null

  const recompute = () => {
    const source = store.snapshot()
    const { shown, wake } = shownActivities(source, shownAt, last, timers.now())
    if (wake !== wakeAt) {
      if (wakeAt !== null) timers.clearTimeout(timer)
      wakeAt = wake
      if (wake !== null)
        timer = timers.setTimeout(
          () => {
            wakeAt = null
            recompute()
          },
          Math.max(0, wake - timers.now()),
        )
    }
    const next: ActivityView = {
      shown: sameList(shown, view.shown) ? view.shown : shown,
      running: source.running,
      recent: source.recent,
    }
    if (next.shown === view.shown && next.running === view.running && next.recent === view.recent)
      return
    view = next
    notifiedAt = timers.now()
    for (const listener of [...listeners]) listener()
  }
  // The first change after a quiet spell follows a tick later; changes while tasks tick wait for the
  // interval since the last notification, all of them in one recompute.
  const soon = () => {
    if (queued !== undefined) return
    const delay = Math.max(0, notifiedAt + ACTIVITY_NOTIFY_INTERVAL_MS - timers.now())
    queued = timers.setTimeout(() => {
      queued = undefined
      recompute()
    }, delay)
  }
  const start = () => {
    unsubscribe = store.subscribe(soon)
    recompute()
    // Catching up on first subscription is no tick: the next change still follows a tick later.
    notifiedAt = Number.NEGATIVE_INFINITY
  }
  const stop = () => {
    unsubscribe?.()
    unsubscribe = null
    if (wakeAt !== null) timers.clearTimeout(timer)
    if (queued !== undefined) timers.clearTimeout(queued)
    wakeAt = null
    queued = undefined
  }
  return {
    snapshot: () => view,
    subscribe(listener) {
      listeners.add(listener)
      if (!unsubscribe) start()
      return () => {
        listeners.delete(listener)
        if (!listeners.size) stop()
      }
    },
    dispose() {
      listeners.clear()
      stop()
    },
  }
}
