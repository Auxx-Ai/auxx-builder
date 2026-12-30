/**
 * The background queue's work in the app: a sheet file read from the project's storage and indexed
 * for the passes intake left to the queue or whose version moved since, through the same analysis
 * as any PDF (`indexDocument`), so its entries are those a reader of the file would write. The
 * sheet pass reads intake's entry while current (same file, same pages), so the volume's reading of
 * the sheet number stays.
 *
 * **Text**: a sheet file taken in before the stored text pass has no `text` entries; the queue
 * writes them from the reader it opens anyway (pages that have one are not read again), so a file
 * Analyze finds missing a queued pass (`sheetFileIndexed` with `QUEUED_PASSES`) gets them.
 *
 * **Intake's job**: when every page of the file has its current `sheet` entry (intake's cheap pass
 * wrote it) and some linework pass is missing, the file runs the `pdf.sheet-index` job intake runs
 * (`indexSheetFileAtIntake`: the linework read once, in a worker, not on the main thread) and its
 * pictures are stored; `indexDocument` then runs only what the job left. A job that fails falls
 * back to `indexDocument` alone, as before.
 *
 * **Views first**: the app's queue (`projectSheetIndexQueue`, `role: 'index'`) runs a file in two
 * steps: `views` (the job's views step and `indexDocument` for the sheet and views passes: what the
 * scales and links read) and later `rest` (the job's other passes against the stored views, the
 * pictures, the text and every queued pass `indexDocument` finds missing), the file opened and its
 * linework read again for the second; a sheet on screen or opened runs both at once (`all`). The
 * file counts as indexed (`sheetFileIndexed` with `QUEUED_PASSES`) only after the second. It shares
 * one work order (`projectSheetWorkOrder`) with the revision alignment queue
 * (`../revisions/runner.ts`, WO6).
 */
import { type PdfReader, type PdfTextRun, registerPerfProbe } from '../../integrations/pdf'
import type { ProjectSheetStorage } from '../../persistence/project-sheet-storage'
import type { PdfReadTarget } from '../agent/document-reader-core'
import { indexDocument } from '../drawing-index/analysis'
import { drawingIndexStore, indexKey, readIndexEntry } from '../drawing-index/cache'
import { sheetFileIndexed } from '../drawing-index/project-source'
import {
  INDEX_PASSES,
  type IndexPass,
  type SheetEntry,
  sheetContext,
  sheetIndexOf,
  type ViewsEntry,
} from '../drawing-index/passes'
import type { PdfDocument } from '../model/document'
import { sheetPreviewStore } from '../../persistence/sheet-preview-store'
import { indexSheetFileAtIntake } from './sheet-index-at-intake'
import { pagesWithoutText, writeTextEntries } from '../drawing-index/text-pass'
import {
  createSheetIndexQueue,
  createSheetWorkOrder,
  type SheetIndexItem,
  type SheetIndexQueue,
  type SheetIndexStep,
  type SheetWorkOrder,
} from '../drawing-index/sheet-queue'
import { registerSheetIndexQueue } from '../drawing-index/sheet-index-states'
import { sheetFileDocument } from './sheet-file'
import { withStoredOcr } from '../ocr/ocr-pass'
import { type IntakeOcrDeps, runQueuedSheetOcr } from './intake-ocr'

/**
 * The passes the queue answers for: every cheap pass, the ones a sheet counts as indexed by
 * (`assembleDocumentIndex`), so a pass whose version moved goes back through the queue, intake's
 * too (SR-10's spec candidates for existing sheets), and a current entry is skipped; the stored
 * text for files taken in before intake wrote it.
 */
export const QUEUED_PASSES: readonly IndexPass[] = [...INDEX_PASSES, 'text']

export interface SheetFileIndexerDeps {
  storage: Pick<ProjectSheetStorage, 'getSheetFile'>
  /** Opens a reader on a sheet file's bytes (taken); `close` frees it. */
  openReader(bytes: Uint8Array): Promise<PdfReader & { close?(): void }>
  /**
   * Intake's job for a file whose sheet entries are current; default `indexWithSheetJob`. Null:
   * `indexDocument` alone (tests without workers or a picture store).
   */
  sheetJob?: SheetJob | null
  /** Optional full-page OCR for sparse scanned/SHX sheets ahead of the views pass. */
  ocr?: Pick<IntakeOcrDeps, 'detectPageNeed' | 'ocrFullPage'>
}

/** What intake's job needs of a queued file. */
export interface SheetJobInput {
  item: SheetIndexItem
  document: PdfDocument
  reader: PdfReader
  blob: Blob
  signal: AbortSignal
  /** The queue's step (WO7); absent: all. */
  step?: SheetIndexStep
}
export type SheetJob = (input: SheetJobInput) => Promise<void>

