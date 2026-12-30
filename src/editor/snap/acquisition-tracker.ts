/**
 * The timer-driven acquisition of tracking points without React (snap tracking): the engine of the
 * builder's `useSnapAcquisition` (`src/app/use-snap-acquisition.ts`) and of the PDF app's trackers.
 * It reads `./acquisition` only. Nothing here is saved.
 */
import { SNAP_TRACKING } from '../../config/editor-policy'
import { distance, type Point2 } from '../../geometry/vec2'
import {
  acquireCandidate,
  type AcquiredPoint,
  type AcquisitionLimits,
  type AcquisitionState,
  acquisitionDueInMs,
  EMPTY_ACQUISITION,
  stepAcquisition,
} from './acquisition'
import type { CorePointInference, SnapTargets } from './inference'

/** What `observe` reads of an inference: the snapped point, its glyph and its target key. */
export type AcquirableInference = Pick<CorePointInference, 'point' | 'glyph' | 'targetKey'>

/**
 * The one call of `acquireCandidate`: every tool's inference reaches it here, so its signature is
 * adapted in one place. Wall, beam and Move inferences carry the three fields it reads.
 */
const candidateOf = (inference: AcquirableInference, targets?: SnapTargets | null) =>
  acquireCandidate(inference as CorePointInference, targets ?? null)

/** The timer-driven acquisition without React: the hook's engine, unit-tested with fake timers. */
export interface AcquisitionTracker {
  readonly state: AcquisitionState
  observe(inference: AcquirableInference | null, targets?: SnapTargets | null): void
  /**
   * The real pointer, for a tracker with `stillPx` or `minSpacingPx`: a pointer that travels more
   * than `stillPx` restarts the dwell, so only a stop counts as a rest. Not called when a tool snaps
   * again from a resting cursor. `cursorPx`: CSS pixels in any frame that pans with the page.
   */
  pointer(cursorPx: Point2, mmPerPixel: number): void
  clear(): void
  /**
   * Escape's clear: drops every acquired point and keeps the point under the cursor settled, so a
   * cursor that still rests there does not acquire it again and the next Escape reaches the tool.
   * The point under the cursor is the last one observed and the one the next inference reports:
   * the list change re-renders the tool, which runs its inference again from the same cursor
   * point, and without the acquired lines that can be another snap point than before. Leaving the
   * point and resting on it again acquires it, as after any toggle.
   */
  release(): void
  /** Cancels the timer; the tracker stays usable. */
  dispose(): void
}

/** The tuning of a tracker: the reducer's, and what the real pointer adds in CSS pixels. */
export interface AcquisitionTrackerLimits extends Omit<AcquisitionLimits, 'minSpacingMm'> {
  /** A pointer that travels further than this restarts the dwell; absent: only the point counts. */
  stillPx?: number
  /** A point closer than this to another acquired point is not acquired; absent: no limit. */
  minSpacingPx?: number
}

/**
 * A tracker that steps `stepAcquisition` on every observed inference and once more when the dwell
 * of the held point completes (one `setTimeout` from `acquisitionDueInMs`); `onChange` hears every
 * change of the acquired list (not of the pending dwell, which needs no render).
 */
export function createAcquisitionTracker(
  onChange: (acquired: readonly AcquiredPoint[]) => void,
  now: () => number = () => performance.now(),
  limits: AcquisitionTrackerLimits = SNAP_TRACKING,
): AcquisitionTracker {
  let state: AcquisitionState = EMPTY_ACQUISITION
  // Where the pointer stopped, CSS pixels; the zoom it is at.
  let stoppedAt: Point2 | null = null
  let mmPerPixel: number | null = null
  let hovered: ReturnType<typeof candidateOf> = null
  let timer: ReturnType<typeof setTimeout> | null = null
  // After `release`: the next observed point is where the cursor already rests.
  let settleNext = false
  // After `release` with `stillPx`: until the pointer travels, whatever it snaps to stays settled.
  let settling = false
  const cancel = () => {
    if (timer !== null) clearTimeout(timer)
    timer = null
  }
  const commit = (next: AcquisitionState) => {
    if (next === state) return
    const changed = next.acquired !== state.acquired
    state = next
    if (changed) onChange(state.acquired)
  }
  const step = () =>
    stepAcquisition(state, hovered, now(), {
      ...limits,
      ...(limits.minSpacingPx !== undefined && mmPerPixel !== null
        ? { minSpacingMm: limits.minSpacingPx * mmPerPixel }
        : {}),
    })
  const schedule = () => {
    cancel()
    const due = acquisitionDueInMs(state, now(), limits)
    if (due !== null) timer = setTimeout(fire, due)
  }
  const fire = () => {
    timer = null
    commit(step())
    schedule()
  }
  return {
    get state() {
      return state
    },
    observe(inference, targets) {
      hovered = inference ? candidateOf(inference, targets) : null
      if (settling) {
        settleNext = false
        // A report without a point (the tool's preview right after a click) keeps it settled too.
        if (hovered) commit({ ...state, pending: null, settledKey: hovered.key })
        else if (state.pending) commit({ ...state, pending: null })
        return schedule()
      }
      const settle = settleNext && hovered
      settleNext = false
      commit(settle ? { ...state, pending: null, settledKey: settle.key } : step())
      schedule()
    },
    pointer(cursorPx, scale) {
      mmPerPixel = scale
      const { stillPx } = limits
      if (stillPx === undefined) return
      if (stoppedAt && distance(stoppedAt, cursorPx) <= stillPx) return
      stoppedAt = { ...cursorPx }
      settling = false
      settleNext = false
      if (!state.pending) return
      commit({ ...state, pending: { ...state.pending, sinceMs: now() } })
      schedule()
    },
    clear() {
      cancel()
      settleNext = false
      settling = false
      hovered = null
      commit(EMPTY_ACQUISITION)
    },
    release() {
      cancel()
      settleNext = true
      settling = limits.stillPx !== undefined
      commit(hovered ? { ...EMPTY_ACQUISITION, settledKey: hovered.key } : EMPTY_ACQUISITION)
    },
    dispose: cancel,
  }
}
