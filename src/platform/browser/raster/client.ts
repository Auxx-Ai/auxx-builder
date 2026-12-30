/**
 * The page's side of the import worker (desktop app plan, D7): `ImportHost.encodeImage` and
 * `openPdfPages` in a worker where the browser can, else on the main thread with the same steps
 * (`./encode.ts`). A worker that cannot do the work (no `OffscreenCanvas`, no worker fonts) or
 * fails before it answers hands the request to the main thread; a refusal of the file itself (an
 * unreadable image, a password) is the answer.
 */
import type { ImportOptions, PdfPages, PdfPageSize } from '../../platform'
import type { EncodedRaster, RasterEncoding } from '../../raster'
import type { PdfPageOps } from './encode'
import type { RasterRequest, RasterResponse, RasterResults } from './protocol'

/** A started import worker, as the client uses it (a `Worker`, or a fake in tests). */
export interface RasterWorkerPort {
  postMessage(message: RasterRequest, transfer?: Transferable[]): void
  addEventListener(type: 'message', listener: (event: { data: RasterResponse }) => void): void
  addEventListener(type: 'error', listener: (event: unknown) => void): void
  terminate(): void
}

/** The main-thread path, also the fallback. */
export interface MainThreadRaster {
  encodeImage(image: Blob, encoding: RasterEncoding): Promise<EncodedRaster>
  openPdfPages(bytes: Uint8Array): Promise<PdfPageOps>
}

export interface RasterClientOptions {
  /** Starts a worker; null where the browser has no module workers or no `OffscreenCanvas`. */
  createWorker: (() => RasterWorkerPort) | null
  main: MainThreadRaster
  /** `IMPORT_WORKERS`. */
  policy: { imageMinBytes: number; pdfPages: boolean }
}

const abortError = () => new DOMException('The import was aborted.', 'AbortError')

/** The worker could not do the request (unsupported, or it failed before answering). */
class WorkerUnavailable extends Error {}

const rebuilt = (error: { name: string; message: string }): Error => {
  if (error.name === 'AbortError') return new DOMException(error.message, 'AbortError')
  const out = new Error(error.message)
  out.name = error.name
  return out
}

/** One worker and its requests in flight. */
class WorkerSession {
  private next = 1
  private readonly pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: unknown) => void }
  >()
  private failed = false

  constructor(private readonly port: RasterWorkerPort) {
    port.addEventListener('message', ({ data }) => {
      const waiting = this.pending.get(data.id)
      if (!waiting) return
      this.pending.delete(data.id)
      if (data.ok) waiting.resolve(data.value)
      else if ('unsupported' in data) waiting.reject(new WorkerUnavailable())
      else waiting.reject(rebuilt(data.error))
    })
    // A worker that does not load (blocked, offline) or dies: everything waiting goes elsewhere.
    port.addEventListener('error', () => {
      this.failed = true
      for (const waiting of this.pending.values()) waiting.reject(new WorkerUnavailable())
      this.pending.clear()
    })
  }

  request<K extends RasterRequest['op']>(
    op: K,
    body: Omit<Extract<RasterRequest, { op: K }>, 'id' | 'op'>,
    signal?: AbortSignal,
  ): Promise<RasterResults[K]> {
    if (this.failed) return Promise.reject(new WorkerUnavailable())
    if (signal?.aborted) return Promise.reject(abortError())
    const id = this.next++
    return new Promise<RasterResults[K]>((resolve, reject) => {
      const onAbort = () => {
        this.pending.delete(id)
        reject(abortError())
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      this.pending.set(id, {
        resolve: (value) => {
          signal?.removeEventListener('abort', onAbort)
          resolve(value as RasterResults[K])
        },
        reject: (error) => {
          signal?.removeEventListener('abort', onAbort)
          reject(error)
        },
      })
      this.port.postMessage({ ...body, op, id } as unknown as RasterRequest)
    })
  }

  terminate() {
    this.failed = true
    this.port.terminate()
    for (const waiting of this.pending.values()) waiting.reject(abortError())
    this.pending.clear()
  }
}

/** Runs `work` and rejects at once when `signal` aborts (the work's result is then dropped). */
function abortable<T>(work: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return work
  if (signal.aborted) return Promise.reject(abortError())
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError())
    signal.addEventListener('abort', onAbort, { once: true })
    work.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

export function rasterClient(options: RasterClientOptions) {
  const { createWorker, main, policy } = options

  const encodeImage = async (
    image: Blob,
    encoding: RasterEncoding,
    { signal }: ImportOptions = {},
  ): Promise<EncodedRaster> => {
    if (signal?.aborted) throw abortError()
    if (createWorker && image.size >= policy.imageMinBytes) {
      const session = new WorkerSession(createWorker())
      const onAbort = () => session.terminate()
      signal?.addEventListener('abort', onAbort, { once: true })
      try {
        return await session.request('encodeImage', { image, encoding }, signal)
      } catch (error) {
        if (!(error instanceof WorkerUnavailable)) throw error
      } finally {
        signal?.removeEventListener('abort', onAbort)
        session.terminate()
      }
    }
    return abortable(main.encodeImage(image, encoding), signal)
  }

  const onMainThread = async (bytes: Uint8Array, signal?: AbortSignal): Promise<PdfPages> => {
    const pages = await abortable(main.openPdfPages(bytes), signal)
    return {
      pageCount: pages.pageCount,
      pageSize: (page) => pages.pageSize(page),
      encodePage: (page, size, encoding, { signal }: ImportOptions = {}) =>
        abortable(pages.encodePage(page, size, encoding), signal),
      thumbnail: (page, size) => pages.thumbnail(page, size),
      close: () => pages.close(),
    }
  }

  const openPdfPages = async (
    bytes: Uint8Array,
    { signal }: ImportOptions = {},
  ): Promise<PdfPages> => {
    if (signal?.aborted) throw abortError()
    if (!createWorker || !policy.pdfPages) return onMainThread(bytes, signal)
    const session = new WorkerSession(createWorker())
    const onAbort = () => session.terminate()
    signal?.addEventListener('abort', onAbort, { once: true })
    let pageCount: number
    try {
      // A copy goes to the worker; the page keeps `bytes` for the main-thread fallback.
      ;({ pageCount } = await session.request('openPdf', { bytes }, signal))
    } catch (error) {
      session.terminate()
      if (!(error instanceof WorkerUnavailable)) throw error
      return onMainThread(bytes, signal)
    } finally {
      signal?.removeEventListener('abort', onAbort)
    }
    const failure = (error: unknown) => {
      // The worker died after it opened the file: the page cannot be drawn now.
      if (error instanceof WorkerUnavailable)
        throw new Error('This page of the PDF could not be drawn.')
      throw error
    }
    return {
      pageCount,
      pageSize: (page): Promise<PdfPageSize> =>
        session.request('pageSize', { page }).catch(failure),
      encodePage: (page, size, encoding, { signal }: ImportOptions = {}) =>
        session.request('encodePage', { page, size, encoding }, signal).catch(failure),
      thumbnail: (page, size) => session.request('thumbnail', { page, size }).catch(failure),
      close: () => session.terminate(),
    }
  }

  return { encodeImage, openPdfPages }
}
