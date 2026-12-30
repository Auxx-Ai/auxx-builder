/**
 * The linework passes of a sheet file at intake (perf/sheet-parse-once): the `pdf.sheet-index`
 * job (`./sheet-index-job.ts`) in a worker, its results written as the analysis writes them
 * (`../drawing-index/analysis.ts`, `indexPage`): the views and tables by their basis, each area
 * of the grids and levels through `areaReading` and then the entry marked complete (not when an
 * area failed or was refused, so the queue reads it again), and the tags against the file's sheet
 * index. The background queue then finds the file current and reads nothing of it.
 *
 * **In two steps**: `passes: 'views'` writes the views alone (the passes left: views when they
 * failed), `'rest'` the tables, grids, levels and tags against each page's stored views
 * (`SheetIndexJobPage.views`) with the pictures; absent: all at once.
 */
import { PDF_INTAKE, PDF_VIEW } from '../../config/pdf-policy'
import type { PdfSheetPreview } from '../../integrations/pdf'
import { type JobRunner, jobRunner, registerJobKind } from '../../jobs'
import { DEFAULT_MARK_PATTERN } from '../drawing/marks'
import type { SheetIndex, SheetRead } from '../drawing/title-block'
import {
  areaReading,
  indexKey,
  openIndexBatch,
  readIndexEntry,
  writeIndexEntry,
} from '../drawing-index/cache'
import type { Attempt } from '../drawing-index/page-passes'
import {
  type AreaEntry,
  type IndexPass,
  type TablesEntry,
  type TagsEntry,
  tablesBasis,
  tagsBasis,
  type ViewsEntry,
  viewsBasis,
} from '../drawing-index/passes'
import type { PdfDocument } from '../model/document'
import {
  SHEET_INDEX_JOB,
  type SheetIndexJobInput,
  type SheetIndexJobOutput,
  type SheetIndexJobPage,
  type SheetIndexJobPageOutput,
  type SheetIndexJobPasses,
  sheetIndexJob,
} from './sheet-index-job'

/** The stored picture's longer side, device pixels (`PDF_VIEW.sheetPreviewLongEdgePx`). */
export const SHEET_PREVIEW_LONG_EDGE_PX = PDF_VIEW.sheetPreviewLongEdgePx

let registered = false

/**
 * Registers `pdf.sheet-index` with its worker, which ends after `PDF_INTAKE.sheetIndexJobsPerWorker`
 * files so its heap is given back; again is a no-op.
 */
export function registerSheetIndexJob(): void {
  if (registered) return
  registered = true
  registerJobKind(SHEET_INDEX_JOB, {
    worker: () =>
      new Worker(new URL('./sheet-index.worker.ts', import.meta.url), {
        type: 'module',
        name: 'pdf-sheet-index',
      }),
    handler: () => sheetIndexJob,
    jobsPerWorker: PDF_INTAKE.sheetIndexJobsPerWorker,
  })
}

/** Runs the job over one sheet file (its bytes transferred). */
export function runSheetIndexJob(
  bytes: Uint8Array,
  pages: SheetIndexJobPage[],
  sheets: SheetIndex,
  options: { signal?: AbortSignal; runner?: JobRunner; passes?: SheetIndexJobPasses } = {},
): Promise<SheetIndexJobOutput> {
  registerSheetIndexJob()
  const runner = options.runner ?? jobRunner()
  return runner.run(
    SHEET_INDEX_JOB,
    {
      bytes,
      pages,
      sheets,
      previewLongEdgePx: SHEET_PREVIEW_LONG_EDGE_PX,
      ...(options.passes ? { passes: options.passes } : {}),
    },
    { transfer: [bytes.buffer], ...(options.signal ? { signal: options.signal } : {}) },
  )
}

const valueOf = <T>(result: Attempt<T> | undefined): T | null =>
  result && 'value' in result ? result.value : null

/**
 * Writes one page's results (see the file comment) of the step's `passes` (absent: all); the
 * passes of the step left for the queue.
 */
