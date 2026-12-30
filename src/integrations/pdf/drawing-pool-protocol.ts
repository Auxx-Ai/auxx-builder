/**
 * Messages between the app's drawing pool (`./drawing-pool.ts`) and one drawing worker
 * (`./drawing-pool-worker.ts`), version 2. A worker serves many files, each named by its `fileKey`
 * (the key the app's caches use for the drawn file): it opens a file once, keeps it open while it
 * fits its document budget, and draws many regions of it at once. `id` ties a job's answer to its
 * request, so a late answer of a cancelled job is dropped.
 */
import type { PdfTileRequest } from './reader'

/**
 * A job as posted: the request without its signal (cancellation is the `cancel` message), its
 * priority (the pool's queue orders by it) and its `onHiddenDrawn` (the answer is `hiddenApplied`
 * of `drawn`). A `hidden` mask is plain data and is cloned with the job.
 */
export type PdfDrawJob = Omit<PdfTileRequest, 'signal' | 'priority' | 'onHiddenDrawn'>

export type DrawingRequest =
  /**
   * Opens `fileKey` from `file`: the asset store's `Blob` (cloned as a handle, no copy of the
   * bytes on the way), or bytes transferred to the worker.
   */
  | { type: 'open'; fileKey: string; file: Blob | Uint8Array }
  | { type: 'draw'; id: number; fileKey: string; job: PdfDrawJob }
  | { type: 'cancel'; id: number }
  /** Closes `fileKey` (after its drawings end): its last reader is gone. */
  | { type: 'close'; fileKey: string }

export type DrawingResponse =
  | { type: 'opened'; fileKey: string; pageCount: number }
  /** The file did not open here (the pool draws it on the main thread). */
  | { type: 'open-failed'; fileKey: string; reason: string }
  /** This worker cannot draw at all: no `OffscreenCanvas` or fonts here (Safari, older engines). */
  | { type: 'unavailable'; reason: string }
  /** The worker closed `fileKey` on its own, to keep within its document budget. */
  | { type: 'closed'; fileKey: string }
  /** A draw for a file this worker does not have open (it closed it meanwhile): asked again. */
  | { type: 'missing'; id: number; fileKey: string }
  /**
   * The bitmap, transferred. `hiddenApplied` answers a job with a `hidden` mask: false when the list
   * drawn did not match it and the page was drawn whole (`PdfTileRequest.onHiddenDrawn`).
   */
  | { type: 'drawn'; id: number; bitmap: ImageBitmap; hiddenApplied?: boolean }
  | { type: 'cancelled'; id: number }
  | { type: 'failed'; id: number; error: { name: string; message: string } }

/** A started drawing worker, as the pool uses it (a `Worker`, or a fake in tests). */
export interface DrawingWorkerPort {
  postMessage(message: DrawingRequest, transfer?: Transferable[]): void
  addEventListener(type: 'message', listener: (event: { data: DrawingResponse }) => void): void
  addEventListener(type: 'error' | 'messageerror', listener: (event: unknown) => void): void
  terminate(): void
}

/** The worker's side of its port (`self` in the worker module). */
export interface DrawingWorkerScope {
  addEventListener(type: 'message', listener: (event: { data: DrawingRequest }) => void): void
  postMessage(message: DrawingResponse, transfer?: Transferable[]): void
}
