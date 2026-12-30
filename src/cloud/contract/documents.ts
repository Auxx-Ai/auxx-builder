import { z } from 'zod'
import { organizationRoleSchema } from './roles'

/**
 * Cloud documents, folders, revisions and blobs: the shapes of `/v1/orgs/<orgId>/folders`,
 * `/documents`, `/blobs` and `/usage`, shared by the Worker and the app's sync step. Every route
 * answers 404 for an organization the person is not a member of. Viewers read (lists, info,
 * revision bodies, blob downloads, usage); members and above write; deleting a document for good
 * (from Trash) is for admins and owners. Times are ISO 8601.
 */

/** Largest blob recorded (a PDF body or image); a bigger upload is refused. */
export const MAX_BLOB_BYTES = 512 * 1024 * 1024

/**
 * The library's document kinds (`DocumentKind` of `src/persistence/library-entry.ts`); cost books
 * and estimates since `ES-S4` (`cost-books.ts`); takeoff guides since `TG-5` (D1 migration 0011;
 * written by admins and owners only); the Company directory since `PH-7` (D1 migration 0016; one
 * per organization, a second refused `409 directory_exists`, H23); detail boards since `BA-6` (D1
 * migration 0017; synced whole, written by members and above).
 */
export const cloudDocumentKindSchema = z.enum([
  'design',
  'pdf',
  'project',
  'template',
  'cost-book',
  'estimate',
  'guide',
  'directory',
  'board',
])

export type CloudDocumentKind = z.infer<typeof cloudDocumentKindSchema>

/** A blob's id: the SHA-256 of its bytes in lowercase hex, as the asset store keys files. */
export const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/)

const nameSchema = z.string().trim().min(1).max(200)

// Folders -----------------------------------------------------------------------------------

/** A folder of an organization; folders are flat and ordered by `position`, like the library's. */
export const cloudFolderSchema = z.object({
  id: z.string(),
  name: z.string(),
  position: z.number().int(),
})

export type CloudFolder = z.infer<typeof cloudFolderSchema>

/** `GET /folders`: the organization's folders in their order. */
export const folderListResponseSchema = z.object({ folders: z.array(cloudFolderSchema) })

/** `POST /folders`: a new folder, placed last unless `position` is given. Answers `{ folder }`. */
export const createFolderRequestSchema = z.object({
  name: nameSchema,
  position: z.number().int().optional(),
})

/**
 * `PATCH /folders/<folderId>`: rename and/or move (a new `position`; the app renumbers the
 * others as it likes). Answers `{ folder }`. `DELETE /folders/<folderId>` moves its documents
 * (Trash included) to the top level and answers `{ ok: true }`.
 */
export const updateFolderRequestSchema = z
  .object({ name: nameSchema.optional(), position: z.number().int().optional() })
  .refine((body) => body.name !== undefined || body.position !== undefined)

export const folderResponseSchema = z.object({ folder: cloudFolderSchema })

// Documents ---------------------------------------------------------------------------------

/**
 * An estimate's bid summary (CQ13, `ES-X`): the library Bids view's columns
 * (`EstimateBidSummary` of `src/persistence/estimator-entry.ts`), on the cloud document so the
 * Bids view lists an organization's estimates without reading their bodies. The app sends its
 * header's summary with every push; without one the Worker reads the fields (not the total) from
 * the estimate's `info`.
 */
export const cloudBidSummarySchema = z.object({
  bidDate: z.string().max(40).optional(),
  client: z.string().max(400).optional(),
  project: z.string().max(400).optional(),
  estimator: z.string().max(200).optional(),
  status: z.enum(['pending', 'won', 'lost', 'noBid']).optional(),
  total: z.number().finite().optional(),
  currency: z.string().max(10).optional(),
})

export type CloudBidSummary = z.infer<typeof cloudBidSummarySchema>

/**
 * A cost book's summary: the library Cost books table's columns (`CostBookSummary` of
 * `src/persistence/estimator-entry.ts`), on the cloud document so the table lists an organization's
 * books without reading their bodies. The Worker reads it from the book's body with every revision.
 * `documentId` is the body's own id, which an estimate's `books` may name in place of the cloud id.
 */
