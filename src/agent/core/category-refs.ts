/**
 * Category set and category value references in agent tools (B1 of the agent tools follow-ups): one
 * rule for every tool that takes a category set (a PDF's zone set, an estimate's category set) or
 * one of its values, in the PDF app and the Estimator.
 *
 * A reference is, in this order: the exact id; the name (trimmed, case-insensitive); a unique id
 * prefix of `MIN_CATEGORY_REF_PREFIX_LENGTH` (8, as every record type's) characters or more. The
 * matching itself is `./record-refs.ts`' `matchRecordRef`, shared with conditions and folders. A reference that matches several
 * records is refused with the candidates (name and id); one that matches none is refused with the
 * names there are, or for a value answered as unknown so the tool can make it a new value.
 *
 * Field names (C1, AT2): `categorySetId` / `categorySetIds` for a set (never `setId`, which is a
 * project), `value` for a value (its id or name). The old names stay as aliases for one release
 * (`CATEGORY_SET_FIELD_ALIASES`, read by `withInputAliases`). Pure; imports only the shared rule.
 */
import { listCandidates, MIN_REF_PREFIX_LENGTH, matchRecordRef } from './record-refs'

/** The fewest characters an id prefix needs: the one length of every record type (`TB-4`'s 8). */
export const MIN_CATEGORY_REF_PREFIX_LENGTH = MIN_REF_PREFIX_LENGTH
/** The most candidates a refusal lists. */
export const MAX_CATEGORY_REF_CANDIDATES = 8

/** A set or value as the resolver reads it: an id (a value without a record has none) and a name. */
export interface CategoryRefRecord {
  readonly id?: string
  readonly name: string
}

/** What a reference finds: one record, several (ambiguous), or none. */
export type CategoryRefLookup<T> = { found: T } | { ambiguous: readonly T[] } | { missing: true }

/**
 * The record of `items` that `ref` names: the exact id, else the name (trimmed, spaces collapsed,
 * case-insensitive), else a unique id prefix of `MIN_CATEGORY_REF_PREFIX_LENGTH` characters or
 * more (`matchRecordRef`).
 */
export function lookupCategoryRef<T extends CategoryRefRecord>(
  items: readonly T[],
  ref: string,
): CategoryRefLookup<T> {
  const match = matchRecordRef(items, ref)
  if (!match) return { missing: true }
  return 'item' in match ? { found: match.item } : { ambiguous: match.ambiguous }
}

/** `items` listed for a refusal: `Name (id …)` each, at most `MAX_CATEGORY_REF_CANDIDATES`. */
function candidates(items: readonly CategoryRefRecord[]): string {
  return listCandidates(
    items,
    (item) => (item.id ? `${item.name} (id ${item.id})` : item.name),
    MAX_CATEGORY_REF_CANDIDATES,
  )
}

/** The refusal of `ref`, which names several of `items` (`noun`: "category sets", "values"). */
export function ambiguousCategoryRef(
  ref: string,
  items: readonly CategoryRefRecord[],
  noun: string,
): string {
  return `"${ref}" matches ${items.length} ${noun}: ${candidates(items)}. Give the full id or the exact name.`
}

/** The names of `items`, for a refusal ("A, B and C"), at most `MAX_CATEGORY_REF_CANDIDATES`. */
function namesOf(items: readonly CategoryRefRecord[]): string {
  return listCandidates(items, (item) => item.name, MAX_CATEGORY_REF_CANDIDATES)
}

/** What a refusal adds when nothing is there to name: the tool to make one, or how to list them. */
export interface CategoryRefHints {
  /** Said when there are no sets at all ("add one with manage_category_sets create_set"). */
  none?: string
  /** Said after the names there are ("list them with get_takeoff_setup"). */
  more?: string
  /** "category set" (default) or another word for the records ("category set on edges"). */
  noun?: string
  /** Where the sets are ("the PDF", "the estimate"); absent: nothing said. */
  where?: string
}

/** A refusal of a category reference. */
export interface CategoryRefRefusal {
  refusal: string
}

export const isCategoryRefRefusal = (value: unknown): value is CategoryRefRefusal =>
  !!value && typeof value === 'object' && 'refusal' in value

