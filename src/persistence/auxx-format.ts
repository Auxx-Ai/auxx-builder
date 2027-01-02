/**
 * The `.auxx` file: the one backup format of a library document, a zip of
 *
 *   manifest.json { format, formatVersion, kind, appVersion, schemaVersion, assets } design.json a
 *   design, as `serializeDesign` writes it (kind `design`) pdf.json a PDF document, as the PDF app
 *   serializes it (kind `pdf`) project.json a project (`project-document.ts`) and its files (kind
 *   `project`) records.jsonl a project's sheet records, one `SheetRecords` per line (format 10)
 *   template.json a PDF template (`template-document.ts`) (kind `template`) cost-book.json an
 *   Estimator cost book, as the Estimator serializes it (kind `cost-book`) estimate.json an
 *   Estimator estimate, as the Estimator serializes it (kind `estimate`) guide.json a company
 *   takeoff guide (`src/guides/document.ts`) (kind `guide`) board.json a detail board
 *   (`src/board/document.ts`), and no assets (kind `board`) directory.json the Company directory
 *   (`src/directory/document.ts`), no assets (kind `directory`) assets/<sha256>.<ext> one file per
 *   asset the document names (a PDF backup: the original PDF)
 *
 * Since the December 2026 baseline a file is read only at the version this build writes for its
 * kind (`auxxReadableFormatVersions`); the history below says what each version added. Format
 * version 2 adds the manifest's `kind`. Format version 3 adds the kind `set`: a set's file holds
 * only the set, its members are their own files. A file is written at the lowest version that holds
 * its kind (`AUXX_FORMAT_VERSION_FOR`), so a design or PDF backup stays format 2 and opens in
 * releases before PDF-5b. Format version 4 adds the kind `template`: the template and the files its
 * Tool Chest sets name (stamps, images), as a design's. Format version 5 adds the Estimator's kinds
 * `cost-book` and `estimate`: the document, checked here by its library header
 * (`estimator-entry.ts`; the Estimator validates the rest), and the files it names. Format version
 * 6 (takeoff guides) adds the kind `guide`: the guide, validated as a whole, and the image files
 * its entries name (`assetIds`). Format version 7 (detail boards) adds the kind `board`: the board,
 * validated as a whole, and no assets (its clips name library PDFs, which are their own files, as a
 * set's members). Format version 8 renames the kind `set` to `project` (`project.json`). Format
 * version 9 (the Company directory) adds the kind `directory`: the directory, validated as a whole,
 * and no assets. Format version 10 (project sheets) adds a project's sheet records:
 * `records.jsonl`, one sheet's `SheetRecords` per line in register order
 * (`project-sheet-storage.ts`, envelopes checked; the PDF app validates the content). Its sheet
 * files are named by SHA-256 in the register (`ProjectSheetRevision.sha256`) and are not in the
 * file: a full archive with them (about 4 GB at 10k sheets, past `AUXX.maxFileBytes`) is
 * desktop-only and streamed, which is `PS-12`'s (Export). A project with no sheet records is still
 * written as format 8. Format version 11 is that full archive: format 10's entries with
 * `sheets/<sha256>.pdf`, one stored file per register revision's sheet file, and the manifest's
 * `sheets` (`{ sha256, path, bytes }[]`) and `missing`, written and read streamed by
 * `auxx-archive-zip.ts` (zip64 past 4 GiB) through `auxx-archive.ts`. Read here (in memory, within
 * the limits) only for its project and records: the sheet files are not inflated, their ids are in
 * `sheetFiles`. A project file without sheet files stays format 8 or 10.
 *
 * Pure: bytes in, bytes out. The asset store and the download are the caller's (`DesignSession`,
 * the PDF session). The zip library loads on the first export or import only. The PDF document is
 * checked here only by its library header (`pdfEntryHeaderErrors`); the PDF app validates the
 * rest (`src/persistence` does not import `src/pdf`).
 *
 * Design-free, so the PDF chunk can read and write backups: a design is read through the
 * `AuxxDesignReader` that `auxx.ts` passes, and written by `auxx.ts`.
 */
import { APP_NAME, PDF_ONLY } from '../config/app-edition'
import { APP_VERSION } from '../config/app-info'
import type { AnyDesign } from '../model/design-slot'
import { isPlainObject } from '../model/validation'
import { sha256Hex } from './asset-store'
import { AUXX_ARCHIVE_FORMAT_VERSION, AUXX_NEWER_MESSAGE } from './auxx-archive-zip'
import {
  type SheetRecords,
  sheetRecordsAssetIds,
  sheetRecordsErrors,
} from './project-sheet-storage'
import {
  type EstimatorEntryKind,
  estimatorEntryAssetIds,
  estimatorEntryHeaderErrors,
  isEstimatorEntryKind,
  type StoredEstimatorDocument,
} from './estimator-entry'
import {
  DOCUMENT_KINDS,
  designEntryRole,
  type DocumentKind,
  type LibraryEntryRole,
  pdfEntryHeaderErrors,
} from './library-entry'
import { AUXX, MAX_BACKUP_BYTES, PersistenceError } from './library-store'
import {
  readProjectDocument,
  type ProjectDocument,
  serializeProjectDocument,
} from './project-document'
import { type GuideDocument, readGuideDocument, serializeGuideDocument } from '../guides/document'
import { type BoardDocument, readBoardDocument, serializeBoardDocument } from '../board/document'
import {
  type CompanyDirectoryDocument,
  readDirectoryDocument,
  serializeDirectoryDocument,
} from '../directory/document'
import {
  readTemplateHeader,
  serializeTemplateDocument,
  type StoredTemplateDocument,
} from './template-document'

export const AUXX_MIME = 'application/vnd.auxx.design+zip'
export const AUXX_EXTENSION = '.auxx'
/**
 * The newest version written. 2 adds the manifest's `kind`; 3 the kind `set`; 4 the kind
 * `template`; 5 the kinds `cost-book` and `estimate`; 6 the kind `guide`; 7 the kind `board`; 8
 * renames the kind `set` to `project`; 9 the kind `directory`; 10 a project's sheet records; 11 a
 * project's full archive with its sheet files (`auxx-archive.ts`, desktop only).
 */
