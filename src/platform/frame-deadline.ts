/**
 * The frame deadline the main-thread scheduler reads (`UR-2` item 7): when the renderer has asked
 * for an animation frame, the time that frame is expected, on the `performance.now()` clock;
 * undefined when no frame is asked for.
 *
 * The renderer tells this module two things: whether a frame is asked for (a probe it installs,
 * `setFramePendingProbe`) and when each of its frames ran (`noteAnimationFrame`, the frame's
 * timestamp). The expected frame is the next display refresh after the last frame that ran, on the
 * refresh interval measured from consecutive frames. This module never requests a frame itself,
 * and with no probe installed (Node tests, workers, a page without a canvas) it reports none.
 * Plain TypeScript, no React, no Three.js.
 */

/** The refresh interval assumed until consecutive frames measure it (60 Hz). */
export const DEFAULT_FRAME_INTERVAL_MS = 1000 / 60

/** Frame gaps outside this range are not refresh intervals (an idle loop, a throttled tab). */
const MIN_INTERVAL_MS = 4
const MAX_INTERVAL_MS = 50

export interface FrameDeadlineSource {
  /** The time of the next frame the renderer asked for, or undefined when it asked for none. */
  deadline(): number | undefined
  /** Records that a frame ran at `time` (its animation frame timestamp). */
  frameRan(time: number): void
  /** The refresh interval in use, in milliseconds. */
  intervalMs(): number
}

export interface FrameDeadlineOptions {
  /** Whether the renderer has asked for a frame that has not run yet. */
  pending: () => boolean
  /** The clock (`performance.now()`). */
  now?: () => number
  /** The interval assumed until measured (`DEFAULT_FRAME_INTERVAL_MS`). */
  intervalMs?: number
}

export function createFrameDeadline(options: FrameDeadlineOptions): FrameDeadlineSource {
  const now = options.now ?? defaultNow
  let interval = options.intervalMs ?? DEFAULT_FRAME_INTERVAL_MS
  let last: number | undefined
  return {
    deadline: () => {
      if (!options.pending()) return undefined
      const time = now()
      if (last === undefined || time < last) return time + interval
      // The next refresh after `time` on the last frame's phase (the frame itself, if it is late).
      return last + Math.max(1, Math.ceil((time - last) / interval)) * interval
    },
    frameRan: (time) => {
      if (last !== undefined) {
        const gap = time - last
        // A gap of about one refresh (not a dropped frame, not an idle pause) moves the estimate;
        // it falls quickly to a faster display and rises slowly with jitter.
        if (gap >= MIN_INTERVAL_MS && gap <= MAX_INTERVAL_MS && gap < interval * 1.5)
          interval = gap < interval ? gap : interval + (gap - interval) * 0.1
      }
      last = time
    },
    intervalMs: () => interval,
  }
}

// A skipped draw may have no outstanding rAF. Count the separate canvases
// still polling, then give the next requested render-loop pass first turn.
let polling = 0
let readyFrame = false

/** Each asynchronous preparation aborts its own signal on every exit, including success. */
export function prioritizeShaderPoll(signal: AbortSignal): void {
  if (signal.aborted) return
  polling++
  signal.addEventListener(
    'abort',
    () => {
      polling--
    },
    { once: true },
  )
}

export function shaderPollPending(): boolean {
  return polling > 0
}

export function prioritizePreparedFrame(): void {
  if (pendingProbe) readyFrame = true
}

let pendingProbe: (() => boolean) | null = null

const defaultSource = createFrameDeadline({ pending: () => pendingProbe?.() ?? false })

/**
 * Installs the renderer's probe for "a frame is asked for" (the scene's render loop). Returns a
 * remove; one probe at a time.
 */
export function setFramePendingProbe(probe: () => boolean): () => void {
  readyFrame = false
  pendingProbe = probe
  return () => {
    if (pendingProbe === probe) pendingProbe = null
  }
}

/** Records that the renderer's frame ran at `time` (its animation frame timestamp). */
export function noteAnimationFrame(time: number): void {
  readyFrame = false
  defaultSource.frameRan(time)
}

/** The default source's deadline: what the default main-thread scheduler reads. */
export function frameDeadline(): number | undefined {
  // An immediate deadline uses the scheduler's bounded wait for a frame.
  // A hidden/disposed root with no request must never hold the queue.
  const deadline = defaultSource.deadline()
  return readyFrame && deadline !== undefined ? 0 : deadline
}

function defaultNow(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
}
