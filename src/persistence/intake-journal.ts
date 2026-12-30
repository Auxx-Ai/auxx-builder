/**
 * The intake journal: one entry per accepted drop, kept on the device (IR4) so an intake cut off by
 * a refresh, a crash or a quit continues when its project next opens. The entry is small: the
 * dialog's choices and the checkpoints each PDF reached. The bytes it needs are stored apart: the
 * received PDFs as intake sources (`putIntakeSource`), each PDF's imported records as one blob
 * (`putIntakeRecords`) and its split files as sheet files; the entry names them by SHA-256, and the
 * release scan holds them while it exists (`intakeJournalHolds`, `asset-release.ts`).
 *
 * Kept by the platform's project sheet storage (`ProjectSheetStorage`): on the web in the IndexedDB
 * database `auxx-lift-builder:intake-journal` (this file's backends), on desktop as
 * `intake/<id>.json` in the project's folder (`desktop/main/project-sheets.ts`).
 *
 * Writes are compare-and-swap on `revision` (`intakeJournalWritable`): the entry with the newer
 * revision wins, and an entry that is no longer stored (discarded, IR9) is not written back.
 *
 * Saved formats: a stored entry is `intakeJournalVersion` 1 (this file), local state of the device
 * only: it is never synced, exported or carried in an `.auxx`.
 */
import { type DrawingPhase, isDrawingPhase } from '../guides/phase'
import { isPlainObject, isSafeId, isText, unsupportedKeys } from '../model/validation'
import type { IssuePlace } from './issue-place'
import { idbCommitted, idbRequest, openIdb } from './idb'

/** The envelope version of a stored journal entry. */
export const INTAKE_JOURNAL_VERSION = 1

/** Where a PDF of the drop is (D4). */
export const INTAKE_JOURNAL_STATES = [
  'queued',
  'running',
  'registered',
  'done',
  'failed',
  'cancelled',
] as const
export type IntakeJournalState = (typeof INTAKE_JOURNAL_STATES)[number]

/** After-work a PDF still owes once registered (D4, D6). */
export const INTAKE_JOURNAL_OWED = ['index', 'align', 'scales', 'links', 'source'] as const
export type IntakeJournalOwed = (typeof INTAKE_JOURNAL_OWED)[number]

/**
 * One PDF of the drop. `Classification` is the PDF app's `VolumeClassification` once it read the
 * entry; `src/persistence` may not import `src/pdf`, so stored it is opaque (`unknown`).
 */
export interface IntakeJournalPdf<Classification = unknown> {
  fileName: string
  /** The received PDF, stored as an intake source (`putIntakeSource`). */
  sourceSha256: string
  byteLength: number
  /**
   * The dialog's choices. The issue (issue order, IO4, D10) as `accept` resolved it: the drop's id,
   * its name (a blank one already "Issue N", `defaultIssueName`) and its "Issue after" `place`, so
   * a resume joins the same issue at the same place instead of making another.
   */
  kind?: 'drawings' | 'specs'
  issue?: { id: string; name: string; date: string; phase?: DrawingPhase; place?: IssuePlace }
  /**
   * The bound folder file the PDF is: the register writes its source record, so a resume keeps it.
   * Optional, without a version step: an entry without one reads as before.
   */
  origin?: IntakeJournalOrigin
  state: IntakeJournalState
  failure?: string
  /** Checkpoints, as they are reached. */
  read?: { pageCount: number; classification: Classification; groups: number }
  /** The imported records with their markup ids, stored beside the entry (`putIntakeRecords`). */
  records?: { key: string }
  /** Group index → its stored sheet file. */
  files?: Record<number, { sha256: string; byteLength: number }>
  registered?: true
  recordsSaved?: true
  /** After-work still owed, removed one by one as each item settles. */
  owed?: IntakeJournalOwed[]
}

/** A PDF's bound folder file (the platform's `ProjectIntakeOrigin`). */
export interface IntakeJournalOrigin {
  folderId: string
  folderHintId?: string
  relativePath: string
  size: number
  mtimeMs: number
}

/** One accepted drop (a batch) of one project. */
export interface IntakeJournalEntry<Classification = unknown> {
  id: string
  projectId: string
  /** ISO 8601 time the drop was accepted. */
  createdAt: string
  /**
   * Bumped on every checkpoint; the entry with the newer one wins. The first write of an entry is
   * revision 1.
   */
  revision: number
  pdfs: IntakeJournalPdf<Classification>[]
}

