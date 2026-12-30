/**
 * One main-thread scheduler: deferred main-thread work runs in short slices with one budget, and
 * input always runs before the next slice. Plain TypeScript, no React.
 *
 * CONTRACT (written by the coordinator before package UR-2b implemented it): the exported names and
 * signatures below are fixed. `createMainThreadScheduler` builds an instance with an injected
 * clock, yield and input probe; the exported functions use one default instance
 * (`mainThreadScheduler`), which reads the renderer's frame deadline (`frame-deadline.ts`).
 */
import { mainWindow } from '../app-windows/registry'
import { frameDeadline, shaderPollPending } from './frame-deadline'

/** `visible`: work for what a live view shows. `background`: warming, off-screen, idle work. */
export type SchedulePriority = 'visible' | 'background'

export interface ScheduleOptions {
  priority?: SchedulePriority
  /** Aborting drops the job if it has not run (its promise rejects with an `AbortError`). */
  signal?: AbortSignal
}

/** Main-thread work one slice may run before yielding, in milliseconds. */
export const SLICE_BUDGET_MS = 6

/**
 * Runs `run` in a later slice, after any waiting input, and resolves with its result. Many tasks run
 * in one slice while it has budget left; one task is never split (keep each task small: one roof's
 * solid, one batch of records). `visible` tasks run before `background` ones, first in, first out
 * within a priority.
 */
export function scheduleTask<T>(run: () => T, options?: ScheduleOptions): Promise<T> {
  return defaultScheduler.scheduleTask(run, options)
}

/**
 * Runs `step` repeatedly in slices until it returns false (no more work); resolves then. For long
 * loops that keep their own cursor: each call does a small unit and returns whether more remains.
 */
export function scheduleSteps(step: () => boolean, options?: ScheduleOptions): Promise<void> {
  return defaultScheduler.scheduleSteps(step, options)
}

/** Milliseconds left in the current slice (0 outside a slice). */
export function sliceTimeLeft(): number {
  return defaultScheduler.sliceTimeLeft()
}

/** Tasks waiting, per priority (tests, the dev readout). */
export function pendingTasks(): { visible: number; background: number } {
  return defaultScheduler.pendingTasks()
}

export interface MainThreadSchedulerOptions {
  /** The clock (`performance.now()`). */
  now?: () => number
  /** Resolves in a later task: `scheduler.yield()`, else a `MessageChannel` message, else a timeout. */
  yieldTask?: () => Promise<void>
  /** Whether input waits (`navigator.scheduling.isInputPending`, Chromium only; else never). */
  inputPending?: () => boolean
  /** Work one slice may run (`SLICE_BUDGET_MS`). */
  budgetMs?: number
  /**
   * The time of the next animation frame the renderer asked for, on the `now` clock, or undefined
   * when none is asked for (`UR-2` item 7). No slice starts with less than the budget before it.
   */
  frameDeadline?: () => number | undefined
}

export interface MainThreadScheduler {
  scheduleTask<T>(run: () => T, options?: ScheduleOptions): Promise<T>
  scheduleSteps(step: () => boolean, options?: ScheduleOptions): Promise<void>
  sliceTimeLeft(): number
  pendingTasks(): { visible: number; background: number }
}

interface Job {
  /** Runs one unit of the job; true when more remains. Settles the job when it is done or throws. */
  run: () => boolean
}

/**
 * A scheduler with its own queues and drain loop. The exported functions use one default instance;
 * tests and later packages make their own with an injected clock, yield and input probe.
 */
