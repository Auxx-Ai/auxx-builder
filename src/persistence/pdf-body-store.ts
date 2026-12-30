/**
 * The bodies of stored PDF documents (PDF-2 brief, `P2-c` and decision 13): from collection schema
 * 3 the `localStorage` collection keeps only each PDF document's header (`library-entry.ts`), and
 * the whole document, as its saved JSON, is kept here in IndexedDB (database
 * `auxx-lift-builder:pdf-documents`, object store `pdf-documents`, keyed by the document id). A
 * 2,000-markup document serializes to about 4.6 MiB, past what `localStorage` holds beside the
 * designs.
 *
 * Every write happens under the library's writer lock, body first and header second, so a reader
 * that sees a header finds its body. A record keeps the body of the revision written before as
 * well: when the header write fails after the body was written, the stored header still names a
 * body this store has. Design-free and independent of `library-store.ts`, which uses it.
 *
 * Since `ES-S0` it also holds the bodies of cost books and estimates, keyed the same way. The PDF
 * names (module, types, database and object store) are kept on purpose: renaming the IndexedDB
 * database would need a copy step for every existing library, so it waits for a reason beyond the
 * name (`ES-S4` as built). Since `ES-5` it also holds each estimate's history beside its body,
 * under keys of its own (SQ3; see "The estimate history store" below).
 */
import { idbCommitted, idbRequest, openIdb } from './idb'

/** One stored revision of a PDF document: its id and the document as saved JSON. */
export interface PdfBodyRevision {
  revisionId: string
  json: string
}

/** What the store keeps per document: the newest body written and the one before it. */
export interface PdfBodyRecord {
  documentId: string
  current: PdfBodyRevision
  previous: PdfBodyRevision | null
}

/**
 * The storage under a `PdfBodyStore`: IndexedDB in the browser (`indexedDbPdfBodyBackend`), a map
 * in the session fallback and in tests (`MemoryPdfBodyBackend`). `put` rejects with the
 * browser's `QuotaExceededError` when out of space and then leaves the record as it was.
 */
export interface PdfBodyBackend {
  get(documentId: string): Promise<PdfBodyRecord | null>
  put(record: PdfBodyRecord): Promise<void>
  delete(documentId: string): Promise<void>
  keys(): Promise<string[]>
}

export class MemoryPdfBodyBackend implements PdfBodyBackend {
  readonly records = new Map<string, PdfBodyRecord>()
  async get(documentId: string) {
    const record = this.records.get(documentId)
    return record ? structuredClone(record) : null
  }
  async put(record: PdfBodyRecord) {
    this.records.set(record.documentId, structuredClone(record))
  }
  async delete(documentId: string) {
    this.records.delete(documentId)
  }
  async keys() {
    return [...this.records.keys()]
  }
}

const DATABASE = 'auxx-lift-builder:pdf-documents'
const STORE = 'pdf-documents'

/** The IndexedDB backend, or null when the database cannot be opened (the session fallback). */
export async function indexedDbPdfBodyBackend(
  factory: IDBFactory | null | undefined,
): Promise<PdfBodyBackend | null> {
  if (!factory) return null
  let database: IDBDatabase
  try {
    database = await openIdb(factory, DATABASE, 1, (created) => {
      created.createObjectStore(STORE, { keyPath: 'documentId' })
    })
  } catch {
    return null
  }
  // A later version opened in another tab must not wait for this one.
  database.onversionchange = () => database.close()
  return {
    async get(documentId) {
      return (
        (await idbRequest<PdfBodyRecord | undefined>(
          database.transaction(STORE).objectStore(STORE).get(documentId),
        )) ?? null
      )
    },
    async put(record) {
      const transaction = database.transaction(STORE, 'readwrite')
      const done = idbCommitted(transaction)
      transaction.objectStore(STORE).put(record)
      await done
    },
    async delete(documentId) {
      const transaction = database.transaction(STORE, 'readwrite')
      const done = idbCommitted(transaction)
      transaction.objectStore(STORE).delete(documentId)
      await done
    },
    async keys() {
      return (
        await idbRequest<IDBValidKey[]>(database.transaction(STORE).objectStore(STORE).getAllKeys())
      ).map(String)
    },
  }
}

