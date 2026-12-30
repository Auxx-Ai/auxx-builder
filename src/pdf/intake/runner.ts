/**
 * Intake in the app: `runIntake` with the browser's and the desktop's parts, lent to the project's
 * drop and Import PDFs… through `src/platform/project-intake.ts` (the router lends it from the PDF
 * chunk, as the library import). Text is read in the `pdf.text-scan` job's workers (`scanPdfText`,
 * up to `JOBS.maxWorkers` at a time); sheet files and records go to the platform's `projectSheets`;
 * the drawing sheets then go to the background index queue (`projectSheetIndexQueue`), whose passes
 * run in the `pdf.index-passes` workers.
 *
 * **The source stored first** (`./source.ts`): `accept` stores every PDF of a drop before the first
 * intake starts. A run reserves the volume's library document id instead of importing it (step 1),
 * and once its register landed owes the library import of the stored source under that id
 * (`oweSourceImport`), one import at a time as after-work, also when the run fails after the
 * register; opening the source first waits for it.
 *
 * **Checkpointed** (`./journal.ts`): `accept` also writes the drop's intake journal entry, with the
 * dialog's choices, where the storage keeps one. A run named in it (`request.source.journal`) keeps
 * its checkpoints there, continues from those an earlier run reached (the entry read back from the
 * storage after a refresh), and takes off what it owed as each after-work item settles (index,
 * alignment, scales, links, the source's import); the entry is removed once every PDF of the drop
 * has ended and nothing is owed.
 *
 * **Resumed on open** (`./resume-on-open.ts`): `unfinished` lists a project's cut-off drops (too
 * old ones discarded), `resume` runs one of their PDFs on from its checkpoints with its stored
 * source (a PDF already `done` reruns only the after-work it still owes: scales, links, the
 * source's import), and `discard` is Cancel's: it waits for this page's runs of the drop to stop,
 * and runs a PDF whose register landed on to its saved records first. The panel's side is
 * `resumeProjectIntakes` (`src/ui/project-intake/intake-ui.tsx`). A drop's entry once removed lets
 * go of the sources of its PDFs the register does not name (IR9).
 *
 * **Links made by themselves** (per sheet since intake-work-order.md WO8, `./intake-links.ts`): the
 * links step runs on the added and revised drawings and on the sheets naming the added ones in
 * pieces, each sheet once its views and those of the sheets it names are in and its scale step ran;
 * a revised sheet also waits for its own alignment, an added one for none. In the open project
 * tab's store when there is one, else in a store made per piece; one Batch Link run across the
 * pieces. The summary's `links` resolves with what every piece wrote; the project's `autoLinks:
 * false` turns it off.
 *
 * **Scales** (`scalesAfterIntake`): the clear page scales and scale regions of the added and
 * revised drawings, written as their views entries arrive, one step per batch; each batch lets its
 * sheets' links go (`sheetGates`), and a batch and a links piece never write at once
 * (`serialWork`). The summary's `scales` counts the sheets given a scale, its own line whether or
 * not links are made.
 *
 * **What is in and what runs** (WO10, `./after-work-progress.ts`): the summary's `after` tells the
 * panel the scales set and waiting, the sheets linked and waiting, and the Compare's count.
 */
