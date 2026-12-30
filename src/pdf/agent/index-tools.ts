/**
 * The drawing index's tools: `analyze_document` starts (or extends) the `pdf.index` job and answers
 * at once, `get_index_status` reports its progress and what the derived store holds per pass
 * (current, partial, stale, missing). The sheets with their views from the index are `list_sheets {
 * withViews }` (`get_sheet_index` until then), with the helpers below. `documentKind: 'any'` read
 * tools over the background reader, as the drawing readers (`./sheet-tools.ts`); the index is a
 * cache, so none of them changes a document.
 */
import { z } from 'zod'
import { agentOk, agentRefusal } from '../../agent/core/define'
import { capList, cappedList } from '../../agent/core/paging'
import type { AnyAgentTool } from '../../agent/core/types'
import { AGENT_LIMITS } from '../../config/agent-policy'
import { parseDiscipline } from '../../persistence/set-disciplines'
import type { ScaleRead, SheetRead } from '../drawing/title-block'
import { drawingIndexStore } from '../drawing-index/cache'
import {
  ALL_PASSES,
  setDisciplineOf,
  INDEX_PASSES,
  REQUEST_PASSES,
  type IndexPass,
  PASS_VERSIONS,
  sheetEntryId,
  viewEntryId,
  viewKindOf,
  viewLevelOf,
} from '../drawing-index/passes'
import type { DrawingIndexService, IndexJobState, IndexJobStatus } from '../drawing-index/service'
import type { PdfDocument } from '../model/document'
import { round } from './define'
import { defineReadTool, documentIdField } from './document-read-tools'
import type { PdfDocumentReader, PdfReadTarget } from './document-reader-core'
import {
  type DrawingSource,
  drawingPageInput,
  drawingSource,
  pageOf,
  storedViewsOf,
} from './drawing-source'
import { hasOwnFile, NO_OWN_FILE_MESSAGE } from '../store/project-view-source'
import { PAGES_NOT_LOADED } from '../drawing-index/view-index'
import { targetDocumentIdOf, targetPageKey, targetRefOf, targetSourceIndexOf } from './target-index'
import { sheetIndexQueueJob } from './index-needs'
import { boxOut } from './area-input'

const scaleOut = (scale: ScaleRead | null) =>
  scale
    ? {
        text: scale.text,
        ratio: scale.ratio === null ? null : round(scale.ratio, 6),
        name: scale.label,
      }
    : null

const passInput = z.enum(ALL_PASSES)

const NO_STORE =
  'The drawing index is not available here (no derived store); the readers still read every page.'

/**
 * `analyze_document` on a view with no file of its own (RY16): its pages (`pageIds`, absent: every
 * page) grouped by the sheet file each is drawn from, one run started (or extended) per file with
 * that file's pages and the passes asked for (on-request ones too), and every job answered.
 */
async function analyzeSheetFiles(
  target: PdfReadTarget,
  service: DrawingIndexService,
  pageIds: readonly string[] | undefined,
  passes: readonly IndexPass[] | undefined,
  reindex = false,
) {
  const byFile = new Map<string, string[]>()
  for (const pageId of pageIds ?? target.document.pages.map((page) => page.id)) {
    const documentId = targetDocumentIdOf(target, pageId)
    if (documentId === target.documentId) continue
    const filePageId = targetRefOf(target, pageId).pageId
    byFile.set(documentId, [...(byFile.get(documentId) ?? []), filePageId])
  }
  if (!byFile.size) return agentRefusal(`${NO_OWN_FILE_MESSAGE} ${PAGES_NOT_LOADED}`)
  const firstPageId = pageIds?.[0] ?? target.activePageId
  const first = firstPageId ? targetRefOf(target, firstPageId) : null
  const jobs: Record<string, unknown>[] = []
  const refused: string[] = []
  for (const [documentId, filePageIds] of byFile) {
    const status = reindex
      ? await service.reindex(documentId, filePageIds, passes)
      : await service.request(documentId, {
          pageIds: filePageIds,
          ...(passes ? { passes: [...passes] } : {}),
          firstPageId: first?.documentId === documentId ? first.pageId : null,
        })
    if ('refusal' in status) {
      refused.push(`${documentId}: ${status.refusal}`)
      jobs.push({ documentId, refusal: status.refusal })
    } else jobs.push({ documentId, jobId: status.jobId, state: status.state, pages: status.total })
  }
  const jobIds = jobs.flatMap((job) => (typeof job.jobId === 'string' ? [job.jobId] : []))
  if (!jobIds.length) return agentRefusal(`No sheet file could be analyzed: ${refused.join(' ')}`)
  return agentOk<Record<string, unknown>>({
    documentId: target.documentId,
    jobIds,
    jobs,
    passes: passes ?? [...INDEX_PASSES],
    note: `Runs in the background, one job per sheet file: call get_index_status { jobIds: ${JSON.stringify(jobIds)} } for progress, then the tool that needed the index again.`,
  })
}

