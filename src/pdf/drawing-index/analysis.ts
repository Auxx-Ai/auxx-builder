/**
 * One analysis run of the drawing index: the cheap passes over a PDF's pages, filling the derived
 * store as the readers do (`./cache.ts`). The sheet pass reads the whole document first (the sheet
 * index); then page by page, the pages a person asked for first (`priorityPageIds`, read live while
 * the run walks), then the page in view, each pass that has no current entry. A page already
 * indexed is skipped, so a cancelled run resumes where it stopped, and a pass whose version changed
 * runs again for every page. Run as the `pdf.index` job (`./job.ts`).
 *
 * A page's text and linework are read once on the main thread (pdf.js parses in its worker); its
 * passes run over them in the `pdf.index-passes` job (`./page-passes.ts`, PDF rendering
 * performance plan `PRP-7`), in a worker where there is one, and the entries come back to be
 * written here, as the readers write them (`../agent/drawing-source.ts`, `../agent/drawing-tools.ts`),
 * so a reader reading through the store finds the same. Whether a pass is current is read from the
 * entry's meta or basis, not the page; a page's writes (and the sheet pass's) are held and written
 * in one step (`openIndexBatch`); the run yields between pages and a page's steps, and a
 * background run waits there while the view moves (`IndexRunContext.rest`). A pass that fails is
 * reported for its page and the page's other passes still run.
 *
 * With `auto` (on open, Q3) only a PDF whose title blocks are found on most pages is indexed,
 * judged on a sample of its first pages before anything is stored; one whose pages have no text
 * (outlined, flattened or scanned) reads as `no-text-layer`, not as no drawing set.
 *
 * The expensive passes (`shapes`, `spots`, `regions`) run only when a request names them, with the
 * cheap ones of each page; but a structural plan's sheet (`spotsByDefault`) runs `spots` with its
 * `levels` (RY11: the slab elevation of its level).
 *
 * Before the pages, what is current is read in one scan of the store's entries: a run with nothing
 * to compute ends without reporting progress, and one that has counts the current pages done.
 */
import { abortError } from '../../jobs/protocol'
import type { JobProgress, JobRunner } from '../../jobs'
import type { PdfTextRun } from '../../integrations/pdf'
import { isReaderClosed, releaseDrawingReads } from '../../integrations/pdf/drawing-reader'
import type { PdfPageText } from '../../integrations/pdf/text'
import { listSheets } from '../drawing/title-block'
import type { PdfReadTarget } from '../agent/document-reader-core'
import {
  type DrawingPageInfo,
  type DrawingSource,
  drawingSource,
  sheetIndex,
  storedSheetIndex,
} from '../agent/drawing-source'
import { areaScaleOf, type GridsReading, prepareArea } from '../agent/drawing-tools'
import {
  areaReading,
  drawingIndexStore,
  indexKey,
  indexWriteFailures,
  openIndexBatch,
  readIndexEntry,
  readIndexMeta,
  writeIndexEntry,
} from './cache'
import type { Attempt, PageArea, PageData, PagePassesOutput, PageTasks } from './page-passes'
import {
  ALL_PASSES,
  type AreaEntry,
  areasCoverViews,
  areaVariant,
  INDEX_PASSES,
  type IndexPass,
  hasTextLayer,
  PASS_VERSIONS,
  isDrawingSet,
  spotsByDefault,
  type TablesEntry,
  tablesBasis,
  type TagsEntry,
  tagsBasis,
  type ViewsEntry,
  viewsBasis,
} from './passes'
import type { CalloutsEntry } from './callout-resolver'
import { runPagePasses } from './passes-job'
import type { RegionsEntry } from './regions-pass'
import { regionEdgeInputFor, regionEdgesBasis } from './region-edges'
import type { SetRegionEdges } from '../../persistence/set-region-edges'
import { DEFAULT_MARK_PATTERN } from '../drawing/marks'

