/**
 * Project-owned sheet files and per-sheet records. The contract every platform implements: the web
 * (`project-sheet-web.ts`: sheet files in the asset store, records in the IndexedDB database
 * `auxx-lift-builder:project-sheets`), the desktop
 * (`src/platform/desktop/project-sheet-storage.ts`: a folder per project,
 * `desktop/main/project-sheets.ts`) and the cloud (its own package, the same interface).
 *
 * **Sheet files** are the PDFs intake splits a received volume into, one per drawing sheet or spec
 * section, keyed by the SHA-256 of their bytes (lowercase hex, an asset id). They are drawings only,
 * written once at intake and never again (SH6), owned by the project and never listed in the Design
 * Library (SH5): no library entry names them; the register's revisions do (`ProjectSheetRevision.
 * sha256`, which the release scan reads, `registerAssetIds`).
 *
 * **Sheet records** are the project's records of one register sheet (`ProjectSheet.id`): the
 * markups, groups and calibrations of that sheet's pages, in the shapes of a PDF document's
 * `records.markups`, `records.groups` and `records.calibrations` (`src/pdf/model`).
 * `src/persistence` may not import `src/pdf` (`.dependency-cruiser.cjs`, `design-app-not-pdf`), so
 * the storage keeps them as validated JSON: it checks the envelope (`sheetRecordsErrors`) and the
 * PDF app validates and upgrades the content with a PDF document's own validators
 * (`SheetRecordsContentReader`, injected by the project store), as the library does for a project's
 * `takeoff` setup (`projectTakeoffEnvelopeErrors` here, `projectTakeoffErrors` in the PDF app). The
 * content carries the `pdfSchemaVersion` it was written in, so a PDF schema step upgrades stored
 * sheets when they are read, not by rewriting every sheet.
 *
 * Every write of a sheet's records makes a new `revision` (compare-and-swap token): a batch save
 * names the revision each sheet was read at, and is answered per sheet (`saved` or `conflict`), so
 * one stale sheet never blocks the others. **Summaries** (usage and quantity summaries, the usage
 * index "kept with the sheet records") are stored apart from the records, written in the same save,
 * so project totals never load every sheet's records. Their content is the project index's; here it
 * is opaque JSON stamped with the records revision it was computed from.
 *
 * Saved formats: a sheet records value is `sheetRecordsVersion` 1 (this file). It is not a library
 * document, travels in a project's `.auxx` as `records.jsonl` (format 10, `auxx-format.ts`) and is
 * listed in docs/plans/foundation/saving-and-recovery.md.
 */
import { isPlainObject, isSafeId, unsupportedKeys } from '../model/validation'
import { formatBytes } from './asset-store'
import type { IntakeJournalEntry, IntakeJournalPut } from './intake-journal'
import { type LibraryRepository, PersistenceError } from './library-store'

/** The envelope version of a stored `SheetRecords` value. */
export const SHEET_RECORDS_VERSION = 1

/**
 * The id the project store keeps its cascade journal under, beside the sheets' records. It is this
 * device's unfinished work, so it stays here: it never goes to the cloud or comes from it.
 */
export const SHEET_JOURNAL_ID = 'auxx-cascade-journal'

/** A sheet file's id: the SHA-256 of its bytes in lowercase hex (an asset id). */
export const SHEET_FILE_ID = /^[0-9a-f]{64}$/

/**
 * The records of one register sheet in a project. `Markup`, `Group` and `Calibration` are the PDF
 * app's `PdfMarkup`, `PdfMarkupGroup` and `PdfCalibration` once its reader validated them; stored
 * and handed out by the storage they are `unknown` (envelope checked only).
 */
export interface SheetRecords<Markup = unknown, Group = unknown, Calibration = unknown> {
  sheetRecordsVersion: typeof SHEET_RECORDS_VERSION
  /** The register sheet (`ProjectSheet.id`). */
  sheetId: string
  /** Compare-and-swap token: new with every write, assigned by the storage. */
  revision: string
  /** The PDF schema the markups, groups and calibrations are written in (`pdfSchemaVersion`). */
  pdfSchemaVersion: number
  /**
   * The project setup revision whose cascades this sheet has applied (lazy cascades run when the
   * sheet loads, eager ones as a background job). 0: none. The project's own counter is
   * `ProjectDocument.setupRevision`.
   */
  setupRevision: number
  /** In the sheet's record order (SH12: the second key of the project-wide markup order). */
  markups: Markup[]
  /** Groups never span pages, so a group is always one sheet's. */
  groups: Group[]
  /** Page scales and scale regions of the sheet's pages. */
  calibrations: Calibration[]
  /** ISO 8601 time of the write, set by the storage. */
  modifiedAt: string
}

