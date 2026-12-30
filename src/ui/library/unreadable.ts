/**
 * What the Library's "Can't open" group lists, downloads and deletes: the stored entries of every
 * kind the library set aside (`LibraryStore.unreadable`), the design library's where the design app
 * has loaded it (its unreadable designs; the kind-neutral library keeps designs as stored), and the
 * pattern library's invalid entries. Plain TypeScript: the group (`unreadable-group.tsx`) and the
 * editor's toasts render and call these.
 */
import type { UnreadableEntry, UnreadableReason } from '../../persistence/library-entry'
import type { PatternLibraryStore } from '../../persistence/pattern-library-store'
import type { LibraryStore } from '../../platform/platform'

type Store = Pick<
  LibraryStore,
  'unreadable' | 'listLibrary' | 'deleteUnreadableMany' | 'storedJson'
>

/** Where the rows come from. */
export interface UnreadableSources {
  /** The kind-neutral library (`platform.library`). */
  library: Store
  /** The design library, when it is loaded (`platform.loadedDesignLibrary`); null: not here. */
  designs?: Store | null
  /** The pattern library; absent: its entries are not listed. */
  patterns?: () => Promise<Pick<PatternLibraryStore, 'list' | 'delete'>>
}

/** One row of the group: an unreadable entry and the store it is in. */
export interface UnreadableRow extends UnreadableEntry {
  source: 'library' | 'designs' | 'patterns'
  /** The stored value of a pattern entry (read with the listing); library rows read theirs. */
  value?: unknown
}

/** The reason in words (en-US). */
export const UNREADABLE_REASON_TEXT: Readonly<Record<UnreadableReason, string>> = Object.freeze({
  older: 'Saved by an older version',
  newer: 'Saved by a newer version',
  damaged: 'Damaged',
})

/**
 * The rows, read now: each library is listed (which sets aside what it cannot open), then its
 * `unreadable` taken; a design the design library reports replaces the kind-neutral library's row
 * of the same id. A store that cannot be read lists nothing.
 */
export async function readUnreadable(sources: UnreadableSources): Promise<UnreadableRow[]> {
  const rows = new Map<string, UnreadableRow>()
  const take = async (store: Store, source: UnreadableRow['source']) => {
    try {
      await store.listLibrary()
    } catch {
      return
    }
    for (const entry of store.unreadable) rows.set(entry.id, { ...entry, source })
  }
  await take(sources.library, 'library')
  if (sources.designs) await take(sources.designs, 'designs')
  const patterns = sources.patterns ? await sources.patterns().catch(() => null) : null
  if (patterns) {
    const { invalid } = await patterns.list().catch(() => ({ invalid: [] }))
    for (const entry of invalid)
      rows.set(`pattern:${entry.key}`, {
        id: entry.key,
        name: entry.name,
        kind: 'pattern',
        reason: 'damaged',
        savedAt: null,
        source: 'patterns',
        value: entry.value,
      })
  }
  return [...rows.values()].sort(
    (a, b) =>
      a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.id.localeCompare(b.id),
  )
}

const storeOf = (sources: UnreadableSources, row: UnreadableRow): Store =>
  row.source === 'designs' && sources.designs ? sources.designs : sources.library

/** The row's stored JSON as it is (Download), or null when it is no longer stored. */
export async function unreadableJson(
  sources: UnreadableSources,
  row: UnreadableRow,
): Promise<string | null> {
  if (row.source === 'patterns') return JSON.stringify(row.value ?? null)
  return storeOf(sources, row).storedJson(row.id)
}

/** The file name Download suggests: the entry's name, made safe for a file name. */
export function unreadableFileName(row: Pick<UnreadableRow, 'name' | 'id'>): string {
  const printable = [...row.name].map((char) => (char.charCodeAt(0) < 32 ? ' ' : char)).join('')
  const base =
    printable
      .replace(/[\\/:*?"<>|]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || row.id
  return `${base}.json`
}

/**
 * Deletes `rows` for good: the library rows in one write per store (`deleteUnreadableMany`), the
 * pattern rows one by one. Returns the ids gone now (a pattern row's key). Stops at the first
 * store that refuses, rejecting with its error.
 */
export async function deleteUnreadableRows(
  sources: UnreadableSources,
  rows: readonly UnreadableRow[],
): Promise<string[]> {
  const gone: string[] = []
  const bySource = (source: UnreadableRow['source']) =>
    rows.filter((row) => row.source === source).map((row) => row.id)
  const library = bySource('library')
  const designs = bySource('designs')
  if (library.length) gone.push(...(await sources.library.deleteUnreadableMany(library)))
  if (designs.length)
    gone.push(...(await (sources.designs ?? sources.library).deleteUnreadableMany(designs)))
  const patterns = bySource('patterns')
  if (patterns.length && sources.patterns) {
    const store = await sources.patterns()
    for (const key of patterns) {
      await store.delete(key)
      gone.push(key)
    }
  }
  return gone
}

/**
 * What the confirmation of a permanent delete says (en-US): one row by its name, several by their
 * count; a row saved by a newer version adds that a newer version could still open it.
 */
export function unreadableDeleteConfirmation(
  rows: readonly Pick<UnreadableRow, 'name' | 'reason'>[],
): {
  title: string
  description: string
  confirmText: string
} {
  const one = rows.length === 1
  const newer = rows.filter((row) => row.reason === 'newer').length
  const subject = one ? `“${rows[0].name}”` : `${rows.length} documents that can't be opened`
  const newerNote = !newer
    ? ''
    : one
      ? ' A newer version of the app could still open it.'
      : ` A newer version of the app could still open ${newer === 1 ? 'one of them' : `${newer} of them`}.`
  return {
    title: `Permanently delete ${subject}?`,
    description: `This removes ${one ? 'it' : 'them'} from this library for good; ${one ? 'it skips' : 'they skip'} Trash. This cannot be undone.${newerNote}`,
    confirmText: one ? 'Delete permanently' : 'Delete all',
  }
}

/**
 * The editor's notice after the library read entries it cannot open (en-US): one by its name,
 * several by their count. Its Review action opens the Library on the "Can't open" group.
 */
export function unreadableNotice(entries: readonly Pick<UnreadableEntry, 'name'>[]): string {
  return entries.length === 1
    ? `“${entries[0].name}” can't be opened in this version of the app. It is kept unchanged.`
    : `${entries.length} documents can't be opened in this version of the app. They are kept unchanged.`
}

/**
 * The row of a design that failed to open while still stored (`stored`, its JSON): its name from
 * the stored value (else its id), its reason from its schema against `currentSchema` when given
 * (newer above it), else damaged. For the open failure's Download and Delete.
 */
export function unopenedDesignRow(
  id: string,
  stored: string,
  currentSchema?: number,
): UnreadableRow {
  let value: unknown = null
  try {
    value = JSON.parse(stored)
  } catch {
    // Named by its id.
  }
  const document =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  const name = typeof document.name === 'string' && document.name.trim() ? document.name : id
  const schema = document.schemaVersion
  const reason: UnreadableReason =
    currentSchema !== undefined && typeof schema === 'number' && schema !== currentSchema
      ? schema > currentSchema
        ? 'newer'
        : 'older'
      : 'damaged'
  return { id, name, kind: 'design', reason, savedAt: null, source: 'designs' }
}