/** What a run indexes. */
export interface IndexRunRequest {
  /** Pages to index (ids), in order; absent: every page. */
  pageIds?: string[]
  /**
   * Passes to run (the sheet pass always runs first); absent: every cheap pass. The expensive
   * ones (`shapes`, `spots`) run only when named.
   */
  passes?: IndexPass[]
  /**
   * Passes of some pages in place of `passes` (each of them among the pages): a run that took over
   * another runs a pass one of them asked of some pages on those only.
   */
  pagePasses?: Record<string, IndexPass[]>
  /** The page in view: indexed first, after `priorityPageIds`. */
  firstPageId?: string | null
  /**
   * Pages a person is waiting for, most wanted first: ahead of every other page of the run, the
   * page in view too. Pages the run does not cover are ignored. A hint of order, so a run with the
   * same pages and passes is the same run (`IndexRunContext.priority` moves them up while it goes).
   */
  priorityPageIds?: string[]
  /** Started on open (Q3): only a drawing set is indexed. */
  auto?: boolean
  /**
   * The edge rules of the document's set (ignored lines, annotation layer names), which the regions
   * pass reads with; the service fills them in. A page's regions entry read with other rules is
   * read again.
   */
  regionEdges?: SetRegionEdges
}

export interface IndexRunResult {
  /**
   * `not-a-drawing-set`: an `auto` run found title blocks on too few pages and stored nothing;
   * `no-text-layer`: an `auto` run found no text on most pages and stored nothing.
   */
  state: 'done' | 'not-a-drawing-set' | 'no-text-layer' | 'no-store'
  /** Pages the run covered. */
  pages: number
  /** Pages at least one pass was computed for (the others were current already). */
  computed: number
  /** Passes of pages that could not be read, with why (the page's other passes still ran). */
  failed: { pageId: string; pass?: IndexPass; message: string }[]
  /**
   * Where the entries went, when not as they should (absent: stored): `session` when the store
   * runs on memory for the page, with `note` saying why, and the entries it failed to store.
   */
  storage?: { available: 'persistent' | 'session' | 'none'; unsaved: number; note: string | null }
}

/** Pages an `auto` run samples to judge whether the PDF is a drawing set. */
export const DRAWING_SET_SAMPLE = 12

const yieldToPage = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** `pages` with those of `pageIds` first, in that order; the others as given. */
function raised<Page extends { id: string }>(
  pages: readonly Page[],
  pageIds: readonly string[],
): Page[] {
  const up = new Set(pageIds)
  return [
    ...[...up].flatMap((id) => pages.filter((page) => page.id === id)),
    ...pages.filter((page) => !up.has(page.id)),
  ]
}

/**
 * The pages of `request` in run order: the pages asked for (`priorityPageIds`), the page in view,
 * then the rest as given.
 */
export function runOrder(
  pages: readonly DrawingPageInfo[],
  request: Pick<IndexRunRequest, 'pageIds' | 'firstPageId' | 'priorityPageIds'>,
): DrawingPageInfo[] {
  const wanted = request.pageIds
    ? request.pageIds.flatMap((id) => pages.filter((page) => page.id === id))
    : [...pages]
  return raised(wanted, [
    ...(request.priorityPageIds ?? []),
    ...(request.firstPageId ? [request.firstPageId] : []),
  ])
}

/**
 * Whether an `auto` run indexes the PDF: its stored sheet index, else a sample of its pages; a PDF
 * that is no drawing set because its sample has no text reads as `no-text-layer`.
 */
async function drawingSetStatus(
  source: DrawingSource,
  signal: AbortSignal,
): Promise<'drawing-set' | 'not-a-drawing-set' | 'no-text-layer'> {
  const sample = source.pages.slice(0, DRAWING_SET_SAMPLE)
  const read = async () => {
    const pages = []
    for (const page of sample) {
      if (signal.aborted) throw abortError()
      pages.push({
        pageId: page.id,
        number: page.number,
        widthMm: page.widthMm,
        heightMm: page.heightMm,
        runs: await source.text(page.id),
      })
    }
    return pages
  }
  const stored = await storedSheetIndex(source)
  if (stored && isDrawingSet(stored)) return 'drawing-set'
  const pages = await read()
  if (!stored && isDrawingSet(listSheets(pages))) return 'drawing-set'
  return hasTextLayer(pages) ? 'not-a-drawing-set' : 'no-text-layer'
}

/** Whether page `pageId` has a current, complete entry of `pass` (its meta: no value read). */
async function hasEntry(source: DrawingSource, pageId: string, pass: IndexPass) {
  const store = drawingIndexStore()
  const key = indexKey(source.document, pageId, pass)
  if (!store || !key) return false
  return !!(await readIndexMeta(key))?.complete
}

