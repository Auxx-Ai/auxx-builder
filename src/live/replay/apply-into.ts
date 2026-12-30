/**
 * Applying operations for replay merging: the rules of `../apply.ts` (`applyOps`, which these agree
 * with on every result), written so that a batch costs what it names.
 *
 * - `applyBatch` is functional like `applyOps`, but copies each object on the way to a change once
 *   per call, however many operations pass through it (`applyOps` copies a collection per
 *   operation; a design has collections of 65,000 records and batches of hundreds of operations).
 * - `applyOpsInto` changes its target in place and writes only the records and fields named: the
 *   target is a history preview's copy-on-write candidate, read and written like plain data.
 * - `applyChangeInto` is `rebaseChange` in place: Undo and Redo in replay mode (LD4).
 */
import { movedList, recordAt } from '../apply'
import { diffDocuments } from '../diff'
import {
  compareOrder,
  FORBIDDEN_KEYS,
  idOf,
  type InsertOp,
  isJsonObject,
  type Json,
  type JsonObject,
  jsonEqual,
  type LiveCollectionSpec,
  type LiveOp,
  type LiveRecordSpec,
  type LiveSpec,
  orderBetween,
  orderOf,
  type RecordPath,
  readField,
  type SetOp,
} from '../ops'
import type { ReplayEngine } from './types'

/** An object or array on the way to a change. */
type Node = Record<string | number, unknown>

/** How a value on the way to a change becomes writable. */
interface Writer {
  /** The child of `parent` (writable itself) at `key`, writable. */
  own(parent: Node, key: string | number): Node
  /** `made` is new in this call: writable as it is. */
  made<T extends object>(made: T): T
}

/** In place: every value is written where it is. */
const IN_PLACE: Writer = { own: (parent, key) => parent[key] as Node, made: (made) => made }

/** Copy on write: a value is copied into its (copied) parent the first time, then written. */
function copying(): Writer {
  const owned = new WeakSet<object>()
  return {
    own(parent, key) {
      const child = parent[key] as Node
      if (owned.has(child)) return child
      const copy = (Array.isArray(child) ? child.slice() : { ...child }) as Node
      owned.add(copy)
      parent[key] = copy
      return copy
    },
    made(made) {
      owned.add(made)
      return made
    },
  }
}

/** Copies `value` so the document never shares an object with an operation. */
const copy = <T>(value: T): T =>
  typeof value === 'object' && value !== null ? structuredClone(value) : value

const NONE = 0,
  DONE = 1,
  GONE = 2
type Outcome = typeof NONE | typeof DONE | typeof GONE

interface Found {
  /** Keys and array indexes from the root to the record. */
  keys: (string | number)[]
  record: JsonObject
  spec: LiveRecordSpec
}

/** The record `path` leads to with the way there, read only; null when it leads nowhere. */
function locate(spec: LiveSpec, root: unknown, path: RecordPath): Found | null {
  const keys: (string | number)[] = []
  let record = root
  let current: LiveRecordSpec = spec
  for (const step of path) {
    const child = current.collections?.[step.c]
    if (!child) return null
    const field = step.c.split('.')
    const list = readField(record, field)
    if (child.keyed) {
      if (!isJsonObject(list) || FORBIDDEN_KEYS.has(step.id) || !Object.hasOwn(list, step.id))
        return null
      keys.push(...field, step.id)
      record = list[step.id]
    } else {
      if (!Array.isArray(list)) return null
      const at = list.findIndex((item) => idOf(item) === step.id)
      if (at < 0) return null
      keys.push(...field, at)
      record = list[at]
    }
    if (!isJsonObject(record)) return null
    current = child
  }
  return { keys, record: record as JsonObject, spec: current }
}

/** The value at `keys` under the holder's root, writable. */
function writable(holder: Node, writer: Writer, keys: readonly (string | number)[]): Node {
  let node = writer.own(holder, 'root')
  for (const key of keys) node = writer.own(node, key)
  return node
}

/** The plain object at `key` of `node`, writable; one is put there when it holds anything else. */
function objectAt(node: Node, key: string, writer: Writer): Node {
  const child = Object.hasOwn(node, key) ? node[key] : undefined
  if (isJsonObject(child)) return writer.own(node, key)
  const fresh = writer.made<Node>({})
  node[key] = fresh
  return fresh
}

