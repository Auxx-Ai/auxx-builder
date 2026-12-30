/**
 * Splitting a design into rows, reading it back, and planning a save that writes only what changed.
 * Pure: no IndexedDB here.
 */
import { bru } from '../../config/bru-profile'
import { recordReplacementsBetween } from '../../model/collection-steps'
import {
  BUCKET_TARGET,
  DesignRowsError,
  FIELD_PART,
  HEAD_PART,
  type CollectionLayout,
  type DesignBucketRow,
  type DesignFieldRow,
  type DesignHeadRow,
  type DesignLayoutState,
  type DesignRow,
  type DesignRowKey,
  type DesignSavePlan,
  type StoredDesign,
} from './types'

type Fields = Record<string, unknown>
type Collection = Record<string, unknown>

/** Below this many records per bucket on average a collection is rebucketed (PRS1). */
const MIN_PER_BUCKET = BUCKET_TARGET / 4
/** Above this many records per bucket on average a collection is rebucketed (PRS1). */
const MAX_PER_BUCKET = BUCKET_TARGET * 2

/** The bucket of record `id` among `buckets` (FNV-1a of the id, modulo `buckets`). */
export function bucketOf(id: string, buckets: number): number {
  let hash = 0x811c9dc5
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0) % buckets
}

/** The bucket count for `records` records: the smallest power of two with about `BUCKET_TARGET` per bucket, at least 1. */
export function bucketCountFor(records: number): number {
  let buckets = 1
  while (buckets * BUCKET_TARGET < records) buckets *= 2
  return buckets
}

/** The key of a row. */
export function rowKey(row: DesignRow): DesignRowKey {
  return [row.designId, row.part, row.slot]
}

/**
 * Every row of `document` (a full write). `previous`: the stored design's sequence and
 * generation, so the new rows continue them (`seq + 1`, `generation + 1`); absent: both start
 * at 1. Records keep their collection order as `ord` 0, 1, 2, ….
 */
export function splitDesign(
  document: StoredDesign,
  previous?: { seq: number; generation: number },
): { rows: DesignRow[]; state: DesignLayoutState } {
  const designId = document.designId
  const seq = (previous?.seq ?? 0) + 1
  const generation = (previous?.generation ?? 0) + 1
  const fields = document as unknown as Fields
  const records = recordsOf(document)
  const fieldNames = Object.keys(fields)
  const rows: DesignRow[] = []
  const collections = new Map<string, CollectionLayout>()
  for (const name of Object.keys(records)) {
    const collection = records[name] as Collection
    const layout = layoutOf(Object.keys(collection))
    collections.set(name, layout)
    for (let index = 0; index < layout.buckets; index++)
      rows.push(bucketRow(designId, name, index, layout, collection, seq))
  }
  for (const name of fieldNames)
    if (name !== 'records') rows.push(fieldRow(designId, name, fields[name], seq))
  rows.unshift(headRow(designId, seq, generation, fieldNames, collections))
  return { rows, state: { designId, seq, generation, fields: fieldNames, collections } }
}

/**
 * The document stored in `rows` (all rows of one design, any order) and its layout state.
 * Fields and collections come back in the head's order, records in `ord` order. Throws
 * `DesignRowsError` when the rows do not make a whole document (no head, a listed field or
 * bucket missing, rows of another design).
 */
