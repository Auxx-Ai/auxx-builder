/**
 * The last open document kept per browser: switching PDF tabs no longer writes the library
 * (`LibraryRepository.markLastOpen`). The library collection keeps its `activeDesignId`,
 * `activePdfId` and `activeKind` (no schema step); a mark here says what the user opened since, and
 * holds only while the collection's three fields are still those it was written over (`over`). So a
 * library written before this change still restores `/` from its own fields, and a write that sets
 * them (a design opened, a PDF imported, from any repository) wins over an older mark. The
 * repositories given a store move the mark along with every write of theirs that sets or clears the
 * fields (`activeOps`), so a mark is never older than their own writes.
 */
import type { AppKind } from './library-entry'

/** The three last-open fields of the library collection. */
export interface LastOpenFields {
  kind: AppKind | null
  design: string | null
  pdf: string | null
}

/** The mark: `active` replaces the collection's fields while they are still `over`. */
export interface LastOpenMark {
  active: LastOpenFields
  over: LastOpenFields
}

/** Where the mark is kept: one per platform library. */
export interface LastOpenStore {
  read(): LastOpenMark | null
  /** null removes the mark. */
  write(mark: LastOpenMark | null): void
}

/** The browser key of the mark, per build target (the embed's library is not the web app's). */
export const LAST_OPEN_KEY = 'auxx-lift-builder:last-open:v1'

const isId = (value: unknown): value is string | null =>
  value === null || (typeof value === 'string' && value.length > 0)
const isFields = (value: unknown): value is LastOpenFields => {
  if (!value || typeof value !== 'object') return false
  const fields = value as Record<string, unknown>
  return (
    (fields.kind === null || fields.kind === 'design' || fields.kind === 'pdf') &&
    isId(fields.design) &&
    isId(fields.pdf)
  )
}

/** The stored mark; null when missing, unreadable or malformed. */
export function parseLastOpenMark(raw: string | null): LastOpenMark | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as Record<string, unknown> | null
    return value && isFields(value.active) && isFields(value.over)
      ? { active: { ...value.active }, over: { ...value.over } }
      : null
  } catch {
    return null
  }
}

/** A store over `storage` (`localStorage`) under `key`; null without one (nothing kept). */
export function storageLastOpen(
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null | undefined,
  key: string = LAST_OPEN_KEY,
): LastOpenStore | null {
  if (!storage) return null
  return {
    read() {
      try {
        return parseLastOpenMark(storage.getItem(key))
      } catch {
        return null
      }
    },
    write(mark) {
      try {
        if (mark) storage.setItem(key, JSON.stringify(mark))
        else storage.removeItem(key)
      } catch {
        // Blocked storage: the library's own fields stay the last open document.
      }
    },
  }
}

/** `localStorage` when this page can use it, else null. */
export function browserLastOpen(key: string = LAST_OPEN_KEY): LastOpenStore | null {
  try {
    return storageLastOpen(globalThis.localStorage ?? null, key)
  } catch {
    return null
  }
}

export const sameFields = (a: LastOpenFields, b: LastOpenFields): boolean =>
  a.kind === b.kind && a.design === b.design && a.pdf === b.pdf

/** The last open document as the mark says it while it holds over `stored`, else `stored`. */
export function effectiveLastOpen(
  stored: LastOpenFields,
  mark: LastOpenMark | null,
): LastOpenFields {
  return mark && sameFields(mark.over, stored) ? { ...mark.active } : { ...stored }
}

/** One change of the last-open fields made by a write (`activeOps`). */
export type LastOpenOp =
  | { op: 'open'; kind: AppKind; id: string }
  | { op: 'forget'; id: string; clearKind: boolean }

/**
 * `fields` after `op`: an open makes `id` the last of its kind and its kind the last; a forget
 * clears `id` wherever it is named (Trash, deletion), with `clearKind` also the kind when it was
 * the last (Close).
 */
export function applyLastOpenOp(fields: LastOpenFields, op: LastOpenOp): LastOpenFields {
  if (op.op === 'open') return { ...fields, kind: op.kind, [op.kind]: op.id }
  const named: AppKind | null =
    fields.design === op.id ? 'design' : fields.pdf === op.id ? 'pdf' : null
  return {
    kind: op.clearKind && named && fields.kind === named ? null : fields.kind,
    design: fields.design === op.id ? null : fields.design,
    pdf: fields.pdf === op.id ? null : fields.pdf,
  }
}

/**
 * The mark to keep after a change: none when `active` is what the collection says (`stored`), else
 * `active` over `stored`.
 */
export const lastOpenMarkFor = (
  active: LastOpenFields,
  stored: LastOpenFields,
): LastOpenMark | null => (sameFields(active, stored) ? null : { active, over: { ...stored } })
