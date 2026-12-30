/** The identity of a stored library collection as read, split from `library-store.ts`. */
import { isPlainObject as plainObject } from '../model/validation'

/**
 * What identifies a stored collection as read: its envelope and each entry's fields as text, and
 * each entry's stored document as the object read. A storage of records hands the same object for a
 * record whose stamp did not change (`RecordLibraryStorage`), and `localStorage` the same objects
 * while its text did not (`localLibraryStorage`), so two equal keys are the same stored collection.
 * Taken before `parseCollection`, which replaces the entries' documents.
 */
export interface StoredKey {
  envelope: string
  entries: Map<string, { document: unknown; fields: string }>
}

/** The key of a stored collection value; null for anything not shaped as one (never kept). */
export function storedKey(value: unknown): StoredKey | null {
  if (!plainObject(value)) return null
  const { documents, designs, ...envelope } = value
  const stored = documents ?? designs
  if (!plainObject(stored)) return null
  const entries = new Map<string, { document: unknown; fields: string }>()
  for (const [id, entry] of Object.entries(stored)) {
    if (!plainObject(entry)) return null
    const { document, ...fields } = entry
    entries.set(id, { document, fields: JSON.stringify(fields) })
  }
  return {
    envelope: `${documents === undefined ? 'designs' : 'documents'}:${JSON.stringify(envelope)}`,
    entries,
  }
}

export function sameStored(a: StoredKey, b: StoredKey): boolean {
  if (a.envelope !== b.envelope || a.entries.size !== b.entries.size) return false
  for (const [id, entry] of a.entries) {
    const other = b.entries.get(id)
    if (!other || other.document !== entry.document || other.fields !== entry.fields) return false
  }
  return true
}
