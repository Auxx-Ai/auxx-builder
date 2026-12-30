/**
 * The shared plumbing of the per-project `localStorage` stores of the user's own view (the New
 * mark's memory, `./sheet-seen.ts`, and the hidden sheets, `./sheet-hidden.ts`): one key per
 * project under a prefix, an index of the projects with a key (most recently written last) that
 * bounds how many are kept, and other tabs' writes heard through the `storage` event.
 */

/** The storage a store reads and writes (null: memory only). */
export type ProjectLocalStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null

/** Where a store hears other tabs' writes (null: nowhere). */
export type ProjectLocalEvents = Pick<Window, 'addEventListener' | 'removeEventListener'> | null

/** This window's `localStorage`, or null when there is none or reading it throws. */
export function defaultStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

/** This window, or null outside a browser. */
export function defaultEvents(): ProjectLocalEvents {
  return typeof window === 'undefined' ? null : window
}

/** The stored list of projects with a key, read leniently (bad data: none). */
function parseIndex(json: string | null): string[] {
  try {
    const value = json ? (JSON.parse(json) as unknown) : null
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

/** The keys and bound of one store's projects. */
export interface ProjectLocalKeys {
  /** The key of a project's entry. */
  keyOf: (projectId: string) => string
  /** The key of the list of projects with an entry. */
  indexKey: string
  /** How many projects keep an entry; the least recently written are forgotten first. */
  maxProjects: number
}

/**
 * Records in the index that `projectId` was just written (`kept`: it still has an entry, which
 * goes last; otherwise it leaves the index), forgetting the least recently written projects (their
 * keys and `cache` entries) beyond the bound. Throws what `storage` throws.
 */
export function recordProjectWrite(
  storage: NonNullable<ProjectLocalStorage>,
  keys: ProjectLocalKeys,
  cache: Map<string, unknown>,
  projectId: string,
  kept: boolean,
): void {
  const index = parseIndex(storage.getItem(keys.indexKey)).filter((id) => id !== projectId)
  if (kept) index.push(projectId)
  while (index.length > keys.maxProjects) {
    const dropped = index.shift()
    if (dropped === undefined) break
    storage.removeItem(keys.keyOf(dropped))
    cache.delete(dropped)
  }
  storage.setItem(keys.indexKey, JSON.stringify(index))
}

/**
 * A store's listeners: `tell` calls each one; `subscribe` adds one, listening on `events` while
 * any is subscribed for other tabs' writes under `keyPrefix`, which drop the project's `cache`
 * entry (all of `cache` when another tab cleared the storage) before telling.
 */
export function projectLocalListeners(
  events: ProjectLocalEvents,
  keyPrefix: string,
  cache: Map<string, unknown>,
): { tell: () => void; subscribe: (listener: () => void) => () => void } {
  const listeners = new Set<() => void>()
  const tell = () => {
    for (const listener of [...listeners]) listener()
  }
  const onStorage = (event: Event) => {
    const key = (event as StorageEvent).key
    // `null`: another tab cleared the storage.
    if (key !== null && key !== undefined && !key.startsWith(keyPrefix)) return
    if (key === null || key === undefined) cache.clear()
    else cache.delete(key.slice(keyPrefix.length))
    tell()
  }
  const subscribe = (listener: () => void) => {
    if (!listeners.size) events?.addEventListener('storage', onStorage)
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
      if (!listeners.size) events?.removeEventListener('storage', onStorage)
    }
  }
  return { tell, subscribe }
}
