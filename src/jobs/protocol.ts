/**
 * Messages between the browser runner (`./browser-runner.ts`) and a job worker (`./serve.ts`). A
 * worker runs one job at a time; `id` tells a late answer of a cancelled job from the next one.
 */

export type JobRequest =
  /** `session`: the job runs in the worker's session (`JobContext.session`, `JobSession`). */
  | { type: 'run'; id: number; kind: string; input: unknown; session?: true }
  | { type: 'abort'; id: number }

export interface SerializedJobError {
  name: string
  message: string
  stack?: string
}

export type JobResponse =
  | { type: 'progress'; id: number; done: number; total: number; detail?: string }
  | { type: 'done'; id: number; output: unknown }
  | { type: 'error'; id: number; error: SerializedJobError }

/** A started job worker, as the runner uses it (a `Worker`, or a fake in tests). */
export interface JobWorkerPort {
  postMessage(message: JobRequest, transfer?: Transferable[]): void
  addEventListener(type: 'message', listener: (event: { data: JobResponse }) => void): void
  addEventListener(type: 'error', listener: (event: unknown) => void): void
  terminate(): void
}

/** The worker's side of its port (`self` in a worker module). */
export interface JobWorkerScope {
  addEventListener(type: 'message', listener: (event: { data: JobRequest }) => void): void
  postMessage(message: JobResponse, transfer?: Transferable[]): void
}

export const abortError = (message = 'The job was canceled.') =>
  new DOMException(message, 'AbortError')

/** The rejection of a run in a closed session (`JobSession.close`). */
export const sessionClosedError = () => abortError('The job session was closed.')

/** Name of the error a job rejects with when its worker fails to start, to load, or dies. */
export const JOB_WORKER_ERROR = 'JobWorkerError'

export function jobWorkerError(kind: string, detail?: string): Error {
  const error = new Error(`The worker of job kind "${kind}" failed${detail ? `: ${detail}` : '.'}`)
  error.name = JOB_WORKER_ERROR
  return error
}

export function serializeJobError(error: unknown): SerializedJobError {
  if (error instanceof Error || error instanceof DOMException) {
    return { name: error.name, message: error.message, stack: error.stack }
  }
  return { name: 'Error', message: String(error) }
}

/** The error a job's promise rejects with: an `AbortError` stays a `DOMException`. */
export function rebuildJobError(error: SerializedJobError): Error {
  if (error.name === 'AbortError') return abortError(error.message)
  const out = new Error(error.message)
  out.name = error.name
  if (error.stack) out.stack = error.stack
  return out
}

/**
 * The buffers inside `value` (array buffers, typed array views, image bitmaps, nested in arrays,
 * plain objects, maps and sets), each once. Shared array buffers are left out: they are shared, not
 * moved. A handler must not return views onto memory it keeps (a WebAssembly memory): copy them.
 */
export function collectTransferables(value: unknown): Transferable[] {
  const found = new Set<Transferable>()
  const seen = new Set<object>()
  const visit = (item: unknown) => {
    if (typeof item !== 'object' || item === null || seen.has(item)) return
    seen.add(item)
    if (item instanceof ArrayBuffer) {
      found.add(item)
    } else if (ArrayBuffer.isView(item)) {
      if (item.buffer instanceof ArrayBuffer) found.add(item.buffer)
    } else if (typeof ImageBitmap !== 'undefined' && item instanceof ImageBitmap) {
      found.add(item)
    } else if (Array.isArray(item) || item instanceof Set) {
      for (const entry of item) visit(entry)
    } else if (item instanceof Map) {
      for (const [key, entry] of item) {
        visit(key)
        visit(entry)
      }
    } else if (Object.getPrototypeOf(item) === Object.prototype) {
      for (const entry of Object.values(item)) visit(entry)
    }
  }
  visit(value)
  return [...found]
}