export const AUXX_FORMAT_VERSION = AUXX_ARCHIVE_FORMAT_VERSION
/** The version each kind is written at: the lowest that holds it. */
export const AUXX_FORMAT_VERSION_FOR: Readonly<Record<DocumentKind, number>> = Object.freeze({
  design: 2,
  pdf: 2,
  project: 8,
  template: 4,
  'cost-book': 5,
  estimate: 5,
  guide: 6,
  board: 7,
  directory: 9,
})
/** The version of a project file holding sheet records (`records.jsonl`). */
export const AUXX_PROJECT_RECORDS_FORMAT_VERSION = 10
/**
 * The versions read for each kind: only those this build writes (the December 2026 baseline: the
 * stored files are test data). A project is written as 8, as 10 with its sheet records and as 11
 * with its sheet files (`auxx-archive.ts`); every other kind at its `AUXX_FORMAT_VERSION_FOR`. An
 * older file (format 1 without a kind, a set of formats 3 to 7, a design of format 3) is refused
 * atomically, as a newer one is.
 */
export const auxxReadableFormatVersions = (kind: DocumentKind): readonly number[] =>
  kind === 'project'
    ? [
        AUXX_FORMAT_VERSION_FOR.project,
        AUXX_PROJECT_RECORDS_FORMAT_VERSION,
        AUXX_ARCHIVE_FORMAT_VERSION,
      ]
    : [AUXX_FORMAT_VERSION_FOR[kind]]
/** Every version read, of any kind (`auxxReadableFormatVersions`). */
export const AUXX_READABLE_FORMAT_VERSIONS: readonly number[] = [
  ...new Set(
    Object.keys(AUXX_FORMAT_VERSION_FOR).flatMap((kind) =>
      auxxReadableFormatVersions(kind as DocumentKind),
    ),
  ),
].sort((a, b) => a - b)
/**
 * The limits of `AUXX` (`repository.ts`) with the PDF backup's own (PDF-1 brief, decision 3): a
 * PDF `.auxx` carries its PDF up to the file limit; a design keeps 16 MiB per asset.
 */
export const AUXX_LIMITS = Object.freeze({
  ...AUXX,
  maxPdfAssetBytes: AUXX.maxFileBytes,
} as const)
/** A message of `auxx-archive-zip.ts`, which may import nothing, naming this app. */
export const archiveMessage = (message: string): string =>
  PDF_ONLY ? message.replace(/the builder|Auxx Builder/, APP_NAME) : message
export const JSON_BACKUP_REFUSAL =
  'JSON backups are no longer supported. Open the design in the version that wrote it and export it again.'
/** A PDF too large for a backup: the export offers the PDF itself instead. */
export const PDF_TOO_LARGE_FOR_AUXX =
  'This PDF is too large for an .auxx backup (128 MiB). Export the PDF itself instead.'
/** A design too large for a file that opens again: nothing is written. */
export const DESIGN_TOO_LARGE_FOR_AUXX =
  'This design is too large for an .auxx file, so no file was written. Remove or split some of its imported models, then try again.'
/** What `readAuxx` says of a PDF backup: the design import refuses it. */
export const AUXX_HOLDS_PDF =
  'This .auxx file holds a PDF document, not a design. Open it as a PDF.'
/** What a reader of PDF backups says of a design backup. */
export const AUXX_HOLDS_DESIGN = 'This .auxx file holds a design, not a PDF document.'
/** What a reader of designs or of single PDF documents says of a project's file. */
export const AUXX_HOLDS_PROJECT =
  'This .auxx file holds a project, not a single document. Open it as a project.'
/** What a reader of designs, PDF documents or sets says of a template's file. */
export const AUXX_HOLDS_TEMPLATE =
  'This .auxx file holds a PDF template, not a document. Import it in the library as a template.'
/** What a reader of other kinds says of a cost book's or an estimate's file. */
export const AUXX_HOLDS_ESTIMATOR =
  'This .auxx file holds an Estimator cost book or estimate, not a design or a PDF document.'
/** What a reader of other kinds says of a board's file. */
export const AUXX_HOLDS_BOARD =
  'This .auxx file holds a detail board, not a design or a PDF document. Open it in the PDF app’s library.'
/** What a reader of other kinds says of a company directory's file. */
export const AUXX_HOLDS_DIRECTORY =
  'This .auxx file holds a company directory, not a document. Import it in the library.'
/** What a reader of other kinds says of a guide's file. */
export const AUXX_HOLDS_GUIDE =
  'This .auxx file holds a takeoff guide, not a document. Import it in the library as a guide.'

/** An asset travelling in a file: `id` is the SHA-256 of `bytes` in lowercase hex. */
export interface AuxxAsset {
  id: string
  mime: string
  bytes: Uint8Array
}
export interface AuxxManifest {
  format: 'auxx'
  formatVersion: number
  /** Absent in format 1 and read as `design`. */
  kind?: DocumentKind
  appVersion: string
  /**
   * Of the document as written: a design's `schemaVersion`, a PDF document's `pdfSchemaVersion`.
   * Informative: the import reads the version in the document.
   */
  schemaVersion: number | null
  /**
   * A design that is a family document (`family`) or a template (`template`); absent: an ordinary
   * design. Informative, as `schemaVersion`: the import reads the design's own `familyDocument` or
   * `templateDocument`.
   */
  role?: LibraryEntryRole
  assets: { id: string; path: string; mime: string; bytes: number }[]
}
export interface AuxxContent {
  /** Validated and upgraded to the current schema (`parseBackup`). */
  document: AnyDesign
  /** The assets the design names that the file holds with the right content. */
  assets: AuxxAsset[]
  /** Ids the design names whose file is absent, misnamed or has other content than its name says. */
  missing: string[]
}
export interface AuxxPdfContent {
  kind: 'pdf'
  /**
   * The parsed `pdf.json`. Only its library header is checked here; the PDF app validates and
   * upgrades the document.
   */
  json: unknown
  /**
   * The files the document names that the file holds with the right content: the source PDF and,
   * with an `AuxxPdfReader`, the other assets it names (stamps, images).
   */
  assets: AuxxAsset[]
  /** Ids the document names whose file is absent, misnamed or has other content. */
  missing: string[]
}
/**
 * A project's file: the project, validated and upgraded (`readProjectDocument`), and the files its
 * Home records name (`ProjectDocument.files`' `assetId`s).
 */
