/**
 * Takeoff guide entries and layers. Design-free: this folder imports nothing of `src/` but itself
 * (the `guides-design-free` rule in `.dependency-cruiser.cjs`), so the PDF app, the Estimator, the
 * library and the agent tools all read the same shapes.
 *
 * A **guide** covers one discipline and holds typed **entries**. Guides stack in three layers:
 *
 *   1. the Auxx **starter** (shipped data, `starters/`, read only);
 *   2. the **company** guide (a library document of kind `guide`, `document.ts`): entries it adds,
 *      and per entry only the fields it changed from the starter (`GuideEntryOverride`);
 *   3. the **project** layer on the Set (or a PDF outside a Set): the same `GuideLayer` shape over
 *      the merged company guide.
 *
 * `merge.ts` stacks them; `select.ts` answers what applies to a takeoff.
 *
 * Every shape has a zod schema, strict (unknown keys refuse the whole document, as every saved
 * shape of the builder), checked against its interface at compile time.
 */
import { z } from 'zod'
import { type DrawingPhase, drawingPhaseSchema } from './phase'

// Identifiers ---------------------------------------------------------------------------------

const RESERVED = new Set(['__proto__', 'constructor', 'prototype'])
/** A stable id: non-blank text, not a reserved object key (as `isSafeId` of the model). */
export const guideIdSchema = z
  .string()
  .min(1)
  .max(200)
  .refine((id) => !RESERVED.has(id) && id.trim() === id, 'Not a valid id.')

/**
 * An entry id, stable across layers and versions: letters, digits, `.`, `_` and `-`, starting with
 * a letter or digit. Starter ids carry their discipline's prefix, so ids stay unique when a
 * condition links entries of several guides.
 */
export const GUIDE_ENTRY_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
export const guideEntryIdSchema = z.string().regex(GUIDE_ENTRY_ID, 'Not a valid guide entry id.')

/**
 * A discipline id: lowercase letters, digits and `-` (`concrete`, `rebar`, `formwork`). Open:
 * a company may write a guide for a discipline the app has no label for.
 */
export const GUIDE_DISCIPLINE = /^[a-z][a-z0-9-]{0,39}$/
export const guideDisciplineSchema = z.string().regex(GUIDE_DISCIPLINE, 'Not a discipline id.')

/** Labels of the disciplines the app knows; any other id is shown as written. */
export const GUIDE_DISCIPLINE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  concrete: 'Concrete',
  rebar: 'Rebar',
  formwork: 'Formwork',
  masonry: 'Masonry',
  earthwork: 'Earthwork',
})
export const guideDisciplineLabel = (discipline: string): string =>
  GUIDE_DISCIPLINE_LABELS[discipline] ??
  discipline.charAt(0).toUpperCase() + discipline.slice(1).replaceAll('-', ' ')

/** A formula input's name: an identifier the formula engine reads bare (`embedsPerLF`). */
export const GUIDE_INPUT_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

const SHA256_HEX = /^[0-9a-f]{64}$/
const text = z.string().trim().min(1)

// Entries -------------------------------------------------------------------------------------

/** The kinds of entry (the plan's table "The model"). */
export const GUIDE_ENTRY_KINDS = [
  'procedure',
  'measurement-rule',
  'assumption',
  'checklist-item',
  'term',
  'example',
] as const
export type GuideEntryKind = (typeof GUIDE_ENTRY_KINDS)[number]
export const guideEntryKindSchema = z.enum(GUIDE_ENTRY_KINDS)

/** Singular and plural labels (the editor's sidebar sections, the agent's index). */
export const GUIDE_ENTRY_KIND_LABELS: Readonly<
  Record<GuideEntryKind, { one: string; many: string }>
