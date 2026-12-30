/**
 * Applying and transforming live operations (`ops.ts`). Pure functions over plain JSON documents
 * that never change their input: a result shares every record the operation did not touch
 * (documents in a history are frozen).
 *
 * The rules (SQ9):
 * - Operations apply in the room's order; applying the same operations in the same order to the
 *   same document gives the same document everywhere (determinism is what converges).
 * - `set` on the same field: the later one wins. `set` on a record that is gone does nothing.
 * - `insert` of an id that exists does nothing (a resent operation); under a parent that is gone,
 *   nothing. In an ordered collection the record keeps its own `order` while it still lies between
 *   its anchor and the anchor's next record, otherwise it takes a key between them. A removed
 *   anchor is stood in for by the anchor's `order` carried in the operation.
 * - `remove` of a record that is gone does nothing.
 * - `move` (a positional collection): the record goes just after its anchor, or first (`after`
 *   null); after the end when the anchor is gone. A record that is gone: nothing. Fields untouched.
 * - A keyed collection (`LiveCollectionSpec.keyed`) holds its records by key in an object: the same
 *   rules, a record found by its key instead of its `id`.
 */
import {
  compareOrder,
  FORBIDDEN_KEYS,
  idOf,
  type InsertOp,
  isJsonObject,
  type Json,
  type JsonObject,
  type LiveCollectionSpec,
  type LiveOp,
  type LiveRecordSpec,
  type LiveSpec,
  orderBetween,
  orderOf,
  pathStartsWith,
  type RecordPath,
  readField,
  specAt,
} from './ops'

/** The value of a record field path written into a copy of `record` (no value: removed). */
function writeField(
  record: JsonObject,
  field: readonly string[],
  value: Json | undefined,
  prune: boolean,
): JsonObject {
  const [key, ...rest] = field
  if (rest.length === 0) {
    if (value === undefined) {
      if (!Object.hasOwn(record, key)) return record
      const { [key]: _removed, ...kept } = record
      return kept
    }
    return { ...record, [key]: value }
  }
  const child = Object.hasOwn(record, key) ? record[key] : undefined
  if (value === undefined && !isJsonObject(child)) return record
  const base = isJsonObject(child) ? child : {}
  const next = writeField(base, rest, value, prune)
  if (next === child) return record
  // A map emptied by its last key is removed, so the document reads as one that never had it.
  if (prune && Object.keys(next).length === 0) {
    if (!Object.hasOwn(record, key)) return record
    const { [key]: _removed, ...kept } = record
    return kept
  }
  return { ...record, [key]: next }
}

/** Copies `value` so the document never shares an object with an operation. */
const copy = <T>(value: T): T =>
  typeof value === 'object' && value !== null ? structuredClone(value) : value

/**
 * `fn` applied to the record at `path` (null: remove it), the records above rebuilt around the
 * result; `record` itself when the path leads nowhere or `fn` changes nothing.
 */
function updateAt(
  record: JsonObject,
  spec: LiveRecordSpec,
  path: RecordPath,
  index: number,
  fn: (record: JsonObject, spec: LiveRecordSpec) => JsonObject | null,
): JsonObject | null {
  if (index === path.length) return fn(record, spec)
  const step = path[index]
  const child = spec.collections?.[step.c]
  const field = step.c.split('.')
  const list = readField(record, field)
  if (child?.keyed) {
    if (!isJsonObject(list) || FORBIDDEN_KEYS.has(step.id) || !Object.hasOwn(list, step.id))
      return record
    const target = list[step.id]
    if (!isJsonObject(target)) return record
    const next = updateAt(target, child, path, index + 1, fn)
    if (next === target) return record
    const items: JsonObject = { ...list }
    if (next === null) delete items[step.id]
    else items[step.id] = next
    return writeField(record, field, items, false)
  }
  if (!child || !Array.isArray(list)) return record
  const at = list.findIndex((item) => idOf(item) === step.id)
  const target = list[at]
  if (at < 0 || !isJsonObject(target)) return record
  const next = updateAt(target, child, path, index + 1, fn)
  if (next === target) return record
  const items = list.slice()
  if (next === null) items.splice(at, 1)
  else items[at] = next
  return writeField(record, field, items, false)
}