export interface AuxxProjectContent {
  kind: 'project'
  document: ProjectDocument
  assets: AuxxAsset[]
  missing: string[]
  /**
   * The project's sheet records (format 10, `records.jsonl`), envelopes checked, in the file's
   * order; present only when the file holds any.
   */
  records?: SheetRecords[]
  /**
   * A full archive's sheet files (format 11): the SHA-256 of each `sheets/<sha256>.pdf` entry, not
   * inflated (the streamed `readProjectArchive` restores them); present only when it holds any.
   */
  sheetFiles?: string[]
}
/**
 * A template's file: the template with its envelope checked and upgraded (`readTemplateHeader`;
 * the PDF app validates the sections) and the files its Tool Chest sets name.
 */
export interface AuxxTemplateContent {
  kind: 'template'
  document: StoredTemplateDocument
  assets: AuxxAsset[]
  missing: string[]
}
/**
 * A cost book's or an estimate's file: the parsed document with its library header checked (the
 * Estimator validates and upgrades the rest) and the files its header names.
 */
export interface AuxxEstimatorContent {
  kind: EstimatorEntryKind
  json: StoredEstimatorDocument
  assets: AuxxAsset[]
  missing: string[]
}
/** A guide's file (format 6): the guide, validated and upgraded, and its image files. */
export interface AuxxGuideContent {
  kind: 'guide'
  document: GuideDocument
  assets: AuxxAsset[]
  missing: string[]
}
/** A board's file (format 7): the board, validated and upgraded; it names no files. */
export interface AuxxBoardContent {
  kind: 'board'
  document: BoardDocument
  assets: AuxxAsset[]
  missing: string[]
}
/** A company directory's file (format 9): the directory, validated and upgraded. */
export interface AuxxDirectoryContent {
  kind: 'directory'
  document: CompanyDirectoryDocument
  assets: AuxxAsset[]
  missing: string[]
}
export type AuxxAnyContent =
  | ({ kind: 'design' } & AuxxContent)
  | AuxxPdfContent
  | AuxxProjectContent
  | AuxxTemplateContent
  | AuxxEstimatorContent
  | AuxxGuideContent
  | AuxxBoardContent
  | AuxxDirectoryContent

/** How a design is read from its `.auxx` (`auxx.ts`); the PDF app passes none. */
export interface AuxxDesignReader {
  /**
   * Validates and upgrades `design.json` (`parseBackup`), in a worker where the page has one
   * (`parseBackupOffThread`); a refusal throws (or rejects) before any asset is read.
   */
  parse(text: string): AnyDesign | Promise<AnyDesign>
  /** The asset ids the design names. */
  assetIds(document: AnyDesign): string[]
  /**
   * The files its links' snapshots name, read from the snapshots in the same file through
   * `readJson`; absent: none.
   */
  linkedAssetIds?(document: AnyDesign, readJson: (assetId: string) => unknown | null): string[]
}

/**
 * How the PDF app names a PDF document's assets beyond its source (`pdfDocumentAssetIds`); without
 * one only the source is read. `src/persistence` does not import `src/pdf`, so the PDF app passes
 * it.
 */
export interface AuxxPdfReader {
  /** Every asset id the parsed `pdf.json` names; may throw or return [] for a document it cannot read. */
  assetIds(json: unknown): string[]
}

const MANIFEST = 'manifest.json'
const RECORDS_ENTRY = 'records.jsonl'
const DOCUMENT_ENTRY: Record<DocumentKind, string> = {
  design: 'design.json',
  pdf: 'pdf.json',
  project: 'project.json',
  template: 'template.json',
  'cost-book': 'cost-book.json',
  estimate: 'estimate.json',
  guide: 'guide.json',
  board: 'board.json',
  directory: 'directory.json',
}
const VERSION_KEY: Record<DocumentKind, string> = {
  design: 'schemaVersion',
  pdf: 'pdfSchemaVersion',
  project: 'projectSchemaVersion',
  template: 'templateSchemaVersion',
  'cost-book': 'costBookSchemaVersion',
  estimate: 'estimateSchemaVersion',
  guide: 'guideSchemaVersion',
  board: 'boardSchemaVersion',
  directory: 'directorySchemaVersion',
}
const ASSETS = 'assets/'
const SHEET_FILE_ENTRY = /^sheets\/([0-9a-f]{64})\.pdf$/
const ASSET_ID = /^[0-9a-f]{64}$/
const MIME = /^[\w.+-]+\/[\w.+-]+$/
const EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
}
/** `assets/<id>.<ext>`: the only name an asset is written to and read from. */
const assetPath = (id: string, mime: string) => `${ASSETS}${id}.${EXTENSIONS[mime] ?? 'bin'}`
const MIB = 1024 * 1024
const KIND_NOUN: Record<DocumentKind, string> = {
  design: 'design',
  pdf: 'PDF document',
  project: 'project',
  template: 'template',
  'cost-book': 'cost book',
  estimate: 'estimate',
  guide: 'guide',
  board: 'board',
  directory: 'company directory',
}
/** "a project", "an estimate". */
const aNoun = (noun: string) => `${/^[aeiou]/.test(noun) ? 'an' : 'a'} ${noun}`

const zip = () => import('fflate')
export const invalid = (message: string) => new PersistenceError('invalid', message)