> = Object.freeze({
  procedure: { one: 'Procedure', many: 'Procedures' },
  'measurement-rule': { one: 'Measurement rule', many: 'Measurement rules' },
  assumption: { one: 'Assumption', many: 'Assumptions' },
  'checklist-item': { one: 'Checklist item', many: 'Checklist' },
  term: { one: 'Term', many: 'Terms' },
  example: { one: 'Example', many: 'Examples' },
})

/** The kinds that become checklist items of a takeoff (the plan's "The checklist"). */
export const CHECKLIST_ENTRY_KINDS: readonly GuideEntryKind[] = ['checklist-item', 'assumption']

/** A category set and (optionally) the values an entry applies to; names as the takeoff shows them. */
export interface GuideCategoryMatch {
  /** The category set's name ("Edge type", "Level"). */
  set: string
  /** The values; absent or empty: any value of the set. */
  values?: string[]
}
const categoryMatchSchema = z.strictObject({ set: text, values: z.array(text).optional() })

/**
 * When an entry applies. Every list is optional; an absent or empty list does not restrict.
 * `phases`: the drawing phases (TG3); `elements`: element keywords and aliases ("slab edge",
 * "depression"), matched loosely (`select.ts`); `conditions`: condition names ("Slab edge"); a
 * condition's own `guideEntryIds` link entries too (templates); `categories`: category values from
 * takeoff categories.
 */
export interface GuideAppliesWhen {
  phases?: DrawingPhase[]
  elements?: string[]
  conditions?: string[]
  categories?: GuideCategoryMatch[]
}
const appliesWhenSchema = z.strictObject({
  phases: z.array(drawingPhaseSchema).optional(),
  elements: z.array(text).optional(),
  conditions: z.array(text).optional(),
  categories: z.array(categoryMatchSchema).optional(),
})

/** A cost book assembly an entry links to; `costBookId` absent: any book with that code. */
export interface GuideAssemblyLink {
  costBookId?: string
  assemblyCode: string
}
const assemblyLinkSchema = z.strictObject({
  costBookId: guideIdSchema.optional(),
  assemblyCode: text,
})

/** Links of an entry: cost book assemblies and other entries (by id). */
export interface GuideLinks {
  assemblies?: GuideAssemblyLink[]
  entries?: string[]
}
const linksSchema = z.strictObject({
  assemblies: z.array(assemblyLinkSchema).optional(),
  entries: z.array(guideEntryIdSchema).optional(),
})

/** An image from the asset store (examples; any entry may hold one). */
export interface GuideImage {
  /** SHA-256 of the file in lowercase hex: the asset store key. */
  assetId: string
  caption?: string
}
const imageSchema = z.strictObject({
  assetId: z.string().regex(SHA256_HEX, 'An image needs an asset id (SHA-256 hex).'),
  caption: z.string().optional(),
})

/**
 * An assumption's allowance (TG8): a formula on the shared formula engine (`src/formula`, a
 * `takeoff` dialect with `length`, `area`, `volume` and `count` by condition and category values,
 * added by `TG-4`) over the takeoff and the entry's named inputs. Saved as text; evaluated when an
 * item is resolved as Assumed.
 */
export interface GuideAllowance {
  /** `length("Slab edge", EdgeType = "Glazing system") * embedsPerLF + …` */
  formula: string
  /** The unit of the result ("ea", "LF"); absent: a number. */
  unit?: string
  /** The condition the allowance row is written to; absent: chosen when resolved. */
  condition?: string
}
const allowanceSchema = z.strictObject({
  formula: text,
  unit: text.optional(),
  condition: text.optional(),
})

/** A named input of an allowance formula, editable per company and per project. */
export interface GuideInput {
  /** The name the formula reads (`embedsPerLF`). */
  name: string
  /** Absent: not set yet (the allowance cannot be evaluated until it is). */
  value?: number
  unit?: string
  note?: string
}
const inputSchema = z.strictObject({
  name: z.string().regex(GUIDE_INPUT_NAME, 'Not a valid input name.'),
  value: z.number().finite().optional(),
  unit: text.optional(),
  note: z.string().optional(),
})

