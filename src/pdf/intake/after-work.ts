/**
 * The after-work of intake worked out from what is saved: on every project open, whether or not an
 * intake was cut off, the background work intake hands on is queued again from the register and the
 * drawing index instead of from memory, so a refresh, a crash or a quit after the register step
 * loses none of it. This also repairs projects left incomplete before (sheets never indexed,
 * revisions never aligned).
 *
 * - **Index:** the register's current drawing sheet files missing any of `QUEUED_PASSES`
 *   (`sheetFileIndexed`) go to the background index queue, lowest priority (`background`); the
 *   tab's scroll raises the ones in view, as after an intake.
 * - **Alignment:** later revisions of drawing sheets with no alignment record yet (`pending` in
 *   `revisions/chain.ts`) at the end of their sheet's chain go to the revision alignment queue,
 *   which aligns them as intake's `alignRevisions` would have (a snapshot of the revision each
 *   supersedes).
 * - **Re-alignment in the middle of a chain** (issue order, D4, IO13, IO14): an intake placed
 *   before a sheet's current revision, a Move, a Delete or their Undo leave revisions whose
 *   revision before is now another one. Cut off before its neighbour work ran, the register shows
 *   it as a revision without a record before an aligned one (a history revision), a record from
 *   another revision than the one before it (the revision after; replaced, even `confirmed`, as
 *   IO14 says), or a first revision with a record (it loses it). Each such sheet goes to the same
 *   queue as one neighbour item (`queueNeighbourWork`), which takes no snapshot: no current
 *   revision was superseded.
 * - **A project followed from the cloud**: before anything is indexed here, the indexes the cloud
 *   holds are read back (`readBackIndexes`), older revisions' files included, so a second device
 *   does not index 10,000 sheets again and Revision links knows them. Alignments do not wait for
 *   that.
 * - **Scales and links** cannot be worked out (a sheet with no scale may have none): they come from
 *   the intake journal's `owed`, not from here.
 *
 * Both queues run an item once per page session and skip what is current, so calling this again
 * (another tab of the same project, the auto-resume of `IR-9` once its register step lands) only
 * queues what is still owed. Pure but for the deps: the app passes its queues and the index store.
 */
import type { DrawingIndexStore } from '../../persistence/drawing-index-store'
import type { ProjectDocument } from '../../persistence/project-document'
import { type ProjectSheet, registerAssetIds } from '../../persistence/project-register'
import { projectIndexSheets, sheetFileIndexed } from '../drawing-index/project-source'
import type { SheetIndexQueue } from '../drawing-index/sheet-queue'
import type { NeighbourChange, RevisionRef } from '../project/neighbour-changes'
import { queueNeighbourWork } from '../revisions/job'
import { QUEUED_PASSES, queueItems } from './index-queue'

/** Adjustable policy of the after-work check. */
export const INTAKE_AFTER_WORK = Object.freeze({
  /** Sheet files whose index entries are read at the same time (one store read each). */
  checkBatch: 32,
})

export interface IntakeAfterWorkDeps {
  /** The drawing index's store (`drawingIndexStore()`); null: the index is not checked. */
  indexStore: Pick<DrawingIndexStore, 'entries'> | null
  /** The background index queue (`projectSheetIndexQueue`). */
  indexQueue: Pick<SheetIndexQueue, 'enqueue'>
  /** The revision alignment queue (`revisionAlignmentQueue`). */
  alignmentQueue: Pick<SheetIndexQueue, 'enqueue'>
  /**
   * Of these sheet files, those not on this device (`missingSheetFiles`). They are left out: a
   * project followed from the cloud downloads a sheet when it is shown, not all of it because its
   * index or alignment is owed. Absent: every one is taken as here.
   */
  missingFiles?(sha256s: readonly string[]): Promise<string[]>
  /**
   * Reads back the drawing indexes the cloud holds of the files `wanted` names (asked only for a
   * project with a link); how many files were written. Absent: this project's are made here.
   */
  readBackIndexes?(wanted: () => Promise<readonly string[]>): Promise<number>
  /** Stops the check (the tab closed); nothing more is queued. */
  signal?: AbortSignal
}