/**
 * - `persistent`: IndexedDB (or a test backend); bodies survive a reload.
 * - `session`: IndexedDB cannot be opened, so bodies would live in memory until the page closes.
 *   The library refuses to write a body then (a header without its body would be lost data); the
 *   PDF app keeps the document for the tab only, as for a file the asset store refuses.
 * - `none`: not opened yet; `await store.ready`.
 */
export type PdfBodyAvailability = 'persistent' | 'session' | 'none'

export class PdfBodyStore {
  private state: PdfBodyAvailability = 'none'
  private backend!: PdfBodyBackend
  /** Resolves once the store is open; never rejects. */
  readonly ready: Promise<void>
  /** `open` gives the persistent backend, or null (or a rejection) for the session fallback. */
  constructor(open: () => Promise<PdfBodyBackend | null>) {
    this.ready = Promise.resolve()
      .then(open)
      .catch(() => null)
      .then((backend) => {
        this.backend = backend ?? new MemoryPdfBodyBackend()
        this.state = backend ? 'persistent' : 'session'
      })
  }
  get available(): PdfBodyAvailability {
    return this.state
  }

  /** The saved JSON of `documentId` at `revisionId`, or null when the store does not have it. */
  async read(documentId: string, revisionId: string): Promise<string | null> {
    await this.ready
    const record = await this.backend.get(documentId)
    if (!record) return null
    if (record.current.revisionId === revisionId) return record.current.json
    if (record.previous?.revisionId === revisionId) return record.previous.json
    return null
  }

  /**
   * Stores `json` as revision `revisionId` of `documentId`, keeping the revision written before.
   * Rejects with the backend's error (a `QuotaExceededError` when out of space), changing nothing.
   */
  async write(documentId: string, revisionId: string, json: string): Promise<void> {
    await this.ready
    const existing = await this.backend.get(documentId)
    if (existing?.current.revisionId === revisionId && existing.current.json === json) return
    await this.backend.put({
      documentId,
      current: { revisionId, json },
      previous:
        existing && existing.current.revisionId !== revisionId
          ? existing.current
          : (existing?.previous ?? null),
    })
  }

  async delete(documentId: string): Promise<void> {
    await this.ready
    await this.backend.delete(documentId)
  }

  /**
   * Deletes every body whose document is not in `keep`, and the history of every document not in
   * it; returns the deleted ids.
   */
  async prune(keep: ReadonlySet<string>): Promise<string[]> {
    await this.ready
    const removed: string[] = []
    for (const key of await this.backend.keys()) {
      const id = key.split(HISTORY_KEY)[0]
      if (!keep.has(id)) {
        await this.backend.delete(key)
        if (id === key) removed.push(id)
      }
    }
    return removed
  }

  // --- The estimate history store (`ES-5`) ---------------------------------
  //
  // An estimate's history (`HistoryEntry` records, opaque JSON here) is kept beside its body, under
  // keys of their own in the same object store, so the body (and every revision whole-revision sync
  // pushes) no longer carries it: a meta record `<id>\0history` ({ chunks, count, batches }) and
  // chunks `<id>\0history:<n>` of at most `HISTORY_CHUNK_ENTRIES` entries, so an append writes the
  // last chunk only. `batches` remembers the last `HISTORY_BATCH_KEYS` appended batches by a hash
  // of their JSON, so a batch appended twice (an old body's history moved again) is not doubled.
  // Not under the writer lock of the library: the caller holds a lock of its own per document.

  /** The history entries of `documentId`, oldest first (empty when it has none). */
  async readHistory(documentId: string): Promise<unknown[]> {
    await this.ready
    const meta = await this.historyMeta(documentId)
    const entries: unknown[] = []
    for (let chunk = 0; chunk < meta.chunks; chunk++)
      entries.push(...(await this.historyChunk(documentId, chunk)))
    return entries
  }

  /** How many history entries `documentId` has. */
  async historyCount(documentId: string): Promise<number> {
    await this.ready
    return (await this.historyMeta(documentId)).count
  }

