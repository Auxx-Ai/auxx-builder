/**
 * From an edit to operations: the operations that turn one document into another, for a kind's
 * `LiveSpec`. Every edit of a kind stays an ordinary `DocumentHistory` mutation; the live session
 * diffs the history's document before and after it, so no command has to know about live editing.
 *
 * - A record in a collection on both sides is compared field by field (map fields key by key, as
 *   deep as the spec says); a changed field is one `set`.
 * - A record only after is one `insert` (with its child collections inside), placed after the
 *   record before it: in `order` for an ordered collection, in the array otherwise. Inserts go in
 *   that order, so an anchor that is new itself comes first.
 * - A record only before is one `remove`.
 * - In a positional collection (`LiveCollectionSpec.positional`), records on both sides whose order
 *   changed are `move`d: the fewest moves (all but a longest run of records already in order), in
 *   the new order, each after the record before it there. They go after the removes and before the
 *   inserts, so each insert's anchor is already in place.
 * - A collection whose records lack unique string ids cannot be merged by record: it is set whole.
 *
 * `rebaseChange` is Undo and Redo under live editing: the change from one document to another
 * applied to the current document, field by field, skipping each field someone else changed since.
 */
import { applyOp, recordAt } from './apply'
import {
  compareOrder,
  idOf,
  isJsonObject,
  type Json,
  type JsonObject,
  jsonEqual,
  type LiveCollectionSpec,
  type LiveOp,
  type LiveRecordSpec,
  type LiveSpec,
  orderOf,
  type RecordPath,
  readField,
} from './ops'

const asJson = (value: unknown): Json | undefined =>
  value === undefined ? undefined : (value as Json)

function setOp(at: RecordPath, field: readonly string[], value: unknown): LiveOp {
  const json = asJson(value)
  return json === undefined ? { op: 'set', at, field } : { op: 'set', at, field, value: json }
}

function diffValue(
  at: RecordPath,
  field: readonly string[],
  before: unknown,
  after: unknown,
  depth: number,
  out: LiveOp[],
  exclude?: ReadonlySet<string>,
): void {
  if (before === after || jsonEqual(before, after)) return
  const keyed =
    depth > 0 &&
    (before === undefined || isJsonObject(before)) &&
    (after === undefined || isJsonObject(after))
  if (!keyed) {
    out.push(setOp(at, field, after))
    return
  }
  const left = (before ?? {}) as JsonObject,
    right = (after ?? {}) as JsonObject
  const keys = new Set([...Object.keys(left), ...Object.keys(right)])
  for (const key of keys) {
    if (exclude?.has(key)) continue
    diffValue(at, [...field, key], left[key], right[key], depth - 1, out)
  }
}

/** Unique string ids on every record, so the collection merges record by record. */
function keyed(list: unknown): list is JsonObject[] {
  if (list === undefined) return true
  if (!Array.isArray(list)) return false
  const ids = new Set<string>()
  for (const item of list) {
    const id = idOf(item)
    if (id === undefined || ids.has(id)) return false
    ids.add(id)
  }
  return true
}

function diffCollection(
  spec: LiveCollectionSpec,
  at: RecordPath,
  name: string,
  before: unknown,
  after: unknown,
  out: LiveOp[],
): void {
  if (before === after) return
  if (spec.keyed) {
    diffKeyed(spec, at, name, before, after, out)
    return
  }
  if (!keyed(before) || !keyed(after)) {
    if (!jsonEqual(before, after)) out.push(setOp(at, name.split('.'), after))
    return
  }
  const left = before ?? [],
    right = after ?? []
  const old = new Map(left.map((record) => [idOf(record) as string, record]))
  const kept = new Set<string>()
  for (const record of right) kept.add(idOf(record) as string)
  for (const record of left) {
    const id = idOf(record) as string
    if (!kept.has(id)) out.push({ op: 'remove', at: [...at, { c: name, id }] })
  }
  const inserted: JsonObject[] = []
  for (const record of right) {
    const id = idOf(record) as string
    const previous = old.get(id)
    if (previous) diffRecord(spec, [...at, { c: name, id }], previous, record, out)
    else inserted.push(record)
  }
  if (spec.positional && !spec.ordered) diffPlaces(at, name, left, right, kept, out)
  if (!inserted.length) return
  if (spec.ordered) {
    const sorted = [...right].sort(compareOrder)
    inserted.sort(compareOrder)
    for (const record of inserted) {
      const index = sorted.indexOf(record)
      const anchor = index > 0 ? sorted[index - 1] : undefined
      out.push({
        op: 'insert',
        at,
        collection: name,
        record: record as JsonObject,
        after: anchor ? { id: idOf(anchor) as string, order: orderOf(anchor) } : null,
      })
    }
    return
  }
  for (const record of inserted) {
    const index = right.indexOf(record)
    const anchor = index > 0 ? right[index - 1] : undefined
    out.push({
      op: 'insert',
      at,
      collection: name,
      record,
      after: anchor ? { id: idOf(anchor) as string } : null,
    })
  }
}