async function writePage(
  document: PdfDocument,
  pageId: string,
  sheet: SheetRead,
  sheets: SheetIndex,
  output: SheetIndexJobPageOutput,
  passes?: SheetIndexJobPasses,
): Promise<IndexPass[]> {
  const keyOf = (pass: IndexPass) => indexKey(document, pageId, pass)
  const left: IndexPass[] = []
  if (passes !== 'rest') {
    const views = valueOf(output.views)
    if (views)
      await writeIndexEntry(keyOf('views'), {
        basis: viewsBasis(sheet),
        views,
      } satisfies ViewsEntry)
    else left.push('views')
  }
  if (passes === 'views') return left
  const tables = valueOf(output.tables)
  if (tables)
    await writeIndexEntry(keyOf('tables'), {
      basis: tablesBasis(sheet),
      ...tables,
    } satisfies TablesEntry)
  else left.push('tables')
  for (const pass of ['grids', 'levels'] as const) {
    const reading = output[pass]
    if (!reading) {
      left.push(pass)
      continue
    }
    try {
      for (const [i, area] of reading.areas.entries()) {
        const result = reading.results[i]
        if (!result) break
        const read = await areaReading(document, pageId, pass, area.variant, async () => {
          if ('error' in result) throw new Error(result.error)
          return result.value
        })
        if (typeof read === 'string') throw new Error(read)
      }
      const key = keyOf(pass)
      const entry = await readIndexEntry<AreaEntry<unknown>>(key)
      await writeIndexEntry(key, { variants: entry?.value.variants ?? {} }, true)
    } catch {
      left.push(pass)
    }
  }
  const tags = valueOf(output.tags)
  if (tags)
    await writeIndexEntry(keyOf('tags'), {
      pattern: DEFAULT_MARK_PATTERN,
      basis: tagsBasis(sheets),
      tags,
    } satisfies TagsEntry)
  return left
}

/**
 * Indexes sheet file `document` from `bytes` (transferred): runs the job and writes its entries in
 * one batch. Resolves with each page's picture (null where none was drawn) and the passes left for
 * the queue.
 */
export async function indexSheetFileAtIntake(
  document: PdfDocument,
  bytes: Uint8Array,
  pages: readonly {
    sheet: SheetRead
    runs: SheetIndexJobPage['runs']
    /** The page's stored views, for `passes: 'rest'`. */
    views?: SheetIndexJobPage['views']
  }[],
  sheets: SheetIndex,
  options: {
    signal?: AbortSignal
    runner?: JobRunner
    /** Which step (see the file comment); absent: all. */
    passes?: SheetIndexJobPasses
    /** Default the job (`runSheetIndexJob`); tests read the file in process. */
    run?: (input: SheetIndexJobInput) => Promise<SheetIndexJobOutput>
  } = {},
): Promise<{
  previews: (PdfSheetPreview | null)[]
  left: IndexPass[]
}> {
  const jobPages = document.pages.map((page, i) => ({
    sourceIndex: page.sourceIndex,
    widthMm: page.widthMm,
    heightMm: page.heightMm,
    runs: pages[i]!.runs,
    sheet: pages[i]!.sheet,
    ...(pages[i]!.views ? { views: pages[i]!.views } : {}),
  }))
  const output = options.run
    ? await options.run({
        bytes,
        pages: jobPages,
        sheets,
        previewLongEdgePx: SHEET_PREVIEW_LONG_EDGE_PX,
        ...(options.passes ? { passes: options.passes } : {}),
      })
    : await runSheetIndexJob(bytes, jobPages, sheets, options)
  const batch = openIndexBatch()
  const left = new Set<IndexPass>()
  try {
    for (const [i, page] of document.pages.entries()) {
      const result = output.pages[i]
      if (!result) continue
      for (const pass of await writePage(
        document,
        page.id,
        pages[i]!.sheet,
        sheets,
        result,
        options.passes,
      ))
        left.add(pass)
    }
  } finally {
    await batch.close()
  }
  return {
    previews: document.pages.map((_, i) => output.pages[i]?.preview ?? null),
    left: [...left],
  }
}
