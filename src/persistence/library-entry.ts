/**
 * The library's document kinds (PDF-1 brief, decisions 2 and 7). The repository stores designs and
 * PDF documents in one collection; it validates a design in full and a PDF document only by the
 * header every PDF entry carries. The PDF app (`src/pdf`) validates and upgrades the whole PDF
 * document when it reads it and before every write. Nothing here imports `src/pdf`
 * (`design-app-not-pdf`).
 */
import type { CostBookSummary, EstimateBidSummary, EstimateRevisionOf } from './estimator-entry'
import { isPlainObject, RESERVED_IDS } from '../model/validation'

/**
 * `set` (PDF-5 plan; library records schema 5, `.auxx` format 3): a list of member PDF documents
 * (`set-document.ts`), opened by the PDF app. `template` (library records schema 7, `.auxx` format
 * 4): a PDF template (`template-document.ts`), applied by the PDF app and never opened in a viewer.
 * `cost-book` and `estimate` (library records schema 9, `.auxx` format 5): the Estimator's
 * documents, a header in the library and the body in the body store (`estimator-entry.ts`). The two
 * apps' own kinds are `AppKind`. `guide` (library records schema 10, `.auxx` format 6): a company
 * takeoff guide (`src/guides/document.ts`), stored whole as a template is. `board` (library records
 * schema 11, `.auxx` format 7): a detail board (`src/board/document.ts`), stored whole as a guide
 * is and opened in the PDF app as a tab. `directory` (library records schema 13, `.auxx` format 9):
 * the Company directory (`src/directory/document.ts`), one per library, stored whole as a guide is.
 */
const SHA256_HEX = /^[0-9a-f]{64}$/
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0

export type DocumentKind =
  | 'design'
  | 'pdf'
  | 'project'
  | 'template'
  | 'cost-book'
  | 'estimate'
  | 'guide'
  | 'board'
  | 'directory'
export const DOCUMENT_KINDS: readonly DocumentKind[] = [
  'design',
  'pdf',
  'project',
  'template',
  'cost-book',
  'estimate',
  'guide',
  'board',
  'directory',
]
/** The kinds an app shows as its own document: the last open document, the app switcher. */
export type AppKind = 'design' | 'pdf'

/**
 * Why a stored entry cannot be opened: saved by an older version than this build reads, by a newer
 * one, or damaged (it fails its checks, whatever its version).
 */
export type UnreadableReason = 'older' | 'newer' | 'damaged'

/**
 * A stored entry this build cannot open (SU12, SU13): kept unchanged and left out of the listing,
 * shown in the Library's "Can't open" group with Download and Delete. `kind` is `unknown` for an
 * entry that does not even name a kind; `pattern` for an entry of the pattern library.
 */
export interface UnreadableEntry {
  id: string
  name: string
  kind: DocumentKind | 'pattern' | 'unknown'
  reason: UnreadableReason
  /** When it was last saved, from the stored value (ISO text), or null when it does not say. */
  savedAt: string | null
}

/**
 * What the repository reads of every stored PDF document; the rest of the document is opaque
 * here. `revisionId` is new with every committed change, as a design's, so cross-tab conflicts
 * work per document as today. `modifiedAt` (ISO 8601) is optional and only listed.
 */
export interface PdfEntryHeader {
  documentId: string
  name: string
  kind: 'pdf'
  pdfSchemaVersion: number
  revisionId: string
  modifiedAt?: string
  source: {
    /** SHA-256 of the PDF's bytes in lowercase hex: the key in the asset store. */
    assetId: string
    fileName: string
    byteLength: number
    /** The derived drawing copy, checked by the PDF document's validation. */
    drawingAssetId?: string
  }
}

/**
 * A stored PDF document as the repository sees it: the header plus fields it keeps unread. In the
 * collection the header may also hold `assetIds` (`PDF_ENTRY_HEADER_KEYS`): the other asset store
 * files the document names (the derived drawing copy, original appearances, stamp and image files),
 * written by the PDF app with every save (`savePdf`) so the release scan (`asset-release.ts`) keeps
 * them without reading the body. Header only: the stored body never holds it. Absent: the source
 * only (documents saved before PDF-4).
 */
