/**
 * The saved shape of a PDF template: a library document of kind `template` that carries parts of a
 * PDF's setup (conditions, the Takeoff Summary, layers, statuses, the Markups List, headers and
 * footers, saved scales and Tool Chest sets) under a name, applied to PDFs as a one-time copy (T3).
 *
 *   { documentId, name, kind: 'template', templateSchemaVersion: 16, revisionId,
 *     parentRevisionId, modifiedAt?, description?, sections: { conditions?, fields?,
 *     takeoffSummary?, layers?, statuses?, markupTypes?, markupsList?, headerFooters?, scales?,
 *     toolSets? },
 *     assetIds? }
 *
 * Kept in `src/persistence` because the library stores templates whole (small, inline, as sets)
 * and the desktop platform and the `.auxx` reader handle them, none of which may import `src/pdf`.
 * Here only the envelope is checked (`templateHeaderErrors`): the version, the identity, the
 * known section names and at least one section. The sections hold PDF records, which the PDF app
 * validates with its own validators (`src/pdf/template/model.ts`) before every save and when it
 * reads a template, as it does for a PDF document's body.
 *
 * `assetIds` (as a PDF document's header): the asset store files the template's Tool Chest sets
 * name (stamps, images), written by the PDF app with every save so the release scan
 * (`asset-release.ts`) and the `.auxx` writer keep them without reading the sections. Absent: none.
 */
import { isPlainObject, isSafeId, keysOf, RESERVED_IDS, unsupportedKeys } from '../model/validation'
import { createUpgradeChain, UpgradeRefusal, type UpgradeStep } from '../upgrade-chain/chain'

/**
 * The version written. Its history is in Git: on December 2, 2026 the version then written became
 * the oldest one read, and a later saved-format change appends its step to `TEMPLATE_STEPS`.
 */
export const TEMPLATE_SCHEMA_VERSION = 26
/** The oldest template schema read (SU13): older templates are refused, unchanged. */
export const TEMPLATE_BASELINE_SCHEMA = 26

export const TEMPLATE_STEPS = [] as const satisfies readonly UpgradeStep[]

export type TemplateStepId = (typeof TEMPLATE_STEPS)[number]['id']

/** The template's upgrade chain (SU3); its `current` is `TEMPLATE_SCHEMA_VERSION`. */
export const TEMPLATE_CHAIN = createUpgradeChain<TemplateStepId>({
  versionKey: 'templateSchemaVersion',
  baseline: TEMPLATE_BASELINE_SCHEMA,
  steps: TEMPLATE_STEPS,
  noun: 'template',
})

/** The sections a template may hold, in the order the dialogs list them. */
export const TEMPLATE_SECTIONS = [
  'conditions',
  'zoneSets',
  // Version 15: the template's fields, in place of `zoneSets`, which only a template read before
  // its upgrade holds.
  'fields',
  'takeoffSummary',
  'layers',
  'statuses',
  'markupTypes',
  'markupsList',
  'headerFooters',
  'scales',
  'toolSets',
] as const
export type TemplateSectionName = (typeof TEMPLATE_SECTIONS)[number]

/** The names shown for the sections (dialogs, chips). */
export const TEMPLATE_SECTION_LABELS: Readonly<Record<TemplateSectionName, string>> = Object.freeze(
  {
    conditions: 'Conditions',
    // Read before template version 15 only; an upgraded template never holds it.
    zoneSets: 'Zone sets',
    fields: 'Fields',
    takeoffSummary: 'Takeoff Summary',
    layers: 'Layers',
    statuses: 'Statuses',
    markupTypes: 'Markup types',
    markupsList: 'Markups List',
    headerFooters: 'Headers and footers',
    scales: 'Scales',
    toolSets: 'Tool Chest sets',
  },
)

/**
 * A template as the library sees it: the envelope, with the sections unread (`unknown`). The PDF
 * app's `PdfTemplateDocument` is the same document with typed sections.
 */