function set(holder: Node, writer: Writer, found: Found, op: SetOp): Outcome {
  const field = op.field
  const last = field[field.length - 1]
  const current = readField(found.record, field)
  if (op.value === undefined ? current === undefined : current === op.value) return NONE
  if (op.value !== undefined) {
    let node = writable(holder, writer, found.keys)
    for (let i = 0; i < field.length - 1; i++) node = objectAt(node, field[i], writer)
    node[last] = copy(op.value)
    return DONE
  }
  // Nothing to remove unless every key on the way is there.
  let read: unknown = found.record
  for (let i = 0; i < field.length - 1; i++) {
    const child: unknown = Object.hasOwn(read as JsonObject, field[i])
      ? (read as JsonObject)[field[i]]
      : undefined
    if (!isJsonObject(child)) return NONE
    read = child
  }
  if (!Object.hasOwn(read as JsonObject, last)) return NONE
  const chain = [writable(holder, writer, found.keys)]
  for (let i = 0; i < field.length - 1; i++) chain.push(writer.own(chain[i], field[i]))
  delete chain[field.length - 1][last]
  // A map emptied by its last key is removed, so the document reads as one that never had it.
  const prune = (found.spec.maps?.[field[0]] ?? 0) > 0 || field.length > 1
  for (let i = field.length - 1; prune && i > 0 && Object.keys(chain[i]).length === 0; i--)
    delete chain[i - 1][field[i - 1]]
  return DONE
}

function insert(holder: Node, writer: Writer, found: Found, op: InsertOp): Outcome {
  const child = found.spec.collections?.[op.collection]
  const id = idOf(op.record)
  if (!child || id === undefined) return NONE
  const field = op.collection.split('.')
  const existing = readField(found.record, field)
  /** The collection, writable; `make`s it when the parent has none. */
  const collection = (make: () => object): Node => {
    let node = writable(holder, writer, found.keys)
    for (let i = 0; i < field.length - 1; i++) node = objectAt(node, field[i], writer)
    const name = field[field.length - 1]
    if (existing !== undefined) return writer.own(node, name)
    const made = writer.made(make()) as Node
    node[name] = made
    return made
  }
  if (child.keyed) {
    if (FORBIDDEN_KEYS.has(id)) return NONE
    if (existing !== undefined && !isJsonObject(existing)) return NONE
    if (existing && Object.hasOwn(existing, id)) return NONE
    // The key travels as `record.id`; the value is stored without it, unless the kind keeps it.
    const value = copy(op.record)
    if (!child.keepId) delete value.id
    collection(() => ({}))[id] = value
    return DONE
  }
  if (existing !== undefined && !Array.isArray(existing)) return NONE
  const list: Json[] = existing ?? []
  if (list.some((item) => idOf(item) === id)) return NONE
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
  ;(collection(() => []) as unknown as Json[]).splice(at, 0, record)
  return DONE
}

/** One operation on the holder's root: done, nothing to do, or its record or parent is gone. */
function applyOne(spec: LiveSpec, holder: Node, writer: Writer, op: LiveOp): Outcome {
  switch (op.op) {
    case 'set': {
      if (op.field.length === 0 || op.field.some((key) => FORBIDDEN_KEYS.has(key))) return NONE
      if (op.field.length === 1 && op.field[0] === 'id') return NONE
      const found = locate(spec, holder.root, op.at)
      return found ? set(holder, writer, found, op) : GONE
    }
    case 'insert': {
      if (FORBIDDEN_KEYS.has(op.collection)) return NONE
      const found = locate(spec, holder.root, op.at)
      return found ? insert(holder, writer, found, op) : GONE
    }
    case 'remove': {
      if (op.at.length === 0) return NONE
      const found = locate(spec, holder.root, op.at)
      if (!found) return GONE
      const key = found.keys[found.keys.length - 1]
      const list = writable(holder, writer, found.keys.slice(0, -1))
      if (typeof key === 'number') (list as unknown as unknown[]).splice(key, 1)
      else delete list[key]
      return DONE
    }
    case 'move': {
      if (op.at.length === 0) return NONE
      const found = locate(spec, holder.root, op.at)
      if (!found) return GONE
      // Keyed collections have no places, ordered ones are placed by `order`.
      if (
        typeof found.keys[found.keys.length - 1] !== 'number' ||
        (found.spec as LiveCollectionSpec).ordered
      )
        return NONE
      const parentKeys = found.keys.slice(0, -1)
      const read = parentKeys.reduce<unknown>(
        (node, key) => (node as Record<string | number, unknown>)[key],
        holder.root,
      ) as unknown[]
      const moved = movedList(read, op.at[op.at.length - 1].id, op.after)
      if (!moved) return NONE
      const list = writable(holder, writer, parentKeys) as unknown as unknown[]
      for (let i = 0; i < moved.length; i++) list[i] = moved[i]
      return DONE
    }
  }
}

