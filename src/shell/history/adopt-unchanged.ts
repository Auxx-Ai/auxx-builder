/**
 * Comparing and sharing plain data between two documents of a history (split from
 * `document-history.ts`, which re-exports `sameJson` and `adoptUnchanged`): whether two values write
 * the same JSON, and putting the base's own objects into a candidate wherever they do.
 */
import type { HistoryDocument } from './history-steps'

export const content = (d: HistoryDocument): string =>
  JSON.stringify({ ...d, revisionId: '', parentRevisionId: null })
/**
 * Whether `JSON.stringify` writes two values the same, without writing them: same keys in the same
 * order (those it omits left out), same elements, non-finite numbers as null. Stops at the first
 * difference. Undefined for a value that is not plain data (it may write itself through `toJSON`,
 * or not at all), which the caller stringifies. Exported for its test.
 */
export function sameJson(a: unknown, b: unknown): boolean | undefined {
  // One object writes the same JSON twice (documents share unchanged records, `adoptUnchanged`).
  if (a === b && typeof a === 'object' && a !== null && plainJson(a) !== undefined) return true
  const left = plainJson(a),
    right = plainJson(b)
  if (left === undefined || right === undefined) return undefined
  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null)
    return left === right
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false
    for (let i = 0; i < left.length; i++) {
      // An array writes null for what an object leaves out.
      const same = sameJson(written(left[i]) ? left[i] : null, written(right[i]) ? right[i] : null)
      if (same !== true) return same
    }
    return true
  }
  const leftRecord = left as Record<string, unknown>,
    rightRecord = right as Record<string, unknown>
  const keys = Object.keys(leftRecord).filter((key) => written(leftRecord[key])),
    others = Object.keys(rightRecord).filter((key) => written(rightRecord[key]))
  if (keys.length !== others.length) return false
  for (let i = 0; i < keys.length; i++) {
    if (keys[i] !== others[i]) return false
    const same = sameJson(leftRecord[keys[i]], rightRecord[keys[i]])
    if (same !== true) return same
  }
  return true
}
/** The value as JSON holds it (a non-finite number is null), or undefined when it is not plain data. */
function plainJson(value: unknown): string | number | boolean | object | null | undefined {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'object' || 'toJSON' in value) return undefined
  if (Array.isArray(value)) return value
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null ? value : undefined
}
/** A property value `JSON.stringify` writes. */
const written = (value: unknown): boolean =>
  value !== undefined && typeof value !== 'function' && typeof value !== 'symbol'
/**
 * Puts `base`'s own objects into `candidate` wherever the two write the same JSON, so a document
 * after an edit holds the very records (and collections, and nested values) the edit did not
 * change: memos keyed by an object (`contentDigest`, `documentGeneration`, element geometry) stay
 * warm for everything but what changed. Returns `base` when the two write the same JSON
 * throughout, otherwise `candidate`, changed in place (never a frozen part of it). Only plain data
 * is shared; anything else stays the candidate's. Exported for its test.
 */
export function adoptUnchanged(base: unknown, candidate: unknown): unknown {
  const walk = newWalk(false)
  const result = adopt(base, candidate, walk)
  // The same throughout: `adopt` leaves putting a same value in place to its parent, so the
  // candidate's own children are put in place here.
  if (result === base && base !== candidate) adoptChildren(base, candidate, walk)
  return result
}
/**
 * What `adopt` saw on its walk. `opaque`: a value that is not plain data, so "not the same" may be
 * wrong (`sameContent` decides). `loose`: a base object was put in place of a candidate value
 * where either holds a value JSON writes the same as another (a property or element JSON leaves
 * out or writes as null, a non-finite number, `-0`, an object without a prototype), so what a
 * validator reads there may have changed; `pending`: such a value in the subtree being walked.
 * `log`: when set, every place a base object was put into the candidate, to put the candidate's
 * own back (`revertAdoption`).
 */
export interface AdoptWalk {
  opaque: boolean
  loose: boolean
  pending: boolean
  log:
    | { at: Record<string | number, unknown>; key: string | number; was: unknown; own: boolean }[]
    | null
}
export const newWalk = (log: boolean): AdoptWalk => ({
  opaque: false,
  loose: false,
  pending: false,
  log: log ? [] : null,
})
/** The keys of `record` whose values JSON writes: `Object.keys` itself when that is all of them. */
function writtenKeys(record: Record<string, unknown>, walk: AdoptWalk): string[] {
  const keys = Object.keys(record)
  for (let i = 0; i < keys.length; i++)
    if (!written(record[keys[i]])) {
      walk.pending = true
      return keys.filter((key) => written(record[key]))
    }
  return keys
}
/** A number JSON writes as another one: non-finite (null) or `-0` (0). */
const looseNumber = (value: unknown): boolean =>
  typeof value === 'number' && (!Number.isFinite(value) || Object.is(value, -0))
/** `adoptChild`'s answers: the two differ; they write the same; the same, through loose values. */
const DIFFERENT = 0,
  SAME = 1,
  SAME_LOOSE = 2
/**
 * `adopt` of one child, `before` the base's and `compared` the candidate's, in a scope of its own
 * for `AdoptWalk.pending` (`loose`: the child itself is a value JSON writes as another).
 */
