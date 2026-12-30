/**
 * A project's sheet files and sheet records on desktop: the project is a folder, its working copy
 * folder `userData/working/<id>/`, which already holds its `project.json` (the register and setup,
 * `working-copies.ts`):
 *
 * - `sheets/<sha256>.pdf`: the sheet files intake split the received PDFs into, written once and
 *   never again (SH6), checked against their SHA-256 when written. Read by the renderer through
 *   `readFile`, never through IndexedDB. A sheet file belongs to its project's folder: the same
 *   file in two projects is stored twice (Add to project copies it), so deleting a project deletes
 *   its files and nothing else. (The plan's other sketch, `userData/blobs/<sha[0:2]>/` shared by
 *   every project and read through a protocol handler, is not used: SH11 is the owner decision.)
 * - `records/<sheet>.json` and `summaries/<sheet>.json`: one sheet's records and its summary, as
 *   the renderer serialized them; only the sheets of a flush are written. A sheet id that is not a
 *   plain file name is stored as `~<base64url of its UTF-8>`.
 * - `pending.json`: the journal of a flush, written (atomically) before any record file. A crash
 *   between two record files leaves it behind; the next use of the folder (and the app's start)
 *   applies it again, which is safe because it holds the final content of every sheet it names. A
 *   journal that cannot be read is set aside as `pending.unreadable-<time>.json` and reported.
 * - `sheets/unreferenced.json`: when the release scan first found each sheet file the register no
 *   longer names (`releaseFiles`, IO19); the grace period runs from then.
 * - `unwritten.json`: the sheets changed since the project's file was last written (a list of
 *   ids), kept in the same step as the records; `markWritten` takes sheets off it.
 * - `intake/<id>.json`: the intake journal, one entry per accepted drop, as the renderer serialized
 *   it (`src/persistence/intake-journal.ts`), each written atomically. Main reads only its
 *   `revision`, for the compare-and-swap.
 * - `sync.json`: what this computer has written down of the project's sheets and the cloud, entries
 *   by file and by sheet, opaque here and checked by the renderer. `sync.pending.json` is the
 *   journal of a change to it, written before `sync.json` and replayed by the next use, as
 *   `pending.json` is. Either, when unreadable, is set aside as `<name>.unreadable-<time>.json`;
 *   losing `sync.json` only means nothing counts as pushed yet.
 *
 * Compare-and-swap: main reads only the `revision` of a stored record (cached per project once
 * read) and writes a sheet only when it equals the renderer's `baseRevision`. Every operation runs
 * one after another in the order the renderer sent it.
 */
import { createHash } from 'node:crypto'
import { mkdir, readdir, readFile, rename, rm, rmdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  DesktopIntakeJournalPut,
  DesktopSheetAnswer,
  DesktopSheetFlushItem,
  DesktopSheetRecovery,
} from '../../src/platform/desktop/bridge-types.ts'
import { writeFileAtomic } from './atomic-write.ts'
import { assertDocumentId } from './working-copies.ts'

const SHEETS = 'sheets'
const RECORDS = 'records'
const SUMMARIES = 'summaries'
const PENDING = 'pending.json'
const UNWRITTEN = 'unwritten.json'
const SYNC = 'sync.json'
const SYNC_PENDING = 'sync.pending.json'
const HEADS = 'heads.json'
const INTAKE = 'intake'
/** In `sheets/`: when each unreferenced sheet file was first found so (`releaseFiles`). */
const UNREFERENCED = 'unreferenced.json'
const SHA256 = /^[0-9a-f]{64}$/
const PLAIN_ID = /^[A-Za-z0-9_-]{1,128}$/
const ENCODED = /^~[A-Za-z0-9_-]{1,200}$/

/** The journal of one flush: the final content of every sheet it names. */
interface Journal {
  format: 1
  items: { sheetId: string; records: string | null; summary: string | null }[]
}

const readText = (path: string): Promise<string | null> =>
  readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })

/** The `unreferenced.json` list (sha → time first found unreferenced); empty when unreadable. */
async function readUnreferenced(path: string): Promise<Record<string, number>> {
  try {
    const value: unknown = JSON.parse((await readText(path)) ?? '{}')
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
    return Object.fromEntries(
      Object.entries(value).filter(
        (entry): entry is [string, number] =>
          SHA256.test(entry[0]) && typeof entry[1] === 'number' && Number.isFinite(entry[1]),
      ),
    )
  } catch {
    return {}
  }
}

/** The file name (without `.json`) of a sheet id; throws for an id it cannot hold. */
export function sheetFileName(sheetId: unknown): string {
  if (typeof sheetId !== 'string' || !sheetId) throw new Error('Not a sheet id.')
  if (PLAIN_ID.test(sheetId)) return sheetId
  const name = `~${Buffer.from(sheetId, 'utf8').toString('base64url')}`
  if (!ENCODED.test(name)) throw new Error('A sheet id this long cannot be stored.')
  return name
}
/** The sheet id of a file name (without `.json`), or null for a name no sheet has. */
export function sheetIdOfFileName(name: string): string | null {
  if (PLAIN_ID.test(name)) return name
  if (!ENCODED.test(name)) return null
  const id = Buffer.from(name.slice(1), 'base64url').toString('utf8')
  return id && sheetFileName(id) === name ? id : null
}

const assertSha = (sha256: unknown): string => {
  if (typeof sha256 !== 'string' || !SHA256.test(sha256))
    throw new Error('A sheet file is named by its SHA-256 in lowercase hex.')
  return sha256
}
/** An intake journal entry's id, as its file name; throws for one that is not a plain id. */
const intakeEntryName = (id: unknown): string => {
  if (typeof id !== 'string' || !PLAIN_ID.test(id)) throw new Error('Not an intake journal id.')
  return `${id}.json`
}
/** The `revision` of a stored intake journal entry's JSON (null: unreadable). */
const intakeRevisionOf = (json: string | null): number | null => {
  if (json === null) return null
  try {
    const revision = (JSON.parse(json) as { revision?: unknown })?.revision
    return typeof revision === 'number' && Number.isInteger(revision) ? revision : null
  } catch {
    return null
  }
}

const isJournal = (value: unknown): value is Journal =>
  typeof value === 'object' &&
  value !== null &&
  (value as Journal).format === 1 &&
  Array.isArray((value as Journal).items) &&
  (value as Journal).items.every(
    (item) =>
      typeof item === 'object' &&
      item !== null &&
      typeof item.sheetId === 'string' &&
      (item.records === null || typeof item.records === 'string') &&
      (item.summary === null || typeof item.summary === 'string'),
  )
const revisionOf = (json: string | null): string | null => {
  if (json === null) return null
  try {
    const value = JSON.parse(json) as { revision?: unknown }
    return typeof value?.revision === 'string' ? value.revision : null
  } catch {
    return null
  }
}

type SyncPairs = [id: string, entry: unknown][]
/** `sync.json`; entries are the renderer's to check (`src/cloud/sheet-sync.ts`). */
interface SyncFile {
  format: 1
  files: SyncPairs
  sheets: SyncPairs
}
/** A change to `sync.json`: a null entry removes it. */
interface SyncPatch {
  files?: SyncPairs
  sheets?: SyncPairs
}

const isSyncPairs = (value: unknown): value is SyncPairs =>
  Array.isArray(value) &&
  value.every((pair) => Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'string')
const isSyncFile = (value: unknown): value is SyncFile =>
  typeof value === 'object' &&
  value !== null &&
  (value as SyncFile).format === 1 &&
  isSyncPairs((value as SyncFile).files) &&
  isSyncPairs((value as SyncFile).sheets)
const isSyncPatch = (value: unknown): value is SyncPatch =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  ((value as SyncPatch).files === undefined || isSyncPairs((value as SyncPatch).files)) &&
  ((value as SyncPatch).sheets === undefined || isSyncPairs((value as SyncPatch).sheets))
const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
const patchedPairs = (pairs: SyncPairs, patch: SyncPairs | undefined): SyncPairs => {
  const entries = new Map(pairs)
  for (const [id, entry] of patch ?? [])
    entry === null ? entries.delete(id) : entries.set(id, entry)
  return [...entries]
}