export const cloudBookSummarySchema = z.object({
  trade: z.string().max(400).optional(),
  items: z.number().int().nonnegative(),
  assemblies: z.number().int().nonnegative(),
  documentId: z.string().max(200).optional(),
})

export type CloudBookSummary = z.infer<typeof cloudBookSummarySchema>

/**
 * A family document's summary: its family's name, its design id, its published revision and the
 * Revit identity of the `.rfa` it was read from.
 */
export const cloudFamilySummarySchema = z.object({
  familyName: z.string(),
  /**
   * The body's `designId`: the id of its working copy in any library, which designs' copies name
   * (`FamilyLibrarySource.documentId`), so a device with no working copy still matches them.
   */
  designId: z.string().optional(),
  /** Its family's id in the body (`familyDocument.familyId`). */
  familyId: z.string().optional(),
  revision: z.number().int().nonnegative(),
  revitFamilyName: z.string().optional(),
  revitFileHash: z.string().optional(),
})

export type CloudFamilySummary = z.infer<typeof cloudFamilySummarySchema>

/** One document as lists and info show it. `revision` is the latest the server holds. */
export const cloudDocumentSchema = z.object({
  id: z.string(),
  orgId: z.string(),
  /** Null: at the top level. */
  folderId: z.string().nullable(),
  kind: cloudDocumentKindSchema,
  name: z.string(),
  revision: z.number().int(),
  /**
   * The document schema of the latest revision (design schema, `pdfSchemaVersion`,
   * `costBookSchemaVersion`, `estimateSchemaVersion`, ...).
   */
  schemaVersion: z.number().int(),
  /** Stored bytes of the latest revision (gzipped body) plus the blobs it references. */
  sizeBytes: z.number().int(),
  createdBy: z.string(),
  updatedBy: z.string(),
  /** The name of `updatedBy` ("Ben edited ..."); empty when unknown. */
  updatedByName: z.string(),
  createdAt: z.string(),
  /** When the latest revision was pushed; renaming and moving do not change it. */
  updatedAt: z.string(),
  /** Null unless in Trash. */
  trashedAt: z.string().nullable(),
  /** Estimates only (`ES-X`): the latest revision's bid summary; absent before `ES-X`. */
  bid: cloudBidSummarySchema.optional(),
  /** Cost books only: the latest revision's summary; absent before `LSF-3`. */
  bookSummary: cloudBookSummarySchema.optional(),
  /** Estimates only: the cost books the latest revision names; absent: none, or unknown. */
  bookIds: z.array(z.string()).optional(),
  /**
   * Designs only: `family` when the latest revision is a family document, `template` when it is a
   * design template; absent: an ordinary design, or a revision pushed before the flag.
   */
  designRole: z.enum(['family', 'template']).optional(),
  /**
   * Family documents only: the latest revision's family name, published revision and Revit
   * identity, so the library index needs no download.
   */
  familySummary: cloudFamilySummarySchema.optional(),
  /**
   * The caller's role on this document where it differs from their organization role: the role on
   * its home project. Absent: their organization role.
   */
  role: organizationRoleSchema.optional(),
  /**
   * The caller is a Reviewer on this document's home project: `role` is then `viewer`, and markups,
   * comments and statuses may still be saved on a PDF or project (`reviewerMayWrite`). Absent
   * otherwise.
   */
  reviewer: z.literal(true).optional(),
  /**
   * The project this document is at home in, as the server knows it (`project_document`): a device
   * with no copies can tell a project's documents from the rest. Absent: none, or a server from
   * before it. The project may be in Trash or not listed to the caller: then the document counts as
   * having no home.
   */
  homeProjectId: z.string().optional(),
})

export type CloudDocument = z.infer<typeof cloudDocumentSchema>

/**
 * `GET /documents`: the organization's folders and documents, Trash included (`trashedAt` set),
 * newest first.
 */
export const documentListResponseSchema = z.object({
  folders: z.array(cloudFolderSchema),
  documents: z.array(cloudDocumentSchema),
})

