/**
 * Pictures of sheet file pages (perf/sheet-parse-once): one picture per page of a project's sheet
 * file, drawn at intake (`pdf.sheet-index`), keyed by the file's SHA-256 and the page in it, so a
 * picture never goes stale (a sheet file never changes). The page view's low-resolution images,
 * the thumbnails and the navigator are drawn from it instead of pdf.js parsing the page
 * (`../pdf/view/sheet-previews.ts`). Derived data: IndexedDB in the browser and the desktop app's
 * renderer alike, lost with the site's data and drawn again by pdf.js where missing.
 *
 * Sized and released: each entry keeps its `bytes` and `usedAt`; past `PDF_VIEW.pictureStoreBytes`
 * the files least recently used go first, whole files at a time (never an open file); `release`
 * drops the files no stored document names any more.
 */
import { PDF_VIEW } from '../config/pdf-policy'
import type { PdfSheetPreview } from '../integrations/pdf'
import { DAY_MS } from '../units/time'
import { idbCommitted, idbRequest, openIdb } from './idb'

const DATABASE = 'auxx-sheet-previews'
const STORE = 'previews'
const FILE_INDEX = 'file'
/** Version 2: entries carry `file`, `bytes` and `usedAt`, with an index by file. */
const VERSION = 2
const MINUTE_MS = 60 * 1000

/** What `list` answers for one file: its stored pages, their bytes, and the latest use of any. */
export interface SheetPreviewFile {
  file: string
  pages: number
  bytes: number
  usedAt: number
}

export interface SheetPreviewStore {
  get(sha256: string, sourceIndex: number): Promise<PdfSheetPreview | null>
  put(sha256: string, sourceIndex: number, preview: PdfSheetPreview): Promise<void>
  /** Every file with pictures stored. */
  list(): Promise<SheetPreviewFile[]>
  /**
   * Deletes the pictures of every file not in `kept` and not open; returns the files deleted.
   * Never rejects (a store that cannot be read releases nothing).
   */
  release(kept: ReadonlySet<string>): Promise<string[]>
  /** The files whose pictures the size limit and `release` never drop (the open documents'). */
  holdOpen(files: () => Iterable<string>): void
}

/** What is stored per picture. */
interface Entry {
  file: string
  sourceIndex: number
  bytes: number
  usedAt: number
  preview: PdfSheetPreview
}

type Summary = Pick<Entry, 'file' | 'bytes' | 'usedAt'>

/** The storage under the store's rules: IndexedDB, or a map where there is none. */
interface Backend {
  get(key: string): Promise<Entry | null>
  put(key: string, entry: Entry): Promise<void>
  touch(key: string, usedAt: number): Promise<void>
  summaries(): Promise<Summary[]>
  deleteFiles(files: ReadonlySet<string>): Promise<void>
}

const keyOf = (sha256: string, sourceIndex: number) => `${sha256}|${sourceIndex}`

function memoryBackend(): Backend {
  const memory = new Map<string, Entry>()
  return {
    get: async (key) => memory.get(key) ?? null,
    put: async (key, entry) => void memory.set(key, entry),
    touch: async (key, usedAt) => {
      const entry = memory.get(key)
      if (entry) entry.usedAt = usedAt
    },
    summaries: async () =>
      [...memory.values()].map(({ file, bytes, usedAt }) => ({ file, bytes, usedAt })),
    deleteFiles: async (files) => {
      for (const [key, entry] of memory) if (files.has(entry.file)) memory.delete(key)
    },
  }
}

