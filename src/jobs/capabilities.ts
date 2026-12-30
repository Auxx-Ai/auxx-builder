/**
 * Where a job kind can run (the `IMPORT_WORKERS` fallback rule of `DT-4`): in its worker when the
 * page has `Worker` and whatever the kind says its worker needs, else its handler runs on the main
 * thread with the same steps, without starting a worker. The page's features stand for the
 * worker's, as for the import worker (`src/platform/browser/raster/`).
 */

/** What a kind's worker needs besides `Worker` (`registerJobKind(kind, { needs })`). */
export interface JobNeeds {
  /** Draws on an `OffscreenCanvas` with a 2D context (pdf.js renders, as `pdf.compare`). */
  offscreenCanvas?: boolean
}

/** What this page offers. */
export interface JobCapabilities {
  worker: boolean
  offscreenCanvas: boolean
}

/** An `OffscreenCanvas` that gives a 2D context (the import worker's test, without encoding). */
export function offscreenCanvasSupported(): boolean {
  if (typeof OffscreenCanvas !== 'function') return false
  try {
    return new OffscreenCanvas(1, 1).getContext('2d') !== null
  } catch {
    return false
  }
}

export function detectJobCapabilities(): JobCapabilities {
  return { worker: typeof Worker === 'function', offscreenCanvas: offscreenCanvasSupported() }
}

/** True when `registration` runs in its worker here; false runs its handler on the main thread. */
export function runsInWorker(
  registration: { worker?: unknown; needs?: JobNeeds },
  capabilities: JobCapabilities,
): boolean {
  if (!registration.worker || !capabilities.worker) return false
  return !registration.needs?.offscreenCanvas || capabilities.offscreenCanvas
}
