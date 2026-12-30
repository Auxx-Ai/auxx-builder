/**
 * What an edit read, and whether somebody else changed it meanwhile (Risk 2). Generic: records are
 * told by their path, references by their ids; a kind says which strings are ids of its records
 * (`isId`).
 *
 * **The rule** ("the engine refuses any edit whose starting point somebody else changed", keeping
 * the LD2 table). An edit **read**:
 * - the records its own change (`intent`) sets fields of, removes or adds;
 * - the records **named** by what it wrote: every id in the records it added and in the values it
 *   set (a door's wall, a new wall's junctions, a tag's element and view);
 * - the records only its consequences changed (its `ops` beyond the intent): counted, but never a
 *   conflict by themselves, since the tab works them out again on replay through the reconcilers.
 *
 * It is refused (`conflictsWith`) when the other tabs' operations since the document it was made on
 * changed a record it read **in a way that matters**:
 * 1. a record it both changed and named (it attached something to it, as a pipe to a fitting whose
 *    connections it set): any change of that record's fields;
 * 2. a record it only named, **re-linked** to or away from another record the edit named or
 *    changed: a field of it now names, or no longer names, such a record (a wall whose junction
 *    list dropped the junction the edit's new wall ends at). The edit tied those records together
 *    as they were; they are no longer tied so. A change that leaves its links to the edit's records
 *    as they were does not matter, whether a plain value (a wall's position, height or top, a
 *    view's scale) or a link elsewhere (its type, its level): what the edit added follows it (the
 *    door lands in the wall where it now is, LD2's example), and validation judges the rest.
 *
 * And it is kept where LD2 says so:
 * - a record it only set fields of (not named): different fields are both kept, the same field the
 *   later one wins (two moves of one wall merge);
 * - top-level fields of the document: the same;
 * - a record somebody else removed: not a conflict here; the kind's `gone` and `dependents` rules
 *   and validation decide (the door is dropped with a notice; a delete takes new dependents);
 * - a record somebody else added: nothing the edit can have read;
 * - a record somebody else moved (`move`, a positional collection): only its place changed, which
 *   no edit reads; a move reads only the moved record's place, so a move and a change of the same
 *   record's fields both stand, and of two moves of one record the later wins.
 *
 * What the rule cannot see: a command that read a record and wrote neither it nor its id (a trim
 * to another wall writes only its own wall's end). The kind guards such commands itself (the
 * design's wall rule).
 */
import { recordAt } from '../apply'
import { type LiveOp, type LiveSpec, readField, type RecordPath } from '../ops'

/** A record's path as one string; the document itself is `''`. */
export const pathKey = (at: RecordPath): string =>
  at.map((step) => `${step.c}\u0000${step.id}`).join('\u0001')

/** The id of the record a key names (its last step); `''` for the document. */
const idOfKey = (key: string): string => key.slice(key.lastIndexOf('\u0000') + 1)

/** A field path as one string. */
const fieldKey = (field: readonly string[]): string => field.join('\u0000')

/** Whether two field paths overlap: one is the other or lies inside it. */
const overlaps = (a: string, b: string): boolean =>
  a === b || a.startsWith(`${b}\u0000`) || b.startsWith(`${a}\u0000`)

/**
 * What a `move` writes: the record's place, as a field of its own that no saved field can be (so a
 * move and a `set` of the same record never overlap, and two moves of one record do).
 */
export const PLACE_FIELD = '\u0001place'

/** What a list of operations wrote, record by record. */
export interface Footprint {
  /** Records whose fields were set, with the fields (`fieldKey`); the document's under `''`. */
  readonly set: ReadonlyMap<string, ReadonlySet<string>>
  readonly removed: ReadonlySet<string>
  readonly inserted: ReadonlySet<string>
}

export function footprint(ops: readonly LiveOp[]): Footprint {
  const set = new Map<string, Set<string>>()
  const removed = new Set<string>()
  const inserted = new Set<string>()
  for (const op of ops) {
    if (op.op === 'insert') {
      inserted.add(pathKey([...op.at, { c: op.collection, id: String(op.record.id) }]))
      continue
    }
    const key = pathKey(op.at)
    if (op.op === 'remove') {
      removed.add(key)
      continue
    }
    let fields = set.get(key)
    if (!fields) set.set(key, (fields = new Set()))
    fields.add(op.op === 'move' ? PLACE_FIELD : fieldKey(op.field))
  }
  return { set, removed, inserted }
}

/** Every string and object key in `value`, at any depth. */
function collectStrings(value: unknown, into: Set<string>): void {
  if (typeof value === 'string') {
    into.add(value)
    return
  }
  if (value === null || typeof value !== 'object') return
  if (Array.isArray(value)) {
    for (const item of value) collectStrings(item, into)
    return
  }
  for (const key of Object.keys(value)) {
    into.add(key)
    collectStrings((value as Record<string, unknown>)[key], into)
  }
}

/** What an edit read (the module comment). */
export interface EditReads {
  readonly own: Footprint
  /**
   * Strings in what the edit wrote (the records it added, the values it set): the ids of the
   * records it named among them. Not narrowed to ids: a test asks for one record's id at a time.
   */
  readonly named: ReadonlySet<string>
  /** Records only the consequences changed (`ops` beyond the intent). */
  readonly derived: ReadonlySet<string>
}

