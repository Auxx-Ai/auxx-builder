import { describe, expect, it } from 'vitest'
import { createLibraryEntriesStore, libraryEntriesStore } from './library-store'

interface Row {
  id: string
}

/** A library whose listing is `rows`, counting listings, with change and own-write events. */
function fakeLibrary(rows: Row[] = [{ id: 'a' }]) {
  const others = new Set<() => void>()
  const own = new Set<() => void>()
  const library = {
    rows,
    listings: 0,
    fail: false,
    async listLibrary(): Promise<Row[]> {
      library.listings++
      await Promise.resolve()
      if (library.fail) throw new Error('unreadable')
      return [...library.rows]
    },
    subscribe(listener: () => void) {
      others.add(listener)
      return () => void others.delete(listener)
    },
    subscribeOwnWrites(listener: () => void) {
      own.add(listener)
      return () => void own.delete(listener)
    },
    otherTab: () => {
      for (const listener of others) listener()
    },
    wrote: () => {
      for (const listener of own) listener()
    },
  }
  return library
}
const settle = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

describe('the shared library listing (ASW-1)', () => {
  it('lists once for every subscriber and keeps the rows', async () => {
    const library = fakeLibrary()
    const store = createLibraryEntriesStore(library)
    expect(store.current().loaded).toBe(false)
    let calls = 0
    const stop = store.subscribe(() => calls++)
    store.subscribe(() => {})
    await settle()
    expect(library.listings).toBe(1)
    expect(store.entries()).toEqual([{ id: 'a' }])
    expect(store.current()).toMatchObject({ loaded: true, failed: false })
    expect(calls).toBe(1)
    stop()
    // A later subscriber starts from the kept rows; nothing changed, so nothing is read.
    store.subscribe(() => {})
    await settle()
    expect(library.listings).toBe(1)
  })

  it('updates subscribers on another tab’s change and on this page’s writes', async () => {
    const library = fakeLibrary()
    const store = createLibraryEntriesStore(library)
    const seen: string[][] = []
    store.subscribe(() => seen.push(store.entries().map((row) => row.id)))
    await settle()
    library.rows = [{ id: 'a' }, { id: 'b' }]
    library.otherTab()
    await settle()
    library.rows = [{ id: 'b' }]
    library.wrote()
    await settle()
    expect(seen).toEqual([['a'], ['a', 'b'], ['b']])
    expect(library.listings).toBe(3)
  })

  it('tells nobody when a listing finds what it had, and keeps the same state', async () => {
    const library = fakeLibrary()
    const store = createLibraryEntriesStore(library)
    let told = 0
    store.subscribe(() => told++)
    await settle()
    expect(told).toBe(1)
    const state = store.current()
    library.wrote()
    await settle()
    expect(library.listings).toBe(2)
    expect(told).toBe(1)
    expect(store.current()).toBe(state)
    library.rows = [{ id: 'b' }]
    library.wrote()
    await settle()
    expect(told).toBe(2)
    library.fail = true
    library.wrote()
    await settle()
    expect(told).toBe(3)
    expect(store.current().failed).toBe(true)
  })

  it('waits for a subscriber before listing a change again', async () => {
    const library = fakeLibrary()
    const store = createLibraryEntriesStore(library)
    const stop = store.subscribe(() => {})
    await settle()
    stop()
    library.rows = [{ id: 'c' }]
    library.wrote()
    library.otherTab()
    await settle()
    expect(library.listings).toBe(1)
    expect(store.entries()).toEqual([{ id: 'a' }])
    store.subscribe(() => {})
    await settle()
    expect(library.listings).toBe(2)
    expect(store.entries()).toEqual([{ id: 'c' }])
  })

  it('shares one more listing among refreshes asked while one runs', async () => {
    const library = fakeLibrary()
    const store = createLibraryEntriesStore(library)
    const first = store.refresh()
    const second = store.refresh()
    const third = store.refresh()
    library.rows = [{ id: 'z' }]
    await Promise.all([first, second, third])
    expect(library.listings).toBe(2)
    expect((await third).entries).toEqual([{ id: 'z' }])
  })

  it('keeps the last rows and says so when a listing fails', async () => {
    const library = fakeLibrary()
    const store = createLibraryEntriesStore(library)
    await store.refresh()
    library.fail = true
    const state = await store.refresh()
    expect(state).toMatchObject({ failed: true, loaded: true, entries: [{ id: 'a' }] })
    library.fail = false
    expect((await store.refresh()).failed).toBe(false)
  })

  it('is one store per library', () => {
    const library = fakeLibrary()
    expect(libraryEntriesStore(library)).toBe(libraryEntriesStore(library))
    expect(libraryEntriesStore(fakeLibrary())).not.toBe(libraryEntriesStore(library))
  })
})

describe('fresh rows without a needless listing (ASW-2)', () => {
  it('lists only when the library changed since, sharing a listing that runs', async () => {
    const library = fakeLibrary()
    const store = createLibraryEntriesStore(library)
    expect((await store.fresh()).entries).toEqual([{ id: 'a' }])
    expect(library.listings).toBe(1)
    await store.fresh()
    expect(library.listings).toBe(1)
    // Changed with no subscriber: the next fresh lists again, once for two calls.
    library.rows = [{ id: 'a' }, { id: 'b' }]
    library.wrote()
    const [one, two] = await Promise.all([store.fresh(), store.fresh()])
    expect(library.listings).toBe(2)
    expect(one.entries).toHaveLength(2)
    expect(two).toBe(one)
    // A subscriber's listing after a change is the one fresh waits for.
    store.subscribe(() => {})
    library.otherTab()
    await store.fresh()
    expect(library.listings).toBe(3)
  })
})
