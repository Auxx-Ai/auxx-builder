/**
 * A project's list of workspace guides: pure edits of a takeoff's guide state
 * (`TakeoffGuideState.used` and the project layers keyed by guide), the rows Home's Takeoff guides
 * card shows, and the resolution of a project saved before the list (`resolveProjectGuides`, PG11
 * and PG12).
 *
 * Every function returns a new state and never changes its input. A state whose list is not yet
 * resolved (no `used`) must be resolved first: the edits throw on one that still has project layers
 * without a guide, since those cannot be kept on a list.
 */
import { createGuideDocument, type GuideDocument } from './document'
import type { GuideProjectLayer } from './model'
import {
  compactTakeoffGuideState,
  type ProjectGuideUse,
  type TakeoffGuideState,
} from './project-state'
import { appliedCompanyGuide, guideForTakeoff } from './resolve'
import { type StarterGuide, startersFor } from './starters'

/** Whether `state` holds a resolved list of guides (PG9): only then are its guides listed. */
export const projectGuidesResolved = (state: TakeoffGuideState | undefined): boolean =>
  state?.used !== undefined

function listed(state: TakeoffGuideState | undefined): TakeoffGuideState {
  if (!state?.used && state?.projectLayers?.length)
    throw new Error('Resolve the project’s guides before editing its list (resolveProjectGuides).')
  return structuredClone({ ...state, used: state?.used ?? [] })
}

/**
 * `state` with `guide` on its list (PG9). A guide of the same discipline already listed is replaced
 * in its place, and its project layer dropped (PG10: those changes were made against the other
 * guide's entries); a new discipline goes last. The same guide already listed: `state` unchanged
 * (a copy).
 */
export function addProjectGuide(
  state: TakeoffGuideState | undefined,
  guide: Pick<GuideDocument, 'documentId' | 'discipline'>,
  now = new Date(),
): TakeoffGuideState {
  const next = listed(state)
  const used = next.used!
  if (used.some((use) => use.guideId === guide.documentId)) return next
  const use: ProjectGuideUse = {
    guideId: guide.documentId,
    discipline: guide.discipline,
    addedAt: now.toISOString(),
  }
  const index = used.findIndex((item) => item.discipline === guide.discipline)
  if (index < 0) used.push(use)
  else {
    const replaced = used[index]!
    used[index] = use
    next.projectLayers = next.projectLayers?.filter((layer) => layer.guideId !== replaced.guideId)
  }
  return compactTakeoffGuideState(next)!
}

/** `state` without guide `guideId` on its list, and without its project layer. */
export function removeProjectGuide(
  state: TakeoffGuideState | undefined,
  guideId: string,
): TakeoffGuideState {
  const next = listed(state)
  next.used = next.used!.filter((use) => use.guideId !== guideId)
  next.projectLayers = next.projectLayers?.filter((layer) => layer.guideId !== guideId)
  return compactTakeoffGuideState(next)!
}

/**
 * The project layer of `discipline` to edit: the saved one (a copy), else an empty one, naming the
 * listed guide of that discipline when `state` has a list (a layer of a discipline the list lacks
 * names none, and a resolved state refuses it when saved).
 */
export function projectLayerFor(
  state: TakeoffGuideState | undefined,
  discipline: string,
): GuideProjectLayer {
  const saved = state?.projectLayers?.find((layer) => layer.discipline === discipline)
  if (saved) return structuredClone(saved)
  const use = state?.used?.find((item) => item.discipline === discipline)
  return { discipline, ...(use && { guideId: use.guideId }), added: [], overrides: [] }
}

/**
 * `state` with `layer` in place of its project layer of the same discipline (dropped when empty),
 * compacted; undefined when nothing is left.
 */
export function withProjectLayer(
  state: TakeoffGuideState | undefined,
  layer: GuideProjectLayer,
): TakeoffGuideState | undefined {
  const layers = (state?.projectLayers ?? []).filter((item) => item.discipline !== layer.discipline)
  return compactTakeoffGuideState({
    ...structuredClone(state ?? {}),
    projectLayers: [...layers, structuredClone(layer)],
  })
}

