/**
 * The worker of the `pdf.pdfium-read` job (`./pdfium-job.ts`), started by the job runner. PDFium's
 * WASM is the build's hashed asset (Vite `?url`), fetched here on the first job and instantiated
 * from its bytes (no streaming compile, so the desktop app's `app://` files load as the web's do).
 */
import { serveJobs } from '../../../jobs'
import { fetchBytes } from '../fetch-bytes'
import { pdfiumReadHandler } from './pdfium-job'
import { loadPdfium } from './pdfium-module'
import { startWorkerTelemetry } from '../../../telemetry'

startWorkerTelemetry('pdfium-read')

serveJobs({
  'pdf.pdfium-read': pdfiumReadHandler(() =>
    loadPdfium(async () => {
      const { default: url } = await import('@embedpdf/pdfium/pdfium.wasm?url')
      return fetchBytes(url, 'Unable to load PDFium.')
    }),
  ),
})