/**
 * The flush items the renderer sent, checked for shape (the IPC boundary): throws for anything
 * that is not a list of `DesktopSheetFlushItem`.
 */
export function sheetFlushItems(value: unknown): DesktopSheetFlushItem[] {
  const text = (v: unknown) => v === null || typeof v === 'string'
  if (
    !Array.isArray(value) ||
    !value.every(
      (item) =>
        typeof item === 'object' &&
        item !== null &&
        typeof item.sheetId === 'string' &&
        text(item.baseRevision) &&
        text(item.revision) &&
        text(item.records) &&
        text(item.summary) &&
        (item.records === null) === (item.revision === null),
    )
  )
    throw new Error('Not a list of sheet records to save.')
  return value.map((item) => ({
    sheetId: item.sheetId,
    baseRevision: item.baseRevision,
    revision: item.revision,
    records: item.records,
    summary: item.summary,
  }))
}

export interface ProjectSheetFoldersOptions {
  now?: () => number
}

export class ProjectSheetFolders {
  private queue: Promise<unknown> = Promise.resolve()
  /** Stored record revisions read so far, per project (null: no records). */
  private readonly revisions = new Map<string, Map<string, string | null>>()
  /** Projects whose journal was looked at in this run. */
  private readonly checked = new Set<string>()
  private readonly found: DesktopSheetRecovery[] = []
  private readonly now: () => number
  readonly root: string
  /** `root`: the working copies folder (`userData/working`). */
  constructor(root: string, options: ProjectSheetFoldersOptions = {}) {
    this.root = root
    this.now = options.now ?? Date.now
  }

  private serial<T>(task: () => Promise<T>): Promise<T> {
    const next = this.queue.then(task, task)
    this.queue = next.catch(() => {})
    return next
  }
  private folder(projectId: string): string {
    assertDocumentId(projectId)
    return join(this.root, projectId)
  }
  private recordPath(projectId: string, sheetId: string, part: 'records' | 'summaries'): string {
    return join(this.folder(projectId), part, `${sheetFileName(sheetId)}.json`)
  }
  private async write(path: string, text: string | Uint8Array): Promise<void> {
    await mkdir(join(path, '..'), { recursive: true })
    await writeFileAtomic(path, typeof text === 'string' ? new TextEncoder().encode(text) : text)
  }

  /** Applies a journal left by an interrupted flush (once per project and run) before any use. */
  private async settle(projectId: string): Promise<void> {
    if (this.checked.has(projectId)) return
    const folder = this.folder(projectId)
    const text = await readText(join(folder, PENDING))
    if (text !== null) {
      let journal: unknown
      try {
        journal = JSON.parse(text)
      } catch {
        journal = null
      }
      if (isJournal(journal)) {
        await this.apply(projectId, journal)
        this.found.push({
          projectId,
          status: 'replayed',
          sheetIds: journal.items.map((item) => item.sheetId),
        })
      } else {
        await rename(join(folder, PENDING), join(folder, `pending.unreadable-${this.now()}.json`))
        this.found.push({ projectId, status: 'unreadable', sheetIds: [] })
      }
    }
    this.checked.add(projectId)
  }

  /** Writes every sheet of `journal`, the unwritten list, then removes the journal. */
  private async apply(projectId: string, journal: Journal): Promise<void> {
    const known = this.revisions.get(projectId)
    for (const item of journal.items) {
      for (const [part, text] of [
        [RECORDS, item.records],
        [SUMMARIES, item.summary],
      ] as const) {
        const path = this.recordPath(projectId, item.sheetId, part)
        if (text === null) await rm(path, { force: true })
        else await this.write(path, text)
      }
      known?.set(item.sheetId, revisionOf(item.records))
    }
    const unwritten = new Set(await this.readUnwritten(projectId))
    for (const item of journal.items) unwritten.add(item.sheetId)
    await this.write(join(this.folder(projectId), UNWRITTEN), JSON.stringify([...unwritten]))
    await rm(join(this.folder(projectId), PENDING), { force: true })
  }