/** The zip of `kind`'s already serialized document, written as it is. */
async function pack(
  kind: DocumentKind,
  json: string,
  assets: readonly AuxxAsset[],
  /** A project's sheet records (format 10): `records.jsonl`. */
  records: string | null = null,
): Promise<Uint8Array> {
  const { strToU8, zipSync } = await zip()
  const versionKey = VERSION_KEY[kind]
  let schemaVersion: number | null = null
  let role: LibraryEntryRole | undefined
  try {
    const value: unknown = JSON.parse(json)
    if (isPlainObject(value) && typeof value[versionKey] === 'number')
      schemaVersion = value[versionKey]
    role = designEntryRole(kind, value)
  } catch {
    /* written as it is */
  }
  const manifest: AuxxManifest = {
    format: 'auxx',
    formatVersion:
      records === null ? AUXX_FORMAT_VERSION_FOR[kind] : AUXX_PROJECT_RECORDS_FORMAT_VERSION,
    kind,
    appVersion: APP_VERSION,
    schemaVersion,
    ...(role && { role }),
    assets: assets.map((asset) => ({
      id: asset.id,
      path: assetPath(asset.id, asset.mime),
      mime: asset.mime,
      bytes: asset.bytes.length,
    })),
  }
  return zipSync({
    [MANIFEST]: [strToU8(JSON.stringify(manifest, null, 2)), { level: 6 }],
    [DOCUMENT_ENTRY[kind]]: [strToU8(json), { level: 6 }],
    ...(records === null ? {} : { [RECORDS_ENTRY]: [strToU8(records), { level: 6 }] }),
    ...Object.fromEntries(
      assets.map((asset) => [assetPath(asset.id, asset.mime), [asset.bytes, { level: 0 }]]),
    ),
  })
}

/**
 * The zip of an already serialized design: `designJson` is written as it is, not validated (the
 * tests wrap earlier schemas and broken files with it). Images are stored, the JSON files deflated.
 * Throws a `PersistenceError` `invalid` for a design `readAuxxFile` would refuse for its size.
 */
export async function packAuxx(
  designJson: string,
  assets: readonly AuxxAsset[] = [],
): Promise<Uint8Array> {
  assertDesignSize(
    // UTF-8 takes at most three bytes a character: only a long text is measured.
    designJson.length * 3 > AUXX.maxDesignDocumentBytes
      ? new TextEncoder().encode(designJson).length
      : 0,
    assets.reduce((total, asset) => total + asset.bytes.length, 0),
  )
  const file = await pack('design', designJson, assets)
  assertDesignSize(0, file.length)
  return file
}

/** Refuses a design whose document or whole file no reader would take (`AUXX`). */
export function assertDesignSize(documentBytes: number, fileBytes: number): void {
  if (documentBytes > AUXX.maxDesignDocumentBytes || fileBytes > AUXX.maxDesignFileBytes)
    throw invalid(DESIGN_TOO_LARGE_FOR_AUXX)
}

/**
 * The backup of a PDF document: `json` is the document as the PDF app serializes it (written as it
 * is; its library header must be valid) and `source` its original PDF, or null when the store no
 * longer has it (the caller reports it; the backup then holds the document only). `others`: the
 * other files the document names (stamps, images), each up to the PDF asset limit.
 *
 * Throws a `PersistenceError` `invalid`: for a header the library refuses, a `source` that is not
 * the document's source, and with `PDF_TOO_LARGE_FOR_AUXX` for a PDF over
 * `AUXX_LIMITS.maxPdfAssetBytes` or a resulting file over `maxFileBytes`.
 */
export async function writePdfAuxx(
  json: string,
  source: AuxxAsset | null,
  others: readonly AuxxAsset[] = [],
): Promise<Uint8Array> {
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    throw invalid('The PDF document is not valid JSON.')
  }
  const errors = pdfEntryHeaderErrors(value)
  if (errors.length > 0) throw invalid(errors[0])
  const assetId = (value as { source: { assetId: string } }).source.assetId
  if (source && source.id !== assetId)
    throw invalid('The file passed is not the PDF document’s source.')
  if (source && source.bytes.length > AUXX_LIMITS.maxPdfAssetBytes)
    throw invalid(PDF_TOO_LARGE_FOR_AUXX)
  const extra = others.filter((asset) => asset.id !== assetId)
  if (extra.some((asset) => asset.bytes.length > AUXX_LIMITS.maxPdfAssetBytes))
    throw invalid(PDF_TOO_LARGE_FOR_AUXX)
  const unique = [...new Map(extra.map((asset) => [asset.id, asset])).values()]
  const file = await pack('pdf', json, [...(source ? [source] : []), ...unique])
  if (file.length > AUXX_LIMITS.maxFileBytes) throw invalid(PDF_TOO_LARGE_FOR_AUXX)
  return file
}

/**
 * The file of a project (PDF-5 plan; format 8): `project.json` and its Home files (the members are
 * their own files). With sheet records, format 10: `records.jsonl` too, one sheet per line in
 * register order; each must be a valid envelope of a sheet of the register, once. Throws a
 * `PersistenceError` for a project the library would refuse, bad records or a file over a limit.
 */
export async function writeProjectAuxx(
  document: ProjectDocument,
  assets: readonly AuxxAsset[] = [],
  records: readonly SheetRecords[] = [],
): Promise<Uint8Array> {
  const read = readProjectDocument(document)
  if (read.status === 'refused') throw new PersistenceError(read.code, read.errors[0])
  // H20: the project's files, as an estimate's attachments, and the images and stamps its sheet
  // records name; an asset neither names is left out.
  const named = new Set(projectAssetIds(read.document, records))
  const files = [...new Map(assets.map((asset) => [asset.id, asset])).values()].filter((asset) =>
    named.has(asset.id),
  )
  if (files.some((asset) => asset.bytes.length > AUXX_LIMITS.maxAssetBytes))
    throw invalid(
      `A file of this project exceeds the ${AUXX_LIMITS.maxAssetBytes / MIB} MiB limit.`,
    )
  return pack(
    'project',
    serializeProjectDocument(read.document),
    files,
    records.length ? projectRecordsLines(read.document, records) : null,
  )
}

/** `records.jsonl` of a project's sheet records, in register order; throws for bad records. */
export function projectRecordsLines(
  document: ProjectDocument,
  records: readonly SheetRecords[],
): string {
  const order = new Map((document.sheets ?? []).map((sheet, at) => [sheet.id, at]))
  const seen = new Set<string>()
  for (const value of records) {
    const errors = sheetRecordsErrors(value)
    if (errors.length) throw invalid(errors[0])
    if (!order.has(value.sheetId))
      throw invalid(`Sheet records name ${value.sheetId}, which is not a sheet of the project.`)
    if (seen.has(value.sheetId)) throw invalid(`Sheet ${value.sheetId} has records twice.`)
    seen.add(value.sheetId)
  }
  const text = [...records]
    .sort((a, b) => order.get(a.sheetId)! - order.get(b.sheetId)!)
    .map((value) => `${JSON.stringify(value)}\n`)
    .join('')
  if (new TextEncoder().encode(text).length > AUXX.maxDocumentBytes)
    throw invalid(
      `The project’s markups exceed the ${AUXX.maxDocumentBytes / MIB} MiB limit of an .auxx file.`,
    )
  return text
}