/** What was queued: sheet files by SHA-256, neighbour work by sheet id. */
export interface IntakeAfterWorkQueued {
  index: string[]
  align: string[]
  neighbours: string[]
}

/**
 * Whether revision `at` of `sheet` lies before an aligned revision: a revision without a record
 * there is one placed into the history (issue order), not the end of a chain cut off.
 */
const beforeAligned = (sheet: Pick<ProjectSheet, 'revisions'>, at: number) =>
  sheet.revisions.slice(at + 1).some((revision) => !!revision.alignment)

/**
 * The sheet files of later drawing revisions with no alignment record at the end of their sheet's
 * chain (see the file comment), in register order: what the alignment queue takes.
 */
export function pendingAlignmentFiles(project: Pick<ProjectDocument, 'sheets'>): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const sheet of project.sheets ?? []) {
    if (sheet.kind === 'spec') continue
    for (let at = 1; at < sheet.revisions.length; at++) {
      const revision = sheet.revisions[at]
      if (revision.alignment || !revision.sha256 || !sheet.revisions[at - 1].sha256) continue
      if (beforeAligned(sheet, at)) continue
      if (seen.has(revision.sha256)) continue
      seen.add(revision.sha256)
      out.push(revision.sha256)
    }
  }
  return out
}

/**
 * The neighbour work the register still shows owed (see the file comment), one change per drawing
 * sheet, in register order: each revision whose record does not match its place (none before an
 * aligned one, from another revision than the one before it, or on the first revision), on the
 * revision now before it. Its old revision before is not known any more (null).
 */
export function pendingNeighbourWork(project: Pick<ProjectDocument, 'sheets'>): NeighbourChange[] {
  const changes: NeighbourChange[] = []
  for (const sheet of project.sheets ?? []) {
    if (sheet.kind === 'spec') continue
    const ref = (at: number): RevisionRef => ({
      documentId: sheet.revisions[at]!.documentId,
      pageId: sheet.revisions[at]!.pageId,
    })
    const revisions: NeighbourChange['revisions'] = []
    sheet.revisions.forEach((revision, at) => {
      const before = at ? sheet.revisions[at - 1]! : null
      const owed = revision.alignment
        ? revision.alignment.fromRevision !== before?.pageId
        : !!before && !!revision.sha256 && !!before.sha256 && beforeAligned(sheet, at)
      if (owed)
        revisions.push({
          revision: ref(at),
          oldBefore: null,
          newBefore: at ? ref(at - 1) : null,
          added: false,
        })
    })
    if (revisions.length) changes.push({ sheetId: sheet.id, revisions, current: false })
  }
  return changes
}

/**
 * The neighbour work this page queued already, per queue (`queueIntakeAfterWork` runs again for
 * another tab and the auto-resume): each sheet's revision on its revision before.
 */
const queuedNeighbours = new WeakMap<object, Set<string>>()

/**
 * The register's current drawing sheet files missing any queued pass in `store`, in register
 * order: what the background index queue takes.
 */
export async function unindexedSheetFiles(
  store: Pick<DrawingIndexStore, 'entries'>,
  project: Pick<ProjectDocument, 'sheets'>,
  signal?: AbortSignal,
): Promise<string[]> {
  const files = new Map<string, number>()
  for (const sheet of projectIndexSheets(project))
    if (!files.has(sheet.sha256)) files.set(sheet.sha256, sheet.sourceIndex)
  const list = [...files]
  const out: string[] = []
  for (let from = 0; from < list.length; from += INTAKE_AFTER_WORK.checkBatch) {
    signal?.throwIfAborted()
    const batch = list.slice(from, from + INTAKE_AFTER_WORK.checkBatch)
    const indexed = await Promise.all(
      batch.map(([sha256, sourceIndex]) =>
        sheetFileIndexed(store, sha256, sourceIndex, QUEUED_PASSES),
      ),
    )
    batch.forEach(([sha256], i) => {
      if (!indexed[i]) out.push(sha256)
    })
  }
  return out
}

