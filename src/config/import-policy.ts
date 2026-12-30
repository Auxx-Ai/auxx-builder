const KIB = 1024

/**
 * Which imports run in a Web Worker (desktop app and build targets plan, D7). Below a threshold the
 * work runs on the main thread, where it is shorter than starting a worker; both paths give the
 * same result. Measured October 12, 2026 (`tests/benchmark/import-workers.spec.ts`, desktop
 * handoff): starting a worker and loading its module added about 50 ms to a 6000 × 4000 JPEG (dev
 * server, Chromium). The desktop app uses the same thresholds and the same Web Workers: a native
 * path (`sharp` in a Node worker thread) was measured slower and cannot store the same bytes
 * (handoff).
 */
export const IMPORT_WORKERS = Object.freeze({
  /** Image files from this size on are decoded, scaled and encoded in a worker. */
  imageMinBytes: 256 * KIB,
  /** PDF pages for an underlay (and the page dialog's thumbnails) are drawn in a worker. */
  pdfPages: true,
})