  /**
   * Appends `entries` to the history of `documentId`; the number appended (0 for an empty batch or
   * one appended before). Rejects with the backend's error (a quota failure) and keeps the meta
   * record as it was, so a chunk written before the failure is overwritten by the next append.
   */
  async appendHistory(documentId: string, entries: readonly unknown[]): Promise<number> {
    await this.ready
    if (!entries.length) return 0
    const meta = await this.historyMeta(documentId)
    const batch = batchKey(entries)
    if (meta.batches.includes(batch)) return 0
    let chunk = Math.max(0, meta.chunks - 1)
    let current = meta.chunks ? await this.historyChunk(documentId, chunk) : []
    // Entries with an id already appended (a save that failed after its history was written and
    // handed the entries in again with later ones) are not doubled.
    const appended = new Set(current.map(entryId).filter((id) => id !== null))
    let rest = entries.filter((entry) => {
      const id = entryId(entry)
      return id === null || !appended.has(id)
    })
    if (!rest.length) return 0
    const added = rest.length
    while (rest.length) {
      if (current.length >= HISTORY_CHUNK_ENTRIES) {
        chunk++
        current = []
      }
      const room = HISTORY_CHUNK_ENTRIES - current.length
      current = [...current, ...rest.slice(0, room)]
      rest = rest.slice(room)
      await this.backend.put(sideRecord(historyChunkKey(documentId, chunk), current))
    }
    const next: HistoryMeta = {
      chunks: chunk + 1,
      count: meta.count + added,
      batches: [...meta.batches, batch].slice(-HISTORY_BATCH_KEYS),
      ...(meta.pushed ? { pushed: meta.pushed } : {}),
    }
    await this.backend.put(sideRecord(historyMetaKey(documentId), next))
    return added
  }

  /**
   * The entries of `documentId`'s history not pushed to the cloud yet (headless follow-up C): from
   * the meta record's `pushed` count, at most `max`, oldest first, with the count they end at.
   */
  async historyToPush(
    documentId: string,
    max: number,
  ): Promise<{ entries: unknown[]; upTo: number }> {
    await this.ready
    const meta = await this.historyMeta(documentId)
    const from = Math.min(meta.pushed ?? 0, meta.count)
    const entries: unknown[] = []
    let index = 0
    for (let chunk = 0; chunk < meta.chunks && entries.length < max; chunk++) {
      const rows = await this.historyChunk(documentId, chunk)
      if (index + rows.length > from) {
        const start = Math.max(0, from - index)
        entries.push(...rows.slice(start, start + max - entries.length))
      }
      index += rows.length
    }
    return { entries, upTo: from + entries.length }
  }

  /**
   * Records that the first `upTo` entries of `documentId`'s history are in the cloud. `last` is the
   * entry pushed last: when the history was cleared meanwhile (that entry is not at `upTo - 1` any
   * more), nothing is recorded. Whether it was recorded.
   */
  async markHistoryPushed(documentId: string, upTo: number, last: unknown): Promise<boolean> {
    await this.ready
    const meta = await this.historyMeta(documentId)
    if (upTo < 1 || upTo > meta.count || upTo <= (meta.pushed ?? 0)) return false
    let index = 0
    let found: unknown
    for (let chunk = 0; chunk < meta.chunks; chunk++) {
      const rows = await this.historyChunk(documentId, chunk)
      if (upTo - 1 < index + rows.length) {
        found = rows[upTo - 1 - index]
        break
      }
      index += rows.length
    }
    if (JSON.stringify(found) !== JSON.stringify(last)) return false
    await this.backend.put(sideRecord(historyMetaKey(documentId), { ...meta, pushed: upTo }))
    return true
  }

  /** Deletes the whole history of `documentId`; the number of entries deleted. */
  async deleteHistory(documentId: string): Promise<number> {
    await this.ready
    const meta = await this.historyMeta(documentId)
    for (let chunk = 0; chunk < meta.chunks; chunk++)
      await this.backend.delete(historyChunkKey(documentId, chunk))
    if (meta.chunks || meta.count) await this.backend.delete(historyMetaKey(documentId))
    return meta.count
  }

  // --- What an agent changed while no window had the document open -----------------------
  //
  // One record per document (`agent-changes.ts`), under `<id>\0history:agent` beside the history
  // keys, so `prune` keeps and drops it with its document. Opaque JSON here.

