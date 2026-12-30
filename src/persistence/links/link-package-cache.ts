/**
 * The persisted link package cache: baked link packages in IndexedDB (`auxx-link-packages`), so
 * reopening a host whose links have not changed builds nothing.
 *
 * A cache, never a saved format: a package is keyed by its snapshot asset id, its detail level and
 * `LINK_PACKAGE_VERSION`, so an entry can never be stale, and any entry (or the whole database) may
 * be dropped at any time; a reload or a new app version may rebuild it. Packages are stored as they
 * are (structured clone keeps the typed arrays). Size stays bounded: past `LINK_PACKAGE_CACHE_BYTES`
 * (summed `stats.bytes`) the least recently used entries are deleted. The release scan drops the
 * entries whose snapshot asset is gone (`retainLinkPackages`). Every failure means a rebuild, never
 * an error to the caller.
 */
import { LINK_PACKAGE_VERSION } from '../../model/link-package-version'
import type { AnyLinkPackage, LinkDetail } from '../../model/link-package-slot'
import { idbCommitted, idbRequest, openIdb } from '../idb'

const DATABASE = 'auxx-link-packages'
const DATABASE_VERSION = 1
/** The packages as they are. Key: the cache key. */
const PACKAGES = 'packages'
/** One small entry per package (`CacheEntry`), so eviction never reads a package. */
const ENTRIES = 'entries'
const BY_USE = 'usedAt'

/** Adjustable policy: the most package bytes kept (summed `stats.bytes`). */
export const LINK_PACKAGE_CACHE_BYTES = 512 * 1024 * 1024

interface CacheEntry {
  key: string
  snapshotAssetId: string
  version: number
  bytes: number
  /** Epoch ms of the last read or write. */
  usedAt: number
}

/** The cache key of a package (DLK34, DLK36): snapshot, detail and package version. */
export const linkPackageCacheKey = (snapshotAssetId: string, detail: LinkDetail): string =>
  `${snapshotAssetId}:${detail}:v${LINK_PACKAGE_VERSION}`

/** The snapshot asset id a cache key names (an asset id holds no colon). */
const snapshotOfKey = (key: string): string => key.split(':')[0]

const warn = (what: string, error: unknown) => console.warn(`Link package cache: ${what}`, error)

export interface LinkPackageCacheOptions {
  capBytes?: number
  now?: () => number
}

export class LinkPackageCache {
  private database: Promise<IDBDatabase | null> | undefined
  private readonly capBytes: number
  private readonly now: () => number
  constructor(
    private readonly factory: () => IDBFactory | null | undefined = defaultFactory,
    options: LinkPackageCacheOptions = {},
  ) {
    this.capBytes = options.capBytes ?? LINK_PACKAGE_CACHE_BYTES
    this.now = options.now ?? Date.now
  }

  private open(): Promise<IDBDatabase | null> {
    this.database ??= (async () => {
      const factory = this.factory()
      if (!factory) return null
      try {
        const database = await openIdb(factory, DATABASE, DATABASE_VERSION, (created) => {
          created.createObjectStore(PACKAGES)
          created.createObjectStore(ENTRIES, { keyPath: 'key' }).createIndex(BY_USE, BY_USE)
        })
        database.onversionchange = () => database.close()
        return database
      } catch {
        // Blocked or unavailable storage (private mode, quota): no cache, still correct.
        return null
      }
    })()
    return this.database
  }

  /** The package under `key`; null on a miss, another package version or any read error. */
  async read(key: string): Promise<AnyLinkPackage | null> {
    try {
      const database = await this.open()
      if (!database) return null
      const transaction = database.transaction([ENTRIES, PACKAGES])
      const entry = await idbRequest<CacheEntry | undefined>(
        transaction.objectStore(ENTRIES).get(key),
      )
      const pkg = await idbRequest<AnyLinkPackage | undefined>(
        transaction.objectStore(PACKAGES).get(key),
      )
      if (!entry || !pkg) return null
      if (entry.version !== LINK_PACKAGE_VERSION || pkg.version !== LINK_PACKAGE_VERSION) {
        void this.remove([key])
        return null
      }
      void this.touch(entry)
      return pkg
    } catch {
      return null
    }
  }

  /** Stores `pkg` under `key`, then evicts past the cap. Never throws (logs and continues). */
  async write(key: string, pkg: AnyLinkPackage): Promise<void> {
    try {
      const database = await this.open()
      if (!database) return
      const transaction = database.transaction([ENTRIES, PACKAGES], 'readwrite')
      const done = idbCommitted(transaction)
      transaction.objectStore(PACKAGES).put(pkg, key)
      transaction.objectStore(ENTRIES).put({
        key,
        snapshotAssetId: snapshotOfKey(key),
        version: pkg.version,
        bytes: Math.max(0, pkg.stats?.bytes ?? 0),
        usedAt: this.now(),
      } satisfies CacheEntry)
      await done
      await this.evict(database, key)
    } catch (error) {
      warn('could not store a package', error)
    }
  }

  /**
   * Deletes every entry whose snapshot asset is not in `snapshots` (the asset ids the asset store
   * still holds), for the release scan; returns the deleted keys. Never throws.
   */
  async retain(snapshots: ReadonlySet<string>): Promise<string[]> {
    try {
      const database = await this.open()
      if (!database) return []
      const entries = await idbRequest<CacheEntry[]>(
        database.transaction(ENTRIES).objectStore(ENTRIES).getAll(),
      )
      const gone = entries.filter((entry) => !snapshots.has(entry.snapshotAssetId))
      await this.remove(gone.map((entry) => entry.key))
      return gone.map((entry) => entry.key)
    } catch (error) {
      warn('could not drop released packages', error)
      return []
    }
  }

  /** Least recently used first, until the summed bytes fit the cap; `keep` (just written) last. */
  private async evict(database: IDBDatabase, keep: string): Promise<void> {
    const entries = await idbRequest<CacheEntry[]>(
      database.transaction(ENTRIES).objectStore(ENTRIES).index(BY_USE).getAll(),
    )
    let total = entries.reduce((sum, entry) => sum + entry.bytes, 0)
    if (total <= this.capBytes) return
    const evicted: string[] = []
    for (const entry of entries) {
      if (total <= this.capBytes) break
      if (entry.key === keep) continue
      evicted.push(entry.key)
      total -= entry.bytes
    }
    // A package larger than the cap on its own is not kept either.
    if (total > this.capBytes) evicted.push(keep)
    await this.remove(evicted)
  }

  private async touch(entry: CacheEntry): Promise<void> {
    try {
      const database = await this.open()
      if (!database) return
      const transaction = database.transaction(ENTRIES, 'readwrite')
      const done = idbCommitted(transaction)
      transaction.objectStore(ENTRIES).put({ ...entry, usedAt: this.now() })
      await done
    } catch {
      /* the order of eviction only */
    }
  }

  private async remove(keys: readonly string[]): Promise<void> {
    if (!keys.length) return
    const database = await this.open()
    if (!database) return
    const transaction = database.transaction([ENTRIES, PACKAGES], 'readwrite')
    const done = idbCommitted(transaction)
    for (const key of keys) {
      transaction.objectStore(ENTRIES).delete(key)
      transaction.objectStore(PACKAGES).delete(key)
    }
    await done
  }
}

function defaultFactory(): IDBFactory | null {
  try {
    return globalThis.indexedDB ?? null
  } catch {
    return null // blocked third-party storage
  }
}

let shared: LinkPackageCache | undefined
/** The page's (or worker's) one package cache. */
export function linkPackageCache(): LinkPackageCache {
  shared ??= new LinkPackageCache()
  return shared
}
