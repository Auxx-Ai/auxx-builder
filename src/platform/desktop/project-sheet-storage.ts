/**
 * The desktop's project sheet storage (Desktop column), implementing `ProjectSheetStorage` over the
 * bridge's `sheets`: a project is a folder, `userData/working/<projectId>/`, with `project.json`,
 * `sheets/<sha256>.pdf` and `records/<sheet>.json` (`desktop/main/project-sheets.ts`). Sheet files
 * are plain files read through the main process, never IndexedDB; only changed records are written,
 * each flush journaled first (`pending.json`) so a crash between record files is replayed at the
 * next start.
 *
 * The renderer assigns revisions and serializes; main compares each sheet's stored revision with
 * the one it was read at. When a flush failed after main journaled it (a full disk midway), the
 * journal is applied later, so the sheet's stored revision becomes the one this storage tried: the
 * next save of that sheet then retries with that revision as its base instead of reporting a
 * conflict against itself.
 *
 * Received PDFs stored before their intake go in the app's asset store, where the desktop library
 * keeps a PDF's file too, so the library import after the register writes no second copy.
 *
 * The intake journal is `intake/<id>.json` in the project's folder, through the bridge, so a crash,
 * a quit or an update restart keeps it as it keeps the records. The imported records an entry names
 * are assets, as the received PDFs.
 *
 * The sheet sync state is `sync.json` in the project's folder, journaled by main as the records
 * are; its entries are `src/cloud/sheet-sync.ts`'s to check.
 */
import { ASSET_STORE } from '../../config/asset-policy'
import { type AssetStore, browserAssetStore } from '../../persistence/asset-store'
import {
  type IntakeJournalEntry,
  type IntakeJournalPut,
  intakeJournalErrors,
  intakeJournalOf,
  storedIntakeJournal,
} from '../../persistence/intake-journal'
import { PersistenceError } from '../../persistence/library-store'
import {
  assetIntakeSource,
  deleteAssetIntakeSource,
  putAssetIntakeSource,
} from '../../persistence/intake-sources'
import {
  estimatedRoom,
  type IntakeRoom,
  newSheetRevision,
  type ProjectArchiveExport,
  type ProjectArchiveExported,
  type ProjectArchiveImported,
  type ProjectSheetStorage,
  SHEET_FILE_ID,
  type SheetRecordsBatch,
  type SheetSyncPairs,
  type SheetSyncStorage,
  sheetRecordsBatchErrors,
  storedSheetRecordsOf,
  type SheetSaveAnswer,
  type SheetStorageRecovery,
  type SheetSummary,
  type StorageEstimator,
  sheetSummaryErrors,
  storedSheetRecords,
  storedSheetSummary,
} from '../../persistence/project-sheet-storage'
import type { AuxxDesktopSheets, DesktopSheetFlushItem } from './bridge-types'
import { DAY_MS } from '../../units/time'

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

export interface DesktopProjectSheetStorageOptions {
  now?: () => number
  newRevision?: () => string
  /** Where received PDFs wait for their intake; default the app's asset store. */
  assets?: AssetStore
  /** `navigator.storage.estimate` (`intakeRoom`); default the window's. */
  estimate?: StorageEstimator
}

export class DesktopProjectSheetStorage implements ProjectSheetStorage {
  readonly ready = Promise.resolve()
  readonly available = 'persistent' as const
  private readonly now: () => number
  private readonly newRevision: () => string
  /** Per project and sheet: the revision of a flush that failed after it may have been journaled. */
  private readonly tried = new Map<string, Map<string, string | null>>()
  private readonly savedListeners = new Set<
    (projectId: string, saved: readonly SheetSaveAnswer[]) => void
  >()
  /** The sheet sync entries (PW4). */
  readonly syncState: SheetSyncStorage = {
    read: async (projectId) => {
      const stored = parse((await this.sheets.readSync(projectId)) ?? 'null') as {
        files?: SheetSyncPairs
        sheets?: SheetSyncPairs
      } | null
      return { files: stored?.files ?? [], sheets: stored?.sheets ?? [] }
    },
    apply: async (projectId, changes) => {
      try {
        await this.sheets.applySync(projectId, JSON.stringify(changes))
      } catch {
        throw new PersistenceError('unavailable', 'The sheets’ sync could not be noted.')
      }
    },
    readHeads: async (projectId) => parse((await this.sheets.readHeads(projectId)) ?? 'null'),
    writeHeads: async (projectId, heads) => {
      try {
        await this.sheets.writeHeads(projectId, JSON.stringify(heads))
      } catch {
        throw new PersistenceError('unavailable', 'The sheets’ sync could not be noted.')
      }
    },
  }
  constructor(
    private readonly sheets: AuxxDesktopSheets,
    private readonly options: DesktopProjectSheetStorageOptions = {},
  ) {
    this.now = options.now ?? Date.now
    this.newRevision = options.newRevision ?? newSheetRevision
  }

