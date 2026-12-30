/**
 * One library listing for the user interface: the rows of a library (`LibraryStore.listLibrary`),
 * read once and kept, updated when the library changes (another tab's change, this page's own
 * writes) or when asked (`refresh`). The library dialogs and the recent documents of every app read
 * it instead of listing the library each on its own. It lives at module level, one per library
 * object, so it survives route changes between the apps: an app shown again starts from the last
 * rows.
 *
 * Structural types only (the shell imports neither app nor the persistence layer): any library
 * with `listLibrary` and `subscribe` will do.
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react'

/** What the store needs of a library (`LibraryStore`, `DesignLibraryStore`). */
export interface LibraryListingSource<Entry> {
  listLibrary(): Promise<Entry[]>
  /** Another tab or window changed the library; returns the unsubscribe. */
  subscribe(listener: () => void): () => void
  /** This page's own committed writes; returns the unsubscribe. */
  subscribeOwnWrites?(listener: () => void): () => void
}

/** One state of the listing; a new object whenever anything in it changes. */
export interface LibraryListing<Entry> {
  /** The rows of the last listing that came back (none before the first). */
  readonly entries: readonly Entry[]
  /** True once a listing came back, or failed. */
  readonly loaded: boolean
  /** The last listing failed (the library could not be read); `entries` are the last good rows. */
  readonly failed: boolean
}

export interface LibraryEntriesStore<Entry> {
  /** The current state (stable while nothing changes, for `useSyncExternalStore`). */
  current(): LibraryListing<Entry>
  /** The rows of the last listing (`current().entries`). */
  entries(): readonly Entry[]
  /**
   * Calls `listener` whenever the state changes; returns the unsubscribe. The first subscriber
   * lists the library when it was never listed or changed since.
   */
  subscribe(listener: () => void): () => void
  /**
   * Lists the library again; resolves with the state after it. Calls while a listing runs share
   * one more listing after it, so a change during a listing is never missed.
   */
  refresh(): Promise<LibraryListing<Entry>>
  /**
   * The listing as of now without a needless read: the last rows while the library did not change
   * since they were listed, else those of the listing running or of one more.
   */
  fresh(): Promise<LibraryListing<Entry>>
}

const EMPTY: LibraryListing<never> = Object.freeze({
  entries: Object.freeze([]) as readonly never[],
  loaded: false,
  failed: false,
})

/** A store over `library`; `libraryEntriesStore` keeps one per library. Exported for tests. */
export function createLibraryEntriesStore<Entry>(
  library: LibraryListingSource<Entry>,
): LibraryEntriesStore<Entry> {
  let state: LibraryListing<Entry> = EMPTY
  const listeners = new Set<() => void>()
  /** The library changed since the last listing started (or was never listed). */
  let stale = true
  let running: Promise<LibraryListing<Entry>> | null = null
  let again: Promise<LibraryListing<Entry>> | null = null
  const set = (next: LibraryListing<Entry>) => {
    // Listed again with nothing changed (a write that left the listing as it was): no render.
    if (
      next.loaded === state.loaded &&
      next.failed === state.failed &&
      (next.entries === state.entries ||
        JSON.stringify(next.entries) === JSON.stringify(state.entries))
    )
      return
    state = next
    for (const listener of [...listeners]) listener()
  }
  const list = async (): Promise<LibraryListing<Entry>> => {
    stale = false
    try {
      const entries = await library.listLibrary()
      set({ entries, loaded: true, failed: false })
    } catch {
      set({ entries: state.entries, loaded: true, failed: true })
    }
    return state
  }
  const refresh = (): Promise<LibraryListing<Entry>> => {
    if (!running) {
      running = list().finally(() => {
        running = null
      })
      return running
    }
    // One more listing after the one running, shared by every call meanwhile.
    again ??= running.then(() => {
      again = null
      return refresh()
    })
    return again
  }
  const changed = () => {
    stale = true
    if (listeners.size) void refresh()
  }
  // Listened to for the life of the page: the store is one per platform library.
  try {
    library.subscribe(changed)
    library.subscribeOwnWrites?.(changed)
  } catch {
    // No change events here: `refresh` still lists the library.
  }
  return {
    current: () => state,
    entries: () => state.entries,
    subscribe(listener) {
      listeners.add(listener)
      if (stale && !running) void refresh()
      return () => void listeners.delete(listener)
    },
    refresh,
    fresh() {
      if (stale) return refresh()
      return running ?? Promise.resolve(state)
    },
  }
}

const stores = new WeakMap<object, LibraryEntriesStore<unknown>>()

/** The one listing store of `library` in this page. */
export function libraryEntriesStore<Entry>(
  library: LibraryListingSource<Entry>,
): LibraryEntriesStore<Entry> {
  let store = stores.get(library) as LibraryEntriesStore<Entry> | undefined
  if (!store) {
    store = createLibraryEntriesStore(library)
    stores.set(library, store as LibraryEntriesStore<unknown>)
  }
  return store
}

const NO_SUBSCRIPTION = () => () => {}

/**
 * The listing of `library` for a component (null: the empty state). Shown at once from the last
 * rows; listed again when the library changed since. With `active` false nothing is read and the
 * last rows stay (a dialog's close animation).
 */
export function useLibraryEntries<Entry>(
  library: LibraryListingSource<Entry> | null | undefined,
  active = true,
): LibraryListing<Entry> {
  const store = library ? libraryEntriesStore(library) : null
  const subscribe = useCallback(
    (listener: () => void) => (store && active ? store.subscribe(listener) : NO_SUBSCRIPTION()),
    [store, active],
  )
  const snapshot = useCallback(
    (): LibraryListing<Entry> => (store ? store.current() : EMPTY),
    [store],
  )
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

/**
 * Lists `library` again whenever one of `triggers` changes while `active` (an action in a dialog,
 * a session change): the store's own change events cover the library's writes, these cover what
 * they do not (a cloud link changed, a desktop file).
 */
export function useLibraryRefresh(
  library: LibraryListingSource<unknown> | null | undefined,
  active: boolean,
  triggers: readonly unknown[],
): void {
  const store = library && active ? libraryEntriesStore(library) : null
  useEffect(() => {
    if (store) void store.refresh()
  }, [store, ...triggers])
}