export function assembleDesign(rows: readonly DesignRow[]): {
  document: unknown
  state: DesignLayoutState
} {
  const heads = rows.filter((row) => row.part === HEAD_PART)
  if (heads.length !== 1)
    throw new DesignRowsError(heads.length ? 'more than one design head' : 'no design head')
  const head = heads[0] as DesignHeadRow
  const designId = head.designId
  const fieldRows = new Map<string, DesignFieldRow>()
  const bucketRows = new Map<string, DesignBucketRow[]>()
  for (const { name, buckets } of head.collections)
    bucketRows.set(name, new Array<DesignBucketRow>(buckets))
  for (const row of rows) {
    if (row.designId !== designId) throw new DesignRowsError('rows of another design')
    if (row.part === HEAD_PART) continue
    if (row.part === FIELD_PART) {
      if (!head.fields.includes(row.slot) || row.slot === 'records')
        throw new DesignRowsError(`field row ${row.slot} not listed by the head`)
      if (fieldRows.has(row.slot)) throw new DesignRowsError(`field row ${row.slot} twice`)
      fieldRows.set(row.slot, row as DesignFieldRow)
      continue
    }
    const slots = bucketRows.get(row.part)
    const index = Number(row.slot)
    if (
      !slots ||
      !Number.isInteger(index) ||
      index < 0 ||
      index >= slots.length ||
      String(index) !== row.slot
    )
      throw new DesignRowsError(`row ${row.part}/${row.slot} not listed by the head`)
    if (slots[index]) throw new DesignRowsError(`bucket ${row.part}/${row.slot} twice`)
    slots[index] = row as DesignBucketRow
  }

  const records: Fields = {}
  const collections = new Map<string, CollectionLayout>()
  for (const { name, buckets } of head.collections) {
    const slots = bucketRows.get(name)!
    const entries: [string, number, unknown][] = []
    const members = new Map<number, Set<string>>()
    for (let index = 0; index < buckets; index++) {
      const row = slots[index]
      if (!row) throw new DesignRowsError(`bucket ${name}/${index} missing`)
      const ids = new Set<string>()
      for (const entry of row.records) {
        ids.add(entry[0])
        entries.push(entry)
      }
      members.set(index, ids)
    }
    entries.sort((a, b) => a[1] - b[1])
    const collection: Collection = {}
    const order: string[] = []
    const ord = new Map<string, number>()
    for (const [id, position, record] of entries) {
      if (ord.has(id)) throw new DesignRowsError(`record ${name}/${id} twice`)
      collection[id] = record
      order.push(id)
      ord.set(id, position)
    }
    const nextOrd = entries.length ? entries[entries.length - 1][1] + 1 : 0
    records[name] = collection
    collections.set(name, { buckets, order, ord, nextOrd, members })
  }

  const document: Fields = {}
  for (const name of head.fields) {
    if (name === 'records') {
      document.records = records
      continue
    }
    const row = fieldRows.get(name)
    if (!row) throw new DesignRowsError(`field row ${name} missing`)
    document[name] = row.value
  }
  return {
    document,
    state: {
      designId,
      seq: head.seq,
      generation: head.generation,
      fields: [...head.fields],
      collections,
    },
  }
}

/**
 * The rows to write when `after` replaces `before`, the stored document described by `state`.
 * Compares by identity (`designChangeSet(before, after, 'identity')`, frozen documents sharing
 * unchanged records), plus each changed collection's key order against `state` (PRS2: a
 * collection rebuilt in a new order with the same records). Touched buckets are rewritten whole;
 * the head is always written; every written row takes `state.seq + 1`. A collection whose count
 * leaves 8 to 64 per bucket is rebucketed (all its bucket rows rewritten, surplus ones removed)
 * and the generation raised. `full` when the designs differ, when `before` or `after` is not
 * frozen (`Object.isFrozen` of the document and its `records`), or when more than a quarter of
 * the records changed. Never mutates `state`.
 */
