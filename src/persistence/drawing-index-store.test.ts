import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import { ASSET_STORE } from '../config/asset-policy'
import {
  type DrawingIndexBackend,
  DrawingIndexStore,
  indexedDbDrawingIndexBackend,
  MemoryDrawingIndexBackend,
  memoryDrawingIndexStore,
  releaseUnusedDrawingIndex,
} from './drawing-index-store'
import type { StoredEntry } from './library-store'
import { deferred } from '../test-support/async'

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const DAY = 24 * 60 * 60 * 1000
const key = (assetId: string, sourceIndex: number, pass = 'views', passVersion = 1) => ({
  assetId,
  sourceIndex,
  pass,
  passVersion,
})

const backends: [string, () => Promise<DrawingIndexBackend>][] = [
  ['memory', async () => new MemoryDrawingIndexBackend()],
  ['IndexedDB', async () => (await indexedDbDrawingIndexBackend(new IDBFactory()))!],
]

describe.each(backends)('the drawing index store on %s', (_name, open) => {
  it('keeps one entry per file, page, pass and version, values cloned', async () => {
    const store = memoryDrawingIndexStore(await open())
    const value = { views: [{ id: 'v1', boxMm: { minX: 0, minY: 0, maxX: 1, maxY: 1 } }] }
    await store.put(key(A, 0), value)
    value.views[0].id = 'changed'
    expect((await store.get(key(A, 0)))?.value).toEqual({
      views: [{ id: 'v1', boxMm: { minX: 0, minY: 0, maxX: 1, maxY: 1 } }],
    })
    expect(await store.get(key(A, 1))).toBeNull()
    expect(await store.get(key(B, 0))).toBeNull()
    await store.put(key(A, 0, 'tables'), { tables: [] }, { complete: false })
    await store.put(key(A, 1), { views: [] })
    await store.put(key(B, 0), { views: [], set: new Set(['x']) })
    expect((await store.get<{ set: Set<string> }>(key(B, 0)))?.value.set).toEqual(new Set(['x']))
    const metas = await store.entries(A)
    expect(metas.map((meta) => [meta.sourceIndex, meta.pass, meta.complete]).sort()).toEqual([
      [0, 'tables', false],
      [0, 'views', true],
      [1, 'views', true],
    ])
  })

  it('a new pass version replaces the page entry of the old one', async () => {
    const store = memoryDrawingIndexStore(await open())
    await store.put(key(A, 0, 'views', 1), { old: true })
    await store.put(key(A, 1, 'views', 1), { old: true })
    await store.put(key(A, 0, 'views', 2), { old: false })
    const metas = await store.entries(A)
    expect(metas.map((meta) => [meta.sourceIndex, meta.passVersion]).sort()).toEqual([
      [0, 2],
      [1, 1],
    ])
    expect(await store.get(key(A, 0, 'views', 1))).toBeNull()
    await store.clear(A)
    expect(await store.entries(A)).toEqual([])
  })

  it('forgets one page’s entries of some passes, or of all but those kept (Re-index)', async () => {
    const store = memoryDrawingIndexStore(await open())
    const heard: (string | null)[] = []
    store.subscribe((change) => heard.push(change.assetId))
    for (const pass of ['sheet', 'text', 'views', 'grids', 'regions'])
      await store.put(key(A, 0, pass), { pass })
    await store.put(key(A, 1, 'grids'), { other: 'page' })
    await store.put(key(B, 0, 'grids'), { other: 'file' })
    heard.length = 0
    expect(await store.forget(A, 0, ['grids', 'levels'])).toEqual(['grids'])
    expect(heard).toEqual([A])
    expect((await store.forget(A, 0, null, ['sheet', 'text'])).sort()).toEqual(['regions', 'views'])
    const left = (await store.entries(A)).map((meta) => [meta.sourceIndex, meta.pass]).sort()
    expect(left).toEqual([
      [0, 'sheet'],
      [0, 'text'],
      [1, 'grids'],
    ])
    expect(await store.entries(B)).toHaveLength(1)
    // Nothing to forget: nothing told.
    heard.length = 0
    expect(await store.forget(A, 0, ['grids'])).toEqual([])
    expect(heard).toEqual([])
  })

  it('releases the entries of a file no document names after the grace period', async () => {
    let now = 1_000 * DAY
    const store = memoryDrawingIndexStore(await open(), { now: () => now })
    await store.put(key(A, 0), 1)
    await store.put(key(B, 0), 1)
    await store.put(key(B, 1), 1)
    now += (ASSET_STORE.graceDays - 1) * DAY
    expect(await store.release(new Set([A]))).toEqual([])
    now += 2 * DAY
    // A is referenced and was touched by the earlier scan; B went unused past the grace period.
    expect(await store.release(new Set([A]))).toEqual([B])
    expect((await store.entries(B)).length).toBe(0)
    now += 30 * DAY
    expect(await store.release(new Set([A]))).toEqual([])
    expect((await store.entries(A)).length).toBe(1)
  })

  it('a read is use: an entry read recently is kept past the grace period of its write', async () => {
    let now = 1_000 * DAY
    const backend = await open()
    // The read notes its use without waiting for the write; the test awaits that write.
    const touched = deferred()
    const touch = backend.touch.bind(backend)
    backend.touch = (keys, at) => touch(keys, at).then(touched.resolve)
    const store = memoryDrawingIndexStore(backend, { now: () => now })
    await store.put(key(A, 0), 1)
    now += 3 * DAY
    await store.get(key(A, 0))
    await touched.promise
    now += (ASSET_STORE.graceDays - 1) * DAY
    expect(await store.release(new Set())).toEqual([])
  })
})