/**
 * Applies `ops` in order to `target` **in place**, touching only the records named (so it works on
 * a copy-on-write candidate). Returns the operations that had no effect because their record or
 * parent is gone.
 */
export function applyOpsInto(spec: LiveSpec, target: object, ops: readonly LiveOp[]): LiveOp[] {
  const holder: Node = { root: target }
  const gone: LiveOp[] = []
  for (const op of ops) if (applyOne(spec, holder, IN_PLACE, op) === GONE) gone.push(op)
  return gone
}

/**
 * `document` with `ops` applied, sharing every unchanged object; each collection is copied at most
 * once per call, however many operations touch it.
 */
export function applyBatch<D extends object>(
  spec: LiveSpec,
  document: D,
  ops: readonly LiveOp[],
): D {
  const holder: Node = { root: document }
  const writer = copying()
  for (const op of ops) applyOne(spec, holder, writer, op)
  return holder.root as D
}

/**
 * `rebaseChange` in place (Undo and Redo of one's own step in replay mode, LD4): the change from
 * `from` to `to` applied to `target`, each field set only while `target` still holds `from`'s value
 * there, a record inserted only when it is gone, removed when it is still there. Returns the
 * operations that changed something.
 */
export function applyChangeInto(
  spec: LiveSpec,
  target: object,
  from: object,
  to: object,
): LiveOp[] {
  const holder: Node = { root: target }
  const applied: LiveOp[] = []
  for (const op of diffDocuments(spec, from, to)) {
    if (op.op === 'set') {
      const now = recordAt(spec, target, op.at)
      const was = recordAt(spec, from, op.at)
      if (!now || !jsonEqual(readField(now, op.field), readField(was, op.field))) continue
    }
    if (applyOne(spec, holder, IN_PLACE, op) === DONE) applied.push(op)
  }
  return applied
}

/**
 * The ids of the records `ops` set fields of or remove whose value there differs between `from` and
 * `to`: a field's value (the same object, or written alike), or the whole record gone or changed.
 * A session's Finish worked out from `from` (`ReplayEngine.changedSince`).
 */
export function changedSince(
  spec: LiveSpec,
  ops: readonly LiveOp[],
  from: object,
  to: object,
): string[] {
  const changed = new Set<string>()
  for (const op of ops) {
    // A move changes a place, never a value.
    if (op.op === 'insert' || op.op === 'move' || (op.op === 'remove' && !op.at.length)) continue
    // A field of the document itself is told by its name.
    const id = op.at.length ? op.at[op.at.length - 1].id : op.op === 'set' ? op.field[0] : ''
    if (changed.has(id)) continue
    const was = recordAt(spec, from, op.at)
    const now = recordAt(spec, to, op.at)
    if (was === now) continue
    if (!was || !now) {
      // A record the edit made in the session is not one somebody else could change.
      if (was || op.op === 'remove') changed.add(id)
      continue
    }
    if (op.op === 'remove') {
      if (!jsonEqual(was, now)) changed.add(id)
      continue
    }
    const before = readField(was, op.field),
      after = readField(now, op.field)
    if (before !== after && !jsonEqual(before, after)) changed.add(id)
  }
  return [...changed]
}

/** What a history in replay mode is handed with its kind (`ReplayHistory.setReplayKind`). */
export const REPLAY_ENGINE: ReplayEngine = {
  diff: diffDocuments,
  change: applyChangeInto,
  changedSince,
}