function insertInto(parent: JsonObject, spec: LiveRecordSpec, op: InsertOp): JsonObject {
  const child = spec.collections?.[op.collection]
  const id = idOf(op.record)
  if (!child || id === undefined) return parent
  const field = op.collection.split('.')
  if (child.keyed) {
    // The key travels as `record.id`; the value is stored without it, unless the kind keeps it.
    if (FORBIDDEN_KEYS.has(id)) return parent
    const existing = readField(parent, field)
    if (existing !== undefined && !isJsonObject(existing)) return parent
    if (existing && Object.hasOwn(existing, id)) return parent
    const record = copy(op.record)
    const { id: _key, ...stripped } = record
    const value = child.keepId ? record : stripped
    return writeField(parent, field, { ...(existing ?? {}), [id]: value }, false)
  }
  const existing = readField(parent, field)
  if (existing !== undefined && !Array.isArray(existing)) return parent
  const list: Json[] = existing ?? []
  if (list.some((item) => idOf(item) === id)) return parent
  let record: JsonObject = copy(op.record)
  let at: number
  if (child.ordered) {
    const anchor = op.after ? list.find((item) => idOf(item) === op.after?.id) : undefined
    let low: number | undefined
    if (anchor !== undefined) low = orderOf(anchor)
    else if (op.after && op.after.order !== undefined) low = op.after.order
    else if (op.after)
      // An anchor gone with no key to stand in for it: the end.
      low = list.length ? Math.max(...list.map(orderOf)) : undefined
    let high: number | undefined
    for (const item of list) {
      const order = orderOf(item)
      if ((low === undefined || order > low) && (high === undefined || order < high)) high = order
    }
    const own =
      typeof record.order === 'number' && Number.isFinite(record.order) ? record.order : undefined
    const fits =
      own !== undefined && (low === undefined || own > low) && (high === undefined || own < high)
    if (!fits) record = { ...record, order: orderBetween(low, high) }
    at = list.findIndex((item) => compareOrder(item, record) > 0)
    if (at < 0) at = list.length
  } else {
    const anchor = op.after ? list.findIndex((item) => idOf(item) === op.after?.id) : -1
    at = op.after === null ? 0 : anchor >= 0 ? anchor + 1 : list.length
  }
  const items = list.slice()
  items.splice(at, 0, record)
  return writeField(parent, field, items, false)
}

/**
 * `list` after a `move` of the record of `id`: the list without it, then it
 * after the anchor (`after` null: first; an anchor gone: the end). Null when the record is not in
 * it or its place does not change.
 */
export function movedList<T>(
  list: readonly T[],
  id: string,
  after: { id: string } | null,
): T[] | null {
  const from = list.findIndex((item) => idOf(item) === id)
  if (from < 0 || after?.id === id) return null
  const items = list.slice()
  const [record] = items.splice(from, 1)
  const anchor = after ? items.findIndex((item) => idOf(item) === after.id) : -1
  const to = after === null ? 0 : anchor >= 0 ? anchor + 1 : items.length
  if (to === from) return null
  items.splice(to, 0, record)
  return items
}

