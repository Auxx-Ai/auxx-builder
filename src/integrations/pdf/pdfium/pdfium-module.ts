/**
 * PDFium as WebAssembly (`@embedpdf/pdfium`, PDFium BSD-3-Clause, wrapper MIT) for the PDFium
 * drawing reader prototype. Loaded lazily, once per thread, from the WASM bytes the caller fetches:
 * the browser worker from the build's hashed asset (`./pdfium-read.worker.ts`), Node from
 * `node_modules` (`./pdfium-node.ts`). The raw exports are called directly (no `cwrap`): one WASM
 * call per value read, no strings marshalled.
 *
 * Nothing on the page imports this module; only the worker and Node test support do.
 */

/** The raw PDFium exports read here (C functions taking and returning numbers and pointers). */
export type PdfiumExports = Record<string, (...args: number[]) => number>

/** A loaded PDFium: its exports and its heap, read through getters (the heap grows). */
export interface PdfiumModule {
  X: PdfiumExports
  heapU8(): Uint8Array
  heapF32(): Float32Array
  heapF64(): Float64Array
  heapU32(): Uint32Array
  /** A scratch area of 1 KB for out-parameters (one module, used by one caller at a time). */
  scratch: number
}

type InitModule = (overrides: { wasmBinary: ArrayBuffer }) => Promise<{
  pdfium: {
    wasmExports: Record<string, unknown>
    HEAPU8: Uint8Array
    HEAPF32: Float32Array
    HEAPF64: Float64Array
    HEAPU32: Uint32Array
  }
}>

let loading: Promise<PdfiumModule> | null = null

/**
 * PDFium, loaded on first call from `wasm()` (the module's bytes) and kept for the thread. A
 * failed load is forgotten so the next call tries again.
 */
export function loadPdfium(wasm: () => Promise<ArrayBuffer>): Promise<PdfiumModule> {
  loading ??= (async () => {
    const [{ init }, wasmBinary] = await Promise.all([
      import('@embedpdf/pdfium') as unknown as Promise<{ init: InitModule }>,
      wasm(),
    ])
    const loaded = await init({ wasmBinary })
    const P = loaded.pdfium
    const X = P.wasmExports as PdfiumExports
    X.PDFiumExt_Init()
    return {
      X,
      heapU8: () => P.HEAPU8,
      heapF32: () => P.HEAPF32,
      heapF64: () => P.HEAPF64,
      heapU32: () => P.HEAPU32,
      scratch: X.malloc(1024),
    }
  })().catch((error: unknown) => {
    loading = null
    throw error
  })
  return loading
}