/** One row of the project's guides (Home's Takeoff guides card, PG13; `list_project_guides`). */
export interface ProjectGuideRow {
  guideId: string
  discipline: string
  addedAt: string
  /** The library's guide; absent when it no longer has it (deleted, or not shared with this device). */
  guide?: { name: string; version: number }
  /** Entries the project added plus entries it changed or switched off. */
  changes: number
  /** The workspace guide's newest version the project's changes were made against (`seenVersion`). */
  seenVersion?: number
  /** Whether the workspace guide has a newer version than the project's changes saw. */
  workspaceUpdated: boolean
  /** Entries the project changed whose workspace values changed since (merge's `stale`). */
  staleEntries: number
}

/** The rows of `state`'s list, in its order, read against the library's `company` guides. */
export function projectGuidesUsed(
  state: TakeoffGuideState | undefined,
  company: readonly GuideDocument[],
): ProjectGuideRow[] {
  return (state?.used ?? []).map((use) => {
    const guide = company.find((item) => item.documentId === use.guideId)
    const layer = state?.projectLayers?.find((item) => item.guideId === use.guideId)
    const seen = (layer?.overrides ?? []).flatMap((override) =>
      override.seenVersion === undefined ? [] : [override.seenVersion],
    )
    const seenVersion = seen.length ? Math.max(...seen) : undefined
    const merged =
      guide && layer && guideForTakeoff({ discipline: use.discipline, company: guide, state })
    return {
      guideId: use.guideId,
      discipline: use.discipline,
      addedAt: use.addedAt,
      ...(guide && { guide: { name: guide.name, version: guide.version } }),
      changes: (layer?.added.length ?? 0) + (layer?.overrides.length ?? 0),
      ...(seenVersion !== undefined && { seenVersion }),
      workspaceUpdated: !!guide && seenVersion !== undefined && seenVersion < guide.version,
      staleEntries: merged
        ? merged.entries.filter((entry) => entry.stale.some((field) => field.layer === 'project'))
            .length
        : 0,
    }
  })
}

/** What `resolveProjectGuides` gives: the resolved state and the workspace guides to create. */
export interface ResolvedProjectGuides {
  state: TakeoffGuideState
  /** Guides made from a starter a project layer changed (PG12); saved before the state. */
  created: GuideDocument[]
}

/**
 * PG11 and PG12: the list of a project saved before it, from the guides that applied then. Each
 * discipline of the library's `company` guides lists the guide that applies
 * (`appliedCompanyGuide`), in order of first appearance; a project layer over a starter no company
 * guide covers keeps the project's changes on a new workspace guide made from that starter
 * (`created`, listed after), its overrides' `seenVersion` moved to the new guide's version; a
 * starter nothing changed is not listed (no starter fallback). Each kept layer names its guide; a
 * layer of a discipline with neither a company guide nor a starter (it was never read) is dropped.
 * Null when `state` is already resolved. The agent reads the same guides before and after.
 */
export function resolveProjectGuides(
  state: TakeoffGuideState | undefined,
  company: readonly GuideDocument[],
  options: { now?: Date; starters?: (discipline: string) => StarterGuide | undefined } = {},
): ResolvedProjectGuides | null {
  if (state?.used) return null
  const now = options.now ?? new Date()
  const starterOf = options.starters ?? ((discipline: string) => startersFor(discipline)[0])
  const addedAt = now.toISOString()
  const used: ProjectGuideUse[] = []
  for (const guide of company)
    if (!used.some((use) => use.discipline === guide.discipline)) {
      const applied = appliedCompanyGuide(company, guide.discipline)!
      used.push({ guideId: applied.documentId, discipline: guide.discipline, addedAt })
    }
  const created: GuideDocument[] = []
  const layers: GuideProjectLayer[] = []
  for (const layer of state?.projectLayers ?? []) {
    const use = used.find((item) => item.discipline === layer.discipline)
    if (use) {
      layers.push({ ...structuredClone(layer), guideId: use.guideId })
      continue
    }
    const starter = starterOf(layer.discipline)
    if (!starter || (!layer.added.length && !layer.overrides.length)) continue
    const guide = createGuideDocument({
      name: starter.name,
      discipline: starter.discipline,
      starter: { id: starter.id, version: starter.version },
      now,
    })
    created.push(guide)
    used.push({ guideId: guide.documentId, discipline: layer.discipline, addedAt })
    const moved = structuredClone(layer)
    for (const override of moved.overrides)
      if (override.seenVersion !== undefined) override.seenVersion = guide.version
    layers.push({ ...moved, guideId: guide.documentId })
  }
  const next = compactTakeoffGuideState({
    ...structuredClone(state ?? {}),
    used,
    projectLayers: layers,
  })!
  return { state: next, created }
}