/**
 * What a qualification variant needs of the Set: disciplines its members have (`setHas`) or lack
 * (`setLacks`), as the Set's member disciplines (`architectural`, `structural`, …).
 */
export interface GuideQualificationWhen {
  setHas?: string[]
  setLacks?: string[]
}
/** An assumption's qualification text, as it reaches the proposal (ES-4 scope notes). */
export interface GuideQualification {
  text: string
  /** Texts used instead when their condition holds; the first that holds wins. */
  variants?: { when: GuideQualificationWhen; text: string }[]
}
const qualificationSchema = z.strictObject({
  text: z.string(),
  variants: z
    .array(
      z.strictObject({
        when: z.strictObject({
          setHas: z.array(text).optional(),
          setLacks: z.array(text).optional(),
        }),
        text: z.string(),
      }),
    )
    .optional(),
})

/**
 * A category set an assumption's formula needs ("Edge type": Glazing system, Exterior other, …),
 * added to the takeoff's category sets when the guide applies, as a template adds its sets.
 */
export interface GuideCategorySet {
  name: string
  values: string[]
  note?: string
  /**
   * What the set's values are given to in the takeoff: takeoff objects, the edges of areas,
   * perimeters and Linear segments, or both. Absent: objects.
   */
  appliesTo?: GuideCategorySetAppliesTo
}
/** What a declared category set's values are given to (the PDF's `PdfZoneSetAppliesTo`). */
export const GUIDE_CATEGORY_SET_APPLIES_TO = ['objects', 'edges', 'both'] as const
export type GuideCategorySetAppliesTo = (typeof GUIDE_CATEGORY_SET_APPLIES_TO)[number]
const categorySetSchema = z.strictObject({
  name: text,
  values: z.array(text),
  note: z.string().optional(),
  appliesTo: z.enum(GUIDE_CATEGORY_SET_APPLIES_TO).optional(),
})

/**
 * One guide entry. `id`, `kind` and the content fields; the assumption fields (`allowance`,
 * `inputs`, `qualification`, `categorySets`) only on assumptions. `needsOwner` marks starter text
 * that is a placeholder awaiting the owner's own.
 */
export interface GuideEntry {
  id: string
  kind: GuideEntryKind
  title: string
  /** One line: what the agent sees in the index. */
  summary: string
  /** Markdown. */
  body: string
  appliesWhen?: GuideAppliesWhen
  links?: GuideLinks
  images?: GuideImage[]
  allowance?: GuideAllowance
  inputs?: GuideInput[]
  qualification?: GuideQualification
  categorySets?: GuideCategorySet[]
  needsOwner?: true
}

/** The fields a layer may change on an entry of the layer below (per field, TG9). */
export const GUIDE_ENTRY_FIELDS = [
  'title',
  'summary',
  'body',
  'appliesWhen',
  'links',
  'images',
  'allowance',
  'inputs',
  'qualification',
  'categorySets',
] as const
export type GuideEntryField = (typeof GUIDE_ENTRY_FIELDS)[number]
/** Fields only assumptions carry. */
export const ASSUMPTION_FIELDS: readonly GuideEntryField[] = [
  'allowance',
  'inputs',
  'qualification',
  'categorySets',
]

/** Values of some entry fields: a layer's changes, or what it saw of the layer below. */
export type GuideEntryPatch = Partial<Pick<GuideEntry, GuideEntryField>>

const patchShape = {
  title: text,
  summary: z.string(),
  body: z.string(),
  appliesWhen: appliesWhenSchema,
  links: linksSchema,
  images: z.array(imageSchema),
  allowance: allowanceSchema,
  inputs: z.array(inputSchema),
  qualification: qualificationSchema,
  categorySets: z.array(categorySetSchema),
}

const uniqueInputs = (inputs: GuideInput[] | undefined) =>
  !inputs || new Set(inputs.map((input) => input.name)).size === inputs.length