export type DocumentListResponse = z.infer<typeof documentListResponseSchema>

/** `GET /documents/<id>`, `PATCH`, `POST .../trash` and `.../restore`: the document. */
export const documentResponseSchema = z.object({ document: cloudDocumentSchema })

/** Largest revision body sent inline (`document`), as JSON before compression. */
export const MAX_REVISION_BYTES = 32 * 1024 * 1024
/** Largest revision body sent by upload (`body`), gzipped. */
export const MAX_UPLOADED_REVISION_BYTES = 64 * 1024 * 1024
/** Most JSON bytes an uploaded body may declare (`body.jsonBytes`): a sanity cap, not checked. */
export const MAX_UPLOADED_REVISION_JSON_BYTES = 512 * 1024 * 1024
/** The `Content-Type` an uploaded body is `PUT` with. */
export const REVISION_UPLOAD_CONTENT_TYPE = 'application/gzip'

/** Longest text a design's body summary carries (as the Worker keeps of an inline body). */
const SUMMARY_TEXT_MAX = 400
const summaryTextSchema = z.string().max(SUMMARY_TEXT_MAX)

/**
 * What the Worker reads from a design's body when it is sent inline (`designRoleToStore`,
 * `familySummaryToStore` of `server/api/documents/storage.ts`), sent beside a body that goes by
 * upload, which the Worker never parses: whether it is a design template, and a family document's
 * identity. The app builds it with `designBodySummary`.
 */
export const designBodySummarySchema = z.object({
  /** The body's `designId`. */
  designId: summaryTextSchema.optional(),
  /** The body has a top-level `templateDocument` object (a design template, DTM10). */
  templateDocument: z.literal(true).optional(),
  /** The body's `familyDocument` (a family document, FL35), with the family it names. */
  familyDocument: z
    .object({
      familyId: summaryTextSchema.optional(),
      revision: z.number().int().nonnegative().optional(),
      /** `records.families[familyId]`: its name and the Revit identity of its `.rfa`. */
      family: z
        .object({
          name: summaryTextSchema.optional(),
          revitSource: z
            .object({
              familyName: summaryTextSchema.optional(),
              fileHash: summaryTextSchema.optional(),
            })
            .optional(),
        })
        .optional(),
    })
    .optional(),
})
export type DesignBodySummary = z.infer<typeof designBodySummarySchema>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The summary of a design's body, for a push by upload (`designBodySummarySchema`). */
export function designBodySummary(document: Record<string, unknown>): DesignBodySummary {
  const text = (value: unknown) =>
    typeof value === 'string' && value.length <= SUMMARY_TEXT_MAX ? value : undefined
  const designId = text(document.designId)
  const summary: DesignBodySummary = { ...(designId !== undefined && { designId }) }
  const info = document.familyDocument
  if (isRecord(info)) {
    const familyId = text(info.familyId)
    const records = document.records
    const families = isRecord(records) && isRecord(records.families) ? records.families : null
    const family = families && familyId !== undefined ? families[familyId] : undefined
    const revision = info.revision ?? 0
    // A revision the Worker would not store leaves the family out, as an inline body's does.
    const revisionReads =
      typeof revision === 'number' && Number.isInteger(revision) && revision >= 0
    const revit = isRecord(family) && isRecord(family.revitSource) ? family.revitSource : null
    const name = isRecord(family) ? text(family.name) : undefined
    const familyName = text(revit?.familyName)
    const fileHash = text(revit?.fileHash)
    summary.familyDocument = {
      ...(familyId !== undefined && { familyId }),
      ...(revisionReads && { revision }),
      ...(isRecord(family) &&
        revisionReads && {
          family: {
            ...(name !== undefined && { name }),
            ...(revit && {
              revitSource: {
                ...(familyName !== undefined && { familyName }),
                ...(fileHash !== undefined && { fileHash }),
              },
            }),
          },
        }),
    }
  } else if (isRecord(document.templateDocument)) summary.templateDocument = true
  return summary
}

/**
 * The document a design's body summary stands for where the Worker reads a body
 * (`designRoleToStore`, `familySummaryToStore`): only the fields those read.
 */
