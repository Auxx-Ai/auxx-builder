/**
 * The `pdf.overlay` job: the overlay writer (`./writer.ts`) off the main thread. Bytes in (each
 * source file once, transferred), the new PDF's bytes out (transferred), or the refusal naming the
 * page that cannot be embedded.
 *
 * This module has no worker URL, so the worker bundles it without itself; the registration and the
 * call (`runOverlayJob`) are in `./index.ts`.
 */
import type { JobHandler } from '../../jobs'
import { type OverlayWriterInput, type OverlayWriterOutput, writeOverlayPdf } from './writer'

declare module '../../jobs/types' {
  interface JobKinds {
    'pdf.overlay': { input: OverlayWriterInput; output: OverlayWriterOutput }
  }
}

export const OVERLAY_JOB = 'pdf.overlay' as const

/** The handler: progress per input page embedded. */
export const overlayJob: JobHandler<typeof OVERLAY_JOB> = (input, { signal, progress }) =>
  writeOverlayPdf(input, { signal, onProgress: progress })
