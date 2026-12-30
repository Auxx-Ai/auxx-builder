/**
 * The in-process runner (L9): runs a kind's handler on the calling thread, for unit tests and where
 * no `Worker` exists. Input and output are structured-cloned on the way, with the same transfers as
 * a worker, so a value a worker could not take fails here too and a transferred buffer is detached
 * in the caller as it would be.
 *
 * Its sessions (`JobSession`) run their jobs one after another with one state map, as a session's
 * worker does; closing clears the map.
 */
import { abortError, collectTransferables, sessionClosedError } from './protocol'
import { type JobRegistry, jobRegistry, unknownJobKind } from './registry'
import type {
  JobHandler,
  JobHandlers,
  JobKind,
  JobOutput,
  JobRunOptions,
  JobSession,
  JobSessionOptions,
  JobSessionState,
  SessionJobRunner,
} from './types'

export interface InProcessRunnerOptions {
  /** Where handlers are looked up when `handlers` has none for a kind (default `jobRegistry`). */
  registry?: JobRegistry
  /** Handlers by kind, ahead of the registry (tests). */
  handlers?: JobHandlers
  /** Clone input and output as a worker would (default true). */
  clone?: boolean
}

/** A started run: its answer to the caller, and when its handler has really finished. */
interface Started<O> {
  answer: Promise<O>
  finished: Promise<unknown>
}

export function inProcessJobRunner(options: InProcessRunnerOptions = {}): SessionJobRunner {
  const { registry = jobRegistry, handlers = {}, clone = true } = options

  const handlerOf = async <K extends JobKind>(kind: K): Promise<JobHandler<K>> => {
    const own = handlers[kind] as JobHandler<K> | undefined
    if (own) return own
    const load = registry.get(kind)?.handler
    if (!load) throw unknownJobKind(kind)
    return load()
  }

  const start = <K extends JobKind>(
    kind: K,
    input: unknown,
    { signal, onProgress, transfer }: JobRunOptions,
    session?: JobSessionState,
  ): Started<JobOutput<K>> => {
    if (signal?.aborted)
      return { answer: Promise.reject(abortError()), finished: Promise.resolve() }
    const controller = new AbortController()
    const work = (async () => {
      const handler = await handlerOf(kind)
      const given = clone ? structuredClone(input, { transfer }) : input
      const output = await handler(given as never, {
        signal: controller.signal,
        progress: (done, total, detail) => {
          if (!controller.signal.aborted) onProgress?.(done, total, detail)
        },
        ...(session ? { session } : {}),
      })
      return clone ? structuredClone(output, { transfer: collectTransferables(output) }) : output
    })()
    const finished = work.catch(() => {})
    if (!signal) return { answer: work, finished }
    // The caller's cancel rejects at once; the handler sees it on its own signal.
    const answer = new Promise<JobOutput<K>>((resolve, reject) => {
      const onAbort = () => {
        controller.abort(abortError())
        reject(abortError())
      }
      signal.addEventListener('abort', onAbort, { once: true })
      work.then(
        (output) => {
          signal.removeEventListener('abort', onAbort)
          resolve(output)
        },
        (error: unknown) => {
          signal.removeEventListener('abort', onAbort)
          reject(error)
        },
      )
    })
    return { answer, finished }
  }

  return {
    run(kind, input, options: JobRunOptions = {}) {
      return start(kind, input, options).answer
    },

    openSession(_kind, { signal }: JobSessionOptions = {}): JobSession {
      const state: JobSessionState = new Map()
      const running = new Set<AbortController>()
      // The previous job's handler, finished: the next one starts after it, as in a worker.
      let tail: Promise<unknown> = Promise.resolve()
      let closed = false
      const close = () => {
        if (closed) return
        closed = true
        signal?.removeEventListener('abort', close)
        for (const controller of running) controller.abort(sessionClosedError())
        running.clear()
        state.clear()
      }
      if (signal?.aborted) close()
      else signal?.addEventListener('abort', close, { once: true })
      return {
        get closed() {
          return closed
        },
        close,
        run(kind, input, options: JobRunOptions = {}) {
          if (closed) return Promise.reject(sessionClosedError())
          // Aborted by the caller's signal or by closing the session.
          const controller = new AbortController()
          const outer = options.signal
          const forward = () => controller.abort(outer?.reason)
          if (outer?.aborted) controller.abort(outer.reason)
          else outer?.addEventListener('abort', forward, { once: true })
          running.add(controller)
          const started = tail.then(() =>
            closed
              ? { answer: Promise.reject(sessionClosedError()), finished: Promise.resolve() }
              : start(kind, input, { ...options, signal: controller.signal }, state),
          )
          tail = started.then((each) => each.finished)
          // A cancel rejects at once, also while the job waits for the one before it.
          return new Promise((resolve, reject) => {
            const fail = (error: unknown) => reject(closed ? sessionClosedError() : error)
            const onAbort = () => fail(abortError())
            controller.signal.addEventListener('abort', onAbort, { once: true })
            started
              .then((each) => each.answer)
              .then(resolve, fail)
              .finally(() => {
                controller.signal.removeEventListener('abort', onAbort)
                running.delete(controller)
                outer?.removeEventListener('abort', forward)
              })
          })
        },
      }
    },
  }
}
