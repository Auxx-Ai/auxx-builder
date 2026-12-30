/**
 * What a takeoff saves of its guides (`TG-1` defines the shape, `TG-4` and `TG-5` fill it): the
 * **project layers** (one per discipline) and the **checklist state**. One shape for both owners:
 *
 * - a Set: `guides` on the set document (set schema 7, `src/persistence/set-document.ts`);
 * - a PDF outside a Set: `records.guides` of the PDF document (`pdfSchemaVersion` 29).
 *
 * TG5: the Set holds one checklist per project; a PDF's state moves to the Set when the PDF joins
 * one. Markups are named with their document so the state reads the same in either owner.
 *
 *   { used?: ProjectGuideUse[], projectLayers?: GuideProjectLayer[],
 *     checklist?: { items: ChecklistItemState[], guideVersions: GuideVersionUsed[] } }
 *
 * `used` (project schema 31): the workspace guides the project uses, in order, at most one per
 * discipline; only a project holds it (a PDF's state is refused with one). Present, even empty,
 * once the project's list is resolved (`resolveProjectGuides`): then the agent reads only those
 * guides, with no starter fallback, and each project layer names its guide (`guideId`). Absent: a
 * PDF, or a project not yet resolved, read as before (every discipline's guide that applies,
 * starters included).
 *
 * `projectLayers` and `checklist` are present only when not empty (`takeoffGuideStateErrors`
 * refuses an empty object; `compactTakeoffGuideState` drops empties before a save).
 */
import { z } from 'zod'
import {
  type GuideProjectLayer,
  guideDisciplineSchema,
  guideEntryIdSchema,
  guideIdSchema,
  guideProjectLayerSchema,
  GUIDE_INPUT_NAME,
  zodErrors,
} from './model'

/** A checklist item's status (the plan's table "The checklist"). */
export const CHECKLIST_STATUSES = ['open', 'found', 'assumed', 'excluded', 'rfi'] as const
export type ChecklistStatus = (typeof CHECKLIST_STATUSES)[number]
export const CHECKLIST_STATUS_LABELS: Readonly<Record<ChecklistStatus, string>> = Object.freeze({
  open: 'Open',
  found: 'Found',
  assumed: 'Assumed',
  excluded: 'Excluded',
  rfi: 'RFI',
})

/** A markup of a document of the takeoff (a Set member, or the PDF itself). */
export interface ChecklistMarkupRef {
  documentId: string
  markupId: string
}

/**
 * The allowance an Assumed item carried when it was last evaluated: the result, the formula and
 * inputs it read, and the markups it could not place (untagged for a category set the formula
 * filters by).
 */
export interface ChecklistAllowanceResult {
  quantity: number
  unit?: string
  formula: string
  /** The input values used (the project's where it overrides, else the guide's). */
  inputs: { name: string; value: number; unit?: string }[]
  /** Markups the formula could not read for lack of a category value. */
  untagged?: ChecklistMarkupRef[]
  /** ISO 8601. */
  evaluatedAt: string
}

/** One checklist item of a takeoff: an applying checklist item or assumption of a guide. */
export interface ChecklistItemState {
  /** `<discipline>:<entryId>` (`checklistItemId`). */
  id: string
  discipline: string
  entryId: string
  status: ChecklistStatus
  note?: string
  /** Found: the markups that show it; RFI: optionally the cloud markup. */
  markups?: ChecklistMarkupRef[]
  /** Assumptions: the project's input values where they differ from the guide's. */
  inputs?: Record<string, number>
  /** Assumed: the last evaluation of the allowance. */
  allowance?: ChecklistAllowanceResult
  /** Who resolved it last: the agent (by client name) or a person. */
  resolvedBy?: { agent: string } | { person: true }
  /** ISO 8601, when the status was last set away from Open. */
  resolvedAt?: string
}

/**
 * The guide versions a takeoff was done with (the plan's "Versions"): per discipline, the starter
 * and the company guide merged, so an estimate reviewed later can see what the agent was told.
 */
export interface GuideVersionUsed {
  discipline: string
  starterId?: string
  starterVersion?: number
  /** The company guide's library document id and version. */
  guideId?: string
  guideVersion?: number
  /** ISO 8601, when these versions were first used. */
  recordedAt: string
}

export interface TakeoffChecklistState {
  items: ChecklistItemState[]
  guideVersions: GuideVersionUsed[]
}

/**
 * A workspace guide on a project's list (PG9). `discipline` is the guide's when it was added, so
 * the list keeps one guide per discipline without the library and names a guide the library no
 * longer has.
 */
export interface ProjectGuideUse {
  guideId: string
  discipline: string
  /** ISO 8601. */
  addedAt: string
}

/** A takeoff's guide state (on a Set or a PDF outside a Set). */
export interface TakeoffGuideState {
  /** The project's guides (projects only; see the module comment). */
  used?: ProjectGuideUse[]
  projectLayers?: GuideProjectLayer[]
  checklist?: TakeoffChecklistState
}

/** The id of the checklist item of entry `entryId` of `discipline`. */
export const checklistItemId = (discipline: string, entryId: string): string =>
  `${discipline}:${entryId}`

const markupRefSchema = z.strictObject({ documentId: guideIdSchema, markupId: guideIdSchema })
const inputName = z.string().regex(GUIDE_INPUT_NAME)

const allowanceResultSchema = z.strictObject({
  quantity: z.number().finite(),
  unit: z.string().min(1).optional(),
  formula: z.string().min(1),
  inputs: z.array(
    z.strictObject({ name: inputName, value: z.number().finite(), unit: z.string().optional() }),
  ),
  untagged: z.array(markupRefSchema).optional(),
  evaluatedAt: z.string().min(1),
})