/** `putIntakeJournal`'s answer: written, or refused with what is stored (null: none any more). */
export type IntakeJournalPut = { ok: true } | { ok: false; stored: IntakeJournalEntry | null }

/** A journal entry as the storage keeps it: stamped with its envelope version. */
export type StoredIntakeJournal = IntakeJournalEntry & {
  intakeJournalVersion: typeof INTAKE_JOURNAL_VERSION
}

/**
 * The compare-and-swap rule of every journal storage: an entry is written over a stored one with a
 * lower revision, or, when nothing is stored, only as its first write (revision 1). So a stale tab
 * never overwrites a newer checkpoint, and a runner still going after its entry was discarded
 * (Cancel, IR9) cannot write it back. A stored entry this code cannot read counts as revision 0.
 * `desktop/main/project-sheets.ts` applies the same rule.
 */
export const intakeJournalWritable = (stored: number | null, revision: number): boolean =>
  stored === null ? revision === 1 : stored < revision

const SHA256 = /^[0-9a-f]{64}$/
const isCount = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0
const isDate = (value: unknown): value is string =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value))

const ENTRY_KEYS = ['id', 'projectId', 'createdAt', 'revision', 'pdfs'] as const
const PDF_KEYS = [
  'fileName',
  'sourceSha256',
  'byteLength',
  'kind',
  'issue',
  'origin',
  'state',
  'failure',
  'read',
  'records',
  'files',
  'registered',
  'recordsSaved',
  'owed',
] as const

/** An "Issue after" place as `IssuePlace` holds it (issue order, D2). */
const isIssuePlace = (value: unknown): value is IssuePlace =>
  isPlainObject(value) &&
  ((value.kind === 'start' && !unsupportedKeys(value, ['kind']).length) ||
    (value.kind === 'after' &&
      isSafeId(value.issueId) &&
      !unsupportedKeys(value, ['kind', 'issueId']).length))

/** The errors of one PDF of an entry; empty when valid. */
function journalPdfErrors(value: unknown, at: number): string[] {
  const what = `PDF ${at + 1} of the intake journal`
  if (!isPlainObject(value)) return [`${what} must be an object.`]
  const errors: string[] = []
  const extra = unsupportedKeys(value, PDF_KEYS)
  if (extra.length) errors.push(`${what} holds unknown keys: ${extra.join(', ')}.`)
  if (!isText(value.fileName)) errors.push(`${what} needs a file name.`)
  if (typeof value.sourceSha256 !== 'string' || !SHA256.test(value.sourceSha256))
    errors.push(`${what} needs the SHA-256 of its source.`)
  if (!isCount(value.byteLength)) errors.push(`${what} needs its size.`)
  if (value.kind !== undefined && value.kind !== 'drawings' && value.kind !== 'specs')
    errors.push(`${what} has an unknown kind.`)
  if (value.issue !== undefined) {
    const issue = value.issue
    if (
      !isPlainObject(issue) ||
      unsupportedKeys(issue, ['id', 'name', 'date', 'phase', 'place']).length ||
      !isSafeId(issue.id) ||
      typeof issue.name !== 'string' ||
      typeof issue.date !== 'string' ||
      (issue.phase !== undefined && !isDrawingPhase(issue.phase))
    )
      errors.push(`${what} has an issue without an id, name or date.`)
    else if (issue.place !== undefined && !isIssuePlace(issue.place))
      errors.push(`${what} has an issue whose place is neither the start nor after an issue.`)
  }
  if (value.origin !== undefined) {
    const origin = value.origin
    if (
      !isPlainObject(origin) ||
      unsupportedKeys(origin, ['folderId', 'folderHintId', 'relativePath', 'size', 'mtimeMs'])
        .length ||
      !isSafeId(origin.folderId) ||
      (origin.folderHintId !== undefined && !isSafeId(origin.folderHintId)) ||
      !isText(origin.relativePath) ||
      !isCount(origin.size) ||
      !isCount(origin.mtimeMs)
    )
      errors.push(`${what} has an origin without its folder, path, size or time.`)
  }
  if (!(INTAKE_JOURNAL_STATES as readonly unknown[]).includes(value.state))
    errors.push(`${what} has an unknown state.`)
  if (value.failure !== undefined && typeof value.failure !== 'string')
    errors.push(`${what} has a failure that is not text.`)
  if (value.read !== undefined) {
    const read = value.read
    if (
      !isPlainObject(read) ||
      unsupportedKeys(read, ['pageCount', 'classification', 'groups']).length ||
      !isCount(read.pageCount) ||
      !isCount(read.groups) ||
      !('classification' in read)
    )
      errors.push(`${what} has a read checkpoint without its pages, classification or groups.`)
  }
  if (
    value.records !== undefined &&
    !(
      isPlainObject(value.records) &&
      !unsupportedKeys(value.records, ['key']).length &&
      typeof value.records.key === 'string' &&
      SHA256.test(value.records.key)
    )
  )
    errors.push(`${what} names its records without a key.`)
  if (value.files !== undefined) {
    const files = value.files
    if (
      !isPlainObject(files) ||
      !Object.entries(files).every(
        ([group, file]) =>
          /^(0|[1-9][0-9]*)$/.test(group) &&
          isPlainObject(file) &&
          !unsupportedKeys(file, ['sha256', 'byteLength']).length &&
          typeof file.sha256 === 'string' &&
          SHA256.test(file.sha256) &&
          isCount(file.byteLength),
      )
    )
      errors.push(`${what} names a stored file without its group, SHA-256 or size.`)
  }
  for (const key of ['registered', 'recordsSaved'] as const)
    if (value[key] !== undefined && value[key] !== true)
      errors.push(`${what}: ${key} is true or absent.`)
  if (
    value.owed !== undefined &&
    !(
      Array.isArray(value.owed) &&
      value.owed.every((item) => (INTAKE_JOURNAL_OWED as readonly unknown[]).includes(item))
    )
  )
    errors.push(`${what} owes unknown after-work.`)
  return errors
}

