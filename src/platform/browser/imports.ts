/**
 * Reading imported files in the browser (desktop app and build targets plan, D7): the `web` and
 * `shopify` targets' `ImportHost`. Bytes are read on the main thread (the browser reads a `File`
 * off it); images and PDF pages are decoded, drawn and encoded in the import worker
 * (`./raster/worker.ts`) above the `IMPORT_WORKERS` thresholds, else on the main thread.
 */
import { IMPORT_WORKERS } from '../../config/import-policy'
import type { ImportHost, ImportOptions, ImportSource } from '../platform'
import { type RasterWorkerPort, rasterClient } from './raster/client'
import { domSurfaces, encodeImageFile, offscreenSupported, pdfPagesOver } from './raster/encode'

const aborted = () => new DOMException('The import was aborted.', 'AbortError')

/** The whole file as bytes, reported chunk by chunk; a source that is no `File` is refused. */
async function readBytes(source: ImportSource, options: ImportOptions = {}): Promise<Uint8Array> {
  const { signal, onProgress } = options
  if (!(source instanceof Blob))
    throw new TypeError('The browser reads picked files only, not files by path.')
  if (signal?.aborted) throw aborted()
  const reader = source.stream().getReader()
  const cancel = () => void reader.cancel().catch(() => {})
  signal?.addEventListener('abort', cancel, { once: true })
  const chunks: Uint8Array[] = []
  let loaded = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (signal?.aborted) throw aborted()
      if (done) break
      chunks.push(value)
      loaded += value.byteLength
      onProgress?.(loaded, source.size)
    }
  } finally {
    signal?.removeEventListener('abort', cancel)
  }
  if (chunks.length === 1) return chunks[0]
  const bytes = new Uint8Array(loaded)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

/** A module worker of `./raster/worker.ts`; null where the page cannot start one usefully. */
function rasterWorkerFactory(): (() => RasterWorkerPort) | null {
  if (typeof Worker !== 'function' || !offscreenSupported()) return null
  // An absolute module URL of the build (`/assets/…`): resolves under `app://bundle/` as well.
  return () =>
    new Worker(new URL('./raster/worker.ts', import.meta.url), {
      type: 'module',
      name: 'auxx-import',
    }) as unknown as RasterWorkerPort
}

export function browserImportHost(
  createWorker: (() => RasterWorkerPort) | null = rasterWorkerFactory(),
): ImportHost {
  const raster = rasterClient({
    createWorker,
    policy: IMPORT_WORKERS,
    main: {
      encodeImage: (image, encoding) => encodeImageFile(domSurfaces, image, encoding),
      async openPdfPages(bytes) {
        const { openPdfPages } = await import('../../integrations/pdf')
        return pdfPagesOver(await openPdfPages(bytes), domSurfaces)
      },
    },
  })
  return { readBytes, ...raster }
}
