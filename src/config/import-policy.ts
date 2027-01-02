const KIB = 1024
const MIB = 1024 * KIB

/**
 * The largest IFC file the import reads, unpacked; a larger one is refused before it is read. The
 * text is held once while the elements are read. The largest file tried, 295 MiB, goes through the
 * whole import with a JavaScript heap of 1 GB (`src/import/ifc/large-files.local.test.ts`); not
 * measured in a browser yet. The desktop app runs the same engine, so it has the same limit.
 */
export const IFC_IMPORT_MAX_BYTES = 350 * MIB

/**
 * The largest stored file the properties of an IFC import are kept in; a larger one is several. A
 * design backup takes no larger file (`AUXX.maxAssetBytes`).
 */
export const IFC_PROPERTIES_PART_BYTES = 16 * MIB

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