export function planDesignSave(
  state: DesignLayoutState,
  before: StoredDesign,
  after: StoredDesign,
): DesignSavePlan {
  const designId = after.designId
  if (state.designId !== designId || before.designId !== designId)
    return { kind: 'full', reason: 'another design' }
  if (
    !Object.isFrozen(before) ||
    !Object.isFrozen(after) ||
    !Object.isFrozen(before.records) ||
    !Object.isFrozen(after.records)
  )
    return { kind: 'full', reason: 'not frozen' }

  const beforeRecords = recordsOf(before)
  const afterRecords = recordsOf(after)

  // Collections: what changed in each, before anything is built (the quarter rule may bail out).
  type Pending =
    | { kind: 'new'; name: string; collection: Collection }
    | {
        kind: 'changed'
        name: string
        collection: Collection
        layout: CollectionLayout
        diff: CollectionDiff
      }
  const pending: Pending[] = []
  let changedRecords = 0
  let storedRecords = 0
  for (const layout of state.collections.values()) storedRecords += layout.order.length
  let afterTotal = storedRecords
  const collectionNames = Object.keys(afterRecords)
  for (const name of collectionNames) {
    const collection = afterRecords[name] as Collection
    const layout = state.collections.get(name)
    if (!layout) {
      const count = Object.keys(collection).length
      changedRecords += count
      afterTotal += count
      pending.push({ kind: 'new', name, collection })
      continue
    }
    const previous = Object.hasOwn(beforeRecords, name)
      ? (beforeRecords[name] as Collection)
      : undefined
    if (previous === collection) continue
    const replacements = previous && savedReplacements(previous, collection)
    const diff = replacements
      ? {
          changed: replacements.changed,
          added: [],
          removed: [],
          afterKeys: layout.order,
          inserted: false,
          reordered: false,
        }
      : diffCollection(previous ?? {}, layout.order, collection)
    changedRecords += diff.added.length + diff.changed.length + diff.removed.length
    afterTotal += diff.added.length - diff.removed.length
    if (diff.added.length || diff.changed.length || diff.removed.length || diff.reordered)
      pending.push({ kind: 'changed', name, collection, layout, diff })
  }
  const removedCollections: string[] = []
  for (const [name, layout] of state.collections)
    if (!Object.hasOwn(afterRecords, name)) {
      removedCollections.push(name)
      changedRecords += layout.order.length
      afterTotal -= layout.order.length
    }
  if (changedRecords * 4 > Math.max(storedRecords, afterTotal))
    return { kind: 'full', reason: 'most records changed' }

  const seq = state.seq + 1
  const put: DesignRow[] = []
  const remove: DesignRowKey[] = []
  const counts = { records: 0, buckets: 0, fields: 0 }
  let rebucketed = false
  const collections = new Map(state.collections)

  for (const item of pending) {
    if (item.kind === 'new') {
      const layout = layoutOf(Object.keys(item.collection))
      collections.set(item.name, layout)
      for (let index = 0; index < layout.buckets; index++)
        writeBucket(index, item.name, layout, item.collection)
      continue
    }
    const { name, collection, layout, diff } = item
    const next = changedLayout(layout, diff)
    let touched: Iterable<number> | 'all' = next.touched
    let nextLayout = next.layout
    const count = nextLayout.order.length
    if (
      (count < MIN_PER_BUCKET * nextLayout.buckets ||
        count > MAX_PER_BUCKET * nextLayout.buckets) &&
      bucketCountFor(count) !== nextLayout.buckets
    ) {
      rebucketed = true
      nextLayout = { ...nextLayout, ...membersOf(nextLayout.order, bucketCountFor(count)) }
      for (let index = nextLayout.buckets; index < layout.buckets; index++)
        remove.push([designId, name, String(index)])
      touched = 'all'
    }
    collections.set(name, nextLayout)
    if (touched === 'all')
      for (let index = 0; index < nextLayout.buckets; index++)
        writeBucket(index, name, nextLayout, collection)
    else for (const index of touched) writeBucket(index, name, nextLayout, collection)
  }
  for (const name of removedCollections) {
    const layout = state.collections.get(name)!
    for (let index = 0; index < layout.buckets; index++)
      remove.push([designId, name, String(index)])
    collections.delete(name)
  }

  // Top-level fields: written when new or not the same object, removed when gone.
  const beforeFields = before as unknown as Fields
  const afterFields = after as unknown as Fields
  const fieldNames = Object.keys(afterFields)
  const stored = new Set(state.fields)
  for (const name of fieldNames) {
    if (name === 'records') continue
    if (
      stored.has(name) &&
      Object.hasOwn(beforeFields, name) &&
      beforeFields[name] === afterFields[name]
    )
      continue
    put.push(fieldRow(designId, name, afterFields[name], seq))
    counts.fields++
  }
  for (const name of state.fields)
    if (name !== 'records' && !Object.hasOwn(afterFields, name))
      remove.push([designId, FIELD_PART, name])

  const ordered = new Map<string, CollectionLayout>()
  for (const name of collectionNames) ordered.set(name, collections.get(name)!)
  const generation = state.generation + (rebucketed ? 1 : 0)
  put.unshift(headRow(designId, seq, generation, fieldNames, ordered))
  return {
    kind: 'changes',
    state: { designId, seq, generation, fields: fieldNames, collections: ordered },
    put,
    remove,
    counts,
  }

  function writeBucket(
    index: number,
    name: string,
    layout: CollectionLayout,
    collection: Collection,
  ) {
    const row = bucketRow(designId, name, index, layout, collection, seq)
    put.push(row)
    counts.buckets++
    counts.records += row.records.length
    bru?.add('se.history.save.buckets')
    bru?.add('se.history.save.writes', row.records.length)
  }
}