// ── analyze_document ─────────────────────────────────────────────────────────────────────────

const analyzeDocumentTool = (reader: PdfDocumentReader, service: DrawingIndexService) =>
  defineReadTool(reader, {
    name: 'analyze_document',
    title: 'Analyze document',
    description: `Starts indexing a PDF in the background (the drawing index: sheets and title blocks, views, grids, levels, tables, text tags, callouts) and answers at once with the job; get_index_status reports progress. Pages already indexed are skipped, so it also resumes a canceled run; while a run is going, a new call extends it with its pages and passes. "pageIds" (ids, numbers or sheet numbers) limits the run, the first of them first (default every page, the page on screen first); "passes" limits it to some passes (the sheet pass always runs). After it, list_sheets, list_views, read_table, read_grids, read_levels and locate_marks read the indexed pages from the index, and list_sheets { withViews: true } lists the sheets with their views. Passes: ${INDEX_PASSES.join(', ')} (by default); on request only (name them in "passes"): shapes (the filled shapes small enough to be tagged, with each mark's symbol and shape and the shapes no mark claims: query_elements and get_index_issues use them), spots (spot elevations and slab steps) and regions (slab, mat and infill callouts with their regions, and X'd openings: detect_regions reads them). Named passes run alone: list the cheap ones too to run them with these. On a project (its id, or its Sheets tab), which has no file of its own, it starts one job per sheet file behind the pages ("pageIds", ids, numbers or sheet numbers; default every sheet) and answers every jobId in jobIds. It is the only tool that starts an index run: a tool missing a pass answers needsIndex (documentId, pageIds, passes) for this call, and never starts or waits on one. "reindex": true reads the pages again even where they are indexed (their stored entries of "passes" are dropped first; without "passes", every pass stored but the title blocks' sheet pass and the stored text, on-request ones included): for a page read wrongly before a reader was fixed. Name the pages: it does not default to every page.`,
    effect: 'read',
    input: z.strictObject({
      documentId: documentIdField,
      pageIds: z.array(drawingPageInput).min(1).max(AGENT_LIMITS.maxReadIds).optional(),
      passes: z.array(passInput).min(1).optional(),
      cancel: z.boolean().default(false).describe('true: cancel the run going instead'),
      reindex: z
        .boolean()
        .default(false)
        .describe('true: read the pages named again, even where indexed (needs pageIds)'),
    }),
    async run(target, input) {
      if (!drawingIndexStore()) return agentRefusal(NO_STORE)
      if (input.cancel) {
        const cancelled = service.cancel(target.documentId)
        return agentOk<Record<string, unknown>>({
          documentId: target.documentId,
          cancelled,
          ...(cancelled ? {} : { note: 'No run was going.' }),
        })
      }
      if (input.reindex && !input.pageIds)
        return agentRefusal('Name the pages to re-index in "pageIds".')
      const source = drawingSource(target)
      let pageIds: string[] | undefined
      if (input.pageIds) {
        pageIds = []
        for (const ref of input.pageIds) {
          const page = await pageOf(source, ref)
          if (typeof page === 'string') return agentRefusal(page)
          if (!pageIds.includes(page.id)) pageIds.push(page.id)
        }
      }
      // A view with no file of its own (a project's Sheets tab, a project's id) has no run of its
      // own: one job per sheet file behind its pages, every job id answered.
      if (!hasOwnFile(target.document) && target.store)
        return analyzeSheetFiles(target, service, pageIds, input.passes, input.reindex)
      if (input.reindex) {
        const status = await service.reindex(target.documentId, pageIds!, input.passes)
        if ('refusal' in status) return agentRefusal(status.refusal)
        return agentOk<Record<string, unknown>>({
          documentId: target.documentId,
          jobId: status.jobId,
          state: status.state,
          pages: status.total,
          reindexed: pageIds!.length,
          note: `Runs in the background: call get_index_status { jobIds: ["${status.jobId}"] } for progress.`,
        })
      }
      const status = service.analyze(target, {
        ...(pageIds ? { pageIds } : {}),
        ...(input.passes ? { passes: input.passes } : {}),
        firstPageId: pageIds?.[0] ?? target.activePageId,
      })
      if (status.state === 'failed' && status.error && !hasOwnFile(target.document))
        return agentRefusal(status.error)
      return agentOk<Record<string, unknown>>({
        documentId: target.documentId,
        jobId: status.jobId,
        state: status.state,
        pages: status.total,
        passes: input.passes ?? [...INDEX_PASSES],
        note: `Runs in the background: call get_index_status { jobIds: ["${status.jobId}"] } for progress, then the tool that needed the index again.`,
      })
    },
  })

