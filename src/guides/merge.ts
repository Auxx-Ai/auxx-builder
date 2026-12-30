/**
 * Stacking a guide's layers: the Auxx starter, then the company guide, then the project layer. The
 * agent always reads the merged result; the app shows where each entry and each field comes from.
 * Pure.
 */
import type { GuideDocument } from './document'
import {
  GUIDE_ENTRY_FIELDS,
  type GuideEntry,
  type GuideEntryField,
  type GuideEntryOverride,
  type GuideLayer,
} from './model'
import type { GuideVersionUsed } from './project-state'
import type { StarterGuide } from './starters/types'

/** The layer an entry or a change comes from. */
export type GuideLayerName = 'starter' | 'company' | 'project'
/** The layers that change entries of the layers below. */
export type GuideEditLayer = 'company' | 'project'
/**
 * Where an entry comes from, as the editor's row shows it: an unchanged starter entry, a starter
 * entry the company or project `changed`, or an entry the company or project added.
 */
export type GuideEntrySource = 'starter' | 'changed' | 'company' | 'project'

/**
 * A field a layer changed whose value in the layer below has changed since (TG9: "starter changed
 * since your edit"): `seen` is the lower value when the field was changed (undefined: none),
 * `current` the lower value now. The diff dialog shows the two and the layer's own value.
 */
export interface GuideStaleField {
  field: GuideEntryField
  layer: GuideEditLayer
  seen: unknown
  current: unknown
}

export interface MergedGuideEntry {
  /** The entry with every layer's changes applied. */
  entry: GuideEntry
  /** The layer that has the entry first. */
  origin: GuideLayerName
  source: GuideEntrySource
  /** The fields a layer above the origin changed, with the topmost layer that changed each. */
  fieldSources: Partial<Record<GuideEntryField, GuideEditLayer>>
  /** Switched off, by that layer; the entry is kept for the editor, never served to the agent. */
  off?: GuideEditLayer
  /** Changed fields whose lower value changed since (TG9). */
  stale: GuideStaleField[]
  /** Whether any field is stale: the row's "starter changed since your edit" icon. */
  starterChanged: boolean
}

export interface MergedGuide {
  discipline: string
  name: string
  /** The starter merged, with its version. */
  starter?: { id: string; version: number }
  /** The company guide merged; `starterVersion` the starter version it was last reconciled with. */
  company?: { documentId: string; version: number; starterVersion?: number }
  /** Whether a project layer was merged. */
  project: boolean
  /** Every entry, in order: the starter's, the company's added, the project's added. */
  entries: MergedGuideEntry[]
  /** Overrides naming an entry no lower layer has (a starter entry removed by a release). */
  orphans: { id: string; layer: GuideEditLayer }[]
}

/** The layers of one discipline to merge; at least a starter or a company guide. */
export interface GuideLayers {
  starter?: StarterGuide
  company?: GuideDocument
  project?: GuideLayer
}

/** Deep equality of plain JSON values (key order ignored). */
export function sameGuideValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a) && Array.isArray(b))
    return a.length === b.length && a.every((value, index) => sameGuideValue(value, b[index]))
  const left = Object.entries(a as Record<string, unknown>).filter(([, v]) => v !== undefined)
  const right = b as Record<string, unknown>
  const rightCount = Object.values(right).filter((v) => v !== undefined).length
  return (
    left.length === rightCount && left.every(([key, value]) => sameGuideValue(value, right[key]))
  )
}

/** Applies one layer's overrides to `entries` (in place) and returns the orphans. */
function applyOverrides(
  entries: MergedGuideEntry[],
  overrides: readonly GuideEntryOverride[],
  layer: GuideEditLayer,
): string[] {
  const byId = new Map(entries.map((merged) => [merged.entry.id, merged]))
  const orphans: string[] = []
  for (const override of overrides) {
    const merged = byId.get(override.id)
    if (!merged) {
      orphans.push(override.id)
      continue
    }
    const fields = override.fields ?? {}
    const entry = merged.entry as unknown as Record<string, unknown>
    for (const field of GUIDE_ENTRY_FIELDS) {
      if (!Object.hasOwn(fields, field) || fields[field] === undefined) continue
      const current = entry[field]
      const seenValue = override.seen?.[field]
      const seen = seenValue === null ? undefined : seenValue
      if (!sameGuideValue(seen, current))
        merged.stale.push({
          field,
          layer,
          seen: structuredClone(seen),
          current: structuredClone(current),
        })
      entry[field] = structuredClone(fields[field])
      merged.fieldSources[field] = layer
      if (field === 'body') delete entry.needsOwner
    }
    if (override.off) merged.off = layer
  }
  return orphans
}