describe('the drawing index store', () => {
  it('runs on memory for the page without IndexedDB', async () => {
    expect(await indexedDbDrawingIndexBackend(undefined)).toBeNull()
    const store = new DrawingIndexStore(async () => null)
    await store.ready
    expect(store.available).toBe('session')
    await store.put(key(A, 0), 1)
    expect((await store.get(key(A, 0)))?.value).toBe(1)
    const persistent = memoryDrawingIndexStore()
    await persistent.ready
    expect(persistent.available).toBe('persistent')
  })

  it('the release scan keeps the files the stored documents name, Trash included', async () => {
    let now = 1_000 * DAY
    const store = memoryDrawingIndexStore(undefined, { now: () => now })
    await store.put(key(A, 0), 1)
    await store.put(key(B, 0), 1)
    now += (ASSET_STORE.graceDays + 1) * DAY
    const pdf = {
      kind: 'pdf',
      document: { source: { assetId: A }, assetIds: [] },
    } as unknown as StoredEntry
    const repository = {
      writable: true,
      withStoredDocuments: <T>(task: (entries: StoredEntry[]) => Promise<T>) => task([pdf]),
    }
    expect(await releaseUnusedDrawingIndex(repository, store)).toEqual([B])
    expect(await releaseUnusedDrawingIndex({ ...repository, writable: false }, store)).toEqual([])
  })
})

