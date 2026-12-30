/**
 * A persistent list of records with ids, in chunks (the undo cost found by the spike). An edit
 * copies the chunks it touches and the short list of chunks, and shares every other chunk and
 * record with the version before it, so an undo step of a 10,000-line document holds about one
 * chunk, not 10,000 lines. The list is plain data (arrays of frozen records): `DocumentHistory`
 * freezes, compares and serialises it like any other document part, and stops at the chunks an edit
 * did not touch, because they are the same objects.
 *
 * Every version derived from another remembers how (`lineage`), so the questions the grid's host
 * asks on every commit are answered in the size of the change: where is a record by id, are the
 * ids still unique, and which records changed between two versions.
 */

export interface KeyedRecord {
  readonly id: string
}

/** The list: its records in chunks of at most `KEYED_CHUNK` (only the last may be shorter). */
export interface KeyedList<T extends KeyedRecord> {
  readonly chunks: readonly (readonly T[])[]
}

/** Adjustable: records per chunk. An edit copies one chunk per record it changes, at most. */
export const KEYED_CHUNK = 256

interface Lineage<T extends KeyedRecord> {
  parent: KeyedList<T>
  /** The parent's length: records from here on were appended. */
  parentLength: number
  /** Chunks copied for changed records (indexes into `chunks`). */
  changed: readonly number[]
}

const lineage = new WeakMap<KeyedList<KeyedRecord>, Lineage<KeyedRecord>>()
const indexes = new WeakMap<KeyedList<KeyedRecord>, ReadonlyMap<string, number>>()
const lengths = new WeakMap<KeyedList<KeyedRecord>, number>()
/** Lists whose ids are known to be unique. */
const unique = new WeakSet<KeyedList<KeyedRecord>>()

export function keyedList<T extends KeyedRecord>(records: readonly T[]): KeyedList<T> {
  const chunks: T[][] = []
  for (let i = 0; i < records.length; i += KEYED_CHUNK)
    chunks.push(records.slice(i, i + KEYED_CHUNK))
  return { chunks }
}

export function listLength<T extends KeyedRecord>(list: KeyedList<T>): number {
  const known = lengths.get(list)
  if (known !== undefined) return known
  const { chunks } = list
  const n =
    chunks.length === 0 ? 0 : (chunks.length - 1) * KEYED_CHUNK + chunks[chunks.length - 1].length
  lengths.set(list, n)
  return n
}

export function listAt<T extends KeyedRecord>(list: KeyedList<T>, index: number): T | undefined {
  return list.chunks[Math.floor(index / KEYED_CHUNK)]?.[index % KEYED_CHUNK]
}

export function listToArray<T extends KeyedRecord>(list: KeyedList<T>): T[] {
  return list.chunks.flat() as T[]
}

/** The position of every id. Built once per lineage and shared while no record moves. */
export function listIndex<T extends KeyedRecord>(list: KeyedList<T>): ReadonlyMap<string, number> {
  const known = indexes.get(list)
  if (known) return known
  const from = lineage.get(list)
  let index: Map<string, number>
  const parentIndex = from ? indexes.get(from.parent) : undefined
  if (from && parentIndex) {
    const length = listLength(list)
    if (length === from.parentLength) {
      // Changed records keep their ids and places (`listUpdate` checks): the parent's index holds.
      indexes.set(list, parentIndex)
      return parentIndex
    }
    index = new Map(parentIndex)
    for (let i = from.parentLength; i < length; i++) index.set((listAt(list, i) as T).id, i)
  } else {
    index = new Map()
    let i = 0
    for (const chunk of list.chunks) for (const record of chunk) index.set(record.id, i++)
  }
  indexes.set(list, index)
  return index
}

/**
 * The list with records replaced by id: `update(record)` returns the new record, which keeps its
 * id. Copies only the chunks the ids fall in. Throws on an unknown id or a changed id.
 */