/** What a write gives: the records without what the storage assigns. */
export type SheetRecordsContent<Markup = unknown, Group = unknown, Calibration = unknown> = Omit<
  SheetRecords<Markup, Group, Calibration>,
  'sheetRecordsVersion' | 'sheetId' | 'revision' | 'modifiedAt'
>

/**
 * A sheet's usage and quantity summary (markups per condition, status and layer, zone markups,
 * category values, custom column values, base measures), stored apart from the records.
 * `recordsRevision` is the records revision it was computed from: a summary whose revision is not
 * the stored records' is stale (a crash between two stores cannot happen on the web, where both go
 * in one transaction; on desktop the journal replays both).
 */
export interface SheetSummary<Data = unknown> {
  sheetId: string
  recordsRevision: string
  setupRevision: number
  data: Data
}

/** One sheet's records to write in a batch. */
export interface SheetRecordsWrite {
  sheetId: string
  /** The revision the writer read; null: the writer read no records (a new sheet). */
  baseRevision: string | null
  records: SheetRecordsContent
  /** The sheet's summary computed from `records`; absent: the stored summary is removed. */
  summary?: { setupRevision: number; data: unknown }
}

/** One sheet's records to delete in a batch (its summary goes with them). */
export interface SheetRecordsDeletion {
  sheetId: string
  baseRevision: string
}

/** The dirty sheets of one autosave flush. A sheet appears once across `writes` and `deletes`. */
export interface SheetRecordsBatch {
  writes: readonly SheetRecordsWrite[]
  deletes?: readonly SheetRecordsDeletion[]
}

/**
 * The answer for one sheet of a batch:
 * - `saved`: written (`revision` the new one) or deleted (`revision` null);
 * - `conflict`: another writer changed the sheet since `baseRevision`; nothing was written for it.
 *   `revision` is the stored one (null: none stored), so the caller can read and merge.
 */
export type SheetSaveAnswer =
  | { sheetId: string; status: 'saved'; revision: string | null }
  | { sheetId: string; status: 'conflict'; revision: string | null }

/** Where a storage keeps its data: as the asset store's (`AssetAvailability`). */
export type ProjectSheetAvailability = 'persistent' | 'session' | 'none'

/** What a desktop start found of an interrupted save (the journal, `pending.json`). */
export interface SheetStorageRecovery {
  projectId: string
  /** `replayed`: the journal was applied again; `unreadable`: it was set aside, not applied. */
  status: 'replayed' | 'unreadable'
  /** The sheets the journal named (empty when unreadable). */
  sheetIds: string[]
}

/** Entries by id, as stored. A sheet sync entry's shape is `src/cloud/sheet-sync.ts`'s to check. */
export type SheetSyncPairs = [id: string, entry: unknown][]

/** Changes to a project's sheet sync entries; a null entry removes it. */
export interface SheetSyncChanges {
  files?: readonly (readonly [id: string, entry: unknown])[]
  sheets?: readonly (readonly [id: string, entry: unknown])[]
}

/**
 * What this device has written down of a project's sheets and the cloud, per file and per sheet.
 * Working state: no schema step. Deleting the project's local sheets removes it. A failed `apply`
 * rejects `PersistenceError`; on desktop it may still be applied later from its journal, which is
 * safe since a change holds final values.
 */
export interface SheetSyncStorage {
  /** A project never written has no entries. */
  read(projectId: string): Promise<{ files: SheetSyncPairs; sheets: SheetSyncPairs }>
  apply(projectId: string, changes: SheetSyncChanges): Promise<void>
  /**
   * The cloud's sheet heads as last read here, whole (PW8; the synced storage's to check), so an
   * offline open knows them too. Null: never read on this device. Kept apart from the entries, which
   * are written with every push, since heads hold their summaries.
   */
  readHeads(projectId: string): Promise<unknown>
  writeHeads(projectId: string, heads: unknown): Promise<void>
}

/**
 * Why a linked project's sheet file could not be had (`sheetFileProblem`): no connection to the
 * cloud, or it never reached the cloud (PW13), `holder` the person's name where it is known.
 */
export type SheetFileProblem =
  | { reason: 'connection' }
  | { reason: 'not-uploaded'; holder: string | null }

/**
 * `getRecords`: sheets the cloud holds that could not be fetched (or that may be in the cloud,
 * while its heads were never read), and stored copies whose envelope is broken
 * (`storedSheetRecordsOf`). Never left out, since a sheet left out reads as empty and the next edit
 * would save that. `found` holds what could be read.
 */
export class SheetRecordsUnavailable extends PersistenceError {
  constructor(
    readonly found: ReadonlyMap<string, SheetRecords>,
    readonly missing: readonly string[],
  ) {
    super('unavailable', 'These sheets need a connection.')
    this.name = 'SheetRecordsUnavailable'
  }
}

