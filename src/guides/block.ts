/**
 * The `guide` block of a tool result that touches a condition ("How the agent receives it" 3): the
 * guide entries linked to the conditions (a condition's or an assembly's `guideEntryIds`, an
 * entry's own `appliesWhen.conditions` naming the condition, an entry's `links.assemblies` naming
 * the assembly), with id, title and summary, and the body of a short measurement rule. Pure; the
 * size limits come from the caller (`GUIDE_AGENT_LIMITS`).
 */
import { activeEntries, type MergedGuide } from './merge'
import type { GuideEntryKind } from './model'
import type { DrawingPhase } from './phase'
import { applicableEntries } from './select'

/** A condition (or an Estimator line's source condition) a tool touched. */
export interface GuideBlockCondition {
  id: string
  name: string
  /** The entries the condition links (`PdfMeasurementType.guideEntryIds`). */
  guideEntryIds?: readonly string[]
}

/** A cost book assembly a binding touched (entries link it by code, `GuideLinks.assemblies`). */
export interface GuideBlockAssembly {
  code: string
  costBookId?: string
  /** Entries the assembly itself names (none saved yet; kept for a later link on the assembly). */
  guideEntryIds?: readonly string[]
}

export interface GuideBlockEntry {
  id: string
  discipline: string
  kind: GuideEntryKind
  title: string
  summary: string
  /** A measurement rule's body when it is short enough; otherwise read it with `get_guide_entries`. */
  body?: string
  /** The text is a starter placeholder awaiting the owner's own. */
  needsOwner?: true
}

export interface GuideBlock {
  /** The phase the entries were chosen for, or null (unset: phase-limited entries included). */
  phase: DrawingPhase | null
  entries: GuideBlockEntry[]
  /** Which entries each condition or assembly brought. */
  links: { condition?: string; assembly?: string; entryIds: string[] }[]
  /** Entries left out past the block's limit. */
  more?: number
  next: string
}

export interface GuideBlockLimits {
  inlineBodyMaxChars: number
  maxBlockEntries: number
}

/**
 * The `guide` block for `conditions` and `assemblies` over `guides` at `phase`, or null when none
 * of them brings an entry. Switched-off entries are never served; entries limited to other
 * phases are left out when the phase is known.
 */
export function guideBlock(
  guides: readonly MergedGuide[],
  request: {
    conditions?: readonly GuideBlockCondition[]
    assemblies?: readonly GuideBlockAssembly[]
    phase?: DrawingPhase
  },
  limits: GuideBlockLimits,
): GuideBlock | null {
  const found = new Map<string, GuideBlockEntry>()
  const links: GuideBlock['links'] = []
  const take = (discipline: string, entry: MergedGuide['entries'][number]['entry']) => {
    if (found.has(entry.id)) return
    const body =
      entry.kind === 'measurement-rule' &&
      entry.body.trim() &&
      entry.body.length <= limits.inlineBodyMaxChars
        ? entry.body
        : undefined
    found.set(entry.id, {
      id: entry.id,
      discipline,
      kind: entry.kind,
      title: entry.title,
      summary: entry.summary,
      ...(body !== undefined && { body }),
      ...(entry.needsOwner && { needsOwner: true as const }),
    })
  }
  for (const condition of request.conditions ?? []) {
    const ids: string[] = []
    for (const guide of guides)
      for (const { entry } of applicableEntries(guide, {
        phase: request.phase,
        condition: condition.name,
        linkedEntryIds: condition.guideEntryIds ?? [],
        includeGeneral: false,
      })) {
        if (ids.includes(entry.id)) continue
        ids.push(entry.id)
        take(guide.discipline, entry)
      }
    if (ids.length) links.push({ condition: condition.id, entryIds: ids })
  }
  for (const assembly of request.assemblies ?? []) {
    const ids: string[] = []
    for (const guide of guides)
      for (const { entry } of activeEntries(guide)) {
        const linked =
          assembly.guideEntryIds?.includes(entry.id) ||
          entry.links?.assemblies?.some(
            (link) =>
              link.assemblyCode === assembly.code &&
              (!link.costBookId || !assembly.costBookId || link.costBookId === assembly.costBookId),
          )
        const phases = entry.appliesWhen?.phases
        if (!linked || (request.phase && phases?.length && !phases.includes(request.phase)))
          continue
        if (ids.includes(entry.id)) continue
        ids.push(entry.id)
        take(guide.discipline, entry)
      }
    if (ids.length) links.push({ assembly: assembly.code, entryIds: ids })
  }
  if (!found.size) return null
  const all = [...found.values()]
  const entries = all.slice(0, limits.maxBlockEntries)
  return {
    phase: request.phase ?? null,
    entries,
    links,
    ...(all.length > entries.length && { more: all.length - entries.length }),
    next: 'Follow these entries while measuring; get_guide_entries { ids } reads full bodies.',
  }
}
