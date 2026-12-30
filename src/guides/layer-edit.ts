/**
 * Edits of one guide layer (the company guide over its starter, a project layer over the merged
 * company guide). Pure: each function returns a new layer (the same object type, other keys kept)
 * and never changes its input. A company guide is changed with `reviseGuideDocument(guide, (draft)
 * => Object.assign(draft, setEntryFields(draft, lower, …)))`.
 *
 * `lower` is the merged guide of the layers below this one: `mergeGuide({ starter })` for a company
 * guide, `mergeGuide({ starter, company })` for a project layer.
 */
import { type MergedGuide, mergedEntry, sameGuideValue } from './merge'
import {
  GUIDE_ENTRY_FIELDS,
  type GuideEntry,
  type GuideEntryField,
  type GuideEntryOverride,
  type GuideEntryPatch,
  type GuideLayer,
} from './model'

const copy = <L extends GuideLayer>(layer: L): L => structuredClone(layer)

/** The override of `id`, created when missing; the layer's list is changed in place. */
function overrideOf(layer: GuideLayer, id: string): GuideEntryOverride {
  let override = layer.overrides.find((item) => item.id === id)
  if (!override) {
    override = { id }
    layer.overrides.push(override)
  }
  return override
}

/** Drops empty parts of overrides and overrides that change nothing (in place). */
function tidy(layer: GuideLayer): void {
  layer.overrides = layer.overrides.filter((override) => {
    if (override.fields && !Object.keys(override.fields).length) delete override.fields
    if (override.seen && !Object.keys(override.seen).length) delete override.seen
    if (!override.fields) delete override.seenVersion
    return override.fields !== undefined || override.off === true
  })
}

/** The lower guide's version this layer is measured against (a company's starter, a project's company). */
const lowerVersion = (lower: MergedGuide): number | undefined =>
  lower.company?.version ?? lower.starter?.version

/**
 * Sets fields of entry `id`. An entry this layer added is edited in place; an entry of a lower
 * layer gets an override holding only fields that differ from the lower value (a field set back
 * to the lower value is no longer an override), with the lower value it replaced in `seen` the
 * first time it is changed. Throws for an id neither this layer nor `lower` has.
 */
export function setEntryFields<L extends GuideLayer>(
  layer: L,
  lower: MergedGuide,
  id: string,
  patch: GuideEntryPatch,
): L {
  const next = copy(layer)
  const own = next.added.find((entry) => entry.id === id)
  if (own) {
    const record = own as unknown as Record<string, unknown>
    for (const field of GUIDE_ENTRY_FIELDS)
      if (Object.hasOwn(patch, field)) {
        const value = patch[field]
        if (value === undefined) delete record[field]
        else record[field] = structuredClone(value)
        if (field === 'body') delete own.needsOwner
      }
    return next
  }
  const base = mergedEntry(lower, id)
  if (!base) throw new Error(`No entry ${id} to change.`)
  const lowerEntry = base.entry as unknown as Record<string, unknown>
  const override = overrideOf(next, id)
  for (const field of GUIDE_ENTRY_FIELDS) {
    if (!Object.hasOwn(patch, field)) continue
    const value = patch[field]
    const fields = (override.fields ??= {}) as Record<string, unknown>
    const seen = (override.seen ??= {}) as Record<string, unknown>
    if (sameGuideValue(value, lowerEntry[field])) {
      delete fields[field]
      delete seen[field]
      continue
    }
    if (!Object.hasOwn(fields, field)) {
      seen[field] = lowerEntry[field] === undefined ? null : structuredClone(lowerEntry[field])
      const version = lowerVersion(lower)
      if (version !== undefined) override.seenVersion = version
    }
    fields[field] = structuredClone(value)
  }
  tidy(next)
  return next
}

/**
 * Takes the lower layer's text back for `fields` of entry `id` (all its changed fields when
 * absent): "Reset to starter", and the diff dialog's "Take starter's text".
 */
export function resetEntryFields<L extends GuideLayer>(
  layer: L,
  id: string,
  fields?: readonly GuideEntryField[],
): L {
  const next = copy(layer)
  const override = next.overrides.find((item) => item.id === id)
  if (!override) return next
  for (const field of fields ?? GUIDE_ENTRY_FIELDS) {
    if (override.fields) delete override.fields[field]
    if (override.seen) delete override.seen[field]
  }
  tidy(next)
  return next
}

/**
 * Keeps this layer's text for `fields` of entry `id` (all its changed fields when absent) while
 * the lower layer changed: the diff dialog's "Keep mine". The lower values are recorded as seen,
 * so the entry is no longer flagged until the lower layer changes again.
 */
export function keepEntryFields<L extends GuideLayer>(
  layer: L,
  lower: MergedGuide,
  id: string,
  fields?: readonly GuideEntryField[],
): L {
  const next = copy(layer)
  const override = next.overrides.find((item) => item.id === id)
  const base = mergedEntry(lower, id)
  if (!override?.fields || !base) return next
  const lowerEntry = base.entry as unknown as Record<string, unknown>
  const seen = (override.seen ??= {}) as Record<string, unknown>
  for (const field of fields ?? GUIDE_ENTRY_FIELDS)
    if (Object.hasOwn(override.fields, field))
      seen[field] = lowerEntry[field] === undefined ? null : structuredClone(lowerEntry[field])
  const version = lowerVersion(lower)
  if (version !== undefined) override.seenVersion = version
  return next
}

/**
 * Switches entry `id` of a lower layer off at this layer, or back on. An entry this layer added
 * is removed with `removeEntry` instead (throws here).
 */
export function setEntryOff<L extends GuideLayer>(layer: L, id: string, off: boolean): L {
  if (layer.added.some((entry) => entry.id === id))
    throw new Error(`Entry ${id} belongs to this layer: remove it instead.`)
  const next = copy(layer)
  const override = overrideOf(next, id)
  if (off) override.off = true
  else delete override.off
  tidy(next)
  return next
}

/** Adds `entry` at the end of this layer's entries (throws for an id the layer already has). */
export function addEntry<L extends GuideLayer>(layer: L, entry: GuideEntry): L {
  if (
    layer.added.some((item) => item.id === entry.id) ||
    layer.overrides.some((item) => item.id === entry.id)
  )
    throw new Error(`Entry ${entry.id} is already in this layer.`)
  const next = copy(layer)
  next.added.push(structuredClone(entry))
  return next
}

/** Removes an entry this layer added; a lower layer's entry is switched off instead. */
export function removeEntry<L extends GuideLayer>(layer: L, id: string): L {
  const next = copy(layer)
  next.added = next.added.filter((entry) => entry.id !== id)
  return next
}

/**
 * The next free entry id with `prefix` (`CON` → `CON-15`): one above the highest number any of
 * `ids` carries with that prefix.
 */
export function nextEntryId(prefix: string, ids: Iterable<string>): string {
  const pattern = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d+)$`)
  let highest = 0
  for (const id of ids) {
    const match = pattern.exec(id)
    if (match) highest = Math.max(highest, Number(match[1]))
  }
  return `${prefix}-${highest + 1}`
}
