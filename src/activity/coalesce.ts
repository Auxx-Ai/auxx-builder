/**
 * Cheap reporting for sources whose progress moves fast: a handle whose updates reach the store at
 * most once per frame, and a burst for queue-like work (the family worker's evaluations) that is
 * one task while anything is pending.
 */
import {
  type ActivityHandle,
  type ActivityProgress,
  type ActivityStart,
  type ActivityStore,
  activities,
} from './activity-store'

/** Runs `callback` once, soon (the next frame in a page); tests pass their own. */
export type FrameScheduler = (callback: () => void) => void

/**
 * A frame's worth of timeout. Not an animation frame: the main window's frames stop while it is
 * hidden behind a tile window (tile windows plan), and progress need not be in step with drawing.
 */
export const nextFrame: FrameScheduler = (callback) => {
  setTimeout(callback, 16)
}

type Update = ActivityProgress & { detail?: string }

/**
 * `handle` with its updates merged and passed on once per `schedule` tick. Ending the task drops an
 * update not passed on yet (the ended task keeps the last one the store saw).
 */
export function coalescedHandle(
  handle: ActivityHandle,
  schedule: FrameScheduler = nextFrame,
): ActivityHandle {
  let queued: Update | null = null
  let ended = false
  const flush = () => {
    const update = queued
    queued = null
    if (update && !ended) handle.update(update)
  }
  const end = (fn: () => void) => {
    if (ended) return
    ended = true
    queued = null
    fn()
  }
  return {
    id: handle.id,
    update(progress) {
      if (ended) return
      const first = !queued
      queued = { ...queued, ...progress }
      if (first) schedule(flush)
    },
    done: (action) => end(() => handle.done(action)),
    fail: (message) => end(() => handle.fail(message)),
    canceled: () => end(() => handle.canceled()),
  }
}

/** Starts `task` in `store` with coalesced updates. */
export function startCoalesced(
  task: ActivityStart,
  options: { store?: ActivityStore; schedule?: FrameScheduler } = {},
): ActivityHandle {
  return coalescedHandle((options.store ?? activities).start(task), options.schedule)
}

export interface ActivityBurst {
  /**
   * The number of items pending now. A rise adds to the burst's total, a fall to its done; the
   * task starts with the first pending item and ends when none is left.
   */
  pending(count: number): void
}

/** One task over a burst of queued items: `done` of `total` since the queue was last empty. */
export function createActivityBurst(
  task: Omit<ActivityStart, 'done' | 'total'>,
  options: { store?: ActivityStore; schedule?: FrameScheduler } = {},
): ActivityBurst {
  let handle: ActivityHandle | null = null
  let total = 0
  let last = 0
  return {
    pending(count) {
      if (count === last) return
      if (count > last) total += count - last
      last = count
      if (count <= 0) {
        handle?.done()
        handle = null
        total = 0
        last = 0
        return
      }
      const progress = { done: total - count, total }
      if (handle) handle.update(progress)
      else handle = startCoalesced({ ...task, ...progress }, options)
    },
  }
}

/** Whether `error` is a cancel (an `AbortError`), not a failure. */
export function isAbortError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'AbortError'
  )
}

/** A failure's message for the task list. */
export function activityErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return typeof error === 'string' && error ? error : String(error)
}