// ── get_index_status ─────────────────────────────────────────────────────────────────────────

/** Pages listed by number in a status at most. */
const MAX_LISTED_PAGES = 50
/** Sheet files listed in a view's job at most. */
const MAX_LISTED_FILES = 50
/** The failed pages a job status lists at most (`failedPagesTotal` past it). */
const MAX_FAILED_PAGES = 20

/** A job as get_index_status gives it (its failed pages by number in `document`), or null. */
function jobOut(job: IndexJobStatus | null, document: PdfDocument) {
  return job
    ? {
        jobId: job.jobId,
        state: job.state,
        done: job.done,
        total: job.total,
        ...(job.state === 'running' && job.phase ? { phase: job.phase } : {}),
        auto: job.auto,
        startedAt: job.startedAt,
        finishedAt: job.finishedAt,
        ...(job.result?.failed.length
          ? {
              ...cappedList('failedPages', job.result.failed, MAX_FAILED_PAGES, (failure) => ({
                page: document.pages.findIndex((page) => page.id === failure.pageId) + 1,
                message: failure.message,
              })),
            }
          : {}),
        ...(job.error ? { error: job.error } : {}),
      }
    : null
}

/** A job as `get_index_status { jobIds }` gives it: its PDF, state and progress (C4). */
function jobByIdOut(job: IndexJobStatus) {
  return {
    jobId: job.jobId,
    documentId: job.documentId,
    state: job.state,
    done: job.done,
    total: job.total,
    ...(job.state === 'running' && job.phase ? { phase: job.phase } : {}),
    ...(job.passes ? { passes: job.passes } : {}),
    finishedAt: job.finishedAt,
    ...(job.result?.failed.length
      ? {
          // C2: the first MAX_FAILED_PAGES, with failedPagesTotal past it.
          ...cappedList('failedPages', job.result.failed, MAX_FAILED_PAGES, (failure) => ({
            pageId: failure.pageId,
            pass: failure.pass,
            message: failure.message,
          })),
        }
      : {}),
    ...(job.error ? { error: job.error } : {}),
  }
}

/** A view's state of its sheet files' jobs: the first of these any job is in. */
const VIEW_JOB_STATES: readonly IndexJobState[] = [
  'running',
  'failed',
  'cancelled',
  'no-text-layer',
  'not-a-drawing-set',
  'done',
]

/**
 * The jobs of the sheet files behind a view's pages (a view with no file of its own runs none;
 * `detect_regions` and the intake run them per sheet file), summed, with one row per file; null
 * when no file has one.
 */
