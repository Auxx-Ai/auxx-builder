/**
 * The `pdf.similar-index` job: the slow half of Hide similar's `similarIndex`, a page's objects
 * (`similarPageObjects`), in a worker of the app's job runner, in process where no worker runs
 * (unit tests, Node). The objects are flat arrays and come back transferred; the page is copied
 * there (the linework cache keeps it). A cold index takes 0.35 to 1.9 s on a dense sheet, which on
 * the main thread freezes the page.
 *
 * `PageFacts` holds a segment grid and closures, so it cannot come back: `similarIndexFrom` makes it
 * again here, in tens of ms. Timed like `pdf.snap-classes`, of which this is about the size.
 */
import { snapClassesTimeoutMs } from '../../config/pdf-policy'
import type { PageLinework } from '../../integrations/pdf/linework'
import type { PdfTextRun } from '../../integrations/pdf/text'
import { type JobHandler, type JobRunner, jobRunner, registerJobKind } from '../../jobs'
import {
  type SimilarPage,
  similarIndexFrom,
  similarIndexKnown,
  similarPageObjects,
  similarPageReason,
} from '../drawing/similar'
import type { SimilarObjects } from '../drawing/similar-objects'

export const SIMILAR_INDEX_JOB = 'pdf.similar-index' as const

export interface SimilarIndexJobInput {
  linework: PageLinework
  /** One `SNAP_CLASS` per segment of this reading. */
  classes: Uint8Array
  runs?: readonly PdfTextRun[]
}

export interface SimilarIndexJobOutput {
  objects: SimilarObjects
  /** Time reading the objects, ms. */
  ms: number
}

declare module '../../jobs/types' {
  interface JobKinds {
    'pdf.similar-index': { input: SimilarIndexJobInput; output: SimilarIndexJobOutput }
  }
}

/** The handler (worker and in process). */
export const similarIndexJob: JobHandler<'pdf.similar-index'> = (input, context) => {
  // Started: the caller's time limit counts from here, not from the queue.
  context.progress(0, 1)
  const start = performance.now()
  const objects = similarPageObjects(input)
  return { objects, ms: performance.now() - start }
}

let registered = false

/** Registers `pdf.similar-index` with its worker; again is a no-op. */
export function registerSimilarIndexJob(): void {
  if (registered) return
  registered = true
  registerJobKind(SIMILAR_INDEX_JOB, {
    worker: () =>
      new Worker(new URL('./similar-index.worker.ts', import.meta.url), {
        type: 'module',
        name: 'pdf-similar-index',
      }),
    handler: () => similarIndexJob,
  })
}

/** Runs one page's objects; a job running past `timeoutMs` from its start is cancelled. */
export function runSimilarIndex(
  input: SimilarIndexJobInput,
  options: { runner?: JobRunner; timeoutMs?: number } = {},
): Promise<SimilarIndexJobOutput> {
  registerSimilarIndexJob()
  const { runner = jobRunner(), timeoutMs = snapClassesTimeoutMs(input.linework.segmentCount) } =
    options
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const started = () => {
    timer ??= setTimeout(() => controller.abort(), timeoutMs)
  }
  return runner
    .run(SIMILAR_INDEX_JOB, input, { signal: controller.signal, onProgress: started })
    .finally(() => clearTimeout(timer))
}

const preparing = new WeakMap<PageLinework, Promise<void>>()

/**
 * Reads a page for `similarIndex` in a worker, once per reading. Never rejects: a page it could not
 * read goes on as before, and `similarIndex` reads it where it is asked. A page with a reason to
 * give, or read already, starts no job.
 */
export function prepareSimilarIndex(
  page: SimilarPage,
  options: { runner?: JobRunner } = {},
): Promise<void> {
  if (similarIndexKnown(page) || similarPageReason(page)) return Promise.resolve()
  const running = preparing.get(page.linework)
  if (running) return running
  const reading = runSimilarIndex(page, options)
    .then(
      ({ objects }) => void similarIndexFrom(page, objects),
      () => {},
    )
    .finally(() => preparing.delete(page.linework))
  preparing.set(page.linework, reading)
  return reading
}
