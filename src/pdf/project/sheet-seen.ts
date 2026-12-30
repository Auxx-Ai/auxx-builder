/**
 * The New mark's memory ("Bulletin review" 2): per user and per project, which revision of each
 * sheet the user last had open. **Not on the shared project document**: it lives in this browser's
 * `localStorage`, one key per project (`auxx.pdf.sheetSeen.<projectId>`: sheet id → the revision's
 * page id), so it is the only state the user's looking leaves behind.
 *
 * A sheet is **New** when its latest change is shown as changed (`SheetChange.shown`) and the
 * page id seen for it is not that change's revision (`change.pageId`). Opening the sheet (the
 * Sheets section, after a short dwell) or **Mark all seen** records the revision.
 *
 * Bounded (`SHEET_SEEN.maxSheets` per project, the oldest entries dropped; `maxProjects` projects,
 * the least recently written forgotten), tolerant of bad data (anything unreadable is read as
 * nothing seen) and of a storage that refuses writes (the mark is a convenience). Other tabs'
 * writes arrive through the `storage` event; subscribers hear every change.
 */
import {
  defaultEvents,
  defaultStorage,
  type ProjectLocalEvents,
  type ProjectLocalKeys,
  type ProjectLocalStorage,
  projectLocalListeners,
  recordProjectWrite,
} from './project-local-store'
import type { SheetChange } from './sheet-changes'

export const SHEET_SEEN = Object.freeze({
  keyPrefix: 'auxx.pdf.sheetSeen.',
  /** The list of projects with a key, most recently written last (for the bound). */
  indexKey: 'auxx.pdf.sheetSeen',
  maxSheets: 20_000,
  maxProjects: 50,
})

/** A sheet and the revision (its page id) the user had open. */
export interface SeenEntry {
  sheetId: string
  pageId: string
}

export interface SheetSeenStore {
  /** Sheet id → the page id last seen, for `projectId` (empty when nothing is). */
  seen(projectId: string): ReadonlyMap<string, string>
  /** Whether `change` (of sheet `sheetId`) is still New for the user. */
  isNew(projectId: string, sheetId: string, change: SheetChange | null | undefined): boolean
  /** Records the entries as seen (one write; nothing when every one was already). */
  markSeen(projectId: string, entries: readonly SeenEntry[]): void
  /** Hears every change of any project's seen sheets (this tab's and other tabs'). */
  subscribe(listener: () => void): () => void
}

/** Whether `change` is New given the page id seen for its sheet. */
export const changeIsNew = (
  change: SheetChange | null | undefined,
  seenPageId: string | undefined,
): boolean => !!change?.marked && seenPageId !== change.pageId

const keyOf = (projectId: string) => `${SHEET_SEEN.keyPrefix}${projectId}`
const KEYS: ProjectLocalKeys = {
  keyOf,
  indexKey: SHEET_SEEN.indexKey,
  maxProjects: SHEET_SEEN.maxProjects,
}

/** The stored entries of one project, read leniently (bad data: none). */
function parseSeen(json: string | null): Map<string, string> {
  const out = new Map<string, string>()
  if (!json) return out
  try {
    const value = JSON.parse(json) as unknown
    const seen =
      value && typeof value === 'object' && 'seen' in value
        ? (value as { seen: unknown }).seen
        : null
    if (!seen || typeof seen !== 'object' || Array.isArray(seen)) return out
    for (const [sheetId, pageId] of Object.entries(seen))
      if (typeof pageId === 'string' && sheetId) out.set(sheetId, pageId)
  } catch {
    /* unreadable: nothing seen */
  }
  return out
}

/**
 * A store over `storage` (default: this window's `localStorage`; null: memory only) hearing other
 * tabs' writes on `events` (default: the window).
 */
export function createSheetSeenStore(
  storage: ProjectLocalStorage = defaultStorage(),
  events: ProjectLocalEvents = defaultEvents(),
): SheetSeenStore {
  const cache = new Map<string, Map<string, string>>()
  const { tell, subscribe } = projectLocalListeners(events, SHEET_SEEN.keyPrefix, cache)
  const read = (projectId: string): Map<string, string> => {
    let seen = cache.get(projectId)
    if (!seen) {
      let json: string | null = null
      try {
        json = storage?.getItem(keyOf(projectId)) ?? null
      } catch {
        /* a storage that refuses reads: nothing seen */
      }
      seen = parseSeen(json)
      cache.set(projectId, seen)
    }
    return seen
  }
  const write = (projectId: string, seen: Map<string, string>) => {
    if (!storage) return
    try {
      storage.setItem(keyOf(projectId), JSON.stringify({ v: 1, seen: Object.fromEntries(seen) }))
      recordProjectWrite(storage, KEYS, cache, projectId, true)
    } catch {
      /* full or locked: kept in memory for this tab */
    }
  }
  return {
    seen: read,
    isNew: (projectId, sheetId, change) => changeIsNew(change, read(projectId).get(sheetId)),
    markSeen(projectId, entries) {
      // A new map: readers holding the old one see the change by identity.
      const seen = new Map(read(projectId))
      let changed = false
      for (const { sheetId, pageId } of entries) {
        if (seen.get(sheetId) === pageId) continue
        // Re-inserted last: the oldest entries are dropped first.
        seen.delete(sheetId)
        seen.set(sheetId, pageId)
        changed = true
      }
      if (!changed) return
      while (seen.size > SHEET_SEEN.maxSheets) {
        const oldest = seen.keys().next().value
        if (oldest === undefined) break
        seen.delete(oldest)
      }
      cache.set(projectId, seen)
      write(projectId, seen)
      tell()
    },
    subscribe,
  }
}

let shared: SheetSeenStore | null = null

/** This window's store (made on first use). */
export function sheetSeenStore(): SheetSeenStore {
  shared ??= createSheetSeenStore()
  return shared
}
