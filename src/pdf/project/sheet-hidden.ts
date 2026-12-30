/**
 * The user's hidden sheets: per user and per project, the register sheets (by sheet id, SH1: so
 * hiding holds across revisions) the user put away for their own view. **Not on the shared project
 * document** and not through the organization: it lives in this browser's `localStorage`, one key
 * per project (`auxx.pdf.sheetHidden.<projectId>`: `{ hidden: sheetId[] }`), as the New mark's
 * memory does (`./sheet-seen.ts`). `SheetHiddenStore` is the seam a synced store (an account
 * preference) stands behind later.
 *
 * Hiding is a view, not an edit (HS5, HS8): the Sheets section, the project scroll, Go to sheet
 * and the counts leave hidden sheets out; exports, the drawing index and the agent's sheet tools
 * still see them (the agent is told which ones the user hid). Ids of sheets no longer in the
 * register are kept (intake can bring a sheet back) and dropped only by the bound.
 *
 * Bounded (`SHEET_HIDDEN.maxSheets` per project, the oldest hidden dropped first; `maxProjects`
 * projects, the least recently written forgotten), tolerant of bad data (anything unreadable is
 * read as nothing hidden) and of a storage that refuses writes (kept for this tab; no toast: the
 * user sees the sheet come back on reload, not an error). Other tabs' writes arrive through the
 * `storage` event; subscribers hear every change.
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

export const SHEET_HIDDEN = Object.freeze({
  keyPrefix: 'auxx.pdf.sheetHidden.',
  /** The list of projects with a key, most recently written last (for the bound). */
  indexKey: 'auxx.pdf.sheetHidden',
  /** Well above any register (`SHEET_SEEN.maxSheets` too). */
  maxSheets: 20_000,
  maxProjects: 50,
})

export interface SheetHiddenStore {
  /** The sheet ids hidden in `projectId` (empty when none). A new set after every change. */
  hidden(projectId: string): ReadonlySet<string>
  /** Hides or unhides `sheetIds` (one write; nothing when nothing changes). */
  setHidden(projectId: string, sheetIds: readonly string[], hidden: boolean): void
  /** Hears every change (this tab's and other tabs'). */
  subscribe(listener: () => void): () => void
}

/** Nothing hidden (one object, for readers comparing by identity). */
export const NO_HIDDEN_SHEETS: ReadonlySet<string> = new Set()

const keyOf = (projectId: string) => `${SHEET_HIDDEN.keyPrefix}${projectId}`
const KEYS: ProjectLocalKeys = {
  keyOf,
  indexKey: SHEET_HIDDEN.indexKey,
  maxProjects: SHEET_HIDDEN.maxProjects,
}

/** The stored ids of one project, read leniently (bad data: none). */
function parseHidden(json: string | null): Set<string> {
  const out = new Set<string>()
  if (!json) return out
  try {
    const value = JSON.parse(json) as unknown
    const hidden =
      value && typeof value === 'object' && 'hidden' in value
        ? (value as { hidden: unknown }).hidden
        : null
    if (!Array.isArray(hidden)) return out
    for (const sheetId of hidden) if (typeof sheetId === 'string' && sheetId) out.add(sheetId)
  } catch {
    /* unreadable: nothing hidden */
  }
  return out
}

/**
 * A store over `storage` (default: this window's `localStorage`; null: memory only) hearing other
 * tabs' writes on `events` (default: the window).
 */
export function createSheetHiddenStore(
  storage: ProjectLocalStorage = defaultStorage(),
  events: ProjectLocalEvents = defaultEvents(),
): SheetHiddenStore {
  const cache = new Map<string, ReadonlySet<string>>()
  const { tell, subscribe } = projectLocalListeners(events, SHEET_HIDDEN.keyPrefix, cache)
  const read = (projectId: string): ReadonlySet<string> => {
    let hidden = cache.get(projectId)
    if (!hidden) {
      let json: string | null = null
      try {
        json = storage?.getItem(keyOf(projectId)) ?? null
      } catch {
        /* a storage that refuses reads: nothing hidden */
      }
      const parsed = parseHidden(json)
      hidden = parsed.size ? parsed : NO_HIDDEN_SHEETS
      cache.set(projectId, hidden)
    }
    return hidden
  }
  const write = (projectId: string, hidden: ReadonlySet<string>) => {
    if (!storage) return
    try {
      if (hidden.size)
        storage.setItem(keyOf(projectId), JSON.stringify({ v: 1, hidden: [...hidden] }))
      else storage.removeItem(keyOf(projectId))
      recordProjectWrite(storage, KEYS, cache, projectId, hidden.size > 0)
    } catch {
      /* full or locked: kept in memory for this tab */
    }
  }
  return {
    hidden: read,
    setHidden(projectId, sheetIds, hide) {
      // A new set: readers holding the old one see the change by identity.
      const hidden = new Set(read(projectId))
      let changed = false
      for (const sheetId of sheetIds) {
        if (!sheetId || hidden.has(sheetId) === hide) continue
        if (hide) hidden.add(sheetId)
        else hidden.delete(sheetId)
        changed = true
      }
      if (!changed) return
      // Insertion order is hiding order: the oldest hidden go first.
      while (hidden.size > SHEET_HIDDEN.maxSheets) {
        const oldest = hidden.values().next().value
        if (oldest === undefined) break
        hidden.delete(oldest)
      }
      const next = hidden.size ? hidden : NO_HIDDEN_SHEETS
      cache.set(projectId, next)
      write(projectId, next)
      tell()
    },
    subscribe,
  }
}

let shared: SheetHiddenStore | null = null

/** This window's store (made on first use). */
export function sheetHiddenStore(): SheetHiddenStore {
  shared ??= createSheetHiddenStore()
  return shared
}