function sheetFilesJob(target: PdfReadTarget, service: DrawingIndexService) {
  const files = [
    ...new Set(
      target.document.pages
        .map((page) => targetDocumentIdOf(target, page.id))
        .filter((documentId) => documentId !== target.documentId),
    ),
  ]
  const jobs = files
    .map((documentId) => service.status(documentId))
    .filter((job): job is IndexJobStatus => !!job)
  if (!jobs.length) return null
  const failed = jobs.flatMap((job) => job.result?.failed ?? [])
  return {
    state: VIEW_JOB_STATES.find((state) => jobs.some((job) => job.state === state))!,
    done: jobs.reduce((sum, job) => sum + job.done, 0),
    total: jobs.reduce((sum, job) => sum + job.total, 0),
    files: capList(jobs, MAX_LISTED_FILES).rows.map((job) => ({
      documentId: job.documentId,
      jobId: job.jobId,
      state: job.state,
      done: job.done,
      total: job.total,
      ...(job.error ? { error: job.error } : {}),
    })),
    ...(jobs.length > MAX_LISTED_FILES ? { moreFiles: jobs.length - MAX_LISTED_FILES } : {}),
    ...(failed.length
      ? {
          ...cappedList('failedPages', failed, MAX_FAILED_PAGES, (failure) => ({
            page: target.document.pages.findIndex((page) => page.id === failure.pageId) + 1,
            message: failure.message,
          })),
        }
      : {}),
  }
}

const getIndexStatusTool = (reader: PdfDocumentReader, service: DrawingIndexService) =>
  defineReadTool(reader, {
    name: 'get_index_status',
    title: 'Drawing index status',
    description:
      "The drawing index of a PDF: the analysis job (state running, done, canceled, failed, not-a-drawing-set or no-text-layer (the pages have no text: outlined, flattened or scanned); pages done of total; phase sheets while it first reads every page's title block, then pages) and, per pass, how many pages have a current entry, a partial one (areas a reader filled, not the whole pass), a stale one (an older pass version, read again on the next run) or none, with the page numbers of the stale and missing ones (first 50). On a project's Sheets tab (no file of its own) the job is its sheet files' jobs: their states (running first, then failed, canceled), done and total summed, and one row per file (documentId, jobId, state, done of total). The index is a cache of the PDF's file, shared by every document of the same file. jobIds (analyze_document's jobId, the jobs a tool's needsIndex names) answers only those jobs, across PDFs, with allDone, before any PDF is read (no documentId or open PDF needed).",
    effect: 'read',
    input: z.strictObject({
      documentId: documentIdField,
      jobIds: z
        .array(z.string().min(1))
        .min(1)
        .max(50)
        .optional()
        .describe(
          "Jobs to follow (analyze_document's jobId, needsIndex's jobs): only their states, across PDFs.",
        ),
    }),
    // C4, RY17: the jobs asked for, by id, whatever PDF each runs on, before any PDF is resolved.
    untargeted(input) {
      if (!input.jobIds) return null
      if (!drawingIndexStore()) return agentRefusal(NO_STORE)
      const jobs = input.jobIds.map((jobId) => {
        const job = service.job(jobId)
        // A sheet file in the background index queue.
        return job
          ? jobByIdOut(job)
          : (sheetIndexQueueJob(jobId) ?? { jobId, state: 'unknown' as const })
      })
      return agentOk<Record<string, unknown>>({
        jobs,
        allDone: jobs.every((job) => job.state === 'done'),
        ...(jobs.some((job) => job.state === 'unknown')
          ? {
              note: 'An unknown job is not the newest run of any PDF here (another page load, or replaced by a later run of its PDF): read get_index_status { documentId } of its PDF.',
            }
          : {}),
      })
    },
    async run(target) {
      const store = drawingIndexStore()
      if (!store) return agentRefusal(NO_STORE)
      const { document } = target
      // Each page's entries in its real file (a project's sheet files, never the view's).
      const keys = document.pages.map((page) => targetPageKey(target, page.id))
      const metasByFile = new Map<string, Awaited<ReturnType<typeof store.entries>>>()
      for (const key of keys)
        if (key && !metasByFile.has(key.fileKey))
          metasByFile.set(key.fileKey, await store.entries(key.fileKey))
      const metasOf = (i: number) => {
        const key = keys[i]
        return key
          ? (metasByFile.get(key.fileKey) ?? []).filter(
              (meta) => meta.sourceIndex === key.sourceIndex,
            )
          : []
      }
      const job = hasOwnFile(document)
        ? jobOut(service.status(target.documentId), document)
        : sheetFilesJob(target, service)
      const passes = ALL_PASSES.map((pass: IndexPass) => {
        const current: number[] = []
        const partial: number[] = []
        const stale: number[] = []
        const missing: number[] = []
        document.pages.forEach((_page, i) => {
          const own = metasOf(i).filter((meta) => meta.pass === pass)
          const now = own.find((meta) => meta.passVersion === PASS_VERSIONS[pass])
          if (now?.complete) current.push(i + 1)
          else if (now) partial.push(i + 1)
          else if (own.length) stale.push(i + 1)
          else missing.push(i + 1)
        })
        return {
          pass,
          ...((REQUEST_PASSES as readonly string[]).includes(pass) ? { onRequest: true } : {}),
          version: PASS_VERSIONS[pass],
          current: current.length,
          partial: partial.length,
          stale: stale.length,
          missing: missing.length,
          ...(stale.length ? cappedList('stalePages', stale, MAX_LISTED_PAGES) : {}),
          ...(missing.length && missing.length < document.pages.length
            ? cappedList('missingPages', missing, MAX_LISTED_PAGES)
            : {}),
        }
      })
      const indexed = document.pages.filter((_page, i) =>
        INDEX_PASSES.every((pass) =>
          metasOf(i).some(
            (meta) =>
              meta.pass === pass && meta.passVersion === PASS_VERSIONS[pass] && meta.complete,
          ),
        ),
      ).length
      return agentOk({
        documentId: target.documentId,
        store: store.available === 'persistent' ? 'persistent' : 'session',
        pageCount: document.pages.length,
        indexedPages: indexed,
        job,
        passes,
      })
    },
  })