  async putSheetFile(projectId: string, sha256: string, file: Blob): Promise<void> {
    if (!SHEET_FILE_ID.test(sha256))
      throw new PersistenceError(
        'invalid',
        'A sheet file is named by its SHA-256 in lowercase hex.',
      )
    if (!(await this.sheets.missingFiles(projectId, [sha256])).length) return
    try {
      await this.sheets.writeFile(projectId, sha256, new Uint8Array(await file.arrayBuffer()))
    } catch {
      throw new PersistenceError('unavailable', 'The sheet file could not be written.')
    }
  }
  async getSheetFile(projectId: string, sha256: string): Promise<Blob | null> {
    if (!SHEET_FILE_ID.test(sha256)) return null
    const bytes = await this.sheets.readFile(projectId, sha256)
    return bytes ? new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/pdf' }) : null
  }
  missingSheetFiles(projectId: string, sha256s: readonly string[]): Promise<string[]> {
    return this.sheets.missingFiles(projectId, [...sha256s])
  }
  releaseSheetFiles(projectId: string, referenced: ReadonlySet<string>): Promise<string[]> {
    return this.sheets.releaseFiles(projectId, [...referenced], ASSET_STORE.graceDays * DAY_MS)
  }
  async sheetFileSizes(
    projectId: string,
    sha256s: readonly string[],
  ): Promise<Map<string, number>> {
    return new Map(Object.entries(await this.sheets.fileSizes(projectId, [...sha256s])))
  }
  deleteSheetFiles(projectId: string, sha256s: readonly string[]): Promise<string[]> {
    return this.sheets.deleteFiles(projectId, [...sha256s])
  }

  // The received PDFs of an accepted drop, in the asset store (see the file comment).
  private get assets(): AssetStore {
    return this.options.assets ?? browserAssetStore()
  }
  async putIntakeSource(_projectId: string, file: Blob): Promise<string> {
    return putAssetIntakeSource(this.assets, file)
  }
  getIntakeSource(_projectId: string, sha256: string): Promise<Blob | null> {
    return assetIntakeSource(this.assets, sha256)
  }
  /**
   * The window's storage estimate: the asset store is the app's IndexedDB, and Chromium sizes its
   * quota from the free space of the disk that holds the data folder, where the sheet files go.
   */
  intakeRoom(bytes: number): Promise<IntakeRoom> {
    return estimatedRoom(bytes, this.options.estimate)
  }
  async deleteIntakeSource(_projectId: string, sha256: string): Promise<void> {
    return deleteAssetIntakeSource(this.assets, sha256, () => this.intakeJournals())
  }

  // The intake journal in the project's folder (see the file comment).
  async putIntakeJournal(entry: IntakeJournalEntry): Promise<IntakeJournalPut> {
    const errors = intakeJournalErrors(entry)
    if (errors.length) throw new PersistenceError('invalid', errors[0])
    let answer: Awaited<ReturnType<AuxxDesktopSheets['putIntakeJournal']>>
    try {
      answer = await this.sheets.putIntakeJournal(
        entry.projectId,
        entry.id,
        entry.revision,
        JSON.stringify(storedIntakeJournal(entry)),
      )
    } catch {
      throw new PersistenceError('unavailable', 'The intake could not be noted on this computer.')
    }
    return answer.status === 'written'
      ? { ok: true }
      : { ok: false, stored: answer.stored === null ? null : intakeJournalOf(parse(answer.stored)) }
  }
  async intakeJournals(projectId?: string): Promise<IntakeJournalEntry[]> {
    return (await this.sheets.intakeJournals(projectId ?? null)).flatMap((text) => {
      const entry = intakeJournalOf(parse(text))
      return entry ? [entry] : []
    })
  }
  deleteIntakeJournal(projectId: string, id: string): Promise<void> {
    return this.sheets.deleteIntakeJournal(projectId, id)
  }
  async putIntakeRecords(_projectId: string, records: Blob): Promise<string> {
    return (await this.assets.putBlob(records, 'application/json')).id
  }
  getIntakeRecords(_projectId: string, key: string): Promise<Blob | null> {
    return SHEET_FILE_ID.test(key) ? this.assets.get(key) : Promise.resolve(null)
  }

