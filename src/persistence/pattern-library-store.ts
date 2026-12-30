/**
 * The browser store of the cross-design pattern library (package `PT-7a`): `LibraryPattern` entries
 * (`src/model/pattern-library.ts`) by id, in IndexedDB database
 * `auxx-lift-builder:pattern-library`, a database of its own so adding it never raises the version
 * of `auxx-lift-builder:library` under a tab of the previous build.
 *
 * Reads validate every entry (`libraryPatternErrors`): an invalid one is skipped and reported in
 * `invalid`, never failing the whole library. Writes validate first and refuse an invalid entry.
 * Without IndexedDB (a blocked frame, Node tests) the store runs on memory for the page
 * (`MemoryPatternLibraryBackend`). Listeners (`subscribe`) hear of every save and delete.
 */
import { libraryPatternErrors, type LibraryPattern } from '../model/pattern-library'
import { idbCommitted, idbRequest, openIdb } from './idb'

/** The storage under a `PatternLibraryStore`: IndexedDB in the browser, a map in tests. */
export interface PatternLibraryBackend {
  /** Every stored value with its key (unvalidated). */
  entries(): Promise<{ key: string; value: unknown }[]>
  get(key: string): Promise<unknown>
  put(key: string, value: unknown): Promise<void>
  delete(key: string): Promise<void>
}

/** A map backend: the session fallback and tests. Values are cloned in and out. */
export class MemoryPatternLibraryBackend implements PatternLibraryBackend {
  readonly values = new Map<string, unknown>()
  async entries() {
    return [...this.values].map(([key, value]) => ({ key, value: structuredClone(value) }))
  }
  async get(key: string) {
    return structuredClone(this.values.get(key))
  }
  async put(key: string, value: unknown) {
    this.values.set(key, structuredClone(value))
  }
  async delete(key: string) {
    this.values.delete(key)
  }
}

export const PATTERN_LIBRARY_DATABASE = 'auxx-lift-builder:pattern-library'
/** `LibraryPattern` by its `id` (out-of-line keys, so a malformed value still has a key). */
const PATTERNS = 'patterns'

/** The IndexedDB backend, or null when the database cannot be opened (use the memory fallback). */
export async function indexedDbPatternLibraryBackend(
  factory: IDBFactory | null | undefined = globalThis.indexedDB,
): Promise<PatternLibraryBackend | null> {
  if (!factory) return null
  let database: IDBDatabase
  try {
    database = await openIdb(
      factory,
      PATTERN_LIBRARY_DATABASE,
      1,
      (created) => void created.createObjectStore(PATTERNS),
    )
  } catch {
    return null
  }
  database.onversionchange = () => database.close()
  const write = async (step: (store: IDBObjectStore) => void) => {
    const transaction = database.transaction(PATTERNS, 'readwrite')
    const done = idbCommitted(transaction)
    step(transaction.objectStore(PATTERNS))
    await done
  }
  return {
    async entries() {
      const store = database.transaction(PATTERNS).objectStore(PATTERNS)
      const [keys, values] = await Promise.all([
        idbRequest<IDBValidKey[]>(store.getAllKeys()),
        idbRequest<unknown[]>(store.getAll()),
      ])
      return keys.map((key, i) => ({ key: String(key), value: values[i] }))
    },
    async get(key) {
      return idbRequest(database.transaction(PATTERNS).objectStore(PATTERNS).get(key))
    },
    put: (key, value) => write((store) => void store.put(value, key)),
    delete: (key) => write((store) => void store.delete(key)),
  }
}

/**
 * A stored entry that failed validation: its key, every problem, the name it gives (its key when it
 * gives none) and its stored value as it is, for the Library's "Can't open" group, where it can be
 * downloaded and deleted.
 */
export interface InvalidLibraryPattern {
  key: string
  errors: string[]
  name: string
  value: unknown
}

