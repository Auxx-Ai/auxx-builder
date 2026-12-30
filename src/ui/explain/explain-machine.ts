/**
 * The explain card's timing as a small state machine with no React and no DOM: which row's card is
 * shown, given pointer, focus and touch events, and the timers between them. The host
 * (`explain-host.tsx`) feeds it events and draws what it reports.
 *
 * - Hover: the first card shows after `showDelay` on one row (moving to another row restarts the
 *   wait); while a card is shown, entering another row switches it at once; leaving a row starts
 *   `hideDelay`, cancelled by entering another row.
 * - Keyboard focus shows a row's card at once; blur starts `hideDelay` (the next focus cancels it).
 *   The host passes only keyboard focus: a menu that focuses the row under the pointer must not skip
 *   the hover delay.
 * - Touch: a press held `longPress` shows the card; lifting hides it at once.
 *
 * A zero delay acts at once (tests and specs pass zeros); other delays go through `scheduler`.
 */

/** Sets and clears timers; `setTimeout` by default, injectable for tests. */
export interface ExplainScheduler {
  set(run: () => void, ms: number): unknown
  clear(handle: unknown): void
}

export const browserScheduler: ExplainScheduler = {
  set: (run, ms) => setTimeout(run, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

export interface ExplainMachineTiming {
  readonly showDelay: number
  readonly hideDelay: number
  readonly longPress: number
}

/** What a row is to the machine: its id, plus whatever the host keeps with it. */
export interface ExplainMachineTarget {
  readonly id: string
}

/** How the shown card came: it decides which events hide it. */
export type ExplainShownBy = 'hover' | 'focus' | 'press'

export interface ExplainMachine<T extends ExplainMachineTarget> {
  /** The pointer (not touch) entered a row. */
  enter(target: T): void
  /** The pointer (not touch) left the row `id`. */
  leave(id: string): void
  /** Keyboard focus reached a row. */
  focus(target: T): void
  /** The row `id` lost focus. */
  blur(id: string): void
  /** A touch press began on a row. */
  pressStart(target: T): void
  /** The touch press ended or was cancelled; true when it had shown the card (a long press). */
  pressEnd(): boolean
  /** The shown row, or null. */
  shown(): T | null
  shownBy(): ExplainShownBy | null
  /** Clears every timer and hides without reporting (the host unmounts). */
  dispose(): void
}

export function createExplainMachine<T extends ExplainMachineTarget>({
  timing,
  onChange,
  scheduler = browserScheduler,
}: {
  timing: ExplainMachineTiming
  /** Called with the shown row (null: hidden) each time it changes. */
  onChange: (shown: T | null) => void
  scheduler?: ExplainScheduler
}): ExplainMachine<T> {
  let shown: T | null = null
  let by: ExplainShownBy | null = null
  let pending: T | null = null
  let pressing = false
  let disposed = false
  let showTimer: unknown = null
  let hideTimer: unknown = null
  let pressTimer: unknown = null

  const clear = (handle: unknown) => {
    if (handle !== null) scheduler.clear(handle)
    return null
  }
  const clearAll = () => {
    showTimer = clear(showTimer)
    hideTimer = clear(hideTimer)
    pressTimer = clear(pressTimer)
    pending = null
  }
  const after = (ms: number, run: () => void): unknown => {
    if (ms <= 0) {
      run()
      return null
    }
    return scheduler.set(run, ms)
  }
  const show = (target: T, how: ExplainShownBy) => {
    const changed = shown !== target
    shown = target
    by = how
    if (changed && !disposed) onChange(target)
  }
  const hide = () => {
    if (shown === null) return
    shown = null
    by = null
    if (!disposed) onChange(null)
  }
  const startHide = (delay: number) => {
    hideTimer = clear(hideTimer)
    hideTimer = after(delay, () => {
      hideTimer = null
      hide()
    })
  }

  return {
    enter(target) {
      if (disposed || pressing) return
      hideTimer = clear(hideTimer)
      if (shown !== null) {
        showTimer = clear(showTimer)
        pending = null
        show(target, 'hover')
        return
      }
      pending = target
      showTimer = clear(showTimer)
      showTimer = after(timing.showDelay, () => {
        showTimer = null
        const next = pending
        pending = null
        if (next) show(next, 'hover')
      })
    },
    leave(id) {
      if (disposed || pressing) return
      if (pending?.id === id) {
        showTimer = clear(showTimer)
        pending = null
      }
      if (shown !== null && by === 'hover') startHide(timing.hideDelay)
    },
    focus(target) {
      if (disposed || pressing) return
      clearAll()
      show(target, 'focus')
    },
    blur(id) {
      if (disposed || pressing) return
      if (shown?.id === id && by === 'focus') startHide(timing.hideDelay)
    },
    pressStart(target) {
      if (disposed) return
      clearAll()
      hide()
      pressing = true
      pressTimer = after(timing.longPress, () => {
        pressTimer = null
        if (pressing) show(target, 'press')
      })
    },
    pressEnd() {
      if (!pressing) return false
      pressing = false
      pressTimer = clear(pressTimer)
      const long = by === 'press'
      if (long) hide()
      return long
    },
    shown: () => shown,
    shownBy: () => by,
    dispose() {
      clearAll()
      disposed = true
      pressing = false
      shown = null
      by = null
    },
  }
}
