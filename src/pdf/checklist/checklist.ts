/**
 * The takeoff checklist: pure edits of a takeoff's guide state (`TakeoffGuideState`, on a Set or on
 * a PDF outside a Set) and the rows the Checklist section, the item Inspector and the agent tools
 * show.
 *
 * - **Guides of a takeoff.** A project with its list of guides resolved: the guides it lists.
 *   Otherwise every discipline that has a company guide in the library or a shipped starter. Each
 *   is merged with the takeoff's project layer (`guideForTakeoff`); the guides decide which items
 *   apply (phase, kinds).
 * - **Building.** `buildChecklist` of `src/guides` (items keep their status; guide versions used
 *   are recorded). Building is part of every write, so a read shows the items that would be built
 *   (`checklistView`) without saving them.
 * - **TG5.** A PDF that joins a Set keeps its own state until the checklist is next written: the
 *   view merges it into the Set's (`mergeGuideStates`, the Set's resolved items win) and the write
 *   saves the merge on the Set and clears the PDF's.
 */
import {
  buildChecklist,
  CHECKLIST_STATUS_LABELS,
  type ChecklistAllowanceResult,
  type ChecklistItemState,
  type ChecklistMarkupRef,
  type ChecklistStatus,
  checklistCounts,
  compactTakeoffGuideState,
  type DrawingPhase,
  type GuideDocument,
  type GuideEntry,
  type GuideProjectLayer,
  guideDisciplineLabel,
  guideForTakeoff,
  type MergedGuide,
  projectLayerFor,
  mergedEntry,
  qualificationText,
  setEntryFields,
  takeoffCompanyGuide,
  takeoffGuides,
  type TakeoffGuideState,
} from '../../guides'

/** The merged guides of a takeoff (`src/guides/takeoff.ts`). */
export { takeoffGuides }

/**
 * The merged guide of `discipline` without the project layer: the lower guide of project edits.
 * With `state`'s list (PG9), the guide it lists, and none when it lists none (no starter).
 */
export function lowerGuide(
  discipline: string,
  companyGuides: readonly GuideDocument[] = [],
  state?: TakeoffGuideState,
): MergedGuide | undefined {
  const company = takeoffCompanyGuide(companyGuides, discipline, state)
  return guideForTakeoff({
    discipline,
    company,
    ...(state?.used && { state: { used: state.used } }),
  })
}

/**
 * TG5: `incoming` (a PDF's state) merged into `target` (the Set's). Items: the target's unless it is
 * Open and the incoming one is resolved; items only in one are kept. Guide versions: both, distinct.
 * Project layers: the target's per discipline, the incoming one's for disciplines it lacks; with
 * the target's list of guides (PG10), an incoming layer joins only for a discipline the list has,
 * naming its guide (a layer of an unlisted discipline is not read in the project). The target's list
 * is kept. A new object, compacted (undefined when both are empty).
 */
export function mergeGuideStates(
  target: TakeoffGuideState | undefined,
  incoming: TakeoffGuideState | undefined,
): TakeoffGuideState | undefined {
  if (!incoming) return compactTakeoffGuideState(target)
  if (!target) return compactTakeoffGuideState(incoming)
  const items = new Map<string, ChecklistItemState>()
  for (const item of target.checklist?.items ?? []) items.set(item.id, structuredClone(item))
  for (const item of incoming.checklist?.items ?? []) {
    const have = items.get(item.id)
    if (!have || (have.status === 'open' && item.status !== 'open'))
      items.set(item.id, structuredClone(item))
  }
  const versions = structuredClone(target.checklist?.guideVersions ?? [])
  for (const used of incoming.checklist?.guideVersions ?? [])
    if (!versions.some((have) => JSON.stringify(have) === JSON.stringify(used)))
      versions.push(structuredClone(used))
  const layers: GuideProjectLayer[] = structuredClone(target.projectLayers ?? [])
  for (const layer of incoming.projectLayers ?? []) {
    if (layers.some((have) => have.discipline === layer.discipline)) continue
    if (!target.used) {
      layers.push(structuredClone(layer))
      continue
    }
    const use = target.used.find((item) => item.discipline === layer.discipline)
    if (use) layers.push({ ...structuredClone(layer), guideId: use.guideId })
  }
  return compactTakeoffGuideState({
    ...(target.used ? { used: structuredClone(target.used) } : {}),
    ...(layers.length ? { projectLayers: layers } : {}),
    checklist: { items: [...items.values()], guideVersions: versions },
  })
}

