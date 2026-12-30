/**
 * The import worker's request handler (desktop app plan, D7): decodes, draws and encodes on
 * `OffscreenCanvas`es with the same steps as the page (`./encode.ts`). Dependencies are passed in
 * so a unit test can run it over a fake port and fake surfaces.
 */
import type { PdfPageRenderer } from '../../../integrations/pdf'
import { encodeImageFile, type PdfPageOps, pdfPagesOver, type RasterSurfaces } from './encode'
import type { RasterRequest, RasterResponse, RasterWorkerScope } from './protocol'
import { span } from '../../../telemetry'

export interface RasterWorkerDependencies {
  /** The worker's surfaces, or null when it has no usable `OffscreenCanvas`. */
  surfaces: RasterSurfaces | null
  /** Opens a PDF drawn in this worker; null when pdf.js cannot draw here (no `self.fonts`). */
  openPdfPages(bytes: Uint8Array): Promise<PdfPageRenderer | null>
}

const transferOf = (value: unknown): Transferable[] => {
  const bytes = (value as { bytes?: unknown } | null)?.bytes
  return bytes instanceof Uint8Array ? [bytes.buffer as ArrayBuffer] : []
}

export function installRasterWorker(
  scope: RasterWorkerScope,
  dependencies: RasterWorkerDependencies,
): void {
  let pdf: PdfPageOps | null = null
  const reply = (message: RasterResponse, transfer: Transferable[] = []) =>
    scope.postMessage(message, transfer)

  const run = async (request: RasterRequest): Promise<unknown> => {
    const surfaces = dependencies.surfaces
    if (!surfaces) return unsupported
    switch (request.op) {
      case 'encodeImage':
        return encodeImageFile(surfaces, request.image, request.encoding)
      case 'openPdf': {
        const renderer = await dependencies.openPdfPages(request.bytes)
        if (!renderer) return unsupported
        pdf = pdfPagesOver(renderer, surfaces)
        return { pageCount: pdf.pageCount }
      }
      case 'pageSize':
        return opened().pageSize(request.page)
      case 'encodePage':
        return opened().encodePage(request.page, request.size, request.encoding)
      case 'thumbnail':
        return opened().thumbnail(request.page, request.size)
    }
  }
  const opened = () => {
    if (!pdf) throw new Error('No PDF is open in this worker.')
    return pdf
  }

  scope.addEventListener('message', (event) => {
    const request = event.data
    span(`worker.raster-import.${request.op}`, () => run(request)).then(
      (value) => {
        if (value === unsupported) reply({ id: request.id, ok: false, unsupported: true })
        else reply({ id: request.id, ok: true, value }, transferOf(value))
      },
      (error: unknown) =>
        reply({
          id: request.id,
          ok: false,
          error: {
            name: error instanceof Error ? error.name : 'Error',
            message: error instanceof Error ? error.message : String(error),
          },
        }),
    )
  })
}

const unsupported = Symbol('unsupported')