export const checklistItemStateSchema = z
  .strictObject({
    id: z.string().min(1),
    discipline: guideDisciplineSchema,
    entryId: guideEntryIdSchema,
    status: z.enum(CHECKLIST_STATUSES),
    note: z.string().optional(),
    markups: z.array(markupRefSchema).optional(),
    inputs: z.record(inputName, z.number().finite()).optional(),
    allowance: allowanceResultSchema.optional(),
    resolvedBy: z
      .union([
        z.strictObject({ agent: z.string().min(1) }),
        z.strictObject({ person: z.literal(true) }),
      ])
      .optional(),
    resolvedAt: z.string().min(1).optional(),
  })
  .refine(
    (item) => item.id === checklistItemId(item.discipline, item.entryId),
    'A checklist item’s id is its discipline and entry id.',
  )

const guideVersionUsedSchema = z.strictObject({
  discipline: guideDisciplineSchema,
  starterId: z.string().min(1).optional(),
  starterVersion: z.number().int().min(1).optional(),
  guideId: guideIdSchema.optional(),
  guideVersion: z.number().int().min(1).optional(),
  recordedAt: z.string().min(1),
})

export const takeoffChecklistStateSchema = z
  .strictObject({
    items: z.array(checklistItemStateSchema),
    guideVersions: z.array(guideVersionUsedSchema),
  })
  .refine(
    (state) => new Set(state.items.map((item) => item.id)).size === state.items.length,
    'Checklist items must be unique.',
  )

const projectGuideUseSchema = z.strictObject({
  guideId: guideIdSchema,
  discipline: guideDisciplineSchema,
  addedAt: z.string().min(1),
})

export const takeoffGuideStateSchema = z
  .strictObject({
    used: z.array(projectGuideUseSchema).optional(),
    projectLayers: z.array(guideProjectLayerSchema).min(1).optional(),
    checklist: takeoffChecklistStateSchema.optional(),
  })
  .refine(
    (state) =>
      state.used !== undefined ||
      state.projectLayers !== undefined ||
      state.checklist !== undefined,
    'A guide state is absent when it holds nothing, never empty.',
  )
  .refine(
    (state) =>
      !state.projectLayers ||
      new Set(state.projectLayers.map((layer) => layer.discipline)).size ===
        state.projectLayers.length,
    'One project layer per discipline.',
  )
  .refine(
    (state) =>
      !state.used ||
      (new Set(state.used.map((use) => use.guideId)).size === state.used.length &&
        new Set(state.used.map((use) => use.discipline)).size === state.used.length),
    'A project uses each guide once and at most one guide per discipline.',
  )
  .refine(
    (state) =>
      (state.projectLayers ?? []).every((layer) =>
        state.used
          ? state.used.some(
              (use) => use.guideId === layer.guideId && use.discipline === layer.discipline,
            )
          : layer.guideId === undefined,
      ),
    'A project layer names a guide of the project’s list, of its discipline (and none without a list).',
  )

/**
 * The errors of a saved guide state (`what` names the owner in messages); empty when valid.
 * `undefined` is valid (absent). Only a project's state may hold a list of guides (`project`).
 */
export function takeoffGuideStateErrors(
  value: unknown,
  what = 'The guide state',
  options: { project?: boolean } = {},
): string[] {
  if (value === undefined) return []
  const read = takeoffGuideStateSchema.safeParse(value)
  if (!read.success) return zodErrors(read.error, what)
  return !options.project && read.data.used !== undefined
    ? [`${what}: only a project lists the guides it uses.`]
    : []
}

/**
 * `state` with empty parts dropped (an empty project layer, an empty checklist), or undefined when
 * nothing is left: what an owner saves. A resolved list (`used`) is kept even when empty: it says
 * the project uses no guide. A new object.
 */
export function compactTakeoffGuideState(
  state: TakeoffGuideState | undefined,
): TakeoffGuideState | undefined {
  if (!state) return undefined
  const layers = (state.projectLayers ?? []).filter(
    (layer) => layer.added.length > 0 || layer.overrides.length > 0,
  )
  const checklist =
    state.checklist && (state.checklist.items.length || state.checklist.guideVersions.length)
      ? structuredClone(state.checklist)
      : undefined
  if (!state.used && !layers.length && !checklist) return undefined
  return {
    ...(state.used && { used: structuredClone(state.used) }),
    ...(layers.length && { projectLayers: structuredClone(layers) }),
    ...(checklist && { checklist }),
  }
}

/**
 * A project's `state` as a PDF outside a project holds it (a file a project exports): without the
 * list of guides (`used`) and without the guide its project layers name (found by discipline
 * again), compacted; undefined when nothing is left. A new object.
 */
export function guideStateOutsideProject(
  state: TakeoffGuideState | undefined,
): TakeoffGuideState | undefined {
  if (!state) return undefined
  const { used: _used, ...rest } = state
  return compactTakeoffGuideState({
    ...rest,
    ...(rest.projectLayers && {
      projectLayers: rest.projectLayers.map(({ guideId: _guideId, ...layer }) => layer),
    }),
  })
}

/** Counts by status (the Takeoff panel's badge, `get_takeoff`'s open count). */
export function checklistCounts(
  state: TakeoffChecklistState | undefined,
): Record<ChecklistStatus, number> {
  const counts = { open: 0, found: 0, assumed: 0, excluded: 0, rfi: 0 }
  for (const item of state?.items ?? []) counts[item.status]++
  return counts
}
