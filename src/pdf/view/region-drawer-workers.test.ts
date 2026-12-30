/**
 * `withSharedDrawing` over a fake reader and a fake app pool: a reader leases its file on its first
 * drawing (none for a reader never drawn), draws through the pool by the file's key, falls back to
 * the main thread (no worker here, the file did not open, a job failed, form values), and releases
 * its lease when it closes. `regionDrawingConcurrency` gives the tile cache the pool's slots.
 */
import { describe, expect, it, vi } from 'vitest'
import { PDF_PAGE_VIEW } from '../../config/pdf-policy'
import {
  PDF_DRAWING_UNAVAILABLE,
  type PdfDrawingFile,
  type PdfDrawingPool,
  type PdfReader,
  type PdfTileRequest,
  hiddenMaskOf,
} from '../../integrations/pdf'
import { regionDrawerOf, regionDrawingConcurrency, withSharedDrawing } from './region-drawer'

const mocks = vi.hoisted(() => ({
  storedWholePage: vi.fn(async () => null),
  keepDrawnWholePage: vi.fn(async () => {}),
}))
vi.mock('./sheet-previews', () => mocks)

const canvas = { width: 4, height: 4 } as unknown as HTMLCanvasElement
const workerBitmap = { width: 4, height: 4, close: vi.fn() } as unknown as ImageBitmap
const request: PdfTileRequest = { pageIndex: 0, pxPerMm: 4 }

function fakeReader() {
  return {
    renderTile: vi.fn(async () => canvas),
    setFormValues: vi.fn(),
    setEditingField: vi.fn(),
    close: vi.fn(),
  } as unknown as PdfReader & { close(): void }
}

const named = (name: string) => Object.assign(new Error(name), { name })

/** A pool that records leases; `draw` answers with `answer`. */
function fakePool(
  answer: (request: PdfTileRequest) => Promise<ImageBitmap> = async () => workerBitmap,
) {
  const leases: { fileKey: string; file: PdfDrawingFile; release: ReturnType<typeof vi.fn> }[] = []
  let available = true
  const draw = vi.fn(answer)
  const pool: PdfDrawingPool = {
    available: () => available,
    slots: () => 8,
    open(fileKey, file) {
      const lease = { fileKey, file, release: vi.fn() }
      leases.push(lease)
      return { draw, release: lease.release }
    },
    stats: () => ({ workers: 0, openFiles: [], running: 0, queued: 0 }),
    dispose() {},
  }
  return {
    pool,
    leases,
    draw,
    unavailable() {
      available = false
    },
  }
}

const file = vi.fn(async () => new Blob([]))

