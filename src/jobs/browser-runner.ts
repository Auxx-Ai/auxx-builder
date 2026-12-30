/**
 * The browser runner (L9): jobs run in Web Workers from a small pool, at most `maxWorkers` alive
 * across every kind. A worker serves one kind and one job at a time and is reused for the next job
 * of its kind; jobs wait in order when every worker is busy, and an idle worker of another kind is
 * replaced when the pool is full. Idle workers end after `idleMs`, and a worker of a kind
 * registered with `jobsPerWorker` ends once it has run that many jobs.
 *
 * Cancelling a queued job removes it. Cancelling a running one rejects at once with an
 * `AbortError` and asks the worker to stop; a worker that has not answered after `abortGraceMs` is
 * terminated, so a handler that ignores its signal never holds a slot.
 *
 * A kind registered without a worker, or whose worker cannot run on this page (no `Worker`, a need
 * of the registration such as `OffscreenCanvas` missing: `runsInWorker`), runs its handler on the
 * main thread through `fallback` without starting a worker (the `IMPORT_WORKERS` fallback rule).
 * A worker that fails to load or dies fails its job (`JobWorkerError`); it is not retried there,
 * since the input's transferred buffers are gone.
 *
 * Sessions (`openSession`, `./browser-session.ts`) run in workers of their own, outside the pool and
 * its `maxWorkers`; a kind whose worker cannot run here opens its session on `fallback` (or in
 * process). `dispose` closes them too.
 */
import { JOBS } from '../config/jobs-policy'
import { workerJobSession } from './browser-session'
import { detectJobCapabilities, type JobCapabilities, runsInWorker } from './capabilities'
import { inProcessJobRunner } from './in-process-runner'
import {
  abortError,
  type JobResponse,
  type JobWorkerPort,
  jobWorkerError,
  rebuildJobError,
} from './protocol'
import { type JobRegistry, jobRegistry, unknownJobKind } from './registry'
import type {
  JobKind,
  JobProgress,
  JobRunner,
  JobRunOptions,
  JobSession,
  SessionJobRunner,
} from './types'

export interface BrowserRunnerOptions {
  registry?: JobRegistry
  /** Default `JOBS.maxWorkers`; at least 1. */
  maxWorkers?: number
  /** Default `JOBS.idleMs`. */
  idleMs?: number
  /** Default `JOBS.abortGraceMs`. */
  abortGraceMs?: number
  /**
   * Runs kinds registered without a worker or whose worker cannot run here; default the
   * in-process runner over `registry`.
   */
  fallback?: JobRunner
  /** What the page offers; default detected on the first job (`detectJobCapabilities`). */
  capabilities?: JobCapabilities
}

export interface BrowserJobRunner extends SessionJobRunner {
  /** Terminates every worker and closes every session; their jobs reject with an `AbortError`. */
  dispose(): void
}

interface Job {
  kind: string
  input: unknown
  transfer: Transferable[] | undefined
  onProgress: JobProgress | undefined
  resolve: (output: unknown) => void
  reject: (error: unknown) => void
}

interface PooledWorker {
  kind: string
  port: JobWorkerPort
  /** The job it runs, with the id its answers carry. */
  running: { id: number; job: Job } | null
  /** A cancelled job's id the worker has not answered yet; it takes no job until then. */
  draining: number | null
  timer: ReturnType<typeof setTimeout> | undefined
  /** Jobs handed to it; at its kind's `jobsPerWorker` it ends instead of waiting idle. */
  served: number
}

