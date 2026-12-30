/**
 * Intake of a received volume into project sheets. One volume at a time:
 *
 * 1. **Kept as the source** (SH4, SH5): the volume's library document (`importVolume`) joins the
 *    project as a hidden `source` member, opened read-only in the PDF app, never shown in the
 *    project workspace. In the app the source is stored before the intake and this step only
 *    reserves the document's id; the library import runs after the register (`./source.ts`), so
 *    step 2's parse holds the one copy of the volume.
 * 2. **Read:** page sizes from the loaded volume (pdf-lib, `loadSplitSource`); drawings or a spec
 *    book (`classifyVolume`, overridable); a spec book's text, for its sections.
 * 3. **Annotations to records:** imported as the PDF import does and taken off the volume's pages
 *    before the split (`importVolumeRecords`), so each sheet file is the drawing without them; or
 *    the caller's records (`IntakeInput.records`, Add to project).
 * 4. **Split, streaming:** one file per drawing page or per spec section (`splitPdfFiles`), handed
 *    out one at a time; each is hashed and stored (`putSheetFile`) and a drawing's text read
 *    (`readText`), at most `concurrency` files in flight, so memory stays the loaded volume plus a
 *    few files. Sheet files are never library entries: no library index rewrite per file.
 * 5. **The sheet pass per volume** over the drawings' text (`readVolumeSheets`), then the cheap
 *    index entries of each file (`writeIntakeIndex`: sheet, text, callouts, tags). In the app that
 *    is all: the linework passes and the pictures run in the background queue after the register,
 *    so the sheets appear seconds after the split; with `deps.indexSheetFile` they run here, before
 *    the register, as before.
 * 6. **The register**, only once every file is stored (`applyIntake`: files before the register
 *    names them, so the release scan can never see a revision whose file is missing). Every new
 *    revision names the volume's issue (issue order, IO4): without one named, a new issue "Issue N"
 *    (`defaultIssueName`). With an issue named, the bulletin's narrative (`readNarrative`: pages
 *    that are not sheets or are titled as a narrative, their lines naming register sheets) goes on
 *    the issue. In the same project step, the setup the imported markups name (layers, statuses,
 *    custom columns, placeholder conditions; imported over the project's setup, `readProject`)
 *    joins the project's (`mergeImportedSetup`), so the records saved next read back clean.
 * 7. **Records** of the sheets that hold imported annotations (`saveRecords`), then the files go to
 *    the background index queue (`enqueueIndex`), which reads what step 5 did not. In the same
 *    write, a drawing received again whose sheet entry reads the same scale as its earlier
 *    revision's on the same paper takes that revision's page scale (`./carry-scales.ts`; never over
 *    one on the new page), marked `scaleCarried` once saved: the earliest place after the register,
 *    since page scales are the sheet's records, not the project document's. A different reading
 *    goes to `scalesAfterIntake` (OQ2).
 * 8. **Revisions** (a bulletin): each drawing that revised a register sheet goes to the background
 *    alignment queue (`alignRevisions`): aligned onto the revision before it, its markups follow, a
 *    snapshot is kept with the superseded revision. A drawing placed before its sheet's current
 *    revision (the issue's `place`, issue order D3, IO13: `history`) is not queued as one: its
 *    sheet's neighbour changes are (`realignNeighbours`, D4): it and the revision after it are
 *    aligned onto their new revisions before and their Compare recomputed.
 *
 * The web refuses a volume above `PDF_VOLUME_SPLIT.maxSourceBytes` (VS13); the desktop app has no
 * limit. Cancelling (`signal`) between steps leaves files stored but named by no revision: the
 * asset store's grace period keeps them, then the release scan takes them.
 *
 * Each step's checkpoint is handed to the caller, and a run given them back continues from the last
 * one (`runIntake`, `./resume.ts`).
 */
import * as PdfLib from 'pdf-lib'
import { PDF_INTAKE } from '../../config/pdf-policy'
import { pageFrameOf } from '../../integrations/pdf/annotations'
import { normalizeRotation, pageSizeMm } from '../../integrations/pdf/page-geometry'
import type { DrawingPhase } from '../../guides/phase'
import type { ProjectDocument } from '../../persistence/project-document'
import type { SetStepOptions } from '../../persistence/set-editor'
import type {
  ProjectSheetStorage,
  SheetRecords,
  SheetRecordsWrite,
} from '../../persistence/project-sheet-storage'
import { sha256Hex } from '../import'
import type { PdfImportAsset } from '../import'
import {
  applyIntake,
  type IntakeSheetFile,
  type IntakeSheetResult,
} from '../project/intake-register'
import type { IssuePlace } from '../project/issue-place'
import { recordIntakeSource } from '../project/intake-sources'
import type { NeighbourChange } from '../project/neighbour-changes'
import {
  canSplitOnWeb,
  loadSplitSource,
  splitPdfFiles,
  type SplitSource,
  VOLUME_SPLIT_WEB_SIZE_REASON,
  type VolumeSplitFileGroup,
} from '../volume-split/write'
import { readSheetRecords } from '../store/project-content'
import { mergeImportedSetup, projectSetupFromProject } from '../store/project-setup'
import { fileSheetIndex, writeIntakeIndex } from './index-at-intake'
import type { PdfTextRun } from '../../integrations/pdf'
import type { SheetIndex, SheetRead } from '../drawing/title-block'
import type { PdfCalibration } from '../model/calibration'
import type { PdfDocument } from '../model/document'
import { importedAnnotationRefs, removeImportedAnnotations } from '../import/drawing-copy'
import { type CarryPaper, carriedPageScale, carryPairs, readSheetEntry } from './carry-scales'
import { readNarrative } from './narrative'
import { importVolumeRecords, sheetFileRecords, type VolumeRecords } from './records'
import {
  type IntakeCheckpoint,
  type IntakeResume,
  landedIssueName,
  landedNeighbours,
  recordsLanded,
  registeredFiles,
  registerNamesVolume,
} from './resume'
import { sheetFileDocument } from './sheet-file'
import { OCR_DETECT, autoOcrOn } from '../ocr/types'
import {
  enrichVolumeTextWithTitleBlockOcr,
  type IntakeOcrDeps,
  readVolumeSheetsWithOcr,
} from './intake-ocr'
import {
  classifyVolume,
  needsTextSample,
  readVolumeSheets,
  samplePageIndices,
  specSections,
  type VolumeClassification,
  type VolumeKind,
  type VolumeTextPage,
} from './volume'
import { yieldToMain } from './yield'
import { beginSpan, type SpanHandle } from '../../telemetry'

