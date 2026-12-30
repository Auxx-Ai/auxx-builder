/**
 * Other tabs of this browser and the documents they hold, shared by the design and the PDF
 * sessions.
 *
 * - **Presence:** a tab holds a shared Web Lock named after each document it has open
 *   (`documentPresenceLock`) until it closes it; the browser drops the lock with the tab, so a
 *   crashed or closed tab never stays "open". A document whose lock another tab holds is open
 *   there (`DocumentPresence.openElsewhere`). Without Web Locks (an unsupported browser, where the
 *   library is not writable anyway) no tab is ever reported.
 * - **The other tab's revision:** what a paused tab knows of the revision that paused it (its id
 *   and when it was saved, or that the document left the library), for the confirmation of Keep
 *   mine and the agents' refusals.
 */
import { STORAGE_KEY } from './library-store'

/**
 * The document kinds a session marks open. An open estimate is marked too, so the PDF app
 * auto-binds only estimates no tab has open (an open one binds its own); an open cost book too, so
 * the in-app runner of local documents leaves it to its window. A project's sheets
 * (`project-sheets`) are marked by the project session of its Sheets tabs (`project-sheet-tab.ts`)
 * and taken by the runner's `project` kind, so the one editor of a project's sheets and setup is
 * its Sheets tab when a window has one, else the runner.
 */
export type PresenceKind = 'design' | 'pdf' | 'estimate' | 'cost-book' | 'project-sheets'

/**
 * What a tab can mark open: a document kind, or a project a tab shows (the web's Open in new window
 * says when another tab has the project), or a sheet file a tab shows (`sheet-file`: Clear
 * downloaded sheets keeps it, in any window).
 */
export type MarkedKind = PresenceKind | 'project' | 'sheet-file'

/** The Web Lock a tab holds while it has document `id` open. */
export const documentPresenceLock = (kind: MarkedKind, id: string): string =>
  `${STORAGE_KEY}:open:${kind}:${id}`

/** What `navigator.locks` offers that presence uses (tests pass their own). */
export interface PresenceLocks {
  request(
    name: string,
    options: { mode: 'shared' },
    callback: () => Promise<unknown>,
  ): Promise<unknown>
  query(): Promise<{ held?: readonly { name?: string }[] }>
}

/** Which documents other tabs have open, and this tab's own marks. */
export interface DocumentPresence {
  /** Whether another tab has document `id` open now (this tab's own mark not counted). */
  openElsewhere(kind: MarkedKind, id: string): Promise<boolean>
  /** Marks `id` open in this tab until `release` (again: nothing more). */
  claim(kind: MarkedKind, id: string): void
  release(kind: MarkedKind, id: string): void
  /** Releases every mark of this tab. */
  dispose(): void
}

const browserLocks = (): PresenceLocks | null =>
  typeof navigator !== 'undefined' && navigator.locks
    ? (navigator.locks as unknown as PresenceLocks)
    : null

/** Presence over Web Locks; null without them. */
export function lockPresence(
  locks: PresenceLocks | null = browserLocks(),
): DocumentPresence | null {
  if (!locks) return null
  const held = new Map<string, () => void>()
  return {
    async openElsewhere(kind, id) {
      const name = documentPresenceLock(kind, id)
      try {
        const state = await locks.query()
        const holders = (state.held ?? []).filter((lock) => lock.name === name).length
        return holders - (held.has(name) ? 1 : 0) > 0
      } catch {
        return false
      }
    },
    claim(kind, id) {
      const name = documentPresenceLock(kind, id)
      if (held.has(name)) return
      let release = () => {}
      const released = new Promise<void>((resolve) => {
        release = resolve
      })
      held.set(name, release)
      void locks.request(name, { mode: 'shared' }, () => released).catch(() => held.delete(name))
    },
    release(kind, id) {
      const name = documentPresenceLock(kind, id)
      held.get(name)?.()
      held.delete(name)
    },
    dispose() {
      for (const release of held.values()) release()
      held.clear()
    },
  }
}

/** What a tab marks with `claim('sheet-file', …)` while it shows sheet file `sha256`. */
export const sheetFilePresenceId = (projectId: string, sha256: string): string =>
  `${projectId}:${sha256}`

/**
 * The sheet files of project `projectId` a tab of this browser or a window of this app shows now,
 * this one's included. Empty without Web Locks; a query that fails rejects, so nothing is taken as
 * not shown for want of asking.
 */
export async function openSheetFiles(
  projectId: string,
  locks: Pick<PresenceLocks, 'query'> | null = browserLocks(),
): Promise<Set<string>> {
  const open = new Set<string>()
  if (!locks) return open
  const prefix = documentPresenceLock('sheet-file', sheetFilePresenceId(projectId, ''))
  for (const lock of (await locks.query()).held ?? [])
    if (lock.name?.startsWith(prefix)) open.add(lock.name.slice(prefix.length))
  return open
}

/**
 * The revision another tab saved over this tab's base (or `removed`: the document is in Trash or
 * gone), as far as the library says; `savedAt` is its `modifiedAt` when it has one.
 */
export interface OtherTabRevision {
  revisionId: string | null
  savedAt: string | null
  removed: boolean
}

/** The pause message of another tab's save, for a design or a PDF. */
export const otherTabChangedMessage = (noun: 'design' | 'PDF'): string =>
  `Another tab changed this ${noun}. Reload or download your local version.`

/** The pause message of a document another tab removed. */
export const otherTabRemovedMessage = (noun: 'design' | 'PDF'): string =>
  `This ${noun} was removed in another tab. Download your local version.`
