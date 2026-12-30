/**
 * A project's full archive (`.auxx` format 11): the project file with every sheet file its register
 * names, for sending, not the working file. Desktop only in the app (about 4 GB at 10k sheets; the
 * main process streams it from the project's folder, `desktop/main/project-archive.ts`), but the
 * functions here take any sink, chunk source and `ProjectSheetStorage`. The zip and the layout are
 * `auxx-archive-zip.ts`; this file validates what goes in and what comes out with the library's own
 * checks:
 *
 * - `projectArchiveParts`: the project (`readProjectDocument`), its Home files and its sheet
 *   records (`projectRecordsLines`), serialized as the writer takes them;
 * - `writeProjectArchive`: those parts and the sheet files, streamed to a sink;
 * - `readProjectArchive`: a streamed read, the project and records validated as soon as they
 *   arrive (before any sheet file is handed out), each sheet file to `putSheetFile` as it comes;
 * - `restoreProjectArchive`: sheet files and records into a `ProjectSheetStorage` under the id the
 *   project gets (the desktop's import gives a copy a new id when another working copy has it).
 *
 * A refusal is a `PersistenceError` (`invalid`; `unsupported` for a newer format). Sheet files a
 * refused read already wrote are named by no register and fall to the release scan.
 */
import { APP_VERSION } from '../config/app-info'
import {
  type ArchiveAsset,
  ArchiveError,
  type ArchiveReadOptions,
  type ArchiveSheetFile,
  type ArchiveSink,
  ARCHIVE_READ_LIMITS,
  type ProjectArchiveParts,
  type ProjectArchiveRead,
  type ProjectArchiveWritten,
  readProjectArchiveParts,
  writeProjectArchiveParts,
  type ZipWriterOptions,
} from './auxx-archive-zip'
import {
  archiveMessage,
  projectAssetIds,
  projectRecordsLines,
  readRecordsLines,
} from './auxx-format'
import { AUXX, PersistenceError } from './library-store'
import {
  type ProjectDocument,
  readProjectDocument,
  serializeProjectDocument,
} from './project-document'
import { registerAssetIds } from './project-register'
import type { ProjectSheetStorage, SheetRecords, SheetSaveAnswer } from './project-sheet-storage'

const MIB = 1024 * 1024

/** An `ArchiveError` as the library's `PersistenceError`; other errors as they are. */
const asPersistence = (error: unknown): unknown =>
  error instanceof ArchiveError
    ? new PersistenceError(error.code, archiveMessage(error.message))
    : error

/**
 * The validated, serialized parts of a project's archive: the project as the library would store
 * it, the Home files and the files its records name (each within `AUXX.maxAssetBytes`,
 * `projectAssetIds`), its records (`records.jsonl`,
 * register order, each a sheet of the register once) and every register revision's sheet file.
 * Throws a `PersistenceError` for a project the library refuses or bad records.
 */
export function projectArchiveParts(
  document: ProjectDocument,
  assets: readonly ArchiveAsset[],
  records: readonly SheetRecords[],
): ProjectArchiveParts & { document: ProjectDocument } {
  const read = readProjectDocument(document)
  if (read.status === 'refused') throw new PersistenceError(read.code, read.errors[0])
  const named = new Set(projectAssetIds(read.document, records))
  const files = [...new Map(assets.map((asset) => [asset.id, asset])).values()].filter((asset) =>
    named.has(asset.id),
  )
  if (files.some((asset) => asset.bytes.length > AUXX.maxAssetBytes))
    throw new PersistenceError(
      'invalid',
      `A file of this project exceeds the ${AUXX.maxAssetBytes / MIB} MiB limit.`,
    )
  return {
    document: read.document,
    projectJson: serializeProjectDocument(read.document),
    recordsJsonl: records.length ? projectRecordsLines(read.document, records) : null,
    assets: files,
    sha256s: registerAssetIds(read.document.sheets),
  }
}

export interface ProjectArchiveInput {
  document: ProjectDocument
  /** The project's Home files and its records' files (those neither names are left out). */
  assets?: readonly ArchiveAsset[]
  /** Its sheet records (`readProjectSheetRecords`, after flushing the open project store). */
  records?: readonly SheetRecords[]
  /** One sheet file by SHA-256, read when written; null when absent (listed in `missing`). */
  sheetFile(sha256: string): Promise<ArchiveSheetFile>
  /** Its size without reading it (desktop: `stat`); else a `Blob`'s `size`. */
  sheetFileSize?(sha256: string): Promise<number | null>
}

/**
 * Writes a project's full archive (format 11) to `sink`, one entry at a time; nothing is held
 * whole but one sheet file. Throws a `PersistenceError` before the first byte for a project or
 * records the library refuses; a sheet file the storage lacks is in the answer's `missing`.
 */
export async function writeProjectArchive(
  input: ProjectArchiveInput,
  sink: ArchiveSink,
  options: ZipWriterOptions = {},
): Promise<ProjectArchiveWritten> {
  const parts = projectArchiveParts(input.document, input.assets ?? [], input.records ?? [])
  try {
    return await writeProjectArchiveParts(
      {
        projectJson: parts.projectJson,
        recordsJsonl: parts.recordsJsonl,
        assets: parts.assets,
        sha256s: parts.sha256s,
        appVersion: APP_VERSION,
        sheetFile: input.sheetFile,
        ...(input.sheetFileSize ? { sheetFileSize: input.sheetFileSize } : {}),
      },
      sink,
      options,
    )
  } catch (error) {
    throw asPersistence(error)
  }
}