export type StoredPdfDocument = PdfEntryHeader & Record<string, unknown>

/**
 * A folder of the library (library folders; records schema 6): flat, only grouping the documents
 * that name it (`folderId` on their entry, not in the document, so moving one gives no new
 * revision). The folders' order is that of the collection's `folders`.
 */
export interface LibraryFolder {
  id: string
  name: string
}

/**
 * The cloud document a library entry is the working copy of (library records schema 8). On the
 * entry, not in the document, so `.auxx` files never carry it and setting it gives no new revision.
 * `revision` is the last revision the server confirmed, and `revisionId` the local revision that
 * server revision holds: the working copy has changes not yet pushed exactly when its document's
 * `revisionId` differs (the offline queue survives a reload).
 */
export interface CloudLink {
  orgId: string
  documentId: string
  revision: number
  revisionId: string
}

export const CLOUD_LINK_KEYS = ['orgId', 'documentId', 'revision', 'revisionId'] as const

/** Whether `value` is a valid `CloudLink` with exactly its keys. */
export function isCloudLink(value: unknown): value is CloudLink {
  return (
    isPlainObject(value) &&
    Object.keys(value).every((key) => (CLOUD_LINK_KEYS as readonly string[]).includes(key)) &&
    text(value.orgId) &&
    text(value.documentId) &&
    text(value.revisionId) &&
    typeof value.revision === 'number' &&
    Number.isSafeInteger(value.revision) &&
    value.revision >= 1
  )
}

/** One row of the library: what the library lists for either kind. */
export interface LibraryEntry {
  id: string
  kind: DocumentKind
  name: string
  trashed: boolean
  /**
   * An archived set (sets dialog): left out of the pickers, the choice of a document's set and the
   * Sets view, still opened and edited. On the entry, not in the set, so no set schema step and no
   * new revision; only sets carry it.
   */
  archived?: true
  /** The folder the document is listed in; absent: at the top of the library. */
  folderId?: string
  /** The cloud document this entry is the working copy of; absent: a local document. */
  cloud?: CloudLink
  /** ISO 8601, or null when the document does not save one (designs). */
  modifiedAt: string | null
  /** A template applied to every PDF created in the library (at most one). */
  defaultForNewPdfs?: true
  /** An estimate's Bids view summary (CQ13), from its header; absent before its first save. */
  bid?: EstimateBidSummary
  /** `ES-5`: a saved revision of another estimate (read only), from its header. */
  revisionOf?: EstimateRevisionOf
  /** A cost book's Cost books table summary (SF12), from its header; absent before `LSF-3`. */
  bookSummary?: CostBookSummary
  /** The cost books an estimate names (SF12: Used by), from its header. */
  bookIds?: string[]
  /**
   * A design that is a family document or a template: `family` while the design holds
   * `familyDocument`, `template` while it holds `templateDocument`, so lists filter without opening
   * it. Designs only; absent: an ordinary design (every design saved before family documents).
   */
  role?: LibraryEntryRole
}

/** The roles a design entry can have (FL35, DTM10). */
export type LibraryEntryRole = 'family' | 'template'

/**
 * The role of a design entry from its stored design (FL35, DTM10): `family` when the design holds a
 * `familyDocument` object, `template` when it holds a `templateDocument` object, else undefined.
 * Any other kind has none. The design need not be validated (a listing does not parse bodies):
 * only the fields' presence is read (the validator refuses a design with both).
 */
export function designEntryRole(
  kind: DocumentKind,
  document: unknown,
): LibraryEntryRole | undefined {
  if (kind !== 'design' || !isPlainObject(document)) return undefined
  if (isPlainObject(document.familyDocument)) return 'family'
  if (isPlainObject(document.templateDocument)) return 'template'
  return undefined
}

/** A design entry's `role` field from its stored design (`designEntryRole`), absent for none. */
export function designEntryRoleField(
  kind: DocumentKind,
  document: unknown,
): { role?: LibraryEntryRole } {
  const role = designEntryRole(kind, document)
  return role ? { role } : {}
}

