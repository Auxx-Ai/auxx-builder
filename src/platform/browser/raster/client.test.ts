import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PdfCanvas, PdfPageRenderer } from '../../../integrations/pdf'
import { IMPORT_WORKERS } from '../../../config/import-policy'
import { RASTER_DECODE_ERROR, type RasterEncoding } from '../../raster'
import { type MainThreadRaster, type RasterWorkerPort, rasterClient } from './client'
import { encodeImageFile, pdfPagesOver, type RasterSurfaces } from './encode'
import { installRasterWorker, type RasterWorkerDependencies } from './handler'
import type { RasterRequest, RasterResponse, RasterWorkerScope } from './protocol'

/*
 * The import worker against the main-thread path (desktop app plan, D7: "the import workers'
 * results equal the main-thread results"). Node has no canvas, so both paths draw on recording
 * fake surfaces whose "encoder" writes out every drawing call: equal bytes mean the same steps on
 * the same picture. The browser comparison of real pixels is `tests/benchmark/import-workers`.
 */

/** A canvas that records what is drawn on it. */
function fakeCanvas(width: number, height: number) {
  const ops: string[] = []
  const context = {
    set fillStyle(value: string) {
      ops.push(`fill ${value}`)
    },
    fillRect: (...args: number[]) => ops.push(`rect ${args.join(',')}`),
    set imageSmoothingEnabled(value: boolean) {
      ops.push(`smooth ${value}`)
    },
    set imageSmoothingQuality(value: string) {
      ops.push(`quality ${value}`)
    },
    drawImage: (picture: { label?: string; ops?: string[] }, ...args: number[]) =>
      ops.push(`draw ${picture.label ?? picture.ops?.join('|')} ${args.join(',')}`),
  }
  return { width, height, ops, getContext: () => context }
}

/** Surfaces over fake canvases; `pad` makes an encoded PNG that many bytes larger. */
function fakeSurfaces(pad = 0): RasterSurfaces {
  return {
    canvas: (size) => fakeCanvas(size.widthPx, size.heightPx) as unknown as PdfCanvas,
    async encode(canvas, mime, quality) {
      const { width, height, ops } = canvas as unknown as ReturnType<typeof fakeCanvas>
      const text = JSON.stringify({ mime, quality, width, height, ops })
      const bytes = new TextEncoder().encode(text)
      return mime === 'image/png' ? new Uint8Array([...bytes, ...new Uint8Array(pad)]) : bytes
    },
    async dataUrl(canvas) {
      return `data:image/png;base64,${btoa((canvas as unknown as { ops: string[] }).ops.join('|'))}`
    },
  }
}

/** A PDF of two pages drawn as labelled rectangles. */
function fakeRenderer(): PdfPageRenderer & { closed: boolean } {
  const renderer = {
    pageCount: 2,
    closed: false,
    pageSize: async (page: number) => ({ page, widthMm: 431.8, heightMm: 279.4 }),
    async renderInto(page: number, canvas: PdfCanvas) {
      if (page > 2) throw new Error('This page of the PDF could not be drawn.')
      const context = canvas.getContext('2d') as unknown as ReturnType<
        ReturnType<typeof fakeCanvas>['getContext']
      >
      context.fillStyle = '#ffffff'
      context.fillRect(0, 0, canvas.width, canvas.height)
      context.drawImage({ label: `page ${page}` }, 0, 0)
    },
    setFormValues() {},
    setEditingField() {},
    close() {
      renderer.closed = true
    },
  }
  return renderer
}

/** An image "file": its content names its pixel size, or `broken`. */
const imageFile = (width: number, height: number, bytes = 300 * 1024) =>
  new Blob([`${width}x${height}`, new Uint8Array(bytes)], { type: 'image/png' })

const ENCODING: RasterEncoding = {
  maxSidePx: 4096,
  mime: 'image/png',
  jpegAboveBytes: 8 * 1024 * 1024,
  jpegQuality: 0.85,
}