describe('withSharedDrawing', () => {
  it('neither answers a drawing with items hidden from a stored picture nor stores one', async () => {
    const sheetKey = 'a'.repeat(64)
    const p = fakePool()
    const handle = withSharedDrawing(fakeReader(), { fileKey: sheetKey, file, pool: p.pool })
    const hidden = hiddenMaskOf([0], 4)
    await regionDrawerOf(handle)({ ...request, hidden })
    expect(mocks.storedWholePage).not.toHaveBeenCalled()
    expect(mocks.keepDrawnWholePage).not.toHaveBeenCalled()
    expect(p.draw).toHaveBeenCalledWith({ ...request, hidden })
    // Without a mask a whole page of a sheet file does both, as ever.
    await regionDrawerOf(handle)(request)
    expect(mocks.storedWholePage).toHaveBeenCalledOnce()
    expect(mocks.keepDrawnWholePage).toHaveBeenCalledOnce()
  })

  it('leases the file by its key on the first drawing and draws in the pool', async () => {
    const p = fakePool()
    const reader = fakeReader()
    const handle = withSharedDrawing(reader, { fileKey: 'f', file, pool: p.pool })
    expect(p.leases).toHaveLength(0)
    expect(await regionDrawerOf(handle)(request)).toBe(workerBitmap)
    await regionDrawerOf(handle)(request)
    expect(p.leases.map((lease) => lease.fileKey)).toEqual(['f'])
    expect(p.leases[0]!.file).toBe(file)
    expect(p.draw).toHaveBeenCalledTimes(2)
    expect(vi.mocked(reader.renderTile)).not.toHaveBeenCalled()
  })

  it('sends every page to the main thread while the document has form values or an edited field', async () => {
    const p = fakePool()
    const reader = fakeReader()
    const handle = withSharedDrawing(reader, { fileKey: 'f', file, pool: p.pool })
    const draw = () => regionDrawerOf(handle)(request)
    handle.setFormValues({ Name: 'A' })
    expect(vi.mocked(reader.setFormValues)).toHaveBeenCalledWith({ Name: 'A' })
    expect(await draw()).toBe(canvas)
    handle.setFormValues({})
    expect(await draw()).toBe(workerBitmap)
    handle.setEditingField('Name')
    expect(vi.mocked(reader.setEditingField)).toHaveBeenCalledWith('Name')
    expect(await draw()).toBe(canvas)
    handle.setEditingField(null)
    expect(await draw()).toBe(workerBitmap)
  })

  it('releases the lease with the reader and draws on the main thread after', async () => {
    const p = fakePool()
    const reader = fakeReader()
    const handle = withSharedDrawing(reader, { fileKey: 'f', file, pool: p.pool })
    await regionDrawerOf(handle)(request)
    handle.close()
    expect(p.leases[0]!.release).toHaveBeenCalledOnce()
    expect(vi.mocked(reader.close)).toHaveBeenCalledOnce()
    expect(await regionDrawerOf(handle)(request)).toBe(canvas)
  })

  it('leases nothing and reads no file for a reader never drawn', () => {
    const p = fakePool()
    const read = vi.fn(async () => null)
    withSharedDrawing(fakeReader(), { fileKey: 'f', file: read, pool: p.pool }).close()
    expect(p.leases).toHaveLength(0)
    expect(read).not.toHaveBeenCalled()
  })

  it('draws on the main thread when the pool cannot (no workers, no file, a failed job)', async () => {
    const failing = fakePool(async () => {
      throw named(PDF_DRAWING_UNAVAILABLE)
    })
    const handle = withSharedDrawing(fakeReader(), { fileKey: 'f', file, pool: failing.pool })
    expect(await regionDrawerOf(handle)(request)).toBe(canvas)
    const broken = fakePool(async () => {
      throw new Error('canvas')
    })
    const other = withSharedDrawing(fakeReader(), { fileKey: 'g', file, pool: broken.pool })
    expect(await regionDrawerOf(other)(request)).toBe(canvas)
    const none = fakePool()
    none.unavailable()
    const safari = withSharedDrawing(fakeReader(), { fileKey: 'h', file, pool: none.pool })
    expect(await regionDrawerOf(safari)(request)).toBe(canvas)
    expect(none.leases).toHaveLength(0)
  })

  it('passes a cancellation on, never drawing a cancelled page on the main thread', async () => {
    const p = fakePool(async () => {
      throw named('AbortError')
    })
    const reader = fakeReader()
    const handle = withSharedDrawing(reader, { fileKey: 'f', file, pool: p.pool })
    await expect(regionDrawerOf(handle)(request)).rejects.toMatchObject({ name: 'AbortError' })
    expect(vi.mocked(reader.renderTile)).not.toHaveBeenCalled()
  })

  it('readers of one file share it in the pool; each releases its own lease', async () => {
    const p = fakePool()
    const a = withSharedDrawing(fakeReader(), { fileKey: 'f', file, pool: p.pool })
    const b = withSharedDrawing(fakeReader(), { fileKey: 'f', file, pool: p.pool })
    await regionDrawerOf(a)(request)
    await regionDrawerOf(b)(request)
    expect(p.leases.map((lease) => lease.fileKey)).toEqual(['f', 'f'])
    a.close()
    expect(p.leases[0]!.release).toHaveBeenCalledOnce()
    expect(p.leases[1]!.release).not.toHaveBeenCalled()
  })
})

describe('regionDrawingConcurrency', () => {
  it('is the pool’s slots, or the main thread’s concurrency without workers', () => {
    const p = fakePool()
    expect(regionDrawingConcurrency(p.pool)).toBe(8)
    p.unavailable()
    expect(regionDrawingConcurrency(p.pool)).toBe(PDF_PAGE_VIEW.tileConcurrency)
  })
})