/** The errors of a journal entry (as written, without the envelope version); empty when valid. */
export function intakeJournalErrors(value: unknown): string[] {
  if (!isPlainObject(value)) return ['An intake journal entry must be an object.']
  const errors: string[] = []
  const extra = unsupportedKeys(value, ENTRY_KEYS)
  if (extra.length) errors.push(`An intake journal entry holds unknown keys: ${extra.join(', ')}.`)
  if (!isSafeId(value.id)) errors.push('An intake journal entry needs an id.')
  if (!isSafeId(value.projectId)) errors.push('An intake journal entry needs its project.')
  if (!isDate(value.createdAt))
    errors.push('An intake journal entry needs the time its drop was accepted.')
  if (!isCount(value.revision) || value.revision < 1)
    errors.push('An intake journal entry needs a revision of 1 or more.')
  if (!Array.isArray(value.pdfs) || !value.pdfs.length)
    errors.push('An intake journal entry needs its PDFs.')
  else value.pdfs.forEach((pdf, at) => errors.push(...journalPdfErrors(pdf, at)))
  return errors
}

/** The value a storage keeps for `entry` (cloned, so later changes to `entry` do not reach it). */
export const storedIntakeJournal = (entry: IntakeJournalEntry): StoredIntakeJournal => ({
  intakeJournalVersion: INTAKE_JOURNAL_VERSION,
  ...structuredClone(entry),
})

/** The entry of a stored value, or null when its envelope is not one this code reads. */
export function intakeJournalOf(value: unknown): IntakeJournalEntry | null {
  if (!isPlainObject(value) || value.intakeJournalVersion !== INTAKE_JOURNAL_VERSION) return null
  const { intakeJournalVersion: _, ...entry } = value
  return intakeJournalErrors(entry).length ? null : (entry as unknown as IntakeJournalEntry)
}

/**
 * The revision `intakeJournalWritable` compares with: null when nothing is stored, 0 for a stored
 * value this code cannot read (any write replaces it).
 */
const storedRevisionOf = (value: unknown): number | null =>
  value === null || value === undefined ? null : (intakeJournalOf(value)?.revision ?? 0)

/**
 * The storage under the web's journal (`WebProjectSheetStorage`): IndexedDB in the browser
 * (`indexedDbIntakeJournalBackend`), a map in the session fallback and in tests. Values come back
 * as stored (unchecked).
 */