  async getRecords(projectId: string, sheetIds: readonly string[]) {
    const texts = await this.sheets.readRecords(projectId, [...new Set(sheetIds)])
    return storedSheetRecordsOf(
      Object.entries(texts).map(([sheetId, text]) => [sheetId, parse(text)] as const),
    )
  }
  sheetIds(projectId: string): Promise<string[]> {
    return this.sheets.sheetIds(projectId)
  }

  subscribeRecordsSaved(
    listener: (projectId: string, saved: readonly SheetSaveAnswer[]) => void,
  ): () => void {
    this.savedListeners.add(listener)
    return () => void this.savedListeners.delete(listener)
  }

  async saveRecords(projectId: string, batch: SheetRecordsBatch): Promise<SheetSaveAnswer[]> {
    const errors = sheetRecordsBatchErrors(batch)
    if (errors.length) throw new PersistenceError('invalid', errors[0])
    const modifiedAt = new Date(this.now()).toISOString()
    const items: DesktopSheetFlushItem[] = [
      ...batch.writes.map((write) => {
        const revision = this.newRevision()
        const summary = storedSheetSummary(write, revision)
        return {
          sheetId: write.sheetId,
          baseRevision: write.baseRevision,
          revision,
          records: JSON.stringify(storedSheetRecords(write, revision, modifiedAt)),
          summary: summary && JSON.stringify(summary),
        }
      }),
      ...(batch.deletes ?? []).map((deletion) => ({
        sheetId: deletion.sheetId,
        baseRevision: deletion.baseRevision,
        revision: null,
        records: null,
        summary: null,
      })),
    ]
    if (!items.length) return []
    const tried = this.tried.get(projectId) ?? new Map<string, string | null>()
    let answers: SheetSaveAnswer[]
    try {
      answers = await this.sheets.saveRecords(projectId, items)
    } catch {
      for (const item of items) tried.set(item.sheetId, item.revision)
      this.tried.set(projectId, tried)
      throw new PersistenceError(
        'unavailable',
        'The sheets could not be saved on this computer. They are kept open; the next save tries again.',
      )
    }
    // A conflict against the revision a failed flush of this storage tried is its own write,
    // applied from the journal: retried once on that revision.
    const retry = items.flatMap((item, at) => {
      const answer = answers[at]
      return answer.status === 'conflict' &&
        tried.has(item.sheetId) &&
        tried.get(item.sheetId) === answer.revision
        ? [{ at, item: { ...item, baseRevision: answer.revision } }]
        : []
    })
    if (retry.length) {
      const again = await this.sheets.saveRecords(
        projectId,
        retry.map((entry) => entry.item),
      )
      retry.forEach((entry, n) => {
        answers[entry.at] = again[n]
      })
    }
    for (const item of items) tried.delete(item.sheetId)
    if (!tried.size) this.tried.delete(projectId)
    const saved = answers.filter((answer) => answer.status === 'saved')
    if (saved.length) for (const listener of [...this.savedListeners]) listener(projectId, saved)
    return answers
  }
  async summaries(projectId: string): Promise<SheetSummary[]> {
    return (await this.sheets.summaries(projectId))
      .map(parse)
      .filter((value): value is SheetSummary => !sheetSummaryErrors(value).length)
  }
  async summariesOf(projectId: string, sheetIds: readonly string[]): Promise<SheetSummary[]> {
    return (await this.sheets.readSummaries(projectId, [...new Set(sheetIds)]))
      .map(parse)
      .filter((value): value is SheetSummary => !sheetSummaryErrors(value).length)
  }

  projectIds(): Promise<string[]> {
    return this.sheets.projectIds()
  }
  deleteProject(projectId: string): Promise<void> {
    return this.sheets.deleteProject(projectId)
  }
  unwrittenSheets(projectId: string): Promise<string[]> {
    return this.sheets.unwritten(projectId)
  }
  markSheetsWritten(projectId: string, sheetIds: readonly string[]): Promise<void> {
    return this.sheets.markWritten(projectId, [...sheetIds])
  }
  recovered(): Promise<SheetStorageRecovery[]> {
    return this.sheets.recover()
  }

  // The full archive, streamed by main from and into the project's folder.
  exportArchive(projectId: string, request: ProjectArchiveExport): Promise<ProjectArchiveExported> {
    return this.sheets.exportArchive(projectId, request)
  }
  readArchiveProject(path: string): Promise<string> {
    return this.sheets.readArchiveProject(path)
  }
  importArchive(path: string, projectId: string): Promise<ProjectArchiveImported> {
    return this.sheets.importArchive(path, projectId)
  }
}
