/**
 * The Company directory: a library document of kind `directory` (`directorySchemaVersion` 1,
 * library records schema 13, `.auxx` format 9). The organization's companies and their people, one
 * directory per library (`companyDirectory`, `library.ts`). Stored whole in its library entry, as a
 * guide is (`src/persistence/library-store.ts`, `saveDirectory`).
 *
 *   { documentId, name, kind: 'directory', directorySchemaVersion: 1, revisionId,
 *     parentRevisionId, modifiedAt?, companies: Company[] }
 *
 *   Company: { id, name, tags?, address?, phone?, email?, website?, notes?, people: Person[] }
 *   Person: { id, name, title?, email?, phone?, notes? }
 *
 * - A project picks a company (and optionally people of it) with a role of its own
 *   (`ProjectContactPick`, project schema 15); a cost book vendor names its company (`companyId`,
 *   cost book schema 11). A company removed from the directory leaves those picks and links
 *   dangling; readers show them as missing.
 * - Company ids are unique in the directory, person ids within their company. Optional texts are
 *   absent rather than blank; `tags` present only with at least one.
 */
import { z } from 'zod'
import { RESERVED_IDS } from '../model/validation'
import { createUpgradeChain, UpgradeRefusal, type UpgradeStep } from '../upgrade-chain/chain'

/** The version written. */
export const DIRECTORY_SCHEMA_VERSION = 1

/** A person at a company (H23). */
export interface DirectoryPerson {
  id: string
  name: string
  title?: string
  email?: string
  phone?: string
  notes?: string
}

/** A company of the organization's directory (H23), with its people. */
export interface DirectoryCompany {
  id: string
  name: string
  /** Free tags ("GC", "Sub", "Supplier", "Architect"); present only with at least one. */
  tags?: string[]
  address?: string
  phone?: string
  email?: string
  website?: string
  notes?: string
  people: DirectoryPerson[]
}

export interface CompanyDirectoryDocument {
  documentId: string
  name: string
  kind: 'directory'
  directorySchemaVersion: typeof DIRECTORY_SCHEMA_VERSION
  revisionId: string
  parentRevisionId: string | null
  /** ISO 8601; the library lists it. */
  modifiedAt?: string
  companies: DirectoryCompany[]
}

/** The name a new directory gets. */
export const DEFAULT_DIRECTORY_NAME = 'Company directory'

const idSchema = z
  .string()
  .min(1)
  .max(200)
  .refine((id) => !RESERVED_IDS.includes(id) && id.trim() === id, 'Not a valid id.')
const nameSchema = z.string().trim().min(1).max(300)
const optionalText = z.string().trim().min(1).max(2000).optional()

const personSchema = z.strictObject({
  id: idSchema,
  name: nameSchema,
  title: optionalText,
  email: optionalText,
  phone: optionalText,
  notes: z.string().trim().min(1).max(20_000).optional(),
})

const companySchema = z
  .strictObject({
    id: idSchema,
    name: nameSchema,
    tags: z.array(z.string().trim().min(1).max(100)).min(1).optional(),
    address: optionalText,
    phone: optionalText,
    email: optionalText,
    website: optionalText,
    notes: z.string().trim().min(1).max(20_000).optional(),
    people: z.array(personSchema),
  })
  .refine(
    (company) => new Set(company.people.map((person) => person.id)).size === company.people.length,
    'Person ids must be unique within a company.',
  )

export const directoryDocumentSchema = z
  .strictObject({
    documentId: idSchema,
    name: z.string().trim().min(1),
    kind: z.literal('directory'),
    directorySchemaVersion: z.literal(DIRECTORY_SCHEMA_VERSION),
    revisionId: idSchema,
    parentRevisionId: idSchema.nullable(),
    modifiedAt: z.string().optional(),
    companies: z.array(companySchema),
  })
  .refine(
    (directory) =>
      new Set(directory.companies.map((company) => company.id)).size === directory.companies.length,
    'Company ids must be unique within a directory.',
  )

/** The errors of a directory at the current schema; empty when valid. */
export function directoryDocumentErrors(value: unknown): string[] {
  const read = directoryDocumentSchema.safeParse(value)
  return read.success
    ? []
    : read.error.issues.map((issue) =>
        issue.path.length
          ? `The company directory: ${issue.path.join('.')}: ${issue.message}`
          : `The company directory: ${issue.message}`,
      )
}

