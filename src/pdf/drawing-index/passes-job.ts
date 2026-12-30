/**
 * The `pdf.index-passes` job kind (PDF rendering performance plan, `PRP-7` step 2): the drawing
 * index's passes over one page (`./page-passes.ts`) in a worker of the app's job runner, so the
 * analysis run (`./analysis.ts`) keeps only reading the page and writing the store on the main
 * thread. Where no worker runs (unit tests, Node) the same handler runs in process.
 *
 * The job system's worker path rather than a worker of its own: it brings cancel, the in-process
 * fallback with the same cloning and transfers, and the pool's limit shared with the other jobs.
 */
import { type JobRunner, jobRunner, registerJobKind } from '../../jobs'
import {
  INDEX_PASSES_JOB,
  type PagePassesInput,
  type PagePassesOutput,
  pagePassesJob,
} from './page-passes'

let registered = false

/** Registers `pdf.index-passes` with its worker; again is a no-op. */
export function registerIndexPassesJob(): void {
  if (registered) return
  registered = true
  registerJobKind(INDEX_PASSES_JOB, {
    worker: () =>
      new Worker(new URL('./page-passes.worker.ts', import.meta.url), {
        type: 'module',
        name: 'pdf-index-passes',
      }),
    handler: () => pagePassesJob,
  })
}

/**
 * Runs one page's passes. The page is copied to the worker, not transferred: a reader may hand the
 * same linework to another caller (copying its typed arrays is one memory copy). Cancel with
 * `signal` (rejects with an `AbortError`).
 */
export function runPagePasses(
  input: PagePassesInput,
  options: { runner?: JobRunner; signal: AbortSignal },
): Promise<PagePassesOutput> {
  registerIndexPassesJob()
  const { runner = jobRunner(), signal } = options
  return runner.run(INDEX_PASSES_JOB, input, { signal })
}
