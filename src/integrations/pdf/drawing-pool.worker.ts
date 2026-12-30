/**
 * A drawing worker's entry (`./drawing-pool-worker.ts`), started by the pool (`./drawing-pool.ts`)
 * as a module worker; it serves every file the pool sends it. pdf.js is loaded when the first file
 * arrives and parses each file in this same thread: its `PDFWorker` reads `window.location` to
 * start a parsing worker, which throws in a worker, so it falls back to its "fake worker" (the
 * parser imported here, over a loopback port). Everything pdf.js parses and draws for these files
 * therefore lives in this worker's memory, which `./region-drawing.ts` frees by cleaning pages
 * (`PDF_PAGE_CLEANUP`).
 */
import { installDrawingWorker } from './drawing-pool-worker'
import type { DrawingWorkerScope } from './drawing-pool-protocol'
import { startWorkerTelemetry } from '../../telemetry'

startWorkerTelemetry('drawing-pool')

installDrawingWorker(globalThis as unknown as DrawingWorkerScope, {
  async open(bytes) {
    const { openPdfRegions, workerDrawing } = await import('./index')
    const drawing = workerDrawing()
    return drawing ? openPdfRegions(bytes, drawing) : null
  },
})