/**
 * Whether `role` is acceptable on a stored entry of `kind` (FL35, DTM10): absent, or `family` or
 * `template` on a design. Anything else is refused by the reader as a corrupt entry.
 */
export const isEntryRoleValid = (kind: unknown, role: unknown): boolean =>
  role === undefined || ((role === 'family' || role === 'template') && kind === 'design')

/**
 * Which sets `listProjects` lists by their archived flag: `exclude` (the default) leaves archived
 * sets out, `include` lists every set, `only` the archived ones.
 */
export interface ListProjectsOptions {
  archived?: 'exclude' | 'include' | 'only'
}

/**
 * The header errors of a stored PDF document; empty when the header is valid. Only the header is
 * checked: unknown fields are kept as they are for the PDF app.
 */
export function pdfEntryHeaderErrors(value: unknown): string[] {
  if (!isPlainObject(value)) return ['A PDF document must be an object.']
  const errors: string[] = []
  if (value.kind !== 'pdf') errors.push('A PDF document must have kind "pdf".')
  if (!text(value.documentId) || RESERVED_IDS.includes(value.documentId))
    errors.push('A PDF document needs a valid document id.')
  if (typeof value.name !== 'string') errors.push('A PDF document needs a name.')
  if (
    typeof value.pdfSchemaVersion !== 'number' ||
    !Number.isInteger(value.pdfSchemaVersion) ||
    value.pdfSchemaVersion < 1
  )
    errors.push('A PDF document needs a PDF schema version.')
  if (!text(value.revisionId)) errors.push('A PDF document needs a revision id.')
  if (value.modifiedAt !== undefined && typeof value.modifiedAt !== 'string')
    errors.push('A PDF document’s modified time must be text.')
  const source = value.source
  if (!isPlainObject(source)) errors.push('A PDF document needs its source file.')
  else {
    if (typeof source.assetId !== 'string' || !SHA256_HEX.test(source.assetId))
      errors.push('A PDF document’s source needs an asset id (SHA-256 hex).')
    if (typeof source.fileName !== 'string')
      errors.push('A PDF document’s source needs a file name.')
    if (
      typeof source.byteLength !== 'number' ||
      !Number.isSafeInteger(source.byteLength) ||
      source.byteLength < 0
    )
      errors.push('A PDF document’s source needs a byte length.')
  }
  if (
    value.assetIds !== undefined &&
    (!Array.isArray(value.assetIds) ||
      !value.assetIds.every((id) => typeof id === 'string' && SHA256_HEX.test(id)))
  )
    errors.push('A PDF document’s asset ids must be SHA-256 hex.')
  return errors
}

export function isPdfEntryHeader(value: unknown): value is StoredPdfDocument {
  return pdfEntryHeaderErrors(value).length === 0
}

/**
 * The keys a PDF entry of collection schema 3 holds: its header and nothing else (the whole
 * document is in the PDF body store, `pdf-body-store.ts`).
 */
export const PDF_ENTRY_HEADER_KEYS = [
  'documentId',
  'name',
  'kind',
  'pdfSchemaVersion',
  'revisionId',
  'modifiedAt',
  'source',
  'assetIds',
] as const

/**
 * Every asset id a stored PDF document names: its source, its derived drawing copy, then the
 * header's `assetIds`.
 */
export function pdfEntryAssetIds(document: StoredPdfDocument): string[] {
  const others = Array.isArray(document.assetIds)
    ? document.assetIds.filter((id): id is string => typeof id === 'string')
    : []
  const { assetId, drawingAssetId } = document.source
  const drawing = typeof drawingAssetId === 'string' ? [drawingAssetId] : []
  return [...new Set([assetId, ...drawing, ...others])]
}

/**
 * The header of a stored PDF document as the collection keeps it: the header keys only (`source`
 * as stored, so its other fields such as `pageCount` stay with it). A new object.
 */
export function pdfEntryHeaderOf(document: StoredPdfDocument): StoredPdfDocument {
  const header: Record<string, unknown> = {}
  for (const key of PDF_ENTRY_HEADER_KEYS)
    if (Object.hasOwn(document, key)) header[key] = structuredClone(document[key])
  return header as StoredPdfDocument
}
