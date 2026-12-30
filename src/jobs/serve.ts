/**
 * The worker's side of a job kind (L9). A worker module lists the handlers it serves:
 *
 * ```ts
 * // text-scan.worker.ts
 * import { serveJobs } from '../jobs'
 * import { textScanJob } from './text-scan'
 * serveJobs({ 'pdf.text-scan': textScanJob })
 * ```
 *
 * Each run gets a signal (aborted by the runner's `abort` message) and a progress callback; the
 * output goes back with its buffers transferred, a failure as a serialized error. A job run in a
 * session (`JobSession`: this worker is the session's own) gets the worker's one session state,
 * kept from job to job until the session terminates the worker.
 */
import {
  abortError,
  collectTransferables,
  type JobResponse,
  type JobWorkerScope,
  serializeJobError,
} from './protocol'
import type { JobHandler, JobHandlers, JobKind, JobSessionState } from './types'
import { span } from '../telemetry'

export function serveJobs(
  handlers: JobHandlers,
  scope: JobWorkerScope = globalThis as unknown as JobWorkerScope,
): void {
  const running = new Map<number, AbortController>()
  const session: JobSessionState = new Map()
  const reply = (message: JobResponse, transfer: Transferable[] = []) =>
    scope.postMessage(message, transfer)

  const run = async (
    id: number,
    kind: string,
    input: unknown,
    signal: AbortSignal,
    inSession: boolean,
  ) => {
    const handler = handlers[kind as JobKind] as JobHandler<JobKind> | undefined
    if (!handler) throw new Error(`This worker does not serve job kind "${kind}".`)
    const output = await handler(input as never, {
      signal,
      ...(inSession ? { session } : {}),
      progress: (done, total, detail) => {
        if (!signal.aborted)
          reply({ type: 'progress', id, done, total, ...(detail === undefined ? {} : { detail }) })
      },
    })
    if (signal.aborted) throw abortError()
    return output
  }

  scope.addEventListener('message', ({ data }) => {
    if (data.type === 'abort') {
      running.get(data.id)?.abort(abortError())
      return
    }
    const { id, kind, input } = data
    const controller = new AbortController()
    running.set(id, controller)
    // A span per job (`worker.job.<kind>`), in the worker's recorder.
    span(`worker.job.${kind}`, () => run(id, kind, input, controller.signal, data.session === true))
      .then(
        (output) => {
          try {
            reply({ type: 'done', id, output }, collectTransferables(output))
          } catch (error) {
            // Not structured-cloneable (a function, a class instance with private state).
            reply({ type: 'error', id, error: serializeJobError(error) })
          }
        },
        (error: unknown) => reply({ type: 'error', id, error: serializeJobError(error) }),
      )
      .finally(() => running.delete(id))
  })
}
