/**
 * Auto-setup's recompute throttle (`use-auto-setup.ts`): at most one run every `waitMs`, the first
 * at once, the rest at the end of the wait; requests while one waits join it. `cancel` drops the
 * waiting run and forgets it, so a later `schedule` runs again (React StrictMode unmounts and
 * mounts effects once in development: a cancelled timer that stayed "waiting" blocked every
 * recompute, and the button stayed disabled with no setup read).
 */
export interface RecomputeThrottle {
  schedule(): void
  cancel(): void
}

export function recomputeThrottle(
  run: () => void,
  waitMs: number,
  now: () => number = Date.now,
): RecomputeThrottle {
  let timer: ReturnType<typeof setTimeout> | null = null
  let lastRun = Number.NEGATIVE_INFINITY
  return {
    schedule() {
      if (timer) return
      timer = setTimeout(
        () => {
          timer = null
          lastRun = now()
          run()
        },
        Math.max(0, lastRun + waitMs - now()),
      )
    },
    cancel() {
      if (timer) clearTimeout(timer)
      timer = null
    },
  }
}
