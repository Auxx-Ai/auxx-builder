/**
 * The derived store of the drawing index: what the analysis passes compute from a PDF file, kept in
 * IndexedDB (database `auxx-lift-builder:drawing-index`) beside the asset store and keyed by the
 * file's content, so the same file in another document, a set member or a re-import finds its
 * entries again. One entry per `(assetId, sourceIndex, pass, passVersion)`: the SHA-256 of the PDF
 * bytes (`PdfSource.assetId`), the page of the file from 0, the pass and its version.
 *
 * A cache, never a saved format: nothing here is in a document, an `.auxx` backup or cloud sync,
 * and every entry can be computed again. Writing a pass's entry drops the page's entries of older
 * versions of that pass (never newer ones: a tab of a newer app keeps its entries). Entries of a file no stored document names go after the asset store's
 * grace period (`release`, run by `releaseUnusedDrawingIndex`). The values are opaque here (the
 * PDF app's `src/pdf/drawing-index/` owns their shapes); they must be structured-cloneable.
 *
 * Without IndexedDB (a blocked third-party frame, Node tests) the store runs on memory for the page
 * (`available` is `session`). A database closed under it (another tab upgrading it, the browser
 * closing it) is opened again on the next use; when that fails the store goes on in memory and says
 * so (`note`). Listeners (`subscribe`) hear of every write, clear and change of availability.
 */
import { ASSET_STORE } from '../config/asset-policy'
import { storedAssetIds } from './asset-release'
import type { LibraryRepository } from './library-store'
import { idbCommitted, idbRequest, openIdb } from './idb'
import { DAY_MS } from '../units/time'

/** Which entry: the file, its page from 0, the pass and the pass's version. */
export interface DrawingIndexKey {
  assetId: string
  sourceIndex: number
  pass: string
  passVersion: number
}

/** What is kept about an entry besides its value; listed without reading the values. */
export interface DrawingIndexEntryMeta extends DrawingIndexKey {
  /**
   * The pass wrote everything it writes for the page; false for an entry a reader filled in part
   * (one area of a page), which the analysis job completes.
   */
  complete: boolean
  /** Epoch ms of the last write (in one page, later than the write before it). */
  writtenAt: number
  /** Epoch ms of the last use (a read, at most once a day, or a write). */
  usedAt: number
}

/** An entry with its value. */
export interface DrawingIndexEntry<V = unknown> {
  meta: DrawingIndexEntryMeta
  value: V
}

/**
 * The storage under a `DrawingIndexStore`: IndexedDB in the browser (`indexedDbDrawingIndexBackend`),
 * a map in the session fallback and in tests (`MemoryDrawingIndexBackend`).
 */
export interface DrawingIndexBackend {
  meta(key: DrawingIndexKey): Promise<DrawingIndexEntryMeta | null>
  value(key: DrawingIndexKey): Promise<unknown>
  /** The values at `keys`, in order (undefined where none), in one step. */
  values(keys: readonly DrawingIndexKey[]): Promise<unknown[]>
  /** Writes the entry and its value together, and removes `remove` in the same step. */
  write(
    meta: DrawingIndexEntryMeta,
    value: unknown,
    remove: readonly DrawingIndexKey[],
  ): Promise<void>
  /**
   * Writes the entries with their values in one step, each removing its page's entries of the same
   * pass at older versions. All or nothing.
   */
  writeMany(entries: readonly { meta: DrawingIndexEntryMeta; value: unknown }[]): Promise<void>
  /** Sets `usedAt` of the entries named; nothing for one not stored. */
  touch(keys: readonly DrawingIndexKey[], at: number): Promise<void>
  remove(keys: readonly DrawingIndexKey[]): Promise<void>
  /** The entries of `assetId`, or of every file without it. */
  list(assetId?: string): Promise<DrawingIndexEntryMeta[]>
  /** The versions stored of one pass of one page. */
  versions(assetId: string, sourceIndex: number, pass: string): Promise<number[]>
  /** True once the storage was closed under it (IndexedDB); absent: never closes. */
  closed?(): boolean
}

/** The keys of `key`'s page and pass at versions older than its own, of `versions`. */
const olderOf = (key: DrawingIndexKey, versions: readonly number[]): DrawingIndexKey[] =>
  versions
    .filter((version) => version < key.passVersion)
    .map((passVersion) => ({ ...keyOf(key), passVersion }))