/** A read back of a project's drawing indexes (`drawingIndexReadBack`, PW20). */
export interface DrawingIndexReadBack {
  running: boolean
  done: number
  total: number
  failed: number
}

/** Why Clear downloaded sheets left a file on this device (PW16). */
export type SheetFileKept = 'not-uploaded' | 'open' | 'named'

/** What must stay besides what has not reached the cloud (`clearDownloadedSheets`, PW16). */
export interface SheetFileHolds {
  /** Named by a document or another project on this device, or by an intake still running. */
  named: ReadonlySet<string>
  /** Of a sheet open in a tab. */
  open: ReadonlySet<string>
  /** What the cloud holds, when it could be asked: a file not in it counts as not uploaded. */
  inCloud?: ReadonlySet<string> | null
}

/** A number of files and their size. */
export interface SheetFilesTally {
  files: number
  bytes: number
}

/** `clearDownloadedSheets`'s answer. */
export interface ClearedSheets {
  freed: SheetFilesTally
  kept: Record<SheetFileKept, SheetFilesTally>
}

/** A sheet that differs here and in the cloud (`sheetConflicts`). */
export interface SheetCloudConflict {
  sheetId: string
  /** The local copy was deleted, or the cloud's was. */
  localRevision: string | null
  cloudDeleted: boolean
  /**
   * Whether Keep mine can be offered: not to a viewer, whose copy cannot go up, nor to a Reviewer,
   * whose copy would replace others' work on the sheet (their copy stays here until they Take theirs).
   */
  keepable: boolean
}

/**
 * The storage of a project's sheet files and sheet records, one per platform (the `Platform`'s
 * `projectSheets`). Every method opens the storage first. Failures reject with a
 * `PersistenceError` (`quota`, `unavailable`, `invalid`); a rejected save wrote nothing.
 */
export interface ProjectSheetStorage {
  /** Resolves once the storage is open; never rejects. */
  readonly ready: Promise<void>
  /** After `ready`. */
  readonly available: ProjectSheetAvailability
  /**
   * The sheet sync entries: on the web and desktop storages, not on the cloud's own.
   */
  readonly syncState?: SheetSyncStorage
  /**
   * Calls `listener` with the project id and the sheets stored after a save stored at least one
   * sheet's change, whoever saved (autosave, intake, a cascade). The web and desktop storages;
   * returns the unsubscribe.
   */
  subscribeRecordsSaved?(
    listener: (projectId: string, saved: readonly SheetSaveAnswer[]) => void,
  ): () => void
  /**
   * The device's own storage under a synced one: what must never fetch reads through it (the
   * upload's reader, the release scan). Absent: this is it.
   */
  readonly local?: ProjectSheetStorage
  /**
   * The synced storage: calls `listener` when what a project's sheets read as may have changed: the
   * cloud's heads were read, or the connection came back. `changed` names the sheets whose head
   * moved, for a loaded one to follow (`followStored`).
   */
  subscribeSheetsChanged?(
    listener: (projectId: string, changed: readonly string[]) => void,
  ): () => void
  /**
   * The synced storage: reads what the cloud has of the project's sheets now and waits for it, for
   * whatever must not be out of date (a copy, an archive, an agent's first read). False: they could
   * not be read, so what this device knows may be behind. True with no cloud link. Absent: local.
   */
  refreshHeads?(projectId: string): Promise<boolean>
  /** The synced storage: why the last `getSheetFile` of this file answered null, if it knows. */
  sheetFileProblem?(projectId: string, sha256: string): SheetFileProblem | null
  /**
   * The synced storage: a tab shows this project, so others' changes are looked for (the project
   * room, polling) until the answer is called. A project with no link costs nothing.
   */
  watchSheets?(projectId: string): () => void
  /** The synced storage: sheets of this project that differ here and in the cloud, by content. */
  sheetConflicts?(projectId: string): Promise<SheetCloudConflict[]>
  /** The synced storage: called when `sheetConflicts` of a watched project may answer otherwise. */
  subscribeSheetConflicts?(listener: (projectId: string) => void): () => void
  /**
   * The synced storage: `mine` keeps this device's copy, which goes up over the cloud's; `theirs`
   * writes the cloud's copy over this device's. Rejects, changing nothing, when it cannot be done.
   */
  resolveSheetConflict?(
    projectId: string,
    sheetId: string,
    choice: 'mine' | 'theirs',
  ): Promise<void>

  // --- Sheet files (written once, by SHA-256) ---