/**
 * The sheet records of a format 10 project file: every line a valid envelope of a sheet of the
 * register, once; anything else refuses the whole file.
 */
export function readRecordsLines(text: string, document: ProjectDocument): SheetRecords[] {
  const sheets = new Set((document.sheets ?? []).map((sheet) => sheet.id))
  const seen = new Set<string>()
  const records: SheetRecords[] = []
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    let value: unknown
    try {
      value = JSON.parse(line)
    } catch {
      throw invalid('The sheet records in this .auxx are not valid JSON.')
    }
    const errors = sheetRecordsErrors(value)
    if (errors.length) throw invalid(errors[0])
    const sheetId = (value as SheetRecords).sheetId
    if (!sheets.has(sheetId) || seen.has(sheetId))
      throw invalid('The sheet records in this .auxx do not match the project’s sheets.')
    seen.add(sheetId)
    records.push(value as SheetRecords)
  }
  return records
}

/** The asset ids of a project's files: what its `.auxx` file carries. */
export const projectFileAssetIds = (document: Pick<ProjectDocument, 'files'>): string[] => [
  ...new Set((document.files ?? []).flatMap((file) => (file.assetId ? [file.assetId] : []))),
]

/**
 * The asset ids a project's `.auxx` file and archive carry: its Home files (`projectFileAssetIds`)
 * and the images, stamps and appearances its sheet records name (`sheetRecordsAssetIds`), which no
 * library entry names, so a file without them would lose them.
 */
export const projectAssetIds = (
  document: Pick<ProjectDocument, 'files'>,
  records: Iterable<Pick<SheetRecords, 'markups' | 'groups' | 'calibrations'>> = [],
): string[] => [...sheetRecordsAssetIds(records, new Set(projectFileAssetIds(document)))]

/**
 * The file of a detail board (format 7): `board.json` only, no assets (its clips name library
 * PDFs). Throws a `PersistenceError` for a board the library would refuse.
 */
export async function writeBoardAuxx(document: BoardDocument): Promise<Uint8Array> {
  const read = readBoardDocument(document)
  if (read.status === 'refused') throw new PersistenceError(read.code, read.errors[0])
  return pack('board', serializeBoardDocument(read.document), [])
}

/**
 * The file of the Company directory (format 9): `directory.json` only, no assets. Throws a
 * `PersistenceError` for a directory the library would refuse.
 */
export async function writeDirectoryAuxx(document: CompanyDirectoryDocument): Promise<Uint8Array> {
  const read = readDirectoryDocument(document)
  if (read.status === 'refused') throw new PersistenceError(read.code, read.errors[0])
  return pack('directory', serializeDirectoryDocument(read.document), [])
}

/**
 * The file of a takeoff guide (format 6): `guide.json` and the image files its entries name
 * (`assetIds`). Throws a `PersistenceError` for a guide the library would refuse, or for files over
 * the asset limit. An asset the guide does not name is left out.
 */
export async function writeGuideAuxx(
  document: GuideDocument,
  assets: readonly AuxxAsset[] = [],
): Promise<Uint8Array> {
  const read = readGuideDocument(document)
  if (read.status === 'refused') throw new PersistenceError(read.code, read.errors[0])
  const named = new Set(read.document.assetIds ?? [])
  const files = [...new Map(assets.map((asset) => [asset.id, asset])).values()].filter((asset) =>
    named.has(asset.id),
  )
  if (files.some((asset) => asset.bytes.length > AUXX_LIMITS.maxAssetBytes))
    throw invalid(`A file of this guide exceeds the ${AUXX_LIMITS.maxAssetBytes / MIB} MiB limit.`)
  return pack('guide', serializeGuideDocument(read.document), files)
}

/**
 * The file of a PDF template (format 4): `template.json` and the files it names (`assetIds`,
 * written by the PDF app). Throws a `PersistenceError` for a template the library would refuse, or
 * for files over the asset limit. An asset the template does not name is left out.
 */
export async function writeTemplateAuxx(
  document: StoredTemplateDocument,
  assets: readonly AuxxAsset[] = [],
): Promise<Uint8Array> {
  const read = readTemplateHeader(document)
  if (read.status === 'refused') throw new PersistenceError(read.code, read.errors[0])
  const named = new Set(read.document.assetIds ?? [])
  const files = [...new Map(assets.map((asset) => [asset.id, asset])).values()].filter((asset) =>
    named.has(asset.id),
  )
  if (files.some((asset) => asset.bytes.length > AUXX_LIMITS.maxAssetBytes))
    throw invalid(
      `A file of this template exceeds the ${AUXX_LIMITS.maxAssetBytes / MIB} MiB limit.`,
    )
  return pack('template', serializeTemplateDocument(read.document), files)
}

/**
 * The file of a cost book or an estimate (format 5): `json` is the document as the Estimator
 * serializes it (written as it is; its library header must be valid), with the files its header's
 * `assetIds` names (the Estimator writes them, `estimatorAssetIds`); an asset it does not name is
 * left out. Throws a `PersistenceError` `invalid` for a header the library refuses or a file over
 * the asset limit.
 */
export async function writeEstimatorAuxx(
  json: string,
  assets: readonly AuxxAsset[] = [],
): Promise<Uint8Array> {
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    throw invalid('The Estimator document is not valid JSON.')
  }
  const errors = estimatorEntryHeaderErrors(value)
  if (errors.length > 0) throw invalid(errors[0])
  const document = value as StoredEstimatorDocument
  const named = new Set(estimatorEntryAssetIds(document))
  const files = [...new Map(assets.map((asset) => [asset.id, asset])).values()].filter((asset) =>
    named.has(asset.id),
  )
  if (files.some((asset) => asset.bytes.length > AUXX_LIMITS.maxAssetBytes))
    throw invalid(
      `A file of this ${KIND_NOUN[document.kind]} exceeds the ${AUXX_LIMITS.maxAssetBytes / MIB} MiB limit.`,
    )
  return pack(document.kind, json, files)
}