function adoptChild(before: unknown, compared: unknown, walk: AdoptWalk, loose: boolean): number {
  // The common leaf: the same string, boolean or finite nonzero number on both sides.
  if (
    compared === before &&
    (typeof compared === 'string' ||
      typeof compared === 'boolean' ||
      (typeof compared === 'number' && compared !== 0 && Number.isFinite(compared)))
  )
    return SAME
  const outer = walk.pending
  walk.pending = loose
  const same = Object.is(adopt(before, compared, walk), before)
  const pending = walk.pending
  walk.pending ||= outer
  return !same ? DIFFERENT : pending ? SAME_LOOSE : SAME
}
/** Puts `adopted`, a base value that writes as `at[key]`, in its place (objects only). */
function put(
  at: Record<string | number, unknown>,
  key: string | number,
  adopted: unknown,
  loose: boolean,
  walk: AdoptWalk,
): void {
  const item = at[key]
  if (typeof adopted !== 'object' || adopted === item) return
  if (loose) walk.loose = true
  walk.log?.push({ at, key, was: item, own: Object.hasOwn(at, key) })
  at[key] = adopted
}
/** Puts each of `base`'s children in `candidate`'s place: the two write the same throughout. */
function adoptChildren(base: unknown, candidate: unknown, walk: AdoptWalk): void {
  if (typeof candidate !== 'object' || candidate === null || Object.isFrozen(candidate)) return
  const left = base as Record<string | number, unknown>,
    right = candidate as Record<string | number, unknown>
  const loose = walk.pending
  if (Array.isArray(candidate))
    for (let i = 0; i < candidate.length; i++)
      put(right, i, written(left[i]) ? left[i] : null, loose, walk)
  else for (const key of writtenKeys(right, walk)) put(right, key, left[key], loose, walk)
}
/**
 * `adoptUnchanged`'s walk. A value the same as the base's is left for its parent to put in place:
 * a changed parent puts it (`put`), a same one is itself left to its own parent, so only the roots
 * of what is the same are written.
 */
export function adopt(base: unknown, candidate: unknown, walk: AdoptWalk): unknown {
  if (base === candidate) return base
  const left = plainJson(base),
    right = plainJson(candidate)
  if (left === undefined || right === undefined) {
    walk.opaque = true
    return candidate
  }
  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null) {
    if (looseNumber(base) || looseNumber(candidate)) walk.pending = true
    return left === right ? base : candidate
  }
  const open = !Object.isFrozen(candidate)
  // Children the same as the base's while this value is still the same throughout (`held` of
  // them, `heldLoose` whether any through loose values): put in place once it turns out changed.
  let held = 0,
    heldLoose = false
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right)) return candidate
    const elements = right as unknown as Record<number, unknown>
    // An array writes null for what an object leaves out.
    const baseAt = (i: number) => (written(left[i]) ? left[i] : null)
    let same = left.length === right.length
    for (let i = 0; i < Math.min(left.length, right.length); i++) {
      const element = right[i]
      const loose = !written(element) || !written(left[i])
      const answer = adoptChild(baseAt(i), written(element) ? element : null, walk, loose)
      if (answer === DIFFERENT) {
        if (same && open)
          for (let j = 0; j < held; j++) put(elements, j, baseAt(j), heldLoose, walk)
        same = false
      } else if (same) {
        held++
        heldLoose ||= answer === SAME_LOOSE
      } else if (open) put(elements, i, baseAt(i), answer === SAME_LOOSE, walk)
    }
    return same ? base : candidate
  }
  if (Object.getPrototypeOf(right) === null || Object.getPrototypeOf(left) === null)
    walk.pending = true
  const leftRecord = left as Record<string, unknown>,
    rightRecord = right as Record<string, unknown>
  const keys = writtenKeys(leftRecord, walk),
    others = writtenKeys(rightRecord, walk)
  let same = keys.length === others.length
  const changed = () => {
    if (same && open)
      for (let j = 0; j < held; j++)
        put(rightRecord, others[j], leftRecord[others[j]], heldLoose, walk)
    same = false
  }
  for (let i = 0; i < others.length; i++) {
    const key = others[i]
    if (same && keys[i] !== key) changed()
    // While the keys match so far, `key` is one of the base's written keys.
    const before = leftRecord[key]
    if (!same && (!Object.hasOwn(leftRecord, key) || !written(before))) continue
    const answer = adoptChild(before, rightRecord[key], walk, false)
    if (answer === DIFFERENT) changed()
    else if (same) {
      held++
      heldLoose ||= answer === SAME_LOOSE
    } else if (open) put(rightRecord, key, before, answer === SAME_LOOSE, walk)
  }
  return same ? base : candidate
}
/** Undoes an `adopt` walk that kept its `log`: the candidate holds its own objects again. */
export function revertAdoption(walk: AdoptWalk): void {
  const log = walk.log ?? []
  for (let i = log.length - 1; i >= 0; i--) {
    const { at, key, was, own } = log[i]
    // An array's hole stays a hole.
    if (own) at[key] = was
    else delete at[key]
  }
}
/** Exactly `content(a) === content(b)`, which it falls back to. */
export const sameContent = (a: HistoryDocument, b: HistoryDocument): boolean =>
  sameJson(
    { ...a, revisionId: '', parentRevisionId: null },
    { ...b, revisionId: '', parentRevisionId: null },
  ) ?? content(a) === content(b)