/**
 * The `move`s that put the records on both sides of a positional collection in `right`'s order:
 * every record outside a longest run already in order (a longest increasing subsequence of their
 * places in `left`), in `right`'s order, each after the record before it in `right` among the kept.
 */
function diffPlaces(
  at: RecordPath,
  name: string,
  left: readonly JsonObject[],
  right: readonly JsonObject[],
  kept: ReadonlySet<string>,
  out: LiveOp[],
): void {
  const place = new Map<string, number>()
  for (const record of left) {
    const id = idOf(record) as string
    if (kept.has(id)) place.set(id, place.size)
  }
  const target = right.map((record) => idOf(record) as string).filter((id) => place.has(id))
  const stays = longestRun(target.map((id) => place.get(id) as number))
  for (let i = 0; i < target.length; i++) {
    if (stays.has(i)) continue
    out.push({
      op: 'move',
      at: [...at, { c: name, id: target[i] }],
      after: i > 0 ? { id: target[i - 1] } : null,
    })
  }
}

/** The indexes of one longest strictly increasing subsequence of `values` (O(n log n)). */
function longestRun(values: readonly number[]): Set<number> {
  /** `tails[k]`: index of the smallest last value of a run of length k + 1. */
  const tails: number[] = []
  const previous = new Array<number>(values.length).fill(-1)
  for (let i = 0; i < values.length; i++) {
    let low = 0,
      high = tails.length
    while (low < high) {
      const middle = (low + high) >> 1
      if (values[tails[middle]] < values[i]) low = middle + 1
      else high = middle
    }
    if (low > 0) previous[i] = tails[low - 1]
    tails[low] = i
  }
  const run = new Set<number>()
  for (let i = tails.length ? tails[tails.length - 1] : -1; i >= 0; i = previous[i]) run.add(i)
  return run
}

/**
 * A keyed collection (`LiveCollectionSpec.keyed`): records by key in an object. A key only before is
 * one `remove`, only after one `insert` (the key as `record.id`), on both sides the record's own
 * operations. A value that is not an object of objects is set whole.
 */
function diffKeyed(
  spec: LiveCollectionSpec,
  at: RecordPath,
  name: string,
  before: unknown,
  after: unknown,
  out: LiveOp[],
): void {
  const objects = (value: unknown): value is Record<string, JsonObject> =>
    value === undefined ||
    (isJsonObject(value) && Object.values(value).every((record) => isJsonObject(record)))
  if (!objects(before) || !objects(after)) {
    if (!jsonEqual(before, after)) out.push(setOp(at, name.split('.'), after))
    return
  }
  const left = before ?? {},
    right = after ?? {}
  for (const id of Object.keys(left))
    if (!Object.hasOwn(right, id)) out.push({ op: 'remove', at: [...at, { c: name, id }] })
  for (const [id, record] of Object.entries(right)) {
    if (Object.hasOwn(left, id)) diffRecord(spec, [...at, { c: name, id }], left[id], record, out)
    else out.push({ op: 'insert', at, collection: name, record: { ...record, id }, after: null })
  }
}

function diffRecord(
  spec: LiveRecordSpec,
  at: RecordPath,
  before: unknown,
  after: unknown,
  out: LiveOp[],
): void {
  if (before === after || !isJsonObject(before) || !isJsonObject(after)) return
  const collections = Object.entries(spec.collections ?? {})
  /** Field → the collection keys inside it (`globals` → `dims`, `specs`); '' for a whole field. */
  const hosts = new Map<string, Set<string>>()
  for (const [name] of collections) {
    const [field, inner = ''] = name.split('.')
    if (!hosts.has(field)) hosts.set(field, new Set())
    hosts.get(field)?.add(inner)
  }
  for (const [name, child] of collections)
    diffCollection(
      child,
      at,
      name,
      readField(before, name.split('.')),
      readField(after, name.split('.')),
      out,
    )
  const ignore = new Set(spec.ignore ?? [])
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  for (const key of keys) {
    if (key === 'id' || ignore.has(key)) continue
    const host = hosts.get(key)
    if (host?.has('')) continue
    if (host) diffValue(at, [key], before[key], after[key], 1, out, host)
    else diffValue(at, [key], before[key], after[key], spec.maps?.[key] ?? 0, out)
  }
}

/** The operations that turn `before` into `after` (see the file comment). */
export function diffDocuments(spec: LiveSpec, before: object, after: object): LiveOp[] {
  const out: LiveOp[] = []
  diffRecord(spec, [], before, after, out)
  return out
}

/**
 * `current` with the change from `from` to `to` applied as Undo or Redo of one's own step: each
 * field set only while `current` still holds `from`'s value there (someone else's later edit
 * stays), a record re-inserted only when it is gone, a record removed when it is still there.
 * `current` itself when nothing applies.
 */
export function rebaseChange<D extends object>(spec: LiveSpec, current: D, from: D, to: D): D {
  let result = current
  for (const op of diffDocuments(spec, from, to)) {
    if (op.op === 'set') {
      const now = recordAt(spec, result, op.at)
      const was = recordAt(spec, from, op.at)
      if (!now || !jsonEqual(readField(now, op.field), readField(was, op.field))) continue
    }
    result = applyOp(spec, result, op)
  }
  return result
}
