/**
 * What applies to a takeoff: the entries for a phase, an element or a condition; the index the
 * agent reads first (`get_takeoff_guide`); full entries by id (`get_guide_entries`); the checklist
 * built for a takeoff. Pure, on merged guides (`merge.ts`).
 */
import {
  activeEntries,
  guideVersionUsed,
  type MergedGuide,
  type MergedGuideEntry,
  sameGuideVersions,
} from './merge'
import {
  CHECKLIST_ENTRY_KINDS,
  type GuideCategorySet,
  type GuideCategorySetAppliesTo,
  type GuideEntry,
  type GuideEntryKind,
  type GuideQualification,
} from './model'
import type { DrawingPhase } from './phase'
import {
  type ChecklistItemState,
  checklistItemId,
  type GuideVersionUsed,
  type TakeoffChecklistState,
} from './project-state'

/**
 * What a takeoff asks about. `phase` unset: every phase applies. With none of `element`,
 * `condition` and `linkedEntryIds`, every entry of the phase applies; with any of them, the
 * entries that match one, plus general entries (no element keywords and no conditions) unless
 * `includeGeneral` is false.
 */
export interface GuideContext {
  phase?: DrawingPhase
  /** An element keyword ("slab edge", "depression"), matched loosely against keywords and titles. */
  element?: string
  /** A condition's name ("Slab edge"). */
  condition?: string
  /** The entry ids a condition or an assembly links (`guideEntryIds`). */
  linkedEntryIds?: readonly string[]
  /** The category values of the markup or pass, by set name; a set not listed does not restrict. */
  categories?: readonly { set: string; value: string }[]
  /** Only these kinds. */
  kinds?: readonly GuideEntryKind[]
  includeGeneral?: boolean
}

/** Lowercase words separated by single spaces ("Slab-edge forms" → "slab edge forms"). */
export const normalizeGuideKeyword = (value: string): string =>
  value
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

const looselyMatches = (keyword: string, query: string): boolean => {
  const a = normalizeGuideKeyword(keyword)
  const b = normalizeGuideKeyword(query)
  return a.length > 0 && b.length > 0 && (a.includes(b) || b.includes(a))
}

/** Whether `entry` has neither element keywords nor conditions: it applies to every element. */
export const isGeneralEntry = (entry: GuideEntry): boolean =>
  !entry.appliesWhen?.elements?.length && !entry.appliesWhen?.conditions?.length

/** Whether `entry` applies at `phase` (unset: always; an entry without phases: always). */
export const appliesAtPhase = (entry: GuideEntry, phase: DrawingPhase | undefined): boolean =>
  !phase || !entry.appliesWhen?.phases?.length || entry.appliesWhen.phases.includes(phase)

/** Whether `entry` applies in `context` (switched-off entries are the caller's to skip). */
export function entryApplies(entry: GuideEntry, context: GuideContext = {}): boolean {
  if (context.kinds && !context.kinds.includes(entry.kind)) return false
  if (!appliesAtPhase(entry, context.phase)) return false
  for (const required of entry.appliesWhen?.categories ?? []) {
    const given = context.categories?.find(
      (category) => normalizeGuideKeyword(category.set) === normalizeGuideKeyword(required.set),
    )
    if (
      given &&
      required.values?.length &&
      !required.values.some(
        (value) => normalizeGuideKeyword(value) === normalizeGuideKeyword(given.value),
      )
    )
      return false
  }
  const { element, condition, linkedEntryIds } = context
  if (!element && !condition && !linkedEntryIds?.length) return true
  if (linkedEntryIds?.includes(entry.id)) return true
  if (
    condition &&
    entry.appliesWhen?.conditions?.some(
      (name) => normalizeGuideKeyword(name) === normalizeGuideKeyword(condition),
    )
  )
    return true
  if (
    element &&
    [...(entry.appliesWhen?.elements ?? []), entry.title].some((keyword) =>
      looselyMatches(keyword, element),
    )
  )
    return true
  return context.includeGeneral !== false && isGeneralEntry(entry)
}

/** The entries of `guide` that apply in `context`, switched-off entries left out, in order. */
export const applicableEntries = (
  guide: MergedGuide,
  context: GuideContext = {},
): MergedGuideEntry[] =>
  activeEntries(guide).filter((merged) => entryApplies(merged.entry, context))

/** One row of a guide's index: what the agent sees before it asks for bodies. */
export interface GuideIndexRow {
  id: string
  kind: GuideEntryKind
  title: string
  summary: string
  source: MergedGuideEntry['source']
  /** The text is a placeholder awaiting the owner's (starter content). */
  needsOwner?: true
}

/** A guide's index for a context (`get_takeoff_guide`). */
export interface GuideIndex {
  discipline: string
  name: string
  /** The phase asked about, or null when unknown (every entry applies; the agent should ask). */
  phase: DrawingPhase | null
  phaseUnknown: boolean
  versions: { starter?: number; company?: number }
  entries: GuideIndexRow[]
}

/** The index row of a merged entry. */
export const guideIndexRow = (merged: MergedGuideEntry): GuideIndexRow => ({
  id: merged.entry.id,
  kind: merged.entry.kind,
  title: merged.entry.title,
  summary: merged.entry.summary,
  source: merged.source,
  ...(merged.entry.needsOwner && { needsOwner: true as const }),
})

