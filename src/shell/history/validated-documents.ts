/**
 * The documents a `DocumentHistory` holds, frozen and shared (`shared`), and what it knows of those
 * already validated (split from `document-history.ts`): committed and freshly opened documents a
 * `validate` passed, candidates an edit vouches for, and the candidate a draft's finished document
 * came from. Only the history reads the maps; callers use the functions `document-history.ts`
 * exports.
 */

import { bru } from '../../config/bru-profile'

let frozenCount = 0
function deepFreeze(value: unknown): void {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return
  Object.freeze(value)
  frozenCount++
  for (const child of Object.values(value)) deepFreeze(child)
}
/**
 * A preview's candidate and a committed document are the history's own objects, not copies, and
 * the undo steps share them; nothing may write to them. They are frozen, so a consumer that does
 * fails at that line, and memos may key on their objects (`contentDigest`): a frozen record never
 * changes. Freezing walks only what is not frozen yet: an edit's candidate holds the committed
 * document's objects wherever it did not change them (`adoptUnchanged`).
 */
export function shared<T>(value: T): T {
  const before = frozenCount
  deepFreeze(value)
  if (frozenCount > before) bru?.add('ela5.freeze.shared', frozenCount - before)
  return value
}

/**
 * Committed documents (frozen) and the `validate` of their kind that passed them, so the session
 * that saves one does not validate it again (`validatedWith`; about 13 ms per commit on a large
 * design). A committed document is the validated candidate with a new `revisionId` (a fresh
 * `kind.newId()`) and, as `parentRevisionId`, the candidate's own validated `revisionId`.
 */
export const committedValid = new WeakMap<object, unknown>()

/**
 * Whether `document` is a history's committed document that `validate` passed: deep frozen, so
 * it cannot have changed since. Any other document, a copy of one included, needs validating.
 */
export function validatedWith(document: unknown, validate: unknown): boolean {
  return (
    typeof document === 'object' &&
    document !== null &&
    Object.isFrozen(document) &&
    committedValid.get(document) === validate
  )
}

/**
 * Freshly opened documents and the `validate` that just passed them (`markValidated`), so the
 * history that adopts one does not validate it again (about 5 s on a large design). Not frozen
 * yet: the mark stands on the promise that an opened document is not changed in place before a
 * history adopts it (a changed one is a new object, as every edit makes), and an adopting history
 * takes it once.
 */
export const openedValid = new WeakMap<object, unknown>()

/**
 * Records that `validate` has just passed `document` as a whole (parse on open), so a history
 * built on that very object with the same `validate` skips validating it again.
 */
export function markValidated(document: object, validate: unknown): void {
  openedValid.set(document, validate)
}

/**
 * Candidates an edit vouches for (`vouchValidated`): the document `validate` passed elsewhere (in a
 * worker) that the candidate's content is meant to be, kept as a copy nobody changes, and the
 * revision of the committed document the history's reconcilers already ran against, if they did.
 */
const vouched = new WeakMap<
  object,
  { reference: unknown; validate: unknown; reconciledAgainst: string | undefined }
>()

/**
 * Called inside an edit's mutation: `candidate`'s content is meant to be `reference`'s, a document
 * `validate` passed in full elsewhere (the Revit import's `rvt.apply` worker; 2.5 s on the main
 * thread for a large project). `reference` must be a copy that nothing changes from then on (not
 * shared with `candidate`). When the edit is done (commands and reconcilers included) the history
 * skips validating the candidate only if it holds exactly `reference`'s data
 * (`samePlainData`); anything else, or a value that is not plain data, is validated as always.
 *
 * `reconciledAgainst`: the revision of the committed document that the history's own reconcilers
 * (the design's `DESIGN_RECONCILERS`, in order, no session scope) already ran against to make
 * `reference`, so running them again changes nothing. When the history's current document is that
 * revision, the edit releases no constraint, no session scope is open, and the candidate holds
 * exactly `reference`'s data right after the edit (before the reconcilers), the history skips the
 * reconcilers as well as validation (0.76 s on a large import). Otherwise the reconcilers run, and
 * validation is skipped only by the rule above.
 */
export function vouchValidated(
  candidate: object,
  reference: object,
  validate: unknown,
  reconciledAgainst?: string,
): void {
  vouched.set(candidate, { reference, validate, reconciledAgainst })
}