/** What intake needs from the app (the browser's, the desktop's, a test's). */
export interface IntakeDeps {
  /**
   * `getSheetFile` and `missingSheetFiles` let a resumed run read back the files it stored before
   * the cut; without them it splits them again.
   */
  storage: Pick<ProjectSheetStorage, 'putSheetFile' | 'getRecords' | 'saveRecords'> &
    Partial<Pick<ProjectSheetStorage, 'getSheetFile' | 'missingSheetFiles'>>
  /**
   * The text of pages of a PDF (`pageIndices` from 0; every page when absent), each page's runs in
   * page mm with its unrotated size. `bytes` stay the caller's.
   */
  readText(
    bytes: Uint8Array,
    pageIndices?: readonly number[],
    signal?: AbortSignal,
  ): Promise<VolumeTextPage[]>
  /**
   * The volume's library document (kept as the source); its id. The app's reserves the id and
   * imports the volume after the register; `bytes` stay the caller's.
   */
  importVolume(fileName: string, bytes: Uint8Array): Promise<{ documentId: string }>
  /**
   * The project as stored (the shared `SetEditor`'s `read`): its setup is what the annotations are
   * imported over, so a layer, status or column of a name it has keeps its id. Absent: a new
   * project's setup.
   */
  readProject?(projectId: string): Promise<ProjectDocument>
  /** One step of the project's history (the shared `SetEditor`). */
  editProject(
    projectId: string,
    label: string,
    change: (project: ProjectDocument) => ProjectDocument | string,
    options?: SetStepOptions,
  ): Promise<{ ok: true } | { ok: false; reason: string }>
  /** Stores an imported stamp's or image's bytes (the asset store). */
  putAsset?(asset: PdfImportAsset): Promise<void>
  /**
   * Hands the drawing sheet files to the background index queue, with their sizes (`bytes`, in the
   * same order) for its bytes-in-flight budget.
   */
  enqueueIndex?(projectId: string, sha256s: readonly string[], bytes?: readonly number[]): void
  /**
   * Runs the linework passes of a drawing sheet file and stores its pictures
   * (perf/sheet-parse-once, `./sheet-index-at-intake.ts`) in step 5, after its cheap entries, so
   * before the register. Absent (the app since intake-sheets-first.md `SF-3`): the queue runs them
   * after the register, with the same job, so the sheets appear once the cheap entries are written.
   */
  indexSheetFile?(input: {
    projectId: string
    sha256: string
    document: PdfDocument
    pages: readonly { sheet: SheetRead; runs: readonly PdfTextRun[] }[]
    sheets: SheetIndex
    signal?: AbortSignal
  }): Promise<void>
  /**
   * Hands the new revisions' sheet files (drawings that revised a register sheet) to the background
   * revision alignment queue (`src/pdf/revisions/job.ts`), once the register names them. `received`
   * is the volume's drawings as intake counted them (the issue's name, new sheets and sheets
   * already current), for the queue's summary: only the Compare there tells a revised sheet from
   * one reissued without change.
   */
  alignRevisions?(projectId: string, sha256s: readonly string[], received: IntakeReceived): void
  /**
   * The sheets whose records step 7 stored: the project's tab open in this page takes them
   * (`ProjectSheetStore.followStored`), so its next save is not met as another tab's.
   */
  recordsSaved?(projectId: string, sheetIds: readonly string[]): Promise<void>
  /**
   * Hands the neighbour changes of sheets given an earlier revision (`history`, issue order D4) to
   * the same queue as one item per sheet (`queueNeighbourWork`, `src/pdf/revisions/job.ts`).
   */
  realignNeighbours?(projectId: string, changes: readonly NeighbourChange[]): void
  /**
   * Keeps a checkpoint the run reached (the intake journal); the run waits for it where a resume
   * depends on it (see `runIntake`). Rejecting stops the run.
   */
  checkpoint?(reached: IntakeCheckpoint): Promise<void>
  /**
   * Whether a drawing sheet file's index passes are all written (a resumed run leaves it out of
   * step 5); absent: every file is indexed.
   */
  indexed?(sha256: string): Promise<boolean>
  /** Default `PDF_INTAKE.concurrency`. */
  concurrency?: number
  /** Default `PDF_INTAKE.indexBytesInFlight` (the linework passes, `indexSheetFile`). */
  indexBytesInFlight?: number
  /** The desktop app: no size limit (VS13). */
  desktop?: boolean
  /** Default SHA-256 through `crypto.subtle`. */
  sha256?(bytes: Uint8Array): Promise<string>
  newSheetId?: () => string
  /** Optional title-block strip OCR for sparse scanned/SHX drawing pages at intake. */
  ocr?: Pick<IntakeOcrDeps, 'detectPageNeed' | 'ocrTitleBlock'>
}

