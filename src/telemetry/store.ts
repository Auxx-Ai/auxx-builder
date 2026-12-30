/**
 * The local store: IndexedDB `auxx-telemetry` in the web app and the desktop app's renderer alike
 * (Electron keeps it in the app's data folder), or a map where there is no IndexedDB. Nothing is
 * sent anywhere.
 *
 * Two object stores: `snapshots` (by id, with an index by time and size, so the limits are kept
 * without reading the snapshots themselves) and `sessions` (by session id). After every put the
 * limits apply: at most `maxSnapshots` snapshots and about `maxBytes` (their JSON length), oldest
 * first; sessions not updated for `sessionDays` go, on open and on put.
 *
 * The store never throws to its callers: a quota, blocked or broken database is logged once with
 * `console.warn`, and the store goes on in memory (a list answers what it can).
 *
 * The IndexedDB plumbing mirrors `src/persistence/idb.ts`, copied rather than imported because this
 * folder is a leaf.
 */
import type { LagSnapshot, SessionSummary, TelemetryStore } from './types'
import { STORE_LIMITS } from './types'

export interface StoreLimits {
  maxSnapshots: number
  maxBytes: number
  sessionDays: number
}

export interface TelemetryStoreOptions {
  /** The IndexedDB to use; null for the in-memory store. Defaults to `globalThis.indexedDB`. */
  factory?: IDBFactory | null
  /** Epoch ms, for the session retention. */
  now?: () => number
  limits?: Partial<StoreLimits>
}

const DAY_MS = 24 * 60 * 60 * 1000
const VERSION = 1
const SNAPSHOTS = 'snapshots'
const SESSIONS = 'sessions'
/** Over `[time, bytes]`, so a key cursor reads both without loading a snapshot. */
const TIME_INDEX = 'time'

/** A stored snapshot's place in the limits. */
export interface SnapshotEntry {
  id: string
  time: number
  bytes: number
}

/** The size a snapshot counts for: its JSON length (an estimate, UTF-16 units). */
export function snapshotBytes(snapshot: LagSnapshot): number {
  return JSON.stringify(snapshot).length
}

/**
 * The snapshots to drop to keep `maxSnapshots` and `maxBytes`: the newest are kept while both
 * hold, the rest go, oldest first. The newest snapshot is always kept, even alone over `maxBytes`.
 */
export function snapshotsToDrop(
  entries: readonly SnapshotEntry[],
  limits: Pick<StoreLimits, 'maxSnapshots' | 'maxBytes'>,
): string[] {
  const newestFirst = [...entries].sort((a, b) => b.time - a.time)
  const drop: string[] = []
  let kept = 0
  let bytes = 0
  for (const entry of newestFirst) {
    const fits = kept < limits.maxSnapshots && bytes + entry.bytes <= limits.maxBytes
    if (kept === 0 || (fits && drop.length === 0)) {
      kept++
      bytes += entry.bytes
    } else drop.push(entry.id)
  }
  return drop
}

/** The sessions not updated within `sessionDays` of `now`. */
export function sessionsToDrop(
  sessions: readonly Pick<SessionSummary, 'sessionId' | 'updated'>[],
  now: number,
  sessionDays: number,
): string[] {
  const cutoff = now - sessionDays * DAY_MS
  return sessions.filter((session) => session.updated < cutoff).map((s) => s.sessionId)
}

const newestSnapshotsFirst = (a: LagSnapshot, b: LagSnapshot) => b.time - a.time
const newestSessionsFirst = (a: SessionSummary, b: SessionSummary) => b.started - a.started

/** What is stored per snapshot. */
interface SnapshotRecord extends SnapshotEntry {
  snapshot: LagSnapshot
}

interface Context {
  limits: StoreLimits
  now: () => number
}

function memoryStore({ limits, now }: Context): TelemetryStore {
  const snapshots = new Map<string, SnapshotRecord>()
  const sessions = new Map<string, SessionSummary>()
  const pruneSessions = () => {
    for (const id of sessionsToDrop([...sessions.values()], now(), limits.sessionDays))
      sessions.delete(id)
  }
  return {
    async putSnapshot(snapshot) {
      snapshots.set(snapshot.id, {
        id: snapshot.id,
        time: snapshot.time,
        bytes: snapshotBytes(snapshot),
        snapshot,
      })
      for (const id of snapshotsToDrop([...snapshots.values()], limits)) snapshots.delete(id)
    },
    listSnapshots: async () =>
      [...snapshots.values()].map((record) => record.snapshot).sort(newestSnapshotsFirst),
    async putSession(summary) {
      sessions.set(summary.sessionId, summary)
      pruneSessions()
    },
    async listSessions() {
      pruneSessions()
      return [...sessions.values()].sort(newestSessionsFirst)
    },
    async clear() {
      snapshots.clear()
      sessions.clear()
    },
  }
}

const request = <T>(req: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })

const committed = (transaction: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error)
    transaction.onerror = () => reject(transaction.error)
  })

function open(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  const req = factory.open(name, VERSION)
  req.onupgradeneeded = () => {
    const db = req.result
    if (!db.objectStoreNames.contains(SNAPSHOTS))
      db.createObjectStore(SNAPSHOTS, { keyPath: 'id' }).createIndex(TIME_INDEX, ['time', 'bytes'])
    if (!db.objectStoreNames.contains(SESSIONS))
      db.createObjectStore(SESSIONS, { keyPath: 'sessionId' })
  }
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
    req.onblocked = () => reject(new Error('blocked'))
  })
}