describe.each(backends)('the drawing index store on %s (DI-11)', (_name, open) => {
  it('a write drops only older versions: a tab of a newer app keeps its entries', async () => {
    const store = memoryDrawingIndexStore(await open())
    await store.put(key(A, 0, 'views', 3), { newer: true })
    await store.put(key(A, 0, 'views', 2), { older: true })
    await store.put(key(A, 0, 'views', 1), { oldest: true })
    expect((await store.entries(A)).map((meta) => meta.passVersion).sort()).toEqual([1, 2, 3])
    await store.put(key(A, 0, 'views', 2), { again: true })
    expect((await store.entries(A)).map((meta) => meta.passVersion).sort()).toEqual([2, 3])
    expect((await store.get(key(A, 0, 'views', 3)))?.value).toEqual({ newer: true })
  })

  it('writes several entries in one step and reads values in one step, telling listeners', async () => {
    const store = memoryDrawingIndexStore(await open())
    const heard: (string | null)[] = []
    store.subscribe((change) => heard.push(change.assetId))
    await store.put(key(A, 0, 'tags', 1), { old: true })
    const before = store.revision(A)
    await store.putMany([
      { key: key(A, 0, 'tags', 2), value: { tags: 1 } },
      { key: key(A, 0, 'views'), value: { views: 1 }, complete: false },
      { key: key(B, 1, 'views'), value: { views: 2 } },
    ])
    expect(store.revision(A)).toBe(before + 1)
    expect(heard).toEqual([A, A, B])
    const metas = await store.entries(A)
    expect(metas.map((meta) => [meta.pass, meta.passVersion, meta.complete]).sort()).toEqual([
      ['tags', 2, true],
      ['views', 1, false],
    ])
    expect(await store.meta(key(A, 0, 'tags', 2))).toMatchObject({ complete: true })
    expect(await store.meta(key(A, 0, 'tags', 1))).toBeNull()
    expect(
      await store.values([key(A, 0, 'views'), key(A, 3, 'views'), key(B, 1, 'views')]),
    ).toEqual([{ views: 1 }, undefined, { views: 2 }])
  })
})

describe('the drawing index store after its database closed (DI-11)', () => {
  it('opens the database again on the next use', async () => {
    const factory = new IDBFactory()
    let opens = 0
    const store = new DrawingIndexStore(async () => {
      opens++
      return indexedDbDrawingIndexBackend(factory)
    })
    await store.put(key(A, 0), 1)
    // Another tab deletes (or upgrades) the database: this connection closes.
    await new Promise<void>((resolve, reject) => {
      const request = factory.deleteDatabase('auxx-lift-builder:drawing-index')
      request.onsuccess = () => resolve()
      request.onerror = () => reject(request.error)
    })
    await store.put(key(A, 1), 2)
    expect(opens).toBe(2)
    expect(store.available).toBe('persistent')
    expect(store.note).toBeNull()
    expect((await store.get(key(A, 1)))?.value).toBe(2)
  })

  it('goes on in memory when it will not open again, and says so', async () => {
    let closed = false
    const backend = new MemoryDrawingIndexBackend()
    const closing: DrawingIndexBackend = Object.assign(backend, { closed: () => closed })
    let opens = 0
    const store = new DrawingIndexStore(async () => (opens++ === 0 ? closing : null))
    const heard: (string | null)[] = []
    store.subscribe((change) => heard.push(change.assetId))
    await store.put(key(A, 0), 1)
    closed = true
    await store.put(key(A, 1), 2)
    expect(store.available).toBe('session')
    expect(store.note).toMatch(/kept in memory/)
    expect(heard).toEqual([A, null, A])
    expect((await store.get(key(A, 1)))?.value).toBe(2)
    expect(await store.get(key(A, 0))).toBeNull()
  })

  it('a step that fails because the database closed is tried again once on the new one', async () => {
    const first = new MemoryDrawingIndexBackend()
    const failing: DrawingIndexBackend = Object.assign(first, {
      writeMany: async () => {
        throw Object.assign(new Error('The database connection is closing.'), {
          name: 'InvalidStateError',
        })
      },
    })
    const second = new MemoryDrawingIndexBackend()
    const backends = [failing, second]
    const store = new DrawingIndexStore(async () => backends.shift() ?? null)
    await store.put(key(A, 0), 1)
    expect(store.available).toBe('persistent')
    expect(second.entries.size).toBe(1)
    // Any other failure (out of space) rejects as before.
    const full = new DrawingIndexStore(async () =>
      Object.assign(new MemoryDrawingIndexBackend(), {
        writeMany: async () => {
          throw Object.assign(new Error('full'), { name: 'QuotaExceededError' })
        },
      }),
    )
    await expect(full.put(key(A, 0), 1)).rejects.toThrow('full')
  })
})