/** `state` with its checklist built from `guides` at `phase` (statuses kept). A new object. */
export function syncChecklist(
  state: TakeoffGuideState | undefined,
  guides: readonly MergedGuide[],
  phase: DrawingPhase | undefined,
  now: Date = new Date(),
): TakeoffGuideState {
  const checklist = buildChecklist(guides, {
    ...(phase ? { phase } : {}),
    ...(state?.checklist ? { previous: state.checklist } : {}),
    now,
  })
  return {
    ...(state?.used ? { used: structuredClone(state.used) } : {}),
    ...(state?.projectLayers ? { projectLayers: structuredClone(state.projectLayers) } : {}),
    checklist,
  }
}

/** One row of the checklist, as the section, the Inspector and the agent read it. */
export interface ChecklistRow {
  item: ChecklistItemState
  /** The merged entry; absent when no guide has it any more (a resolved item kept as history). */
  entry?: GuideEntry
  guideName: string
  title: string
  /** `Checklist item` or `Assumption`. */
  kindLabel: string
  /** The qualification text for this takeoff's member disciplines (assumptions). */
  qualification?: string
  /** The entry's text is a placeholder awaiting the owner's. */
  needsOwner: boolean
}

/** The rows of `state`'s checklist over `guides`; `memberDisciplines` picks qualification variants. */
export function checklistRows(
  state: TakeoffGuideState | undefined,
  guides: readonly MergedGuide[],
  memberDisciplines: readonly string[] = [],
): ChecklistRow[] {
  return (state?.checklist?.items ?? []).map((item) => {
    const guide = guides.find((candidate) => candidate.discipline === item.discipline)
    const merged = guide ? mergedEntry(guide, item.entryId) : undefined
    const entry = merged && !merged.off ? merged.entry : undefined
    return {
      item,
      ...(entry ? { entry } : {}),
      guideName: guide?.name ?? guideDisciplineLabel(item.discipline),
      title: entry?.title ?? item.entryId,
      kindLabel: entry?.kind === 'assumption' ? 'Assumption' : 'Checklist item',
      ...(entry?.qualification
        ? { qualification: qualificationText(entry.qualification, memberDisciplines) }
        : {}),
      needsOwner: !!entry?.needsOwner,
    }
  })
}

/** What `resolveChecklistItem` changes. */
export interface ChecklistResolution {
  itemId: string
  status: ChecklistStatus
  /** A new note; `null` clears it; absent keeps it. */
  note?: string | null
  /** The markups linked (Found, an RFI's cloud); absent keeps them, `[]` clears them. */
  markups?: readonly ChecklistMarkupRef[]
  /** The project's input values (assumptions); a `null` value goes back to the guide's. */
  inputs?: Readonly<Record<string, number | null>>
  /** The allowance's evaluation (Assumed); `null` clears it; absent keeps it. */
  allowance?: ChecklistAllowanceResult | null
  resolvedBy: ChecklistItemState['resolvedBy']
  now?: Date
}

/**
 * `state` (built from `guides` first) with item `itemId` resolved, or the refusal. Leaving Assumed
 * drops the allowance; going back to Open drops who resolved it.
 */
