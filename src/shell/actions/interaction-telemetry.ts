/**
 * Interactions opened at the shared entry points: an action's run as `command.<id>`, and rolling
 * interactions (hover, camera and page navigation) that stay open while their input keeps coming
 * and end once it has been quiet for a while.
 *
 * Telemetry never throws into the app: every call into the recorder is guarded.
 */
import { recordAnalyticsCommand } from '../../analytics'
import { type InteractionContext, type InteractionHandle, interaction } from '../../telemetry'

function open(kind: string, context?: InteractionContext, key?: string): InteractionHandle | null {
  try {
    return interaction(kind, context, key)
  } catch {
    return null
  }
}

function close(handle: InteractionHandle | null): void {
  try {
    handle?.end()
  } catch {
    /* the recorder's failure is not the app's */
  }
}

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { then?: unknown }).then === 'function'

/** Actions running now: an action another runs (a menu item through its handler) is not counted again. */
let running = 0

/**
 * Runs action `id` as the interaction `command.<id>`, ended when `run` returns, or when the promise
 * it returns settles. An action run inside another's run is part of the outer one.
 */
export function runCommand<T>(id: string, run: () => T): T {
  if (running > 0) return run()
  try {
    recordAnalyticsCommand(id)
  } catch {
    /* analytics never stops the app */
  }
  const handle = open(`command.${id}`)
  running++
  let result: T
  try {
    result = run()
  } catch (error) {
    running--
    close(handle)
    throw error
  }
  running--
  if (isThenable(result))
    result.then(
      () => close(handle),
      () => close(handle),
    )
  else close(handle)
  return result
}

/** `handlers` with each one run as its `command.<id>` interaction (`runCommand`). */
export function timedActionHandlers(
  handlers: Readonly<Record<string, () => void>>,
): Record<string, () => void> {
  const timed: Record<string, () => void> = {}
  for (const id of Object.keys(handlers)) {
    const run = handlers[id]
    timed[id] = () => runCommand(id, run)
  }
  return timed
}

/** An interaction kept open while its input keeps coming (hover, a wheel, a camera gesture). */
export interface RollingInteraction {
  /**
   * Input of `kind` came now: opens the interaction (ending an open one of another kind first) or
   * keeps it open. Allocates nothing while it stays open.
   */
  note(kind: string, context?: InteractionContext): void
  /** Ends it now (the gesture ended, the view went away). */
  end(): void
}

export interface RollingTimers {
  now(): number
  set(run: () => void, ms: number): unknown
  clear(timer: unknown): void
}

const DEFAULT_TIMERS: RollingTimers = {
  now: () => performance.now(),
  set: (run, ms) => setTimeout(run, ms),
  clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
}

/**
 * A rolling interaction under `key` (a view's id), ended `quietMs` after the last `note`. One timer
 * runs per quiet period, not one per input.
 */
export function rollingInteraction(
  key: string | undefined,
  quietMs: number,
  timers: RollingTimers = DEFAULT_TIMERS,
): RollingInteraction {
  let handle: InteractionHandle | null = null
  let kind = ''
  let last = 0
  let timer: unknown = null
  const end = () => {
    if (timer !== null) timers.clear(timer)
    timer = null
    const ended = handle
    handle = null
    kind = ''
    close(ended)
  }
  const check = () => {
    timer = null
    const quiet = timers.now() - last
    if (quiet >= quietMs) end()
    else timer = timers.set(check, quietMs - quiet)
  }
  return {
    note(next, context) {
      last = timers.now()
      if (kind && kind !== next) end()
      if (!kind) {
        kind = next
        handle = open(next, context, key)
      }
      if (timer === null) timer = timers.set(check, quietMs)
    },
    end,
  }
}
