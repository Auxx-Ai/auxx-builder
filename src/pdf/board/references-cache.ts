/**
 * The References panel's cache: each level read, per scope, kept in the tab, so going back to a
 * clip shows its list at once.
 *
 * The key is the scope's (`scopeKey`): the PDF, the page (a page version is its own page id), the
 * region (a short hash of its rounded points) and, for an Element board's occurrence, the point read
 * near. A clip that changes source or outline has another key and is read again. Nothing about the
 * board is cached: where each reference stands is worked out from the board each time
 * (`referenceState`), so placing or deleting a clip changes no entry.
 *
 * An entry is `complete` when nothing was left to read or index; an incomplete one (a PDF still
 * read or indexed) is shown and read again. When the drawing index changes, every entry is kept but
 * marked stale (`generation`): it is shown at once and read again in the background.
 */
import { type ReferenceLevel, type ReferenceScope, scopeKey } from './references-read'

export interface CachedReferenceLevel {
  level: ReferenceLevel
  /** Nothing was left unread or unindexed (or the indexing was refused). */
  complete: boolean
  /** The cache's generation when it was read; older: stale, read again. */
  generation: number
}

/** The key a scope is cached under. */
export const referenceCacheKey = (scope: ReferenceScope): string => scopeKey(scope)

export class ReferenceLevelCache {
  private readonly entries = new Map<string, CachedReferenceLevel>()
  private current = 0

  constructor(private readonly maxEntries = 400) {}

  get generation(): number {
    return this.current
  }

  get size(): number {
    return this.entries.size
  }

  /** The level of `scope` as last read, or undefined. */
  get(scope: ReferenceScope): CachedReferenceLevel | undefined {
    const key = referenceCacheKey(scope)
    const entry = this.entries.get(key)
    if (entry) {
      // Most recently used last.
      this.entries.delete(key)
      this.entries.set(key, entry)
    }
    return entry
  }

  /** The level of `scope` as last read, without touching its place in the cache (render). */
  peek(scope: ReferenceScope): CachedReferenceLevel | undefined {
    return this.entries.get(referenceCacheKey(scope))
  }

  /** Whether `scope` needs reading: never read, incomplete or stale. */
  needsRead(scope: ReferenceScope): boolean {
    const entry = this.entries.get(referenceCacheKey(scope))
    return !entry || !entry.complete || entry.generation !== this.current
  }

  set(scope: ReferenceScope, level: ReferenceLevel, complete: boolean): CachedReferenceLevel {
    const key = referenceCacheKey(scope)
    const entry = { level, complete, generation: this.current }
    this.entries.delete(key)
    this.entries.set(key, entry)
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) break
      this.entries.delete(oldest)
    }
    return entry
  }

  /** Every entry stale (the drawing index changed): kept, read again when shown. */
  invalidate(): void {
    this.current++
  }

  clear(): void {
    this.entries.clear()
    this.current++
  }
}