export const isDirectoryDocument = (value: unknown): value is CompanyDirectoryDocument =>
  directoryDocumentSchema.safeParse(value).success

/** What `readDirectoryDocument` gives: the directory at the current version, or why it is refused. */
export type DirectoryDocumentRead =
  | { status: 'read'; document: CompanyDirectoryDocument }
  | { status: 'refused'; code: 'invalid' | 'unsupported'; errors: string[] }

/** The oldest directory schema read: older ones are refused, unchanged. */
export const DIRECTORY_BASELINE_SCHEMA = DIRECTORY_SCHEMA_VERSION

export const DIRECTORY_STEPS = [] as const satisfies readonly UpgradeStep[]

/** The directory's upgrade chain (SU3); its `current` is `DIRECTORY_SCHEMA_VERSION`. */
export const DIRECTORY_CHAIN = createUpgradeChain<(typeof DIRECTORY_STEPS)[number]['id']>({
  versionKey: 'directorySchemaVersion',
  baseline: DIRECTORY_BASELINE_SCHEMA,
  steps: DIRECTORY_STEPS,
  noun: 'company directory',
})

/**
 * A stored or imported directory, upgraded to `DIRECTORY_SCHEMA_VERSION` through `DIRECTORY_CHAIN` and validated as a whole:
 * a directory of a newer version or one older than `DIRECTORY_BASELINE_SCHEMA` is `unsupported`, anything invalid `invalid`. A new object; the
 * input is not changed.
 */
export function readDirectoryDocument(value: unknown): DirectoryDocumentRead {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return refused('invalid', ['A company directory must be an object.'])
  const version = (value as Record<string, unknown>).directorySchemaVersion
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1)
    return refused('invalid', ['A company directory needs a directory schema version.'])
  if (version > DIRECTORY_SCHEMA_VERSION)
    return refused('unsupported', [
      'This company directory was saved by a newer version. Update the app to open it.',
    ])
  let upgraded: unknown
  try {
    upgraded = DIRECTORY_CHAIN.upgrade(value)
  } catch (error) {
    if (error instanceof UpgradeRefusal) return refused('unsupported', [error.message])
    throw error
  }
  const document = upgraded === value ? structuredClone(value) : upgraded
  const errors = directoryDocumentErrors(document)
  return errors.length
    ? refused('invalid', errors)
    : { status: 'read', document: document as unknown as CompanyDirectoryDocument }
}
const refused = (code: 'invalid' | 'unsupported', errors: string[]): DirectoryDocumentRead => ({
  status: 'refused',
  code,
  errors,
})

/** A new, empty directory at a new id and revision. */
export function createDirectoryDocument(
  options: { name?: string; documentId?: string; now?: Date } = {},
): CompanyDirectoryDocument {
  return {
    documentId: options.documentId ?? crypto.randomUUID(),
    name: options.name?.trim() || DEFAULT_DIRECTORY_NAME,
    kind: 'directory',
    directorySchemaVersion: DIRECTORY_SCHEMA_VERSION,
    revisionId: crypto.randomUUID(),
    parentRevisionId: null,
    modifiedAt: (options.now ?? new Date()).toISOString(),
    companies: [],
  }
}

/**
 * `document` after `change` as one new revision: a new `revisionId` and `modifiedAt`, the parent
 * the old revision. `change` edits a copy. Not validated here: the library refuses an invalid
 * directory when it saves.
 */
export function reviseDirectoryDocument(
  document: CompanyDirectoryDocument,
  change: (draft: CompanyDirectoryDocument) => void,
  now = new Date(),
): CompanyDirectoryDocument {
  const draft = structuredClone(document)
  change(draft)
  draft.parentRevisionId = document.revisionId
  draft.revisionId = crypto.randomUUID()
  draft.modifiedAt = now.toISOString()
  return draft
}

/** The JSON of a directory as the library and `directory.json` in an `.auxx` hold it. */
export function serializeDirectoryDocument(document: CompanyDirectoryDocument): string {
  return JSON.stringify(document)
}
