/**
 * The import worker's entry (desktop app plan, D7), started by `./client.ts` as a module worker.
 * pdf.js is loaded only when a PDF is opened. It parses in this worker's thread: its `PDFWorker`
 * reads `window.location` to start a parsing worker, which throws here, so it falls back to its
 * "fake worker" (as in `drawing-pool.worker.ts`).
 */
import { offscreenSupported, offscreenSurfaces } from './encode'
import { installRasterWorker } from './handler'
import type { RasterWorkerScope } from './protocol'
import { startWorkerTelemetry } from '../../../telemetry'

startWorkerTelemetry('raster-import')

installRasterWorker(globalThis as unknown as RasterWorkerScope, {
  surfaces: offscreenSupported() ? offscreenSurfaces : null,
  async openPdfPages(bytes) {
    const { openPdfPages, workerDrawing } = await import('../../../integrations/pdf')
    const drawing = workerDrawing()
    return drawing ? openPdfPages(bytes, drawing) : null
  },
})