/** A pass the analysis runs (every pass but the stored ones). */
type AnalysisPass = (typeof ALL_PASSES)[number]

/**
 * The page passes (not the sheet pass) of `passes` (absent: every cheap pass). A stored pass
 * (`STORED_PASSES`: `text`) is never the analysis's.
 */
const pagePassesOf = (passes: readonly IndexPass[] | undefined) =>
  ALL_PASSES.filter(
    (pass): pass is Exclude<AnalysisPass, 'sheet'> =>
      pass !== 'sheet' &&
      (passes ? passes.includes(pass) : (INDEX_PASSES as readonly string[]).includes(pass)),
  )

/**
 * The pages of `pages` current for their passes, from one scan of the store's entries: each pass
 * has a complete entry at its version, written since the newest sheet entry (the views, tables and
 * tags are read against the sheets). A page asked for its regions is never current here (they are
 * read against the set's edge rules, `indexPage` reads them); nor one of a store that fails.
 */
async function currentPages(
  source: DrawingSource,
  pages: readonly DrawingPageInfo[],
  passesOf: (page: DrawingPageInfo) => readonly IndexPass[],
): Promise<Set<string>> {
  const store = drawingIndexStore()
  const assetId = source.document.source?.assetId
  const current = new Set<string>()
  if (!store || !assetId) return current
  const metas = await store.entries(assetId).catch(() => [])
  const complete = metas.filter(
    (meta) => meta.complete && meta.passVersion === PASS_VERSIONS[meta.pass as IndexPass],
  )
  const sheetsAt = complete.reduce(
    (newest, meta) => (meta.pass === 'sheet' ? Math.max(newest, meta.writtenAt) : newest),
    0,
  )
  const stored = new Set(
    complete
      .filter((meta) => meta.writtenAt >= sheetsAt)
      .map((meta) => `${meta.sourceIndex}|${meta.pass}`),
  )
  for (const page of pages) {
    const passes = passesOf(page)
    const sourceIndex = source.document.pages.find((item) => item.id === page.id)?.sourceIndex
    if (sourceIndex === undefined || passes.includes('regions')) continue
    if (passes.every((pass) => stored.has(`${sourceIndex}|${pass}`))) current.add(page.id)
  }
  return current
}

/** The passes a page computes (not current in the store). */
interface PageWork {
  views: boolean
  tables: boolean
  callouts: boolean
  grids: boolean
  levels: boolean
  tags: boolean
  shapes: boolean
  spots: boolean
  regions: boolean
}

let nextPageKey = 1

/**
 * Indexes one page: what is current is read from the store (nothing of the page read), the page's
 * text and linework are read once, and the passes run over them in the `pdf.index-passes` job
 * (`./passes-job.ts`, a worker where there is one): the views (with the tables and callouts) first
 * when they are not current, since the areas of the grids and levels, the tags and the passes run
 * on request read them; then the rest. The entries are written as the readers write them, so a
 * reader reading through the store finds the same. `computed`: a pass computed (was not current).
 */