export function designSummaryDocument(summary: DesignBodySummary): Record<string, unknown> {
  const { familyDocument: info } = summary
  return {
    ...(summary.designId !== undefined && { designId: summary.designId }),
    ...(summary.templateDocument && { templateDocument: {} }),
    ...(info && {
      familyDocument: {
        ...(info.familyId !== undefined && { familyId: info.familyId }),
        ...(info.revision !== undefined && { revision: info.revision }),
      },
      ...(info.familyId !== undefined &&
        info.family && { records: { families: { [info.familyId]: info.family } } }),
    }),
  }
}

/**
 * A revision body sent by upload: the gzipped JSON `PUT` to the URL of `POST
 * /documents/<id>/revision-uploads`, named by its `uploadId`, with the gzipped `size` and `sha256`
 * the Worker checks against the stored object and the JSON's own byte length.
 */
export const revisionBodyRefSchema = z.object({
  uploadId: z.uuid(),
  size: z.number().int().positive(),
  sha256: sha256Schema,
  jsonBytes: z.number().int().positive(),
})
export type RevisionBodyRef = z.infer<typeof revisionBodyRefSchema>

/**
 * `POST /documents/<id>/revision-uploads` (who may push the document; for an id with no document
 * yet, who may create a design): a presigned `PUT` for the gzipped body of the next revision,
 * valid 15 minutes. Send the bytes with exactly `headers`, then push or create with
 * `body: { uploadId, size, sha256, jsonBytes }`. Over `MAX_UPLOADED_REVISION_BYTES`: `413 too_large`.
 * Designs only (`400 bad_request` for a document of another kind).
 */
export const revisionUploadRequestSchema = z.object({
  size: z.number().int().positive(),
  sha256: sha256Schema,
})

export const revisionUploadResponseSchema = z.object({
  uploadId: z.uuid(),
  url: z.string(),
  method: z.literal('PUT'),
  headers: z.record(z.string(), z.string()),
  expiresAt: z.string(),
})
export type RevisionUpload = z.infer<typeof revisionUploadResponseSchema>

/**
 * The body of a revision: the document exactly as the library stores it (a whole design; a PDF
 * document's header and markups; a set; a template; a whole cost book or estimate), as JSON.
 * `blobs` lists the SHA-256 of every file it references (underlays, PDF images, the PDF body,
 * record images); each must be uploaded and confirmed in the organization first (`/blobs`), else
 * the push answers `400 missing_blobs`. A cost book's push may also answer `403 not_book_editor`
 * (`cost-books.ts`).
 */
const revisionContentSchema = z.object({
  schemaVersion: z.number().int().nonnegative(),
  blobs: z.array(sha256Schema).max(10_000).default([]),
  document: z.record(z.string(), z.unknown()),
  /** Estimates (`ES-X`): the header's bid summary for the Bids view; ignored for other kinds. */
  bid: cloudBidSummarySchema.optional(),
})

/**
 * A design's revision whose body went by upload instead of `document`: the Worker copies the staged
 * object to the revision's key, checking its size and SHA-256, and never parses it; what it reads
 * from an inline body comes as `summary`. Other kinds answer `400 bad_request`; a staged body that
 * is not there `400 missing_body`, one that differs `400 body_mismatch`.
 */
const uploadedContentSchema = z.object({
  schemaVersion: z.number().int().nonnegative(),
  blobs: z.array(sha256Schema).max(10_000).default([]),
  body: revisionBodyRefSchema,
  summary: designBodySummarySchema.default({}),
})

const createFields = {
  kind: cloudDocumentKindSchema,
  name: nameSchema,
  folderId: z.string().nullable().default(null),
  /**
   * The id the document is to have, chosen by the app so a request sent twice (no answer came)
   * makes one document: the same person asking again gets the document that exists, `200`; an id
   * already used otherwise is `409 id_taken`. Absent: the server chooses. Needed with `body` (the
   * upload is asked for under it).
   */
  id: z.uuid().optional(),
}

/**
 * `POST /documents`: a new document with its first revision (revision 1), e.g. Move to or Save a
 * copy to organization. The server makes the id. Answers `201 { document }`. A design's body may go
 * by upload (`body` and `summary` in place of `document`).
 */