  /**
   * Stores a sheet file of `projectId` under `sha256`. The blob is read once and not copied again;
   * its SHA-256 must be `sha256` (refused `invalid` otherwise). A file already stored is not
   * written again.
   */
  putSheetFile(projectId: string, sha256: string, file: Blob): Promise<void>
  /** The sheet file, or null when the storage does not hold it. */
  getSheetFile(projectId: string, sha256: string): Promise<Blob | null>
  /** Of `sha256s`, those the storage does not hold (for uploads and intake), in order. */
  missingSheetFiles(projectId: string, sha256s: readonly string[]): Promise<string[]>
  /**
   * Deletes the project's sheet files not in `referenced` that went unused for the asset store's
   * grace period (`ASSET_STORE.graceDays`); returns the deleted ids. Where sheet files live in the
   * shared asset store (web), the asset store's own release scan does this and the call releases
   * nothing.
   */
  releaseSheetFiles(projectId: string, referenced: ReadonlySet<string>): Promise<string[]>
  /** The web and desktop storages: the size in bytes of those of `sha256s` stored here. */
  sheetFileSizes?(projectId: string, sha256s: readonly string[]): Promise<Map<string, number>>
  /**
   * The web and desktop storages: deletes these sheet files now, with no grace period; the ids
   * deleted. Only the synced storage's `clearDownloadedSheets` calls it, which decides what may go.
   */
  deleteSheetFiles?(projectId: string, sha256s: readonly string[]): Promise<string[]>
  /**
   * The synced storage: frees those of `files` that are on this device, in the cloud and not held,
   * and answers what it freed and what it kept. `preview` deletes nothing and answers what it would
   * do. Null: the project has no cloud link, so nothing is cleared.
   */
  clearDownloadedSheets?(
    projectId: string,
    files: readonly string[],
    holds: SheetFileHolds,
    options?: { preview?: boolean },
  ): Promise<ClearedSheets | null>
  /** The synced storage: the files the cloud says the project holds now; null when it cannot say. */
  sheetFilesInCloud?(projectId: string): Promise<ReadonlySet<string> | null>
  /**
   * The synced storage: waits for the files records name (stamps, images) to be in the asset store,
   * fetching what is not; those it could not have. For what leaves this device whole (a local copy,
   * an archive), where a read's fetching behind it would come too late.
   */
  fetchNamedSheetFiles?(projectId: string, sha256s: readonly string[]): Promise<string[]>
  /**
   * The synced storage: reads back the drawing indexes the cloud holds of the files `wanted` names
   * (asked only for a project with a link); how many files were written. Never rejects.
   */
  readBackDrawingIndexes?(
    projectId: string,
    wanted: () => Promise<readonly string[]>,
  ): Promise<number>
  /** The synced storage: that read back as it stands; null when none ran for the project. */
  drawingIndexReadBack?(projectId: string): DrawingIndexReadBack | null
  subscribeDrawingIndexReadBack?(listener: () => void): () => void
  /** The synced storage: sends up the indexes the cloud lacks of files it holds. Never rejects. */
  uploadDrawingIndexes?(projectId: string): Promise<void>

  // --- Sheet records (by `[projectId, sheetId]`) ---

  /** The stored records of those of `sheetIds` that have any, by sheet id (envelope checked). */
  getRecords(projectId: string, sheetIds: readonly string[]): Promise<Map<string, SheetRecords>>
  /** The ids of the project's sheets that have stored records, without reading them. */
  sheetIds(projectId: string): Promise<string[]>
  /**
   * Saves one autosave flush: every sheet whose `baseRevision` is the stored one is written
   * (records and summary together), every other one is answered `conflict` and left alone. On the
   * web the whole flush is one transaction; on desktop it is journaled (`pending.json`) first. An
   * envelope the storage refuses rejects the whole batch with `invalid` before anything is written.
   */
  saveRecords(projectId: string, batch: SheetRecordsBatch): Promise<SheetSaveAnswer[]>
  /** Every stored summary of the project, without reading any records. */
  summaries(projectId: string): Promise<SheetSummary[]>
  /** The stored summaries of those of `sheetIds` that have one; the others are not read. */
  summariesOf?(projectId: string, sheetIds: readonly string[]): Promise<SheetSummary[]>

  // --- Projects ---

  /** The project ids that have stored records, summaries or intake journal entries. */
  projectIds(): Promise<string[]>
  /**
   * Deletes every record, summary and intake journal entry of the project, and its sheet files
   * where they are the project's own (desktop); on the web its sheet files go by the asset store's
   * release scan.
   */
  deleteProject(projectId: string): Promise<void>

  // --- Intake sources (the web's and the desktop's) --- A storage without them (the cloud's, a
  // read-only one, the memory one) takes no source first: intake copies the volume into the library
  // in its step 1, as before.