/** A worker port running the real handler in this thread, messages delivered asynchronously. */
function inProcessWorker(dependencies: RasterWorkerDependencies) {
  const toWorker: ((event: { data: RasterRequest }) => void)[] = []
  const toPage: ((event: { data: RasterResponse }) => void)[] = []
  const errors: ((event: unknown) => void)[] = []
  const state = { terminated: false, requests: [] as RasterRequest[] }
  const scope: RasterWorkerScope = {
    addEventListener: (_type, listener) => void toWorker.push(listener),
    postMessage: (message) =>
      void setTimeout(() => {
        if (!state.terminated) for (const listener of toPage) listener({ data: message })
      }),
  }
  installRasterWorker(scope, dependencies)
  const port: RasterWorkerPort = {
    postMessage(message) {
      state.requests.push(message)
      setTimeout(() => {
        if (!state.terminated) for (const listener of toWorker) listener({ data: message })
      })
    },
    addEventListener: ((type: 'message' | 'error', listener: (event: unknown) => void) => {
      if (type === 'message') toPage.push(listener)
      else errors.push(listener)
    }) as RasterWorkerPort['addEventListener'],
    terminate() {
      state.terminated = true
    },
  }
  return { port, state, fail: () => errors.forEach((listener) => listener({})) }
}

function setup(options: { workerSurfaces?: RasterSurfaces | null; workerPdf?: boolean } = {}) {
  const surfaces = fakeSurfaces()
  const workers: ReturnType<typeof inProcessWorker>[] = []
  const main: MainThreadRaster = {
    encodeImage: vi.fn((image, encoding) => encodeImageFile(surfaces, image, encoding)),
    openPdfPages: vi.fn(async () => pdfPagesOver(fakeRenderer(), surfaces)),
  }
  const client = rasterClient({
    createWorker: () => {
      const worker = inProcessWorker({
        surfaces: options.workerSurfaces === undefined ? fakeSurfaces() : options.workerSurfaces,
        openPdfPages: async (bytes) => {
          if (bytes[0] === 0x00) throw new Error('This file could not be read as a PDF.')
          return options.workerPdf === false ? null : fakeRenderer()
        },
      })
      workers.push(worker)
      return worker.port
    },
    main,
    policy: IMPORT_WORKERS,
  })
  const mainOnly = rasterClient({ createWorker: null, main, policy: IMPORT_WORKERS })
  return { client, mainOnly, main, workers }
}

