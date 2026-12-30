/**
 * The company guide: a library document of kind `guide` (`guideSchemaVersion` 1, library records
 * schema 10, `.auxx` format 6). Stored whole in its library entry, as a template is
 * (`src/persistence/library-store.ts`, `saveGuide`).
 *
 *   { documentId, name, kind: 'guide', guideSchemaVersion: 2, revisionId, parentRevisionId,
 *     modifiedAt?, discipline, version, default?: true, starter?: { id, version },
 *     added: GuideEntry[], overrides: GuideEntryOverride[], suggestions?: GuideSuggestion[],
 *     assetIds? }
 *
 * Guide schema 2: `default`, the workspace's guide of its discipline for new projects (at most one
 * per discipline, `setDefaultGuide`; outside a project the default is the guide that applies). The
 * oldest schema read since December 2, 2026 (SU13).
 *
 * - `version` goes up by one with every saved change (`reviseGuideDocument`); a takeoff records
 *   it (`GuideVersionUsed`).
 * - `starter`: the Auxx starter the guide follows and the starter version it was last reconciled
 *   with; absent: a guide of its own (every entry in `added`). Only differences from the starter
 *   are saved: `added` and `overrides` are the company layer (`GuideLayer`).
 * - `suggestions`: open suggestions (accepted and dismissed ones are removed); present only with at
 *   least one.
 * - `assetIds`: the asset store files its entries' images name (`guideAssetIds`), present only with
 *   at least one, so the release scan and the `.auxx` writer keep them.
 */
import { z } from 'zod'
import { createUpgradeChain, UpgradeRefusal, type UpgradeStep } from '../upgrade-chain/chain'
import {
  type GuideEntry,
  type GuideEntryOverride,
  type GuideLayer,
  type GuideSuggestion,
  guideDisciplineSchema,
  guideEntrySchema,
  guideEntryOverrideSchema,
  guideIdSchema,
  guideSuggestionSchema,
  zodErrors,
} from './model'

/** The version written: 2 (`default`). Before it 1. */
export const GUIDE_SCHEMA_VERSION = 2

export interface GuideDocument extends GuideLayer {
  documentId: string
  name: string
  kind: 'guide'
  guideSchemaVersion: typeof GUIDE_SCHEMA_VERSION
  revisionId: string
  parentRevisionId: string | null
  /** ISO 8601; the library lists it. */
  modifiedAt?: string
  discipline: string
  /** Up by one with every saved change to its entries; 1 for a new guide. */
  version: number
  /** The workspace's default guide of this discipline for new projects (PG8). */
  default?: true
  /** The starter followed and the starter version last reconciled with. */
  starter?: { id: string; version: number }
  added: GuideEntry[]
  overrides: GuideEntryOverride[]
  suggestions?: GuideSuggestion[]
  assetIds?: string[]
}

export const GUIDE_DOCUMENT_KEYS = [
  'documentId',
  'name',
  'kind',
  'guideSchemaVersion',
  'revisionId',
  'parentRevisionId',
  'modifiedAt',
  'discipline',
  'version',
  'default',
  'starter',
  'added',
  'overrides',
  'suggestions',
  'assetIds',
] as const satisfies readonly (keyof GuideDocument)[]

export const guideDocumentSchema = z
  .strictObject({
    documentId: guideIdSchema,
    name: z.string().trim().min(1),
    kind: z.literal('guide'),
    guideSchemaVersion: z.literal(GUIDE_SCHEMA_VERSION),
    revisionId: guideIdSchema,
    parentRevisionId: guideIdSchema.nullable(),
    modifiedAt: z.string().optional(),
    discipline: guideDisciplineSchema,
    version: z.number().int().min(1),
    default: z.literal(true).optional(),
    starter: z.strictObject({ id: z.string().min(1), version: z.number().int().min(1) }).optional(),
    added: z.array(guideEntrySchema),
    overrides: z.array(guideEntryOverrideSchema),
    suggestions: z.array(guideSuggestionSchema).min(1).optional(),
    assetIds: z
      .array(z.string().regex(/^[0-9a-f]{64}$/))
      .min(1)
      .optional(),
  })
  .refine(
    (guide) =>
      new Set(guide.added.map((entry) => entry.id)).size === guide.added.length &&
      new Set(guide.overrides.map((override) => override.id)).size === guide.overrides.length &&
      !guide.overrides.some((override) => guide.added.some((entry) => entry.id === override.id)),
    'Entry ids must be unique within a guide.',
  )
  .refine(
    (guide) => guide.starter !== undefined || guide.overrides.length === 0,
    'A guide without a starter changes no starter entries.',
  )
  .refine(
    (guide) =>
      !guide.suggestions ||
      new Set(guide.suggestions.map((s) => s.id)).size === guide.suggestions.length,
    'Suggestion ids must be unique.',
  )

/** The errors of a guide document at the current schema; empty when valid. */
export function guideDocumentErrors(value: unknown): string[] {
  const read = guideDocumentSchema.safeParse(value)
  return read.success ? [] : zodErrors(read.error, 'The guide')
}

export const isGuideDocument = (value: unknown): value is GuideDocument =>
  guideDocumentSchema.safeParse(value).success

/** What `readGuideDocument` gives: the guide at the current version, or why it is refused. */
export type GuideDocumentRead =
  | { status: 'read'; document: GuideDocument }
  | { status: 'refused'; code: 'invalid' | 'unsupported'; errors: string[] }

/** The oldest guide schema read: older ones are refused, unchanged. */
export const GUIDE_BASELINE_SCHEMA = GUIDE_SCHEMA_VERSION