/**
 * The set of `sets` that `ref` names (`lookupCategoryRef`), or the refusal: several match (the
 * candidates), or none (the sets there are, else `hints.none`).
 */
export function resolveCategorySetRef<T extends CategoryRefRecord & { id: string }>(
  sets: readonly T[],
  ref: string,
  hints: CategoryRefHints = {},
): T | CategoryRefRefusal {
  const noun = hints.noun ?? 'category set'
  const found = lookupCategoryRef(sets, ref)
  if ('found' in found) return found.found
  if ('ambiguous' in found)
    return { refusal: ambiguousCategoryRef(ref, found.ambiguous, `${noun}s`) }
  const where = hints.where ? ` in ${hints.where}` : ''
  if (!sets.length)
    return {
      refusal: `There is no ${noun} "${ref}"${where}${hints.none ? `; ${hints.none}` : ''}.`,
    }
  return {
    refusal: `There is no ${noun} "${ref}"${where} (there are ${namesOf(sets)})${hints.more ? `; ${hints.more}` : ''}.`,
  }
}

/** The ids of the sets `refs` name, each once in order, or the first refusal. */
export function resolveCategorySetRefs<T extends CategoryRefRecord & { id: string }>(
  sets: readonly T[],
  refs: readonly string[],
  hints: CategoryRefHints = {},
): string[] | CategoryRefRefusal {
  const ids: string[] = []
  for (const ref of refs) {
    const set = resolveCategorySetRef(sets, ref, hints)
    if (isCategoryRefRefusal(set)) return set
    if (!ids.includes(set.id)) ids.push(set.id)
  }
  return ids
}

/**
 * The value of a set's `values` that `ref` names (`lookupCategoryRef`: its record's id, its name,
 * an id prefix); null when none does (a tool that makes values takes `ref` as a new name); the
 * refusal when several do.
 */
export function resolveCategoryValueRef<T extends CategoryRefRecord>(
  values: readonly T[],
  ref: string,
  setName: string,
): T | null | CategoryRefRefusal {
  const found = lookupCategoryRef(values, ref)
  if ('found' in found) return found.found
  if ('ambiguous' in found)
    return { refusal: ambiguousCategoryRef(ref, found.ambiguous, `values of ${setName}`) }
  return null
}

/** The refusal of a value `ref` that `setName` does not have, naming the values it has. */
export function missingCategoryValue(
  ref: string,
  setName: string,
  values: readonly CategoryRefRecord[],
): string {
  return `The category set ${setName} has no value "${ref}"${values.length ? ` (it has ${namesOf(values)})` : ''}.`
}

/**
 * The name a value `ref` stands for in a set with `values`: the value's own spelling when `ref`
 * names one (id, name or id prefix), else `ref` trimmed (a new value); the refusal when ambiguous.
 */
export function categoryValueNameOf(
  values: readonly CategoryRefRecord[],
  ref: string,
  setName: string,
): string | CategoryRefRefusal {
  const value = resolveCategoryValueRef(values, ref, setName)
  if (value === null) return ref.trim()
  if (isCategoryRefRefusal(value)) return value
  return value.name
}

/**
 * The old names of category set fields that tools still take for one release (AT2), old → current:
 * spread the ones a tool had into its `aliases` (top level) or `withInputAliases` (nested).
 */
export const CATEGORY_SET_FIELD_ALIASES = Object.freeze({
  setId: 'categorySetId',
  zoneSetId: 'categorySetId',
  zoneSet: 'categorySetId',
  set: 'categorySetId',
  zoneSetIds: 'categorySetIds',
  categorySets: 'categorySetIds',
} as const)

/** The aliases `names` picks from `CATEGORY_SET_FIELD_ALIASES`. */
export const categorySetAliases = (
  ...names: readonly (keyof typeof CATEGORY_SET_FIELD_ALIASES)[]
): Readonly<Record<string, string>> =>
  Object.fromEntries(names.map((name) => [name, CATEGORY_SET_FIELD_ALIASES[name]]))

/**
 * A field or a choice of a field: the same rule as a category set's, since a category set is a
 * choice field now. Agent tools that take a field name it `fieldId` (its id or name) and a choice
 * `value` (its name), as a set and its value.
 */
export const lookupFieldRef = lookupCategoryRef
