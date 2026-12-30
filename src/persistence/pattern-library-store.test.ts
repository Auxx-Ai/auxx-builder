import { describe, expect, it, vi } from 'vitest'
import { saveToLibraryEntry } from '../model/pattern-library'
import type { FillPatternDefinition } from '../model/patterns'
import {
  MemoryPatternLibraryBackend,
  createPatternLibraryStore,
  type PatternLibraryChange,
} from './pattern-library-store'

const fill = (name: string): FillPatternDefinition => ({
  id: 'fill-pattern-1',
  name,
  target: 'drafting',
  families: [{ angleRad: 0, originMm: { x: 0, y: 0 }, offsetMm: 2, shiftMm: 0, dashesMm: [] }],
})
const entry = (name: string, group: string, id: string) =>
  saveToLibraryEntry(fill(name), group, { now: 10, id })

describe('pattern library store', () => {
  it('round-trips entries, sorted by group then name, with groups', async () => {
    const store = createPatternLibraryStore(new MemoryPatternLibraryBackend())
    const a = entry('Zigzag', 'Masonry', 'library-pattern-a')
    const b = entry('Brick', 'Masonry', 'library-pattern-b')
    const c = entry('Dots', '', 'library-pattern-c')
    for (const p of [a, b, c]) await store.save(p)
    const { patterns, invalid } = await store.list()
    expect(invalid).toEqual([])
    expect(patterns.map((p) => p.id)).toEqual([c.id, b.id, a.id])
    expect(await store.load(a.id)).toEqual(a)
    expect(await store.groups()).toEqual(['Masonry'])
    await store.delete(a.id)
    expect(await store.load(a.id)).toBeNull()
  })

  it('skips and reports invalid stored entries without failing the library', async () => {
    const backend = new MemoryPatternLibraryBackend()
    const store = createPatternLibraryStore(backend)
    const good = entry('Brick', '', 'library-pattern-good')
    await store.save(good)
    backend.values.set('library-pattern-junk', { id: 'library-pattern-junk', kind: 'fill' })
    backend.values.set('library-pattern-moved', { ...good })
    const { patterns, invalid } = await store.list()
    expect(patterns).toEqual([good])
    expect(invalid.map((i) => i.key).sort()).toEqual([
      'library-pattern-junk',
      'library-pattern-moved',
    ])
    expect(invalid.every((i) => i.errors.length > 0)).toBe(true)
    expect(await store.load('library-pattern-junk')).toBeNull()
  })

  it('refuses to save an invalid entry and writes nothing', async () => {
    const backend = new MemoryPatternLibraryBackend()
    const store = createPatternLibraryStore(backend)
    const bad = { ...entry('Brick', '', 'library-pattern-x'), revision: 'r0' }
    await expect(store.save(bad)).rejects.toThrow()
    expect(backend.values.size).toBe(0)
  })

  it('tells subscribers of saves and deletes until unsubscribed', async () => {
    const store = createPatternLibraryStore(new MemoryPatternLibraryBackend())
    const listener = vi.fn<(change: PatternLibraryChange) => void>()
    const stop = store.subscribe(listener)
    const p = entry('Brick', '', 'library-pattern-a')
    await store.save(p)
    await store.delete(p.id)
    stop()
    await store.save(p)
    expect(listener.mock.calls.map(([change]) => change.kind)).toEqual(['saved', 'deleted'])
  })
})