/** Of `sha256s`, the files with no complete entry at all in `store`. */
export async function filesWithNoIndex(
  store: Pick<DrawingIndexStore, 'entries'>,
  sha256s: readonly string[],
  signal?: AbortSignal,
): Promise<string[]> {
  const out: string[] = []
  for (let from = 0; from < sha256s.length; from += INTAKE_AFTER_WORK.checkBatch) {
    signal?.throwIfAborted()
    const batch = sha256s.slice(from, from + INTAKE_AFTER_WORK.checkBatch)
    const entries = await Promise.all(batch.map((sha256) => store.entries(sha256)))
    batch.forEach((sha256, i) => {
      if (!entries[i]!.some((meta) => meta.complete)) out.push(sha256)
    })
  }
  return out
}

/**
 * Queues project `project`'s index and alignment after-work worked out from its register and the
 * drawing index (see the file comment); resolves with what it queued. Rejects only on `signal`.
 */
export async function queueIntakeAfterWork(
  deps: IntakeAfterWorkDeps,
  project: Pick<ProjectDocument, 'documentId' | 'sheets'>,
): Promise<IntakeAfterWorkQueued> {
  const projectId = project.documentId
  const owedAlign = pendingAlignmentFiles(project)
  const owedIndex = deps.indexStore
    ? await unindexedSheetFiles(deps.indexStore, project, deps.signal)
    : []
  const owedFiles = registerAssetIds(project.sheets)
  const missing = new Set(
    deps.missingFiles && owedFiles.length ? await deps.missingFiles(owedFiles) : [],
  )
  const align = owedAlign.filter((sha256) => !missing.has(sha256))
  const sheetsHere = (sheetId: string) =>
    !project.sheets
      ?.find((sheet) => sheet.id === sheetId)
      ?.revisions.some((revision) => revision.sha256 && missing.has(revision.sha256))
  deps.signal?.throwIfAborted()
  // Neighbour items are new keys each time: the ones this page queued already are left out.
  let queued = queuedNeighbours.get(deps.alignmentQueue)
  if (!queued) queuedNeighbours.set(deps.alignmentQueue, (queued = new Set()))
  const neighbours = pendingNeighbourWork(project).flatMap((change) => {
    if (!sheetsHere(change.sheetId)) return []
    const keys = change.revisions.map(
      (each) =>
        `${projectId}\u0000${change.sheetId}\u0000${each.revision.pageId}\u0000${each.newBefore?.pageId ?? ''}`,
    )
    if (keys.every((key) => queued.has(key))) return []
    for (const key of keys) queued.add(key)
    return [change]
  })
  if (align.length) deps.alignmentQueue.enqueue(queueItems(projectId, align))
  queueNeighbourWork(deps.alignmentQueue, projectId, neighbours)
  // What the cloud has indexed is read back first: what is left is this device's to index.
  let owedNow = owedIndex
  if (deps.indexStore && deps.readBackIndexes) {
    const store = deps.indexStore
    const written = await deps.readBackIndexes(async () => [
      ...new Set([...owedIndex, ...(await filesWithNoIndex(store, owedFiles, deps.signal))]),
    ])
    deps.signal?.throwIfAborted()
    if (written > 0) owedNow = await unindexedSheetFiles(store, project, deps.signal)
  }
  const index = owedNow.filter((sha256) => !missing.has(sha256))
  if (index.length) deps.indexQueue.enqueue(queueItems(projectId, index), 'background')
  return { index, align, neighbours: neighbours.map((change) => change.sheetId) }
}
