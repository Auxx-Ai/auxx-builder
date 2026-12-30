/**
 * The `pdf.annotations` job (PDF-4 brief, decision 2; moved onto `src/jobs/` in PDF-5 `P5-b`): the
 * raw annotations of a PDF (`./annotations`), read off the main thread while the pages show as
 * before. Progress is per page; a file pdf-lib cannot read fails with
 * `PDF_ANNOTATIONS_UNREADABLE_REASON`.
 *
 * The same worker serves `pdf.form-fields` (`FORM-a`): the AcroForm fields of a PDF
 * (`./form-fields`), read beside the annotations.
 *
 * This module has no worker URL, so the worker (`./annotations.worker.ts`) bundles it without
 * itself; the registration and the call (`readPdfAnnotationsInWorker`) are in
 * `./annotations-worker.ts`.
 */
import type { JobHandler } from '../../jobs'
import { type PdfRawAnnotationFile, readPdfAnnotations } from './annotations'
import { type PdfFormFields, readPdfFormFields } from './form-fields'

export interface PdfAnnotationsJobInput {
  /** The PDF's bytes (transferred). */
  bytes: Uint8Array
}

declare module '../../jobs/types' {
  interface JobKinds {
    'pdf.annotations': { input: PdfAnnotationsJobInput; output: PdfRawAnnotationFile }
    'pdf.form-fields': { input: PdfAnnotationsJobInput; output: PdfFormFields }
  }
}

export const ANNOTATIONS_JOB = 'pdf.annotations' as const

export const annotationsJob: JobHandler<'pdf.annotations'> = ({ bytes }, { progress }) =>
  readPdfAnnotations(bytes, { onProgress: progress })

export const FORM_FIELDS_JOB = 'pdf.form-fields' as const

export const formFieldsJob: JobHandler<'pdf.form-fields'> = ({ bytes }) => readPdfFormFields(bytes)