export interface IntakeJournalBackend {
  /** The stored values of `projectId`'s entries, or of every project's without one. */
  list(projectId?: string): Promise<unknown[]>
  /** Writes `value` when `intakeJournalWritable` allows it, in one step; else the stored value. */
  put(value: StoredIntakeJournal): Promise<{ ok: true } | { ok: false; stored: unknown }>
  delete(projectId: string, id: string): Promise<void>
  deleteProject(projectId: string): Promise<void>
  projectIds(): Promise<string[]>
}

const keyOf = (projectId: string, id: string) => JSON.stringify([projectId, id])

export class MemoryIntakeJournalBackend implements IntakeJournalBackend {
  readonly rows = new Map<string, StoredIntakeJournal>()
  async list(projectId?: string) {
    return [...this.rows.values()]
      .filter((row) => projectId === undefined || row.projectId === projectId)
      .map((row) => structuredClone(row))
  }
  async put(value: StoredIntakeJournal) {
    const key = keyOf(value.projectId, value.id)
    const stored = this.rows.get(key) ?? null
    if (!intakeJournalWritable(storedRevisionOf(stored), value.revision))
      return { ok: false as const, stored: stored && structuredClone(stored) }
    this.rows.set(key, structuredClone(value))
    return { ok: true as const }
  }
  async delete(projectId: string, id: string) {
    this.rows.delete(keyOf(projectId, id))
  }
  async deleteProject(projectId: string) {
    for (const [key, row] of this.rows) if (row.projectId === projectId) this.rows.delete(key)
  }
  async projectIds() {
    return [...new Set([...this.rows.values()].map((row) => row.projectId))].sort()
  }
}

export const INTAKE_JOURNAL_DATABASE = 'auxx-lift-builder:intake-journal'
/** `StoredIntakeJournal` by `[projectId, id]`. */
const ENTRIES = 'entries'

/**
 * The IndexedDB backend, or null when the database cannot be opened (the session fallback). A
 * database of its own rather than a store in `auxx-lift-builder:project-sheets`, so adding it does
 * not raise that database's version under a tab of the previous build.
 */
export async function indexedDbIntakeJournalBackend(
  factory: IDBFactory | null | undefined,
  keyRange: typeof IDBKeyRange | undefined = globalThis.IDBKeyRange,
): Promise<IntakeJournalBackend | null> {
  if (!factory || !keyRange) return null
  const projectRange = (projectId: string) => keyRange.bound([projectId], [projectId, []])
  let database: IDBDatabase
  try {
    database = await openIdb(
      factory,
      INTAKE_JOURNAL_DATABASE,
      1,
      (created) => void created.createObjectStore(ENTRIES, { keyPath: ['projectId', 'id'] }),
    )
  } catch {
    return null
  }
  database.onversionchange = () => database.close()
  return {
    async list(projectId) {
      const store = database.transaction(ENTRIES).objectStore(ENTRIES)
      return idbRequest<unknown[]>(
        projectId === undefined ? store.getAll() : store.getAll(projectRange(projectId)),
      )
    },
    async put(value) {
      const transaction = database.transaction(ENTRIES, 'readwrite')
      const done = idbCommitted(transaction)
      const store = transaction.objectStore(ENTRIES)
      let answer: { ok: true } | { ok: false; stored: unknown } = { ok: true }
      // Read and written in the same step: no other tab can write between the two.
      const request = store.get([value.projectId, value.id])
      request.onsuccess = () => {
        const stored: unknown = request.result ?? null
        if (intakeJournalWritable(storedRevisionOf(stored), value.revision)) store.put(value)
        else answer = { ok: false, stored }
      }
      await done
      return answer
    },
    async delete(projectId, id) {
      const transaction = database.transaction(ENTRIES, 'readwrite')
      const done = idbCommitted(transaction)
      transaction.objectStore(ENTRIES).delete([projectId, id])
      await done
    },
    async deleteProject(projectId) {
      const transaction = database.transaction(ENTRIES, 'readwrite')
      const done = idbCommitted(transaction)
      transaction.objectStore(ENTRIES).delete(projectRange(projectId))
      await done
    },
    async projectIds() {
      const keys = await idbRequest<IDBValidKey[]>(
        database.transaction(ENTRIES).objectStore(ENTRIES).getAllKeys(),
      )
      return [...new Set(keys.map((key) => (key as [string, string])[0]))].sort()
    },
  }
}
