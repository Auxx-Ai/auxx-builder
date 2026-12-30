/**
 * Shared async helpers for unit tests: wait for queued work without guessing a delay. Prefer these
 * (or `vi.waitFor`) over `await new Promise((r) => setTimeout(r, N))` with a made-up `N`.
 */

/**
 * Resolves after the microtasks queued so far (and `rounds - 1` further rounds they queue) ran:
 * promise callbacks, `queueMicrotask`. Does not wait for timers, I/O or IndexedDB events.
 */
export async function flushMicrotasks(rounds = 1): Promise<void> {
  for (let i = 0; i < rounds; i++) await Promise.resolve()
}

/**
 * Resolves on the next macrotask (`setTimeout(0)`), after every microtask queued so far, and
 * `rounds - 1` macrotasks after that. With fake timers installed this needs `vi.advanceTimersByTime`
 * (or `vi.useRealTimers`) to resolve.
 */
export async function flushMacrotasks(rounds = 1): Promise<void> {
  for (let i = 0; i < rounds; i++) await new Promise<void>((resolve) => setTimeout(resolve, 0))
}

/**
 * Settles work that chains promises and timers several steps deep (fake IndexedDB, Web Locks
 * stand-ins, fire-and-forget writes): a few macrotask rounds. When the code under test exposes a
 * promise or a "done" signal, await that instead.
 */
export async function flushAsync(rounds = 5): Promise<void> {
  await flushMacrotasks(rounds)
}

export type Deferred<T> = {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
  reject: (reason?: unknown) => void
}

/**
 * A promise with its `resolve` and `reject` outside: a gate a test opens when it chooses, e.g. a
 * fake fetch that answers only after the test checked the pending state.
 */
export function deferred<T = void>(): Deferred<T> {
  let resolve!: Deferred<T>['resolve']
  let reject!: Deferred<T>['reject']
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}