/** The refusal of a file over `limitBytes`. */
export const fileTooLarge = (limitBytes: number) =>
  invalid(`File exceeds the ${limitBytes / MIB} MiB import limit.`)

/** JSON text starts with `{` or `[` after an optional byte order mark and white space. */
function looksLikeJson(bytes: Uint8Array): boolean {
  let at = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0
  while (at < bytes.length && [0x20, 0x09, 0x0a, 0x0d].includes(bytes[at])) at++
  return bytes[at] === 0x7b || bytes[at] === 0x5b
}

interface DirectoryEntry {
  /** The larger of the stored and the declared size: what reading the entry can allocate. */
  bytes: number
}

/**
 * Reads an `.auxx` file of either kind (designs through `design`). In this order: the zip directory and the manifest with
 * its kind (a file of another kind than `only` is refused here); every size limit from the
 * directory, before the document or an asset is inflated; the document (a design through
 * `parseBackup`, a PDF document by its library header); then each asset the document names, by
 * its exact name, with its SHA-256 checked against that name.
 *
 * Throws a `PersistenceError` for a file that is not an `.auxx`, over a limit, of another kind
 * than `only`, or whose document is rejected. A missing or wrong asset never rejects the
 * document: its id is in `missing`. Entries the document does not name are not read.
 */