/**
 * Whether `a` and `b` hold exactly the same plain data: the same own keys in the same order,
 * arrays of the same length, and `Object.is` leaves (so `undefined`, `-0` and `NaN` count). A
 * value that is not a plain object or array (a class, a `Map`, a function) compares unequal, so
 * "same" is never wrong. Exported for its test.
 */
export function samePlainData(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  const proto = Object.getPrototypeOf(a)
  if (proto !== Object.getPrototypeOf(b)) return false
  if (proto === Array.prototype) {
    const left = a as unknown[],
      right = b as unknown[]
    if (left.length !== right.length) return false
    for (let i = 0; i < left.length; i++) {
      if (i in left !== i in right) return false
      if (!samePlainData(left[i], right[i])) return false
    }
    return Object.keys(left).length === Object.keys(right).length
  }
  if (proto !== Object.prototype && proto !== null) return false
  const left = a as Record<string, unknown>,
    right = b as Record<string, unknown>
  const keys = Object.keys(left),
    others = Object.keys(right)
  if (keys.length !== others.length) return false
  for (let i = 0; i < keys.length; i++) {
    if (keys[i] !== others[i]) return false
    if (!samePlainData(left[keys[i]], right[keys[i]])) return false
  }
  return true
}

/**
 * Whether `document` holds exactly what the reference vouched for `candidate` (the edit's own
 * candidate: `document` itself, or a draft's finished document) held when `validate` passed it.
 */
export function validatedElsewhere(
  candidate: object,
  validate: unknown,
  document: object = candidate,
): boolean {
  const entry = vouched.get(candidate)
  if (!entry) return false
  vouched.delete(candidate)
  return entry.validate === validate && samePlainData(document, entry.reference)
}

/**
 * Whether the edit just done may skip its reconcilers and validation (`vouchValidated`'s
 * `reconciledAgainst`): `candidate` vouched for a reference reconciled against `revisionId` (the
 * history's current revision) and validated by `validate`, and holds exactly its data now. When it
 * does, the vouch is used up; when not, it stays for `validatedElsewhere` after the reconcilers.
 */
export function reconciledElsewhere(
  candidate: object,
  validate: unknown,
  revisionId: string,
): boolean {
  const entry = vouched.get(candidate)
  if (
    !entry ||
    entry.reconciledAgainst === undefined ||
    entry.reconciledAgainst !== revisionId ||
    entry.validate !== validate ||
    !samePlainData(candidate, entry.reference)
  )
    return false
  vouched.delete(candidate)
  return true
}

/** The draft candidate an edit changed, by the document its draft finished as (`runDraft`). */
export const editedCandidates = new WeakMap<object, object>()

/**
 * The object the edit that made `document` changed: the draft's candidate when `document` is what a
 * `HistoryDraft` finished as, otherwise `document` itself (the clone path's candidate is the
 * document). A note an edit keeps on its candidate (a WeakMap keyed by it) is found through it.
 */
export function editedCandidateOf<T extends object>(document: T): T {
  return (editedCandidates.get(document) as T | undefined) ?? document
}

/**
 * A `structuredClone` met a value it cannot copy (a draft's proxy, `HistoryDraft`): the
 * `DataCloneError` itself, or an error that carries its message on (a command that catches the
 * error and throws its message again). Engines word it "could not be cloned" or "can not be cloned".
 */
export const isDataCloneError = (error: unknown): boolean => {
  if (typeof error !== 'object' || error === null) return false
  if ((error as { name?: unknown }).name === 'DataCloneError') return true
  const message = (error as { message?: unknown }).message
  return typeof message === 'string' && /\b(?:could|can) ?not be cloned\b/i.test(message)
}

/**
 * Carries `from`'s mark to `copy`, a fresh unchanged clone of it (an open that hands out a copy of
 * the parsed document): a copy of a document `validate` passed, made before any change, passes too.
 */
export function carryValidated(from: unknown, copy: object, validate: unknown): void {
  if (
    typeof from === 'object' &&
    from !== null &&
    (validatedWith(from, validate) || openedValid.get(from) === validate)
  )
    openedValid.set(copy, validate)
}