async function indexPage(
  target: PdfReadTarget,
  page: DrawingPageInfo,
  passes: readonly Exclude<AnalysisPass, 'sheet'>[],
  context: {
    signal: AbortSignal
    runner?: JobRunner
    pause: () => Promise<void>
    regionEdges?: SetRegionEdges
  },
): Promise<{ computed: boolean; failed: Map<IndexPass, string> }> {
  const { signal, runner } = context
  // The page's text is read once for every pass and area.
  const texts = new Map<string, Promise<PdfPageText>>()
  const source = drawingSource({
    ...target,
    pageText: (pageId) => {
      let text = texts.get(pageId)
      if (!text) texts.set(pageId, (text = target.pageText(pageId)))
      return text
    },
  })
  const { document } = source
  const keyOf = (pass: IndexPass) => indexKey(document, page.id, pass)
  const sheets = await sheetIndex(source)
  const sheet = sheets.sheets[page.number - 1]
  const sourceIndex = document.pages.find((item) => item.id === page.id)!.sourceIndex
  const asked = new Set<IndexPass>(passes)
  const failed = new Map<IndexPass, string>()
  /** Passes that computed (were not current), once they did not fail. */
  const fresh = new Set<IndexPass>()

  // What is current: the views and tables by their basis, as the readers read them through.
  const storedViews = await readIndexEntry<ViewsEntry>(keyOf('views'))
  let views =
    storedViews && storedViews.value.basis === viewsBasis(sheet) ? storedViews.value.views : null
  let viewsError: string | null = null
  if (asked.has('views') && !(await hasEntry(source, page.id, 'views'))) fresh.add('views')
  const work: PageWork = {
    views: false,
    tables: false,
    callouts: false,
    grids: false,
    levels: false,
    tags: false,
    shapes: false,
    spots: false,
    regions: false,
  }
  if (asked.has('tables')) {
    if (!(await hasEntry(source, page.id, 'tables'))) fresh.add('tables')
    const stored = await readIndexEntry<TablesEntry>(keyOf('tables'))
    work.tables = !stored || stored.value.basis !== tablesBasis(sheet)
  }
  for (const pass of ['grids', 'levels', 'shapes', 'spots', 'regions'] as const)
    if (asked.has(pass)) work[pass] = !(await hasEntry(source, page.id, pass))
  // Re-read views can have moved (a new title block): the grids and levels follow them, or a view's
  // grids are lost and it stands unaligned. Only the areas not in the store are read (`missing`).
  for (const pass of ['grids', 'levels'] as const) {
    if (!asked.has(pass) || work[pass]) continue
    const stored = views && (await readIndexEntry<AreaEntry<unknown>>(keyOf(pass)))
    work[pass] = !views || !areasCoverViews(stored?.value.variants, views)
  }
  // The regions entry is current only against the set's edge rules it was read with.
  let regionEdges = regionEdgeInputFor(context.regionEdges, document.documentId, page.id)
  if (asked.has('regions') && !work.regions) {
    const stored = await readIndexEntry<RegionsEntry>(keyOf('regions'))
    work.regions = (stored?.value.basis ?? '') !== regionEdgesBasis(regionEdges)
  }
  if (asked.has('tags')) {
    const stored = await readIndexEntry<TagsEntry>(keyOf('tags'))
    work.tags = !(stored?.meta.complete && stored.value.basis === tagsBasis(sheets))
  }
  if (asked.has('callouts')) {
    // The raw candidates are of the page alone: current once complete.
    const stored = await readIndexEntry<CalloutsEntry>(keyOf('callouts'))
    work.callouts = !stored?.meta.complete
  }
  const later = work.grids || work.levels || work.tags || work.shapes || work.spots || work.regions
  work.views = !views && (asked.has('views') || later)
  const toCompute = (Object.keys(work) as (keyof PageWork)[]).filter((pass) => work[pass])
  // The views and tables count as computed when they had no entry, as their readers read through.
  for (const pass of toCompute) if (pass !== 'views' && pass !== 'tables') fresh.add(pass)
  if (!toCompute.length) return { computed: fresh.size > 0, failed }

  // Read the page: its text, and its linework once (with the painted paths for the passes run on
  // request) when a pass reads it.
  const failAll = (message: string) => {
    for (const pass of toCompute)
      if (pass !== 'views' || asked.has('views')) failed.set(pass, message)
  }
  let runs: readonly PdfTextRun[]
  try {
    runs = await source.text(page.id)
  } catch (error) {
    if (signal.aborted) throw abortError()
    if (isReaderClosed(error)) throw error
    failAll(messageOf(error))
    return { computed: false, failed }
  }
  const paths = work.shapes || work.spots || work.regions
  const data: PageData = {
    sourceIndex,
    widthMm: page.widthMm,
    heightMm: page.heightMm,
    runs,
    linework: null,
    lineworkError: null,
  }
  if (work.views || work.tables || work.grids || work.levels || paths)
    try {
      data.linework = await source.linework(page.id, paths)
    } catch (error) {
      if (isReaderClosed(error)) throw error
      data.lineworkError = messageOf(error)
    }
  if (work.regions && data.linework?.groups.length) {
    // S8: the layer names of the page's own file (a project's sheet file, not the view's), so
    // annotation layers are found by name.
    const layers = await target
      .contentOf(page.id)
      .then((content) => content.reader.layers())
      .catch(() => [])
    regionEdges = regionEdgeInputFor(
      context.regionEdges,
      document.documentId,
      page.id,
      Object.fromEntries(layers.map((layer) => [layer.id, layer.name])),
    )
  }
  if (signal.aborted) throw abortError()
  // The page goes with the first step; the worker keeps it for the second.
  const key = `${document.documentId}:${page.id}:${nextPageKey++}`
  let sent = false
  const run = async (tasks: PageTasks, keep: boolean): Promise<PagePassesOutput> => {
    const options = { signal, ...(runner ? { runner } : {}) }
    const output = await runPagePasses({ key, keep, tasks, ...(sent ? {} : { data }) }, options)
    sent = true
    // Not kept (a new worker): sent again.
    return output.missing ? runPagePasses({ key, keep, tasks, data }, options) : output
  }
  const settle = <T>(pass: IndexPass, result: Attempt<T> | undefined): T | null => {
    if (!result) return null
    if ('error' in result) {
      failed.set(pass, result.error)
      return null
    }
    return result.value
  }
  const writeTables = (result: PagePassesOutput['tables']) => {
    const value = settle('tables', result)
    if (value) return writeIndexEntry(keyOf('tables'), { basis: tablesBasis(sheet), ...value })
  }
  const writeCallouts = (result: PagePassesOutput['callouts']) => {
    const candidates = settle('callouts', result)
    if (candidates) return writeIndexEntry(keyOf('callouts'), candidates satisfies CalloutsEntry)
  }

  // The views first when they are not current, with the passes that do not read them.
  let tablesDone = false
  if (work.views) {
    const output = await run(
      {
        sheet,
        views: true,
        ...(work.tables ? { tables: true as const } : {}),
        ...(work.callouts ? { callouts: true as const } : {}),
      },
      later,
    )
    if (output.views && 'value' in output.views) {
      views = output.views.value
      await writeIndexEntry(keyOf('views'), {
        basis: viewsBasis(sheet),
        views,
      } satisfies ViewsEntry)
    } else {
      viewsError = output.views && 'error' in output.views ? output.views.error : 'No views.'
      if (asked.has('views')) failed.set('views', viewsError)
    }
    await writeTables(output.tables)
    await writeCallouts(output.callouts)
    tablesDone = true
    if (!later) return { computed: [...fresh].some((pass) => !failed.has(pass)), failed }
    if (signal.aborted) throw abortError()
    await context.pause()
  }

  // The areas the grids and levels read: the whole page, then each view, as read_grids and
  // read_levels read them by default; those already in the store are kept.
  const gridAreas: PageArea[] = []
  const levelAreas: PageArea[] = []
  if ((work.grids || work.levels) && !views) {
    if (work.grids) failed.set('grids', viewsError!)
    if (work.levels) failed.set('levels', viewsError!)
  } else if (work.grids || work.levels) {
    try {
      for (const view of [undefined, ...views!.map((item) => item.id)]) {
        const prepared = await prepareArea(source, { pageId: page.id, view }, false)
        if (typeof prepared === 'string') continue
        gridAreas.push({
          variant: areaVariant(prepared.area, areaScaleOf(prepared.scale), null),
          area: prepared.area,
          scale: areaScaleOf(prepared.scale),
        })
        levelAreas.push({
          variant: areaVariant(prepared.area, prepared.scale?.ratio ?? null),
          area: prepared.area,
          scale: areaScaleOf(prepared.scale),
        })
      }
    } catch (error) {
      if (signal.aborted) throw abortError()
      if (work.grids) failed.set('grids', messageOf(error))
      if (work.levels) failed.set('levels', messageOf(error))
    }
  }
  const missing = async (pass: 'grids' | 'levels', areas: PageArea[]) => {
    const variants = (await readIndexEntry<AreaEntry<unknown>>(keyOf(pass)))?.value.variants ?? {}
    const seen = new Set(Object.keys(variants))
    return areas.filter((area) => !seen.has(area.variant) && seen.add(area.variant))
  }
  const readsGrids = work.grids && !failed.has('grids')
  const readsLevels = work.levels && !failed.has('levels')
  const storedGrids =
    (await readIndexEntry<AreaEntry<GridsReading>>(keyOf('grids')))?.value.variants ?? null
  for (const pass of ['shapes', 'spots', 'regions'] as const)
    if (work[pass] && !views) failed.set(pass, viewsError!)
  const tasks: PageTasks = {
    sheet,
    sheets,
    pageViews: views,
    storedGrids,
    ...(work.tables && !tablesDone ? { tables: true as const } : {}),
    ...(work.callouts && !tablesDone ? { callouts: true as const } : {}),
    ...(readsGrids
      ? { grids: { areas: await missing('grids', gridAreas), stored: storedGrids } }
      : {}),
    ...(readsLevels ? { levels: await missing('levels', levelAreas) } : {}),
    ...(work.tags ? { tags: true as const } : {}),
    ...(work.shapes && views ? { shapes: true as const } : {}),
    ...(work.spots && views ? { spots: true as const } : {}),
    ...(work.regions && views
      ? {
          regions:
            regionEdges.ignore || regionEdges.annotationLayers || regionEdges.layerNames
              ? { edges: regionEdges }
              : (true as const),
        }
      : {}),
  }
  const output = await run(tasks, false)
  if (!tablesDone) {
    await writeTables(output.tables)
    await writeCallouts(output.callouts)
  }
  // The areas as the readers add them (`areaReading`), then the entry complete.
  const writeAreas = async (pass: 'grids' | 'levels', areas: PageArea[]) => {
    const results = output[pass] ?? []
    try {
      for (const [i, area] of areas.entries()) {
        const result = results[i]
        if (!result) break
        const reading = await areaReading(document, page.id, pass, area.variant, async () => {
          if ('error' in result) throw new Error(result.error)
          return result.value
        })
        if (typeof reading === 'string') throw new Error(reading)
      }
      const key = keyOf(pass)
      const entry = await readIndexEntry<AreaEntry<unknown>>(key)
      await writeIndexEntry(key, { variants: entry?.value.variants ?? {} }, true)
    } catch (error) {
      failed.set(pass, messageOf(error))
    }
  }
  if (tasks.grids) await writeAreas('grids', tasks.grids.areas)
  if (tasks.levels) await writeAreas('levels', tasks.levels)
  const tags = settle('tags', output.tags)
  if (tags)
    await writeIndexEntry(keyOf('tags'), {
      pattern: DEFAULT_MARK_PATTERN,
      basis: tagsBasis(sheets),
      tags,
    } satisfies TagsEntry)
  for (const pass of ['shapes', 'spots', 'regions'] as const) {
    const value = settle<unknown>(pass, output[pass])
    if (value) await writeIndexEntry(keyOf(pass), value)
  }
  return { computed: [...fresh].some((pass) => !failed.has(pass)), failed }
}