export const createDocumentRequestSchema = z.union([
  revisionContentSchema.extend(createFields),
  uploadedContentSchema.extend(createFields),
])

export type CreateDocumentRequest = z.input<typeof createDocumentRequestSchema>

/**
 * One per-line history entry of an estimate or cost book (ES-5's `HistoryEntry`) as the cloud
 * keeps it: opaque beyond these fields. `id` tells copies of one entry apart (this browser's and
 * the cloud's); entries written before ids have none.
 */
export const cloudHistoryEntrySchema = z.looseObject({
  id: z.string().min(1).max(100).optional(),
  at: z.string(),
  by: z.string().optional(),
  cause: z.string(),
  target: z.looseObject({}),
  field: z.string(),
})
export type CloudHistoryEntry = z.infer<typeof cloudHistoryEntrySchema>

/** History entries one push may carry (more wait for the next push; about 0.5 MB at most). */
export const PUSH_HISTORY_MAX = 1_000

/**
 * `POST /documents/<id>/revisions`: a save, compare-and-swap on `baseRevision` (C5), which is the
 * revision the working copy was last confirmed at. Answers `200 { document, historyStored? }` with
 * `document.revision === baseRevision + 1`, or `409` (`conflictResponseSchema`).
 */
export const pushRevisionRequestSchema = z.union([
  revisionContentSchema.extend({
    baseRevision: z.number().int().positive(),
    /**
     * Estimates and cost books: the person's history entries since the last pushed revision
     * (headless follow-up C), stored beside the new revision only when it is written; the answer's
     * `historyStored` says how many.
     */
    history: z.array(cloudHistoryEntrySchema).max(PUSH_HISTORY_MAX).optional(),
  }),
  // A design's body by upload.
  uploadedContentSchema.extend({
    baseRevision: z.number().int().positive(),
    /** The body's own `revisionId`, which the Worker does not read from an upload: the live room knows the revision by it. */
    revisionId: z.string().min(1).max(100).optional(),
  }),
])

/** A push's answer: the document, and the history entries stored beside the revision. */
export const pushRevisionResponseSchema = documentResponseSchema.extend({
  historyStored: z.number().int().nonnegative().optional(),
})
export type PushRevisionResponse = z.infer<typeof pushRevisionResponseSchema>

export type PushRevisionRequest = z.input<typeof pushRevisionRequestSchema>

/**
 * `409` of a push: someone else saved first (`revision` is the server's latest), or the document
 * is in Trash (`trashed`). Nothing was stored; the app pauses saving as for another tab.
 */
export const conflictResponseSchema = z.object({
  error: z.literal('conflict'),
  revision: z.number().int(),
  trashed: z.boolean(),
})

export type ConflictResponse = z.infer<typeof conflictResponseSchema>

/** `PATCH /documents/<id>`: rename and/or move to a folder (null: the top level). */
export const updateDocumentRequestSchema = z
  .object({ name: nameSchema.optional(), folderId: z.string().nullable().optional() })
  .refine((body) => body.name !== undefined || body.folderId !== undefined)

/**
 * `GET /documents/<id>/revisions/<revision>` (or `latest`): one revision with its body as
 * `document`. Revisions past the retention rule are gone (404).
 */
export const revisionResponseSchema = z.object({
  documentId: z.string(),
  revision: z.number().int(),
  schemaVersion: z.number().int(),
  sizeBytes: z.number().int(),
  createdBy: z.string(),
  createdAt: z.string(),
  blobs: z.array(sha256Schema),
  document: z.record(z.string(), z.unknown()),
})

export type RevisionResponse = z.infer<typeof revisionResponseSchema>

/**
 * The stored (gzipped) size above which a revision's body is answered as `bodyUrl` unasked. No body
 * pushed inline can be stored this large: inline JSON is at most `MAX_REVISION_BYTES`, and gzip
 * adds a few bytes per 64 KiB to data that does not compress (under 3 KiB here; the megabyte is
 * margin). So only a body that went by upload is beyond it, which an app from before uploads cannot
 * have pushed and the Worker should not stream inline; everything an older cached app could open
 * before keeps its `document`.
 */