export interface IntakeProgress {
  stage: 'reading' | 'splitting' | 'indexing' | 'register' | 'records'
  done: number
  total: number
}

export interface IntakeInput {
  projectId: string
  fileName: string
  bytes: Uint8Array
  /** The person's choice; absent: classified (`classifyVolume`). */
  kind?: VolumeKind
  /**
   * The issue the volume came with (a bulletin): every new revision names it. `name` blank or
   * absent: "Issue N" (`applyIntake`); the same `id` for every volume of one drop makes them one
   * issue. Absent: a new issue of its own, dated today. `place`: where a new issue goes in the
   * project's history (issue order, D2, "Issue after"); absent, after the latest (`applyIntake`).
   */
  issue?: { id: string; name?: string; date: string; phase?: DrawingPhase; place?: IssuePlace }
  signal?: AbortSignal
  onProgress?(progress: IntakeProgress): void
  /**
   * The records of the volume's pages, replacing step 3 (Add to project: a library PDF's own
   * records land on its sheets instead of its annotations being imported again). Given the loaded
   * volume, its bytes and its pages' sizes; null: no records. Placeholder page ids by volume page
   * (`documentVolumeRecords`, `records.ts`), so `sheetFileRecords` maps them to each file's.
   */
  records?(
    source: SplitSource,
    bytes: Uint8Array,
    pages: readonly { widthMm: number; heightMm: number; rotation: number }[],
  ): Promise<VolumeRecords | null>
  /** The checkpoints an earlier run of this volume reached: continue from them. */
  resume?: IntakeResume
  /**
   * The bound folder file the volume is: its source record is written in the register's step
   * (`recordIntakeSource`), so it lands with the register or not at all. `sha256`: the volume's,
   * when the caller knows it; else hashed here.
   */
  origin?: IntakeSourceOrigin
}

/** A volume's bound folder file: the platform's `ProjectIntakeOrigin` and its SHA-256. */
export interface IntakeSourceOrigin {
  folderId: string
  folderHintId?: string
  relativePath: string
  size: number
  mtimeMs: number
  sha256?: string
}

/** One sheet file written. */
export interface IntakeFile extends IntakeSheetFile {
  byteLength: number
  /** Markups imported into its records. */
  markups: number
  /**
   * Where a drawing's number came from: the sheet pass over the volume, the page read alone, its
   * page label (`VolumeSheet.from`); a spec section's: its footer. Null: none read.
   */
  numberFrom: 'volume' | 'page' | 'label' | 'footer' | null
  result: IntakeSheetResult | null
  /**
   * A revised drawing given its earlier revision's page scale in step 7 (WO5, `./carry-scales.ts`),
   * written: `scalesAfterIntake` leaves its page scale alone.
   */
  scaleCarried?: boolean
}

/** A volume's drawings as intake counted them, beside the revisions it hands to alignment. */
export interface IntakeReceived {
  /** The issue the volume came with (named "Issue N" when the drop named none). */
  issueName: string | null
  /** Drawings that became new register sheets. */
  added: number
  /** Drawings byte-identical to their sheet's current revision (no new revision). */
  unchanged: number
}

export interface IntakeOutcome {
  volumeDocumentId: string
  classification: VolumeClassification
  files: IntakeFile[]
  /**
   * Sheets added, revised (a new current revision), given an earlier revision (`history`, issue
   * order IO13, IO17) and unchanged.
   */
  sheets: { added: number; revised: number; history: number; unchanged: number }
  /** Annotations taken off the volume into records. */
  importedAnnotations: number
  /**
   * Setup the imported markups name (layers, statuses, columns, placeholder conditions), merged
   * into the project's with the register (`mergeImportedSetup`).
   */
  importedSetup: VolumeRecords['setup'] | null
  /**
   * The issue this intake made, when it made one (not one the project had, nor a resume's that
   * landed before): the panel's Remove added sheets deletes it.
   */
  createdIssueId: string | null
  /** Milliseconds per step, for the measurements. */
  timings: Record<'import' | 'read' | 'records' | 'split' | 'sheets' | 'index' | 'register', number>
}

const abortError = () => new DOMException('The intake was canceled.', 'AbortError')
const now = () => performance.now()

/** A limit of `size` tasks in flight; `slot` waits for one, `drain` for every one. */
function limiter(size: number) {
  const running = new Set<Promise<unknown>>()
  let failure: unknown = null
  return {
    async slot() {
      while (running.size >= size) await Promise.race(running).catch(() => {})
      if (failure) throw failure
    },
    start(task: Promise<unknown>) {
      const tracked = task.catch((error: unknown) => {
        failure ??= error
      })
      running.add(tracked)
      void tracked.finally(() => running.delete(tracked))
    },
    async drain() {
      await Promise.all(running)
      if (failure) throw failure
    },
  }
}

/**
 * A budget of `bytes` in flight over at most `size` tasks: `run` starts its task once the bytes in
 * flight and its own `weight` stay within `bytes`, or when nothing runs, so one task always runs,
 * even one larger than the budget. Tasks start in the order asked, so a large file is not passed
 * over by the small ones behind it. A task's bytes are given back when it settles, also when it
 * fails.
 */