import { openPdf } from '../../integrations/pdf'
import type { AssetStore } from '../../persistence/asset-store'
import { browserDrawingIndexStore } from '../../persistence/drawing-index-store'
import type { ProjectSheetStorage } from '../../persistence/project-sheet-storage'
import { sharedSetEditor } from '../../persistence/set-editor'
import type { ProjectIntakeRunner } from '../../platform/project-intake'
import type { LibraryStore } from '../../platform/platform'
import { configureDrawingIndex, drawingIndexStore } from '../drawing-index/cache'
import { scanPdfText } from '../jobs'
import { importPdfIntoLibrary } from '../session/library-import'
import { oweSourceImport } from '../session/source-imports'
import { runIntake } from './intake'
import {
  acceptIntakeSources,
  projectPlace,
  reserveSourceDocument,
  sourceMemberRefusal,
} from './source'
import type { CloudDocuments } from '../../cloud/types'
import { PDF_INTAKE } from '../../config/pdf-policy'
import { noteRevisionAlignmentReceived } from '../revisions/alignment-progress'
import { watchRevisionAlignment } from '../revisions/alignment-row'
import { queueNeighbourWork } from '../revisions/job'
import { revisionAlignmentQueue } from '../revisions/runner'
import { projectSheetIndexQueue, queueItems } from './index-queue'
import { createDefaultIntakeOcrDeps } from '../ocr/intake-adapter'
import type { ProjectIntakeLinks } from '../../platform/project-intake'
import { readPdfDocument } from '../model/serialization'
import { headlessProjectStore, openProjectStore } from '../project/auto-links'
import { type IntakeLinksProgress, linksAfterIntake, serialWork, sheetGates } from './intake-links'
import { afterWorkProgress, earlierIssueOf } from './after-work-progress'
import type { IntakeOutcome } from './intake'
import { scalesAfterIntake } from './intake-scales'
import type { ProjectDocument } from '../../persistence/project-document'
import { classifyVolume, needsTextSample, samplePageIndices } from './volume'
import { sheetFileIndexed } from '../drawing-index/project-source'
import {
  discardIntakeJournal,
  releaseIntakeSources,
  unfinishedIntakes,
  unfinishedOf,
} from './resume-on-open'
import {
  type IntakeJournalOf,
  type IntakeJournalPdfOf,
  type IntakeJournalWriter,
  dropIssues,
  intakeJournalWriter,
  intakeResumeOf,
  journalCheckpoint,
  journalEnded,
  newIntakeJournal,
  owedAfterIntake,
  settleOwed,
} from './journal'

/** The entries intake's step 5 writes (`writeIntakeIndex`): the rest is the queue's. */
const INTAKE_PASSES = ['sheet', 'text', 'callouts'] as const

/** Today as ISO 8601 (`2026-10-22`), the default date of a drop's issue. */
const today = () => new Date().toISOString().slice(0, 10)

/**
 * The issue a volume came with, always one (IO4): the drop's id (one per drop, so its volumes are
 * one issue), else a new one; a blank name is "Issue N" at the register.
 */
const issueOf = (issue: Parameters<ProjectIntakeRunner>[0]['issue']) => ({
  id: issue?.id ?? `issue-${globalThis.crypto.randomUUID()}`,
  name: issue?.name.trim() ?? '',
  date: issue?.date ?? today(),
  ...(issue?.phase ? { phase: issue.phase } : {}),
  ...(issue?.place ? { place: issue.place } : {}),
})

const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError'

export interface ProjectIntakeRunnerDeps {
  library: LibraryStore
  assets: AssetStore
  projectSheets: ProjectSheetStorage
  /** The desktop app (`capabilities.userFiles`): no size limit. */
  desktop: boolean
  /**
   * The workspaces (absent: none signed in): a workspace project's volume, imported after the
   * register, is moved to the project's workspace, as a workspace project holds only its
   * workspace's documents.
   */
  cloudDocuments?: Pick<CloudDocuments, 'moveToOrganization'>
}