beforeEach(() => {
  vi.stubGlobal('createImageBitmap', async (blob: Blob) => {
    const text = await blob.slice(0, 32).text()
    const match = /^(\d+)x(\d+)/.exec(text)
    if (!match) throw new Error('bad image')
    return { width: Number(match[1]), height: Number(match[2]), label: text, close() {} }
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the import worker client', () => {
  it('encodes an image in the worker exactly as on the main thread', async () => {
    const { client, mainOnly, main, workers } = setup()
    const file = imageFile(6000, 4000)
    const viaWorker = await client.encodeImage(file, ENCODING)
    expect(workers).toHaveLength(1)
    expect(workers[0].state.terminated).toBe(true)
    expect(main.encodeImage).not.toHaveBeenCalled()
    const onMain = await mainOnly.encodeImage(file, ENCODING)
    expect(viaWorker).toEqual(onMain)
    expect(viaWorker).toMatchObject({
      widthPx: 4096,
      heightPx: 2731,
      mime: 'image/png',
      sourceWidthPx: 6000,
      sourceHeightPx: 4000,
    })
  })

  it('stores a PNG above the limit as JPEG on both paths', async () => {
    const big = fakeSurfaces(10)
    const encoding = { ...ENCODING, jpegAboveBytes: 50 }
    const main: MainThreadRaster = {
      encodeImage: (image, e) => encodeImageFile(big, image, e),
      openPdfPages: async () => pdfPagesOver(fakeRenderer(), big),
    }
    const client = rasterClient({
      createWorker: () =>
        inProcessWorker({ surfaces: fakeSurfaces(10), openPdfPages: async () => null }).port,
      main,
      policy: IMPORT_WORKERS,
    })
    const viaWorker = await client.encodeImage(imageFile(100, 50), encoding)
    expect(viaWorker.mime).toBe('image/jpeg')
    expect(viaWorker).toEqual(await main.encodeImage(imageFile(100, 50), encoding))
  })

  it('keeps a small image on the main thread', async () => {
    const { client, main, workers } = setup()
    await client.encodeImage(imageFile(320, 200, 10), ENCODING)
    expect(workers).toHaveLength(0)
    expect(main.encodeImage).toHaveBeenCalledOnce()
  })

  it('falls back to the main thread when the worker has no OffscreenCanvas or fails to load', async () => {
    const unsupported = setup({ workerSurfaces: null })
    const out = await unsupported.client.encodeImage(imageFile(5000, 100), ENCODING)
    expect(unsupported.main.encodeImage).toHaveBeenCalledOnce()
    expect(out.widthPx).toBe(4096)

    const failing = setup()
    const pending = failing.client.encodeImage(imageFile(5000, 100), ENCODING)
    failing.workers[0].fail()
    await expect(pending).resolves.toMatchObject({ widthPx: 4096 })
    expect(failing.main.encodeImage).toHaveBeenCalledOnce()
  })

  it('answers an unreadable image with the decode error, without a second try', async () => {
    const { client, main } = setup()
    const broken = new Blob(['broken', new Uint8Array(300 * 1024)], { type: 'image/png' })
    await expect(client.encodeImage(broken, ENCODING)).rejects.toMatchObject({
      name: RASTER_DECODE_ERROR,
      message: 'The image could not be read.',
    })
    expect(main.encodeImage).not.toHaveBeenCalled()
  })

  it('aborts: the worker is terminated and the promise rejects with an AbortError', async () => {
    const { client, workers } = setup()
    const controller = new AbortController()
    const pending = client.encodeImage(imageFile(6000, 4000), ENCODING, {
      signal: controller.signal,
    })
    controller.abort()
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
    expect(workers[0].state.terminated).toBe(true)
  })

  it('draws and encodes PDF pages in the worker exactly as on the main thread', async () => {
    const { client, mainOnly, main, workers } = setup()
    const bytes = new Uint8Array([0x25, 0x50, 0x44, 0x46])
    const viaWorker = await client.openPdfPages(bytes)
    const onMain = await mainOnly.openPdfPages(bytes)
    expect(main.openPdfPages).toHaveBeenCalledOnce()
    expect(viaWorker.pageCount).toBe(2)
    expect(await viaWorker.pageSize(2)).toEqual(await onMain.pageSize(2))
    const size = { widthPx: 4096, heightPx: 2650 }
    const page = await viaWorker.encodePage(2, size, ENCODING)
    expect(page).toEqual(await onMain.encodePage(2, size, ENCODING))
    expect(page).toMatchObject({ widthPx: 4096, heightPx: 2650, sourceWidthPx: 4096 })
    const thumb = { widthPx: 192, heightPx: 124 }
    expect(await viaWorker.thumbnail(1, thumb)).toBe(await onMain.thumbnail(1, thumb))
    await expect(viaWorker.encodePage(3, size, ENCODING)).rejects.toThrow(
      'This page of the PDF could not be drawn.',
    )
    expect(workers[0].state.terminated).toBe(false)
    viaWorker.close()
    expect(workers[0].state.terminated).toBe(true)
  })

  it('opens a PDF on the main thread when the worker cannot draw it', async () => {
    const { client, main, workers } = setup({ workerPdf: false })
    const pages = await client.openPdfPages(new Uint8Array([0x25]))
    expect(main.openPdfPages).toHaveBeenCalledOnce()
    expect(workers[0].state.terminated).toBe(true)
    expect(pages.pageCount).toBe(2)
  })

  it("passes the worker's refusal of a file on", async () => {
    const { client, main } = setup()
    await expect(client.openPdfPages(new Uint8Array([0x00]))).rejects.toThrow(
      'This file could not be read as a PDF.',
    )
    expect(main.openPdfPages).not.toHaveBeenCalled()
  })
})