function indexedDbBackend(factory: IDBFactory): Backend {
  let opened: Promise<IDBDatabase | null> | null = null
  const database = () =>
    (opened ??= openIdb(factory, DATABASE, VERSION, (db) => {
      // Derived data: version 1's entries (bare pictures) are dropped and drawn again where missing.
      if (db.objectStoreNames.contains(STORE)) db.deleteObjectStore(STORE)
      db.createObjectStore(STORE).createIndex(FILE_INDEX, 'file')
    }).catch(() => null))
  return {
    async get(key) {
      const db = await database()
      if (!db) return null
      try {
        const store = db.transaction(STORE, 'readonly').objectStore(STORE)
        return ((await idbRequest(store.get(key))) as Entry | undefined) ?? null
      } catch {
        return null
      }
    },
    async put(key, entry) {
      const db = await database()
      if (!db) return
      try {
        const transaction = db.transaction(STORE, 'readwrite')
        transaction.objectStore(STORE).put(entry, key)
        await idbCommitted(transaction)
      } catch {
        /* a picture is drawn again where missing */
      }
    },
    async touch(key, usedAt) {
      const db = await database()
      if (!db) return
      try {
        const transaction = db.transaction(STORE, 'readwrite')
        const store = transaction.objectStore(STORE)
        const entry = (await idbRequest(store.get(key))) as Entry | undefined
        if (entry) store.put({ ...entry, usedAt }, key)
        await idbCommitted(transaction)
      } catch {
        /* a use not noted only makes the picture look older */
      }
    },
    async summaries() {
      const db = await database()
      if (!db) return []
      const store = db.transaction(STORE, 'readonly').objectStore(STORE)
      const entries = (await idbRequest(store.getAll())) as Entry[]
      return entries.map(({ file, bytes, usedAt }) => ({ file, bytes, usedAt }))
    },
    async deleteFiles(files) {
      const db = await database()
      if (!db) return
      const transaction = db.transaction(STORE, 'readwrite')
      const index = transaction.objectStore(STORE).index(FILE_INDEX)
      for (const file of files)
        index.openKeyCursor(file).onsuccess = (event) => {
          const cursor = (event.target as IDBRequest<IDBCursor | null>).result
          if (!cursor) return
          transaction.objectStore(STORE).delete(cursor.primaryKey)
          cursor.continue()
        }
      await idbCommitted(transaction)
    },
  }
}

export interface SheetPreviewStoreOptions {
  /** The size limit, bytes (default `PDF_VIEW.pictureStoreBytes`). */
  limitBytes?: number
  /** The least time between two limit checks, ms (default a minute). */
  trimIntervalMs?: number
  now?: () => number
}

/**
 * The store over IndexedDB (`factory`), or one in memory where there is none (`null`).
 */
export function createSheetPreviewStore(
  factory: IDBFactory | null | undefined = globalThis.indexedDB,
  options: SheetPreviewStoreOptions = {},
): SheetPreviewStore {
  const limitBytes = options.limitBytes ?? PDF_VIEW.pictureStoreBytes
  const trimIntervalMs = options.trimIntervalMs ?? MINUTE_MS
  const now = options.now ?? Date.now
  const backend = factory ? indexedDbBackend(factory) : memoryBackend()
  let openFiles: () => Iterable<string> = () => []
  let lastTrim = Number.NEGATIVE_INFINITY

  const files = async (): Promise<SheetPreviewFile[]> => {
    const byFile = new Map<string, SheetPreviewFile>()
    for (const { file, bytes, usedAt } of await backend.summaries()) {
      const known = byFile.get(file)
      if (known) {
        known.pages += 1
        known.bytes += bytes
        known.usedAt = Math.max(known.usedAt, usedAt)
      } else byFile.set(file, { file, pages: 1, bytes, usedAt })
    }
    return [...byFile.values()]
  }

  /** After a `put`: past the limit, the least recently used files go, but `spare` and open ones. */
  const trim = async (spare: string) => {
    if (now() - lastTrim < trimIntervalMs) return
    lastTrim = now()
    const all = await files()
    let total = all.reduce((sum, file) => sum + file.bytes, 0)
    if (total <= limitBytes) return
    const open = new Set(openFiles())
    const drop = new Set<string>()
    for (const file of all.sort((a, b) => a.usedAt - b.usedAt)) {
      if (total <= limitBytes) break
      if (file.file === spare || open.has(file.file)) continue
      drop.add(file.file)
      total -= file.bytes
    }
    if (drop.size) await backend.deleteFiles(drop)
  }

  return {
    async get(sha256, sourceIndex) {
      const key = keyOf(sha256, sourceIndex)
      const entry = await backend.get(key).catch(() => null)
      if (!entry) return null
      // A use is noted at most once a day, as the asset store does.
      if (now() - entry.usedAt > DAY_MS) void backend.touch(key, now()).catch(() => {})
      return entry.preview
    },
    async put(sha256, sourceIndex, preview) {
      await backend.put(keyOf(sha256, sourceIndex), {
        file: sha256,
        sourceIndex,
        bytes: preview.blob.size,
        usedAt: now(),
        preview,
      })
      await trim(sha256).catch(() => {})
    },
    list: () => files().catch(() => []),
    async release(kept) {
      try {
        const open = new Set(openFiles())
        const stale = new Set(
          (await files())
            .map((file) => file.file)
            .filter((file) => !kept.has(file) && !open.has(file)),
        )
        if (stale.size) await backend.deleteFiles(stale)
        return [...stale]
      } catch {
        return []
      }
    },
    holdOpen(files) {
      openFiles = files
    },
  }
}

let shared: SheetPreviewStore | null = null

/** The page's store, made on first use. */
export function sheetPreviewStore(): SheetPreviewStore {
  shared ??= createSheetPreviewStore()
  return shared
}