export const INLINE_REVISION_BODY_BYTES = MAX_REVISION_BYTES + 1024 * 1024

/**
 * What `GET /documents/<id>/revisions/<revision>` sends: `revisionResponseSchema` with the body
 * inline as `document`; or, when asked with `?body=url` (the app always asks) and for a body stored
 * larger than `INLINE_REVISION_BODY_BYTES`, the same without `document` and with `bodyUrl`, a
 * presigned `GET` of the stored body valid 15 minutes, and `bodyBytes`, its stored size. An answer
 * to `?body=url` may still carry `document` (an older server, presigning not set up). The body is
 * gzipped JSON; storage may or may not decompress it on the way, so a reader tells by the gzip
 * magic bytes (`client.revision` does), and stops past `MAX_UPLOADED_REVISION_JSON_BYTES` of JSON.
 */
export const revisionEnvelopeSchema = revisionResponseSchema.omit({ document: true }).extend({
  document: z.record(z.string(), z.unknown()).optional(),
  bodyUrl: z.string().optional(),
  bodyBytes: z.number().int().nonnegative().optional(),
})

/**
 * One step of an agent's edits made while no window had the document open (headless document
 * tools): `GET /documents/<id>/agent-activity`.
 */
export const agentStepSchema = z.object({
  step: z.number().int(),
  at: z.string(),
  tool: z.string(),
  label: z.string(),
  /** The input, shortened. */
  input: z.string(),
  changes: z.looseObject({ total: z.number().int().nonnegative() }),
  status: z.enum(['pending', 'saved', 'saved-by-tab', 'live', 'conflict', 'reverted']),
  revision: z.number().int().nullable(),
})
export type AgentStep = z.infer<typeof agentStepSchema>

/**
 * A burst: one connection's steps saved together, the revision they landed in (null while not
 * saved) and the revision before them (Restore to before).
 */
export const agentBurstSchema = z.object({
  id: z.string(),
  client: z.string(),
  grantId: z.string(),
  label: z.string(),
  revision: z.number().int().nullable(),
  baseRevision: z.number().int(),
  startedAt: z.string(),
  steps: z.array(agentStepSchema),
})
export type AgentBurst = z.infer<typeof agentBurstSchema>

/** The bursts newest first, and the document's latest revision. */
export const agentActivityResponseSchema = z.object({
  documentId: z.string(),
  revision: z.number().int(),
  bursts: z.array(agentBurstSchema),
})
export type AgentActivityResponse = z.infer<typeof agentActivityResponseSchema>

/**
 * `GET /documents/<id>/history`: everyone's per-line history entries of an estimate or cost book,
 * stored beside the revisions they landed in (headless follow-up C; agents' headless edits since
 * HL-9a), oldest first. Viewers too. `GET …/agent-history` answers the same for one release.
 */
export const documentHistoryResponseSchema = z.object({
  documentId: z.string(),
  entries: z.array(cloudHistoryEntrySchema),
})
export type DocumentHistoryResponse = z.infer<typeof documentHistoryResponseSchema>

/**
 * `POST /documents/<id>/restore-revision`: a new revision with the body of `revision` (Restore to
 * before), compare-and-swap on `baseRevision` like a push.
 */
export const restoreRevisionRequestSchema = z.object({
  revision: z.number().int().positive(),
  baseRevision: z.number().int().nonnegative(),
})

/**
 * Who wrote an agent's revision (headless document tools; HL-8's version history): the grant, its
 * client's name, the revision's label ("Claude: 14 edits"), the steps it holds and the revision its
 * burst started from.
 */
export const revisionAgentSchema = z.object({
  grantId: z.string(),
  clientName: z.string(),
  label: z.string(),
  /**
   * The steps the revision holds: `document_revision.agent_steps`, else the count the label names
   * (agent revisions written before migration 0013); null when neither says.
   */
  steps: z.number().int().nonnegative().nullable(),
  baseRevision: z.number().int().nullable(),
})
export type RevisionAgent = z.infer<typeof revisionAgentSchema>