export interface StoredTemplateDocument {
  documentId: string
  name: string
  kind: 'template'
  templateSchemaVersion: typeof TEMPLATE_SCHEMA_VERSION
  revisionId: string
  parentRevisionId: string | null
  /** ISO 8601; the library lists it. */
  modifiedAt?: string
  /** Shown in the library and the Apply dialog. */
  description?: string
  /** Every section is optional; a template holds at least one. */
  sections: Partial<Record<TemplateSectionName, unknown>>
  /** The asset store files the sections name (Tool Chest stamps, images); absent: none. */
  assetIds?: string[]
}

export const TEMPLATE_DOCUMENT_KEYS = keysOf<StoredTemplateDocument>()([
  'documentId',
  'name',
  'kind',
  'templateSchemaVersion',
  'revisionId',
  'parentRevisionId',
  'modifiedAt',
  'description',
  'sections',
  'assetIds',
])

const SHA256_HEX = /^[0-9a-f]{64}$/

/**
 * The envelope errors of a template at the current `templateSchemaVersion`; empty when valid.
 * Exact keys; the sections are checked by name only (the PDF app validates their content).
 */
export function templateHeaderErrors(value: unknown): string[] {
  if (!isPlainObject(value)) return ['A template must be an object.']
  const errors: string[] = []
  const extra = unsupportedKeys(value, TEMPLATE_DOCUMENT_KEYS)
  if (extra.length) errors.push(`A template has unsupported fields: ${extra.join(', ')}.`)
  if (value.kind !== 'template') errors.push('A template must have kind "template".')
  if (!isSafeId(value.documentId) || RESERVED_IDS.includes(value.documentId))
    errors.push('A template needs a valid document id.')
  if (typeof value.name !== 'string' || !value.name.trim()) errors.push('A template needs a name.')
  if (value.templateSchemaVersion !== TEMPLATE_SCHEMA_VERSION)
    errors.push(`A template needs template schema version ${TEMPLATE_SCHEMA_VERSION}.`)
  if (!isSafeId(value.revisionId)) errors.push('A template needs a revision id.')
  if (value.parentRevisionId !== null && !isSafeId(value.parentRevisionId))
    errors.push('A template’s parent revision must be an id or null.')
  if (value.modifiedAt !== undefined && typeof value.modifiedAt !== 'string')
    errors.push('A template’s modified time must be text.')
  if (value.description !== undefined && typeof value.description !== 'string')
    errors.push('A template’s description must be text.')
  if (
    value.assetIds !== undefined &&
    (!Array.isArray(value.assetIds) ||
      !value.assetIds.every((id) => typeof id === 'string' && SHA256_HEX.test(id)))
  )
    errors.push('A template’s asset ids must be SHA-256 hex.')
  const sections = value.sections
  if (!isPlainObject(sections)) errors.push('A template needs its sections.')
  else {
    const unknown = unsupportedKeys(sections, TEMPLATE_SECTIONS)
    if (unknown.length) errors.push(`A template has unknown sections: ${unknown.join(', ')}.`)
    const present = TEMPLATE_SECTIONS.filter((name) => sections[name] !== undefined)
    if (!present.length) errors.push('A template needs at least one section.')
  }
  return errors
}

export const isTemplateHeader = (value: unknown): value is StoredTemplateDocument =>
  templateHeaderErrors(value).length === 0

/** The sections a template holds, in `TEMPLATE_SECTIONS` order. */
export const templateSectionNames = (
  document: Pick<StoredTemplateDocument, 'sections'>,
): TemplateSectionName[] =>
  TEMPLATE_SECTIONS.filter((name) => document.sections[name] !== undefined)

/** What `readTemplateHeader` gives: the template at the current version, or why it is refused. */
export type TemplateDocumentRead =
  | { status: 'read'; document: StoredTemplateDocument }
  | { status: 'refused'; code: 'invalid' | 'unsupported'; errors: string[] }

/**
 * A stored or imported template, upgraded to `TEMPLATE_SCHEMA_VERSION` through `TEMPLATE_CHAIN`
 * with its envelope checked: a template of a newer version or one older than
 * `TEMPLATE_BASELINE_SCHEMA` is `unsupported`, an invalid envelope `invalid`. A new object; the
 * input is not changed.
 */
