/**
 * Durable cascade jobs (PS-7 decisions 4 and 5): what a cascade over sheets that are not loaded
 * keeps in storage so it survives a closed tab, and the compact per-sheet patches that let it write
 * those sheets straight to storage instead of pinning them in the history.
 *
 * - **The journal** is kept in the project's sheet storage as the records of a reserved sheet id
 *   (`JOURNAL_SHEET_ID`, empty records, the jobs in its summary), so every platform's storage keeps
 *   it with compare-and-swap and no contract change; no register sheet has that id, and the store
 *   leaves it out of every sheet list. A job is written **after the setup it raised is stored** and
 *   before any sheet is: on the next open the setup is the new one and the job resumes over the
 *   sheets whose stored `setupRevision` is still below the job's (a sheet at it or later has applied
 *   it, whoever wrote it).
 * - **Ops** are the cascade's command as data (`CascadeOp`), re-run on each sheet under the setup
 *   from before the edit (three cascades are deltas). A command's time is fixed when it starts, so
 *   a resumed run stamps what the first would have.
 * - **Patches** (`SheetPatch`): the markups and groups a run changed on a sheet, by id with their
 *   places, before and after. Undo and Redo apply one side or the other (`applySheetPatch`); a
 *   record someone changed since is left as it is and reported.
 */
import { SHEET_JOURNAL_ID } from '../../persistence/project-sheet-storage'
import type { MarkupCommandOptions } from '../commands/markups'
import type { PdfCustomColumnDraft } from '../list/commands'
import type { PdfField } from '../model/field'
import type { SheetPatch, SheetPatchSide } from './project-history'
import type { ProjectSheetContent, ProjectSheetSetup } from './project-types'

/** The reserved sheet id whose stored summary holds the project's pending cascade jobs. */
export const JOURNAL_SHEET_ID = SHEET_JOURNAL_ID

/** The kind tag and version of the journal's summary data. */
export const JOURNAL_KIND = 'auxx-cascade-journal'
export const JOURNAL_VERSION = 1

/** A cascade's command as data (the store's `SheetStoreCascades` calls). */
export type CascadeOp =
  // (The category set cascades went with zone sets, takeoff-fields.md owner decision 6: renaming,
  // deleting, Applies to, several values and Used by are `editField`, deleting a set `deleteField`.)
  | { kind: 'deleteCondition'; typeId: string; withObjects: boolean }
  | { kind: 'editCustomColumn'; columnId: string; patch: Partial<PdfCustomColumnDraft> }
  | { kind: 'deleteCustomColumns'; columnIds: readonly string[] }
  // takeoff-fields.md F2, F15: the project's field list.
  | { kind: 'editField'; fieldId: string; patch: Partial<Omit<PdfField, 'id'>> }
  | { kind: 'deleteField'; fieldId: string }

/** The kinds of `CascadeOp` this version runs. */
const CASCADE_OP_KINDS: ReadonlySet<unknown> = new Set<CascadeOp['kind']>([
  'deleteCondition',
  'editCustomColumn',
  'deleteCustomColumns',
  'editField',
  'deleteField',
])

/** `options` with its time fixed (a resumed run stamps the first run's time). */
export const fixedTime = (options?: MarkupCommandOptions): string =>
  options?.now ?? new Date().toISOString()

/** A pending job in the journal. */
export type JournalJob =
  | {
      kind: 'cascade'
      id: string
      op: CascadeOp
      /** The setup before the edit: the op runs on each sheet under it. */
      setupBefore: ProjectSheetSetup
      /** The setup revision the cascade raised: a sheet stored at it or later has applied it. */
      setupRevision: number
      /** Sheets it may still have to reach (loaded ones too, until a flush stores them). */
      remaining: readonly string[]
    }
  | {
      kind: 'patch'
      id: string
      /** Per sheet, the patch sides still to write, in order (an Undo or Redo of a cascade). */
      sheets: Readonly<Record<string, readonly { patch: SheetPatch; side: 'before' | 'after' }[]>>
    }

/** The journal's summary data. */
export interface JournalData {
  kind: typeof JOURNAL_KIND
  version: typeof JOURNAL_VERSION
  jobs: readonly JournalJob[]
}

