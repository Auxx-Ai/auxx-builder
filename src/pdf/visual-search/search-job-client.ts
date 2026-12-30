/**
 * The registration and the call of the `pdf.visual-search` job (`./search-job.ts`), apart from the
 * handler so the worker (`./search-job.worker.ts`) does not bundle its own URL.
 */
import { type JobRunner, jobRunner, registerJobKind } from '../../jobs'
import {
  VISUAL_SEARCH_JOB_KIND,
  type VisualSearchJobInput,
  type VisualSearchJobOutput,
  visualSearchJob,
} from './search-job'

let registered = false

/** Registers `pdf.visual-search` with its worker; again is a no-op. */
export function registerVisualSearchJob(): void {
  if (registered) return
  registered = true
  registerJobKind(VISUAL_SEARCH_JOB_KIND, {
    worker: () =>
      new Worker(new URL('./search-job.worker.ts', import.meta.url), {
        type: 'module',
        name: 'pdf-visual-search',
      }),
    handler: () => visualSearchJob,
  })
}

/**
 * Matches one page. The linework is copied to the worker, not transferred: a reader may keep the
 * same linework for another caller. Cancel with `signal` (rejects with an `AbortError`).
 */
export function runVisualSearchPage(
  input: VisualSearchJobInput,
  options: { runner?: JobRunner; signal: AbortSignal },
): Promise<VisualSearchJobOutput> {
  registerVisualSearchJob()
  const { runner = jobRunner(), signal } = options
  return runner.run(VISUAL_SEARCH_JOB_KIND, input, { signal })
}
