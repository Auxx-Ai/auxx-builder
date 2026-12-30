/**
 * The annotation reader off the main thread (PDF-4 brief, decision 2): the import reads the raw
 * annotations (`./annotations`) as the `pdf.annotations` job (`./annotations-job.ts`) while the
 * pages show as before. The job runner starts its worker (`./annotations.worker.ts`), passes on
 * progress per page and the result or the refusal, and ends the worker when it has been idle; where
 * the page has no `Worker`, the same reader runs on the main thread.
 *
 * `readPdfAnnotationsInWorker(bytes, options)` sends the bytes (transferred: pass a copy when the
 * caller still needs them) and resolves with the file's annotations. `readPdfFormFieldsInWorker`
 * reads the file's form fields (`./form-fields`, docs/plans/editor/pdf-forms.md `FORM-a`) as the
 * `pdf.form-fields` job of the same worker module.
 */
import { JOB_WORKER_ERROR, type JobRunner, jobRunner, registerJobKind } from '../../jobs'
import type { PdfRawAnnotationFile } from './annotations'
import { ANNOTATIONS_JOB, annotationsJob, FORM_FIELDS_JOB, formFieldsJob } from './annotations-job'
import type { PdfFormFields } from './form-fields'

/** Refusal when the worker fails to start or dies. */
export const PDF_ANNOTATIONS_WORKER_REASON = 'The PDF annotations could not be read.'

/** Refusal when the form fields' worker fails to start or dies. */
export const PDF_FORM_FIELDS_WORKER_REASON = 'The PDF form fields could not be read.'

let registered = false

/** Registers `pdf.annotations` and `pdf.form-fields` with their worker; again is a no-op. */
export function registerAnnotationsJob(): void {
  if (registered) return
  registered = true
  registerJobKind(ANNOTATIONS_JOB, {
    worker: () =>
      new Worker(new URL('./annotations.worker.ts', import.meta.url), {
        type: 'module',
        name: 'pdf-annotations',
      }),
    handler: () => annotationsJob,
  })
  registerJobKind(FORM_FIELDS_JOB, {
    worker: () =>
      new Worker(new URL('./annotations.worker.ts', import.meta.url), {
        type: 'module',
        name: 'pdf-form-fields',
      }),
    handler: () => formFieldsJob,
  })
}

export interface ReadPdfAnnotationsInWorkerOptions {
  onProgress?: (done: number, total: number) => void
  /** Aborting ends the job and rejects with the signal's reason. */
  signal?: AbortSignal
  /** Default the app's runner (`jobRunner()`); tests pass their own. */
  runner?: JobRunner
}

/**
 * Reads the annotations of the PDF in `bytes` in a worker (the buffer is transferred). Rejects
 * with an `Error` naming the refusal (`PDF_ANNOTATIONS_UNREADABLE_REASON` for a file pdf-lib
 * cannot read, `PDF_ANNOTATIONS_WORKER_REASON` when the worker fails).
 */
export async function readPdfAnnotationsInWorker(
  bytes: Uint8Array,
  options: ReadPdfAnnotationsInWorkerOptions = {},
): Promise<PdfRawAnnotationFile> {
  const { onProgress, signal, runner = jobRunner() } = options
  if (signal?.aborted) throw signal.reason
  registerAnnotationsJob()
  try {
    return await runner.run(
      ANNOTATIONS_JOB,
      { bytes },
      { signal, onProgress, transfer: [bytes.buffer as ArrayBuffer] },
    )
  } catch (error) {
    // The runner cancels with an `AbortError`; the caller gets its own reason, as before.
    if (signal?.aborted) throw signal.reason
    if (error instanceof Error && error.name === JOB_WORKER_ERROR)
      throw new Error(PDF_ANNOTATIONS_WORKER_REASON)
    throw error
  }
}

export interface ReadPdfFormFieldsInWorkerOptions {
  /** Aborting ends the job and rejects with the signal's reason. */
  signal?: AbortSignal
  /** Default the app's runner (`jobRunner()`); tests pass their own. */
  runner?: JobRunner
}

/**
 * Reads the form fields of the PDF in `bytes` in a worker (the buffer is transferred: pass a copy
 * when the caller still needs them). Rejects with an `Error` naming the refusal
 * (`PDF_FORM_FIELDS_UNREADABLE_REASON` for a file pdf-lib cannot read,
 * `PDF_FORM_FIELDS_WORKER_REASON` when the worker fails).
 */
export async function readPdfFormFieldsInWorker(
  bytes: Uint8Array,
  options: ReadPdfFormFieldsInWorkerOptions = {},
): Promise<PdfFormFields> {
  const { signal, runner = jobRunner() } = options
  if (signal?.aborted) throw signal.reason
  registerAnnotationsJob()
  try {
    return await runner.run(
      FORM_FIELDS_JOB,
      { bytes },
      { signal, transfer: [bytes.buffer as ArrayBuffer] },
    )
  } catch (error) {
    if (signal?.aborted) throw signal.reason
    if (error instanceof Error && error.name === JOB_WORKER_ERROR)
      throw new Error(PDF_FORM_FIELDS_WORKER_REASON)
    throw error
  }
}
