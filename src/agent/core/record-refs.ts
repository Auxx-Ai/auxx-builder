/**
 * The matching rule of the agent's record references, for every document kind: a record named by
 * its id, its name (case and repeated spaces aside), its path where it has one ("Decks › PT", `>`
 * or `/` also between names), or a unique id prefix of 8 characters or more. Several matches are
 * answered as the candidates, never guessed. The PDF's conditions, folders and families
 * (`src/pdf/agent/condition-refs.ts`), the Estimator's PDF conditions
 * (`src/estimator/agent/link-tools.ts`), category sets and values (`./category-refs.ts`) resolve
 * through it, and pages (`src/pdf/agent/page-resolver.ts`) and the edit tools' id prefixes
 * (`src/pdf/agent/id-prefix.ts`) take its prefix length and step.
 */

/** A record a reference can name (a category value without a record has no id: by name only). */
export interface NamedRecord {
  id?: string
  name: string
}

/** The fewest characters an id prefix needs (as `TB-4`'s), for every record type. */
export const MIN_REF_PREFIX_LENGTH = 8

/**
 * The records of `list` whose id starts with `ref` (trimmed, case aside), when `ref` has
 * `MIN_REF_PREFIX_LENGTH` characters or more; else none. The prefix step of every resolver.
 */
export function recordsByIdPrefix<T extends { id?: string }>(list: readonly T[], ref: string): T[] {
  const prefix = ref.trim().toLowerCase()
  if (prefix.length < MIN_REF_PREFIX_LENGTH) return []
  return list.filter((item) => item.id?.toLowerCase().startsWith(prefix))
}
/** The most candidates an ambiguous reference's refusal lists. */
export const MAX_REF_CANDIDATES = 5

/** A match: the record, the records an ambiguous reference names (and how), or null for none. */
export type RecordRefMatch<T> =
  | { item: T }
  | { ambiguous: readonly T[]; how: 'are named' | 'have ids starting with' }
  | null

/** A name as compared: trimmed, spaces collapsed, case aside. */
export const refNameKey = (text: string): string => text.trim().replace(/\s+/g, ' ').toLowerCase()

/** A path as compared: its names (`refNameKey`) joined by ` › `, `>` and `/` read as `›`. */
export const refPathKey = (text: string): string =>
  text
    .split(/\s*(?:›|>|\/)\s*/)
    .map(refNameKey)
    .filter(Boolean)
    .join(' › ')

const looksLikePath = (text: string): boolean => /[›>/]/.test(text)

/**
 * The record of `list` that `ref` names: its id; else its name, or its path (`path`; first with
 * `pathFirst`, as folders are named); else a unique id prefix. `narrow` picks among several records
 * of one name or path (the right kind, a family first) and may leave several. A `$name`
 * (`apply_batch`'s reference) and a blank reference match nothing.
 */
export function matchRecordRef<T extends NamedRecord>(
  list: readonly T[],
  ref: string,
  options: {
    path?: (item: T) => string
    pathFirst?: boolean
    narrow?: (matches: readonly T[]) => readonly T[]
  } = {},
): RecordRefMatch<T> {
  const exact = list.find((item) => item.id !== undefined && item.id === ref)
  if (exact) return { item: exact }
  const wanted = refNameKey(ref)
  if (!wanted || wanted.startsWith('$')) return null
  const { path } = options
  const byName = () => list.filter((item) => refNameKey(item.name) === wanted)
  const byPath = () => {
    if (!path) return []
    const key = refPathKey(ref)
    return list.filter((item) => refPathKey(path(item)) === key)
  }
  let matches: readonly T[] = options.pathFirst ? byPath() : byName()
  if (!matches.length && (options.pathFirst || looksLikePath(ref)))
    matches = options.pathFirst ? byName() : byPath()
  let how: 'are named' | 'have ids starting with' = 'are named'
  if (!matches.length) {
    matches = recordsByIdPrefix(list, ref)
    how = 'have ids starting with'
  }
  // A shared name may be narrowed (the right kind, a family first); a shared prefix never is.
  if (matches.length > 1 && options.narrow && how === 'are named') matches = options.narrow(matches)
  if (!matches.length) return null
  return matches.length === 1 ? { item: matches[0] } : { ambiguous: matches, how }
}

/**
 * The candidates of an ambiguous reference as a refusal lists them: `a, b and 3 more`, at most
 * `max` of `items` each as `describe` writes it.
 */
export function listCandidates<T>(
  items: readonly T[],
  describe: (item: T) => string,
  max = MAX_REF_CANDIDATES,
): string {
  const listed = items.slice(0, max).map(describe)
  const more = items.length - listed.length
  return `${listed.join(', ')}${more > 0 ? ` and ${more} more` : ''}`
}

/** What an id prefix's text looks like: hex digits and dashes, a hex digit first. */
export const ID_PREFIX_SHAPE = /^[0-9a-f][0-9a-f-]*$/i

/**
 * The refusal of an ambiguous reference: `3 conditions are named "Slab": <candidates>. <how>`,
 * at most `MAX_REF_CANDIDATES` candidates listed, each as `describe` writes it.
 */
export function ambiguousRefRefusal<T>(
  what: string,
  ref: string,
  match: { ambiguous: readonly T[]; how: string },
  describe: (item: T) => string,
  next: string,
): string {
  return `${match.ambiguous.length} ${what} ${match.how} "${ref.trim()}": ${listCandidates(match.ambiguous, describe)}. ${next}`
}

/** A name as the simple resolvers compare it: trimmed, case aside (`refNameKey` also collapses spaces). */
export const textKey = (text: string): string => text.trim().toLowerCase()

/** Whether two names are the same by `textKey`. */
export const sameText = (a: string, b: string): boolean => textKey(a) === textKey(b)