/** A project archive read and validated. */
export interface ProjectArchiveContent {
  /** Validated and upgraded (`readProjectDocument`). */
  document: ProjectDocument
  /** Envelopes checked, each a sheet of the register once, in the file's order. */
  records: SheetRecords[]
  /** The Home files and records' files (`projectAssetIds`) it holds with the right content. */
  assets: ArchiveAsset[]
  /** Home files and records' files the project names that the archive lacks. */
  missingAssets: string[]
  /** The sheet files written to the target. */
  sheets: string[]
  /** Sheet files the register names that the archive does not hold. */
  missing: string[]
}

/** The project of `project.json`, validated and upgraded; throws a `PersistenceError`. */
function projectOf(projectJson: string): ProjectDocument {
  let json: unknown
  try {
    json = JSON.parse(projectJson)
  } catch {
    throw new PersistenceError('invalid', 'The project in this .auxx is not valid JSON.')
  }
  const read = readProjectDocument(json)
  if (read.status === 'refused') throw new PersistenceError(read.code, read.errors[0])
  return read.document
}

/**
 * Validates an archive's parts as `readProjectArchive` does (the desktop's import reads them in
 * the main process, `importArchive`): the project, its records, and which of the register's sheet
 * files and the project's Home files are missing.
 */
export function projectArchiveContent(
  read: Pick<ProjectArchiveRead, 'projectJson' | 'recordsJsonl' | 'assets' | 'sheets'>,
): ProjectArchiveContent {
  const document = projectOf(read.projectJson)
  const records = read.recordsJsonl === null ? [] : readRecordsLines(read.recordsJsonl, document)
  const named = projectAssetIds(document, records)
  const assets = read.assets.filter((asset) => named.includes(asset.id))
  const held = new Set(read.sheets)
  return {
    document,
    records,
    assets,
    missingAssets: named.filter((id) => !assets.some((asset) => asset.id === id)),
    sheets: [...read.sheets],
    missing: registerAssetIds(document.sheets).filter((sha) => !held.has(sha)),
  }
}

/**
 * Reads a project archive streamed from `chunks` (format 11, or a project file of formats 8 to 10)
 * holding one entry at a time. The project and its records are validated when they arrive, before
 * the first sheet file, so an archive whose project is refused writes nothing; each sheet file
 * (its SHA-256 checked against its name) goes to `target.putSheetFile` as it arrives. Throws a
 * `PersistenceError`; sheet files written before a later refusal (a damaged sheet entry) are named
 * by no register and fall to the release scan.
 */
export async function readProjectArchive(
  chunks: AsyncIterable<Uint8Array>,
  target: { putSheetFile(sha256: string, file: Blob): Promise<void> },
  options: Pick<ArchiveReadOptions, 'limits'> = {},
): Promise<ProjectArchiveContent> {
  try {
    const read = await readProjectArchiveParts(
      chunks,
      {
        project: (projectJson, recordsJsonl) => {
          const document = projectOf(projectJson)
          if (recordsJsonl !== null) readRecordsLines(recordsJsonl, document)
        },
        putSheetFile: (sha256, file) => target.putSheetFile(sha256, file),
      },
      {
        limits: {
          ...ARCHIVE_READ_LIMITS,
          maxDocumentBytes: AUXX.maxDocumentBytes,
          ...options.limits,
        },
      },
    )
    return projectArchiveContent(read)
  } catch (error) {
    throw asPersistence(error)
  }
}

/** What a restore did: per sheet, its records `saved` or in `conflicts` (another writer's). */
export interface ProjectArchiveRestored {
  saved: string[]
  conflicts: string[]
}

/**
 * Restores an archive's sheet files (when given, the in-memory path; a streamed read wrote them
 * already) and its records into `storage` under `projectId` (the id the project got, which may be a
 * copy's): the records in one `saveRecords` batch with no base revision, so a sheet that already
 * has records there is answered `conflict` and left as it is. Summaries are not restored (the
 * project index recomputes them).
 */
export async function restoreProjectArchive(
  storage: Pick<ProjectSheetStorage, 'putSheetFile' | 'saveRecords'>,
  projectId: string,
  content: {
    records: readonly SheetRecords[]
    sheetFiles?: readonly { sha256: string; file: Blob }[]
  },
): Promise<ProjectArchiveRestored> {
  for (const sheet of content.sheetFiles ?? [])
    await storage.putSheetFile(projectId, sheet.sha256, sheet.file)
  if (!content.records.length) return { saved: [], conflicts: [] }
  const answers: SheetSaveAnswer[] = await storage.saveRecords(projectId, {
    writes: content.records.map((records) => ({
      sheetId: records.sheetId,
      baseRevision: null,
      records: {
        pdfSchemaVersion: records.pdfSchemaVersion,
        setupRevision: records.setupRevision,
        markups: records.markups,
        groups: records.groups,
        calibrations: records.calibrations,
      },
    })),
  })
  return {
    saved: answers.filter((answer) => answer.status === 'saved').map((answer) => answer.sheetId),
    conflicts: answers
      .filter((answer) => answer.status === 'conflict')
      .map((answer) => answer.sheetId),
  }
}