/** One kept revision without its body, with who wrote it. */
export const revisionMetaSchema = revisionResponseSchema
  .omit({ document: true, blobs: true })
  .extend({
    /** The name of `createdBy`; empty when unknown (an older server: absent). */
    createdByName: z.string().default(''),
    /** An agent's revision (the person acting through a grant), or null for the person's own. */
    agent: revisionAgentSchema.nullable().default(null),
    /**
     * The agent steps an agent's revision holds (`document_revision.agent_steps`); null for the
     * person's revisions and older agent revisions (absent: an older server, or one revision read
     * on its own).
     */
    agentSteps: z.number().int().nonnegative().nullable().default(null),
  })
export type RevisionMeta = z.infer<typeof revisionMetaSchema>

/**
 * `GET /documents/<id>/revisions`: the revisions still kept, newest first, without bodies, with
 * attribution (viewers too; Restore is `POST /restore-revision`, members).
 */
export const revisionListResponseSchema = z.object({
  revisions: z.array(revisionMetaSchema),
})
export type RevisionListResponse = z.infer<typeof revisionListResponseSchema>

/**
 * The steps an agent revision's label names: "<client>: N edits" (as the room labels a burst), or null
 * when the label says no count.
 */
export function agentLabelSteps(label: string | null | undefined): number | null {
  const match = label?.match(/(\d+) edits?$/)
  return match ? Number(match[1]) : null
}

// Blobs -------------------------------------------------------------------------------------

/** `POST /blobs/missing`: which of these the organization does not have yet (members). */
export const missingBlobsRequestSchema = z.object({
  sha256: z.array(sha256Schema).max(10_000),
})

export const missingBlobsResponseSchema = z.object({ missing: z.array(sha256Schema) })

/**
 * `POST /blobs/<sha256>/upload-url` (members): a presigned `PUT` straight to storage for this one
 * blob, valid 15 minutes. Send the bytes with exactly `headers`, then confirm. A blob the
 * organization already has answers `409 blob_exists` (recorded blobs are never rewritten).
 */
export const blobUploadRequestSchema = z.object({
  size: z.number().int().nonnegative(),
  mime: z.string().min(1).max(200),
})

export const blobUploadResponseSchema = z.object({
  url: z.string(),
  method: z.literal('PUT'),
  headers: z.record(z.string(), z.string()),
  expiresAt: z.string(),
})

/**
 * `POST /blobs/<sha256>/confirm` (members), same body as the upload request: the Worker checks
 * the stored object's size and SHA-256 and records it; answers `{ blob }`. A missing object
 * answers `404`, a mismatch `400 blob_mismatch` (the object is deleted).
 */
export const cloudBlobSchema = z.object({
  sha256: sha256Schema,
  size: z.number().int(),
  mime: z.string(),
  createdAt: z.string(),
})

export const blobResponseSchema = z.object({ blob: cloudBlobSchema })

/** `GET /blobs/<sha256>/download-url` (viewers too): a presigned `GET`, valid 15 minutes. */
/**
 * `PUT /v1/orgs/<orgId>/blobs/<sha256>/drawing-index` (members, owner decision 5): the drawing
 * index the app built of a PDF file it uploaded, gzipped JSON
 * (`src/persistence/drawing-index-file.ts`), at most this many bytes; `GET` the same (viewers).
 * Stored beside the blob as `org/<orgId>/index/<sha256>.json.gz`, replaced by a newer upload, read
 * by headless agents. The file's blob must be stored first (404 otherwise).
 */
export const MAX_DRAWING_INDEX_BYTES = 8 * 1024 * 1024
export const DRAWING_INDEX_CONTENT_TYPE = 'application/gzip'

export const drawingIndexUploadResponseSchema = z.object({
  sha256: sha256Schema,
  size: z.number().int().nonnegative(),
})

export const blobDownloadResponseSchema = z.object({
  url: z.string(),
  mime: z.string(),
  size: z.number().int(),
  expiresAt: z.string(),
})

// Usage -------------------------------------------------------------------------------------