  /**
   * Stores a received PDF of `projectId` (a volume of an accepted drop) before its intake starts;
   * resolves to its SHA-256 (lowercase hex). The blob is read once. It is kept where the library
   * keeps a PDF's file (the asset store, on both platforms), so the library import after the
   * register (IR5) finds it stored and writes no second copy. Until a library document names it,
   * the asset store's grace period keeps it. Out of space rejects `quota`, nothing stored.
   */
  putIntakeSource?(projectId: string, file: Blob): Promise<string>
  /** The received PDF `sha256` stored by `putIntakeSource`, or null when it is not held. */
  getIntakeSource?(projectId: string, sha256: string): Promise<Blob | null>
  /**
   * Whether `bytes` more fit in the storage (D3's room check, `navigator.storage.estimate()`), or
   * the reason to refuse the drop with. Where the storage cannot tell, there is room.
   */
  intakeRoom?(bytes: number): Promise<IntakeRoom>
  /**
   * Deletes a received PDF stored by `putIntakeSource` (for Cancel and Discard), unless a journal
   * entry of any project still names it: the caller deletes its entry first. Never for a source a
   * library document is made from (its import ran, or the library held these bytes already): the
   * asset is that document's file. A source not stored is nothing to do.
   */
  deleteIntakeSource?(projectId: string, sha256: string): Promise<void>

  // --- The intake journal (the web's and the desktop's) --- Local to the device (IR4): the web
  // keeps it in IndexedDB, the desktop in the project's folder. A storage without it takes no
  // journal, and an intake there cannot resume.

  /**
   * Writes a journal entry, compare-and-swap on its `revision` (`intakeJournalWritable`): over a
   * stored entry with a lower revision, or as its first write (revision 1) when none is stored.
   * Otherwise answers `ok: false` with the stored entry (null: none any more, it was discarded).
   * An entry that is not valid (`intakeJournalErrors`) rejects `invalid`, nothing written.
   */
  putIntakeJournal?(entry: IntakeJournalEntry): Promise<IntakeJournalPut>
  /**
   * The stored entries of `projectId`, or of every project without one (the release scan). An
   * entry this code cannot read is left out.
   */
  intakeJournals?(projectId?: string): Promise<IntakeJournalEntry[]>
  /** Deletes the entry `id` of `projectId`; nothing when it is not stored. */
  deleteIntakeJournal?(projectId: string, id: string): Promise<void>
  /**
   * Stores one PDF's imported records (the journal's `records` checkpoint: JSON with their markup
   * ids, the shape is the intake's); resolves to their key, the SHA-256 of the blob. In the asset
   * store on both platforms, held by the release scan while an entry names it.
   */
  putIntakeRecords?(projectId: string, records: Blob): Promise<string>
  /** The records stored under `key` by `putIntakeRecords`, or null when they are not held. */
  getIntakeRecords?(projectId: string, key: string): Promise<Blob | null>

  /** Asks the browser to keep the storage (`navigator.storage.persist()`); the answer, if any. */
  persist?(): Promise<boolean>
  /** Desktop: the sheets changed since the project's file was last written (`unwritten.json`). */
  unwrittenSheets?(projectId: string): Promise<string[]>
  /** Desktop: the project's file now holds these sheets' records; they leave `unwritten.json`. */
  markSheetsWritten?(projectId: string, sheetIds: readonly string[]): Promise<void>
  /** Desktop: interrupted saves found and replayed (or set aside) since the app started. */
  recovered?(): Promise<SheetStorageRecovery[]>

  // --- The full archive (`.auxx` format 11; desktop only, streamed in the main process) ---

  /**
   * Desktop: writes the project's full archive to `request.path` (a path the Save dialog returned)
   * with the project's sheet files read from its folder one at a time (`auxx-archive-zip.ts`).
   */
  exportArchive?(projectId: string, request: ProjectArchiveExport): Promise<ProjectArchiveExported>
  /** Desktop: the `project.json` of the archive at `path`, without reading its files. */
  readArchiveProject?(path: string): Promise<string>
  /**
   * Desktop: reads the archive at `path`, its sheet files written into project `projectId`'s
   * folder as they arrive; the project, records and Home files are returned for the renderer to
   * validate and store (`importProjectArchive`, `restoreProjectArchive`).
   */
  importArchive?(path: string, projectId: string): Promise<ProjectArchiveImported>
}

/** `ProjectSheetStorage.intakeRoom`'s answer. */
export type IntakeRoom = { ok: true } | { ok: false; reason: string }

/** What `navigator.storage.estimate()` answers (`StorageEstimate`), or nothing where it is absent. */
export type StorageEstimator = () => Promise<{ quota?: number; usage?: number } | undefined>

/** The page's `navigator.storage.estimate`, or nothing (Node, an old browser). */
export const browserStorageEstimate: StorageEstimator = async () =>
  typeof navigator !== 'undefined' ? navigator.storage?.estimate?.() : undefined

