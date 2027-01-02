/**
 * Binary files of the designs, kept in IndexedDB beside the designs in `localStorage`. An asset is
 * keyed by the SHA-256 of its bytes, so the same file is stored once and a stored asset never
 * changes: two tabs cannot conflict on one. A design saves only the key; nothing here is part of a
 * saved design.
 */
import { ASSET_STORE } from '../config/asset-policy'
import { PersistenceError } from './library-store'
import { sha256HexOf } from './digest'
import { idbCommitted, idbRequest, openIdb } from './idb'
import { DAY_MS } from '../units/time'

/** What a record saves about a stored file. `id` is the SHA-256 of the bytes in lowercase hex. */
export interface AssetRef {
  id: string
  mime: string
  bytes: number
}
/** A stored asset without its bytes. `lastUsedAt` is epoch milliseconds (see `release`). */
export interface AssetEntry extends AssetRef {
  lastUsedAt: number
}
/**
 * - `persistent`: IndexedDB; assets survive a reload.
 * - `session`: IndexedDB cannot be opened (a blocked third-party iframe, a private window), so
 *   assets live in memory until the page closes.
 * - `none`: not opened yet. Every method opens the store first; `await store.ready` to read this.
 */
export type AssetAvailability = 'persistent' | 'session' | 'none'

/**
 * The storage under an `AssetStore`: IndexedDB in the browser (`indexedDbAssetBackend`), a map in
 * the session fallback and in tests (`MemoryAssetBackend`). `write` stores the entry and its bytes
 * together or not at all and rejects with the browser's `QuotaExceededError` when out of space.
 */
export interface AssetBackend {
  entry(id: string): Promise<AssetEntry | null>
  /** The bytes in order: one buffer, or the parts of a large file (`ASSET_STORE.partBytes`). */
  data(id: string): Promise<ArrayBuffer[] | null>
  write(entry: AssetEntry, data: ArrayBuffer): Promise<void>
  /** Sets `lastUsedAt` of a stored asset; nothing when it is not stored. */
  touch(id: string, at: number): Promise<void>
  remove(id: string): Promise<void>
  entries(): Promise<AssetEntry[]>
}

export class MemoryAssetBackend implements AssetBackend {
  private readonly assets = new Map<string, { entry: AssetEntry; data: ArrayBuffer }>()
  async entry(id: string) {
    const stored = this.assets.get(id)
    return stored ? { ...stored.entry } : null
  }
  async data(id: string) {
    const data = this.assets.get(id)?.data
    return data ? [data] : null
  }
  async write(entry: AssetEntry, data: ArrayBuffer) {
    this.assets.set(entry.id, { entry: { ...entry }, data })
  }
  async touch(id: string, at: number) {
    const stored = this.assets.get(id)
    if (stored) stored.entry.lastUsedAt = at
  }
  async remove(id: string) {
    this.assets.delete(id)
  }
  async entries() {
    return [...this.assets.values()].map((stored) => ({ ...stored.entry }))
  }
}

const DATABASE = 'auxx-lift-builder:assets'
/**
 * Version 2 adds `parts` (October 23); a version 1 database is upgraded in place, its files left as
 * they are, since a file stored as one value still reads.
 */
const DATABASE_VERSION = 2
/**
 * Entries without bytes, so a listing never reads the files. Key: the asset id. A file stored in
 * parts also saves `parts`, their count; an entry without it has its bytes in `data`.
 */
const ENTRIES = 'entries'
/** The bytes as an `ArrayBuffer` (a `Blob` in IndexedDB is unreliable in WebKit). Key: the asset id. */
const DATA = 'data'
/** The bytes of a file over `ASSET_STORE.partBytes`, one `ArrayBuffer` per part. Key: `[id, index]`. */
const PARTS = 'parts'

/** An entry as stored: `parts` only on a file stored in parts. */
type StoredEntry = AssetEntry & { parts?: number }
const entryOf = ({ parts: _, ...entry }: StoredEntry): AssetEntry => entry

/**
 * The IndexedDB backend, or null when the database cannot be opened (the session fallback). A file
 * over `partBytes` is written in parts of that size, in the one transaction of its entry, and read
 * back as the list of its parts, so no second copy of the whole file is assembled.
 */