  private async storedRevision(projectId: string, sheetId: string): Promise<string | null> {
    let known = this.revisions.get(projectId)
    if (!known) this.revisions.set(projectId, (known = new Map()))
    if (!known.has(sheetId))
      known.set(sheetId, revisionOf(await readText(this.recordPath(projectId, sheetId, RECORDS))))
    return known.get(sheetId) ?? null
  }

  private async readUnwritten(projectId: string): Promise<string[]> {
    try {
      const value: unknown = JSON.parse(
        (await readText(join(this.folder(projectId), UNWRITTEN))) ?? '[]',
      )
      return Array.isArray(value) ? value.filter((id) => typeof id === 'string') : []
    } catch {
      return []
    }
  }

  // --- Sheet files ---

  /**
   * The path of a sheet file in the project's folder (ids checked; the file may not exist). The
   * full archive (`project-archive.ts`) reads and sizes sheet files through it outside the queue:
   * a sheet file is written once, atomically, and never changed.
   */
  sheetFilePath(projectId: string, sha256: string): string {
    return join(this.folder(projectId), SHEETS, `${assertSha(sha256)}.pdf`)
  }

  writeFile(projectId: string, sha256: string, bytes: Uint8Array): Promise<void> {
    return this.serial(async () => {
      const path = join(this.folder(projectId), SHEETS, `${assertSha(sha256)}.pdf`)
      if (await stat(path).catch(() => null)) return
      if (createHash('sha256').update(bytes).digest('hex') !== sha256)
        throw new Error('The sheet file’s content does not match its fingerprint.')
      await this.write(path, bytes)
    })
  }
  readFile(projectId: string, sha256: string): Promise<Uint8Array | null> {
    return this.serial(async () => {
      const path = join(this.folder(projectId), SHEETS, `${assertSha(sha256)}.pdf`)
      return readFile(path).then(
        (buffer) => new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength),
        (error: NodeJS.ErrnoException) => {
          if (error.code === 'ENOENT') return null
          throw error
        },
      )
    })
  }
  missingFiles(projectId: string, sha256s: readonly string[]): Promise<string[]> {
    return this.serial(async () => {
      const folder = join(this.folder(projectId), SHEETS)
      const missing: string[] = []
      for (const sha of sha256s)
        if (!(await stat(join(folder, `${assertSha(sha)}.pdf`)).catch(() => null)))
          missing.push(sha)
      return missing
    })
  }
  /**
   * Deletes the sheet files not in `referenced` once they have gone unreferenced for `graceMs`
   * (IO19): the grace runs from the later of the file's write and the first scan that found it
   * unreferenced, kept in `sheets/unreferenced.json` (sha → time). A file the register stops naming
   * (a deleted issue, an intake taken back) is therefore held for the grace period from then, so an
   * undo finds it, however old the file is. A referenced file comes off the list.
   */
  releaseFiles(
    projectId: string,
    referenced: readonly string[],
    graceMs: number,
  ): Promise<string[]> {
    return this.serial(async () => {
      const folder = join(this.folder(projectId), SHEETS)
      const listPath = join(folder, UNREFERENCED)
      const keep = new Set(referenced)
      const before = await readUnreferenced(listPath)
      const seen: Record<string, number> = {}
      const released: string[] = []
      const now = this.now()
      for (const name of await readdir(folder).catch(() => [] as string[])) {
        const sha = name.endsWith('.pdf') ? name.slice(0, -4) : ''
        if (!SHA256.test(sha) || keep.has(sha)) continue
        const info = await stat(join(folder, name)).catch(() => null)
        if (!info) continue
        const since = Math.max(info.mtimeMs, before[sha] ?? now)
        if (now - since < graceMs) {
          seen[sha] = before[sha] ?? now
          continue
        }
        await rm(join(folder, name), { force: true })
        released.push(sha)
      }
      const changed =
        Object.keys(seen).length !== Object.keys(before).length ||
        Object.entries(seen).some(([sha, at]) => before[sha] !== at)
      if (changed) {
        if (Object.keys(seen).length) await this.write(listPath, JSON.stringify(seen))
        else await rm(listPath, { force: true })
      }
      return released.sort()
    })
  }

  /** The size in bytes of those of `sha256s` this project's folder holds (PW16). */
  fileSizes(projectId: string, sha256s: readonly string[]): Promise<Record<string, number>> {
    return this.serial(async () => {
      const folder = join(this.folder(projectId), SHEETS)
      const sizes: Record<string, number> = {}
      for (const sha of sha256s) {
        const info = await stat(join(folder, `${assertSha(sha)}.pdf`)).catch(() => null)
        if (info) sizes[sha] = info.size
      }
      return sizes
    })
  }
  /**
   * Deletes these sheet files now, with no grace period (PW16); the ids that were here. Named one
   * by one, so a file intake has just written, not yet on any list, is never touched. The renderer
   * decides what may go (`clearDownloadedSheets`).
   */
  deleteFiles(projectId: string, sha256s: readonly string[]): Promise<string[]> {
    return this.serial(async () => {
      const folder = join(this.folder(projectId), SHEETS)
      const deleted: string[] = []
      for (const sha of sha256s) {
        const path = join(folder, `${assertSha(sha)}.pdf`)
        if (!(await stat(path).catch(() => null))) continue
        await rm(path, { force: true })
        deleted.push(sha)
      }
      return deleted
    })
  }

  // --- Records ---

  readRecords(projectId: string, sheetIds: readonly string[]): Promise<Record<string, string>> {
    return this.serial(async () => {
      await this.settle(projectId)
      const found: Record<string, string> = {}
      for (const sheetId of new Set(sheetIds)) {
        const text = await readText(this.recordPath(projectId, sheetId, RECORDS))
        if (text !== null) found[sheetId] = text
      }
      return found
    })
  }
  sheetIds(projectId: string): Promise<string[]> {
    return this.serial(async () => {
      await this.settle(projectId)
      return this.listed(projectId, RECORDS)
    })
  }
  private async listed(projectId: string, part: 'records' | 'summaries'): Promise<string[]> {
    const names = await readdir(join(this.folder(projectId), part)).catch(() => [] as string[])
    return names
      .flatMap((name) => {
        const id = name.endsWith('.json') ? sheetIdOfFileName(name.slice(0, -5)) : null
        return id === null ? [] : [id]
      })
      .sort()
  }

  saveRecords(
    projectId: string,
    items: readonly DesktopSheetFlushItem[],
  ): Promise<DesktopSheetAnswer[]> {
    return this.serial(async () => {
      await this.settle(projectId)
      const answers: DesktopSheetAnswer[] = []
      const accepted: Journal['items'] = []
      for (const item of items) {
        sheetFileName(item.sheetId)
        const stored = await this.storedRevision(projectId, item.sheetId)
        if (stored !== item.baseRevision) {
          answers.push({ sheetId: item.sheetId, status: 'conflict', revision: stored })
          continue
        }
        answers.push({ sheetId: item.sheetId, status: 'saved', revision: item.revision })
        accepted.push({ sheetId: item.sheetId, records: item.records, summary: item.summary })
      }
      if (accepted.length) {
        const journal: Journal = { format: 1, items: accepted }
        // The journal first: from here a crash is replayed by the next use or start.
        await this.write(join(this.folder(projectId), PENDING), JSON.stringify(journal))
        try {
          await this.apply(projectId, journal)
        } catch (error) {
          // The journal stays and is applied by the next use; the cache may be ahead of the files.
          this.revisions.delete(projectId)
          this.checked.delete(projectId)
          throw error
        }
      }
      return answers
    })
  }
  summaries(projectId: string): Promise<string[]> {
    return this.serial(async () => {
      await this.settle(projectId)
      const texts: string[] = []
      for (const sheetId of await this.listed(projectId, SUMMARIES)) {
        const text = await readText(this.recordPath(projectId, sheetId, SUMMARIES))
        if (text !== null) texts.push(text)
      }
      return texts
    })
  }
  readSummaries(projectId: string, sheetIds: readonly string[]): Promise<string[]> {
    return this.serial(async () => {
      await this.settle(projectId)
      const texts: string[] = []
      for (const sheetId of new Set(sheetIds)) {
        const text = await readText(this.recordPath(projectId, sheetId, SUMMARIES))
        if (text !== null) texts.push(text)
      }
      return texts
    })
  }

  // --- Projects ---

  projectIds(): Promise<string[]> {
    return this.serial(async () => {
      const entries = await readdir(this.root, { withFileTypes: true }).catch(() => [])
      const ids: string[] = []
      for (const entry of entries) {
        if (!entry.isDirectory() || !PLAIN_ID.test(entry.name)) continue
        const parts = await readdir(join(this.root, entry.name)).catch(() => [] as string[])
        if (parts.some((part) => [SHEETS, RECORDS, SUMMARIES, INTAKE].includes(part)))
          ids.push(entry.name)
      }
      return ids.sort()
    })
  }
  deleteProject(projectId: string): Promise<void> {
    return this.serial(async () => {
      const folder = this.folder(projectId)
      for (const part of [
        SHEETS,
        RECORDS,
        SUMMARIES,
        PENDING,
        UNWRITTEN,
        INTAKE,
        SYNC,
        SYNC_PENDING,
        HEADS,
      ])
        await rm(join(folder, part), { recursive: true, force: true })
      this.revisions.delete(projectId)
    })
  }
  unwritten(projectId: string): Promise<string[]> {
    return this.serial(async () => {
      await this.settle(projectId)
      return this.readUnwritten(projectId)
    })
  }
  markWritten(projectId: string, sheetIds: readonly string[]): Promise<void> {
    return this.serial(async () => {
      await this.settle(projectId)
      const written = new Set(sheetIds)
      const left = (await this.readUnwritten(projectId)).filter((id) => !written.has(id))
      const path = join(this.folder(projectId), UNWRITTEN)
      if (left.length) await this.write(path, JSON.stringify(left))
      else await rm(path, { force: true })
    })
  }
  /**
   * Of `projectIds`, those whose `unwritten.json` names sheets: records changed since the project's
   * file was last written. The `project-sheets` unwritten-changes source asks it for the projects
   * that have a file (`documents.ts`); an id that is not a project folder has none.
   */
  unwrittenProjects(projectIds: readonly string[]): Promise<string[]> {
    return this.serial(async () => {
      const found: string[] = []
      for (const projectId of projectIds) {
        try {
          assertDocumentId(projectId)
        } catch {
          continue
        }
        await this.settle(projectId)
        if ((await this.readUnwritten(projectId)).length) found.push(projectId)
      }
      return found
    })
  }

  // --- The sheet sync state (PW4) ---

  /** The stored `sync.json`, set aside and read as none when it is damaged. */
  private async readSyncFile(projectId: string): Promise<SyncFile | null> {
    const path = join(this.folder(projectId), SYNC)
    const text = await readText(path)
    if (text === null) return null
    const value = parsed(text)
    if (isSyncFile(value)) return value
    await rename(path, join(this.folder(projectId), `sync.unreadable-${this.now()}.json`))
    return null
  }
  /** Merges a journaled change into `sync.json`, then removes the journal. */
  private async applySyncJournal(projectId: string, patch: SyncPatch): Promise<void> {
    const stored = await this.readSyncFile(projectId)
    const next: SyncFile = {
      format: 1,
      files: patchedPairs(stored?.files ?? [], patch.files),
      sheets: patchedPairs(stored?.sheets ?? [], patch.sheets),
    }
    await this.write(join(this.folder(projectId), SYNC), JSON.stringify(next))
    await rm(join(this.folder(projectId), SYNC_PENDING), { force: true })
  }
  /** Applies a change left by an interrupted write; safe twice, as it holds final values. */
  private async settleSync(projectId: string): Promise<void> {
    const folder = this.folder(projectId)
    const text = await readText(join(folder, SYNC_PENDING))
    if (text === null) return
    const patch = parsed(text)
    if (isSyncPatch(patch)) await this.applySyncJournal(projectId, patch)
    else
      await rename(
        join(folder, SYNC_PENDING),
        join(folder, `sync.pending.unreadable-${this.now()}.json`),
      )
  }
  readSync(projectId: string): Promise<string | null> {
    return this.serial(async () => {
      await this.settleSync(projectId)
      const stored = await this.readSyncFile(projectId)
      return stored && JSON.stringify(stored)
    })
  }
  applySync(projectId: string, patchText: unknown): Promise<void> {
    return this.serial(async () => {
      const patch = typeof patchText === 'string' ? parsed(patchText) : undefined
      if (!isSyncPatch(patch)) throw new Error('Not a change to the sheet sync state.')
      await this.settleSync(projectId)
      // The journal first: from here a crash is replayed by the next use.
      await this.write(join(this.folder(projectId), SYNC_PENDING), JSON.stringify(patch))
      await this.applySyncJournal(projectId, patch)
    })
  }

  /** The cloud's sheet heads as last read (derived: a damaged one just reads as never read). */
  readHeads(projectId: string): Promise<string | null> {
    return this.serial(() => readText(join(this.folder(projectId), HEADS)))
  }
  writeHeads(projectId: string, heads: unknown): Promise<void> {
    return this.serial(async () => {
      if (typeof heads !== 'string') throw new Error('Not the sheet heads.')
      await this.write(join(this.folder(projectId), HEADS), heads)
    })
  }

  // --- The intake journal ---

  private async readIntakeJournals(projectId: string): Promise<string[]> {
    const folder = join(this.folder(projectId), INTAKE)
    const texts: string[] = []
    for (const name of (await readdir(folder).catch(() => [] as string[])).sort()) {
      if (!name.endsWith('.json') || !PLAIN_ID.test(name.slice(0, -5))) continue
      const text = await readText(join(folder, name))
      if (text !== null) texts.push(text)
    }
    return texts
  }
  /** The stored entries' JSON of the project, or of every project folder when `projectId` is null. */
  intakeJournals(projectId: string | null): Promise<string[]> {
    return this.serial(async () => {
      if (projectId !== null) return this.readIntakeJournals(projectId)
      const entries = await readdir(this.root, { withFileTypes: true }).catch(() => [])
      const texts: string[] = []
      for (const entry of entries)
        if (entry.isDirectory() && PLAIN_ID.test(entry.name))
          texts.push(...(await this.readIntakeJournals(entry.name)))
      return texts
    })
  }
  /**
   * Writes the entry when `revision` is newer than the stored one's, or is 1 with none stored: the
   * rule of `intakeJournalWritable` (`src/persistence/intake-journal.ts`), so a runner whose entry
   * was discarded cannot write it back.
   */
  putIntakeJournal(
    projectId: string,
    id: string,
    revision: number,
    json: string,
  ): Promise<DesktopIntakeJournalPut> {
    return this.serial(async () => {
      const path = join(this.folder(projectId), INTAKE, intakeEntryName(id))
      if (intakeRevisionOf(json) !== revision)
        throw new Error('The intake journal entry does not carry its revision.')
      const stored = await readText(path)
      const storedRevision = intakeRevisionOf(stored)
      const writable = stored === null ? revision === 1 : (storedRevision ?? 0) < revision
      if (!writable) return { status: 'stale', stored }
      await this.write(path, json)
      return { status: 'written' }
    })
  }
  /** Deletes the entry; the `intake` folder goes with the last one, so `projectIds` drops it. */
  deleteIntakeJournal(projectId: string, id: string): Promise<void> {
    return this.serial(async () => {
      const folder = join(this.folder(projectId), INTAKE)
      await rm(join(folder, intakeEntryName(id)), { force: true })
      await rmdir(folder).catch(() => {})
    })
  }

  /** Settles every project folder with a journal; every interrupted save found in this run. */
  recover(): Promise<DesktopSheetRecovery[]> {
    return this.serial(async () => {
      const entries = await readdir(this.root, { withFileTypes: true }).catch(() => [])
      for (const entry of entries)
        if (entry.isDirectory() && PLAIN_ID.test(entry.name)) await this.settle(entry.name)
      return [...this.found]
    })
  }
}