/** How a run is driven besides its request. */
export interface IndexRunContext {
  signal: AbortSignal
  progress?: JobProgress
  /**
   * Waited on before the sheet pass, each page and a page's second step: the background run's wait
   * while the view moves (`../workspace/view-motion.ts`). Rejects with an `AbortError` on `signal`.
   * Absent: no wait (a run asked for).
   */
  rest?: (signal: AbortSignal) => Promise<void>
  /** Where the passes run (`pdf.index-passes`); default the app's runner. */
  runner?: JobRunner
  /**
   * Called as each page is finished, with its passes that failed (empty: every pass current): a
   * caller waiting for some pages need not wait for the whole run.
   */
  onPage?: (pageId: string, failed: { pass: IndexPass; message: string }[]) => void
  /** The run reads the sheet pass (every page's title block), then walks the pages (`R2`). */
  onPhase?: (phase: 'sheets' | 'pages') => void
  /**
   * The pages to take next, read before each page: a page turned to while the run goes moves up
   * without stopping it. Absent: `request.priorityPageIds` alone.
   */
  priority?: () => readonly string[]
}

/**
 * Indexes `target` as `request` asks; progress is per page. Rejects with an `AbortError`. When the
 * run ends, done or not, what the drawing readers hold between reads is released (PDFium's
 * document in its worker, docs/plans/editor/pdf-pdfium-reader.md decision 6); a reader still
 * reading for another run releases once its read is done, and opens again on its next read.
 */