/** The linework passes intake's job writes (`./sheet-index-at-intake.ts`), per step (WO7). */
const JOB_PASSES: Readonly<Record<SheetIndexStep, readonly IndexPass[]>> = {
  all: ['views', 'tables', 'grids', 'levels', 'tags'],
  views: ['views'],
  rest: ['tables', 'grids', 'levels', 'tags'],
}

/**
 * Runs intake's job over a queued file (see the file comment): nothing when a page lacks its
 * current sheet entry or every page has the job's passes. Rejects only when aborted.
 */
export const sheetJobWith =
  (
    options: {
      /** Default the job in its worker; tests run its passes in process. */
      run?: NonNullable<Parameters<typeof indexSheetFileAtIntake>[4]>['run']
      /** Optional full-page OCR for sparse scanned/SHX sheets ahead of the views pass. */
      ocr?: Pick<IntakeOcrDeps, 'detectPageNeed' | 'ocrFullPage'>
    } = {},
  ): SheetJob =>
  async ({ item, document, reader, blob, signal, step = 'all' }) => {
    const store = drawingIndexStore()
    if (!store || !document.pages.length) return
    const context = sheetContext(document.source.assetId, document.pages)
    const entries: SheetEntry[] = []
    for (const page of document.pages) {
      const entry = await readIndexEntry<SheetEntry>(indexKey(document, page.id, 'sheet'))
      if (!entry || entry.value.context !== context) return
      entries.push(entry.value)
    }
    let missing = false
    for (const page of document.pages)
      if (!(await sheetFileIndexed(store, item.sha256, page.sourceIndex, JOB_PASSES[step])))
        missing = true
    if (!missing) return
    signal.throwIfAborted()
    // The later step reads the grids, levels and tags against the views the first one stored.
    const stored =
      step === 'rest'
        ? await Promise.all(
            document.pages.map(async (page) =>
              (await sheetFileIndexed(store, item.sha256, page.sourceIndex, ['views']))
                ? ((await readIndexEntry<ViewsEntry>(indexKey(document, page.id, 'views')))?.value
                    .views ?? null)
                : null,
            ),
          )
        : null
    try {
      const sheets = sheetIndexOf(
        document.pages.map((page, i) => ({ id: page.id, number: i + 1 })),
        entries,
      )
      const nativeRunsByPage = await Promise.all(
        document.pages.map(async (page) => (await reader.pageText(page.sourceIndex)).runs),
      )
      const bytes = new Uint8Array(await blob.arrayBuffer())
      let runsByPage: readonly (readonly PdfTextRun[])[] = nativeRunsByPage
      if (options.ocr && (step === 'views' || step === 'all')) {
        const result = await runQueuedSheetOcr({
          document,
          sha256: item.sha256,
          bytes,
          nativeRunsByPage,
          sheets,
          ocr: options.ocr,
          signal,
        })
        runsByPage = result.mergedRunsByPage
      }
      const pages = document.pages.map((_, i) => {
        const views = stored?.[i]
        return {
          sheet: sheets.sheets[i]!,
          runs: runsByPage[i]!,
          ...(views ? { views } : {}),
        }
      })
      signal.throwIfAborted()
      const { previews } = await indexSheetFileAtIntake(document, bytes, pages, sheets, {
        signal,
        ...(options.run ? { run: options.run } : {}),
        ...(step === 'all' ? {} : { passes: step }),
      })
      const pictures = sheetPreviewStore()
      await Promise.all(
        previews.map((preview, i) =>
          preview ? pictures.put(item.sha256, document.pages[i]!.sourceIndex, preview) : null,
        ),
      )
    } catch (error) {
      // `indexDocument` reads what the job did not write.
      if (signal.aborted) throw error
    }
  }

/** Intake's job in its worker (the queue's default). */
export const indexWithSheetJob: SheetJob = sheetJobWith()