export async function indexedDbAssetBackend(
  factory: IDBFactory | null | undefined,
  keyRange: typeof IDBKeyRange | undefined = globalThis.IDBKeyRange,
  partBytes: number = ASSET_STORE.partBytes,
): Promise<AssetBackend | null> {
  if (!factory || !keyRange) return null
  /** Every part `[id, index]` of one file. */
  const partsOf = (id: string) => keyRange.bound([id, 0], [id, Number.POSITIVE_INFINITY])
  let database: IDBDatabase
  try {
    database = await openIdb(factory, DATABASE, DATABASE_VERSION, (created, oldVersion) => {
      if (oldVersion < 1) {
        created.createObjectStore(ENTRIES, { keyPath: 'id' })
        created.createObjectStore(DATA)
      }
      if (oldVersion < 2) created.createObjectStore(PARTS)
    })
  } catch {
    return null
  }
  // A later version opened in another tab must not wait for this one.
  database.onversionchange = () => database.close()
  return {
    async entry(id) {
      const stored = await idbRequest<StoredEntry | undefined>(
        database.transaction(ENTRIES).objectStore(ENTRIES).get(id),
      )
      return stored ? entryOf(stored) : null
    },
    async data(id) {
      const transaction = database.transaction([ENTRIES, DATA, PARTS])
      const stored = await idbRequest<StoredEntry | undefined>(
        transaction.objectStore(ENTRIES).get(id),
      )
      if (stored?.parts === undefined) {
        const data = await idbRequest<ArrayBuffer | undefined>(
          transaction.objectStore(DATA).get(id),
        )
        return data ? [data] : null
      }
      const parts = await idbRequest<ArrayBuffer[]>(
        transaction.objectStore(PARTS).getAll(partsOf(id)),
      )
      // A part missing is a missing file, never a shorter one.
      return parts.length === stored.parts ? parts : null
    },
    async write(entry, data) {
      const transaction = database.transaction([ENTRIES, DATA, PARTS], 'readwrite')
      const done = idbCommitted(transaction)
      if (data.byteLength <= partBytes) {
        transaction.objectStore(DATA).put(data, entry.id)
        transaction.objectStore(ENTRIES).put(entry)
      } else {
        // Each part is cloned into the transaction as it is put, so only one part's copy is held
        // here at a time.
        const parts = transaction.objectStore(PARTS)
        const count = Math.ceil(data.byteLength / partBytes)
        for (let index = 0; index < count; index++)
          parts.put(data.slice(index * partBytes, (index + 1) * partBytes), [entry.id, index])
        transaction.objectStore(ENTRIES).put({ ...entry, parts: count } satisfies StoredEntry)
      }
      await done
    },
    async touch(id, at) {
      const transaction = database.transaction(ENTRIES, 'readwrite')
      const done = idbCommitted(transaction)
      const store = transaction.objectStore(ENTRIES)
      const request = store.get(id)
      request.onsuccess = () => {
        if (request.result) store.put({ ...(request.result as AssetEntry), lastUsedAt: at })
      }
      await done
    },
    async remove(id) {
      const transaction = database.transaction([ENTRIES, DATA, PARTS], 'readwrite')
      const done = idbCommitted(transaction)
      transaction.objectStore(ENTRIES).delete(id)
      transaction.objectStore(DATA).delete(id)
      transaction.objectStore(PARTS).delete(partsOf(id))
      await done
    },
    async entries() {
      const stored = await idbRequest<StoredEntry[]>(
        database.transaction(ENTRIES).objectStore(ENTRIES).getAll(),
      )
      return stored.map(entryOf)
    },
  }
}

/** SHA-256 of `bytes` in lowercase hex: the id of an asset with this content. */
export async function sha256Hex(bytes: Uint8Array | ArrayBuffer): Promise<string> {
  if (!globalThis.crypto?.subtle)
    throw new PersistenceError('unavailable', 'This browser cannot fingerprint files here.')
  return sha256HexOf(bytes)
}