// ── list_sheets { discipline, withViews } (was get_sheet_index) ─────────────────────────────

/**
 * `list_sheets { discipline }` (was `get_sheet_index`'s): whether a sheet is of the discipline
 * `wanted` names, a name, a label or a sheet prefix of `SET_DISCIPLINES`; every sheet when `wanted`
 * is absent.
 */
export function sheetDisciplineFilter(
  wanted: string | undefined,
): (sheet: { sheetNumber?: { text: string } | null }) => boolean {
  const text = wanted?.trim()
  const wantedName = text
    ? (parseDiscipline(text) ?? setDisciplineOf(text.toUpperCase()) ?? text.toLowerCase())
    : null
  return (sheet) => !wantedName || setDisciplineOf(sheet.sheetNumber?.text) === wantedName
}

/**
 * What `list_sheets { withViews: true }` adds to a sheet (was `get_sheet_index`'s answer): its
 * entry id, the document of its page when another file holds it (a project's sheet file), its
 * discipline from the number's prefix and its views from the index only (null: the page is not
 * indexed yet).
 */
export async function sheetWithViews(source: DrawingSource, sheet: SheetRead) {
  const discipline = setDisciplineOf(sheet.sheetNumber?.text)
  const page = source.pages[sheet.number - 1]
  // The ids of the page's real document: a project's sheet file's place.
  const sourceIndex =
    targetSourceIndexOf(source, page.id) ?? source.document.pages[sheet.number - 1].sourceIndex
  const documentId = targetDocumentIdOf(source, page.id)
  const views = await storedViewsOf(source, page, sheet)
  return {
    id: sheetEntryId(sourceIndex),
    ...(documentId !== source.documentId && { documentId }),
    discipline,
    views: views
      ? views.map((view) => ({
          id: view.id,
          entryId: viewEntryId(sourceIndex, view),
          number: view.number,
          title: view.title,
          kind: viewKindOf(view.title),
          level: viewLevelOf(view.title),
          scale: view.scale ? { ...scaleOut(view.scale)!, source: view.scale.source } : null,
          box: boxOut(view.boxMm),
        }))
      : null,
  }
}

/** Whether the drawing index's store is there (`list_sheets { withViews }`'s `indexed`). */
export const drawingIndexAvailable = (): boolean => !!drawingIndexStore()

/** The drawing index tools over `reader` and `service`. */
export const createPdfIndexTools = (
  reader: PdfDocumentReader,
  service: DrawingIndexService,
): AnyAgentTool[] =>
  [analyzeDocumentTool(reader, service), getIndexStatusTool(reader, service)] as AnyAgentTool[]