/**
 * How one collection changed from `before` (whose ids in stored order are `beforeOrder`) to
 * `after`, by identity. `reordered`: the ids both hold are not in the same order. `inserted`: the
 * kept ids are in order but an added id sits before a kept one (an undone delete puts its records
 * back at their old places), so appending the added records would not give `after`'s key order.
 * Exported for `record-changes.ts`.
 */
export interface CollectionDiff {
  afterKeys: string[]
  added: string[]
  changed: string[]
  removed: string[]
  reordered: boolean
  inserted: boolean
}

/**
 * Same-order draft lineage lets row and journal saves skip enumerating large collections.
 * Across undo and redo, an intermediate replacement may already be back at its old identity.
 */
export function savedReplacements(before: Collection, after: Collection) {
  const replacements = recordReplacementsBetween(before, after)
  if (!replacements) return null
  bru?.add('se.history.save.visited', replacements.ids.size)
  const changed = [...replacements.ids].filter((id) => before[id] !== after[id])
  return { changed, size: replacements.size }
}

export function diffCollection(
  before: Collection,
  beforeOrder: readonly string[],
  after: Collection,
): CollectionDiff {
  const afterKeys = Object.keys(after)
  bru?.add('se.history.save.fallback.unprovenOrder')
  bru?.add('se.history.save.visited', afterKeys.length)
  const added: string[] = []
  const changed: string[] = []
  let reordered = false
  let inserted = false
  let seenAdded = false
  let kept = 0
  let j = 0
  for (const id of afterKeys) {
    // The common case: the next id in the stored order, so one of `before`'s own.
    if (!reordered && beforeOrder[j] === id) {
      j++
      kept++
      if (before[id] !== after[id]) changed.push(id)
      if (seenAdded) inserted = true
      continue
    }
    if (!Object.hasOwn(before, id)) {
      added.push(id)
      seenAdded = true
      continue
    }
    kept++
    if (before[id] !== after[id]) changed.push(id)
    if (reordered) continue
    if (seenAdded) inserted = true
    // Skip the ids `after` removed; any other id here is out of order.
    while (j < beforeOrder.length && beforeOrder[j] !== id && !Object.hasOwn(after, beforeOrder[j]))
      j++
    if (beforeOrder[j] !== id) reordered = true
    j++
  }
  // Every id kept is in `beforeOrder`, so the rest were removed; look only when there are some.
  const removed: string[] = []
  let missing = beforeOrder.length - kept
  for (let i = 0; missing > 0 && i < beforeOrder.length; i++)
    if (!Object.hasOwn(after, beforeOrder[i])) {
      removed.push(beforeOrder[i])
      missing--
    }
  return { afterKeys, added, changed, removed, reordered, inserted }
}

/** The records of `document` (an empty object when it has none). */
function recordsOf(document: StoredDesign): Fields {
  return ((document as unknown as Fields).records ?? {}) as Fields
}

/** A fresh layout for `ids` in this order. */
function layoutOf(ids: string[]): CollectionLayout {
  const ord = new Map<string, number>()
  for (let i = 0; i < ids.length; i++) ord.set(ids[i], i)
  return { order: ids, ord, nextOrd: ids.length, ...membersOf(ids, bucketCountFor(ids.length)) }
}

/** Every bucket's members for `ids` among `buckets` (each bucket present, maybe empty). */
function membersOf(ids: readonly string[], buckets: number) {
  const members = new Map<number, Set<string>>()
  for (let index = 0; index < buckets; index++) members.set(index, new Set())
  for (const id of ids) members.get(bucketOf(id, buckets))!.add(id)
  return { buckets, members }
}

/**
 * `layout` after `diff`, copy-on-write, and the buckets to rewrite. A reordered collection takes
 * new positions in its new key order and rewrites every bucket. Added records take the next
 * positions, except those `after` puts before a kept one (`inserted`), which take positions
 * between their kept neighbours' (fractions), so only their buckets are written; when a gap is
 * too narrow for distinct numbers the collection is treated as reordered.
 */