  /** The agent changes record of `documentId`, or null. */
  async readAgentChanges(documentId: string): Promise<unknown | null> {
    await this.ready
    const record = await this.backend.get(agentChangesKey(documentId))
    return record ? parseJson(record.current.json) : null
  }

  /** Stores `value` as the agent changes record of `documentId`. Rejects as `write` does. */
  async writeAgentChanges(documentId: string, value: unknown): Promise<void> {
    await this.ready
    await this.backend.put(sideRecord(agentChangesKey(documentId), value))
  }

  /** Deletes the agent changes record of `documentId` (none: nothing happens). */
  async deleteAgentChanges(documentId: string): Promise<void> {
    await this.ready
    await this.backend.delete(agentChangesKey(documentId))
  }

  private async historyMeta(documentId: string): Promise<HistoryMeta> {
    const record = await this.backend.get(historyMetaKey(documentId))
    const value = record ? parseJson(record.current.json) : null
    if (
      value &&
      typeof value === 'object' &&
      Number.isSafeInteger((value as HistoryMeta).chunks) &&
      Number.isSafeInteger((value as HistoryMeta).count) &&
      Array.isArray((value as HistoryMeta).batches)
    )
      return value as HistoryMeta
    return { chunks: 0, count: 0, batches: [] }
  }

  private async historyChunk(documentId: string, chunk: number): Promise<unknown[]> {
    const record = await this.backend.get(historyChunkKey(documentId, chunk))
    const value = record ? parseJson(record.current.json) : null
    return Array.isArray(value) ? value : []
  }
}

/** Entries per history chunk (adjustable: a chunk is rewritten whole by an append). */
export const HISTORY_CHUNK_ENTRIES = 1000
/** The appended batches remembered against doubling. */
const HISTORY_BATCH_KEYS = 200
/** Separates a document id from its history keys (never in a document id: ids are UUIDs or text without it). */
const HISTORY_KEY = '\u0000history'

interface HistoryMeta {
  chunks: number
  count: number
  batches: string[]
  /** The first entries already pushed to the cloud with a revision (headless follow-up C). */
  pushed?: number
}

/** An entry's `id` (`HistoryEntry.id`), or null. */
const entryId = (entry: unknown): string | null =>
  entry && typeof entry === 'object' && typeof (entry as { id?: unknown }).id === 'string'
    ? (entry as { id: string }).id
    : null

const historyMetaKey = (documentId: string) => `${documentId}${HISTORY_KEY}`
const historyChunkKey = (documentId: string, chunk: number) =>
  `${documentId}${HISTORY_KEY}:${chunk}`
const agentChangesKey = (documentId: string) => `${documentId}${HISTORY_KEY}:agent`
const sideRecord = (key: string, value: unknown): PdfBodyRecord => ({
  documentId: key,
  current: { revisionId: 'history', json: JSON.stringify(value) },
  previous: null,
})
const parseJson = (json: string): unknown => {
  try {
    return JSON.parse(json)
  } catch {
    return null
  }
}
/** Two FNV-1a hashes of a batch's JSON and its length: the batch's key against doubling. */
function batchKey(entries: readonly unknown[]): string {
  const json = JSON.stringify(entries)
  let a = 0x811c9dc5
  let b = 0x01000193
  for (let i = 0; i < json.length; i++) {
    const code = json.charCodeAt(i)
    a = Math.imul(a ^ code, 0x01000193) >>> 0
    b = Math.imul(b ^ code, 0x811c9dc5) >>> 0
  }
  return `${json.length.toString(36)}-${a.toString(36)}-${b.toString(36)}`
}

/** A store on a fresh in-memory backend that counts as persistent: tests and the default. */
export const memoryPdfBodyStore = (backend: PdfBodyBackend = new MemoryPdfBodyBackend()) =>
  new PdfBodyStore(async () => backend)

let shared: PdfBodyStore | undefined
/** The one PDF body store of the page: the PDF app's library and the design app's share it. */
export function browserPdfBodyStore(): PdfBodyStore {
  shared ??= new PdfBodyStore(async () => {
    let factory: IDBFactory | undefined
    try {
      factory = globalThis.indexedDB
    } catch {
      /* blocked third-party storage */
    }
    return indexedDbPdfBodyBackend(factory)
  })
  return shared
}