export function editReads(intent: readonly LiveOp[], ops?: readonly LiveOp[]): EditReads {
  const own = footprint(intent)
  const named = new Set<string>()
  for (const op of intent)
    if (op.op === 'insert') collectStrings(op.record, named)
    else if (op.op === 'set') collectStrings(op.value, named)
  const derived = new Set<string>()
  if (ops) {
    const result = footprint(ops)
    for (const key of [...result.set.keys(), ...result.removed, ...result.inserted])
      if (!own.set.has(key) && !own.removed.has(key) && !own.inserted.has(key)) derived.add(key)
  }
  return { own, named, derived }
}

/** The ids of records (`isId`) `value` names, at any depth. */
function idsIn(value: unknown, isId: (value: string) => boolean): Set<string> {
  const strings = new Set<string>()
  collectStrings(value, strings)
  for (const string of strings) if (!isId(string)) strings.delete(string)
  return strings
}

/** One conflict: the record (`pathKey`) and its id. */
export interface ReadConflict {
  key: string
  id: string
}

/**
 * The records the edit read (`reads`) that `remote` changed in a way that matters (the module
 * comment), in the order of `remote`; empty when the edit can be replayed. `madeOn`: the document the
 * edit was made on, where a field's value before the other change is read; `isId`: whether a string
 * is the id of a record of the document.
 */
export function conflictsWith(
  reads: EditReads,
  remote: readonly LiveOp[],
  options: { spec: LiveSpec; madeOn: object; isId: (value: string) => boolean },
): ReadConflict[] {
  const { own, named } = reads
  const found = new Map<string, ReadConflict>()
  const changedIds = new Set([...own.set.keys(), ...own.removed].map(idOfKey))
  for (const op of remote) {
    if (op.op !== 'set' || op.at.length === 0) continue
    const key = pathKey(op.at)
    if (found.has(key) || own.removed.has(key) || own.inserted.has(key)) continue
    const id = idOfKey(key)
    if (!named.has(id)) continue
    // 1. Attached to: the edit changed it and named it.
    if (own.set.has(key)) {
      found.set(key, { key, id })
      continue
    }
    // 2. Only named: re-linked to or away from a record the edit named or changed.
    const before = recordAt(options.spec, options.madeOn, op.at)
    const was = idsIn(before === undefined ? undefined : readField(before, op.field), options.isId)
    const now = idsIn(op.value, options.isId)
    for (const linked of [...was, ...now])
      if (
        was.has(linked) !== now.has(linked) &&
        linked !== id &&
        (named.has(linked) || changedIds.has(linked))
      ) {
        found.set(key, { key, id })
        break
      }
  }
  return [...found.values()]
}

/**
 * Whether `later`, one's own edit made on top of `earlier`, was **built on** it, so that it cannot
 * stand once `earlier` was dropped (LD2: "an edit built on one's own earlier edit that was dropped:
 * dropped too"): it sets a field `earlier` set (or one inside it, or around it), changes or removes
 * a record `earlier` added or removed, names a record `earlier` added or removed, or changed a record
 * it attached to that `earlier` changed. Two changes of different fields of one record stand alone.
 * Returns the ids of the records concerned; empty when it stands alone.
 */
export function builtOn(later: EditReads, earlier: Footprint): string[] {
  const hits = new Set<string>()
  const { own, named } = later
  const madeOrUnmade = [...earlier.inserted, ...earlier.removed]
  for (const key of madeOrUnmade) {
    if (own.set.has(key) || own.removed.has(key) || named.has(idOfKey(key))) hits.add(key)
  }
  for (const [key, fields] of earlier.set) {
    const mine = own.set.get(key)
    if (!mine) continue
    if (key !== '' && named.has(idOfKey(key))) {
      hits.add(key)
      continue
    }
    for (const field of mine)
      for (const theirs of fields)
        if (overlaps(field, theirs)) {
          hits.add(key === '' ? field.split('\u0000')[0] : key)
          break
        }
  }
  return [...hits].map((key) => (key.includes('\u0000') ? idOfKey(key) : key))
}

/**
 * A guarded edit (a session's Finish, worked out from the session's start): the ids of the records
 * where `theirs` set a field `mine` sets (or one inside or around it) or removed a record `mine`
 * sets or removes. Such an edit does not simply win as the later one: the person is asked.
 */
export function overwrites(mine: Footprint, theirs: Footprint): string[] {
  const hits = new Set<string>()
  for (const key of theirs.removed)
    if (key !== '' && (mine.set.has(key) || mine.removed.has(key))) hits.add(idOfKey(key))
  for (const [key, fields] of theirs.set) {
    const own = mine.set.get(key)
    if (!own || key === '') continue
    if ([...own].some((field) => [...fields].some((other) => overlaps(field, other))))
      hits.add(idOfKey(key))
  }
  return [...hits]
}

/** The people (`userId`) whose batches changed the record of `id`, in the room's order. */
export function changedBy(
  batches: readonly { userId: string; ops: readonly LiveOp[] }[] | undefined,
  ids: readonly string[],
): string[] {
  if (!batches || !ids.length) return []
  const wanted = new Set(ids)
  const people: string[] = []
  for (const batch of batches)
    if (
      !people.includes(batch.userId) &&
      batch.ops.some((op) =>
        op.op === 'insert' ? wanted.has(String(op.record.id)) : wanted.has(op.at.at(-1)?.id ?? ''),
      )
    )
      people.push(batch.userId)
  return people
}