function changedLayout(
  layout: CollectionLayout,
  diff: CollectionDiff,
): { layout: CollectionLayout; touched: Iterable<number> | 'all' } {
  const { buckets } = layout
  const placed = !diff.reordered && diff.inserted ? insertedOrds(layout, diff) : undefined
  if (diff.reordered || placed === null) {
    const ord = new Map<string, number>()
    diff.afterKeys.forEach((id, i) => ord.set(id, i))
    return {
      layout: {
        order: diff.afterKeys,
        ord,
        nextOrd: diff.afterKeys.length,
        ...membersOf(diff.afterKeys, buckets),
      },
      touched: 'all',
    }
  }
  const touched = new Set<number>()
  for (const id of diff.changed) touched.add(bucketOf(id, buckets))
  if (!diff.added.length && !diff.removed.length) return { layout, touched }

  const members = new Map(layout.members)
  const copied = new Set<number>()
  const bucket = (id: string) => {
    const index = bucketOf(id, buckets)
    touched.add(index)
    if (!copied.has(index)) {
      copied.add(index)
      members.set(index, new Set(layout.members.get(index)))
    }
    return members.get(index)!
  }
  const ord = new Map(layout.ord)
  let order = layout.order
  if (diff.removed.length) {
    const removed = new Set(diff.removed)
    order = order.filter((id) => !removed.has(id))
    for (const id of diff.removed) {
      ord.delete(id)
      bucket(id).delete(id)
    }
  }
  let nextOrd = layout.nextOrd
  if (placed) {
    order = diff.afterKeys
    for (const id of diff.added) {
      ord.set(id, placed.get(id) ?? nextOrd++)
      bucket(id).add(id)
    }
  } else if (diff.added.length) {
    order = order.concat(diff.added)
    for (const id of diff.added) {
      ord.set(id, nextOrd++)
      bucket(id).add(id)
    }
  }
  return { layout: { buckets, order, ord, nextOrd, members }, touched }
}

/**
 * The positions of the added records `after` puts before a kept one: each run of added ids
 * before a kept id spread evenly between the previous kept id's position (or, before the first
 * kept id, its position less one) and that kept id's. Added ids after the last kept one are not
 * in the map: they take the next positions. Null when a gap is too narrow for distinct numbers.
 */
function insertedOrds(layout: CollectionLayout, diff: CollectionDiff): Map<string, number> | null {
  const added = new Set(diff.added)
  const placed = new Map<string, number>()
  let previous: string | undefined
  let run: string[] = []
  for (const id of diff.afterKeys) {
    if (added.has(id)) {
      run.push(id)
      continue
    }
    if (run.length) {
      const next = layout.ord.get(id)!
      const lower = previous === undefined ? next - 1 : layout.ord.get(previous)!
      const step = (next - lower) / (run.length + 1)
      let last = lower
      for (let i = 0; i < run.length; i++) {
        const value = lower + step * (i + 1)
        if (!(value > last && value < next)) return null
        placed.set(run[i], value)
        last = value
      }
      run = []
    }
    previous = id
  }
  return placed
}

function headRow(
  designId: string,
  seq: number,
  generation: number,
  fields: string[],
  collections: ReadonlyMap<string, CollectionLayout>,
): DesignHeadRow {
  return {
    designId,
    part: HEAD_PART,
    slot: '',
    seq,
    fields,
    collections: [...collections].map(([name, layout]) => ({ name, buckets: layout.buckets })),
    generation,
  }
}

function fieldRow(designId: string, name: string, value: unknown, seq: number): DesignFieldRow {
  return { designId, part: FIELD_PART, slot: name, seq, value }
}

function bucketRow(
  designId: string,
  name: string,
  index: number,
  layout: CollectionLayout,
  collection: Collection,
  seq: number,
): DesignBucketRow {
  const records: [string, number, unknown][] = []
  for (const id of layout.members.get(index) ?? [])
    records.push([id, layout.ord.get(id)!, collection[id]])
  return { designId, part: name, slot: String(index), seq, records }
}