type KeyTuple = [string, number, string, number]
const tupleOf = (key: DrawingIndexKey): KeyTuple => [
  key.assetId,
  key.sourceIndex,
  key.pass,
  key.passVersion,
]
const keyText = (key: DrawingIndexKey) => JSON.stringify(tupleOf(key))
const keyOf = (key: DrawingIndexKey): DrawingIndexKey => ({
  assetId: key.assetId,
  sourceIndex: key.sourceIndex,
  pass: key.pass,
  passVersion: key.passVersion,
})

export class MemoryDrawingIndexBackend implements DrawingIndexBackend {
  readonly entries = new Map<string, { meta: DrawingIndexEntryMeta; value: unknown }>()
  async meta(key: DrawingIndexKey) {
    const stored = this.entries.get(keyText(key))
    return stored ? { ...stored.meta } : null
  }
  async value(key: DrawingIndexKey) {
    const stored = this.entries.get(keyText(key))
    return stored ? structuredClone(stored.value) : undefined
  }
  async values(keys: readonly DrawingIndexKey[]) {
    return keys.map((key) => {
      const stored = this.entries.get(keyText(key))
      return stored ? structuredClone(stored.value) : undefined
    })
  }
  async write(meta: DrawingIndexEntryMeta, value: unknown, remove: readonly DrawingIndexKey[]) {
    // Cloned now, so a value that IndexedDB could not take fails here too.
    const copy = structuredClone(value)
    for (const key of remove) this.entries.delete(keyText(key))
    this.entries.set(keyText(meta), { meta: { ...meta }, value: copy })
  }
  async writeMany(entries: readonly { meta: DrawingIndexEntryMeta; value: unknown }[]) {
    // Cloned first: all or nothing.
    const copies = entries.map((entry) => ({
      meta: { ...entry.meta },
      value: structuredClone(entry.value),
    }))
    for (const copy of copies) {
      const older = olderOf(
        copy.meta,
        await this.versions(copy.meta.assetId, copy.meta.sourceIndex, copy.meta.pass),
      )
      for (const key of older) this.entries.delete(keyText(key))
      this.entries.set(keyText(copy.meta), copy)
    }
  }
  async touch(keys: readonly DrawingIndexKey[], at: number) {
    for (const key of keys) {
      const stored = this.entries.get(keyText(key))
      if (stored) stored.meta.usedAt = at
    }
  }
  async remove(keys: readonly DrawingIndexKey[]) {
    for (const key of keys) this.entries.delete(keyText(key))
  }
  async list(assetId?: string) {
    return [...this.entries.values()]
      .filter((stored) => assetId === undefined || stored.meta.assetId === assetId)
      .map((stored) => ({ ...stored.meta }))
  }
  async versions(assetId: string, sourceIndex: number, pass: string) {
    return [...this.entries.values()]
      .map((stored) => stored.meta)
      .filter(
        (meta) =>
          meta.assetId === assetId && meta.sourceIndex === sourceIndex && meta.pass === pass,
      )
      .map((meta) => meta.passVersion)
  }
}

export const DRAWING_INDEX_DATABASE = 'auxx-lift-builder:drawing-index'
/** Entries without values, so a status or a release scan never reads them. Key: the key tuple. */
const ENTRIES = 'entries'
/** The values, by the same key tuple. */
const VALUES = 'values'
const BY_ASSET = 'assetId'
/** The versions of one pass of one page. */
const BY_PAGE_PASS = 'page-pass'

