import { PdfReaderClosedError } from '../../integrations/pdf/drawing-reader'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerAgentHost, registerAgentTools, runAgentTool } from '../../agent/core/registry'
import type { PdfTextRun } from '../../integrations/pdf'
import { noJoinedLines, type PageLinework } from '../../integrations/pdf/linework'
import type { PdfReader } from '../../integrations/pdf/reader'
import {
  browserJobRunner,
  inProcessJobRunner,
  JobRegistry,
  type JobRunner,
  type JobWorkerPort,
  type JobWorkerScope,
  serveJobs,
} from '../../jobs'
import type { JobRequest, JobResponse } from '../../jobs/protocol'
import {
  DrawingIndexStore,
  MemoryDrawingIndexBackend,
  memoryDrawingIndexStore,
} from '../../persistence/drawing-index-store'
import { createPdfReadTools, PDF_READ_TOOL_GROUP } from '../agent/document-read-tools'
import { createPdfDocumentReader } from '../agent/document-reader'
import { type PdfReadTarget } from '../agent/document-reader-core'
import { drawingSource, forgetSheetIndexes, sheetIndex } from '../agent/drawing-source'
import { areaScaleOf, createPdfDrawingTools, gridsOf } from '../agent/drawing-tools'
import { createPdfAgentHost } from '../agent/host'
import { createPdfIndexTools } from '../agent/index-tools'
import { createPdfSheetTools } from '../agent/sheet-tools'
import { PdfHistory, runPdfCommand } from '../commands/history'
import type { DrawingLine } from '../drawing/frame'
import {
  framingPlan,
  line,
  rectangle,
  run as phraseRun,
  SHEET,
  textRun,
  titleBlockRuns,
} from '../drawing/test-fixtures'
import { listSheets } from '../drawing/title-block'
import { createPdfDocument } from '../model/factory'
import type { PdfDocument } from '../model/document'
import { indexDocument, runOrder } from './analysis'
import { readDocumentIndex } from './index-view'
import {
  configureDrawingIndex,
  dropStandInIndexEntries,
  indexKey,
  indexWriteFailures,
  openIndexBatch,
  writeIndexEntry,
} from './cache'
import { NO_OWN_FILE_MESSAGE, PROJECT_VIEW_SOURCE } from '../store/project-view-source'
import { calloutReading } from './callout-reading'
import { type CalloutsEntry, readCallouts } from './callout-resolver'
import {
  disciplineOf,
  entryId,
  INDEX_PASSES,
  isDrawingSet,
  MAX_AREA_VARIANTS,
  PASS_VERSIONS,
  maxSideAt,
  readTags,
  sheetContext,
  sheetEntryOf,
  sheetIndexOf,
  tagExclusionsOf,
  viewKindOf,
  viewLevelOf,
  withVariant,
} from './passes'
import { DrawingIndexService, type IndexJobStatus } from './service'
import { areaGrids, createPagePassesJob, INDEX_PASSES_JOB } from './page-passes'
import { createPdfViewMotion, type PdfViewMotion } from '../workspace/view-motion'
import { deferred } from '../../test-support/async'

/*
 * The drawing index of DI-0 over a synthetic three-sheet set (as the drawing readers' own tests):
 * S0.01 (notes, a callout to S2.09, a tag), S2.09 (a framing plan with gridlines 1-3, A-B and an
 * unruled level list) and S3.11 (two titled sections and a ruled schedule). Every reader answers
 * the same with the store as without it, reads the pages once, and the job indexes, resumes and
 * reports what is stale.
 */

const ASSET = 'c'.repeat(64)
const notes = (x: number, y: number) =>
  Array.from({ length: 10 }, (_, i) => textRun(`NOTE ${i}`, x, y - i * 5, 2.5))
const border = rectangle(20, 20, 894, 590)
const plan = framingPlan()

const scheduleLines = [
  line(500, 560, 600, 560),
  line(500, 560, 500, 550),
  line(600, 560, 600, 550),
  ...[550, 540, 534, 528, 522].map((y) => line(500, y, 600, y)),
  ...[500, 530, 600].map((x) => line(x, 522, x, 550)),
]
const scheduleRuns = [
  textRun('WALL SCHEDULE', 520, 553, 3),
  textRun('MARK', 502, 543, 2.5),
  textRun('REINFORCING', 532, 543, 2.5),
  ...['V1', 'V2', 'V3'].flatMap((mark, i) => [
    textRun(mark, 502, 536 - i * 6, 2.5),
    textRun(`#${6 + i} @ 12"`, 532, 536 - i * 6, 2.5),
  ]),
]

function lineworkOf(pageIndex: number, lines: readonly DrawingLine[]): PageLinework {
  const n = lines.length
  return {
    pageIndex,
    segmentCount: n,
    coords: Float64Array.from(lines.flatMap(({ a, b }) => [a.x, a.y, b.x, b.y])),
    segmentGroups: new Int32Array(n).fill(-1),
    segmentArcs: new Int32Array(n).fill(-1),
    segmentFlags: new Uint8Array(n).fill(3),
    arcs: [],
    groups: [],
    ...noJoinedLines(n),
    tooDense: false,
  }
}

const PAGES: Record<string, { runs: PdfTextRun[]; linework: (index: number) => PageLinework }> = {
  p1: {
    runs: [
      ...titleBlockRuns({ number: 'S0.01', title: ['DRAWING LIST'] }),
      ...notes(100, 400),
      textRun('SEE S2.09', 300, 300, 3),
      textRun('C1', 400, 300, 3),
    ],
    linework: (index) => lineworkOf(index, border),
  },
  p2: {
    runs: [
      ...titleBlockRuns({
        number: 'S2.09',
        title: ['LEVEL 9-17', 'FRAMING PLAN'],
        scale: '1/8" = 1\'-0"',
      }),
      ...plan.runs,
      ...[9, 10, 11].flatMap((level, i) => [
        textRun(`LEVEL ${level}`, 469, 139.5 - i * 6.2, 4.6),
        textRun(`${level * 10 + 1}' - 0"`, 489.2, 139.5 - i * 6.2, 4.6),
      ]),
      ...notes(300, 400),
    ],
    linework: () => plan.linework,
  },
  p3: {
    runs: [
      ...titleBlockRuns({
        number: 'S3.11',
        title: ['SHEAR WALL', 'SECTIONS'],
        scale: 'As indicated',
      }),
      textRun('16', 40, 38, 6),
      textRun('SECTION - LEVEL B8', 50, 42, 6),
      textRun('1/4" = 1\'-0"', 50, 35, 3),
      textRun('18', 440, 38, 6),
      textRun('SECTION - LEVEL B7', 450, 42, 6),
      textRun('1/4" = 1\'-0"', 450, 35, 3),
      ...notes(100, 380),
      ...scheduleRuns,
    ],
    linework: (index) =>
      lineworkOf(index, [
        ...border,
        line(38, 40.5, 380, 40.5),
        line(438, 40.5, 780, 40.5),
        ...rectangle(60, 80, 350, 400),
        ...rectangle(460, 80, 780, 300),
        ...scheduleLines,
      ]),
  },
}