export async function readAuxxFile(
  bytes: Uint8Array,
  only: DocumentKind | undefined,
  design: AuxxDesignReader | null,
  pdf: AuxxPdfReader | null = null,
): Promise<AuxxAnyContent | { kind: 'design'; unread: true }> {
  if (bytes.length > AUXX.maxDesignFileBytes) throw fileTooLarge(AUXX.maxDesignFileBytes)
  if (looksLikeJson(bytes)) throw invalid(JSON_BACKUP_REFUSAL)
  const { strFromU8, unzipSync } = await zip()

  // 1. The directory. The filter sees every entry before it is inflated and inflates none here.
  const directory = new Map<string, DirectoryEntry>()
  const notAuxx = () =>
    invalid(only === 'design' ? 'This is not an .auxx design file.' : 'This is not an .auxx file.')
  try {
    unzipSync(bytes, {
      filter: (file) => {
        if (directory.has(file.name)) throw notAuxx()
        directory.set(file.name, { bytes: Math.max(file.size, file.originalSize) })
        return false
      },
    })
  } catch {
    throw notAuxx()
  }
  /** Inflates exactly the named entries; a name the directory lacks is absent from the result. */
  const inflate = (names: readonly string[]): Record<string, Uint8Array> => {
    try {
      return unzipSync(bytes, { filter: (file) => names.includes(file.name) })
    } catch {
      throw invalid('The .auxx file is damaged.')
    }
  }

  const manifestEntry = directory.get(MANIFEST)
  if (!manifestEntry || manifestEntry.bytes > MAX_BACKUP_BYTES) throw notAuxx()
  let manifest: unknown
  try {
    manifest = JSON.parse(strFromU8(inflate([MANIFEST])[MANIFEST]))
  } catch {
    throw notAuxx()
  }
  if (!isPlainObject(manifest) || manifest.format !== 'auxx') throw notAuxx()
  const formatVersion = manifest.formatVersion
  if (typeof formatVersion !== 'number' || formatVersion > AUXX_FORMAT_VERSION)
    throw new PersistenceError(
      'unsupported',
      typeof formatVersion === 'number'
        ? archiveMessage(AUXX_NEWER_MESSAGE)
        : 'This .auxx file version is unsupported. Keep the original file.',
    )
  // The kind: every file this build reads names it (format 2 onward; SU13).
  const kind = manifest.kind
  if (kind === undefined)
    throw new PersistenceError(
      'unsupported',
      'This .auxx file version is unsupported. Keep the original file.',
    )
  if (!DOCUMENT_KINDS.includes(kind as DocumentKind))
    throw new PersistenceError(
      'unsupported',
      'This .auxx file holds a kind of document this version cannot open. Keep the original file.',
    )
  if (!auxxReadableFormatVersions(kind as DocumentKind).includes(formatVersion))
    throw new PersistenceError(
      'unsupported',
      'This .auxx file version is unsupported. Keep the original file.',
    )
  const documentKind = kind as DocumentKind
  if (only && documentKind !== only)
    throw invalid(
      only === 'project' ||
        only === 'template' ||
        only === 'guide' ||
        only === 'board' ||
        only === 'directory' ||
        isEstimatorEntryKind(only)
        ? `This .auxx file holds ${aNoun(KIND_NOUN[documentKind])}, not ${aNoun(KIND_NOUN[only])}.`
        : documentKind === 'pdf'
          ? AUXX_HOLDS_PDF
          : documentKind === 'project'
            ? AUXX_HOLDS_PROJECT
            : documentKind === 'template'
              ? AUXX_HOLDS_TEMPLATE
              : isEstimatorEntryKind(documentKind)
                ? AUXX_HOLDS_ESTIMATOR
                : documentKind === 'guide'
                  ? AUXX_HOLDS_GUIDE
                  : documentKind === 'board'
                    ? AUXX_HOLDS_BOARD
                    : documentKind === 'directory'
                      ? AUXX_HOLDS_DIRECTORY
                      : AUXX_HOLDS_DESIGN,
    )

  // 2. Sizes, from the directory. Only a design's file may pass `maxFileBytes`.
  if (documentKind !== 'design' && bytes.length > AUXX.maxFileBytes)
    throw fileTooLarge(AUXX.maxFileBytes)
  const documentName = DOCUMENT_ENTRY[documentKind]
  const documentEntry = directory.get(documentName)
  if (!documentEntry) throw notAuxx()
  const documentLimit =
    documentKind === 'design' ? AUXX.maxDesignDocumentBytes : AUXX.maxDocumentBytes
  if (documentEntry.bytes > documentLimit)
    throw invalid(`Backup exceeds the ${documentLimit / MIB} MiB import limit.`)
  const assetLimit =
    documentKind === 'pdf' ? AUXX_LIMITS.maxPdfAssetBytes : AUXX_LIMITS.maxAssetBytes
  for (const [name, entry] of directory)
    if (name.startsWith(ASSETS) && entry.bytes > assetLimit)
      throw invalid(`A file in this .auxx exceeds the ${assetLimit / MIB} MiB limit.`)
  // Format 10: a project's sheet records, read only from a project file of that version.
  const recordsEntry =
    documentKind === 'project' && formatVersion >= AUXX_PROJECT_RECORDS_FORMAT_VERSION
      ? directory.get(RECORDS_ENTRY)
      : undefined
  if (recordsEntry && recordsEntry.bytes > AUXX.maxDocumentBytes)
    throw invalid(`Backup exceeds the ${AUXX.maxDocumentBytes / MIB} MiB import limit.`)

  // Without a design reader (the PDF app) a design file is only recognised.
  if (documentKind === 'design' && !design) return { kind: 'design', unread: true }

  // 3. The document: a design with atomic validation and schema upgrade; a PDF document by its
  // library header (the PDF app validates and upgrades the rest); a project in full, with the files
  // its Home records name.
  const text = strFromU8(inflate([documentName])[documentName])
  let projectContent: {
    kind: 'project'
    document: ProjectDocument
    records?: SheetRecords[]
    sheetFiles?: string[]
  } | null = null
  if (documentKind === 'project') {
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      throw invalid('The project in this .auxx is not valid JSON.')
    }
    const read = readProjectDocument(json)
    if (read.status === 'refused') throw new PersistenceError(read.code, read.errors[0])
    projectContent = { kind: 'project', document: read.document }
    const sheetFiles = [...directory.keys()].flatMap((name) => {
      const match = formatVersion >= AUXX_ARCHIVE_FORMAT_VERSION && SHEET_FILE_ENTRY.exec(name)
      return match ? [match[1]] : []
    })
    if (sheetFiles.length) projectContent.sheetFiles = sheetFiles
    if (recordsEntry) {
      const records = readRecordsLines(
        strFromU8(inflate([RECORDS_ENTRY])[RECORDS_ENTRY]),
        read.document,
      )
      if (records.length) projectContent.records = records
    }
  }
  if (documentKind === 'board') {
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      throw invalid('The board in this .auxx is not valid JSON.')
    }
    const read = readBoardDocument(json)
    if (read.status === 'refused') throw new PersistenceError(read.code, read.errors[0])
    return { kind: 'board', document: read.document, assets: [], missing: [] }
  }
  if (documentKind === 'directory') {
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      throw invalid('The company directory in this .auxx is not valid JSON.')
    }
    const read = readDirectoryDocument(json)
    if (read.status === 'refused') throw new PersistenceError(read.code, read.errors[0])
    return { kind: 'directory', document: read.document, assets: [], missing: [] }
  }
  let named: string[]
  let designDocument: AnyDesign | null = null
  let content:
    | { kind: 'design'; document: AnyDesign }
    | { kind: 'pdf'; json: unknown }
    | { kind: 'template'; document: StoredTemplateDocument }
    | { kind: 'guide'; document: GuideDocument }
    | { kind: EstimatorEntryKind; json: StoredEstimatorDocument }
    | {
        kind: 'project'
        document: ProjectDocument
        records?: SheetRecords[]
        sheetFiles?: string[]
      }
  if (projectContent) {
    content = projectContent
    named = projectAssetIds(projectContent.document, projectContent.records)
  } else if (documentKind === 'guide') {
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      throw invalid('The guide in this .auxx is not valid JSON.')
    }
    const read = readGuideDocument(json)
    if (read.status === 'refused') throw new PersistenceError(read.code, read.errors[0])
    content = { kind: 'guide', document: read.document }
    named = [...(read.document.assetIds ?? [])]
  } else if (isEstimatorEntryKind(documentKind)) {
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      throw invalid(`The ${KIND_NOUN[documentKind]} in this .auxx is not valid JSON.`)
    }
    const errors = estimatorEntryHeaderErrors(json)
    if (!errors.length && (json as StoredEstimatorDocument).kind !== documentKind)
      errors.push(`The document in this .auxx is not ${aNoun(KIND_NOUN[documentKind])}.`)
    if (errors.length > 0) throw invalid(errors[0])
    content = { kind: documentKind, json: json as StoredEstimatorDocument }
    named = estimatorEntryAssetIds(json as StoredEstimatorDocument)
  } else if (documentKind === 'template') {
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      throw invalid('The template in this .auxx is not valid JSON.')
    }
    const read = readTemplateHeader(json)
    if (read.status === 'refused') throw new PersistenceError(read.code, read.errors[0])
    content = { kind: 'template', document: read.document }
    named = [...(read.document.assetIds ?? [])]
  } else if (documentKind === 'design') {
    const document = await design!.parse(text)
    content = { kind: 'design', document }
    named = design!.assetIds(document)
    designDocument = document
  } else {
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      throw invalid('The PDF document in this .auxx is not valid JSON.')
    }
    const errors = pdfEntryHeaderErrors(json)
    if (errors.length > 0) throw invalid(errors[0])
    content = { kind: 'pdf', json }
    const sourceId = (json as { source: { assetId: string } }).source.assetId
    let others: string[] = []
    try {
      others = pdf ? pdf.assetIds(json) : []
    } catch {
      /* a document the PDF app cannot read: it refuses it after this; the source only */
    }
    named = [...new Set([sourceId, ...others.filter((id) => typeof id === 'string')])]
  }

  // 4. The assets the document names. The manifest gives the type; the name is built here.
  const listed = new Map<string, string>()
  if (Array.isArray(manifest.assets))
    for (const item of manifest.assets)
      if (isPlainObject(item) && typeof item.id === 'string' && typeof item.mime === 'string')
        listed.set(item.id, MIME.test(item.mime) ? item.mime : 'application/octet-stream')
  // A design's link snapshots name files of the linked design (DLK6): read each snapshot here.
  if (designDocument && design?.linkedAssetIds) {
    const readJson = (id: string): unknown | null => {
      const mime = listed.get(id)
      if (mime === undefined || !ASSET_ID.test(id)) return null
      const path = assetPath(id, mime)
      const file = inflate([path])[path]
      if (!file) return null
      try {
        return JSON.parse(new TextDecoder().decode(file))
      } catch {
        return null
      }
    }
    named = [...new Set([...named, ...design.linkedAssetIds(designDocument, readJson)])]
  }
  const wanted = named.filter((id) => ASSET_ID.test(id) && listed.has(id))
  const files = inflate(wanted.map((id) => assetPath(id, listed.get(id)!)))
  const assets: AuxxAsset[] = []
  const missing: string[] = []
  for (const id of named) {
    const mime = listed.get(id)
    const file = mime === undefined ? undefined : files[assetPath(id, mime)]
    if (mime !== undefined && file && (await sha256Hex(file)) === id)
      assets.push({ id, mime, bytes: file })
    else missing.push(id)
  }
  return { ...content, assets, missing }
}