/** The IndexedDB backend, or null when the database cannot be opened (the session fallback). */
export async function indexedDbDrawingIndexBackend(
  factory: IDBFactory | null | undefined,
): Promise<DrawingIndexBackend | null> {
  if (!factory) return null
  let database: IDBDatabase
  try {
    database = await openIdb(factory, DRAWING_INDEX_DATABASE, 1, (created) => {
      const entries = created.createObjectStore(ENTRIES, {
        keyPath: ['assetId', 'sourceIndex', 'pass', 'passVersion'],
      })
      entries.createIndex(BY_ASSET, 'assetId')
      entries.createIndex(BY_PAGE_PASS, ['assetId', 'sourceIndex', 'pass'])
      created.createObjectStore(VALUES)
    })
  } catch {
    return null
  }
  let closed = false
  // A later version opened in another tab must not wait for this one; the store opens it again.
  database.onversionchange = () => {
    closed = true
    database.close()
  }
  database.onclose = () => {
    closed = true
  }
  return {
    closed: () => closed,
    async meta(key) {
      return (
        (await idbRequest<DrawingIndexEntryMeta | undefined>(
          database.transaction(ENTRIES).objectStore(ENTRIES).get(tupleOf(key)),
        )) ?? null
      )
    },
    async value(key) {
      return idbRequest<unknown>(database.transaction(VALUES).objectStore(VALUES).get(tupleOf(key)))
    },
    async values(keys) {
      if (!keys.length) return []
      const store = database.transaction(VALUES).objectStore(VALUES)
      return Promise.all(keys.map((key) => idbRequest<unknown>(store.get(tupleOf(key)))))
    },
    async write(meta, value, remove) {
      const transaction = database.transaction([ENTRIES, VALUES], 'readwrite')
      const done = idbCommitted(transaction)
      for (const key of remove) {
        transaction.objectStore(ENTRIES).delete(tupleOf(key))
        transaction.objectStore(VALUES).delete(tupleOf(key))
      }
      transaction.objectStore(VALUES).put(value, tupleOf(meta))
      transaction.objectStore(ENTRIES).put(meta)
      await done
    },
    async writeMany(entries) {
      if (!entries.length) return
      const transaction = database.transaction([ENTRIES, VALUES], 'readwrite')
      const done = idbCommitted(transaction)
      const metas = transaction.objectStore(ENTRIES)
      const values = transaction.objectStore(VALUES)
      for (const { meta, value } of entries) {
        // The page's versions of the pass, read in the same step: the older ones go.
        const request = metas
          .index(BY_PAGE_PASS)
          .getAllKeys([meta.assetId, meta.sourceIndex, meta.pass])
        request.onsuccess = () => {
          const older = olderOf(
            meta,
            (request.result as IDBValidKey[]).map((key) => (key as KeyTuple)[3]),
          )
          for (const key of older) {
            metas.delete(tupleOf(key))
            values.delete(tupleOf(key))
          }
        }
        values.put(value, tupleOf(meta))
        metas.put(meta)
      }
      await done
    },
    async touch(keys, at) {
      if (!keys.length) return
      const transaction = database.transaction(ENTRIES, 'readwrite')
      const done = idbCommitted(transaction)
      const store = transaction.objectStore(ENTRIES)
      for (const key of keys) {
        const request = store.get(tupleOf(key))
        request.onsuccess = () => {
          if (request.result)
            store.put({ ...(request.result as DrawingIndexEntryMeta), usedAt: at })
        }
      }
      await done
    },
    async remove(keys) {
      if (!keys.length) return
      const transaction = database.transaction([ENTRIES, VALUES], 'readwrite')
      const done = idbCommitted(transaction)
      for (const key of keys) {
        transaction.objectStore(ENTRIES).delete(tupleOf(key))
        transaction.objectStore(VALUES).delete(tupleOf(key))
      }
      await done
    },
    async list(assetId) {
      const store = database.transaction(ENTRIES).objectStore(ENTRIES)
      return idbRequest<DrawingIndexEntryMeta[]>(
        assetId === undefined ? store.getAll() : store.index(BY_ASSET).getAll(assetId),
      )
    },
    async versions(assetId, sourceIndex, pass) {
      const keys = await idbRequest<IDBValidKey[]>(
        database
          .transaction(ENTRIES)
          .objectStore(ENTRIES)
          .index(BY_PAGE_PASS)
          .getAllKeys([assetId, sourceIndex, pass]),
      )
      return keys.map((key) => (key as KeyTuple)[3])
    },
  }
}

/** Same as the asset store's: `persistent`, `session` (memory for the page), `none` (not open yet). */
export type DrawingIndexAvailability = 'persistent' | 'session' | 'none'

export interface DrawingIndexStoreOptions {
  now?: () => number
}

/** What a listener hears: the file whose entries changed, or null (availability, every file). */
export type DrawingIndexChange = { assetId: string | null }

/** An entry to write (`putMany`). */
export interface DrawingIndexWrite {
  key: DrawingIndexKey
  value: unknown
  /** Default true. */
  complete?: boolean
}

/** The note of a store gone to memory after its database closed and would not open again. */
export const DRAWING_INDEX_MEMORY_NOTE =
  'The drawing index database was closed and could not be opened again: entries are kept in memory for this page only.'

const isClosedError = (error: unknown) =>
  typeof error === 'object' &&
  error !== null &&
  ((error as { name?: unknown }).name === 'InvalidStateError' ||
    (error as { name?: unknown }).name === 'TransactionInactiveError')

