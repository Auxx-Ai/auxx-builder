/**
 * The live editing operation format (estimator schema SQ9): what a document kind's edits become so
 * a server room can merge them.
 *
 * A document is a tree of **records with stable ids** held in arrays (collections), never keyed by
 * position. An operation addresses one record by the path of collection and id from the document
 * root, and does one of three things:
 *
 * - `set` one field of the record, or one key of a map field (`class.location`,
 *   `costs.labor.productivity`, `values.d-area`); no `value` removes the field or key;
 * - `insert` a record into a child collection after an anchor record (`after`, null for the
 *   start); an ordered collection's records carry a fractional `order`, and the anchor's `order`
 *   travels with the operation so an insert still lands where it was meant when the anchor is gone;
 * - `remove` the record (with everything under it);
 * - `move` the record to just after another of its collection (`after`, null for the start), in a
 *   **positional** collection, where the records' place in the array is what orders them (a PDF's
 *   pages, its markups' draw order) and no `order` key is saved.
 *
 * Which fields of a kind are collections, which are maps (and how deep keys go) and which are never
 * synced is the kind's `LiveSpec`. Everything else is one field, set as one value (later wins).
 *
 * Plain JSON throughout: operations go over the wire, into the room's log and into the offline
 * queue as they are. Nothing here imports anything (`live-core-pure`).
 */

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json }
export type JsonObject = { [key: string]: Json }

/** One step from a record to a record of one of its collections. */
export interface RecordStep {
  /** The collection's field path on the parent (`lines`, `passes`, `globals.dims`). */
  c: string
  id: string
}

/** From the document root to one record; empty for the root itself. */
export type RecordPath = readonly RecordStep[]

export interface SetOp {
  op: 'set'
  at: RecordPath
  /** The field, then map keys as deep as the spec allows (`['class', 'location']`). */
  field: readonly string[]
  /** Absent: remove the field or key. */
  value?: Json
}

export interface InsertOp {
  op: 'insert'
  /** The parent record. */
  at: RecordPath
  /** The parent's collection the record joins. */
  collection: string
  /** The whole record, with `id` (and `order` in an ordered collection) and its own collections. */
  record: JsonObject
  /**
   * The record it follows (null: the start of the collection), with the anchor's `order` when the
   * collection is ordered, so the insert lands in place even when the anchor was removed meanwhile.
   */
  after: { id: string; order?: number } | null
}

export interface RemoveOp {
  op: 'remove'
  /** The record removed (its last step names its collection). */
  at: RecordPath
}

/**
 * A record of a positional collection (`LiveCollectionSpec.positional`) placed just after the record
 * `after` names, or first (null). It changes only the record's place: its fields are untouched, so a
 * move and a `set` of the same record both stand, and of two moves of one record the later wins. A
 * record that is gone: nothing. An anchor that is gone: the end of the collection (as an `insert`
 * after a gone anchor in an array).
 */
export interface MoveOp {
  op: 'move'
  /** The record moved (its last step names its collection). */
  at: RecordPath
  after: { id: string } | null
}

export type LiveOp = SetOp | InsertOp | RemoveOp | MoveOp

/** How one record kind syncs (see the file comment). */
export interface LiveRecordSpec {
  /**
   * Map fields addressed by key, with the depth of keys: 1 for `class.location`, 2 for
   * `costs.labor.productivity`. A map's keys are set one by one, so two people setting different
   * keys do not conflict.
   */
  readonly maps?: Readonly<Record<string, number>>
  /**
   * Child collections by field path: a field (`passes`) or a field of a plain object field
   * (`globals.dims`, one dot at most). The other keys of a field holding dotted collections are
   * synced as a map of depth 1.
   */
  readonly collections?: Readonly<Record<string, LiveCollectionSpec>>
  /** Fields never synced (revision ids, local metadata, the audit trail). */
  readonly ignore?: readonly string[]
}