/** Deletes the sessions past retention, within `transaction` (already holding `put`s, if any). */
function pruneSessionsIn(transaction: IDBTransaction, { limits, now }: Context): void {
  const store = transaction.objectStore(SESSIONS)
  const all = store.getAll()
  all.onsuccess = () => {
    const sessions = all.result as SessionSummary[]
    for (const id of sessionsToDrop(sessions, now(), limits.sessionDays)) store.delete(id)
  }
}

/** Deletes the snapshots past the limits, within `transaction` (after its `put`). */
function trimSnapshotsIn(transaction: IDBTransaction, limits: StoreLimits): void {
  const store = transaction.objectStore(SNAPSHOTS)
  const entries: SnapshotEntry[] = []
  const cursor = store.index(TIME_INDEX).openKeyCursor()
  cursor.onsuccess = () => {
    const at = cursor.result
    if (at) {
      const [time, bytes] = at.key as [number, number]
      entries.push({ id: String(at.primaryKey), time, bytes })
      at.continue()
      return
    }
    for (const id of snapshotsToDrop(entries, limits)) store.delete(id)
  }
}

function indexedDbStore(factory: IDBFactory, name: string, context: Context): TelemetryStore {
  let warned = false
  const warn = (what: string, error: unknown) => {
    if (warned) return
    warned = true
    console.warn(`telemetry store: ${what} failed; lags are kept in memory only`, error)
  }
  // When the database cannot be opened or written, the session goes on in memory.
  const fallback = memoryStore(context)

  let opened: Promise<IDBDatabase | null> | null = null
  const database = () =>
    (opened ??= Promise.resolve()
      .then(() => open(factory, name))
      .then(async (db) => {
        const transaction = db.transaction(SESSIONS, 'readwrite')
        pruneSessionsIn(transaction, context)
        await committed(transaction).catch((error) => warn('pruning sessions', error))
        return db
      })
      .catch((error) => {
        warn('opening', error)
        return null
      }))

  /** Runs a write; on failure, warns once and makes the same write in memory. */
  async function write(
    stores: string[],
    run: (transaction: IDBTransaction) => void,
    inMemory: () => Promise<void>,
  ): Promise<void> {
    const db = await database()
    if (db) {
      try {
        const transaction = db.transaction(stores, 'readwrite')
        run(transaction)
        await committed(transaction)
        return
      } catch (error) {
        warn('writing', error)
      }
    }
    await inMemory()
  }

  /** The stored items with the ones kept in memory instead (by key, memory winning), in order. */
  async function read<T>(
    run: (db: IDBDatabase) => Promise<T[]>,
    inMemory: () => Promise<T[]>,
    key: (item: T) => string,
    order: (a: T, b: T) => number,
  ): Promise<T[]> {
    const db = await database()
    const extra = await inMemory()
    if (!db) return extra
    try {
      const byKey = new Map((await run(db)).map((item) => [key(item), item]))
      for (const item of extra) byKey.set(key(item), item)
      return [...byKey.values()].sort(order)
    } catch (error) {
      warn('reading', error)
      return extra
    }
  }

  return {
    putSnapshot: (snapshot) =>
      write(
        [SNAPSHOTS],
        (transaction) => {
          const record: SnapshotRecord = {
            id: snapshot.id,
            time: snapshot.time,
            bytes: snapshotBytes(snapshot),
            snapshot,
          }
          transaction.objectStore(SNAPSHOTS).put(record)
          trimSnapshotsIn(transaction, context.limits)
        },
        () => fallback.putSnapshot(snapshot),
      ),
    listSnapshots: () =>
      read(
        async (db) => {
          const store = db.transaction(SNAPSHOTS, 'readonly').objectStore(SNAPSHOTS)
          const records = (await request(store.getAll())) as SnapshotRecord[]
          return records.map((record) => record.snapshot)
        },
        () => fallback.listSnapshots(),
        (snapshot) => snapshot.id,
        newestSnapshotsFirst,
      ),
    putSession: (summary) =>
      write(
        [SESSIONS],
        (transaction) => {
          transaction.objectStore(SESSIONS).put(summary)
          pruneSessionsIn(transaction, context)
        },
        () => fallback.putSession(summary),
      ),
    listSessions: () =>
      read(
        async (db) => {
          const store = db.transaction(SESSIONS, 'readonly').objectStore(SESSIONS)
          return (await request(store.getAll())) as SessionSummary[]
        },
        () => fallback.listSessions(),
        (session) => session.sessionId,
        newestSessionsFirst,
      ),
    async clear() {
      await fallback.clear()
      await write(
        [SNAPSHOTS, SESSIONS],
        (transaction) => {
          transaction.objectStore(SNAPSHOTS).clear()
          transaction.objectStore(SESSIONS).clear()
        },
        async () => {},
      )
    },
  }
}

export function createTelemetryStore(
  dbName = 'auxx-telemetry',
  options: TelemetryStoreOptions = {},
): TelemetryStore {
  const context: Context = {
    limits: { ...STORE_LIMITS, ...options.limits },
    now: options.now ?? Date.now,
  }
  const factory = options.factory === undefined ? globalThis.indexedDB : options.factory
  return factory ? indexedDbStore(factory, dbName, context) : memoryStore(context)
}