/** The queue's `run`: indexes one sheet file, or one step of it (see the file comment). */
export function sheetFileIndexer(deps: SheetFileIndexerDeps) {
  return async (
    item: SheetIndexItem,
    signal: AbortSignal,
    step: SheetIndexStep = 'all',
  ): Promise<void> => {
    const blob = await deps.storage.getSheetFile(item.projectId, item.sha256)
    if (!blob) throw new Error(`The sheet file ${item.sha256} is not stored.`)
    signal.throwIfAborted()
    const reader = await deps.openReader(new Uint8Array(await blob.arrayBuffer()))
    try {
      const pages = await reader.pages()
      const document = sheetFileDocument({
        sha256: item.sha256,
        fileName: `${item.sha256}.pdf`,
        byteLength: blob.size,
        pages: pages.map((page) => ({
          widthMm: page.widthMm,
          heightMm: page.heightMm,
          rotation: page.rotation,
          label: page.label,
        })),
      })
      const indexOf = new Map(document.pages.map((page) => [page.id, page.sourceIndex] as const))
      let ocrRunsBySource: Map<number, PdfTextRun[]> | null = null
      const target: PdfReadTarget = {
        documentId: document.documentId,
        source: 'library',
        document,
        activePageId: null,
        pageText: async (pageId) => {
          const sourceIndex = indexOf.get(pageId) ?? 0
          const merged = ocrRunsBySource?.get(sourceIndex)
          return merged ? { pageIndex: sourceIndex, runs: merged } : reader.pageText(sourceIndex)
        },
        renderPage: () => Promise.reject(new Error('A queued sheet file is not drawn.')),
        fileReader: async () => reader,
        contentOf: async (pageId) => ({
          reader,
          sourceIndex: indexOf.get(pageId) ?? 0,
          fileKey: item.sha256,
        }),
      }
      const job =
        deps.sheetJob === undefined
          ? deps.ocr
            ? sheetJobWith({ ocr: deps.ocr })
            : indexWithSheetJob
          : deps.sheetJob
      if (job) await job({ item, document, reader, blob, signal, step })
      if (deps.ocr && (step === 'views' || step === 'all')) {
        const store = drawingIndexStore()
        const viewsMissing =
          !store ||
          (
            await Promise.all(
              document.pages.map((page) =>
                sheetFileIndexed(store, item.sha256, page.sourceIndex, ['views']),
              ),
            )
          ).some((indexed) => !indexed)
        if (viewsMissing) {
          const nativeRunsByPage = await Promise.all(
            document.pages.map(async (page) => (await reader.pageText(page.sourceIndex)).runs),
          )
          const ocrResult = await runQueuedSheetOcr({
            document,
            sha256: item.sha256,
            bytes: new Uint8Array(await blob.arrayBuffer()),
            nativeRunsByPage,
            sheets: { layouts: [], sheets: [] },
            ocr: deps.ocr,
            signal,
          })
          ocrRunsBySource = new Map(
            document.pages.map((page, i) => [page.sourceIndex, ocrResult.mergedRunsByPage[i]!]),
          )
        }
      }
      if (step === 'views') {
        // What the scales and links read; the rest in the later step.
        await indexDocument(target, { passes: ['sheet', 'views'] }, { signal })
        return
      }
      const missing = await pagesWithoutText(item.sha256, pages.length)
      if (missing.length) {
        const texts = await Promise.all(
          missing.map(async (index) => ({ ...(await reader.pageText(index)), pageIndex: index })),
        )
        signal.throwIfAborted()
        await writeTextEntries(item.sha256, pages.length, await withStoredOcr(item.sha256, texts))
      }
      await indexDocument(
        target,
        { passes: QUEUED_PASSES.filter((pass) => pass !== 'text') },
        { signal },
      )
    } finally {
      reader.close?.()
    }
  }
}

let queue: SheetIndexQueue | null = null
let workOrder: SheetWorkOrder | null = null

/**
 * The app's work order (one per page) shared by the index queue and the revision alignment queue
 * (`../drawing-index/sheet-queue.ts`).
 */
export const projectSheetWorkOrder = (): SheetWorkOrder => (workOrder ??= createSheetWorkOrder())

/**
 * The app's queue (one per page), made on first use with `deps`. The project store raises the
 * sheets in view (`prioritize(..., 'visible')`) and those opened or searched; in the shared work
 * order, their alignments with them (WO6).
 */
export function projectSheetIndexQueue(deps: SheetFileIndexerDeps): SheetIndexQueue {
  if (!queue) {
    queue = createSheetIndexQueue({
      run: sheetFileIndexer(deps),
      role: 'index',
      order: projectSheetWorkOrder(),
    })
    registerPerfProbe('indexQueue', () => queue?.status() ?? null)
    // The views' per-sheet badges follow it.
    registerSheetIndexQueue(queue)
  }
  return queue
}

/**
 * The app's queue once made (`projectSheetIndexQueue`), else null: the Drawing index's Analyze on
 * a project's sheets tab raises the shown sheets in it, then the rest (SR18).
 */
export const madeProjectSheetIndexQueue = (): SheetIndexQueue | null => queue

/** The queue's items for sheet files of `projectId`, with their sizes when known (same order). */
export const queueItems = (
  projectId: string,
  sha256s: readonly string[],
  bytes?: readonly number[],
): SheetIndexItem[] =>
  sha256s.map((sha256, i) => {
    const size = bytes?.[i]
    return size === undefined ? { projectId, sha256 } : { projectId, sha256, bytes: size }
  })
