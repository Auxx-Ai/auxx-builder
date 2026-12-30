/**
 * How one record collection was derived from another, remembered by identity: which ids a step
 * replaced, so indexes, history and storage need not compare whole collections. Apart from
 * `change-set.ts` because Auxx PDF loads it and may not load the design model.
 */

/** What one step did to a collection (`CollectionChanges` in `change-set.ts`). */
interface StepIds {
  readonly added: readonly string[]
  readonly changed: readonly string[]
  readonly removed: readonly string[]
}

/** Where a record collection object came from: the collection it was derived from, and the ids. */
interface CollectionStep {
  base: WeakRef<object>
  ids: readonly string[]
  /** Present only when the history draft proved that membership and key order did not change. */
  stableSize?: number
}
const derivedCollections = new WeakMap<object, CollectionStep>()
const MAX_COLLECTION_STEPS = 16

/**
 * Notes that each collection of `candidate` other than `base`'s own object was derived from the
 * base's by `changes` (its unchanged records are the base's), so an index kept per collection rolls
 * between the two by the listed ids (`collectionChangesBetween`) instead of comparing them whole.
 */
export function noteDerivedCollections(
  base: { readonly records: object },
  candidate: { readonly records: object },
  changes: {
    readonly full: boolean
    readonly fields?: readonly string[]
    readonly records: Readonly<Record<string, StepIds | undefined>>
  },
): void {
  if (changes.full || base.records === candidate.records) return
  const before = base.records as unknown as Record<string, object | undefined>
  const after = candidate.records as unknown as Record<string, object | undefined>
  for (const [collection, c] of Object.entries(changes.records)) {
    if (!c) continue
    const was = before[collection],
      now = after[collection]
    if (!was || !now || was === now) continue
    const known = derivedCollections.get(now)
    if (known?.stableSize !== undefined && known.base.deref() === was) continue
    derivedCollections.set(now, {
      base: new WeakRef(was),
      ids: [...c.added, ...c.changed, ...c.removed],
    })
  }
}

/**
 * Only the draft's record replacement path can prove the same key order. A change set
 * alone cannot distinguish it from a delete and reinsert or a wholesale reorder.
 */
export function noteRecordReplacements(
  base: object,
  next: object,
  ids: readonly string[],
  size: number,
) {
  derivedCollections.set(next, { base: new WeakRef(base), ids, stableSize: size })
}

/**
 * Exact identity candidates for history equality and storage, only across steps which
 * kept the same keys in the same order. No answer means compare the full collection.
 */
export function recordReplacementsBetween(from: object, to: object) {
  const size = derivedCollections.get(to)?.stableSize ?? derivedCollections.get(from)?.stableSize
  if (size === undefined) return null
  const ids = differences(from, to, true)
  return ids && { ids, size }
}

/**
 * The ids that may differ between two collection objects connected by `noteDerivedCollections`
 * (either way, through their nearest common ancestor within a few steps); null when unknown.
 */
export function collectionChangesBetween(from: object, to: object): ReadonlySet<string> | null {
  return differences(from, to, false)
}

function differences(from: object, to: object, stableOnly: boolean): ReadonlySet<string> | null {
  if (from === to) return new Set()
  const forward = derivedCollections.get(to)
  if (forward?.base.deref() === from && (!stableOnly || forward.stableSize !== undefined))
    return new Set(forward.ids)
  const reverse = derivedCollections.get(from)
  if (reverse?.base.deref() === to && (!stableOnly || reverse.stableSize !== undefined))
    return new Set(reverse.ids)
  const chainOf = (start: object) => {
    const chain: { collection: object; ids?: readonly string[] }[] = [{ collection: start }]
    for (let i = 0; i < MAX_COLLECTION_STEPS; i++) {
      const step = derivedCollections.get(chain[chain.length - 1]!.collection)
      if (!step || (stableOnly && step.stableSize === undefined)) break
      const base = step.base.deref()
      if (!base) break
      chain[chain.length - 1]!.ids = step.ids
      chain.push({ collection: base })
    }
    return chain
  }
  const a = chainOf(from)
  const at = new Map(a.map((link, index) => [link.collection, index]))
  const b = chainOf(to)
  const meet = b.findIndex((link) => at.has(link.collection))
  if (meet < 0) return null
  const ids = new Set<string>()
  for (let i = 0; i < at.get(b[meet]!.collection)!; i++) for (const id of a[i]!.ids!) ids.add(id)
  for (let i = 0; i < meet; i++) for (const id of b[i]!.ids!) ids.add(id)
  return ids
}