export interface LiveCollectionSpec extends LiveRecordSpec {
  /** Records carry a fractional `order` key (SQ9: `Line.order`, `Pass.order`). */
  readonly ordered?: boolean
  /**
   * A **keyed collection** (live editing): the field holds an object of records by id (`sheets: {
   * [sheetId]: records }`) instead of an array, and a record's value carries no `id` of its own. A
   * path step names a record by its key, so every change inside one record is its own operations
   * (`set`, `insert`, `remove` below it), not a `set` of the whole value as a map key would be. An
   * `insert` carries the key as `record.id`, which is not stored in the value. Never ordered.
   */
  readonly keyed?: boolean
  /**
   * Only with `keyed`: a record's value keeps its own `id`, equal to its key (a design's
   * `records.walls[id].id`). An `insert` stores the record as given, and `id` is never a field of
   * its own in an operation.
   */
  readonly keepId?: boolean
  /**
   * The records' place in the array orders them and matters (a PDF's pages, its markups' draw
   * order), with no `order` key saved: a reorder is sent as `move` operations (the fewest that give
   * the new order). Only for an array of records with ids, neither `ordered` nor `keyed`.
   */
  readonly positional?: boolean
}

/** The document's own spec: the root record's. */
export type LiveSpec = LiveRecordSpec

/** Keys an operation may never name (prototype pollution through a merged field). */
export const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
])

export const isJsonObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)

/** Deep equality of two JSON values as JSON writes them: key order ignored, undefined keys absent. */
export function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a === 'number' && typeof b === 'number')
    return a === b || (!Number.isFinite(a) && !Number.isFinite(b))
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false
    for (let i = 0; i < a.length; i++)
      if (!jsonEqual(a[i] === undefined ? null : a[i], b[i] === undefined ? null : b[i]))
        return false
    return true
  }
  const left = a as Record<string, unknown>,
    right = b as Record<string, unknown>
  let count = 0
  for (const key of Object.keys(left)) {
    if (left[key] === undefined) continue
    count++
    if (!Object.hasOwn(right, key) || !jsonEqual(left[key], right[key])) return false
  }
  for (const key of Object.keys(right)) if (right[key] !== undefined) count--
  return count === 0
}

/** Whether `prefix` is `path` or one of its ancestors. */
export function pathStartsWith(path: RecordPath, prefix: RecordPath): boolean {
  if (prefix.length > path.length) return false
  for (let i = 0; i < prefix.length; i++)
    if (path[i].c !== prefix[i].c || path[i].id !== prefix[i].id) return false
  return true
}

/** The spec of the record `path` ends at, or null when the spec has no such collection. */
export function specAt(spec: LiveSpec, path: RecordPath): LiveRecordSpec | null {
  let current: LiveRecordSpec = spec
  for (const step of path) {
    const next = current.collections?.[step.c]
    if (!next) return null
    current = next
  }
  return current
}

/** The value at a field path (`globals.dims` as `['globals', 'dims']`) of a record. */
export function readField(record: unknown, field: readonly string[]): unknown {
  let value = record
  for (const key of field) {
    if (!isJsonObject(value) || !Object.hasOwn(value, key)) return undefined
    value = value[key]
  }
  return value
}

/** The ordering key of a record of an ordered collection (missing: 0). */
export const orderOf = (record: unknown): number => {
  const order = isJsonObject(record) ? record.order : undefined
  return typeof order === 'number' && Number.isFinite(order) ? order : 0
}
export const idOf = (record: unknown): string | undefined => {
  const id = isJsonObject(record) ? record.id : undefined
  return typeof id === 'string' ? id : undefined
}

/** Records of an ordered collection sort by `order`, then id (equal keys stay deterministic). */
export function compareOrder(a: unknown, b: unknown): number {
  const difference = orderOf(a) - orderOf(b)
  if (difference !== 0) return difference
  const left = idOf(a) ?? '',
    right = idOf(b) ?? ''
  return left < right ? -1 : left > right ? 1 : 0
}

/**
 * A fractional key between `low` and `high` (either may be absent: the start or the end). When the
 * two are too close for a number between them, `low` itself: equal keys fall back to id order.
 */
export function orderBetween(low: number | undefined, high: number | undefined): number {
  if (low === undefined && high === undefined) return 0
  if (low === undefined) return Math.floor((high as number) - 1)
  if (high === undefined) return Math.floor(low + 1)
  const middle = low + (high - low) / 2
  return middle > low && middle < high ? middle : low
}