export async function indexDocument(
  target: PdfReadTarget,
  request: IndexRunRequest,
  context: IndexRunContext,
): Promise<IndexRunResult> {
  try {
    return await runIndex(target, request, context)
  } finally {
    releaseDrawingReads()
  }
}

async function runIndex(
  target: PdfReadTarget,
  request: IndexRunRequest,
  context: IndexRunContext,
): Promise<IndexRunResult> {
  const { signal, progress, rest, runner } = context
  // Let the page draw and take input; a background run also waits for the view to rest.
  const pause = async () => {
    await yieldToPage()
    if (rest) await rest(signal)
    if (signal.aborted) throw abortError()
  }
  const source = drawingSource(target)
  const order = runOrder(source.pages, request)
  const result: IndexRunResult = { state: 'done', pages: order.length, computed: 0, failed: [] }
  if (!drawingIndexStore()) return { ...result, state: 'no-store' }
  if (request.auto) {
    if (rest) await pause()
    const status = await drawingSetStatus(source, signal)
    if (status !== 'drawing-set') return { ...result, state: status, pages: 0 }
  }
  if (signal.aborted) throw abortError()
  if (rest) await pause()
  const failuresBefore = indexWriteFailures().count
  // The sheet pass: the whole document's title blocks, read through (stored when computed), its
  // entries written in one step.
  context.onPhase?.('sheets')
  const sheetBatch = openIndexBatch()
  let sheets: Awaited<ReturnType<typeof sheetIndex>>
  try {
    sheets = await sheetIndex(source)
  } finally {
    await sheetBatch.close()
  }
  const requested = pagePassesOf(request.passes)
  const passesOf = (page: DrawingPageInfo) => {
    const own = request.pagePasses?.[page.id]
    const passes = own ? pagePassesOf(own) : requested
    // RY11: a structural plan's levels come with its spot elevations (its slab's elevation).
    return passes.includes('levels') &&
      !passes.includes('spots') &&
      spotsByDefault(sheets.sheets[page.number - 1])
      ? pagePassesOf([...passes, 'spots'])
      : passes
  }
  // What is current, read once: the progress starts at it, and only the rest is walked.
  const current = await currentPages(source, order, passesOf)
  context.onPhase?.('pages')
  for (const pageId of current) context.onPage?.(pageId, [])
  let todo = order.filter((page) => !current.has(page.id))
  if (todo.length) progress?.(current.size, order.length)
  let walked = 0
  while (todo.length) {
    if (signal.aborted) throw abortError()
    if (rest) await pause()
    // After the wait: the page a person turned to meanwhile goes next.
    if (context.priority) todo = raised(todo, context.priority())
    const page = todo.shift()!
    const passes = passesOf(page)
    const batch = openIndexBatch()
    const failed: { pass: IndexPass; message: string }[] = []
    try {
      const done = await indexPage(target, page, passes, {
        signal,
        pause,
        ...(runner ? { runner } : {}),
        ...(request.regionEdges ? { regionEdges: request.regionEdges } : {}),
      }).catch((error: unknown) => {
        if (signal.aborted) throw abortError()
        // Every page after it would fail the same way: the service starts the run again.
        if (isReaderClosed(error)) throw error
        // The page could not be read or its passes not run (a worker that failed): tried again
        // on the next run.
        return { computed: false, failed: new Map(passes.map((pass) => [pass, messageOf(error)])) }
      })
      for (const pass of passes) {
        const message = done.failed.get(pass)
        if (message !== undefined) {
          result.failed.push({ pageId: page.id, pass, message })
          failed.push({ pass, message })
        }
      }
      if (done.computed) result.computed++
    } finally {
      // What the page's passes computed is kept, a cancelled page's too.
      await batch.close()
    }
    // Once its entries are written.
    context.onPage?.(page.id, failed)
    progress?.(current.size + ++walked, order.length)
    // Let the page draw and take input between pages.
    await yieldToPage()
  }
  const store = drawingIndexStore()
  const unsaved = indexWriteFailures().count - failuresBefore
  if (store && (unsaved > 0 || store.available !== 'persistent'))
    result.storage = {
      available: store.available,
      unsaved,
      note:
        store.note ??
        (unsaved > 0
          ? `${unsaved} index entr${unsaved === 1 ? 'y' : 'ies'} could not be stored: ${indexWriteFailures().message}`
          : null),
    }
  return result
}