export function createMainThreadScheduler(
  options: MainThreadSchedulerOptions = {},
): MainThreadScheduler {
  const now = options.now ?? (() => performance.now())
  const yieldTask = options.yieldTask ?? yieldToEventLoop
  const inputPending = options.inputPending ?? browserInputPending
  const budget = options.budgetMs ?? SLICE_BUDGET_MS
  const frameDeadline = options.frameDeadline
  const queues: Record<SchedulePriority, Job[]> = { visible: [], background: [] }
  let draining = false
  let sliceStart: number | undefined

  const head = (): Job | undefined => queues.visible[0] ?? queues.background[0]
  const remove = (job: Job) => {
    for (const queue of [queues.visible, queues.background]) {
      const index = queue.indexOf(job)
      if (index >= 0) {
        queue.splice(index, 1)
        return
      }
    }
  }

  /** Time to the renderer's next frame, or Infinity when it asked for none. */
  const timeToFrame = (time: number): number => {
    const deadline = frameDeadline?.()
    return deadline === undefined ? Infinity : deadline - time
  }

  const runSlice = () => {
    sliceStart = now()
    try {
      for (let job = head(); job; job = head()) {
        if (!job.run()) remove(job)
        const time = now()
        if (time - sliceStart >= budget || timeToFrame(time) <= 0 || inputPending()) break
      }
    } finally {
      sliceStart = undefined
    }
  }

  const drain = async () => {
    try {
      let waitedForFrame = false
      while (head()) {
        // Every slice starts in a later task, so waiting input runs first.
        await yieldTask()
        const remaining = timeToFrame(now())
        if (remaining < budget && !waitedForFrame) {
          waitedForFrame = true
          // Wait for the approaching frame to paint instead of busy-spinning `scheduler.yield()`.
          if (options.yieldTask === undefined) await waitUntilFrame(remaining)
          continue
        }
        waitedForFrame = false
        runSlice()
      }
    } finally {
      draining = false
    }
  }

  const enqueue = <T>(
    unit: (resolve: (value: T) => void) => boolean,
    scheduleOptions: ScheduleOptions | undefined,
  ): Promise<T> =>
    new Promise<T>((resolve, reject) => {
      const signal = scheduleOptions?.signal
      if (signal?.aborted) {
        reject(abortError())
        return
      }
      let settled = false
      const onAbort = () => {
        remove(job)
        finish(() => reject(abortError()))
      }
      const finish = (settle: () => void) => {
        if (settled) return
        settled = true
        signal?.removeEventListener('abort', onAbort)
        settle()
      }
      const job: Job = {
        run: () => {
          if (settled) return false
          try {
            return unit((value) => finish(() => resolve(value)))
          } catch (error) {
            finish(() => reject(error))
            return false
          }
        },
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      queues[scheduleOptions?.priority ?? 'visible'].push(job)
      if (!draining) {
        draining = true
        void drain()
      }
    })

  return {
    scheduleTask: (run, scheduleOptions) =>
      enqueue((resolve) => {
        resolve(run())
        return false
      }, scheduleOptions),
    scheduleSteps: (step, scheduleOptions) =>
      enqueue<void>((resolve) => {
        if (step()) return true
        resolve()
        return false
      }, scheduleOptions),
    sliceTimeLeft: () => {
      if (sliceStart === undefined) return 0
      const time = now()
      return Math.max(0, Math.min(budget - (time - sliceStart), timeToFrame(time)))
    },
    pendingTasks: () => ({ visible: queues.visible.length, background: queues.background.length }),
  }
}

function abortError(): Error {
  if (typeof DOMException === 'function')
    return new DOMException('The task was aborted.', 'AbortError')
  const error = new Error('The task was aborted.')
  error.name = 'AbortError'
  return error
}

function browserInputPending(): boolean {
  const scheduling = (
    globalThis as {
      navigator?: {
        scheduling?: { isInputPending?: (options?: { includeContinuous?: boolean }) => boolean }
      }
    }
  ).navigator?.scheduling
  return scheduling?.isInputPending?.({ includeContinuous: true }) ?? false
}

/**
 * Waits for the approaching animation frame to finish painting before resuming `drain`, so a
 * tight frame deadline never busy-spins on `scheduler.yield()` or `MessageChannel`. Falls back to
 * a timer when `requestAnimationFrame` is unavailable or throttled in a background tab.
 */
function waitUntilFrame(remainingMs: number): Promise<void> {
  const delay = Math.max(1, Math.ceil(remainingMs))
  // The main window's frames (the scheduler runs only there; tile windows paint in the same loop).
  const win = mainWindow()
  if (typeof win?.requestAnimationFrame === 'function') {
    return new Promise((resolve) => {
      let done = false
      const finish = () => {
        if (done) return
        done = true
        clearTimeout(fallback)
        setTimeout(resolve, 0)
      }
      const fallback = setTimeout(finish, Math.max(delay, 50))
      win.requestAnimationFrame(finish)
    })
  }
  return new Promise((resolve) => setTimeout(resolve, delay))
}

/** Resolves in a later task: `scheduler.yield` where there is one, else a message, else a timeout. */
function yieldToEventLoop(): Promise<void> {
  // A chain of boosted scheduler.yield continuations can outrun the shader readiness timer across
  // dozens of slices. While a canvas waits, put the next slice on the timer queue too. Keep the
  // ordinary slice budget.
  if (shaderPollPending()) return new Promise((resolve) => setTimeout(resolve, 0))
  const scheduler = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler
  if (typeof scheduler?.yield === 'function') return scheduler.yield()
  if (typeof MessageChannel !== 'undefined')
    return new Promise((resolve) => {
      const channel = new MessageChannel()
      channel.port1.onmessage = () => {
        channel.port1.close()
        resolve()
      }
      channel.port2.postMessage(null)
    })
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/**
 * The instance behind the exported functions, for modules that take a `MainThreadScheduler` (and
 * an injected one in tests). Its frame deadline is the scene render loop's (`UR-2` item 7).
 */
export const mainThreadScheduler: MainThreadScheduler = createMainThreadScheduler({ frameDeadline })

const defaultScheduler = mainThreadScheduler