export function bytesInFlight(size: number, bytes: number) {
  const waiting: { weight: number; go: () => void }[] = []
  let running = 0
  let held = 0
  const pump = () => {
    for (let next = waiting[0]; next; next = waiting[0]) {
      if (running > 0 && (running >= size || held + next.weight > bytes)) return
      waiting.shift()
      running++
      held += next.weight
      next.go()
    }
  }
  return {
    async run<T>(weight: number, task: () => Promise<T>): Promise<T> {
      await new Promise<void>((go) => {
        waiting.push({ weight, go })
        pump()
      })
      try {
        return await task()
      } finally {
        running--
        held -= weight
        pump()
      }
    },
    /** The tasks and bytes in flight now. */
    inFlight: () => ({ tasks: running, bytes: held }),
  }
}

/** The volume's pages: unrotated size and rotation, from the loaded file. */
function volumePages(pdf: PdfLib.PDFDocument) {
  return pdf.getPages().map((page) => {
    const size = pageSizeMm(pageFrameOf(PdfLib, page))
    return { ...size, rotation: normalizeRotation(page.getRotation().angle) }
  })
}

/**
 * Runs intake of one volume (see the file comment). Rejects with the reason, or an `AbortError`.
 *
 * **Checkpointed**: each step reports what it reached to `deps.checkpoint` (the volume read, its
 * records, each stored file, the register, the records saved), awaited where a resume depends on
 * it: the read and the records before the split, every file before the register, the register
 * before the records. Given those checkpoints back (`input.resume`), a run continues from them and
 * comes out as an uninterrupted run would: the classification is not sampled again, the stored
 * records are used (their markup ids kept) and taken off the reopened volume, the files stored
 * already are not split again (their text read again from the stored file), the drawings indexed
 * already are not indexed again, a register that landed is not applied again and its results are
 * read back from the project (`./resume.ts`), and a sheet whose records landed is not written
 * again.
 */
export async function runIntake(deps: IntakeDeps, input: IntakeInput): Promise<IntakeOutcome> {
  // A span per progress stage (`pdf.intake.<stage>`), each ended when the next begins.
  const open: { stage: IntakeProgress['stage'] | null; timing: SpanHandle | null } = {
    stage: null,
    timing: null,
  }
  const reported = input.onProgress
  try {
    return await intakeRun(deps, {
      ...input,
      onProgress: (progress) => {
        if (progress.stage !== open.stage) {
          open.timing?.end()
          open.stage = progress.stage
          open.timing = beginSpan(`pdf.intake.${progress.stage}`)
        }
        reported?.(progress)
      },
    })
  } finally {
    open.timing?.end()
  }
}