/**
 * What a workspace stores, in four parts that add up to `totalBytes`, each named for what frees it:
 *
 * - `documents`: the latest revision of every document outside Trash (and a project's current
 *   sheet records);
 * - `files`: files (blobs, with their drawing indexes) a latest revision or a project names, and
 *   files just uploaded for a push that has not arrived;
 * - `history`: older revisions (the person's, agents' and sheet records'), line history beside
 *   revisions and files only older revisions name: Delete old versions frees it;
 * - `trash`: every revision of documents in Trash and files only they name: Empty Trash frees it.
 *
 * Files are counted once per workspace however many documents name them (deduplicated by content).
 */
export const storageBreakdownSchema = z.object({
  documents: z.number().int(),
  files: z.number().int(),
  history: z.number().int(),
  trash: z.number().int(),
})
export type StorageBreakdown = z.infer<typeof storageBreakdownSchema>

/**
 * `GET /usage`: storage the workspace uses against its plan's limit (PP5, PP6: 10 GB for Personal,
 * 100 GB per seat for a team workspace), with the breakdown; the counts of documents, revisions and
 * files as before. Reading it recounts the stored total (`workspace_usage`).
 */
export const storageUsageResponseSchema = z.object({
  documents: z.number().int(),
  trashedDocuments: z.number().int(),
  revisions: z.number().int(),
  revisionBytes: z.number().int(),
  blobs: z.number().int(),
  blobBytes: z.number().int(),
  totalBytes: z.number().int(),
  /** The plan's storage limit (`PlanState.storageLimitBytes`). */
  limitBytes: z.number(),
  breakdown: storageBreakdownSchema,
})

export type StorageUsageResponse = z.infer<typeof storageUsageResponseSchema>

/**
 * What freeing space came to (PP29): `POST /v1/orgs/<orgId>/trash/empty` (Empty Trash),
 * `DELETE /v1/orgs/<orgId>/documents/<id>/revisions/old` and `POST /v1/orgs/<orgId>/revisions/prune`
 * (Delete old versions, of one document or all): what was deleted, the bytes freed, and `more`
 * when a limit per call left some for another call (the app calls again).
 */
export const freeSpaceResponseSchema = z.object({
  deletedDocuments: z.number().int(),
  deletedRevisions: z.number().int(),
  deletedFiles: z.number().int(),
  freedBytes: z.number().int(),
  more: z.boolean(),
})
export type FreeSpaceResponse = z.infer<typeof freeSpaceResponseSchema>

/** The error code of a write that would grow the workspace past its storage limit (PP5, PP27). */
export const QUOTA_EXCEEDED = 'quota_exceeded'

/**
 * `413 { error: 'quota_exceeded', usage, limit, message }`: a write that grows the workspace's
 * stored bytes (`usage`) past its plan's limit (`limit`) is refused (PP5, PP27); writes that do not
 * grow it go through. The app's sync pauses as "Cloud storage full" (`src/cloud/sync.ts`).
 */
export const quotaExceededSchema = z.object({
  error: z.literal(QUOTA_EXCEEDED),
  usage: z.number(),
  limit: z.number(),
  message: z.string().optional(),
})
export type QuotaExceeded = z.infer<typeof quotaExceededSchema>

// Errors ------------------------------------------------------------------------------------

/**
 * Error bodies of these routes beside `cloudErrorSchema`'s codes (`account.ts`):
 * `missing_blobs` (with `missing`), `not_trashed` (deleting a document not in Trash),
 * `blob_exists` (409), `blob_mismatch`, `too_large` (413), `missing_body` and `body_mismatch` (400, a
 * revision body sent by upload), `storage_unavailable` (503: presigning is not configured),
 * `quota_exceeded` (413, with `usage` and `limit`: `quotaExceededSchema`).
 */
export const documentErrorSchema = z.object({
  error: z.enum([
    'missing_blobs',
    'not_trashed',
    'blob_exists',
    'blob_mismatch',
    'too_large',
    'missing_body',
    'body_mismatch',
    'storage_unavailable',
    'quota_exceeded',
  ]),
  missing: z.array(sha256Schema).optional(),
})
