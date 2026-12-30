/**
 * A project's bound folders with their state, read from the platform's project folders and read
 * again on every `onChanged` of the project. Project settings › Folders shows them; `PF-3`'s New in
 * folder reuses the hook (and `host` for `files`, `ignore`, `read`).
 *
 * Stable API:
 * - `useProjectFolders(projectId): ProjectFolders | null` (null where folders cannot be bound: the
 *   web, the embed, an older desktop preload)
 * - `projectFoldersFeed(host, projectId)` for code outside React
 */
import { useMemo, useSyncExternalStore } from 'react'
import type { ProjectFolderHost } from '../../platform/project-folder-host'
import type { ProjectFolderStatus } from '../../platform/project-folders'
import { useProjectFolderHost } from '../../platform/platform-context'

export interface ProjectFoldersSnapshot {
  /** The project's bound folders, in the main process's order. */
  readonly statuses: readonly ProjectFolderStatus[]
  /** False until the first `list` answered. */
  readonly loaded: boolean
  /** Why the last `list` failed, or null. */
  readonly error: string | null
}

export interface ProjectFolders extends ProjectFoldersSnapshot {
  readonly host: ProjectFolderHost
  /** Reads the list again (after a change the main process does not announce). */
  refresh(): Promise<void>
}

export interface ProjectFoldersFeed {
  get(): ProjectFoldersSnapshot
  /** Listens (the first listener reads the list and follows `onChanged`); returns the removal. */
  subscribe(listener: () => void): () => void
  refresh(): Promise<void>
}

const EMPTY: ProjectFoldersSnapshot = Object.freeze({ statuses: [], loaded: false, error: null })

/**
 * The list of `projectId`'s folders kept up to date while anything listens. A late answer of an
 * earlier `list` never replaces a later one.
 */
export function projectFoldersFeed(host: ProjectFolderHost, projectId: string): ProjectFoldersFeed {
  let snapshot = EMPTY
  let asked = 0
  const listeners = new Set<() => void>()
  let unfollow: (() => void) | null = null
  const set = (next: ProjectFoldersSnapshot) => {
    snapshot = next
    for (const listener of [...listeners]) listener()
  }
  const refresh = async () => {
    const ask = ++asked
    try {
      const statuses = await host.list(projectId)
      if (ask === asked) set({ statuses, loaded: true, error: null })
    } catch (error) {
      if (ask === asked)
        set({
          ...snapshot,
          loaded: true,
          error: error instanceof Error ? error.message : String(error),
        })
    }
  }
  return {
    get: () => snapshot,
    refresh,
    subscribe(listener) {
      listeners.add(listener)
      if (!unfollow) {
        unfollow = host.onChanged((changed) => {
          if (changed === projectId) void refresh()
        })
        void refresh()
      }
      return () => {
        listeners.delete(listener)
        if (!listeners.size && unfollow) {
          unfollow()
          unfollow = null
        }
      }
    },
  }
}

const noFeed: ProjectFoldersFeed = {
  get: () => EMPTY,
  subscribe: () => () => {},
  refresh: async () => {},
}

/** `projectId`'s folders, or null where folders cannot be bound (no host, no project). */
export function useProjectFolders(projectId: string | null): ProjectFolders | null {
  const host = useProjectFolderHost()
  const feed = useMemo(
    () => (host && projectId ? projectFoldersFeed(host, projectId) : null),
    [host, projectId],
  )
  const active = feed ?? noFeed
  const snapshot = useSyncExternalStore(active.subscribe, active.get, active.get)
  if (!host || !feed) return null
  return { ...snapshot, host, refresh: feed.refresh }
}