async function intakeRun(deps: IntakeDeps, input: IntakeInput): Promise<IntakeOutcome> {
  const { signal, onProgress, bytes, resume } = input
  const check = () => {
    if (signal?.aborted) throw abortError()
  }
  if (!deps.desktop && !canSplitOnWeb(bytes.byteLength))
    throw new Error(VOLUME_SPLIT_WEB_SIZE_REASON)
  const timings: IntakeOutcome['timings'] = {
    import: 0,
    read: 0,
    records: 0,
    split: 0,
    sheets: 0,
    index: 0,
    register: 0,
  }
  const hash = deps.sha256 ?? sha256Hex
  const concurrency = Math.max(1, deps.concurrency ?? PDF_INTAKE.concurrency)

  // 1. The volume kept as the source.
  let t = now()
  onProgress?.({ stage: 'reading', done: 0, total: 1 })
  const volume = await deps.importVolume(input.fileName, bytes)
  timings.import = now() - t

  // Resumed after the register, or with every file stored and the register's edit perhaps landed
  // without its checkpoint (D4): the results come from the project. Not when the project named
  // the volume before this run (`volumeNamed`): its register is then that earlier intake's.
  const resumed = resume?.read && resume.files ? { read: resume.read, files: resume.files } : null
  let landed: ProjectDocument | null = null
  if (resumed && deps.readProject) {
    const sha256s = Object.values(resumed.files).map((file) => file.sha256)
    if (resume!.registered || (!resume!.volumeNamed && sha256s.length === resumed.read.groups)) {
      const project = await deps.readProject(input.projectId)
      if (resume!.registered || registerNamesVolume(project, volume.documentId, sha256s))
        landed = project
    }
  }
  // A register that landed runs on to its end even when cancelled (IR9: what landed stays), so
  // its records follow its sheets: a discard finishes it this way (`resume-on-open.ts`).
  if (!landed) check()
  let classification: VolumeClassification
  let files: IntakeFile[]
  // The issue's name as the register holds it ("Issue N" when the drop named none).
  let issueName: string | null = input.issue?.name?.trim() || null
  let createdIssueId: string | null = null
  let neighbours: NeighbourChange[] = []
  let records: VolumeRecords | null
  // The register as the step left it, and the drawings' paper sizes: for the scales carried over in
  // step 7 (`./carry-scales.ts`).
  let registered: ProjectDocument | null = landed
  const papers = new Map<string, CarryPaper>()
  if (landed) {
    classification = resumed!.read.classification
    records = resume!.records ?? null
    files = registeredFiles(
      landed,
      volume.documentId,
      classification.kind,
      resumed!.files,
      resumed!.read.groups,
    )
    // Issue order (D4, D10): the history revisions' neighbour work and the issue's name, from the
    // register as the edit left it.
    neighbours = landedNeighbours(landed, files)
    issueName = landedIssueName(landed, files) ?? issueName
    if (!resume!.registered) await deps.checkpoint?.({ step: 'registered' })
  } else {
    // 2. Read: sizes, what it is, a spec book's text.
    t = now()
    // Let go once the split is done: only its page labels are read after it.
    let source: SplitSource | null = await loadSplitSource(bytes)
    const pages = volumePages(source.pdf)
    const sample =
      !input.kind && !resume?.read && needsTextSample(pages)
        ? await deps.readText(bytes, samplePageIndices(pages.length), signal)
        : null
    classification = resume?.read?.classification ?? classifyVolume(pages, sample, input.kind)
    let groups: (VolumeSplitFileGroup & {
      spec?: { number: string | null; title: string | null }
    })[]
    let specText: VolumeTextPage[] = []
    if (classification.kind === 'specs') {
      specText = await deps.readText(bytes, undefined, signal)
      groups = specSections(specText).map((section) => ({
        sourceIndexes: section.sourceIndexes,
        spec: { number: section.number, title: section.title },
      }))
    } else groups = pages.map((_, index) => ({ sourceIndexes: [index] }))
    timings.read = now() - t
    if (!resume?.read)
      await deps.checkpoint?.({
        step: 'read',
        pageCount: pages.length,
        classification,
        groups: groups.length,
      })
    check()

    // 3. Annotations to records, taken off the volume's pages.
    t = now()
    let current: ProjectDocument | null = null
    if (resume?.records) {
      // Resumed: the records stored at the checkpoint, their annotations taken off again.
      records = resume.records
      if (records.removed)
        removeImportedAnnotations(
          source.pdf,
          importedAnnotationRefs([...records.byPage.values()].flatMap((page) => page.markups)),
        )
    } else {
      current = !input.records && deps.readProject ? await deps.readProject(input.projectId) : null
      records = input.records
        ? await input.records(source, bytes, pages)
        : await importVolumeRecords(
            source,
            bytes,
            pages,
            current ? { setup: projectSetupFromProject(current) } : {},
          )
      if (records && deps.putAsset) for (const asset of records.assets) await deps.putAsset(asset)
    }
    timings.records = now() - t
    if (records && !resume?.records && deps.checkpoint) {
      // Whether the project names the volume before this run's register (see `resume.ts`).
      const before = current ?? (deps.readProject ? await deps.readProject(input.projectId) : null)
      const volumeNamed = !!before?.members.some(
        (member) => member.documentId === volume.documentId,
      )
      await deps.checkpoint({ step: 'records', records, ...(volumeNamed ? { volumeNamed } : {}) })
    }
    check()

    // 4. Split, streaming: hash, store and (drawings) read each file, a few at a time.
    t = now()
    const ocrProject =
      deps.ocr && classification.kind === 'drawings'
        ? (current ?? (deps.readProject ? await deps.readProject(input.projectId) : null))
        : null
    const useOcr =
      !!deps.ocr &&
      classification.kind === 'drawings' &&
      autoOcrOn(ocrProject as { autoOcr?: boolean } | null)
    const written: {
      sha256: string
      byteLength: number
      text: VolumeTextPage[] | null
      bytes?: Uint8Array | null
    }[] = []
    const slots = limiter(concurrency)
    onProgress?.({ stage: 'splitting', done: 0, total: groups.length })
    let stored = 0
    const readFile = async (file: Uint8Array) =>
      classification.kind === 'drawings' ? await deps.readText(file, undefined, signal) : null
    // Resumed: the files stored before the cut are read back, not split again.
    const kept = await keptFiles(deps, input.projectId, resume, groups.length)
    for (const [at, file] of kept) {
      await slots.slot()
      slots.start(
        (async () => {
          const blob = await deps.storage.getSheetFile!(input.projectId, file.sha256)
          if (!blob) throw new Error('A stored sheet file of this intake is gone.')
          const fileBytes = new Uint8Array(await blob.arrayBuffer())
          const text = await readFile(fileBytes)
          const keepBytes = useOcr && (text?.[0]?.runs.length ?? 0) < OCR_DETECT.sparseTextCeiling
          written[at] = { ...file, text, ...(keepBytes ? { bytes: fileBytes } : {}) }
          onProgress?.({ stage: 'splitting', done: ++stored, total: groups.length })
        })(),
      )
    }
    const splitting = groups.flatMap((_, at) => (kept.has(at) ? [] : [at]))
    // Each file's checkpoint, awaited before the register.
    const marks: Promise<void>[] = []
    let next = 0
    for await (const file of splitPdfFiles(
      source,
      splitting.map((at) => groups[at]!),
      signal ? { signal } : {},
    )) {
      const at = splitting[next++]!
      await slots.slot()
      slots.start(
        (async () => {
          const sha256 = await hash(file)
          await deps.storage.putSheetFile(
            input.projectId,
            sha256,
            new Blob([file as BlobPart], { type: 'application/pdf' }),
          )
          const mark = deps.checkpoint?.({
            step: 'file',
            group: at,
            sha256,
            byteLength: file.byteLength,
          })
          if (mark) {
            mark.catch(() => {})
            marks.push(mark)
          }
          const text = await readFile(file)
          const keepBytes = useOcr && (text?.[0]?.runs.length ?? 0) < OCR_DETECT.sparseTextCeiling
          written[at] = {
            sha256,
            byteLength: file.byteLength,
            text,
            ...(keepBytes ? { bytes: file } : {}),
          }
          onProgress?.({ stage: 'splitting', done: ++stored, total: groups.length })
        })(),
      )
      // The page draws between files (the split stays on the main thread).
      await yieldToMain()
    }
    await slots.drain()
    await Promise.all(marks)
    const labels = source.labels
    source = null
    timings.split = now() - t
    check()

    // 5. The sheet pass per volume and the index entries at intake.
    t = now()
    onProgress?.({ stage: 'indexing', done: 0, total: groups.length })
    files = []
    // Each file's pages, let go once its passes are written.
    const indexPages: (Parameters<typeof writeIntakeIndex>[1] | null)[] = []
    if (classification.kind === 'drawings') {
      const volumeText = written.map((file, i) => {
        const page = file.text?.[0]
        const size = pages[i]!
        return {
          pageIndex: i,
          widthMm: page?.widthMm ?? size.widthMm,
          heightMm: page?.heightMm ?? size.heightMm,
          runs: page?.runs ?? [],
        }
      })
      let ocrFailedPages = new Set<number>()
      if (useOcr && deps.ocr) {
        const enriched = await enrichVolumeTextWithTitleBlockOcr(
          volumeText.map((page, i) => ({
            bytes: written[i]!.bytes ?? new Uint8Array(0),
            pageIndex: 0,
            widthMm: page.widthMm,
            heightMm: page.heightMm,
            runs: page.runs,
          })),
          deps.ocr,
          signal ? { signal } : undefined,
        )
        ocrFailedPages = enriched.ocrFailedPages
        for (let i = 0; i < volumeText.length; i++) {
          volumeText[i]!.runs = enriched.runsByPage[i]!
          if (written[i]!.text?.[0]) written[i]!.text![0]!.runs = enriched.runsByPage[i]!
          written[i]!.bytes = null
        }
      }
      const sheets = ocrFailedPages.size
        ? readVolumeSheetsWithOcr(volumeText, labels, ocrFailedPages)
        : readVolumeSheets(volumeText, labels)
      sheets.forEach((sheet, i) => {
        const file = written[i]!
        files.push({
          sha256: file.sha256,
          kind: 'drawing',
          number: sheet.number,
          title: sheet.title,
          discipline: sheet.discipline,
          sourceIndexes: [i],
          byteLength: file.byteLength,
          markups: 0,
          numberFrom: sheet.from,
          result: null,
        })
        papers.set(file.sha256, { widthMm: pages[i]!.widthMm, heightMm: pages[i]!.heightMm })
        indexPages.push([{ read: sheet.read, layouts: sheet.layouts, runs: volumeText[i]!.runs }])
      })
    } else {
      const text = specText
      groups.forEach((group, i) => {
        const file = written[i]!
        files.push({
          sha256: file.sha256,
          kind: 'spec',
          number: group.spec?.number ?? null,
          title: group.spec?.title ?? null,
          sourceIndexes: [...group.sourceIndexes],
          byteLength: file.byteLength,
          markups: 0,
          numberFrom: group.spec?.number ? 'footer' : null,
          result: null,
        })
        const own = group.sourceIndexes.map((index) => text[index]!)
        const sheets = readVolumeSheets(own)
        indexPages.push(
          sheets.map((sheet, at) => ({
            read: sheet.read,
            layouts: sheet.layouts,
            runs: own[at]!.runs,
          })),
        )
      })
      // The files' pages now hold the text they need.
      specText = []
    }
    timings.sheets = now() - t
    t = now()
    // A few files at a time, each its cheap entries and then (with `deps.indexSheetFile`; the app
    // leaves them to the queue) its linework passes and pictures in the job's workers; the passes
    // also within a budget of bytes in flight, so a few large files do not run side by side. The
    // two stay in one task per file: with the cheap entries run ahead on their own, Binding 1A's
    // renderer peaked at 9.2 GiB instead of 4.7 (`IR-4`'s measurement, handoff), likely because the
    // same `pdf.sheet-index` workers then ran every file's passes, where alternating with
    // `pdf.index-passes` jobs replaced them.
    const indexing = limiter(concurrency)
    const budget = bytesInFlight(
      concurrency,
      deps.indexBytesInFlight ?? PDF_INTAKE.indexBytesInFlight,
    )
    // A bulletin's narrative reads its drawings' text at the register (step 6): kept for it.
    const keepText = !!input.issue?.name?.trim() && classification.kind === 'drawings'
    let indexed = 0
    // Every file: the panel hears at most about four reports a second, and its time left is read
    // from them.
    const counted = () => onProgress?.({ stage: 'indexing', done: ++indexed, total: files.length })
    for (const [i, file] of files.entries()) {
      const own = indexPages[i]!
      // Resumed: a drawing whose passes were all written before the cut is not indexed again.
      if (resume && file.kind === 'drawing' && (await deps.indexed?.(file.sha256))) {
        indexPages[i] = null
        if (!keepText) written[i]!.text = null
        counted()
        continue
      }
      const document = sheetFileDocument({
        sha256: file.sha256,
        fileName: `${file.number ?? file.sha256}.pdf`,
        byteLength: file.byteLength,
        pages: file.sourceIndexes.map((index) => pages[index]!),
      })
      await indexing.slot()
      check()
      indexing.start(
        writeIntakeIndex(document, own, {
          tags: file.kind === 'drawing',
          ...(signal ? { signal } : {}),
        })
          .then(async () => {
            // The linework passes and the pictures, from one parse of the file (perf/sheet-parse-once).
            if (file.kind !== 'drawing' || !deps.indexSheetFile) return
            await budget.run(file.byteLength, async () => {
              check()
              const sheets = fileSheetIndex(document, own)
              await deps.indexSheetFile!({
                projectId: input.projectId,
                sha256: file.sha256,
                document,
                pages: own.map((page, at) => ({ sheet: sheets.sheets[at]!, runs: page.runs })),
                sheets,
                ...(signal ? { signal } : {}),
              })
            })
          })
          .then(counted)
          .finally(() => {
            // Its passes are written (or failed): the file's text goes.
            indexPages[i] = null
            if (!keepText) written[i]!.text = null
          }),
      )
    }
    await indexing.drain()
    timings.index = now() - t
    check()

    // 6. The register, once every file is stored.
    t = now()
    onProgress?.({ stage: 'register', done: 0, total: 1 })
    let results: IntakeSheetResult[] = []
    // The drop's issue, else one of the volume's own (IO4), named when the register is written.
    const issue = input.issue ?? {
      id: `issue-${globalThis.crypto.randomUUID()}`,
      date: new Date().toISOString().slice(0, 10),
    }
    const merged = records
    // PF7: the source file's SHA-256, before the step (the edit itself stays synchronous).
    const origin = input.origin
      ? { ...input.origin, sha256: input.origin.sha256 ?? (await hash(bytes)) }
      : null
    const done = await deps.editProject(
      input.projectId,
      `Add ${input.fileName.replace(/\.pdf$/i, '')}`,
      (project) => {
        // The setup the imported markups name joins the project's in the same step as the register,
        // before the records name it.
        let next = project
        if (merged)
          try {
            next = mergeImportedSetup(project, merged.setup) ?? project
          } catch (error) {
            return `The imported markups name setup the project cannot take: ${(error as Error).message}`
          }
        const applied = applyIntake(next, {
          volume: { documentId: volume.documentId, fileName: input.fileName },
          files,
          issue,
          ...(input.issue?.place ? { place: input.issue.place } : {}),
          ...(deps.newSheetId ? { newId: deps.newSheetId } : {}),
          ...(input.issue?.name?.trim() && classification.kind === 'drawings'
            ? {
                narrative: (sheets, results) =>
                  readNarrative(
                    files.flatMap((file, i) => {
                      const result = results[i]
                      return result
                        ? [
                            {
                              sheetId: result.sheetId,
                              page: { documentId: result.documentId, pageId: result.pageId },
                              number: file.number,
                              title: file.title ?? null,
                              runs: written[i]?.text?.[0]?.runs ?? [],
                            },
                          ]
                        : []
                    }),
                    sheets,
                  ),
              }
            : {}),
        })
        results = applied.results
        issueName = applied.issue.name
        createdIssueId = applied.issue.created ? applied.issue.id : null
        // The revised and history sheets' neighbour changes: the history ones are queued (step 8).
        neighbours = applied.neighbours
        // PF7: the bound folder file's source record, in the same step as the register.
        registered = origin
          ? recordIntakeSource(applied.project, origin, applied.results, applied.issue.id)
          : applied.project
        return registered
      },
    )
    if (!done.ok) throw new Error(done.reason)
    files.forEach((file, i) => {
      file.result = results[i] ?? null
    })
    timings.register = now() - t
    await deps.checkpoint?.({ step: 'registered' })
  }

  // 7. Records of the sheets with imported annotations, then the background queue.
  onProgress?.({ stage: 'records', done: 0, total: 1 })
  const writes: SheetRecordsWrite[] = []
  const contents = files.flatMap((file) => {
    if (!file.result || file.result.action === 'unchanged') return []
    const content = sheetFileRecords(records, file.sha256, file.sourceIndexes)
    return content ? [{ file, sheetId: file.result.sheetId, content }] : []
  })
  // Resumed: every written sheet's stored records are read, to leave out a write that landed. A
  // history revision's sheet has records too: its imported markups join them.
  const reading = resume
    ? contents
    : contents.filter(
        ({ file }) => file.result?.action === 'revised' || file.result?.action === 'history',
      )
  // Scales carried over (`./carry-scales.ts`): a revised drawing's earlier page scale onto its new
  // revision, in this write, when both read the same scale on the same paper.
  const pairs =
    !resume?.recordsSaved && classification.kind === 'drawings' && registered
      ? carryPairs(
          registered,
          files.map((file) => file.result),
        )
      : []
  const readIds = [
    ...new Set([...reading.map(({ sheetId }) => sheetId), ...pairs.map((pair) => pair.sheetId)]),
  ]
  const held: Map<string, SheetRecords> =
    !resume?.recordsSaved && readIds.length
      ? await deps.storage.getRecords(input.projectId, readIds)
      : new Map()
  const contentOf = new Map(contents.map((each) => [each.sheetId, each.content]))
  const carried = new Map<string, { sha256: string; calibration: PdfCalibration }>()
  await Promise.all(
    pairs.map(async (pair) => {
      const stored = (held.get(pair.sheetId)?.calibrations ?? []) as PdfCalibration[]
      if (!stored.some((each) => each.pageId === pair.older.pageId && !each.region)) return
      const [newer, older] = await Promise.all([
        readSheetEntry(pair.newer.sha256, pair.newer.sourceIndex),
        readSheetEntry(pair.older.sha256, pair.older.sourceIndex),
      ])
      const calibration = carriedPageScale({
        newer: { ...pair.newer, entry: newer, paper: papers.get(pair.newer.sha256) ?? null },
        older: { ...pair.older, entry: older },
        calibrations: [
          ...stored,
          ...((contentOf.get(pair.sheetId)?.calibrations ?? []) as PdfCalibration[]),
        ],
      })
      if (calibration) carried.set(pair.sheetId, { sha256: pair.newer.sha256, calibration })
    }),
  )
  for (const { file, sheetId, content } of contents) {
    file.markups = content.markups.length
    if (resume?.recordsSaved) continue
    const before = held.get(sheetId)
    if (resume && before && recordsLanded(before, content)) continue
    const carry = carried.get(sheetId)?.calibration
    // What is stored joins the import under the current schema's stamp, so it is upgraded first: a
    // stamp must not pass the steps its records missed (the repair). A sheet that cannot be read is
    // never written over, so the intake stops here, before writing records (the sheet files and the
    // project register are already written); it can be resumed once the sheet can be read, and the
    // imported annotations are not lost.
    const stored = before ? readSheetRecords(before) : null
    if (stored && !stored.ok)
      throw new Error(`The stored records of a sheet could not be read: ${stored.errors[0]}`)
    writes.push({
      sheetId,
      baseRevision: before?.revision ?? null,
      records: stored
        ? {
            ...content,
            setupRevision: stored.content.setupRevision,
            markups: [...stored.content.markups, ...content.markups],
            groups: [...stored.content.groups, ...content.groups],
            calibrations: [
              ...stored.content.calibrations,
              ...content.calibrations,
              ...(carry ? [carry] : []),
            ],
          }
        : content,
    })
  }
  // A revised sheet with no imported records: its stored records and the carried page scale.
  for (const [sheetId, { calibration }] of carried) {
    const before = held.get(sheetId)
    if (!before || contentOf.has(sheetId)) continue
    writes.push({
      sheetId,
      baseRevision: before.revision,
      records: {
        pdfSchemaVersion: before.pdfSchemaVersion,
        setupRevision: before.setupRevision,
        markups: before.markups,
        groups: before.groups,
        calibrations: [...before.calibrations, calibration],
      },
    })
  }
  if (writes.length) {
    const answers = await deps.storage.saveRecords(input.projectId, { writes })
    const saved = answers.flatMap((answer) => (answer.status === 'saved' ? [answer.sheetId] : []))
    if (saved.length) await deps.recordsSaved?.(input.projectId, saved)
    // Only a carried scale that landed is one `scalesAfterIntake` leaves alone.
    const landedCarries = new Set(saved.flatMap((id) => carried.get(id)?.sha256 ?? []))
    for (const file of files) if (landedCarries.has(file.sha256)) file.scaleCarried = true
  }
  const drawingFiles = files.filter(
    (file) => file.kind === 'drawing' && file.result?.action !== 'unchanged',
  )
  const drawings = drawingFiles.map((file) => file.sha256)
  // 8. The bulletin path: each revised drawing sheet is aligned onto its revision before. Only a
  // new current revision (`revised`): the queue's job snapshots the superseded revision and treats
  // the new one as current, so a `history` revision must not be queued as one (IO13): its sheet's
  // neighbour changes are (D4; a sheet whose current revision stayed).
  const revisedDrawings = files
    .filter((file) => file.kind === 'drawing' && file.result?.action === 'revised')
    .map((file) => file.sha256)
  const history = neighbours.filter((change) => !change.current)
  await deps.checkpoint?.({
    step: 'recordsSaved',
    owed: [
      ...(drawings.length ? (['index'] as const) : []),
      ...(revisedDrawings.length || history.length ? (['align'] as const) : []),
    ],
  })
  deps.enqueueIndex?.(
    input.projectId,
    drawings,
    drawingFiles.map((file) => file.byteLength),
  )
  const count = (action: IntakeSheetResult['action'], kind?: IntakeFile['kind']) =>
    files.filter((file) => file.result?.action === action && (!kind || file.kind === kind)).length
  if (revisedDrawings.length)
    deps.alignRevisions?.(input.projectId, revisedDrawings, {
      issueName,
      added: count('added', 'drawing'),
      unchanged: count('unchanged', 'drawing'),
    })
  if (history.length) deps.realignNeighbours?.(input.projectId, history)
  return {
    volumeDocumentId: volume.documentId,
    classification,
    files,
    sheets: {
      added: count('added'),
      revised: count('revised'),
      history: count('history'),
      unchanged: count('unchanged'),
    },
    importedAnnotations: records?.removed ?? 0,
    importedSetup: records?.setup ?? null,
    createdIssueId,
    timings,
  }
}

/**
 * The files a resumed run stored before the cut, by group, that the storage still holds; empty
 * when the run is not resumed or the storage cannot read them back (then every group is split).
 */
async function keptFiles(
  deps: IntakeDeps,
  projectId: string,
  resume: IntakeResume | undefined,
  groups: number,
): Promise<Map<number, { sha256: string; byteLength: number }>> {
  const kept = new Map<number, { sha256: string; byteLength: number }>()
  const { getSheetFile, missingSheetFiles } = deps.storage
  if (!resume?.files || !getSheetFile || !missingSheetFiles) return kept
  if (resume.read && resume.read.groups !== groups) return kept
  const named = Object.entries(resume.files).flatMap(([group, file]) =>
    Number(group) < groups ? [[Number(group), file] as const] : [],
  )
  const missing = new Set(
    await missingSheetFiles.call(
      deps.storage,
      projectId,
      named.map(([, file]) => file.sha256),
    ),
  )
  for (const [group, file] of named)
    if (!missing.has(file.sha256))
      kept.set(group, { sha256: file.sha256, byteLength: file.byteLength })
  return kept
}