/**
 * Whether `bytes` more fit in what `estimate` reports free (quota less usage), the shared rule of
 * `intakeRoom` (D3). No estimate, or one without a quota: room (the write itself still refuses).
 */
export async function estimatedRoom(
  bytes: number,
  estimate: StorageEstimator = browserStorageEstimate,
): Promise<IntakeRoom> {
  let free: number | null = null
  try {
    const found = await estimate()
    if (found && typeof found.quota === 'number')
      free = Math.max(0, found.quota - (found.usage ?? 0))
  } catch {
    /* not known */
  }
  if (free === null || bytes <= free) return { ok: true }
  return {
    ok: false,
    reason: `These PDFs need about ${formatBytes(bytes)} of storage and only ${formatBytes(free)} is free. Nothing was added; free some space and try again.`,
  }
}

/** A Home file of an archive (`AuxxAsset`'s shape). */
export interface ProjectArchiveAsset {
  id: string
  mime: string
  bytes: Uint8Array
}
/** What the renderer hands the desktop for a full archive: validated and serialized. */
export interface ProjectArchiveExport {
  path: string
  projectJson: string
  recordsJsonl: string | null
  /** Every register revision's sheet file (`ProjectSheetRevision.sha256`), in register order. */
  sha256s: string[]
  assets: ProjectArchiveAsset[]
}
export interface ProjectArchiveExported {
  sheets: string[]
  missing: string[]
  bytes: number
}
/** What a desktop import read: the parts unvalidated, the sheet files already in the folder. */
export interface ProjectArchiveImported {
  projectJson: string
  recordsJsonl: string | null
  assets: ProjectArchiveAsset[]
  sheets: string[]
  missing: string[]
}

export const sheetsUnreadText = (count: number): string =>
  `${count} ${count === 1 ? 'sheet' : 'sheets'} could not be read and need${count === 1 ? 's' : ''} a connection. Nothing was written.`

/** Why a whole project's sheets were refused when the cloud could not be asked what it has now. */
export const SHEETS_NOT_CURRENT_TEXT =
  'This project’s sheets could not be brought up to date and need a connection. Nothing was written.'

/**
 * The stored sheet records of a project's register sheets (`ProjectDocument.sheets`), in register
 * order: what its file holds (`.auxx` format 10, `writeProjectAuxx`) and its full archive. The
 * caller flushes the open project store first (`PS-7`'s autosave), or the file misses the edits it
 * still holds.
 *
 * What leaves this device whole must not be behind the cloud, so it waits for fresh heads first and
 * is refused without them. `asKnown`: what this device knows will do, for a caller that checked for
 * itself or writes this device's working file; a sheet that cannot be read still refuses.
 */
export async function readProjectSheetRecords(
  storage: Pick<ProjectSheetStorage, 'getRecords' | 'refreshHeads'>,
  project: { documentId: string; sheets?: readonly { id: string }[] },
  { asKnown = false }: { asKnown?: boolean } = {},
): Promise<SheetRecords[]> {
  const ids = (project.sheets ?? []).map((sheet) => sheet.id)
  if (!ids.length) return []
  if (!asKnown && (await storage.refreshHeads?.(project.documentId)) === false)
    throw new PersistenceError('unavailable', SHEETS_NOT_CURRENT_TEXT)
  const found = await storage.getRecords(project.documentId, ids).catch((error: unknown) => {
    // A failed read is never an empty sheet: nothing is written out without it.
    if (!(error instanceof SheetRecordsUnavailable)) throw error
    throw new PersistenceError('unavailable', sheetsUnreadText(error.missing.length))
  })
  return ids.flatMap((id) => {
    const records = found.get(id)
    return records ? [records] : []
  })
}

/** The keys under which a PDF record names an asset store file (`pdfDocumentAssetIds`). */
const ASSET_KEYS = new Set(['assetId', 'appearanceAssetId'])

/** Collects every asset id under an `assetId`/`appearanceAssetId` key anywhere in `value`. */
function collectAssetIds(value: unknown, into: Set<string>): void {
  if (Array.isArray(value)) {
    for (const item of value) collectAssetIds(item, into)
    return
  }
  if (!value || typeof value !== 'object') return
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string') {
      if (ASSET_KEYS.has(key) && SHEET_FILE_ID.test(item)) into.add(item)
    } else collectAssetIds(item, into)
  }
}

/**
 * Every asset id under an `assetId` or `appearanceAssetId` key anywhere in `value`, by the rule of
 * `sheetRecordsAssetIds`: for records held elsewhere than in a sheet's (the intake journal's
 * records blobs).
 */