export function readTemplateHeader(value: unknown): TemplateDocumentRead {
  if (!isPlainObject(value)) return refused('invalid', ['A template must be an object.'])
  const version = value.templateSchemaVersion
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1)
    return refused('invalid', ['A template needs a template schema version.'])
  if (version > TEMPLATE_SCHEMA_VERSION)
    return refused('unsupported', [
      'This template was saved by a newer version. Update the app to use it.',
    ])
  let upgraded: unknown
  try {
    upgraded = TEMPLATE_CHAIN.upgrade(value)
  } catch (error) {
    if (error instanceof UpgradeRefusal) return refused('unsupported', [error.message])
    throw error
  }
  const document = upgraded === value ? structuredClone(value) : upgraded
  const errors = templateHeaderErrors(document)
  return errors.length
    ? refused('invalid', errors)
    : { status: 'read', document: document as StoredTemplateDocument }
}
const refused = (code: 'invalid' | 'unsupported', errors: string[]): TemplateDocumentRead => ({
  status: 'refused',
  code,
  errors,
})

/** A new template with `sections`, at a new id and revision. */
export function createTemplateDocument<S extends StoredTemplateDocument['sections']>(options: {
  name: string
  sections: S
  description?: string
  assetIds?: readonly string[]
  documentId?: string
  now?: Date
}): StoredTemplateDocument & { sections: S } {
  const description = options.description?.trim()
  return {
    documentId: options.documentId ?? globalThis.crypto.randomUUID(),
    name: options.name.trim(),
    kind: 'template',
    templateSchemaVersion: TEMPLATE_SCHEMA_VERSION,
    revisionId: globalThis.crypto.randomUUID(),
    parentRevisionId: null,
    modifiedAt: (options.now ?? new Date()).toISOString(),
    ...(description && { description }),
    sections: structuredClone(options.sections),
    ...(options.assetIds?.length && { assetIds: [...new Set(options.assetIds)] }),
  }
}

/**
 * `document` after `change` as one new revision (`parentRevisionId` the old one, a new
 * `revisionId` and `modifiedAt`); `change` edits a copy. A blank description and empty `assetIds`
 * are dropped. Not validated here: the library refuses an invalid envelope when it saves.
 */
export function reviseTemplateDocument<T extends StoredTemplateDocument>(
  document: T,
  change: (draft: T) => void,
  now = new Date(),
): T {
  const draft = structuredClone(document)
  change(draft)
  if (draft.description !== undefined && !draft.description.trim()) delete draft.description
  if (draft.assetIds?.length === 0) delete draft.assetIds
  draft.parentRevisionId = document.revisionId
  draft.revisionId = globalThis.crypto.randomUUID()
  draft.modifiedAt = now.toISOString()
  return draft
}

/** The JSON of a template as the library and `template.json` in an `.auxx` hold it. */
export function serializeTemplateDocument(document: StoredTemplateDocument): string {
  return JSON.stringify(document)
}

/** Reads a template in full, sections included: the PDF app's `readTemplateDocument`. */
export type TemplateFullRead = (value: unknown) => Promise<TemplateDocumentRead>

let templateFullRead: TemplateFullRead | null = null

/**
 * Sets the full reader. This module checks the envelope only and the builder, the Estimator and the
 * shell cannot import `src/pdf` (`design-app-not-pdf`), so the router, which can, lends it. The
 * embed never does: it lists no templates.
 */
export function setTemplateFullRead(read: TemplateFullRead | null): void {
  templateFullRead = read
}

/**
 * Template `value` as an export writes it, or why it is refused: what `importAuxx` would refuse is
 * refused here, as the PDF app's export does. The envelope alone where no full reader was lent.
 */
export const readTemplateForExport = (value: unknown): Promise<TemplateDocumentRead> =>
  templateFullRead ? templateFullRead(value) : Promise.resolve(readTemplateHeader(value))