export function listUpdate<T extends KeyedRecord>(
  list: KeyedList<T>,
  ids: Iterable<string>,
  update: (record: T) => T,
): KeyedList<T> {
  const index = listIndex(list)
  const chunks = list.chunks.slice()
  const copied = new Set<number>()
  for (const id of ids) {
    const at = index.get(id)
    if (at === undefined) throw new Error(`No record ${id}.`)
    const c = Math.floor(at / KEYED_CHUNK)
    if (!copied.has(c)) {
      copied.add(c)
      chunks[c] = chunks[c].slice()
    }
    const chunk = chunks[c] as T[]
    const next = update(chunk[at % KEYED_CHUNK])
    if (next.id !== id) throw new Error(`A record cannot change its id (${id}).`)
    chunk[at % KEYED_CHUNK] = next
  }
  if (copied.size === 0) return list
  const out: KeyedList<T> = { chunks }
  const length = listLength(list)
  lengths.set(out as KeyedList<KeyedRecord>, length)
  lineage.set(
    out as KeyedList<KeyedRecord>,
    {
      parent: list,
      parentLength: length,
      changed: [...copied],
    } as Lineage<KeyedRecord>,
  )
  if (unique.has(list as KeyedList<KeyedRecord>)) unique.add(out as KeyedList<KeyedRecord>)
  indexes.set(out as KeyedList<KeyedRecord>, index)
  return out
}

/** The list with `records` added at the end; copies only the last chunk. */
export function listAppend<T extends KeyedRecord>(
  list: KeyedList<T>,
  records: readonly T[],
): KeyedList<T> {
  if (records.length === 0) return list
  const chunks = list.chunks.slice() as T[][]
  const length = listLength(list)
  let last = chunks.length - 1
  const changed: number[] = []
  if (last >= 0 && chunks[last].length < KEYED_CHUNK) {
    chunks[last] = chunks[last].slice()
    changed.push(last)
  }
  for (const record of records) {
    if (last < 0 || chunks[last].length >= KEYED_CHUNK) {
      chunks.push([])
      last++
    }
    chunks[last].push(record)
  }
  const out: KeyedList<T> = { chunks }
  lengths.set(out as KeyedList<KeyedRecord>, length + records.length)
  lineage.set(
    out as KeyedList<KeyedRecord>,
    {
      parent: list,
      parentLength: length,
      changed,
    } as Lineage<KeyedRecord>,
  )
  return out
}

/**
 * The ids that appear more than once (empty when every id is unique). A list derived from a
 * checked one is checked in the size of the change: changed records keep their ids, so only
 * appended ones are looked up.
 */
export function listDuplicateIds<T extends KeyedRecord>(list: KeyedList<T>): string[] {
  const key = list as KeyedList<KeyedRecord>
  if (unique.has(key)) return []
  const from = lineage.get(key)
  const duplicates: string[] = []
  if (from && unique.has(from.parent)) {
    const parentIndex = listIndex(from.parent)
    const seen = new Set<string>()
    const length = listLength(list)
    for (let i = from.parentLength; i < length; i++) {
      const id = (listAt(list, i) as T).id
      if (parentIndex.has(id) || seen.has(id)) duplicates.push(id)
      seen.add(id)
    }
  } else {
    const seen = new Set<string>()
    for (const chunk of list.chunks)
      for (const record of chunk) {
        if (seen.has(record.id)) duplicates.push(record.id)
        seen.add(record.id)
      }
  }
  if (duplicates.length === 0) unique.add(key)
  return duplicates
}

/**
 * The positions whose record differs between `before` and `after` when `after` keeps every record
 * of `before` in place (changed or not) and may add records at the end; null when records moved,
 * went or the lists are unrelated in that way. Compares chunks by identity, then records in the
 * chunks that differ: the cost is the number of chunks plus the records of the changed chunks.
 */
export function listChanges<T extends KeyedRecord>(
  before: KeyedList<T>,
  after: KeyedList<T>,
): { changed: number[]; appendedFrom: number } | null {
  const oldLength = listLength(before)
  const newLength = listLength(after)
  if (newLength < oldLength) return null
  const changed: number[] = []
  const a = before.chunks
  const b = after.chunks
  for (let c = 0; c < a.length; c++) {
    const x = a[c]
    const y = b[c]
    if (x === y) continue
    if (!y) return null
    for (let i = 0; i < x.length; i++) {
      const old = x[i]
      const next = y[i]
      if (old === next) continue
      if (!next || next.id !== old.id) return null
      changed.push(c * KEYED_CHUNK + i)
    }
  }
  return { changed, appendedFrom: oldLength }
}
