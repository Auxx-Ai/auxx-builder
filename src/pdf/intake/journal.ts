/**
 * The intake journal kept as a drop runs: the runner's side of `src/persistence/intake-journal.ts`.
 * One entry per accepted drop, written first at acceptance (revision 1, every PDF `queued` with the
 * dialog's choices), then at each checkpoint `runIntake` reports (`journalCheckpoint`), and removed
 * once every PDF has ended and nothing is owed (`IntakeJournalWriter.close`).
 *
 * - **Writes are serialized and coalesced** (`intakeJournalWriter`): a change made while a write
 *   is out goes in the next one, so the files of a split (hundreds of checkpoints) cost a few
 *   writes. A change resolves once a write holding it is stored.
 * - **A refused write stops the run:** the stored entry is gone (Cancel or Discard, IR9) or newer
 *   (another runner has it). Every later change rejects with an `AbortError`, and nothing more is
 *   written. A write that fails (the storage threw) does not: the intake goes on without its
 *   journal, as where the storage keeps none.
 * - **`owed`** (D4): what the PDF handed on once its records were saved (`owedAfterIntake`), each
 *   item taken off as it settles (`settleOwed`). Resuming them on open is `IR-9`'s. The source's
 *   library import is owed already from the `registered` checkpoint: the register names it then.
 * - **Removed:** once the entry is deleted, `closed` is told (the runner lets go of the sources
 *   of the PDFs the register does not name, IR9).
 * - **The drop's issue** (issue order, D10): kept as the register will name it (`dropIssues`): one
 *   id for the drop, a blank name already "Issue N", and the "Issue after" place, so a resume joins
 *   the same issue at the same place instead of making another.
 */
import type { ProjectSheetStorage } from '../../persistence/project-sheet-storage'
import type { ProjectDocument } from '../../persistence/project-document'
import { defaultIssueName } from '../../persistence/project-register'
import {
  INTAKE_JOURNAL_OWED,
  type IntakeJournalEntry,
  type IntakeJournalOwed,
  type IntakeJournalPdf,
} from '../../persistence/intake-journal'
import type { VolumeRecords } from './records'
import {
  type IntakeCheckpoint,
  type IntakeResume,
  intakeRecordsBlob,
  intakeRecordsOf,
} from './resume'
import type { VolumeClassification } from './volume'

export type IntakeJournalOf = IntakeJournalEntry<VolumeClassification>
export type IntakeJournalPdfOf = IntakeJournalPdf<VolumeClassification>

type JournalStorage = Pick<
  ProjectSheetStorage,
  'putIntakeJournal' | 'deleteIntakeJournal' | 'putIntakeRecords' | 'getIntakeRecords'
>

/** The states a PDF of the drop has ended in. */
const ENDED: readonly IntakeJournalPdf['state'][] = ['done', 'failed', 'cancelled']

/** A drop's issue as the dialog (or Bring in issue) gave it, per PDF. */
type DropIssue = {
  id?: string
  name: string
  date?: string
  phase?: NonNullable<IntakeJournalPdf['issue']>['phase']
  place?: NonNullable<IntakeJournalPdf['issue']>['place']
}

/**
 * Each PDF's issue as the journal keeps it (see the file comment): the drop's id (a PDF without one
 * takes the first one given, else `newId`), a blank name the project's next "Issue N"
 * (`defaultIssueName`; `project` null: left blank, named at the register), the date `today` when
 * none is given, and the phase and place as given.
 */
export function dropIssues(
  pdfs: readonly { issue?: DropIssue }[],
  project: Pick<ProjectDocument, 'issues'> | null,
  options: { newId: () => string; today: string },
): NonNullable<IntakeJournalPdf['issue']>[] {
  const id = pdfs.find((pdf) => pdf.issue?.id)?.issue?.id ?? options.newId()
  const blank = project ? defaultIssueName(project) : ''
  return pdfs.map(({ issue }) => ({
    id: issue?.id ?? id,
    name: issue?.name.trim() || blank,
    date: issue?.date ?? options.today,
    ...(issue?.phase ? { phase: issue.phase } : {}),
    ...(issue?.place ? { place: issue.place } : {}),
  }))
}

