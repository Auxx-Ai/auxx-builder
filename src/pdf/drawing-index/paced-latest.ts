/**
 * The latest of a stream of values, handed on at most once per `ms`: the first of a burst at once,
 * the last of it when the wait ends, and values in between are dropped. A value `urgent` calls for
 * (compared with the last handed on) goes at once. For a counter that may tick faster than what
 * shows it should render (the background index queue's status, `useDrawingIndex`).
 */
export interface PacedLatest<T> {
  /** A new value. */
  push(value: T): void
  /** The value the receiver already holds, as if handed on: the next differs from it. */
  seen(value: T): void
  /** Drops what waits; nothing is handed on after this. */
  stop(): void
}

export function pacedLatest<T>(
  apply: (value: T) => void,
  ms: number,
  urgent: (last: T | undefined, next: T) => boolean = () => false,
  now: () => number = () => Date.now(),
): PacedLatest<T> {
  let last: T | undefined
  let lastAt = -Infinity
  let timer: ReturnType<typeof setTimeout> | null = null
  let waiting: { value: T } | null = null
  const hand = (value: T) => {
    last = value
    lastAt = now()
    waiting = null
    if (timer !== null) clearTimeout(timer)
    timer = null
    apply(value)
  }
  return {
    push(value) {
      if (urgent(last, value) || now() - lastAt >= ms) return hand(value)
      waiting = { value }
      timer ??= setTimeout(
        () => {
          timer = null
          if (waiting) hand(waiting.value)
        },
        Math.max(0, lastAt + ms - now()),
      )
    },
    seen(value) {
      last = value
      lastAt = now()
    },
    stop() {
      if (timer !== null) clearTimeout(timer)
      timer = null
      waiting = null
    },
  }
}