/**
 * Reads an `.auxx` file for the PDF app: a PDF backup as `readAuxxAny` returns it; a design backup
 * is only recognised (`{ kind: 'design' }`, its document not read) for the design app to import.
 * A project's file is refused with `AUXX_HOLDS_PROJECT` (`readProjectAuxx` reads it).
 */
export async function readPdfAuxx(
  bytes: Uint8Array,
  pdf: AuxxPdfReader | null = null,
): Promise<AuxxPdfContent | { kind: 'design' }> {
  const content = await readAuxxFile(bytes, undefined, null, pdf)
  if (content.kind === 'project') throw invalid(AUXX_HOLDS_PROJECT)
  if (content.kind === 'template') throw invalid(AUXX_HOLDS_TEMPLATE)
  if (isEstimatorEntryKind(content.kind)) throw invalid(AUXX_HOLDS_ESTIMATOR)
  if (content.kind === 'guide') throw invalid(AUXX_HOLDS_GUIDE)
  if (content.kind === 'board') throw invalid(AUXX_HOLDS_BOARD)
  if (content.kind === 'directory') throw invalid(AUXX_HOLDS_DIRECTORY)
  return content.kind === 'pdf' ? (content as AuxxPdfContent) : { kind: 'design' }
}

/**
 * Reads a cost book's or an estimate's `.auxx` file (format 5): the document with its library
 * header checked (the Estimator validates and upgrades the rest, `readEstimatorDocument`) and the
 * files the header names. A file of another kind than `kind` is refused before its document is read.
 */
export async function readEstimatorAuxx(
  bytes: Uint8Array,
  kind: EstimatorEntryKind,
): Promise<AuxxEstimatorContent> {
  const content = await readAuxxFile(bytes, kind, null)
  if (content.kind !== kind) throw invalid(AUXX_HOLDS_DESIGN)
  return content as AuxxEstimatorContent
}

/** Reads a board's `.auxx` file (format 7): the board, validated and upgraded. */
export async function readBoardAuxx(bytes: Uint8Array): Promise<AuxxBoardContent> {
  const content = await readAuxxFile(bytes, 'board', null)
  if (content.kind !== 'board') throw invalid(AUXX_HOLDS_DESIGN)
  return content
}

/** Reads the Company directory's `.auxx` file (format 9): the directory, validated and upgraded. */
export async function readDirectoryAuxx(bytes: Uint8Array): Promise<AuxxDirectoryContent> {
  const content = await readAuxxFile(bytes, 'directory', null)
  if (content.kind !== 'directory') throw invalid(AUXX_HOLDS_DESIGN)
  return content
}

/**
 * Reads a guide's `.auxx` file (format 6): the guide, validated and upgraded, and the files it
 * names. A file of another kind is refused before its document is read.
 */
export async function readGuideAuxx(bytes: Uint8Array): Promise<AuxxGuideContent> {
  const content = await readAuxxFile(bytes, 'guide', null)
  if (content.kind !== 'guide') throw invalid(AUXX_HOLDS_DESIGN)
  return content
}

/**
 * Reads a template's `.auxx` file (format 4): the template with its envelope checked (the PDF app
 * validates the sections) and the files it names. A file of another kind is refused before its
 * document is read.
 */
export async function readTemplateAuxx(bytes: Uint8Array): Promise<AuxxTemplateContent> {
  const content = await readAuxxFile(bytes, 'template', null)
  if (content.kind !== 'template') throw invalid(AUXX_HOLDS_DESIGN)
  return content
}

/**
 * Reads a project's `.auxx` file (format 8, or a set's of formats 3 to 7): the project, validated
 * and upgraded. A file of another kind is refused (`AUXX_HOLDS_PDF`, `AUXX_HOLDS_DESIGN`) before
 * its document is read.
 */
export async function readProjectAuxx(bytes: Uint8Array): Promise<ProjectDocument> {
  const content = await readAuxxFile(bytes, 'project', null)
  if (content.kind !== 'project') throw invalid(AUXX_HOLDS_DESIGN)
  return content.document
}

/** `readProjectAuxx` with the project's files the file holds. */
export async function readProjectAuxxContent(bytes: Uint8Array): Promise<AuxxProjectContent> {
  const content = await readAuxxFile(bytes, 'project', null)
  if (content.kind !== 'project') throw invalid(AUXX_HOLDS_DESIGN)
  return content
}

/**
 * The kind of an `.auxx` file from its manifest alone (nothing else is inflated), or null when it
 * is not a readable `.auxx`: the design app's import sends a PDF backup to the PDF app.
 */
export async function readAuxxKind(bytes: Uint8Array): Promise<DocumentKind | null> {
  if (bytes.length > AUXX.maxDesignFileBytes || looksLikeJson(bytes)) return null
  try {
    const { strFromU8, unzipSync } = await zip()
    const files = unzipSync(bytes, {
      filter: (file) => file.name === MANIFEST && file.originalSize <= MAX_BACKUP_BYTES,
    })
    const manifest: unknown = JSON.parse(strFromU8(files[MANIFEST]))
    if (!isPlainObject(manifest) || manifest.format !== 'auxx') return null
    // Every file this build reads names its kind (SU13).
    const kind = manifest.kind
    return DOCUMENT_KINDS.includes(kind as DocumentKind) ? (kind as DocumentKind) : null
  } catch {
    return null
  }
}