/** Stored journal data as this version reads it (null: none, or unreadable). */
export function readJournal(data: unknown): JournalData | null {
  if (typeof data !== 'object' || data === null) return null
  const value = data as Partial<JournalData>
  if (value.kind !== JOURNAL_KIND || value.version !== JOURNAL_VERSION) return null
  if (!Array.isArray(value.jobs)) return null
  // A cascade of the category sets (gone with them) is dropped: it has no command to run now.
  const jobs = value.jobs.filter(
    (job) => job.kind !== 'cascade' || CASCADE_OP_KINDS.has(job.op?.kind),
  )
  return jobs.length === value.jobs.length
    ? (value as JournalData)
    : ({ ...value, jobs } as JournalData)
}

export const journalData = (jobs: readonly JournalJob[]): JournalData => ({
  kind: JOURNAL_KIND,
  version: JOURNAL_VERSION,
  jobs,
})

// ── Patches ─────────────────────────────────────────────────────────────────────────────────────

type Identified = { id: string }

function sides(before: readonly Identified[], after: readonly Identified[]) {
  const was = new Map(before.map((record, index) => [record.id, { record, index }]))
  const now = new Map(after.map((record, index) => [record.id, { record, index }]))
  const out: {
    before: SheetPatchSide['markups'][number][]
    after: SheetPatchSide['markups'][number][]
  } = { before: [], after: [] }
  for (const id of new Set([...was.keys(), ...now.keys()])) {
    const a = was.get(id)
    const b = now.get(id)
    if (a && b && (a.record === b.record || JSON.stringify(a.record) === JSON.stringify(b.record)))
      continue
    out.before.push({ id, index: a?.index ?? b!.index, record: a?.record ?? null })
    out.after.push({ id, index: b?.index ?? a!.index, record: b?.record ?? null })
  }
  return out
}

/** What changed from `before` to `after` of one sheet (markups and groups by id), or null: nothing. */
export function sheetPatch(
  before: Pick<ProjectSheetContent, 'markups' | 'groups'>,
  after: Pick<ProjectSheetContent, 'markups' | 'groups'>,
): SheetPatch | null {
  const markups = sides(before.markups, after.markups)
  const groups = sides(before.groups, after.groups)
  if (!markups.before.length && !groups.before.length) return null
  return {
    before: { markups: markups.before, groups: groups.before },
    after: { markups: markups.after, groups: groups.after },
  }
}

function applySide<T extends Identified>(
  list: readonly T[],
  write: SheetPatchSide['markups'],
  expect: SheetPatchSide['markups'],
  conflicts: string[],
): T[] {
  const byId = new Map(list.map((record) => [record.id, record]))
  const skip = new Set<string>()
  for (const entry of expect) {
    const current = byId.get(entry.id) ?? null
    const same =
      current === entry.record ||
      (current !== null &&
        entry.record !== null &&
        JSON.stringify(current) === JSON.stringify(entry.record))
    if (!same) {
      skip.add(entry.id)
      conflicts.push(entry.id)
    }
  }
  const touched = new Set(write.filter((entry) => !skip.has(entry.id)).map((entry) => entry.id))
  const out = list.filter((record) => !touched.has(record.id))
  for (const entry of [...write].sort((a, b) => a.index - b.index))
    if (touched.has(entry.id) && entry.record)
      out.splice(Math.min(entry.index, out.length), 0, entry.record as T)
  return out
}

/**
 * `content` with one side of `patch` written (`after`: redo, `before`: undo): every record the
 * patch names is replaced, removed or put back at its place, unless it is not what the other side
 * left (someone changed it since): those ids are returned as conflicts and left as they are.
 */
export function applySheetPatch(
  content: ProjectSheetContent,
  patch: SheetPatch,
  side: 'before' | 'after',
): { content: ProjectSheetContent; conflicts: string[] } {
  const other = side === 'after' ? patch.before : patch.after
  const conflicts: string[] = []
  return {
    content: {
      ...content,
      markups: applySide(content.markups, patch[side].markups, other.markups, conflicts),
      groups: applySide(content.groups, patch[side].groups, other.groups, conflicts),
    },
    conflicts,
  }
}