export const guideEntrySchema = z
  .strictObject({
    id: guideEntryIdSchema,
    kind: guideEntryKindSchema,
    ...patchShape,
    appliesWhen: patchShape.appliesWhen.optional(),
    links: patchShape.links.optional(),
    images: patchShape.images.optional(),
    allowance: patchShape.allowance.optional(),
    inputs: patchShape.inputs.optional(),
    qualification: patchShape.qualification.optional(),
    categorySets: patchShape.categorySets.optional(),
    needsOwner: z.literal(true).optional(),
  })
  .refine(
    (entry) =>
      entry.kind === 'assumption' ||
      ASSUMPTION_FIELDS.every((field) => entry[field as keyof typeof entry] === undefined),
    'Only assumptions carry an allowance, inputs, a qualification or category sets.',
  )
  .refine((entry) => uniqueInputs(entry.inputs), 'Input names must be unique.')

/** A partial entry: the fields a layer changed. */
export const guideEntryPatchSchema = z.strictObject({
  title: patchShape.title.optional(),
  summary: patchShape.summary.optional(),
  body: patchShape.body.optional(),
  appliesWhen: patchShape.appliesWhen.optional(),
  links: patchShape.links.optional(),
  images: patchShape.images.optional(),
  allowance: patchShape.allowance.optional(),
  inputs: patchShape.inputs.optional(),
  qualification: patchShape.qualification.optional(),
  categorySets: patchShape.categorySets.optional(),
})

// Layers --------------------------------------------------------------------------------------

/**
 * A layer's change to an entry of the layer below (the starter, for a company guide; the merged
 * company guide, for a project layer), by the entry's id:
 *
 * - `fields`: the fields this layer changed, with their new values (only what differs is saved);
 * - `seen`: the lower layer's values of those same fields when they were changed, so the merge
 *   can say "starter changed since your edit" per field (TG9) and the diff dialog can show what
 *   changed; a field in `fields` always has its `seen` value (`null` when the lower entry had none);
 * - `seenVersion`: the lower guide's version when the last field was changed;
 * - `off`: the entry is switched off at this layer.
 *
 * An override whose entry the lower layer no longer has is kept and reported (`MergedGuide.orphans`).
 */
export interface GuideEntryOverride {
  id: string
  fields?: GuideEntryPatch
  seen?: { [K in GuideEntryField]?: GuideEntry[K] | null }
  seenVersion?: number
  off?: true
}
const seenSchema = z.strictObject(
  Object.fromEntries(
    GUIDE_ENTRY_FIELDS.map((field) => [field, patchShape[field].nullable().optional()]),
  ) as { [K in GuideEntryField]: z.ZodOptional<z.ZodNullable<(typeof patchShape)[K]>> },
)
export const guideEntryOverrideSchema = z
  .strictObject({
    id: guideEntryIdSchema,
    fields: guideEntryPatchSchema.optional(),
    seen: seenSchema.optional(),
    seenVersion: z.number().int().min(0).optional(),
    off: z.literal(true).optional(),
  })
  .refine(
    (override) =>
      Object.keys(override.fields ?? {}).every((field) =>
        Object.hasOwn(override.seen ?? {}, field),
      ),
    'Every changed field needs the value it replaced (seen).',
  )

/** What one layer adds and changes. */
export interface GuideLayer {
  /** Entries this layer adds, in their order (after the layer below's). */
  added: GuideEntry[]
  /** Changes to entries of the layers below, one per entry id. */
  overrides: GuideEntryOverride[]
}
const layerShape = {
  added: z.array(guideEntrySchema),
  overrides: z.array(guideEntryOverrideSchema),
}
const uniqueIds = (layer: { added: { id: string }[]; overrides: { id: string }[] }) =>
  new Set(layer.added.map((entry) => entry.id)).size === layer.added.length &&
  new Set(layer.overrides.map((override) => override.id)).size === layer.overrides.length &&
  !layer.overrides.some((override) => layer.added.some((entry) => entry.id === override.id))