const fresh = (entry: GuideEntry, origin: GuideLayerName): MergedGuideEntry => ({
  entry: structuredClone(entry),
  origin,
  source: origin,
  fieldSources: {},
  stale: [],
  starterChanged: false,
})

/**
 * The merged guide of one discipline: the starter's entries, the company's changes and added
 * entries, then the project's. Switched-off entries stay in `entries` with `off` set (the editor
 * lists them); `select.ts` skips them. Throws when neither a starter nor a company guide is given,
 * or when the layers are of different disciplines.
 */
export function mergeGuide(layers: GuideLayers): MergedGuide {
  const { starter, company, project } = layers
  if (!starter && !company) throw new Error('A guide needs a starter or a company guide.')
  if (starter && company && starter.discipline !== company.discipline)
    throw new Error('The starter and the company guide are of different disciplines.')
  const entries: MergedGuideEntry[] = (starter?.entries ?? []).map((entry) =>
    fresh(entry, 'starter'),
  )
  const orphans: MergedGuide['orphans'] = []
  if (company) {
    for (const id of applyOverrides(entries, company.overrides, 'company'))
      orphans.push({ id, layer: 'company' })
    for (const entry of company.added) entries.push(fresh(entry, 'company'))
  }
  if (project) {
    for (const id of applyOverrides(entries, project.overrides, 'project'))
      orphans.push({ id, layer: 'project' })
    for (const entry of project.added) entries.push(fresh(entry, 'project'))
  }
  for (const merged of entries) {
    merged.starterChanged = merged.stale.length > 0
    if (merged.origin === 'starter' && Object.keys(merged.fieldSources).length)
      merged.source = 'changed'
  }
  return {
    discipline: (company ?? starter)!.discipline,
    name: company?.name ?? starter!.name,
    ...(starter && { starter: { id: starter.id, version: starter.version } }),
    ...(company && {
      company: {
        documentId: company.documentId,
        version: company.version,
        ...(company.starter && { starterVersion: company.starter.version }),
      },
    }),
    project: project !== undefined,
    entries,
    orphans,
  }
}

/** The merged entry of `id`, switched off or not; undefined when no layer has it. */
export const mergedEntry = (guide: MergedGuide, id: string): MergedGuideEntry | undefined =>
  guide.entries.find((merged) => merged.entry.id === id)

/** The entries served to the agent and to takeoffs: every entry not switched off. */
export const activeEntries = (guide: MergedGuide): MergedGuideEntry[] =>
  guide.entries.filter((merged) => !merged.off)

/**
 * Whether a release changed the starter since the company guide was last reconciled with it
 * (the editor's notice); false without a starter or a company guide.
 */
export const starterUpdated = (guide: MergedGuide): boolean =>
  !!guide.starter &&
  !!guide.company?.starterVersion &&
  guide.company.starterVersion < guide.starter.version

/** The versions a takeoff records for this merged guide (the plan's "Versions"). */
export function guideVersionUsed(guide: MergedGuide, now = new Date()): GuideVersionUsed {
  return {
    discipline: guide.discipline,
    ...(guide.starter && { starterId: guide.starter.id, starterVersion: guide.starter.version }),
    ...(guide.company && {
      guideId: guide.company.documentId,
      guideVersion: guide.company.version,
    }),
    recordedAt: now.toISOString(),
  }
}

/** Whether two version records name the same guide versions (the time aside). */
export const sameGuideVersions = (a: GuideVersionUsed, b: GuideVersionUsed): boolean =>
  a.discipline === b.discipline &&
  a.starterId === b.starterId &&
  a.starterVersion === b.starterVersion &&
  a.guideId === b.guideId &&
  a.guideVersion === b.guideVersion
