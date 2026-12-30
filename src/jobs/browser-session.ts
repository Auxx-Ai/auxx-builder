/**
 * A job session in a worker of its own (`JobSession`, `browserJobRunner().openSession`): the jobs
 * run one after another in one worker, started on the first job, whose session state
 * (`JobContext.session`, `serveJobs`) they share. The worker is not one of the pool's and is not
 * reused: closing the session, its signal aborting, or the worker dying terminates it, which frees
 * what it kept, and every job still waiting rejects.
 *
 * A cancelled job rejects at once and the worker is asked to stop; unlike the pool's workers it is
 * not terminated after a grace period, since it holds the state the next jobs need: the next job is
 * sent once the cancelled one has answered.
 */
import {
  abortError,
  type JobResponse,
  type JobWorkerPort,
  jobWorkerError,
  rebuildJobError,
  sessionClosedError,
} from './protocol'
import type { JobProgress, JobRunOptions, JobSession, JobSessionOptions } from './types'

interface SessionJob {
  kind: string
  input: unknown
  transfer: Transferable[] | undefined
  onProgress: JobProgress | undefined
  resolve: (output: unknown) => void
  reject: (error: unknown) => void
}

export interface WorkerSessionOptions extends JobSessionOptions {
  /** Called once when the session ends (closed, aborted or its worker died). */
  onEnd?: () => void
}

/** A session of `kind` on a worker `create` starts (the kind's registered worker). */
export function workerJobSession(
  kind: string,
  create: () => JobWorkerPort,
  { signal, onEnd }: WorkerSessionOptions = {},
): JobSession {
  let port: JobWorkerPort | null = null
  let ended = false
  const queue: SessionJob[] = []
  let running: { id: number; job: SessionJob } | null = null
  // A cancelled job's id the worker has not answered yet; the next job waits for it.
  let draining: number | null = null
  let nextId = 1

  const end = (reason: Error) => {
    if (ended) return
    ended = true
    signal?.removeEventListener('abort', close)
    port?.terminate()
    port = null
    const waiting = [...(running ? [running.job] : []), ...queue]
    running = null
    draining = null
    queue.length = 0
    for (const job of waiting) job.reject(reason)
    onEnd?.()
  }

  function close() {
    end(sessionClosedError())
  }

  const onMessage = (data: JobResponse) => {
    if (draining === data.id) {
      if (data.type === 'progress') return
      draining = null
      pump()
      return
    }
    if (!running || running.id !== data.id) return
    if (data.type === 'progress') {
      running.job.onProgress?.(data.done, data.total, data.detail)
      return
    }
    const { job } = running
    running = null
    if (data.type === 'done') job.resolve(data.output)
    else job.reject(rebuildJobError(data.error))
    pump()
  }

  const startWorker = (): JobWorkerPort => {
    let started: JobWorkerPort
    try {
      started = create()
    } catch (error) {
      // Blocked (a content security policy) or not loadable.
      throw jobWorkerError(kind, error instanceof Error ? error.message : undefined)
    }
    started.addEventListener('message', (event) => onMessage(event.data))
    started.addEventListener('error', (event) => {
      const detail = (event as { message?: unknown } | null)?.message
      end(jobWorkerError(kind, typeof detail === 'string' && detail ? detail : undefined))
    })
    return started
  }

  function pump() {
    if (ended || running || draining !== null) return
    const job = queue.shift()
    if (!job) return
    try {
      port ??= startWorker()
    } catch (error) {
      job.reject(error)
      end(error as Error)
      return
    }
    const id = nextId++
    running = { id, job }
    try {
      port.postMessage(
        { type: 'run', id, kind: job.kind, input: job.input, session: true },
        job.transfer ?? [],
      )
    } catch (error) {
      // The input is not structured-cloneable.
      running = null
      job.reject(error)
      pump()
    }
  }

  const cancel = (job: SessionJob) => {
    const queued = queue.indexOf(job)
    if (queued >= 0) {
      queue.splice(queued, 1)
      job.reject(abortError())
      return
    }
    if (running?.job !== job) return
    const { id } = running
    running = null
    draining = id
    job.reject(abortError())
    port?.postMessage({ type: 'abort', id })
  }

  if (signal?.aborted) close()
  else signal?.addEventListener('abort', close, { once: true })

  return {
    get closed() {
      return ended
    },
    close,
    run(jobKind, input, { signal: jobSignal, onProgress, transfer }: JobRunOptions = {}) {
      if (ended) return Promise.reject(sessionClosedError())
      if (jobSignal?.aborted) return Promise.reject(abortError())
      return new Promise((resolve, reject) => {
        const onAbort = () => cancel(job)
        const job: SessionJob = {
          kind: jobKind,
          input,
          transfer,
          onProgress,
          resolve: (output) => {
            jobSignal?.removeEventListener('abort', onAbort)
            resolve(output as never)
          },
          reject: (error) => {
            jobSignal?.removeEventListener('abort', onAbort)
            reject(error)
          },
        }
        jobSignal?.addEventListener('abort', onAbort, { once: true })
        queue.push(job)
        pump()
      })
    },
  }
}