let history: PdfHistory
let textReads: string[]
let lineworkReads: number[]
let store: DrawingIndexStore
let backend: MemoryDrawingIndexBackend
let service: DrawingIndexService
let target: PdfReadTarget
const cleanups: (() => void)[] = []

function makeDocument(): PdfDocument {
  const document = createPdfDocument({
    assetId: ASSET,
    fileName: 'Structural.pdf',
    byteLength: 10,
    pageCount: 3,
    pages: [0, 1, 2].map((sourceIndex) => ({ sourceIndex, ...SHEET, rotation: 0 as const })),
    documentId: 'set-1',
  })
  document.pages.forEach((page, i) => {
    page.id = `p${i + 1}`
  })
  return document
}

function setUp(options: { store?: boolean; pages?: typeof PAGES } = {}) {
  const pages = options.pages ?? PAGES
  forgetSheetIndexes()
  history = new PdfHistory(makeDocument())
  textReads = []
  lineworkReads = []
  backend = new MemoryDrawingIndexBackend()
  store = memoryDrawingIndexStore(backend)
  if (options.store !== false) cleanups.push(configureDrawingIndex(store))
  const host = createPdfAgentHost({
    document: () => history.document,
    history: () => history,
    busy: () => null,
    activeTool: () => null,
    run: (mutate, opts) => runPdfCommand(history, mutate, opts),
    undo: () => !!history.undo(),
    redo: () => !!history.redo(),
    selection: () => [],
    select: () => {},
    activePageId: () => 'p1',
    author: () => 'Agent Ann',
    pageText: async (pageId) => {
      textReads.push(pageId)
      return { pageIndex: Number(pageId.slice(1)) - 1, runs: pages[pageId].runs }
    },
    renderPage: async () => ({ png: new Uint8Array(), width: 1, height: 1 }),
    reader: async () =>
      ({
        linework: async (index: number) => {
          lineworkReads.push(index)
          return pages[`p${index + 1}`].linework(index)
        },
      }) as unknown as PdfReader,
  })
  const reader = createPdfDocumentReader({
    library: { entries: async () => [], readPdf: async () => null, bytes: async () => null },
    openPdfs: () => null,
  })
  service = new DrawingIndexService({
    resolve: (id) => reader.target(host, id),
    runner: inProcessJobRunner(),
  })
  cleanups.push(() => service.dispose())
  cleanups.push(() => reader.dispose())
  cleanups.push(
    registerAgentTools(PDF_READ_TOOL_GROUP, [
      ...createPdfReadTools(reader),
      ...createPdfSheetTools(reader),
      ...createPdfDrawingTools(reader),
      ...createPdfIndexTools(reader, service),
    ]),
  )
  cleanups.push(registerAgentHost(host))
  return reader.target(host, undefined).then((found) => {
    if ('refusal' in found) throw new Error(found.refusal)
    target = found
  })
}

beforeEach(() => setUp())
afterEach(() => {
  while (cleanups.length) cleanups.pop()!()
})

async function call<T = Record<string, unknown>>(name: string, input?: unknown): Promise<T> {
  const result = await runAgentTool(name, input)
  if (!result.ok) throw new Error(`${name} refused: ${result.reason}`)
  return result.value as T
}

/** Every reader the index serves, with the inputs an agent gives them. */
const READS: [string, Record<string, unknown>][] = [
  ['list_sheets', { evidence: true }],
  ['list_views', { page: 'S3.11' }],
  ['list_views', { page: 2 }],
  ['read_table', { page: 3 }],
  ['read_table', { page: 3, interpret: 'column-schedule' }],
  ['read_grids', { page: 'S2.09' }],
  ['read_grids', { page: 'S2.09', origin: ['1', 'A'] }],
  ['read_levels', { page: 'S2.09' }],
  ['locate_marks', { page: 'S2.09' }],
  ['resolve_reference', { text: '16/S3.11' }],
]

const readAll = async () => {
  const out: unknown[] = []
  for (const [name, input] of READS) out.push(await runAgentTool(name, input))
  return out
}

type Status = {
  job: { state: string; done: number; total: number } | null
  indexedPages: number
  passes: {
    pass: string
    onRequest?: boolean
    current: number
    partial: number
    stale: number
    missing: number
  }[]
}