/** A size for a message: "1.2 GB", "4.2 MB", "310 KB". */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`
}

const isQuotaError = (error: unknown) =>
  typeof error === 'object' &&
  error !== null &&
  (error as { name?: unknown }).name === 'QuotaExceededError'

/**
 * Files the app ships itself (the built-in catalog meshes, `catalog-mesh-files.ts`), kept apart
 * because open code never imports the catalog. The store reads one it does not hold from here.
 */
export interface ShippedAssets {
  has(id: string): boolean
  /** The file; null when the app's host has none. Rejects when it cannot be reached now. */
  read(id: string): Promise<{ bytes: ArrayBuffer; mime: string } | null>
}

/** After a shipped file could not be reached, subscribers are told to ask again this much later. */
const SHIPPED_RETRY_MS = 30_000

export interface AssetStoreOptions {
  now?: () => number
  /** Read at each ask, so it may be registered after the store was created. */
  shipped?: () => ShippedAssets | undefined
  /** Calls `again` once a shipped file is worth asking for again; a timer by default. */
  retryShipped?: (again: () => void) => void
  /** Asks the browser to keep the storage (`navigator.storage.persist`); a refusal is ignored. */
  persist?: () => Promise<unknown> | undefined
}

export class AssetStore {
  private state: AssetAvailability = 'none'
  private backend!: AssetBackend
  private persistAsked = false
  /** Shipped files being fetched: everyone asking for one shares its fetch. */
  private readonly fetching = new Map<string, Promise<Blob | null>>()
  private retryPending = false
  private readonly now: () => number
  private readonly listeners = new Set<() => void>()
  /** Resolves once the store is open; never rejects. */
  readonly ready: Promise<void>
  /**
   * `open` gives the persistent backend, or null (or a rejection) when there is none; the store
   * then runs on a `MemoryAssetBackend` and `available` is `'session'`.
   */
  constructor(
    open: () => Promise<AssetBackend | null>,
    private readonly options: AssetStoreOptions = {},
  ) {
    this.now = options.now ?? Date.now
    this.ready = Promise.resolve()
      .then(open)
      .catch(() => null)
      .then((backend) => {
        this.backend = backend ?? new MemoryAssetBackend()
        this.state = backend ? 'persistent' : 'session'
      })
  }
  get available(): AssetAvailability {
    return this.state
  }
  /**
   * Calls `listener` after a file was written or deleted by this store, and some time after a
   * shipped file could not be reached, so what was asked before
   * (`has`) can be asked again; returns the unsubscribe. Another tab's writes are not announced.
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }
  private announce(): void {
    for (const listener of [...this.listeners]) listener()
  }

  /**
   * Stores `bytes` and returns their reference; bytes already stored are not written again. Out of
   * space rejects with a `PersistenceError` of code `quota` and leaves the store as it was.
   */
  async put(bytes: Uint8Array | ArrayBuffer, mime: string): Promise<AssetRef> {
    await this.ready
    const id = await sha256Hex(bytes)
    const stored = await this.touchStored(id)
    if (stored) return stored
    // A copy of its own, so later changes to the caller's buffer cannot reach the stored asset.
    const data =
      bytes instanceof Uint8Array ? (bytes.slice().buffer as ArrayBuffer) : bytes.slice(0)
    return this.write(id, data, mime)
  }

  /**
   * Stores a file handed over as a `Blob` (project sheet files): its bytes are read once into a
   * buffer of their own and written as they are, with no further copy. `expectedId`: the SHA-256
   * the caller computed (intake hashes while splitting); a file whose bytes hash to another id is
   * refused `invalid` and nothing is written. Otherwise as `put`.
   */
  async putBlob(blob: Blob, mime: string, expectedId?: string): Promise<AssetRef> {
    await this.ready
    const known = expectedId === undefined ? null : await this.touchStored(expectedId)
    if (known) return known
    const data = await blob.arrayBuffer()
    const id = await sha256Hex(data)
    if (expectedId !== undefined && id !== expectedId)
      throw new PersistenceError(
        'invalid',
        'The file’s content does not match its fingerprint. Nothing was stored.',
      )
    return (expectedId === undefined && (await this.touchStored(id))) || this.write(id, data, mime)
  }

  /** The reference of a stored asset, noted as used now; null when it is not stored. */
  private async touchStored(id: string): Promise<AssetRef | null> {
    const existing = await this.backend.entry(id)
    if (!existing) return null
    await this.backend.touch(id, this.now())
    return { id, mime: existing.mime, bytes: existing.bytes }
  }

  /** Writes `data` (owned by the store from here) as the new asset `id`; `put`'s errors. */
  private async write(
    id: string,
    data: ArrayBuffer,
    mime: string,
    askPersist = true,
  ): Promise<AssetRef> {
    const ref: AssetRef = { id, mime, bytes: data.byteLength }
    try {
      await this.backend.write({ ...ref, lastUsedAt: this.now() }, data)
    } catch (error) {
      if (isQuotaError(error))
        throw new PersistenceError(
          'quota',
          `The browser has no room for this file (${formatBytes(data.byteLength)} needed). Nothing was changed.`,
        )
      throw new PersistenceError('unavailable', 'The file could not be stored in this browser.')
    }
    this.announce()
    if (askPersist) await this.askPersist()
    return ref
  }

  private async askPersist(): Promise<void> {
    if (this.state !== 'persistent' || this.persistAsked) return
    this.persistAsked = true
    try {
      await this.options.persist?.()
    } catch {
      /* a refusal changes nothing */
    }
  }

  /** The bytes of `id`, a shipped file fetched when it is not stored; null when there are none. */
  async get(id: string): Promise<Blob | null> {
    await this.ready
    const entry = await this.backend.entry(id)
    const data = entry && (await this.backend.data(id))
    if (!entry || !data) return this.shippedFile(id)
    // Reading is use, noted at most once a day so that drawing an asset does not write each time.
    if (this.now() - entry.lastUsedAt > DAY_MS)
      void this.backend.touch(id, this.now()).catch(() => {})
    // The parts of a large file become one blob as they are, without joining them first.
    return new Blob(data, { type: entry.mime })
  }
  /** Whether `get` can give the file: stored, or shipped with the app. */
  async has(id: string): Promise<boolean> {
    await this.ready
    return (await this.backend.entry(id)) !== null || !!this.options.shipped?.()?.has(id)
  }

  /**
   * The shipped file `id`, kept in the store from then on; null when the app ships no such file,
   * its bytes are not the ones `id` names or it cannot be reached. Nothing remembers a failure: the
   * next ask fetches again, and the subscribers are told to ask once it may be back.
   */
  private shippedFile(id: string): Promise<Blob | null> {
    const shipped = this.options.shipped?.()
    if (!shipped?.has(id)) return Promise.resolve(null)
    const running = this.fetching.get(id)
    if (running) return running
    const fetching = this.fetchShipped(shipped, id).finally(() => this.fetching.delete(id))
    this.fetching.set(id, fetching)
    return fetching
  }

  private async fetchShipped(shipped: ShippedAssets, id: string): Promise<Blob | null> {
    let file: Awaited<ReturnType<ShippedAssets['read']>>
    try {
      file = await shipped.read(id)
    } catch {
      this.retryShippedLater()
      return null
    }
    // A host without the file may answer with its start page.
    if (!file || (await sha256Hex(file.bytes)) !== id) return null
    // Not the user's own file, so no reason to ask the browser to keep the storage. Without room
    // it is still drawn, and fetched again next time.
    await this.write(id, file.bytes, file.mime, false).catch(() => {})
    return new Blob([file.bytes], { type: file.mime })
  }

  private retryShippedLater(): void {
    if (this.retryPending) return
    this.retryPending = true
    const retry =
      this.options.retryShipped ?? ((again: () => void) => void setTimeout(again, SHIPPED_RETRY_MS))
    retry(() => {
      this.retryPending = false
      this.announce()
    })
  }

  async delete(id: string): Promise<void> {
    await this.ready
    await this.backend.remove(id)
    this.announce()
  }
  async list(): Promise<AssetEntry[]> {
    await this.ready
    return this.backend.entries()
  }

  /**
   * Release by scan: deletes every asset that is not in `referenced` and went unused for
   * `ASSET_STORE.graceDays`, and returns the deleted ids. `referenced` is every id a stored document
   * names, Trash included (`releaseUnusedAssets`); a referenced asset counts as used now.
   */
  async release(referenced: ReadonlySet<string>): Promise<string[]> {
    await this.ready
    const now = this.now()
    const released: string[] = []
    for (const entry of await this.backend.entries()) {
      const idleMs = now - entry.lastUsedAt
      if (referenced.has(entry.id)) {
        if (idleMs > DAY_MS) await this.backend.touch(entry.id, now)
      } else if (idleMs >= ASSET_STORE.graceDays * DAY_MS) {
        await this.backend.remove(entry.id)
        released.push(entry.id)
      }
    }
    return released
  }
}

let shippedAssets: ShippedAssets | undefined
/** Sets the shipped files `browserAssetStore()` of this page or worker reads. */
export function registerShippedAssets(shipped: ShippedAssets): void {
  shippedAssets = shipped
}

let shared: AssetStore | undefined
/** The one asset store of the page: the editor session, the import and the scene share it. */
export function browserAssetStore(): AssetStore {
  shared ??= new AssetStore(
    async () => {
      let factory: IDBFactory | undefined
      try {
        factory = globalThis.indexedDB
      } catch {
        /* blocked third-party storage */
      }
      return indexedDbAssetBackend(factory)
    },
    {
      shipped: () => shippedAssets,
      persist: () =>
        typeof navigator !== 'undefined' ? navigator.storage?.persist?.() : undefined,
    },
  )
  return shared
}