/** A new entry for a drop of `pdfs`, at revision 0 until its first write. */
export function newIntakeJournal(
  projectId: string,
  pdfs: readonly Pick<
    IntakeJournalPdfOf,
    'fileName' | 'sourceSha256' | 'byteLength' | 'kind' | 'issue' | 'origin'
  >[],
  options: { id?: string; now?: Date } = {},
): IntakeJournalOf {
  return {
    id: options.id ?? `intake-${globalThis.crypto.randomUUID()}`,
    projectId,
    createdAt: (options.now ?? new Date()).toISOString(),
    revision: 0,
    pdfs: pdfs.map((pdf) => ({
      fileName: pdf.fileName,
      sourceSha256: pdf.sourceSha256,
      byteLength: pdf.byteLength,
      ...(pdf.kind ? { kind: pdf.kind } : {}),
      ...(pdf.issue ? { issue: pdf.issue } : {}),
      ...(pdf.origin ? { origin: { ...pdf.origin } } : {}),
      state: 'queued',
    })),
  }
}

export interface IntakeJournalWriter {
  /** The entry as written last, with the changes waiting for the next write. */
  readonly entry: IntakeJournalOf
  /** True once a write was refused, or the entry was removed: nothing more is written. */
  readonly lost: boolean
  /** Applies `change` and writes the entry; resolves once stored (see the file comment). */
  update(change: (entry: IntakeJournalOf) => void): Promise<void>
  /**
   * Removes the entry when every PDF has ended and nothing is owed; resolves to whether it did.
   */
  close(): Promise<boolean>
}

const discarded = (stored: IntakeJournalEntry | null) =>
  new DOMException(
    stored ? 'The intake continues elsewhere.' : 'The intake was discarded.',
    'AbortError',
  )

/** The writer of `entry` (see the file comment). */
export function intakeJournalWriter(
  storage: Pick<ProjectSheetStorage, 'putIntakeJournal' | 'deleteIntakeJournal'>,
  entry: IntakeJournalOf,
  options: { closed?(entry: IntakeJournalOf): void } = {},
): IntakeJournalWriter {
  let lost: Error | null = null
  // A write that failed (not refused): the intake goes on without its journal.
  let broken = false
  let writing: Promise<void> | null = null
  let queued: Promise<void> | null = null
  const write = async () => {
    entry.revision++
    let answer: Awaited<ReturnType<NonNullable<ProjectSheetStorage['putIntakeJournal']>>>
    try {
      answer = await storage.putIntakeJournal!(structuredClone(entry))
    } catch {
      broken = true
      return
    }
    if (!answer.ok) {
      lost = discarded(answer.stored)
      throw lost
    }
  }
  const flush = (): Promise<void> => {
    if (lost) return Promise.reject(lost)
    if (broken) return Promise.resolve()
    if (!writing) {
      writing = write().finally(() => {
        writing = null
      })
      return writing
    }
    // Every change made while this write is out goes in the next one.
    queued ??= writing
      .catch(() => {})
      .then(() => {
        queued = null
        return flush()
      })
    return queued
  }
  return {
    entry,
    get lost() {
      return !!lost
    },
    update(change) {
      if (lost) return Promise.reject(lost)
      change(entry)
      return flush()
    },
    async close() {
      if (lost) return false
      const ended = entry.pdfs.every((pdf) => ENDED.includes(pdf.state) && !pdf.owed?.length)
      if (!ended) return false
      await (queued ?? writing)?.catch(() => {})
      if (lost) return false
      lost = new DOMException('The intake has ended.', 'AbortError')
      await storage.deleteIntakeJournal?.(entry.projectId, entry.id)
      options.closed?.(entry)
      return true
    },
  }
}

/**
 * Keeps checkpoint `reached` of PDF `at` in the journal (`IntakeDeps.checkpoint`). The records
 * are stored as a blob first (`putIntakeRecords`) and named by their key; `owed` is what
 * `owedAfterIntake` adds for the runner's own after-work.
 */