export function browserJobRunner(options: BrowserRunnerOptions = {}): BrowserJobRunner {
  const registry = options.registry ?? jobRegistry
  const maxWorkers = Math.max(1, Math.floor(options.maxWorkers ?? JOBS.maxWorkers))
  const idleMs = options.idleMs ?? JOBS.idleMs
  const abortGraceMs = options.abortGraceMs ?? JOBS.abortGraceMs
  const fallback = options.fallback ?? inProcessJobRunner({ registry })
  let capabilities = options.capabilities ?? null

  const workers: PooledWorker[] = []
  const queue: Job[] = []
  const sessions = new Set<JobSession>()
  let nextId = 1

  const clearTimer = (worker: PooledWorker) => {
    if (worker.timer !== undefined) clearTimeout(worker.timer)
    worker.timer = undefined
  }

  const remove = (worker: PooledWorker) => {
    clearTimer(worker)
    const index = workers.indexOf(worker)
    if (index >= 0) workers.splice(index, 1)
    worker.port.terminate()
  }

  const isIdle = (worker: PooledWorker) => !worker.running && worker.draining === null

  const becomeIdle = (worker: PooledWorker) => {
    clearTimer(worker)
    worker.timer = setTimeout(() => remove(worker), idleMs)
  }

  const finish = (worker: PooledWorker) => {
    worker.running = null
    const cap = registry.get(worker.kind as JobKind)?.jobsPerWorker
    if (cap !== undefined && worker.served >= cap) remove(worker)
    else becomeIdle(worker)
    pump()
  }

  const onMessage = (worker: PooledWorker, data: JobResponse) => {
    if (worker.draining === data.id) {
      if (data.type === 'progress') return
      worker.draining = null
      finish(worker)
      return
    }
    const running = worker.running
    if (!running || running.id !== data.id) return
    if (data.type === 'progress') {
      running.job.onProgress?.(data.done, data.total, data.detail)
      return
    }
    if (data.type === 'done') running.job.resolve(data.output)
    else running.job.reject(rebuildJobError(data.error))
    finish(worker)
  }

  // A worker that does not load or dies: its job fails, the worker leaves the pool.
  const onError = (worker: PooledWorker, event: unknown) => {
    const detail = (event as { message?: unknown } | null)?.message
    const running = worker.running
    worker.running = null
    worker.draining = null
    remove(worker)
    running?.job.reject(
      jobWorkerError(worker.kind, typeof detail === 'string' && detail ? detail : undefined),
    )
    pump()
  }

  const start = (kind: string): PooledWorker => {
    const create = registry.get(kind as JobKind)?.worker
    if (!create) throw unknownJobKind(kind)
    let port: JobWorkerPort
    try {
      port = create()
    } catch (error) {
      // Blocked (a content security policy) or not loadable.
      throw jobWorkerError(kind, error instanceof Error ? error.message : undefined)
    }
    const worker: PooledWorker = {
      kind,
      port,
      running: null,
      draining: null,
      timer: undefined,
      served: 0,
    }
    worker.port.addEventListener('message', (event) => onMessage(worker, event.data))
    worker.port.addEventListener('error', (event) => onError(worker, event))
    workers.push(worker)
    return worker
  }

  /** A worker for `kind` that can take a job now, or null when the pool is full and busy. */
  const acquire = (kind: string): PooledWorker | null => {
    const own = workers.find((worker) => worker.kind === kind && isIdle(worker))
    if (own) {
      clearTimer(own)
      return own
    }
    if (workers.length >= maxWorkers) {
      const other = workers.find(isIdle)
      if (!other) return null
      remove(other)
    }
    return start(kind)
  }

  function pump() {
    while (queue.length > 0) {
      const job = queue[0] as Job
      let worker: PooledWorker | null
      try {
        worker = acquire(job.kind)
      } catch (error) {
        queue.shift()
        job.reject(error)
        continue
      }
      if (!worker) return
      queue.shift()
      const id = nextId++
      worker.running = { id, job }
      worker.served += 1
      try {
        worker.port.postMessage(
          { type: 'run', id, kind: job.kind, input: job.input },
          job.transfer ?? [],
        )
      } catch (error) {
        // The input is not structured-cloneable.
        worker.running = null
        becomeIdle(worker)
        job.reject(error)
      }
    }
  }

  const cancel = (job: Job) => {
    const queued = queue.indexOf(job)
    if (queued >= 0) {
      queue.splice(queued, 1)
      job.reject(abortError())
      return
    }
    const worker = workers.find((candidate) => candidate.running?.job === job)
    if (!worker?.running) return
    const { id } = worker.running
    worker.running = null
    worker.draining = id
    job.reject(abortError())
    worker.port.postMessage({ type: 'abort', id })
    clearTimer(worker)
    worker.timer = setTimeout(() => {
      remove(worker)
      pump()
    }, abortGraceMs)
  }

  return {
    run(kind, input, { signal, onProgress, transfer }: JobRunOptions = {}) {
      if (signal?.aborted) return Promise.reject(abortError())
      const registration = registry.get(kind)
      if (!registration) return Promise.reject(unknownJobKind(kind))
      capabilities ??= detectJobCapabilities()
      if (!runsInWorker(registration, capabilities))
        return fallback.run(kind, input, { signal, onProgress, transfer })
      return new Promise((resolve, reject) => {
        const onAbort = () => cancel(job)
        const job: Job = {
          kind,
          input,
          transfer,
          onProgress,
          resolve: (output) => {
            signal?.removeEventListener('abort', onAbort)
            resolve(output as never)
          },
          reject: (error) => {
            signal?.removeEventListener('abort', onAbort)
            reject(error)
          },
        }
        signal?.addEventListener('abort', onAbort, { once: true })
        queue.push(job)
        pump()
      })
    },

    openSession(kind, options = {}) {
      const registration = registry.get(kind)
      if (!registration) throw unknownJobKind(kind)
      capabilities ??= detectJobCapabilities()
      if (!runsInWorker(registration, capabilities) || !registration.worker) {
        if (fallback.openSession) return fallback.openSession(kind, options)
        return inProcessJobRunner({ registry }).openSession(kind, options)
      }
      const session = workerJobSession(kind, registration.worker, {
        ...options,
        onEnd: () => sessions.delete(session),
      })
      if (!session.closed) sessions.add(session)
      return session
    },

    dispose() {
      for (const session of [...sessions]) session.close()
      const waiting = [...queue, ...workers.flatMap((worker) => worker.running?.job ?? [])]
      queue.length = 0
      for (const worker of [...workers]) {
        worker.running = null
        remove(worker)
      }
      for (const job of waiting) job.reject(abortError())
    },
  }
}