/** The index of `guide` for `context`: id, kind, title, summary and source of each applying entry. */
export function guideIndex(guide: MergedGuide, context: GuideContext = {}): GuideIndex {
  return {
    discipline: guide.discipline,
    name: guide.name,
    phase: context.phase ?? null,
    phaseUnknown: !context.phase,
    versions: {
      ...(guide.starter && { starter: guide.starter.version }),
      ...(guide.company && { company: guide.company.version }),
    },
    entries: applicableEntries(guide, context).map(guideIndexRow),
  }
}

/**
 * The full entries of `ids` across `guides` (`get_guide_entries`), in the order asked, with the
 * ids no guide has (or has switched off) in `missing`.
 */
export function guideEntriesById(
  guides: readonly MergedGuide[],
  ids: readonly string[],
): {
  entries: (GuideEntry & { discipline: string; source: MergedGuideEntry['source'] })[]
  missing: string[]
} {
  const entries: (GuideEntry & { discipline: string; source: MergedGuideEntry['source'] })[] = []
  const missing: string[] = []
  for (const id of ids) {
    let found = false
    for (const guide of guides) {
      const merged = activeEntries(guide).find((item) => item.entry.id === id)
      if (!merged) continue
      entries.push({
        ...structuredClone(merged.entry),
        discipline: guide.discipline,
        source: merged.source,
      })
      found = true
      break
    }
    if (!found) missing.push(id)
  }
  return { entries, missing }
}

/**
 * The qualification text of an assumption for a Set whose members have `disciplines` (the Set's
 * member disciplines): the first variant whose condition holds, else the base text; undefined
 * without a qualification.
 */
export function qualificationText(
  qualification: GuideQualification | undefined,
  disciplines: readonly string[],
): string | undefined {
  if (!qualification) return undefined
  const has = new Set(disciplines)
  const variant = qualification.variants?.find(
    ({ when }) =>
      (when.setHas ?? []).every((discipline) => has.has(discipline)) &&
      (when.setLacks ?? []).every((discipline) => !has.has(discipline)),
  )
  return variant?.text ?? qualification.text
}

/** What two declarations of one set together give their values to (absent: objects). */
export function unionAppliesTo(
  a: GuideCategorySetAppliesTo | undefined,
  b: GuideCategorySetAppliesTo | undefined,
): GuideCategorySetAppliesTo {
  const first = a ?? 'objects'
  const second = b ?? 'objects'
  return first === second ? first : 'both'
}

/**
 * The category sets the applying assumptions of `guides` need (the plan's "Allowances"), one per
 * name with the values of every declaration, in first-seen order.
 */
export function guideCategorySets(
  guides: readonly MergedGuide[],
  context: GuideContext = {},
): GuideCategorySet[] {
  const sets = new Map<string, GuideCategorySet>()
  for (const guide of guides)
    for (const { entry } of applicableEntries(guide, { ...context, kinds: ['assumption'] }))
      for (const declared of entry.categorySets ?? []) {
        const key = normalizeGuideKeyword(declared.name)
        const set = sets.get(key)
        if (!set) sets.set(key, structuredClone(declared))
        else {
          for (const value of declared.values)
            if (!set.values.includes(value)) set.values.push(value)
          // Declared for objects by one entry and for edges by another: both (ET2).
          const appliesTo = unionAppliesTo(set.appliesTo, declared.appliesTo)
          if (appliesTo === 'objects') delete set.appliesTo
          else set.appliesTo = appliesTo
        }
      }
  return [...sets.values()]
}

/** The input values an assumption's allowance reads: the item's project values over the guide's. */
export function effectiveInputs(
  entry: GuideEntry,
  item?: Pick<ChecklistItemState, 'inputs'>,
): Record<string, number | undefined> {
  const values: Record<string, number | undefined> = {}
  for (const input of entry.inputs ?? [])
    values[input.name] = item?.inputs?.[input.name] ?? input.value
  return values
}

/**
 * The checklist of a takeoff (the plan's "The checklist"): one item per applying checklist item
 * and assumption of `guides` at `phase` (switched-off entries left out). Items of `previous` keep
 * their status, notes, markups and results; a new item is Open. An earlier item whose entry no
 * longer applies is kept when resolved (its history), dropped while Open. The guide versions used
 * are added when they differ from every recorded one. A new object.
 */
export function buildChecklist(
  guides: readonly MergedGuide[],
  options: { phase?: DrawingPhase; previous?: TakeoffChecklistState; now?: Date } = {},
): TakeoffChecklistState {
  const now = options.now ?? new Date()
  const previous = new Map((options.previous?.items ?? []).map((item) => [item.id, item]))
  const items: ChecklistItemState[] = []
  const seen = new Set<string>()
  for (const guide of guides)
    for (const { entry } of applicableEntries(guide, {
      phase: options.phase,
      kinds: CHECKLIST_ENTRY_KINDS,
    })) {
      const id = checklistItemId(guide.discipline, entry.id)
      if (seen.has(id)) continue
      seen.add(id)
      items.push(
        structuredClone(previous.get(id)) ?? {
          id,
          discipline: guide.discipline,
          entryId: entry.id,
          status: 'open',
        },
      )
    }
  for (const item of options.previous?.items ?? [])
    if (!seen.has(item.id) && item.status !== 'open') items.push(structuredClone(item))
  const guideVersions: GuideVersionUsed[] = structuredClone(options.previous?.guideVersions ?? [])
  for (const guide of guides) {
    const used = guideVersionUsed(guide, now)
    if (!guideVersions.some((recorded) => sameGuideVersions(recorded, used)))
      guideVersions.push(used)
  }
  return { items, guideVersions }
}