export function resolveChecklistItem(
  state: TakeoffGuideState | undefined,
  guides: readonly MergedGuide[],
  phase: DrawingPhase | undefined,
  change: ChecklistResolution,
): TakeoffGuideState | string {
  const now = change.now ?? new Date()
  const next = syncChecklist(state, guides, phase, now)
  const item = next.checklist!.items.find((candidate) => candidate.id === change.itemId)
  if (!item)
    return `There is no checklist item “${change.itemId}”. get_takeoff_checklist lists them.`
  const row = checklistRows(next, guides)[next.checklist!.items.indexOf(item)]
  if (change.status === 'assumed' && row.entry && row.entry.kind !== 'assumption')
    return `“${row.title}” is a checklist item, not an assumption: it is Found, Excluded or an RFI.`
  item.status = change.status
  if (change.note === null || change.note?.trim() === '') delete item.note
  else if (change.note !== undefined) item.note = change.note.trim()
  if (change.markups !== undefined) {
    const unique = new Map(change.markups.map((ref) => [`${ref.documentId}:${ref.markupId}`, ref]))
    if (unique.size) item.markups = [...unique.values()].map((ref) => ({ ...ref }))
    else delete item.markups
  }
  if (change.inputs) {
    const inputs = { ...item.inputs }
    for (const [name, value] of Object.entries(change.inputs)) {
      if (value === null) delete inputs[name]
      else inputs[name] = value
    }
    if (Object.keys(inputs).length) item.inputs = inputs
    else delete item.inputs
  }
  if (change.status !== 'assumed' || change.allowance === null) delete item.allowance
  else if (change.allowance) item.allowance = structuredClone(change.allowance)
  if (change.status === 'open') {
    delete item.resolvedBy
    delete item.resolvedAt
  } else {
    if (change.resolvedBy) item.resolvedBy = structuredClone(change.resolvedBy)
    item.resolvedAt = now.toISOString()
  }
  return next
}

/**
 * `state` with the project layer of `discipline` changing the allowance's condition of entry
 * `entryId` (an allowance with no condition has it "chosen when resolved"); `null` takes the
 * guide's back. A new object, or the refusal.
 */
export function setAllowanceCondition(
  state: TakeoffGuideState | undefined,
  lower: MergedGuide,
  entryId: string,
  condition: string | null,
): TakeoffGuideState | string {
  return setProjectAllowance(state, lower, entryId, { condition })
}

/**
 * `state` with the project layer of `lower`'s discipline changing the allowance of entry `entryId`:
 * its `condition` or its `formula` (a project's own formula); `null` takes the guide's back. Only
 * what differs from the guide is saved (`setEntryFields`). A new object, or the refusal.
 */
export function setProjectAllowance(
  state: TakeoffGuideState | undefined,
  lower: MergedGuide,
  entryId: string,
  patch: { condition?: string | null; formula?: string | null },
): TakeoffGuideState | string {
  const base = mergedEntry(lower, entryId)
  const project = state?.projectLayers?.find((layer) => layer.discipline === lower.discipline)
  const own = project?.added.find((entry) => entry.id === entryId)
  const overridden = project?.overrides.find((item) => item.id === entryId)?.fields?.allowance
  const current = own?.allowance ?? overridden ?? base?.entry.allowance
  if (!current) return 'This entry has no allowance.'
  const lowerAllowance = base?.entry.allowance
  const allowance = { ...current }
  if (patch.condition !== undefined) {
    if (patch.condition === null || !patch.condition.trim()) {
      if (lowerAllowance?.condition) allowance.condition = lowerAllowance.condition
      else delete allowance.condition
    } else allowance.condition = patch.condition.trim()
  }
  if (patch.formula !== undefined) {
    if (patch.formula === null || !patch.formula.trim()) {
      if (!lowerAllowance) return 'This entry has no allowance.'
      allowance.formula = lowerAllowance.formula
    } else allowance.formula = patch.formula
  }
  const layer = projectLayerFor(state, lower.discipline)
  const edited = setEntryFields(layer, lower, entryId, { allowance })
  const layers = (state?.projectLayers ?? []).filter((item) => item.discipline !== lower.discipline)
  if (edited.added.length || edited.overrides.length) layers.push(edited)
  return {
    ...(state?.used ? { used: structuredClone(state.used) } : {}),
    ...(layers.length ? { projectLayers: layers } : {}),
    ...(state?.checklist ? { checklist: structuredClone(state.checklist) } : {}),
  }
}

/** The counts the Checklist section and `get_takeoff` show. */
export function checklistSummary(state: TakeoffGuideState | undefined): {
  open: number
  total: number
  byStatus: Record<ChecklistStatus, number>
} {
  const byStatus = checklistCounts(state?.checklist)
  const total = state?.checklist?.items.length ?? 0
  return { open: byStatus.open, total, byStatus }
}

export { CHECKLIST_STATUS_LABELS }