export function assetIdsIn(value: unknown, into: Set<string> = new Set()): Set<string> {
  collectAssetIds(value, into)
  return into
}

/**
 * The asset ids sheet records name: imported stamps, images and original appearances on intake
 * sheets, and markups drawn in project mode. `src/persistence` may not read the PDF model
 * (`pdfDocumentAssetIds`), so every string under an `assetId` or `appearanceAssetId` key that is a
 * SHA-256 (an asset id) counts, wherever it sits in a record. Read by the asset release scan
 * (`sheetRecordAssetIds`) and by a project's file and archive (`projectAssetIds`), which carry
 * these files with the records.
 */
export function sheetRecordsAssetIds(
  records: Iterable<Pick<SheetRecords, 'markups' | 'groups' | 'calibrations'>>,
  into: Set<string> = new Set(),
): Set<string> {
  for (const sheet of records) {
    collectAssetIds(sheet.markups, into)
    collectAssetIds(sheet.groups, into)
    collectAssetIds(sheet.calibrations, into)
  }
  return into
}

/**
 * How the PDF app validates and upgrades a sheet's content: the markups, groups and calibrations of
 * `records` at its `pdfSchemaVersion`, upgraded to the current one with a PDF document's own
 * validators. `src/persistence` cannot import them, so the project store passes it.
 */
export type SheetRecordsContentReader<Markup, Group, Calibration> = (
  records: SheetRecords,
) =>
  | { ok: true; records: SheetRecords<Markup, Group, Calibration> }
  | { ok: false; errors: string[] }

const RECORDS_KEYS = [
  'sheetRecordsVersion',
  'sheetId',
  'revision',
  'pdfSchemaVersion',
  'setupRevision',
  'markups',
  'groups',
  'calibrations',
  'modifiedAt',
] as const
const CONTENT_KEYS = [
  'pdfSchemaVersion',
  'setupRevision',
  'markups',
  'groups',
  'calibrations',
] as const

/** "Sheet records hold unknown keys: a, b." for keys outside `allowed`, else nothing. */
const unknownKeys = (value: Record<string, unknown>, allowed: readonly string[], what: string) => {
  const extra = unsupportedKeys(value, allowed)
  return extra.length ? [`${what} hold unknown keys: ${extra.join(', ')}.`] : []
}

const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0
const isRecordList = (value: unknown): value is unknown[] =>
  Array.isArray(value) && value.every(isPlainObject)

/** The envelope errors of a write's content (`SheetRecordsContent`); empty when valid. */
export function sheetRecordsContentErrors(value: unknown): string[] {
  if (!isPlainObject(value)) return ['Sheet records must be an object.']
  const errors = unknownKeys(value, CONTENT_KEYS, 'Sheet records')
  if (!isCount(value.pdfSchemaVersion) || value.pdfSchemaVersion < 1)
    errors.push('Sheet records need the PDF schema version they are written in.')
  if (!isCount(value.setupRevision))
    errors.push('Sheet records need the setup revision they applied (0 or more).')
  for (const key of ['markups', 'groups', 'calibrations'] as const)
    if (!isRecordList(value[key])) errors.push(`Sheet records need ${key} as a list of objects.`)
  return errors
}

/** The envelope errors of a stored `SheetRecords` value; empty when valid. */
export function sheetRecordsErrors(value: unknown): string[] {
  if (!isPlainObject(value)) return ['Sheet records must be an object.']
  const errors = unknownKeys(value, RECORDS_KEYS, 'Sheet records')
  if (value.sheetRecordsVersion !== SHEET_RECORDS_VERSION)
    errors.push(`Sheet records need sheet records version ${SHEET_RECORDS_VERSION}.`)
  if (!isSafeId(value.sheetId)) errors.push('Sheet records need a sheet id.')
  if (typeof value.revision !== 'string' || !value.revision)
    errors.push('Sheet records need a revision.')
  if (typeof value.modifiedAt !== 'string' || Number.isNaN(Date.parse(value.modifiedAt)))
    errors.push('Sheet records need the time they were written.')
  const content = Object.fromEntries(
    Object.keys(value)
      .filter((key) => (CONTENT_KEYS as readonly string[]).includes(key))
      .map((key) => [key, value[key]]),
  )
  return [...errors, ...sheetRecordsContentErrors(content)]
}

/**
 * What a local storage's `getRecords` answers from the values it holds, each with the id it is stored
 * under (an absent sheet has no entry, and reads as absent). A value that is broken, or that names
 * another sheet, is `SheetRecordsUnavailable`, never left out: a sheet left out reads as empty and the
 * next edit would save that. The error carries the others, so one damaged sheet holds none of them up.
 */