/** The name a stored pattern value gives, read without trusting its shape; else `key`. */
function storedPatternName(key: string, value: unknown): string {
  const definition =
    typeof value === 'object' && value !== null
      ? (value as { definition?: unknown }).definition
      : undefined
  const name =
    typeof definition === 'object' && definition !== null
      ? (definition as { name?: unknown }).name
      : undefined
  return typeof name === 'string' && name.trim() ? name : key
}

/** The library as read: valid entries by group then name, and the skipped ones. */
export interface PatternLibraryListing {
  patterns: LibraryPattern[]
  invalid: InvalidLibraryPattern[]
}

export type PatternLibraryChange =
  | { kind: 'saved'; pattern: LibraryPattern }
  | { kind: 'deleted'; id: string }

export interface PatternLibraryStore {
  /** Every valid entry, sorted by group then name (case aside), and the invalid ones skipped. */
  list(): Promise<PatternLibraryListing>
  /** The entry `id`, or null when absent or invalid. */
  load(id: string): Promise<LibraryPattern | null>
  /** Writes `pattern` over any entry of its id; throws (writing nothing) when it is invalid. */
  save(pattern: LibraryPattern): Promise<void>
  delete(id: string): Promise<void>
  /** The groups of the valid entries, sorted, without blanks. */
  groups(): Promise<string[]>
  /** Calls `listener` after every save and delete; returns the unsubscribe. */
  subscribe(listener: (change: PatternLibraryChange) => void): () => void
}

const byGroupThenName = (a: LibraryPattern, b: LibraryPattern) =>
  a.group.localeCompare(b.group, 'en', { sensitivity: 'base' }) ||
  a.definition.name.localeCompare(b.definition.name, 'en', { sensitivity: 'base' }) ||
  a.id.localeCompare(b.id)

/** A store over `backend`. */
export function createPatternLibraryStore(backend: PatternLibraryBackend): PatternLibraryStore {
  const listeners = new Set<(change: PatternLibraryChange) => void>()
  const emit = (change: PatternLibraryChange) => {
    for (const listener of [...listeners]) listener(change)
  }
  const validate = (key: string, value: unknown): string[] => {
    const errors = libraryPatternErrors(value)
    if (!errors.length && (value as LibraryPattern).id !== key)
      errors.push('library pattern id does not match its key')
    return errors
  }
  const list = async (): Promise<PatternLibraryListing> => {
    const patterns: LibraryPattern[] = []
    const invalid: InvalidLibraryPattern[] = []
    for (const { key, value } of await backend.entries()) {
      const errors = validate(key, value)
      if (errors.length) invalid.push({ key, errors, name: storedPatternName(key, value), value })
      else patterns.push(value as LibraryPattern)
    }
    return { patterns: patterns.sort(byGroupThenName), invalid }
  }
  return {
    list,
    async load(id) {
      const value = await backend.get(id)
      return value !== undefined && !validate(id, value).length ? (value as LibraryPattern) : null
    },
    async save(pattern) {
      const errors = libraryPatternErrors(pattern)
      if (errors.length) throw new Error(`Invalid library pattern: ${errors.join('; ')}`)
      await backend.put(pattern.id, pattern)
      emit({ kind: 'saved', pattern: structuredClone(pattern) })
    },
    async delete(id) {
      await backend.delete(id)
      emit({ kind: 'deleted', id })
    },
    async groups() {
      const { patterns } = await list()
      return [...new Set(patterns.map((p) => p.group).filter(Boolean))].sort((a, b) =>
        a.localeCompare(b, 'en', { sensitivity: 'base' }),
      )
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}

let shared: Promise<PatternLibraryStore> | undefined

/** The page's store: IndexedDB when it opens, else memory for the page. */
export function patternLibraryStore(): Promise<PatternLibraryStore> {
  shared ??= indexedDbPatternLibraryBackend().then((backend) =>
    createPatternLibraryStore(backend ?? new MemoryPatternLibraryBackend()),
  )
  return shared
}