describe('the drawing index (DI-0)', () => {
  it('the readers answer the same with the store, without it, and from it', async () => {
    while (cleanups.length) cleanups.pop()!()
    await setUp({ store: false })
    const plain = await readAll()
    // The fixture reads as data: gridlines, levels and a table.
    const value = (i: number) => (plain[i] as { value: Record<string, unknown[]> }).value
    expect(value(5).gridlines).toHaveLength(5)
    expect(value(7).levels.length).toBeGreaterThanOrEqual(3)
    expect(value(3).tables).toHaveLength(1)
    while (cleanups.length) cleanups.pop()!()
    await setUp()
    const filling = await readAll()
    expect(filling).toEqual(plain)
    expect(backend.entries.size).toBeGreaterThan(0)
    // A new page load: the memory caches are gone, the store is not.
    forgetSheetIndexes()
    textReads = []
    lineworkReads = []
    const stored = await readAll()
    expect(stored).toEqual(plain)
    // Sheets, views, tables, grids and levels were read from the store: no linework was read.
    expect(lineworkReads).toEqual([])
    // The grid and level readers read the page's text for the scale and the marks only.
    expect(new Set(textReads)).toEqual(new Set(['p2']))
  })

  it('a reopened document reads its sheet index from the store, no page text read', async () => {
    await call('list_sheets')
    forgetSheetIndexes()
    textReads = []
    const { sheets } = await call<{ sheets: { sheet: string }[] }>('list_sheets')
    expect(sheets.map((sheet) => sheet.sheet)).toEqual(['S0.01', 'S2.09', 'S3.11'])
    expect(textReads).toEqual([])
  })

  it('a document of other pages of the same file does not take the sheet entries', async () => {
    await call('list_sheets')
    forgetSheetIndexes()
    // The same file, its pages in another order: the title blocks are read again.
    history = new PdfHistory({ ...makeDocument(), pages: [...makeDocument().pages].reverse() })
    textReads = []
    const { sheets } = await call<{ sheets: { sheet: string }[] }>('list_sheets')
    expect(sheets.map((sheet) => sheet.sheet)).toEqual(['S3.11', 'S2.09', 'S0.01'])
    expect(textReads.length).toBe(3)
  })

  it('analyze_document indexes every page in the background; list_sheets { withViews } lists the views', async () => {
    const before = await call<{
      sheets: { views: unknown; number: number }[]
      notIndexed: number[]
      needsIndex: { jobs: { documentId: string; pageIds: string[]; passes: string[] }[] }
    }>('list_sheets', { withViews: true })
    expect(before.sheets.every((sheet) => sheet.views === null)).toBe(true)
    expect(before.notIndexed).toEqual([1, 2, 3])
    // C4: the pages are named for analyze_document; nothing is started.
    expect(before.needsIndex.jobs).toHaveLength(1)
    expect(before.needsIndex.jobs[0]).toMatchObject({ jobId: null, passes: ['views'] })
    expect(before.needsIndex.jobs[0].pageIds).toHaveLength(3)
    const started = await call<{ jobId: string; state: string; pages: number }>('analyze_document')
    expect(started).toMatchObject({ state: 'running', pages: 3 })
    await service.idle('set-1')
    const status = await call<Status>('get_index_status')
    expect(status.job).toMatchObject({ state: 'done', done: 3, total: 3 })
    expect(status.indexedPages).toBe(3)
    // The cheap passes; shapes and spots run on request only.
    for (const pass of status.passes.filter((item) => !item.onRequest))
      expect(pass).toMatchObject({ current: 3, stale: 0, missing: 0 })
    expect(status.passes.filter((item) => item.onRequest).map((item) => item.pass)).toEqual([
      'shapes',
      'spots',
      'regions',
    ])

    const index = await call<{
      sheets: {
        sheet: string
        discipline: string
        views: { id: string; entryId: string; title: string; kind: string; level: string | null }[]
      }[]
      notIndexed?: number[]
      needsIndex?: unknown
    }>('list_sheets', { withViews: true })
    expect(index.notIndexed).toBeUndefined()
    expect(index.needsIndex).toBeUndefined()
    expect(index.sheets.map((sheet) => [sheet.sheet, sheet.discipline])).toEqual([
      ['S0.01', 'structural'],
      ['S2.09', 'structural'],
      ['S3.11', 'structural'],
    ])
    const views = await call<{ views: { id: string; title: string }[] }>('list_views', {
      page: 3,
    })
    expect(index.sheets[2].views.map((view) => [view.id, view.title])).toEqual(
      views.views.map((view) => [view.id, view.title]),
    )
    expect(index.sheets[2].views[0]).toMatchObject({ kind: 'section', level: 'LEVEL B8' })
    expect(index.sheets[1].views[0]).toMatchObject({ kind: 'plan', level: 'LEVEL 9' })

    // Entry ids are stable: the same on a run from scratch.
    const ids = index.sheets.flatMap((sheet) => sheet.views.map((view) => view.entryId))
    await store.clear(ASSET)
    forgetSheetIndexes()
    await call('analyze_document')
    await service.idle('set-1')
    const again = await call<typeof index>('list_sheets', { withViews: true })
    expect(again.sheets.flatMap((sheet) => sheet.views.map((view) => view.entryId))).toEqual(ids)

    // The tags and callouts passes.
    const tags = await store.get<{ tags: { text: string; id: string }[] }>({
      assetId: ASSET,
      sourceIndex: 0,
      pass: 'tags',
      passVersion: PASS_VERSIONS.tags,
    })
    expect(tags?.value.tags.map((tag) => tag.text)).toContain('C1')
    // The raw callouts: of the page alone, resolved against the sheets when read.
    const callouts = await store.get<CalloutsEntry>({
      assetId: ASSET,
      sourceIndex: 0,
      pass: 'callouts',
      passVersion: PASS_VERSIONS.callouts,
    })
    expect(callouts?.value).not.toHaveProperty('keysBasis')
    const reading = await calloutReading(history.document, [])
    expect(reading.callouts.get(history.document.pages[0].id)?.map((c) => c.sheet)).toEqual([
      'S2.09',
    ])
  })

  it('a cancelled run resumes where it stopped; the page in view goes first', async () => {
    const controller = new AbortController()
    const order: number[] = []
    await expect(
      indexDocument(
        target,
        { firstPageId: 'p3' },
        {
          signal: controller.signal,
          progress: (done) => {
            order.push(done)
            if (done === 1) controller.abort()
          },
        },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' })
    const metas = await store.entries(ASSET)
    const viewsDone = metas.filter((meta) => meta.pass === 'views').map((meta) => meta.sourceIndex)
    expect(viewsDone).toEqual([2])
    lineworkReads = []
    const resumed = await indexDocument(target, {}, { signal: new AbortController().signal })
    expect(resumed).toMatchObject({ state: 'done', pages: 3, computed: 2, failed: [] })
    expect(lineworkReads).not.toContain(2)
  })

  it('analyze_document limits pages and passes, extends a run going, and cancels', async () => {
    await call('analyze_document', { pages: ['S3.11'], passes: ['views'] })
    await call('analyze_document', { pages: [1], passes: ['tables'] })
    await service.idle('set-1')
    const status = await call<Status>('get_index_status')
    const pass = (name: string) => status.passes.find((item) => item.pass === name)!
    // The second call took over the first: both pages, each with the passes asked of it.
    expect(pass('views')).toMatchObject({ current: 1, missing: 2 })
    expect(pass('tables')).toMatchObject({ current: 1, missing: 2 })
    expect(pass('grids')).toMatchObject({ current: 0, missing: 3 })
    expect(pass('sheet')).toMatchObject({ current: 3 })
    expect(await call('analyze_document', { cancel: true })).toMatchObject({ cancelled: false })
  })

  it('runs the shapes and spots passes only when asked, and extends a cheap run with them (DI-3)', async () => {
    await call('analyze_document')
    await call('analyze_document', { passes: ['shapes', 'spots'] })
    await service.idle('set-1')
    const status = await call<Status>('get_index_status')
    const pass = (name: string) => status.passes.find((item) => item.pass === name)!
    expect(pass('shapes')).toMatchObject({ onRequest: true, current: 3 })
    expect(pass('spots')).toMatchObject({ onRequest: true, current: 3 })
    // The run going was extended, not replaced: the cheap passes ran too.
    expect(pass('views')).toMatchObject({ current: 3 })
    const entry = await store.get({
      assetId: ASSET,
      sourceIndex: 0,
      pass: 'shapes',
      passVersion: PASS_VERSIONS.shapes,
    })
    expect(entry?.value).toMatchObject({ shapes: [], unclaimed: [] })
  })

  it('an older pass version reads as stale and is replaced on the next run', async () => {
    await backend.write(
      {
        assetId: ASSET,
        sourceIndex: 1,
        pass: 'views',
        passVersion: PASS_VERSIONS.views - 1,
        complete: true,
        writtenAt: 0,
        usedAt: 0,
      },
      { basis: 'old', views: [] },
      [],
    )
    const status = await call<Status>('get_index_status')
    expect(status.passes.find((item) => item.pass === 'views')).toMatchObject({
      stale: 1,
      missing: 2,
    })
    await indexDocument(target, { passes: ['views'] }, { signal: new AbortController().signal })
    const views = (await store.entries(ASSET)).filter((meta) => meta.pass === 'views')
    expect(views.map((meta) => meta.passVersion)).toEqual([1, 1, 1].map(() => PASS_VERSIONS.views))
  })

  it('a grid read by a reader is partial until the job completes the page', async () => {
    await call('read_grids', { page: 'S2.09', origin: ['1', 'A'] })
    let status = await call<Status>('get_index_status')
    expect(status.passes.find((item) => item.pass === 'grids')).toMatchObject({ partial: 1 })
    await indexDocument(target, { passes: ['grids'] }, { signal: new AbortController().signal })
    status = await call<Status>('get_index_status')
    expect(status.passes.find((item) => item.pass === 'grids')).toMatchObject({ current: 3 })
    // The reader's own area stays beside the job's.
    lineworkReads = []
    await call('read_grids', { page: 'S2.09', origin: ['1', 'A'] })
    await call('read_grids', { page: 'S2.09' })
    expect(lineworkReads).toEqual([])
  })

  it('on open, only a drawing set is indexed (Q3)', async () => {
    await service.opened('set-1', 'p2')
    await service.idle('set-1')
    expect(service.status('set-1')).toMatchObject({ state: 'done', auto: true })
    // Once per page load.
    await service.opened('set-1', 'p2')
    expect(service.status('set-1')?.jobId).toBe('index-1')

    const letter = Object.fromEntries(
      Object.entries(PAGES).map(([id, page]) => [
        id,
        { ...page, runs: notes(100, 400 - Number(id.slice(1)) * 7) },
      ]),
    )
    while (cleanups.length) cleanups.pop()!()
    await setUp({ pages: letter })
    await service.opened('set-1', null)
    await service.idle('set-1')
    expect(service.status('set-1')).toMatchObject({ state: 'not-a-drawing-set' })
    expect(backend.entries.size).toBe(0)
  })

  it('a request the run going covers joins it: same job, the count never goes back', async () => {
    const seen: number[] = []
    service.subscribe(() => {
      const status = service.status('set-1')
      if (status?.state === 'running') seen.push(status.done)
    })
    const first = service.analyze(target, {})
    await new Promise((resolve) => setTimeout(resolve, 0))
    // Identical, and fewer pages and passes: the same run.
    expect(service.analyze(target, {})).toMatchObject({ jobId: first.jobId, state: 'running' })
    expect(service.analyze(target, { pageIds: ['p2'], passes: ['views'] }).jobId).toBe(first.jobId)
    // More passes on one page: the run goes on under the same job.
    expect(service.analyze(target, { pageIds: ['p2'], passes: ['shapes'] }).jobId).toBe(first.jobId)
    await service.idle('set-1')
    expect(service.status('set-1')).toMatchObject({ jobId: first.jobId, state: 'done', done: 3 })
    expect(seen).toEqual([...seen].sort((a, b) => a - b))
  })

  it('finds a job by id and the run covering a reader’s pages; a run of current pages ends done (R2, C4)', async () => {
    await service.request('set-1', {})
    await service.idle('set-1')
    // Every page current already: no progress is reported, yet the job ends "1 of 1", not "0 of 1".
    const phases: (string | null | undefined)[] = []
    service.subscribe(() => phases.push(service.status('set-1')?.phase))
    const one = service.analyze(target, { pageIds: ['p2'], passes: ['views'] })
    expect(service.covering('set-1', { pageIds: ['p2'], passes: ['views'] }, ['p2'])).toMatchObject(
      { jobId: one.jobId },
    )
    expect(service.covering('set-1', { pageIds: ['p1'], passes: ['shapes'] }, ['p1'])).toBeNull()
    expect(service.covering('other', { passes: ['views'] }, ['p1'])).toBeNull()
    await service.idle('set-1')
    expect(service.status('set-1')).toMatchObject({ state: 'done', done: 1, total: 1 })
    expect(service.job(one.jobId)).toMatchObject({ documentId: 'set-1', state: 'done' })
    expect(service.job('index-999')).toBeNull()
    expect(service.covering('set-1', { passes: ['views'] }, ['p2'])).toBeNull()
    expect(phases).toContain('sheets')
    expect(phases).toContain('pages')
  })

  /** The pages of the run in the order it finished them. */
  const finishedOrder = () => Object.keys(service.status('set-1')?.finished ?? {})

  it('pages asked for go first and stay first across an extension', async () => {
    service.analyze(target, {})
    expect(service.prioritize('set-1', ['p3'])).toBe(true)
    // Its pages, then what was asked before; both ahead of the page the extension names as first.
    service.analyze(target, {
      pageIds: ['p2'],
      passes: ['shapes'],
      firstPageId: 'p1',
      priorityPageIds: ['p2'],
    })
    await service.idle('set-1')
    expect(finishedOrder()).toEqual(['p2', 'p3', 'p1'])
    expect(service.status('set-1')).toMatchObject({ state: 'done', done: 3, total: 3 })
    // No run going: nothing to move.
    expect(service.prioritize('set-1', ['p1'])).toBe(false)
  })

  it('a page raised while a run goes is taken next, with nothing stopped', async () => {
    let raised = false
    const unsubscribe = service.subscribe(() => {
      if (raised || finishedOrder().length !== 1) return
      raised = true
      service.prioritize('set-1', ['p3'])
    })
    const first = service.analyze(target, {})
    await service.idle('set-1')
    unsubscribe()
    expect(finishedOrder()).toEqual(['p1', 'p3', 'p2'])
    expect(service.status('set-1')).toMatchObject({ jobId: first.jobId, state: 'done', done: 3 })
  })

  it('pages finished stay finished when an extension asks nothing more of them', async () => {
    let extended = false
    const unsubscribe = service.subscribe(() => {
      if (extended || finishedOrder().length !== 1) return
      extended = true
      service.analyze(target, {
        pageIds: ['p3'],
        passes: ['shapes'],
        priorityPageIds: ['p3'],
      })
    })
    service.analyze(target, {})
    await service.idle('set-1')
    unsubscribe()
    expect(finishedOrder()).toEqual(['p1', 'p3', 'p2'])
    expect(service.status('set-1')).toMatchObject({ state: 'done', done: 3 })
  })

  it('a request the run covers still moves its pages up, on the same job', async () => {
    const asked = service.analyze(target, {})
    const joined = service.analyze(target, { pageIds: ['p3'], priorityPageIds: ['p3'] })
    expect(joined.jobId).toBe(asked.jobId)
    await service.idle('set-1')
    expect(finishedOrder()[0]).toBe('p3')
    expect(service.status('set-1')).toMatchObject({ state: 'done', done: 3 })
  })

  it('waits for the pages asked for, not for the rest of the run', async () => {
    service.analyze(target, {})
    await service.pagesFinished('set-1', ['p1'])
    expect(finishedOrder()).toContain('p1')
    expect(service.status('set-1')?.state).toBe('running')
    await service.idle('set-1')
    // Nothing going: at once.
    await service.pagesFinished('set-1', ['nowhere'])
    await service.pagesFinished('no-run', ['p1'])
  })

  it('a pass asked of some pages while a run goes runs on those pages only', async () => {
    await service.opened('set-1', null)
    service.analyze(target, { pageIds: ['p2'], passes: ['shapes'], firstPageId: 'p2' })
    expect(service.status('set-1')).toMatchObject({ total: 3, auto: false })
    await service.idle('set-1')
    const status = await call<Status>('get_index_status')
    const pass = (name: string) => status.passes.find((item) => item.pass === name)!
    expect(pass('shapes')).toMatchObject({ current: 1, missing: 2 })
    expect(pass('views')).toMatchObject({ current: 3 })
  })

  /** When each of page `sourceIndex`'s entries was written, by pass. */
  const writtenOf = async (sourceIndex: number) =>
    Object.fromEntries(
      (await store.entries(ASSET))
        .filter((meta) => meta.sourceIndex === sourceIndex)
        .map((meta) => [meta.pass, meta.writtenAt]),
    )

  it('re-index reads current pages again for the passes asked, the title blocks kept', async () => {
    service.analyze(target, {})
    await service.idle('set-1')
    const before = await writtenOf(1)
    const other = await writtenOf(0)
    const status = await service.reindex('set-1', ['p2'], ['grids', 'levels'])
    expect(status).toMatchObject({ state: 'running', total: 1 })
    await service.idle('set-1')
    const after = await writtenOf(1)
    expect(after.grids).toBeGreaterThan(before.grids)
    expect(after.levels).toBeGreaterThan(before.levels)
    expect(after.views).toBe(before.views)
    expect(after.sheet).toBe(before.sheet)
    expect(await writtenOf(0)).toEqual(other)
    expect(await service.reindex('set-1', ['p2'], ['sheet'])).toEqual({
      refusal: 'Choose a pass to read again.',
    })
    expect(await service.reindex('set-1', ['nowhere'])).toEqual({
      refusal: 'None of these pages is in the PDF.',
    })
  })

  it('re-index of every pass reads an on-request pass stored before too, never the sheet', async () => {
    service.analyze(target, { pageIds: ['p2'], passes: ['views', 'shapes'] })
    await service.idle('set-1')
    const before = await writtenOf(1)
    expect(before.shapes).toBeDefined()
    await service.reindex('set-1', ['p2'])
    await service.idle('set-1')
    const after = await writtenOf(1)
    expect(after.shapes).toBeGreaterThan(before.shapes)
    expect(after.views).toBeGreaterThan(before.views)
    expect(after.sheet).toBe(before.sheet)
  })

  it('re-index takes over a run going: a page it finished is read again, the rest goes on', async () => {
    let first: Record<string, number> | null = null
    let asked = false
    const reindexed = deferred<unknown>()
    const unsubscribe = service.subscribe(() => {
      if (asked || !finishedOrder().includes('p1')) return
      asked = true
      reindexed.resolve(
        writtenOf(0).then((written) => {
          first = written
          return service.reindex('set-1', ['p1'], ['grids'])
        }),
      )
    })
    const { jobId } = service.analyze(target, {})
    await reindexed.promise
    await service.idle('set-1')
    unsubscribe()
    expect(service.status('set-1')).toMatchObject({ jobId, state: 'done', done: 3 })
    expect((await writtenOf(0)).grids).toBeGreaterThan(first!.grids)
    expect(Object.keys(await writtenOf(2))).toContain('grids')
  })

  it('analyze_document { reindex } reads the pages named again, and asks for them', async () => {
    await service.request('set-1', {})
    await service.idle('set-1')
    const before = await writtenOf(1)
    const refused = await runAgentTool('analyze_document', { reindex: true })
    expect(refused).toMatchObject({ ok: false })
    const started = await call<{ jobId: string; reindexed: number }>('analyze_document', {
      reindex: true,
      pageIds: [2],
      passes: ['tables'],
    })
    expect(started.reindexed).toBe(1)
    await service.idle('set-1')
    expect((await writtenOf(1)).tables).toBeGreaterThan(before.tables)
  })

  it('a PDF indexed already ends its run without computing or showing progress', async () => {
    await service.request('set-1', {})
    await service.idle('set-1')
    const progress: number[] = []
    const result = await indexDocument(
      target,
      {},
      { signal: new AbortController().signal, progress: (done) => progress.push(done) },
    )
    expect(result).toMatchObject({ state: 'done', pages: 3, computed: 0 })
    expect(progress).toEqual([])
    const computing: boolean[] = []
    service.subscribe(() => computing.push(!!service.status('set-1')?.computing))
    service.analyze(target, {})
    await service.idle('set-1')
    expect(service.status('set-1')).toMatchObject({ state: 'done', computing: false })
    expect(computing.every((item) => !item)).toBe(true)

    // One page stale: the count starts at the two current ones.
    await store.clear(ASSET)
    forgetSheetIndexes()
    await indexDocument(target, { pageIds: ['p1', 'p3'] }, { signal: new AbortController().signal })
    progress.length = 0
    const again = await indexDocument(
      target,
      {},
      { signal: new AbortController().signal, progress: (done) => progress.push(done) },
    )
    expect(again.computed).toBe(1)
    expect(progress).toEqual([2, 3])
  })

  describe('a document with no file of its own (SG-0)', () => {
    const STAND_IN = PROJECT_VIEW_SOURCE.assetId
    /** The project's view over the same pages: its stand-in source, as `buildProjectView` makes it. */
    const viewTarget = (): PdfReadTarget => ({
      ...target,
      documentId: 'sheets.project-1',
      document: {
        ...target.document,
        documentId: 'sheets.project-1',
        source: { ...target.document.source, assetId: STAND_IN },
      },
    })

    it('is not indexed on open, and request and analyze refuse it', async () => {
      const view = viewTarget()
      const opener = new DrawingIndexService({
        resolve: async () => view,
        runner: inProcessJobRunner(),
      })
      cleanups.push(() => opener.dispose())
      await opener.opened('sheets.project-1', null)
      expect(opener.status('sheets.project-1')).toBeNull()
      expect(await opener.request('sheets.project-1')).toEqual({ refusal: NO_OWN_FILE_MESSAGE })
      const status = opener.analyze(view, {})
      expect(status).toMatchObject({ state: 'failed', error: NO_OWN_FILE_MESSAGE, total: 0 })
      expect(opener.status('sheets.project-1')?.state).toBe('failed')
      expect(await store.entries(STAND_IN)).toEqual([])
    })

    it('the readers neither read nor write entries under the stand-in', async () => {
      const view = viewTarget()
      expect(indexKey(view.document, 'p1', 'sheet')).toBeNull()
      const index = await sheetIndex(drawingSource(view))
      expect(index.sheets).toHaveLength(3)
      expect(await store.entries(STAND_IN)).toEqual([])
    })

    it('a write keyed by the stand-in is refused and counted', async () => {
      const before = indexWriteFailures().count
      const key = { assetId: STAND_IN, sourceIndex: 0, pass: 'sheet', passVersion: 1 } as const
      await writeIndexEntry(key, { context: 'x' })
      const batch = openIndexBatch()
      await writeIndexEntry({ ...key, sourceIndex: 1 }, { context: 'x' })
      await batch.close()
      expect(await store.entries(STAND_IN)).toEqual([])
      expect(indexWriteFailures().count).toBe(before + 2)
    })

    it('entries stored under the stand-in before are deleted once per store (SG2)', async () => {
      const old = memoryDrawingIndexStore()
      const key = { assetId: STAND_IN, sourceIndex: 0, pass: 'sheet', passVersion: 1 } as const
      await old.put(key, { context: 'another project' })
      await old.put({ ...key, assetId: ASSET }, { context: 'a file' })
      await dropStandInIndexEntries(old)
      expect(await old.entries(STAND_IN)).toEqual([])
      expect(await old.entries(ASSET)).toHaveLength(1)
      // Once per store: a later stray entry stays until the next page load.
      await old.put(key, { context: 'again' })
      await dropStandInIndexEntries(old)
      expect(await old.entries(STAND_IN)).toHaveLength(1)
    })
  })

  it('refuses the index tools without a store and the readers still read', async () => {
    while (cleanups.length) cleanups.pop()!()
    await setUp({ store: false })
    const result = await runAgentTool('analyze_document', {})
    expect(result.ok).toBe(false)
    expect((await call<{ indexed: boolean }>('list_sheets', { withViews: true })).indexed).toBe(
      false,
    )
  })
})

describe('the passes', () => {
  it('assembles the sheet index from page entries as listSheets reads it', async () => {
    const source = drawingSource(target)
    const index = await sheetIndex(source)
    const pages = source.pages.map((page) => ({
      pageId: page.id,
      number: page.number,
      widthMm: page.widthMm,
      heightMm: page.heightMm,
      runs: PAGES[page.id].runs,
    }))
    expect(index).toEqual(listSheets(pages))
    const context = sheetContext(ASSET, source.document.pages)
    const entries = index.sheets.map((sheet) => sheetEntryOf(context, sheet, index.layouts))
    expect(sheetIndexOf(source.pages, structuredClone(entries))).toEqual(index)
    expect(isDrawingSet(index)).toBe(true)
  })

  it('reads disciplines, view kinds and levels', () => {
    expect(
      ['S2.09', 'A-101', 'FP-201', 'M1.01', 'SD2.01', 'X1', '101', null].map(disciplineOf),
    ).toEqual([
      'structural',
      'architectural',
      'fire protection',
      'mechanical',
      'structural',
      'other',
      null,
      null,
    ])
    expect(
      [
        'LEVEL 1 FRAMING PLAN',
        'REFLECTED CEILING PLAN',
        'WALL SECTION',
        'NORTH ELEVATION',
        'TYPICAL DETAILS',
        'DOOR SCHEDULE',
        'LEGEND',
        'KEY PLAN',
        null,
      ].map(viewKindOf),
    ).toEqual([
      'plan',
      'rcp',
      'section',
      'elevation',
      'detail',
      'schedule',
      'legend',
      'plan',
      'other',
    ])
    expect(
      ['LEVEL 1 FRAMING PLAN', 'ROOF PLAN', 'SECTION - LEVEL B8', 'SITE PLAN'].map(viewLevelOf),
    ).toEqual(['LEVEL 1', 'ROOF', 'LEVEL B8', null])
  })

  it('leaves out grid bubble labels, sheet numbers and level names from the tags (DI-9)', () => {
    const index = {
      layouts: [],
      sheets: [
        { sheetNumber: { text: 'S-101' }, title: { text: 'LEVEL 1 FRAMING PLAN' } },
        { sheetNumber: { text: 'A-101' }, title: { text: 'FLOOR PLAN' } },
      ],
    } as never
    const runs = [
      phraseRun('C1', 10, 10),
      phraseRun('L1', 40, 10),
      phraseRun('A-501', 70, 10),
      phraseRun('S-101', 100, 10),
      phraseRun('A1', 130, 10),
      phraseRun('101', 160, 10),
    ]
    const bubbles = [{ center: { x: 131.5, y: 11.2 }, radiusMm: 5 }]
    const read = (exclusions?: ReturnType<typeof tagExclusionsOf>) =>
      readTags(runs, 0, null, undefined, true, exclusions).map((tag) => tag.text)
    expect(read()).toEqual(['C1', 'L1', 'A-501', 'S-101', 'A1', '101'])
    expect(read(tagExclusionsOf(index, [], bubbles))).toEqual(['C1', '101'])
    // At 1:50 a tagged object is up to 80 mm on paper; with no scale, 40 mm.
    const scales = {
      views: [{ boxMm: { minX: 0, minY: 0, maxX: 100, maxY: 100 }, ratio: 50 }],
      sheet: null,
    }
    expect(maxSideAt(scales, { x: 50, y: 50 })).toBe(80)
    expect(maxSideAt(scales, { x: 150, y: 50 })).toBe(40)
  })

  it('keeps ids stable and the areas bounded', () => {
    expect(entryId('view', 2, 'a')).toBe(entryId('view', 2, 'a'))
    expect(entryId('view', 2, 'a')).not.toBe(entryId('view', 3, 'a'))
    let variants: Record<string, number> = {}
    for (let i = 0; i < 30; i++) variants = withVariant(variants, `k${i}`, i)
    expect(Object.keys(variants)).toHaveLength(MAX_AREA_VARIANTS)
    expect(Object.keys(variants)[0]).toBe(`k${30 - MAX_AREA_VARIANTS}`)
    const runs = PAGES.p1.runs
    expect(readTags(runs, 0, null).map((tag) => tag.text)).toEqual(['C1'])
    expect(readTags(runs, 0, null)).toEqual(readTags(runs, 0, null))
    const index = listSheets(
      Object.entries(PAGES).map(([id, page], i) => ({
        pageId: id,
        number: i + 1,
        ...SHEET,
        runs: page.runs,
      })),
    )
    expect(
      readCallouts(runs, 0, index, index.sheets[0].titleBlockMm).map((callout) => callout.text),
    ).toEqual(['SEE S2.09'])
  })

  it('orders the run with the page in view first', () => {
    const pages = ['a', 'b', 'c'].map((id, i) => ({
      id,
      number: i + 1,
      label: id,
      widthMm: 1,
      heightMm: 1,
      rotation: 0,
    }))
    expect(runOrder(pages, { firstPageId: 'c' }).map((page) => page.id)).toEqual(['c', 'a', 'b'])
    expect(
      runOrder(pages, { pageIds: ['b', 'a'], firstPageId: 'a' }).map((page) => page.id),
    ).toEqual(['a', 'b'])
    // The pages a person asked for go ahead of the page in view; others of them are ignored.
    expect(
      runOrder(pages, { firstPageId: 'b', priorityPageIds: ['c', 'x'] }).map((page) => page.id),
    ).toEqual(['c', 'b', 'a'])
    expect(
      runOrder(pages, { pageIds: ['a', 'b'], priorityPageIds: ['c', 'b'] }).map((page) => page.id),
    ).toEqual(['b', 'a'])
  })
})

describe('the analysis job (DI-11)', () => {
  const run = (request = {}) =>
    indexDocument(target, request, { signal: new AbortController().signal })

  it('reads a page’s regions again when the set’s edge rules change (SYM-4)', async () => {
    const regions = { passes: ['regions' as const] }
    expect((await run(regions)).computed).toBe(3)
    expect((await run(regions)).computed).toBe(0)
    const regionEdges = {
      ignores: [{ id: 'i1', signature: 'style:9.99:#123456:-:solid', createdAt: '2026-10-21' }],
    }
    // Set-wide: every page's entry is read again, with its basis kept on the entry.
    expect((await run({ ...regions, regionEdges })).computed).toBe(3)
    expect((await run({ ...regions, regionEdges })).computed).toBe(0)
    const stored = [...backend.entries].filter(([, entry]) =>
      JSON.stringify(entry.value).includes('"openings"'),
    )
    expect(stored).toHaveLength(3)
    for (const [, entry] of stored) {
      expect((entry.value as { basis?: string }).basis).toMatch(/^[0-9a-f]+$/)
      expect((entry.value as { edgeClasses?: object }).edgeClasses).toBeDefined()
    }
    // An ignore on one page reads that page only; no rules read the pages back as before.
    const onePage = {
      ignores: [
        ...regionEdges.ignores,
        { id: 'i2', documentId: target.documentId, pageId: 'p2', segments: [0], createdAt: '' },
      ],
    }
    expect((await run({ ...regions, regionEdges: onePage })).computed).toBe(1)
    expect((await run(regions)).computed).toBe(3)
  })

  it('reads each page’s linework once for all its passes and writes a page in one step', async () => {
    const writeMany = backend.writeMany.bind(backend)
    let steps = 0
    let single = 0
    backend.writeMany = async (entries) => {
      steps++
      return writeMany(entries)
    }
    const write = backend.write.bind(backend)
    backend.write = async (...args) => {
      single++
      return write(...args)
    }
    const result = await run()
    expect(result).toMatchObject({ state: 'done', pages: 3, computed: 3, failed: [] })
    expect(result.storage).toBeUndefined()
    // The sheet pass, then one step per page.
    expect(steps).toBe(4)
    expect(single).toBe(0)
    for (const index of [0, 1, 2]) expect(lineworkReads.filter((i) => i === index)).toHaveLength(1)
  })

  it('a pass that throws is reported for its page; the page’s other passes still run', async () => {
    while (cleanups.length) cleanups.pop()!()
    await setUp({
      pages: {
        ...PAGES,
        p2: {
          ...PAGES.p2,
          linework: () => {
            throw new Error('Broken page')
          },
        },
      },
    })
    // Each page said as it is finished, with its failed passes (a waiter for some pages).
    const finished: [string, string[]][] = []
    const result = await indexDocument(
      target,
      {},
      {
        signal: new AbortController().signal,
        onPage: (pageId, failed) => finished.push([pageId, failed.map((item) => item.pass)]),
      },
    )
    // p2 is a framing plan: its spots run with its levels by default (RY11).
    expect(finished).toEqual([
      ['p1', []],
      ['p2', ['views', 'grids', 'levels', 'tables', 'spots']],
      ['p3', []],
    ])
    // The index says which pages have their grids and tables (Detect rooms waits for them).
    const index = await readDocumentIndex(history.document, store)
    expect(index.gridPages).toEqual(['p1', 'p3'])
    expect(index.tablePages).toEqual(['p1', 'p3'])
    expect(result.failed.map((item) => [item.pageId, item.pass])).toEqual([
      ['p2', 'views'],
      ['p2', 'grids'],
      ['p2', 'levels'],
      ['p2', 'tables'],
      ['p2', 'spots'],
    ])
    expect(result.failed[0].message).toBe('Broken page')
    const p2 = (await store.entries(ASSET)).filter((meta) => meta.sourceIndex === 1)
    expect(p2.map((meta) => meta.pass).sort()).toEqual(['callouts', 'sheet', 'tags'])
    // The pages around it are indexed whole.
    expect(
      (await store.entries(ASSET)).filter((meta) => meta.sourceIndex !== 1 && meta.complete),
    ).toHaveLength(2 * INDEX_PASSES.length)
  })

  it('reports the entries it could not store, and the service shows it as a warning', async () => {
    backend.writeMany = async () => {
      throw Object.assign(new Error('The disk is full.'), { name: 'QuotaExceededError' })
    }
    const result = await run()
    expect(result.state).toBe('done')
    expect(result.storage).toMatchObject({ available: 'persistent' })
    expect(result.storage!.unsaved).toBeGreaterThan(0)
    expect(result.storage!.note).toMatch(/could not be stored: The disk is full\./)
    await service.request('set-1', {})
    await service.idle('set-1')
    expect(service.status('set-1')?.warning).toMatch(/could not be stored/)
  })

  it('reports a store gone to memory after its database closed', async () => {
    while (cleanups.length) cleanups.pop()!()
    await setUp({ store: false })
    let closed = false
    const closing = Object.assign(new MemoryDrawingIndexBackend(), { closed: () => closed })
    let opens = 0
    const memory = new DrawingIndexStore(async () => (opens++ === 0 ? closing : null))
    cleanups.push(configureDrawingIndex(memory))
    await memory.ready
    closed = true
    const result = await run()
    expect(result.storage).toMatchObject({ available: 'session', unsaved: 0 })
    expect(result.storage!.note).toMatch(/kept in memory/)
    expect((await memory.entries(ASSET)).length).toBeGreaterThan(0)
  })
})

/** A runner whose `pdf.index-passes` runs in a worker over `serveJobs`, cloned as a worker's. */
function workerRunner(): JobRunner {
  const registry = new JobRegistry()
  registry.register(INDEX_PASSES_JOB, {
    worker: (): JobWorkerPort => {
      const page: ((event: { data: JobResponse }) => void)[] = []
      const worker: ((event: { data: JobRequest }) => void)[] = []
      const scope: JobWorkerScope = {
        addEventListener: (_type, listener) => worker.push(listener),
        postMessage: (message, transfer) => {
          const data = structuredClone(message, { transfer })
          setTimeout(() => page.forEach((listener) => listener({ data })))
        },
      }
      // Its own handler, as a worker module has: the page it keeps is its own.
      serveJobs({ [INDEX_PASSES_JOB]: createPagePassesJob() }, scope)
      return {
        postMessage: (message, transfer) => {
          const data = structuredClone(message, { transfer })
          setTimeout(() => worker.forEach((listener) => listener({ data })))
        },
        addEventListener: (type, listener) => {
          if (type === 'message') page.push(listener as (event: { data: JobResponse }) => void)
        },
        terminate: () => {},
      }
    },
  })
  return browserJobRunner({
    registry,
    capabilities: { worker: true, offscreenCanvas: false },
  })
}

describe('the passes off the main thread (PRP-7)', () => {
  const every = [
    'views',
    'grids',
    'levels',
    'tables',
    'tags',
    'callouts',
    'shapes',
    'spots',
    'regions',
  ] as const
  const entries = () =>
    Object.fromEntries([...backend.entries].map(([key, entry]) => [key, entry.value]))
  const indexWith = async (runner?: JobRunner) => {
    await store.clear(ASSET)
    forgetSheetIndexes()
    const result = await indexDocument(
      target,
      { passes: [...every] },
      { signal: new AbortController().signal, ...(runner ? { runner } : {}) },
    )
    expect(result).toMatchObject({ state: 'done', pages: 3, computed: 3, failed: [] })
    return entries()
  }

  it('the worker and the in-process passes write the same entries', async () => {
    const inProcess = await indexWith()
    expect(Object.keys(inProcess)).toHaveLength(3 * (every.length + 1))
    expect(await indexWith(workerRunner())).toEqual(inProcess)
    // A worker that kept no page (a new one between a page's two steps) is sent the page again.
    const forgetful = createPagePassesJob()
    const forgets = inProcessJobRunner({
      handlers: {
        [INDEX_PASSES_JOB]: (input, context) => forgetful({ ...input, keep: false }, context),
      },
    })
    expect(await indexWith(forgets)).toEqual(inProcess)
  })

  it('the job writes what the readers read: they read it from the store', async () => {
    while (cleanups.length) cleanups.pop()!()
    await setUp({ store: false })
    const plain = await readAll()
    while (cleanups.length) cleanups.pop()!()
    await setUp()
    await indexDocument(target, {}, { signal: new AbortController().signal })
    forgetSheetIndexes()
    lineworkReads = []
    // Every reading the run makes is in the store (read_grids with an origin is not one).
    for (const [name, input] of READS) if (!('origin' in input)) await runAgentTool(name, input)
    expect(lineworkReads).toEqual([])
    forgetSheetIndexes()
    expect(await readAll()).toEqual(plain)
  })

  it('reads the grids of an area as the grid reader does', async () => {
    const source = drawingSource(target)
    const page = source.pages[1]
    const text = await source.pageText(page.id)
    const linework = await source.linework(page.id)
    const data = {
      document: source.document,
      pageId: page.id,
      widthMm: page.widthMm,
      heightMm: page.heightMm,
      text,
      linework,
    }
    for (const area of [null, { minX: 40, minY: 40, maxX: 420, maxY: 300 }])
      for (const scale of [null, { ratio: 96, source: 'input' as const, alternatives: [] }]) {
        const reader = gridsOf(data, area, scale)
        expect(areaGrids(text.runs, linework, area, areaScaleOf(scale))).toEqual({
          ...reader,
          scale: areaScaleOf(reader.scale),
          tooDense: false,
        })
      }
  })
})

describe('the background run waits while the view moves (PRP-7)', () => {
  /** A view motion whose rest the test releases; `waits` counts the waits. */
  function heldMotion() {
    let release = () => {}
    let held = new Promise<void>((resolve) => (release = resolve))
    const state = { waits: 0 }
    const motion: PdfViewMotion = {
      moved: () => {},
      moving: () => true,
      hold: () => () => {},
      rest: (signal) => {
        state.waits++
        return new Promise((resolve, reject) => {
          void held.then(resolve)
          signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError')))
        })
      },
      watch: () => () => {},
    }
    return {
      motion,
      state,
      release: () => {
        release()
        held = Promise.resolve()
      },
    }
  }
  /** Resolves once the run waits on the view's rest (`waits` counts them). */
  const waiting = (state: { waits: number }) =>
    vi.waitFor(() => expect(state.waits).toBeGreaterThan(0))
  const withMotion = (motion: PdfViewMotion) => {
    service.dispose()
    service = new DrawingIndexService({
      resolve: async () => target,
      runner: inProcessJobRunner(),
      motion,
    })
    cleanups.push(() => service.dispose())
  }

  it('starts over on the reader now open when its reader closes under a run', async () => {
    const closed = {
      ...target,
      pageText: () => Promise.reject(new PdfReaderClosedError()),
    }
    let resolved = 0
    service.dispose()
    service = new DrawingIndexService({
      resolve: async () => (resolved++ ? target : closed),
      runner: inProcessJobRunner(),
      closedReaderWaitsMs: [0, 0, 0],
    })
    cleanups.push(() => service.dispose())
    const status = await service.request('set-1')
    expect(status).toMatchObject({ state: 'running' })
    const { jobId } = status as IndexJobStatus
    await service.idle('set-1')
    expect(resolved).toBe(2)
    expect(service.status('set-1')).toMatchObject({ jobId, state: 'done', error: null })
  })

  it('fails with the reason when the reader stays closed', async () => {
    const closed = {
      ...target,
      pageText: () => Promise.reject(new PdfReaderClosedError()),
    }
    service.dispose()
    service = new DrawingIndexService({
      resolve: async () => closed,
      runner: inProcessJobRunner(),
      closedReaderWaitsMs: [0, 0, 0],
    })
    cleanups.push(() => service.dispose())
    await service.request('set-1')
    await service.idle('set-1')
    expect(service.status('set-1')).toMatchObject({
      state: 'failed',
      error: new PdfReaderClosedError().message,
    })
  })

  it('waits before the pages while the view moves, and goes on once it rests', async () => {
    const held = heldMotion()
    withMotion(held.motion)
    await service.opened('set-1', 'p2')
    await waiting(held.state)
    expect(service.status('set-1')).toMatchObject({ state: 'running', auto: true, done: 0 })
    expect(backend.entries.size).toBe(0)
    held.release()
    await service.idle('set-1')
    expect(service.status('set-1')).toMatchObject({ state: 'done', done: 3 })
    // Before the sample, the sheet pass, each page and each page's second step.
    expect(held.state.waits).toBeGreaterThanOrEqual(5)
  })

  it('a run asked for never waits, and takes over a waiting background run', async () => {
    const held = heldMotion()
    withMotion(held.motion)
    await service.request('set-1', {})
    await service.idle('set-1')
    expect(service.status('set-1')).toMatchObject({ state: 'done', auto: false })
    expect(held.state.waits).toBe(0)

    await store.clear(ASSET)
    forgetSheetIndexes()
    service.dispose()
    withMotion(held.motion)
    await service.opened('set-1', null)
    await waiting(held.state)
    expect(service.status('set-1')).toMatchObject({ state: 'running', auto: true })
    await service.request('set-1', { passes: ['views'] })
    await service.idle('set-1')
    expect(service.status('set-1')).toMatchObject({ state: 'done', auto: false, done: 3 })
  })

  it('an open extends a background run of fewer passes, staying a background run', async () => {
    const held = heldMotion()
    withMotion(held.motion)
    await service.request('set-1', { passes: ['sheet', 'views'], auto: true })
    await waiting(held.state)
    expect(service.status('set-1')).toMatchObject({ state: 'running', auto: true })
    expect(service.status('set-1')?.passes).toEqual(['sheet', 'views'])
    await service.opened('set-1', 'p2')
    const extended = service.status('set-1')
    expect(extended).toMatchObject({ state: 'running', auto: true })
    // Every cheap pass (the default).
    expect(extended?.passes).toBeNull()
    // An auto run of passes the going one has already: the same run.
    const jobId = extended?.jobId
    await service.request('set-1', { passes: ['views'], auto: true })
    expect(service.status('set-1')?.jobId).toBe(jobId)
    held.release()
    await service.idle('set-1')
    expect(service.status('set-1')).toMatchObject({ state: 'done', auto: true })
  })

  it('cancels while it waits', async () => {
    const motion = createPdfViewMotion({ restMs: 60_000 })
    motion.moved()
    const state = { waits: 0 }
    const rest = motion.rest.bind(motion)
    withMotion({
      ...motion,
      rest: (signal) => {
        state.waits++
        return rest(signal)
      },
    })
    await service.opened('set-1', null)
    await waiting(state)
    expect(service.status('set-1')).toMatchObject({ state: 'running', done: 0 })
    expect(service.cancel('set-1')).toBe(true)
    await service.idle('set-1')
    expect(service.status('set-1')).toMatchObject({ state: 'cancelled' })
    expect(backend.entries.size).toBe(0)
  })
})