export function storedSheetRecordsOf(
  stored: Iterable<readonly [sheetId: string, value: unknown]>,
): Map<string, SheetRecords> {
  const found = new Map<string, SheetRecords>()
  const broken: string[] = []
  for (const [sheetId, value] of stored)
    if (!sheetRecordsErrors(value).length && (value as SheetRecords).sheetId === sheetId)
      found.set(sheetId, value as SheetRecords)
    else broken.push(sheetId)
  if (broken.length) throw new SheetRecordsUnavailable(found, broken)
  return found
}

/** The errors of a stored summary; empty when valid. */
export function sheetSummaryErrors(value: unknown): string[] {
  if (!isPlainObject(value)) return ['A sheet summary must be an object.']
  const errors = unknownKeys(
    value,
    ['sheetId', 'recordsRevision', 'setupRevision', 'data'],
    'A sheet summary',
  )
  if (!isSafeId(value.sheetId)) errors.push('A sheet summary needs a sheet id.')
  if (typeof value.recordsRevision !== 'string' || !value.recordsRevision)
    errors.push('A sheet summary needs the records revision it was computed from.')
  if (!isCount(value.setupRevision)) errors.push('A sheet summary needs a setup revision.')
  if (!('data' in value)) errors.push('A sheet summary needs its data.')
  return errors
}

/**
 * The errors of a batch before anything is written: each envelope, each sheet once, a summary's
 * setup revision. Shared by every implementation so they refuse the same batches.
 */
export function sheetRecordsBatchErrors(batch: SheetRecordsBatch): string[] {
  const errors: string[] = []
  const seen = new Set<string>()
  const once = (sheetId: unknown) => {
    if (!isSafeId(sheetId)) errors.push('A sheet in the batch has no sheet id.')
    else if (seen.has(sheetId)) errors.push(`Sheet ${sheetId} is twice in the batch.`)
    else seen.add(sheetId)
  }
  for (const write of batch.writes) {
    once(write.sheetId)
    if (
      write.baseRevision !== null &&
      (typeof write.baseRevision !== 'string' || !write.baseRevision)
    )
      errors.push(`Sheet ${write.sheetId}: the base revision must be a revision or null.`)
    errors.push(...sheetRecordsContentErrors(write.records).map((e) => `${write.sheetId}: ${e}`))
    if (write.summary !== undefined && !isCount(write.summary.setupRevision))
      errors.push(`Sheet ${write.sheetId}: the summary needs a setup revision.`)
  }
  for (const deletion of batch.deletes ?? []) {
    once(deletion.sheetId)
    if (typeof deletion.baseRevision !== 'string' || !deletion.baseRevision)
      errors.push(`Sheet ${deletion.sheetId}: a deletion needs the revision it read.`)
  }
  return errors
}

/** The stored value of a write: its content with what the storage assigns. */
export const storedSheetRecords = (
  write: SheetRecordsWrite,
  revision: string,
  modifiedAt: string,
): SheetRecords => ({
  sheetRecordsVersion: SHEET_RECORDS_VERSION,
  sheetId: write.sheetId,
  revision,
  pdfSchemaVersion: write.records.pdfSchemaVersion,
  setupRevision: write.records.setupRevision,
  markups: write.records.markups,
  groups: write.records.groups,
  calibrations: write.records.calibrations,
  modifiedAt,
})

/** The stored summary of a write, or null when it has none. */
export const storedSheetSummary = (
  write: SheetRecordsWrite,
  revision: string,
): SheetSummary | null =>
  write.summary
    ? {
        sheetId: write.sheetId,
        recordsRevision: revision,
        setupRevision: write.summary.setupRevision,
        data: write.summary.data,
      }
    : null

/** A new compare-and-swap token. */
export const newSheetRevision = (): string => globalThis.crypto.randomUUID()

/**
 * The release scan of project sheet records over the saved documents, as `releaseUnusedAssets`:
 * under the repository's writer lock, deletes the records, summaries (and desktop sheet files) of
 * every project id the storage holds that no stored document is (Trash included: a project in Trash
 * keeps its sheets). Returns the deleted project ids; nothing when the documents cannot be read. To
 * run with the asset release scan at start and after a permanent deletion.
 */
export async function releaseUnusedProjectSheets(
  repository: Pick<LibraryRepository, 'writable' | 'withStoredDocuments'>,
  storage: Pick<ProjectSheetStorage, 'projectIds' | 'deleteProject'>,
): Promise<string[]> {
  if (!repository.writable) return []
  const held = await storage.projectIds()
  if (!held.length) return []
  return repository.withStoredDocuments(async (entries) => {
    const projects = new Set(
      entries.flatMap((entry) => (entry.kind === 'project' ? [entry.document.documentId] : [])),
    )
    const released = held.filter((id) => !projects.has(id))
    for (const id of released) await storage.deleteProject(id)
    return released
  })
}