export const GUIDE_STEPS = [] as const satisfies readonly UpgradeStep[]

/** The guide's upgrade chain (SU3); its `current` is `GUIDE_SCHEMA_VERSION`. */
export const GUIDE_CHAIN = createUpgradeChain<(typeof GUIDE_STEPS)[number]['id']>({
  versionKey: 'guideSchemaVersion',
  baseline: GUIDE_BASELINE_SCHEMA,
  steps: GUIDE_STEPS,
  noun: 'guide',
})

/**
 * A stored or imported guide, upgraded to `GUIDE_SCHEMA_VERSION` through `GUIDE_CHAIN` and validated as a whole: a guide
 * of a newer version or one older than `GUIDE_BASELINE_SCHEMA` is `unsupported`, anything invalid `invalid`. A new object; the input is not
 * changed.
 */
export function readGuideDocument(value: unknown): GuideDocumentRead {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return refused('invalid', ['A guide must be an object.'])
  const version = (value as Record<string, unknown>).guideSchemaVersion
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1)
    return refused('invalid', ['A guide needs a guide schema version.'])
  if (version > GUIDE_SCHEMA_VERSION)
    return refused('unsupported', [
      'This guide was saved by a newer version. Update the app to open it.',
    ])
  let upgraded: unknown
  try {
    upgraded = GUIDE_CHAIN.upgrade(value)
  } catch (error) {
    if (error instanceof UpgradeRefusal) return refused('unsupported', [error.message])
    throw error
  }
  const document = upgraded === value ? structuredClone(value) : upgraded
  const errors = guideDocumentErrors(document)
  return errors.length
    ? refused('invalid', errors)
    : { status: 'read', document: document as unknown as GuideDocument }
}
const refused = (code: 'invalid' | 'unsupported', errors: string[]): GuideDocumentRead => ({
  status: 'refused',
  code,
  errors,
})

/** The asset store files a guide's entries name (images of added and changed entries). */
export function guideAssetIds(guide: Pick<GuideDocument, 'added' | 'overrides'>): string[] {
  const ids = new Set<string>()
  for (const entry of guide.added) for (const image of entry.images ?? []) ids.add(image.assetId)
  for (const override of guide.overrides)
    for (const image of override.fields?.images ?? []) ids.add(image.assetId)
  return [...ids]
}

/**
 * A new company guide of `discipline`, at a new id and revision, version 1. With `starter` it
 * follows that starter (no entries of its own yet); without, it starts empty.
 */
export function createGuideDocument(options: {
  name: string
  discipline: string
  starter?: { id: string; version: number }
  added?: readonly GuideEntry[]
  documentId?: string
  now?: Date
}): GuideDocument {
  const added = structuredClone([...(options.added ?? [])])
  const assetIds = guideAssetIds({ added, overrides: [] })
  return {
    documentId: options.documentId ?? crypto.randomUUID(),
    name: options.name.trim(),
    kind: 'guide',
    guideSchemaVersion: GUIDE_SCHEMA_VERSION,
    revisionId: crypto.randomUUID(),
    parentRevisionId: null,
    modifiedAt: (options.now ?? new Date()).toISOString(),
    discipline: options.discipline,
    version: 1,
    ...(options.starter && { starter: { ...options.starter } }),
    added,
    overrides: [],
    ...(assetIds.length && { assetIds }),
  }
}

/**
 * `document` after `change` as one new revision: a new `revisionId` and `modifiedAt`, the parent
 * the old revision, `version` up by one, `assetIds` recomputed and empty `suggestions` dropped.
 * `change` edits a copy. Not validated here: the library refuses an invalid guide when it saves.
 */
export function reviseGuideDocument(
  document: GuideDocument,
  change: (draft: GuideDocument) => void,
  now = new Date(),
): GuideDocument {
  const draft = structuredClone(document)
  change(draft)
  if (draft.suggestions?.length === 0) delete draft.suggestions
  const assetIds = guideAssetIds(draft)
  if (assetIds.length) draft.assetIds = assetIds
  else delete draft.assetIds
  draft.parentRevisionId = document.revisionId
  draft.revisionId = crypto.randomUUID()
  draft.modifiedAt = now.toISOString()
  draft.version = document.version + 1
  return draft
}

/**
 * PG8: the guides of `guide`'s discipline changed so that `guide` is the default for new projects
 * (or, with `on` false, none of them is), each one new revision (`version` kept: the default is no
 * change to the guide's entries, so projects do not see it as updated). Only the guides that
 * change are returned, for the caller to save together (one step). Pure.
 */
export function setDefaultGuide(
  guides: readonly GuideDocument[],
  guide: Pick<GuideDocument, 'documentId' | 'discipline'>,
  on = true,
  now = new Date(),
): GuideDocument[] {
  const changed: GuideDocument[] = []
  for (const candidate of guides) {
    if (candidate.discipline !== guide.discipline) continue
    const wanted = on && candidate.documentId === guide.documentId
    if (!!candidate.default === wanted) continue
    const draft = structuredClone(candidate)
    if (wanted) draft.default = true
    else delete draft.default
    draft.parentRevisionId = candidate.revisionId
    draft.revisionId = crypto.randomUUID()
    draft.modifiedAt = now.toISOString()
    changed.push(draft)
  }
  return changed
}

/** The JSON of a guide as the library and `guide.json` in an `.auxx` hold it. */
export function serializeGuideDocument(document: GuideDocument): string {
  return JSON.stringify(document)
}