export const guideLayerSchema = z
  .strictObject(layerShape)
  .refine(uniqueIds, 'Entry ids must be unique within a layer.')

/**
 * The project layer of one discipline, on a Set (set schema 7) or a PDF outside a Set
 * (`pdfSchemaVersion` 29): notes for this job and entries switched off here.
 *
 * `guideId` (project schema 31): the workspace guide of the project's list
 * (`TakeoffGuideState.used`) the layer changes; present exactly when the state has a list. A PDF's
 * layer, and a project's before its list is resolved (`resolveProjectGuides`), has none and is
 * found by `discipline`, which is kept for reading.
 */
export interface GuideProjectLayer extends GuideLayer {
  discipline: string
  guideId?: string
}
export const guideProjectLayerSchema = z
  .strictObject({
    discipline: guideDisciplineSchema,
    guideId: guideIdSchema.optional(),
    ...layerShape,
  })
  .refine(uniqueIds, 'Entry ids must be unique within a layer.')

// Suggestions ---------------------------------------------------------------------------------

/**
 * A suggested change to a company guide (`propose_guide_change`): never applied by the agent; an
 * admin accepts (it becomes a company entry or change), edits then accepts, or dismisses. `add`
 * carries `entry`; `edit` carries `entryId` and `fields`; `off` carries `entryId`.
 */
export interface GuideSuggestion {
  id: string
  change: 'add' | 'edit' | 'off'
  entryId?: string
  entry?: GuideEntry
  fields?: GuideEntryPatch
  reason: string
  /** A page and markups showing the case. */
  example?: { documentId: string; pageId?: string; markupIds?: string[] }
  /** Who proposed it (the agent client's name, a person). */
  by?: string
  /** ISO 8601. */
  at: string
}
export const guideSuggestionSchema = z
  .strictObject({
    id: guideIdSchema,
    change: z.enum(['add', 'edit', 'off']),
    entryId: guideEntryIdSchema.optional(),
    entry: guideEntrySchema.optional(),
    fields: guideEntryPatchSchema.optional(),
    reason: z.string(),
    example: z
      .strictObject({
        documentId: guideIdSchema,
        pageId: guideIdSchema.optional(),
        markupIds: z.array(guideIdSchema).optional(),
      })
      .optional(),
    by: z.string().optional(),
    at: z.string().min(1),
  })
  .refine(
    (s) =>
      s.change === 'add'
        ? s.entry !== undefined && s.entryId === undefined && s.fields === undefined
        : s.entryId !== undefined &&
          s.entry === undefined &&
          (s.change === 'edit' ? s.fields !== undefined : s.fields === undefined),
    'A suggestion to add carries an entry; to edit, an entry id and fields; to switch off, an entry id.',
  )

// Compile-time checks: each schema's output is its interface. --------------------------------

type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never
const same = <A, B>(_: Same<A, B>) => {}
same<z.infer<typeof guideEntrySchema>, GuideEntry>(true)
same<z.infer<typeof guideEntryPatchSchema>, GuideEntryPatch>(true)
same<z.infer<typeof guideLayerSchema>, GuideLayer>(true)
same<z.infer<typeof guideProjectLayerSchema>, GuideProjectLayer>(true)
same<z.infer<typeof guideSuggestionSchema>, GuideSuggestion>(true)
same<z.infer<typeof guideEntryOverrideSchema>, GuideEntryOverride>(true)

/** The messages of a zod failure as the builder's validators list errors (`where: message`). */
export function zodErrors(error: z.ZodError, what: string): string[] {
  return error.issues.map((issue) =>
    issue.path.length
      ? `${what}: ${issue.path.join('.')}: ${issue.message}`
      : `${what}: ${issue.message}`,
  )
}
