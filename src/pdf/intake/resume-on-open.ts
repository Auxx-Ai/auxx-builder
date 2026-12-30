/**
 * The intake journal read when a project opens: which of its drops were cut off and still have
 * work, which are too old to resume, and how a drop is discarded. The runner lends these through
 * `ProjectIntakeRunner`'s `unfinished` and `discard`; the panel's resume is `resumeProjectIntakes`
 * (`intake-ui.tsx`).
 *
 * - **Unfinished:** an entry with a PDF not ended (`queued`, `running`, `registered`) or a PDF
 *   that still owes after-work. One whose PDFs all ended with nothing owed (its removal was cut
 *   off) is removed.
 * - **Expired (IR10):** an entry accepted more than `ASSET_STORE.graceDays` ago is discarded
 *   instead of resumed, and listed so the person is told which PDFs.
 * - **Discard (Cancel, IR9):** what landed stays. A PDF whose register landed or may have landed
 *   (its checkpoint, or every file stored) and whose records are not saved is first run on to its
 *   end (`finish`): a register that landed saves its records and owes its source's import; one that
 *   did not land stops there. Then the entry is deleted, so a runner still going can write nothing
 *   more (`intakeJournalWritable`), then the sources of the PDFs the register does not name
 *   (`releaseIntakeSources`). A source a library document is made from is never deleted (its file
 *   is that asset). A PDF whose register landed has its library import started (it checks the
 *   library first), and its index passes and alignments are queued on open from the saved project.
 * - **Read only** (`unfinishedIntakes`' `readOnly`): listed without removing or discarding
 *   anything, for a look taken without the project's intake lock while another tab may run them.
 */
import { ASSET_STORE } from '../../config/asset-policy'
import type { ProjectSheetStorage } from '../../persistence/project-sheet-storage'
import type { LibraryStore } from '../../platform/platform'
import type { ProjectIntakeUnfinished } from '../../platform/project-intake'
import type { IntakeJournalOf, IntakeJournalPdfOf } from './journal'

const DAY_MS = 24 * 60 * 60 * 1000

/** The states a PDF of a drop has ended in. */
const ENDED: readonly IntakeJournalPdfOf['state'][] = ['done', 'failed', 'cancelled']

/** Whether PDF `pdf` of a drop has not ended yet: it is still to be taken in. */
export const intakeLeftToRun = (pdf: Pick<IntakeJournalPdfOf, 'state'>): boolean =>
  !ENDED.includes(pdf.state)

/** Whether the register names PDF `pdf`'s sheets (its register step landed). */
const registered = (pdf: IntakeJournalPdfOf) =>
  !!pdf.registered || pdf.state === 'registered' || pdf.state === 'done'

/**
 * Whether PDF `pdf`'s register landed or may have landed without its checkpoint (every file
 * stored), with its records not saved yet: a discard runs it on first (see the file comment).
 */
const unfinishedRegister = (pdf: IntakeJournalPdfOf) =>
  !pdf.recordsSaved &&
  (!!pdf.registered || (!!pdf.read && Object.keys(pdf.files ?? {}).length === pdf.read.groups))

/** Whether `entry` was accepted more than `ASSET_STORE.graceDays` before `now` (IR10). */
export function intakeJournalExpired(
  entry: Pick<IntakeJournalOf, 'createdAt'>,
  now: Date,
): boolean {
  const created = Date.parse(entry.createdAt)
  return Number.isFinite(created) && now.getTime() - created > ASSET_STORE.graceDays * DAY_MS
}

/** `entry` as the panel and the toast read it. */
export function unfinishedOf(entry: IntakeJournalOf): ProjectIntakeUnfinished {
  return {
    journal: entry.id,
    createdAt: entry.createdAt,
    pdfs: entry.pdfs.map((pdf) => ({
      fileName: pdf.fileName,
      state: pdf.state,
      ...(pdf.read || pdf.kind ? { kind: pdf.read?.classification.kind ?? pdf.kind } : {}),
      ...(pdf.failure ? { failure: pdf.failure } : {}),
      ...(pdf.read
        ? { split: { done: Object.keys(pdf.files ?? {}).length, total: pdf.read.groups } }
        : {}),
      owes: !!pdf.owed?.length,
    })),
  }
}

