/**
 * Messages between the page and the import worker (`./worker.ts`). One worker serves one image or
 * one open PDF and is terminated after it, so a request needs no document id.
 */
import type { PdfPageSize } from '../../platform'
import type { EncodedRaster, RasterEncoding, RasterSize } from '../../raster'

export type RasterRequest =
  | { id: number; op: 'encodeImage'; image: Blob; encoding: RasterEncoding }
  | { id: number; op: 'openPdf'; bytes: Uint8Array }
  | { id: number; op: 'pageSize'; page: number }
  | { id: number; op: 'encodePage'; page: number; size: RasterSize; encoding: RasterEncoding }
  | { id: number; op: 'thumbnail'; page: number; size: RasterSize }

export interface RasterResults {
  encodeImage: EncodedRaster
  openPdf: { pageCount: number }
  pageSize: PdfPageSize
  encodePage: EncodedRaster
  thumbnail: string
}

export type RasterResponse =
  | { id: number; ok: true; value: unknown }
  /** `unsupported`: this worker cannot do it (no `OffscreenCanvas`, no fonts); run it on the page. */
  | { id: number; ok: false; unsupported: true }
  | { id: number; ok: false; error: { name: string; message: string } }

/** The worker's side of its port. */
export interface RasterWorkerScope {
  addEventListener(type: 'message', listener: (event: { data: RasterRequest }) => void): void
  postMessage(message: RasterResponse, transfer?: Transferable[]): void
}
