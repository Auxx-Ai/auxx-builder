import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it, vi } from 'vitest'
import { DAY_MS } from '../units/time'
import type { PdfSheetPreview } from '../integrations/pdf'
import { createSheetPreviewStore, type SheetPreviewStoreOptions } from './sheet-preview-store'

const A = 'a'.repeat(64)
const B = 'b'.repeat(64)
const C = 'c'.repeat(64)

const picture = (bytes: number): PdfSheetPreview => ({
  blob: new Blob([new Uint8Array(bytes)]),
  width: 10,
  height: 10,
  layers: {},
})

const makers: [string, () => IDBFactory | null][] = [
  ['memory', () => null],
  ['IndexedDB', () => new IDBFactory()],
]

describe.each(makers)('the sheet preview store on %s', (_name, factory) => {
  const make = (options: SheetPreviewStoreOptions = {}) =>
    createSheetPreviewStore(factory(), options)

  it('keeps bytes and use per file, and lists files', async () => {
    let time = 1000
    const store = make({ now: () => time })
    await store.put(A, 0, picture(100))
    time = 2000
    await store.put(A, 1, picture(50))
    await store.put(B, 0, picture(10))
    expect((await store.get(A, 1))?.width).toBe(10)
    expect(await store.get(C, 0)).toBeNull()
    const files = (await store.list()).sort((x, y) => x.file.localeCompare(y.file))
    expect(files).toEqual([
      { file: A, pages: 2, bytes: 150, usedAt: 2000 },
      { file: B, pages: 1, bytes: 10, usedAt: 2000 },
    ])
  })

  it('notes a use at most once a day', async () => {
    let time = 0
    const store = make({ now: () => time })
    await store.put(A, 0, picture(10))
    time = DAY_MS - 1
    await store.get(A, 0)
    expect((await store.list())[0]!.usedAt).toBe(0)
    time = DAY_MS + 5
    await store.get(A, 0)
    // The read notes its use without waiting for the write.
    await vi.waitFor(async () => expect((await store.list())[0]!.usedAt).toBe(DAY_MS + 5))
  })

  it('drops the least recently used file whole past the limit, never an open or the new one', async () => {
    let time = 0
    const store = make({ now: () => time, limitBytes: 250, trimIntervalMs: 0 })
    store.holdOpen(() => [A])
    await store.put(A, 0, picture(100))
    time = 1
    await store.put(B, 0, picture(60))
    await store.put(B, 1, picture(60))
    expect((await store.list()).length).toBe(2)
    time = 2
    await store.put(C, 0, picture(100))
    // A is open (oldest, kept), so B goes whole; C is the one just written.
    expect((await store.list()).map((file) => file.file).sort()).toEqual([A, C])
    expect(await store.get(B, 0)).toBeNull()
    expect(await store.get(B, 1)).toBeNull()
  })

  it('checks the limit at most once per interval', async () => {
    let time = 0
    const store = make({ now: () => time, limitBytes: 100, trimIntervalMs: 60_000 })
    await store.put(A, 0, picture(80))
    time = 1
    await store.put(B, 0, picture(80))
    expect((await store.list()).length).toBe(2)
    time = 60_001
    await store.put(C, 0, picture(10))
    expect((await store.list()).map((file) => file.file)).not.toContain(A)
  })

  it('releases the files not kept, except open ones', async () => {
    const store = make()
    store.holdOpen(() => [C])
    await store.put(A, 0, picture(10))
    await store.put(B, 0, picture(10))
    await store.put(C, 0, picture(10))
    expect(await store.release(new Set([A]))).toEqual([B])
    expect((await store.list()).map((file) => file.file).sort()).toEqual([A, C])
  })
})

describe('the version 2 upgrade', () => {
  it('replaces an empty version 1 store', async () => {
    const factory = new IDBFactory()
    await new Promise<void>((resolve, reject) => {
      const open = factory.open('auxx-sheet-previews', 1)
      open.onupgradeneeded = () => open.result.createObjectStore('previews')
      open.onsuccess = () => {
        open.result.close()
        resolve()
      }
      open.onerror = () => reject(open.error)
    })
    const store = createSheetPreviewStore(factory)
    expect(await store.list()).toEqual([])
    await store.put(A, 0, picture(5))
    expect(await store.list()).toEqual([
      { file: A, pages: 1, bytes: 5, usedAt: expect.any(Number) },
    ])
  })
})