/** The app's intake of one received volume into project `projectId`'s sheets. */
export function createProjectIntakeRunner(deps: ProjectIntakeRunnerDeps): ProjectIntakeRunner {
  const editor = sharedSetEditor(deps.library)
  /** The drops' journal entries this page writes, by id. */
  const journals = new Map<string, IntakeJournalWriter>()
  /** This page's runs of each drop, by entry id: a discard waits for them to stop. */
  const running = new Map<string, Set<Promise<unknown>>>()
  /** A writer of `entry` that lets go of its unused sources once it is removed (IR9). */
  const writerOf = (entry: IntakeJournalOf) =>
    intakeJournalWriter(deps.projectSheets, entry, {
      closed: (ended) =>
        void releaseIntakeSources({ storage: deps.projectSheets, library: deps.library }, ended),
    })
  /** The writer of entry `id`: this page's, else the stored entry (a resume after a refresh). */
  const journalOf = async (projectId: string, id: string) => {
    const known = journals.get(id)
    if (known && !known.lost) return known
    const entries = await deps.projectSheets.intakeJournals?.(projectId).catch(() => [])
    const entry = entries?.find((each) => each.id === id)
    if (!entry) return null
    const writer = writerOf(entry as IntakeJournalOf)
    journals.set(id, writer)
    return writer
  }
  const inLibrary = async (documentId: string) => {
    const entry = (await deps.library.readLibrary().catch(() => null))?.documents[documentId]
    return !!entry && !entry.trashed
  }
  // Revised drawings are aligned in the background: its progress and result as a row of the card.
  watchRevisionAlignment()
  const ocrDeps = createDefaultIntakeOcrDeps()
  const queue = () =>
    projectSheetIndexQueue({
      storage: deps.projectSheets,
      openReader: (bytes) => openPdf(bytes),
      ocr: ocrDeps,
    })
  const alignmentQueue = () =>
    revisionAlignmentQueue({
      projectSheets: deps.projectSheets,
      readProject: (id) => editor.read(id),
      editProject: (id, label, change) => editor.edit(id, label, change),
    })
  const makeStore = (project: ProjectDocument) =>
    headlessProjectStore(project, {
      storage: deps.projectSheets,
      editProject: (id, label, change) => editor.edit(id, label, change),
    })
  /**
   * The links made by themselves after `outcome`, per sheet as each is ready (see the file
   * comment, `./intake-links.ts`): after that sheet's scale step (`scaled`), a revised sheet after
   * its own alignment.
   */
  const links = async (
    projectId: string,
    outcome: IntakeOutcome,
    after: {
      scaled: (sheetId: string) => Promise<unknown>
      exclusive: <T>(work: () => Promise<T>) => Promise<T>
      onProgress: (progress: IntakeLinksProgress) => void
    },
    signal?: AbortSignal,
  ): Promise<ProjectIntakeLinks | null> => {
    const result = await linksAfterIntake(
      {
        readProject: (id) => editor.read(id),
        openStore: openProjectStore,
        makeStore,
        document: async (id) => {
          const read = readPdfDocument(await deps.library.readPdf(id))
          return read.status === 'ok' ? read.document : null
        },
        settled: (shas) => queue().settled(shas),
        aligned: (shas) => alignmentQueue().settled(shas),
        ...after,
        ...(signal ? { signal } : {}),
      },
      projectId,
      outcome,
    )
    return result ? { linked: result.added + result.updated, choose: result.choose } : null
  }
  /**
   * The source member's library import: the stored source read again, made the library document
   * `documentId` that the register names.
   */
  const importSource = async (
    projectId: string,
    sha256: string,
    fileName: string,
    documentId: string,
  ) => {
    const blob = await deps.projectSheets.getIntakeSource?.(projectId, sha256)
    if (!blob) throw new Error(`${fileName} is no longer stored.`)
    await importPdfIntoLibrary(
      { library: deps.library, assets: deps.assets },
      fileName,
      new Uint8Array(await blob.arrayBuffer()),
      { documentId },
    )
    // A workspace project's source joins its workspace. Not moved (offline, a refusal): it stays
    // on this device, where the project's Fix… offers the move.
    const { orgId } = await projectPlace(deps.library, projectId)
    if (orgId && deps.cloudDocuments)
      await deps.cloudDocuments
        .moveToOrganization({ id: documentId, kind: 'pdf' }, orgId)
        .catch(() => {})
  }
  const runOnce = async (request: Parameters<ProjectIntakeRunner>[0]) => {
    // The index entries intake writes need the derived store (configured by the PDF app's readers;
    // not yet when the drop comes from Home in another app).
    if (!drawingIndexStore()) configureDrawingIndex(browserDrawingIndexStore())
    // The source stored before the intake (D3): by `accept`, else here; null where the storage
    // takes no sources, and the volume is copied into the library in step 1 as before.
    const sha256 =
      request.source?.sha256 ??
      (deps.projectSheets.putIntakeSource
        ? await deps.projectSheets.putIntakeSource(
            request.projectId,
            new Blob([request.bytes as BlobPart], { type: 'application/pdf' }),
          )
        : null)
    let reserved: { documentId: string; inLibrary: boolean } | null = null
    // The drop's journal entry: this PDF's checkpoints, and those it reached before.
    const ref = request.source?.journal
    const journal = ref ? await journalOf(request.projectId, ref.id) : null
    const at = ref?.pdf ?? 0
    const pdf = journal?.entry.pdfs[at] ?? null
    const ownSource = () => !!reserved && !reserved.inLibrary && sha256 !== null
    // The register names the volume (its checkpoint, or reached before): the import is owed.
    let registered = !!pdf?.registered
    let owing: Promise<void> | null = null
    /** The register names the volume: its library import is owed now, as after-work (IR5). */
    const oweSource = () => {
      const volume = reserved as { documentId: string; inLibrary: boolean } | null
      if (owing || !registered || !volume || volume.inLibrary || sha256 === null) return owing
      const { documentId } = volume
      owing = oweSourceImport(documentId, () =>
        importSource(request.projectId, sha256, request.fileName, documentId),
      ).then(async () => {
        // A failed import stays owed, for the next open.
        if (journal && (await inLibrary(documentId))) await settleOwed(journal, at, 'source')
      })
      return owing
    }
    // A PDF whose records were saved before: only what it still owes runs again.
    const owedBefore = pdf?.recordsSaved ? [...(pdf.owed ?? [])] : null
    const owes = (item: NonNullable<IntakeJournalPdfOf['owed']>[number]) =>
      !owedBefore || owedBefore.includes(item)
    let outcome: IntakeOutcome
    try {
      const resume = pdf ? await intakeResumeOf(deps.projectSheets, request.projectId, pdf) : null
      if (journal && pdf?.state === 'queued')
        await journal.update((entry) => {
          entry.pdfs[at]!.state = 'running'
        })
      const kind = pdf ? pdf.kind : request.kind
      const issue = pdf ? pdf.issue : issueOf(request.issue)
      // PF7: the bound folder file, from the journal when there is one (a resume).
      const origin = pdf ? pdf.origin : request.origin
      outcome = await runIntake(
        {
          storage: deps.projectSheets,
          ocr: ocrDeps,
          readText: async (bytes, pageIndices, signal) =>
            (await scanPdfText(bytes, pageIndices, signal ? { signal } : {})).pages,
          // Step 1 reserves the volume's library document; its import comes after the register.
          // A source the project's register would refuse fails here, before the split and the
          // index, not at the register.
          importVolume: async (fileName, bytes) => {
            const volume =
              sha256 === null
                ? // The import may hand its bytes to pdf.js's worker: a copy, so the split keeps its own.
                  await importPdfIntoLibrary(
                    { library: deps.library, assets: deps.assets },
                    fileName,
                    bytes.slice(),
                  )
                : (reserved = await reserveSourceDocument(
                    deps.library,
                    sha256,
                    await projectPlace(deps.library, request.projectId),
                  ))
            const refusal = await sourceMemberRefusal(
              deps.library,
              request.projectId,
              volume.documentId,
            )
            if (refusal) throw new Error(refusal)
            return volume
          },
          readProject: (projectId) => editor.read(projectId),
          editProject: (projectId, label, change) => editor.edit(projectId, label, change),
          putAsset: async (asset) => {
            await deps.assets.put(asset.bytes, asset.mediaType)
          },
          // Sheets first: the linework passes and the pictures run in the queue once the register
          // names the sheets (intake's job), at intake's concurrency until the queue is idle again
          // (SF3). The sizes keep large files from running side by side (`bytesInFlight`).
          enqueueIndex: (projectId, sha256s, bytes) => {
            const sheets = queue()
            sheets.enqueue(queueItems(projectId, sha256s, bytes))
            sheets.setConcurrency(PDF_INTAKE.concurrency)
            void sheets.idle().then(() => sheets.setConcurrency())
          },
          alignRevisions: (projectId, sha256s, received) => {
            alignmentQueue().enqueue(queueItems(projectId, sha256s))
            // The bulletin's split in the queue's result: what intake counted beside it.
            noteRevisionAlignmentReceived({ ...received, revisions: sha256s.length })
          },
          // The open tab takes the imported records, else its next save meets them as a conflict.
          recordsSaved: async (projectId, sheetIds) => {
            await openProjectStore(projectId)?.followStored(sheetIds)
          },
          // Revisions placed before a current one (issue order D4): their sheets' neighbour work.
          realignNeighbours: (projectId, changes) =>
            queueNeighbourWork(alignmentQueue(), projectId, changes),
          desktop: deps.desktop,
          checkpoint: async (reached) => {
            if (reached.step === 'registered') registered = true
            if (journal)
              await journalCheckpoint(journal, deps.projectSheets, at, reached, (handed) =>
                owedAfterIntake(handed, { source: ownSource() }).filter(owes),
              )
          },
          ...(journal
            ? {
                // Step 5 writes the cheap entries only: a file that has them is not read again; the
                // queue answers for the rest.
                indexed: async (sha256) => {
                  const store = drawingIndexStore()
                  return !!store && sheetFileIndexed(store, sha256, 0, INTAKE_PASSES)
                },
              }
            : {}),
        },
        {
          projectId: request.projectId,
          fileName: request.fileName,
          bytes: request.bytes,
          ...(kind ? { kind } : {}),
          ...(issue ? { issue } : {}),
          ...(origin ? { origin: { ...origin, ...(sha256 ? { sha256 } : {}) } } : {}),
          ...(request.signal ? { signal: request.signal } : {}),
          ...(request.onProgress ? { onProgress: request.onProgress } : {}),
          ...(resume ? { resume } : {}),
        },
      )
    } catch (error) {
      // Failed after the register (the records step): the register names the source all the same.
      void oweSource()
      // Not added: kept as failed or cancelled; a failure cancels the PDFs after it (IR11).
      if (journal && !journal.lost)
        await journalEnded(
          journal,
          at,
          isAbort(error) && request.signal?.aborted
            ? { state: 'cancelled' }
            : {
                state: 'failed',
                failure:
                  error instanceof Error && error.message
                    ? error.message
                    : `${request.fileName} could not be added as sheets.`,
              },
        )
      throw error
    }
    registered = true
    const after: Promise<unknown>[] = []
    const source = oweSource()
    if (source) after.push(source)
    // Scales and links stop at a cancel; a cancelled run (a discard's finish) runs none.
    const { signal } = request
    const scaling = owes('scales') && !signal?.aborted
    const linking = owes('links') && !signal?.aborted
    // What the scales and links have done and what they wait for (WO10), for the panel's lines.
    const progress = afterWorkProgress()
    // The scales and the links never write at the same time; a sheet's links follow its scale step:
    // each batch opens its sheets' gates, the scales' end opens the rest.
    const exclusive = serialWork()
    const scaleSteps = sheetGates()
    // Scales set at intake: written as the sheets' views are read (`intake-scales.ts`).
    const scales = scaling
      ? scalesAfterIntake(
          {
            readProject: (id) => editor.read(id),
            openStore: openProjectStore,
            makeStore,
            settled: (shas) => queue().settled(shas),
            aligned: (shas) => alignmentQueue().settled(shas),
            onSheetsDone: scaleSteps.open,
            exclusive,
            onProgress: (scaled) => progress.set({ scales: scaled }),
            ...(signal ? { signal } : {}),
          },
          request.projectId,
          outcome,
        )
          .catch(() => 0)
          .finally(scaleSteps.openAll)
      : (scaleSteps.openAll(), Promise.resolve(0))
    const linked = linking
      ? links(
          request.projectId,
          outcome,
          {
            scaled: scaleSteps.wait,
            exclusive,
            onProgress: (linking) => progress.set({ links: linking }),
          },
          signal,
        ).catch(() => null)
      : Promise.resolve(null)
    const changed = (action?: 'revised') =>
      outcome.files.flatMap((file) =>
        file.kind === 'drawing' &&
        file.result &&
        file.result.action !== 'unchanged' &&
        (!action || file.result.action === action)
          ? [file.sha256]
          : [],
      )
    // The background index of the sheets just added, for the panel's line.
    const drawings = changed()
    const sheets = queue()
    const index = drawings.length
      ? {
          total: drawings.length,
          done: () =>
            drawings.filter((sha256) => {
              const state = sheets.stateOf(sha256)
              return state === null || state === 'failed'
            }).length,
          watch: (listener: () => void) => sheets.subscribe(() => listener()),
          settled: sheets.settled(drawings),
        }
      : null
    // The revised sheets' Compare, for its line (WO10): "Comparing with 80CD: 33 of 161".
    const revisedShas = changed('revised')
    let comparing: Promise<unknown> = Promise.resolve()
    if (revisedShas.length) {
      const aligning = alignmentQueue()
      const compared = () =>
        revisedShas.filter((sha256) => {
          const state = aligning.stateOf(sha256)
          return state === null || state === 'failed'
        }).length
      let earlier: string | null = null
      const note = () =>
        progress.set({ compare: { done: compared(), total: revisedShas.length, with: earlier } })
      note()
      const unwatch = aligning.subscribe(note)
      void editor
        .read(request.projectId)
        .then((project) => {
          earlier = earlierIssueOf(project, outcome)
          note()
        })
        .catch(() => {})
      comparing = aligning.settled(revisedShas).then(() => {
        note()
        unwatch()
      })
    }
    if (journal) {
      // Each owed item taken off the journal as it settles (D4).
      after.push(
        queue()
          .settled(changed())
          .then(() => settleOwed(journal, at, 'index')),
        alignmentQueue()
          .settled(changed('revised'))
          .then(() => settleOwed(journal, at, 'align')),
      )
      void scales.then(() => settleOwed(journal, at, 'scales'))
      void linked.then(() => settleOwed(journal, at, 'links'))
      void journal.close().catch(() => false)
    }
    return {
      volumeDocumentId: outcome.volumeDocumentId,
      kind: outcome.classification.kind,
      files: outcome.files.length,
      sheets: outcome.sheets,
      ...(outcome.createdIssueId ? { createdIssueId: outcome.createdIssueId } : {}),
      ...(linking ? { links: linked } : {}),
      ...(scaling ? { scales } : {}),
      ...(index ? { index } : {}),
      ...(scaling || linking || revisedShas.length
        ? {
            after: {
              snapshot: progress.snapshot,
              watch: progress.watch,
              settled: Promise.allSettled([scales, linked, comparing]),
            },
          }
        : {}),
      ...(after.length ? { afterWork: Promise.allSettled(after) } : {}),
    }
  }
  const run = (request: Parameters<ProjectIntakeRunner>[0]) => {
    const done = runOnce(request)
    const id = request.source?.journal?.id
    if (id) {
      const runs = running.get(id) ?? new Set()
      running.set(id, runs)
      runs.add(done)
      void done
        .catch(() => {})
        .finally(() => {
          runs.delete(done)
          if (!runs.size) running.delete(id)
        })
    }
    return done
  }
  /** Starts the library import a registered PDF of a discarded drop still owes (IR9). */
  const importOwed = (projectId: string, pdf: IntakeJournalPdfOf) =>
    void projectPlace(deps.library, projectId)
      .then((place) => reserveSourceDocument(deps.library, pdf.sourceSha256, place))
      .then(
        ({ documentId, inLibrary: held }) =>
          held
            ? undefined
            : oweSourceImport(documentId, () =>
                importSource(projectId, pdf.sourceSha256, pdf.fileName, documentId),
              ),
        () => undefined,
      )
  /**
   * A discard's run of PDF `at` on to its end (`resume-on-open.ts`): cancelled from the start, so
   * only a register that landed goes on (its records saved, its source's import owed). Whether the
   * register names it after.
   */
  const finish = async (projectId: string, entry: IntakeJournalOf, at: number) => {
    const stopped = new AbortController()
    stopped.abort()
    await resumeAt(projectId, entry.id, at, { signal: stopped.signal }, true).catch(() => null)
    return !!journals.get(entry.id)?.entry.pdfs[at]?.registered
  }
  const discardDeps = (projectId: string) => ({
    storage: deps.projectSheets,
    library: deps.library,
    importSource: (pdf: IntakeJournalPdfOf) => importOwed(projectId, pdf),
    finish: (entry: IntakeJournalOf, at: number) => finish(projectId, entry, at),
  })
  // A project's cut-off drops when it opens, too old ones discarded (IR10).
  const unfinished: ProjectIntakeRunner['unfinished'] = async (projectId, options = {}) => {
    const found = await unfinishedIntakes(discardDeps(projectId), projectId, new Date(), options)
    return {
      unfinished: found.unfinished.map(unfinishedOf),
      expired: found.expired.map(unfinishedOf),
    }
  }
  // One PDF of a cut-off drop run on from its checkpoints (D4): the source read back only when
  // its register has not landed (after it, every step reads the project and the journal), and
  // not for a discard's finish, which goes on only when it did.
  const resumeAt = async (
    projectId: string,
    id: string,
    at: number,
    options: Parameters<NonNullable<ProjectIntakeRunner['resume']>>[3] = {},
    landedOnly = false,
  ) => {
    const journal = await journalOf(projectId, id)
    const pdf = journal?.entry.pdfs[at]
    if (!journal || !pdf) throw new DOMException('The intake was discarded.', 'AbortError')
    let bytes = new Uint8Array(0)
    if (!pdf.registered && !landedOnly) {
      const blob = await deps.projectSheets.getIntakeSource?.(projectId, pdf.sourceSha256)
      if (!blob) {
        const failure = `${pdf.fileName} is no longer stored on this device.`
        await journalEnded(journal, at, { state: 'failed', failure })
        throw new Error(failure)
      }
      bytes = new Uint8Array(await blob.arrayBuffer())
    }
    return run({
      projectId,
      fileName: pdf.fileName,
      bytes,
      source: { sha256: pdf.sourceSha256, journal: { id, pdf: at } },
      ...(options.signal ? { signal: options.signal } : {}),
      ...(options.onProgress ? { onProgress: options.onProgress } : {}),
    })
  }
  const resume: ProjectIntakeRunner['resume'] = (projectId, id, at, options) =>
    resumeAt(projectId, id, at, options)
  // Cancel of a resumed drop (IR9), once this page's runs of it stopped (their cancel is the
  // caller's): the page's newer copy of the entry when it has one.
  const discard: ProjectIntakeRunner['discard'] = async (projectId, id) => {
    await Promise.allSettled(running.get(id) ?? [])
    const known = journals.get(id)
    const stored = (await deps.projectSheets.intakeJournals?.(projectId).catch(() => []))?.find(
      (each) => each.id === id,
    ) as IntakeJournalOf | undefined
    const entry = known?.entry ?? stored
    if (entry) await discardIntakeJournal(discardDeps(projectId), entry)
  }
  // What intake would take the volume for (`PS-8`'s dialog default): the page sizes from pdf.js,
  // then a text sample in the text-scan workers only for document-sized pages, as `runIntake`.
  const detect = async (bytes: Uint8Array, signal?: AbortSignal) => {
    const reader = await openPdf(bytes.slice())
    try {
      const pages = await reader.pages()
      const sizes = pages.map((page) => ({ widthMm: page.widthMm, heightMm: page.heightMm }))
      const sample = needsTextSample(sizes)
        ? (
            await scanPdfText(
              bytes.slice(),
              samplePageIndices(sizes.length),
              signal ? { signal } : {},
            )
          ).pages
        : null
      return classifyVolume(sizes, sample).kind
    } finally {
      reader.close()
    }
  }
  // Every PDF of a drop stored before the first intake (D3), where the storage takes sources. With
  // the drop's journal entry, written first as revision 1.
  const accept: ProjectIntakeRunner['accept'] = async (projectId, pdfs) => {
    const accepted = await acceptIntakeSources(deps.projectSheets, projectId, pdfs)
    if (!accepted.ok || !deps.projectSheets.putIntakeJournal) return accepted
    // The drop's issue as the register will name it (issue order, D10): a resume joins it.
    const blank = pdfs.some((pdf) => !pdf.issue?.name.trim())
    const issues = dropIssues(pdfs, blank ? await editor.read(projectId).catch(() => null) : null, {
      newId: () => `issue-${globalThis.crypto.randomUUID()}`,
      today: today(),
    })
    const writer = writerOf(
      newIntakeJournal(
        projectId,
        pdfs.map((pdf, i) => {
          const issue = issues[i]
          return {
            fileName: pdf.fileName,
            sourceSha256: accepted.sources[i]!.sha256,
            byteLength: accepted.sources[i]!.byteLength,
            ...(pdf.kind ? { kind: pdf.kind } : {}),
            ...(issue ? { issue } : {}),
            ...(pdf.origin ? { origin: pdf.origin } : {}),
          }
        }),
      ),
    )
    // A journal that cannot be written leaves the drop without resume, as where none is kept.
    const written = await writer
      .update(() => {})
      .then(
        () => true,
        () => false,
      )
    if (!written) return accepted
    journals.set(writer.entry.id, writer)
    return { ...accepted, journal: writer.entry.id }
  }
  const journaled = !!deps.projectSheets.intakeJournals && !!deps.projectSheets.putIntakeJournal
  return Object.assign(run, {
    detect,
    ...(deps.projectSheets.putIntakeSource && deps.projectSheets.intakeRoom ? { accept } : {}),
    ...(journaled ? { unfinished, resume, discard } : {}),
  })
}