export async function journalCheckpoint(
  writer: IntakeJournalWriter,
  storage: Pick<JournalStorage, 'putIntakeRecords'>,
  at: number,
  reached: IntakeCheckpoint,
  owed: (handed: readonly IntakeJournalOwed[]) => IntakeJournalOwed[] = (handed) => [...handed],
): Promise<void> {
  const key =
    reached.step === 'records' && storage.putIntakeRecords
      ? await storage.putIntakeRecords(
          writer.entry.projectId,
          intakeRecordsBlob(reached.records, reached.volumeNamed),
        )
      : null
  if (reached.step === 'records' && !key) return
  await writer.update((entry) => {
    const pdf = entry.pdfs[at]!
    switch (reached.step) {
      case 'read':
        pdf.read = {
          pageCount: reached.pageCount,
          classification: reached.classification,
          groups: reached.groups,
        }
        break
      case 'records':
        pdf.records = { key: key! }
        break
      case 'file':
        pdf.files = {
          ...pdf.files,
          [reached.group]: { sha256: reached.sha256, byteLength: reached.byteLength },
        }
        break
      case 'registered': {
        pdf.registered = true
        pdf.state = 'registered'
        // The source's library import is owed from here (IR5), whatever comes of the records, so
        // a discard or a failure after the register still imports it.
        const items = owed([]).filter((item) => item === 'source')
        if (items.length) pdf.owed = items
        break
      }
      case 'recordsSaved': {
        pdf.recordsSaved = true
        pdf.state = 'done'
        const items = owed(reached.owed)
        if (items.length) pdf.owed = items
        else delete pdf.owed
        break
      }
    }
  })
}

/**
 * What a PDF owes once its records are saved: what `runIntake` handed on (index, alignment), the
 * scales and links that follow its drawings, and the source's library import when one is owed.
 */
export function owedAfterIntake(
  handed: readonly IntakeJournalOwed[],
  options: { source: boolean },
): IntakeJournalOwed[] {
  const items = new Set<IntakeJournalOwed>(handed)
  if (items.has('index')) {
    items.add('scales')
    items.add('links')
  }
  if (options.source) items.add('source')
  return INTAKE_JOURNAL_OWED.filter((item) => items.has(item))
}

/** Takes `item` off what PDF `at` owes, then removes the entry if that was the last. */
export async function settleOwed(
  writer: IntakeJournalWriter,
  at: number,
  item: IntakeJournalOwed,
): Promise<void> {
  if (writer.lost || !writer.entry.pdfs[at]?.owed?.includes(item)) return
  await writer
    .update((entry) => {
      const pdf = entry.pdfs[at]!
      const left = (pdf.owed ?? []).filter((each) => each !== item)
      if (left.length) pdf.owed = left
      else delete pdf.owed
    })
    .catch(() => {})
  await writer.close().catch(() => false)
}

/**
 * PDF `at` ended without being added: `failed` with its reason, or `cancelled`. A failure stops
 * the rest of the drop (IR11): the PDFs still queued are cancelled with it. Then the entry is
 * removed if nothing else is owed.
 */
export async function journalEnded(
  writer: IntakeJournalWriter,
  at: number,
  ended: { state: 'failed'; failure: string } | { state: 'cancelled' },
): Promise<void> {
  if (writer.lost) return
  await writer
    .update((entry) => {
      const pdf = entry.pdfs[at]!
      pdf.state = ended.state
      if (ended.state === 'failed') {
        pdf.failure = ended.failure
        for (const later of entry.pdfs.slice(at + 1))
          if (later.state === 'queued') later.state = 'cancelled'
      }
    })
    .catch(() => {})
  await writer.close().catch(() => false)
}

/**
 * The checkpoints PDF `pdf` of an entry reached, as `runIntake`'s `resume`, with its records read
 * back from their blob; null when it reached none. Rejects when its records are no longer stored:
 * a resume without them would import the markups again under new ids.
 */
export async function intakeResumeOf(
  storage: Pick<JournalStorage, 'getIntakeRecords'>,
  projectId: string,
  pdf: IntakeJournalPdfOf,
): Promise<IntakeResume | null> {
  if (!pdf.read && !pdf.records && !pdf.files && !pdf.registered && !pdf.recordsSaved) return null
  let records: VolumeRecords | undefined
  let volumeNamed = false
  if (pdf.records) {
    const blob = await storage.getIntakeRecords?.(projectId, pdf.records.key)
    if (!blob) throw new Error(`The imported markups of ${pdf.fileName} are no longer stored.`)
    ;({ records, volumeNamed } = await intakeRecordsOf(blob))
  }
  return {
    ...(pdf.read
      ? { read: { classification: pdf.read.classification, groups: pdf.read.groups } }
      : {}),
    ...(records ? { records } : {}),
    ...(volumeNamed ? { volumeNamed } : {}),
    ...(pdf.files ? { files: pdf.files } : {}),
    ...(pdf.registered ? { registered: true } : {}),
    ...(pdf.recordsSaved ? { recordsSaved: true } : {}),
  }
}