/** `document` after `op`; `document` itself when the operation has no effect there. */
export function applyOp<D extends object>(spec: LiveSpec, document: D, op: LiveOp): D {
  const root = document as unknown as JsonObject
  let result: JsonObject | null
  switch (op.op) {
    case 'set': {
      if (op.field.length === 0 || op.field.some((key) => FORBIDDEN_KEYS.has(key))) return document
      if (op.field.length === 1 && op.field[0] === 'id') return document
      result = updateAt(root, spec, op.at, 0, (record, recordSpec) => {
        const value = copy(op.value)
        const map = (recordSpec.maps?.[op.field[0]] ?? 0) > 0 || op.field.length > 1
        const current = readField(record, op.field)
        if (value === undefined ? current === undefined : current === value) return record
        return writeField(record, op.field, value, map)
      })
      break
    }
    case 'insert':
      if (FORBIDDEN_KEYS.has(op.collection)) return document
      result = updateAt(root, spec, op.at, 0, (record, recordSpec) =>
        insertInto(record, recordSpec, op),
      )
      break
    case 'remove':
      if (op.at.length === 0) return document
      result = updateAt(root, spec, op.at, 0, () => null)
      break
    case 'move': {
      const step = op.at[op.at.length - 1]
      if (!step) return document
      result = updateAt(root, spec, op.at.slice(0, -1), 0, (parent, parentSpec) => {
        const child = parentSpec.collections?.[step.c]
        const field = step.c.split('.')
        const list = readField(parent, field)
        // Keyed collections have no places, ordered ones are placed by `order`.
        if (!child || child.keyed || child.ordered || !Array.isArray(list)) return parent
        const moved = movedList(list, step.id, op.after)
        return moved ? writeField(parent, field, moved, false) : parent
      })
      break
    }
  }
  return (result ?? root) as unknown as D
}

/** `document` after every operation of `ops`, in order. */
export function applyOps<D extends object>(spec: LiveSpec, document: D, ops: readonly LiveOp[]): D {
  let result = document
  for (const op of ops) result = applyOp(spec, result, op)
  return result
}

/** The record `path` leads to, or undefined. */
export function recordAt(
  spec: LiveSpec,
  document: object,
  path: RecordPath,
): JsonObject | undefined {
  let record: unknown = document
  let current: LiveRecordSpec | null = spec
  for (const step of path) {
    const child: LiveCollectionSpec | null = current?.collections?.[step.c] ?? null
    current = child
    const list = readField(record, step.c.split('.'))
    if (child?.keyed) {
      record =
        isJsonObject(list) && !FORBIDDEN_KEYS.has(step.id) && Object.hasOwn(list, step.id)
          ? list[step.id]
          : undefined
      continue
    }
    if (!current || !Array.isArray(list)) return undefined
    record = list.find((item) => idOf(item) === step.id)
  }
  return isJsonObject(record) ? record : undefined
}

/**
 * `local` rewritten to apply after `remote` (the room put `remote` first): null when nothing is
 * left of it. A record removed by `remote` takes every local operation on it or under it along; an
 * insert of an id `remote` inserted is already there. Otherwise `local` stands as it is: a `set`
 * on the same field wins (it is later), and an insert after a removed anchor still carries the
 * anchor's key.
 */
export function transformOp(spec: LiveSpec, local: LiveOp, remote: LiveOp): LiveOp | null {
  if (remote.op === 'remove') {
    // A set or remove on the record or under it, an insert under it.
    if (pathStartsWith(local.at, remote.at)) return null
    return local
  }
  if (remote.op === 'insert' && local.op === 'insert') {
    const sameParent =
      local.collection === remote.collection &&
      local.at.length === remote.at.length &&
      pathStartsWith(local.at, remote.at)
    if (sameParent && idOf(local.record) === idOf(remote.record)) return null
  }
  if (!specAt(spec, local.at)) return null
  return local
}

/** Every local operation rewritten after every remote one (`transformOp`), the dead ones dropped. */
export function transformOps(
  spec: LiveSpec,
  local: readonly LiveOp[],
  remote: readonly LiveOp[],
): LiveOp[] {
  const result: LiveOp[] = []
  for (const op of local) {
    let next: LiveOp | null = op
    for (const other of remote) {
      next = transformOp(spec, next, other)
      if (!next) break
    }
    if (next) result.push(next)
  }
  return result
}