export class DrawingIndexStore {
  private state: DrawingIndexAvailability = 'none'
  private backend!: DrawingIndexBackend
  private readonly now: () => number
  private readonly listeners = new Set<(change: DrawingIndexChange) => void>()
  /** Writes per file in this page (a cheap "changed since" for readers). */
  private readonly revisions = new Map<string, number>()
  private reopening: Promise<void> | null = null
  private memoryNote: string | null = null
  private lastWrite = 0
  /** Resolves once the store is open; never rejects. */
  readonly ready: Promise<void>
  constructor(
    private readonly open: () => Promise<DrawingIndexBackend | null>,
    options: DrawingIndexStoreOptions = {},
  ) {
    this.now = options.now ?? Date.now
    this.ready = Promise.resolve()
      .then(open)
      .catch(() => null)
      .then((backend) => {
        this.backend = backend ?? new MemoryDrawingIndexBackend()
        this.state = backend ? 'persistent' : 'session'
      })
  }
  get available(): DrawingIndexAvailability {
    return this.state
  }
  /** Why the store runs on memory after having had a database, or null. */
  get note(): string | null {
    return this.memoryNote
  }

  /** Calls `listener` after every write and clear, and when the availability changes. */
  subscribe(listener: (change: DrawingIndexChange) => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
  private emit(assetId: string | null) {
    if (assetId) this.revisions.set(assetId, (this.revisions.get(assetId) ?? 0) + 1)
    else for (const id of this.revisions.keys()) this.revisions.set(id, this.revisions.get(id)! + 1)
    for (const listener of [...this.listeners]) listener({ assetId })
  }
  /** A number that changes whenever this page writes or clears entries of `assetId`. */
  revision(assetId: string): number {
    return this.revisions.get(assetId) ?? 0
  }

  /**
   * Opens the storage again after it closed (once for every caller waiting); when it will not
   * open, goes on in memory and keeps the note.
   */
  private reopen(): Promise<void> {
    this.reopening ??= (async () => {
      let backend: DrawingIndexBackend | null = null
      try {
        backend = await this.open()
      } catch {
        backend = null
      }
      if (backend && !backend.closed?.()) {
        this.backend = backend
        this.state = 'persistent'
      } else {
        this.backend = new MemoryDrawingIndexBackend()
        this.state = 'session'
        this.memoryNote = DRAWING_INDEX_MEMORY_NOTE
      }
      this.emit(null)
    })().finally(() => {
      this.reopening = null
    })
    return this.reopening
  }

  /** Runs `step` on the backend, opening it again first (or once after a failure) when closed. */
  private async use<T>(step: (backend: DrawingIndexBackend) => Promise<T>): Promise<T> {
    await this.ready
    if (this.reopening) await this.reopening
    if (this.backend.closed?.()) await this.reopen()
    const backend = this.backend
    try {
      return await step(backend)
    } catch (error) {
      if (!backend.closed?.() && !isClosedError(error)) throw error
      if (this.backend === backend) await this.reopen()
      else if (this.reopening) await this.reopening
      return step(this.backend)
    }
  }

  /** The entry at `key`, or null. Reading is use, noted at most once a day. */
  async get<V = unknown>(key: DrawingIndexKey): Promise<DrawingIndexEntry<V> | null> {
    const found = await this.use(async (backend) => {
      const meta = await backend.meta(key)
      if (!meta) return null
      const value = await backend.value(key)
      return value === undefined ? null : { meta, value: value as V }
    })
    if (found) this.touchIfOld([found.meta])
    return found
  }

  /** The entry's meta at `key` without its value, or null. */
  async meta(key: DrawingIndexKey): Promise<DrawingIndexEntryMeta | null> {
    return this.use((backend) => backend.meta(key))
  }

  /**
   * The values at `keys` read in one step, in order (undefined where none): for readers that know
   * from `entries` which are stored. Reading is use, as `get`.
   */
  async values<V = unknown>(
    keys: readonly DrawingIndexKey[],
    metas?: readonly DrawingIndexEntryMeta[],
  ): Promise<(V | undefined)[]> {
    if (!keys.length) return []
    const values = await this.use((backend) => backend.values(keys))
    if (metas) this.touchIfOld(metas)
    return values as (V | undefined)[]
  }

  private touchIfOld(metas: readonly DrawingIndexEntryMeta[]) {
    const now = this.now()
    const old = metas.filter((meta) => now - meta.usedAt > DAY_MS).map(keyOf)
    if (old.length) void this.use((backend) => backend.touch(old, now)).catch(() => {})
  }

  /**
   * Writes `value` at `key`, dropping the page's entries of the same pass at older versions, in one
   * step. Rejects with the backend's error (out of space), changing nothing.
   */
  async put(key: DrawingIndexKey, value: unknown, options: { complete?: boolean } = {}) {
    await this.putMany([{ key, value, complete: options.complete ?? true }])
  }

  /** Writes several entries in one step (a page's passes), as `put` each. All or nothing. */
  async putMany(writes: readonly DrawingIndexWrite[]): Promise<void> {
    if (!writes.length) return
    const now = this.now()
    // Every write of this page is later than the one before (readers cache values by write time).
    const writtenAt = Math.max(now, this.lastWrite + 1)
    this.lastWrite = writtenAt
    await this.use((backend) =>
      backend.writeMany(
        writes.map(({ key, value, complete }) => ({
          meta: { ...keyOf(key), complete: complete ?? true, writtenAt, usedAt: now },
          value,
        })),
      ),
    )
    for (const assetId of new Set(writes.map((write) => write.key.assetId))) this.emit(assetId)
  }

  /** The entries of `assetId` without their values. */
  async entries(assetId: string): Promise<DrawingIndexEntryMeta[]> {
    return this.use((backend) => backend.list(assetId))
  }

  /**
   * Removes page `sourceIndex`'s entries of `assetId` (Re-index), every version: of `passes`, or of
   * every pass but `keep` when null. Returns the passes it removed (each once).
   */
  async forget(
    assetId: string,
    sourceIndex: number,
    passes: readonly string[] | null,
    keep: readonly string[] = [],
  ): Promise<string[]> {
    const removed = await this.use(async (backend) => {
      const keys = (await backend.list(assetId))
        .filter(
          (meta) =>
            meta.sourceIndex === sourceIndex &&
            (passes ? passes.includes(meta.pass) : !keep.includes(meta.pass)),
        )
        .map(keyOf)
      if (keys.length) await backend.remove(keys)
      return keys
    })
    if (removed.length) this.emit(assetId)
    return [...new Set(removed.map((key) => key.pass))]
  }

  /** Removes every entry of `assetId` (a re-run from scratch). */
  async clear(assetId: string): Promise<void> {
    await this.use(async (backend) => backend.remove((await backend.list(assetId)).map(keyOf)))
    this.emit(assetId)
  }

  /**
   * Release by scan, as the asset store's: deletes the entries of every file not in `referenced`
   * whose newest use is `ASSET_STORE.graceDays` old, and returns the released asset ids. Entries
   * of a referenced file count as used now.
   */
  async release(referenced: ReadonlySet<string>): Promise<string[]> {
    const now = this.now()
    const byAsset = new Map<string, DrawingIndexEntryMeta[]>()
    for (const meta of await this.use((backend) => backend.list())) {
      const list = byAsset.get(meta.assetId)
      if (list) list.push(meta)
      else byAsset.set(meta.assetId, [meta])
    }
    const released: string[] = []
    for (const [assetId, metas] of byAsset) {
      const usedAt = Math.max(...metas.map((meta) => meta.usedAt))
      if (referenced.has(assetId)) {
        const old = metas.filter((meta) => now - meta.usedAt > DAY_MS).map(keyOf)
        if (old.length) await this.use((backend) => backend.touch(old, now))
      } else if (now - usedAt >= ASSET_STORE.graceDays * DAY_MS) {
        await this.use((backend) => backend.remove(metas.map(keyOf)))
        released.push(assetId)
        this.emit(assetId)
      }
    }
    return released
  }
}

/** A store on a fresh in-memory backend that counts as persistent: tests. */
export const memoryDrawingIndexStore = (
  backend: DrawingIndexBackend = new MemoryDrawingIndexBackend(),
  options: DrawingIndexStoreOptions = {},
) => new DrawingIndexStore(async () => backend, options)

let shared: DrawingIndexStore | undefined
/** The one drawing index store of the page (web and desktop alike, as the asset store). */
export function browserDrawingIndexStore(): DrawingIndexStore {
  shared ??= new DrawingIndexStore(async () => {
    let factory: IDBFactory | undefined
    try {
      factory = globalThis.indexedDB
    } catch {
      /* blocked third-party storage */
    }
    return indexedDbDrawingIndexBackend(factory)
  })
  return shared
}

/**
 * The release scan of the drawing index over the saved documents, as `releaseUnusedAssets`: under
 * the repository's writer lock, every asset id a stored document names (Trash included) is kept.
 * Returns the released asset ids; nothing is released when the documents cannot be read.
 */
export async function releaseUnusedDrawingIndex(
  repository: Pick<LibraryRepository, 'writable' | 'withStoredDocuments'>,
  store: DrawingIndexStore,
): Promise<string[]> {
  if (!repository.writable) return []
  await store.ready
  return repository.withStoredDocuments((entries) =>
    store.release(new Set(entries.flatMap(storedAssetIds))),
  )
}