/**
 * Whether a library document is made from source `sha256` (its file is that asset), in Trash or
 * not. A library that cannot be read counts as yes, so nothing is deleted on a guess.
 */
export async function sourceInLibrary(
  library: Pick<LibraryStore, 'readLibrary'>,
  sha256: string,
): Promise<boolean> {
  try {
    const { documents } = await library.readLibrary()
    return Object.values(documents).some(
      (entry) => entry.kind === 'pdf' && entry.document.source.assetId === sha256,
    )
  } catch {
    return true
  }
}

export interface IntakeDiscardDeps {
  storage: Pick<ProjectSheetStorage, 'deleteIntakeJournal' | 'deleteIntakeSource'>
  library: Pick<LibraryStore, 'readLibrary'>
  /**
   * Starts the library import a registered PDF may still owe (not awaited; nothing when the
   * library holds the document).
   */
  importSource?(pdf: IntakeJournalPdfOf): void
  /**
   * Runs PDF `at` of `entry` on to its end when its register landed, else stops it before
   * anything more lands (see the file comment); resolves to whether the register names it.
   */
  finish?(entry: IntakeJournalOf, at: number): Promise<boolean>
}

/**
 * Deletes the stored sources of `entry`'s PDFs that the register does not name (`landed`: the
 * places of those it does), never one a library document is made from.
 */
export async function releaseIntakeSources(
  deps: Pick<IntakeDiscardDeps, 'storage' | 'library'>,
  entry: IntakeJournalOf,
  landed: (pdf: IntakeJournalPdfOf, at: number) => boolean = registered,
): Promise<void> {
  const kept = new Set(
    entry.pdfs.filter((pdf, at) => landed(pdf, at)).map((pdf) => pdf.sourceSha256),
  )
  for (const pdf of entry.pdfs) {
    // The same bytes dropped twice in one drop: kept while another of them is registered.
    if (kept.has(pdf.sourceSha256)) continue
    kept.add(pdf.sourceSha256)
    if (await sourceInLibrary(deps.library, pdf.sourceSha256)) continue
    await deps.storage.deleteIntakeSource?.(entry.projectId, pdf.sourceSha256).catch(() => {})
  }
}

/** Discards `entry` (see the file comment). */
export async function discardIntakeJournal(
  deps: IntakeDiscardDeps,
  entry: IntakeJournalOf,
): Promise<void> {
  const finished = new Set<number>()
  for (const [at, pdf] of entry.pdfs.entries())
    if (unfinishedRegister(pdf) && (await deps.finish?.(entry, at).catch(() => false)))
      finished.add(at)
  const landed = (pdf: IntakeJournalPdfOf, at: number) => registered(pdf) || finished.has(at)
  await deps.storage.deleteIntakeJournal?.(entry.projectId, entry.id)
  for (const [at, pdf] of entry.pdfs.entries())
    if (landed(pdf, at) && (!pdf.recordsSaved || pdf.owed?.includes('source')))
      deps.importSource?.(pdf)
  await releaseIntakeSources(deps, entry, landed)
}

/**
 * Project `projectId`'s cut-off drops (see the file comment), oldest first: those to resume, and
 * those discarded for their age (IR10). Entries that ended with nothing owed are removed.
 */
export async function unfinishedIntakes(
  deps: IntakeDiscardDeps & { storage: Pick<ProjectSheetStorage, 'intakeJournals'> },
  projectId: string,
  now: Date = new Date(),
  options: { readOnly?: boolean } = {},
): Promise<{ unfinished: IntakeJournalOf[]; expired: IntakeJournalOf[] }> {
  const entries = ((await deps.storage.intakeJournals?.(projectId)) ?? []) as IntakeJournalOf[]
  const unfinished: IntakeJournalOf[] = []
  const expired: IntakeJournalOf[] = []
  for (const entry of [...entries].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const work = entry.pdfs.some((pdf) => intakeLeftToRun(pdf) || !!pdf.owed?.length)
    if (!work) {
      if (!options.readOnly) await deps.storage.deleteIntakeJournal?.(entry.projectId, entry.id)
      continue
    }
    if (intakeJournalExpired(entry, now)) {
      if (!options.readOnly) await discardIntakeJournal(deps, entry)
      expired.push(entry)
    } else unfinished.push(entry)
  }
  return { unfinished, expired }
}
