/**
 * The set walk of Visual Search: the page searched from first, then the members in set order;
 * earlier revisions and other disciplines left out; results streamed per page and placed in the
 * index's views; members not indexed indexed in the background and their pages placed again;
 * cancel; a member that cannot be read listed; and the `pdf.visual-search` job in process with its
 * raster fallback for a page too dense to read.
 */
import { describe, expect, it } from 'vitest'
import type { PdfReader } from '../../integrations/pdf'
import type { PageLinework } from '../../integrations/pdf/linework'
import { inProcessJobRunner } from '../../jobs'
import type { PdfReadTarget } from '../agent/document-reader-core'
import { drawnPageContent } from '../agent/page-content'
import {
  type DocumentIndex,
  emptyDocumentIndex,
  type IndexedSheet,
} from '../drawing-index/index-view'
import { createPdfDocument } from '../model/factory'
import type { PdfDocument } from '../model/document'
import { defaultVisualSearchOptions } from './options'
import type { VisualPageResult, VisualSearchOptions, VisualTemplate } from './model'
import { visualSearchProgress } from './progress'
import { runVisualSearch, type VisualSearchPageEvent, type VisualSearchSources } from './run'
import { createVisualSearchJob, type VisualSearchJobInput } from './search-job'
import { runVisualSearchPage } from './search-job-client'

const linework = (pageIndex: number, tooDense = false): PageLinework => ({
  pageIndex,
  segmentCount: 0,
  coords: new Float64Array(),
  segmentGroups: new Int32Array(),
  segmentArcs: new Int32Array(),
  segmentFlags: new Uint8Array(),
  arcs: [],
  groups: [],
  lineCount: 0,
  lines: new Float64Array(),
  lineGroups: new Int32Array(),
  lineFlags: new Uint8Array(),
  segmentLines: new Int32Array(),
  tooDense,
})

function documentOf(id: string, pages: number): PdfDocument {
  const document = createPdfDocument({
    assetId: (id === 'E' ? 'e' : 'a').repeat(64),
    fileName: `${id}.pdf`,
    byteLength: 1,
    pageCount: pages,
    pages: Array.from({ length: pages }, (_, i) => ({
      sourceIndex: i,
      widthMm: 900,
      heightMm: 600,
      rotation: 0,
    })),
    documentId: id,
  })
  document.pages.forEach((page, i) => {
    page.id = `${id}-p${i + 1}`
  })
  return document
}

function targetOf(document: PdfDocument, dense: ReadonlySet<number> = new Set()): PdfReadTarget {
  const reader = {
    linework: async (pageIndex: number) => linework(pageIndex, dense.has(pageIndex)),
  } as unknown as PdfReader
  return {
    documentId: document.documentId,
    source: 'library',
    document,
    activePageId: null,
    pageText: async () => ({ pageIndex: 0, runs: [] }),
    renderPage: () => Promise.reject(new Error('none')),
    contentOf: (pageId) => drawnPageContent(document, pageId, async () => reader),
    fileReader: async () => reader,
  }
}

const sheetOf = (
  document: PdfDocument,
  i: number,
  discipline: IndexedSheet['discipline'],
  views: IndexedSheet['views'],
): IndexedSheet => ({
  entryId: `${document.documentId}-${i}`,
  pageId: document.pages[i].id,
  pageNumber: i + 1,
  sourceIndex: i,
  sheetNumber: `${discipline === 'electrical' ? 'E' : 'A'}-10${i + 1}`,
  title: null,
  discipline,
  scale: null,
  confidence: 'high',
  titleBlockMm: null,
  views,
})

const indexOf = (document: PdfDocument, sheets: IndexedSheet[] | null): DocumentIndex => ({
  ...emptyDocumentIndex(document),
  sheets,
  state: sheets ? 'current' : 'none',
})

const template: VisualTemplate = {
  kind: 'vector',
  source: { documentId: 'E', pageIndex: 1, boxMm: { minX: 0, minY: 0, maxX: 5, maxY: 5 } },
  segments: [-1, 0, 1, 0],
  arcRadii: [],
  filled: false,
  radiusMm: 1,
  hash: null,
  mirrorHash: null,
  tag: null,
}

/** One hit per page at (100, 100) (in the plan) and one at (700, 500) (in the legend). */
const fakeMatch = async (input: VisualSearchJobInput) => ({
  results: input.templates.map(
    (): VisualPageResult => ({
      documentId: input.documentId,
      pageIndex: input.pageIndex,
      pageId: input.pageId,
      hits: [100, 700].map((x) => ({
        id: `${input.documentId}:${input.pageIndex}:${x}`,
        documentId: input.documentId,
        pageIndex: input.pageIndex,
        pageId: input.pageId,
        pose: { x, y: x === 100 ? 100 : 500, rotation: 0, mirrored: false, scale: 1 },
        score: 0.99,
        band: 'exact' as const,
        source: 'coverage' as const,
        outlineMm: [],
      })),
      similar: [],
      ms: 1,
    }),
  ),
})

const views = [
  {
    entryId: 'v1',
    id: 'v1',
    number: null,
    title: 'POWER PLAN',
    kind: 'plan' as const,
    level: 'LEVEL 1',
    scale: null,
    boxMm: { minX: 0, minY: 0, maxX: 500, maxY: 600 },
    confidence: 'high' as const,
  },
  {
    entryId: 'v2',
    id: 'v2',
    number: null,
    title: 'LEGEND',
    kind: 'legend' as const,
    level: null,
    scale: null,
    boxMm: { minX: 500, minY: 300, maxX: 800, maxY: 600 },
    confidence: 'high' as const,
  },
]

const E = documentOf('E', 3)
const A = documentOf('A', 2)
const indexes: Record<string, DocumentIndex> = {
  E: indexOf(
    E,
    [0, 1, 2].map((i) => sheetOf(E, i, 'electrical', views)),
  ),
  A: indexOf(
    A,
    [0, 1].map((i) => sheetOf(A, i, 'architectural', views)),
  ),
}

function sources(over: Partial<VisualSearchSources> = {}): VisualSearchSources {
  const targets: Record<string, PdfReadTarget> = { E: targetOf(E), A: targetOf(A) }
  return {
    target: async (id) => targets[id] ?? { refusal: `There is no PDF "${id}".` },
    index: async (document) => indexes[document.documentId] ?? null,
    matchPage: (input) => fakeMatch(input),
    ...over,
  }
}

const options = (over: Partial<VisualSearchOptions> = {}): VisualSearchOptions => ({
  ...defaultVisualSearchOptions(),
  ...over,
})

const members = [
  { documentId: 'A', name: 'Architectural' },
  { documentId: 'E', name: 'Electrical' },
]

describe('runVisualSearch', () => {
  it('searches the page searched from first, then the set in order, earlier revisions left out', async () => {
    const events: VisualSearchPageEvent[] = []
    const progress: [number, number][] = []
    let shown: string | null = null
    const outcome = await runVisualSearch(
      {
        templates: [template],
        options: options(),
        origin: { documentId: 'E', pageId: 'E-p2' },
        members,
        keepPage: (_documentId, pageId) => pageId !== 'A-p2',
        signal: new AbortController().signal,
        onPage: (event) => {
          events.push(event)
          shown ??= visualSearchProgress()?.label ?? null
        },
        onProgress: (done, total) => progress.push([done, total]),
      },
      sources(),
    )
    const order = events.map((event) => event.result.pageId)
    expect(order[0]).toBe('E-p2')
    expect(order.slice(1)).toEqual(['A-p1', 'E-p1', 'E-p3'])
    expect(progress.at(-1)).toEqual([4, 4])
    expect(shown).toBe('Visual Search')
    expect(visualSearchProgress()).toBeNull()
    const run = outcome.runs[0]
    expect(run.done).toBe(true)
    expect(run.pages).toHaveLength(4)
    // The legend's hit is Not counted; the plan's counts.
    const page = run.pages[0]
    expect(page.sheetNumber).toBe('E-102')
    expect(page.hits.map((hit) => hit.excluded ?? 'counted')).toEqual(['counted', 'legend'])
    expect(page.hits[0].view).toMatchObject({ kind: 'plan', level: 'LEVEL 1' })
  })

  it('leaves out other disciplines and lists a member that cannot be read', async () => {
    const outcome = await runVisualSearch(
      {
        templates: [template],
        options: options({ disciplines: ['electrical'] }),
        origin: { documentId: 'E', pageId: 'E-p1' },
        members: [...members, { documentId: 'gone', name: 'Gone' }],
        signal: new AbortController().signal,
        status: false,
      },
      sources(),
    )
    expect(outcome.runs[0].pages.map((page) => page.pageId)).toEqual(['E-p1', 'E-p2', 'E-p3'])
    expect(outcome.failed).toEqual([
      { documentId: 'gone', name: 'Gone', reason: 'There is no PDF "gone".' },
    ])
  })

  it('searches one page, and pages by document', async () => {
    const page = await runVisualSearch(
      {
        templates: [template, template],
        options: options({ scope: { kind: 'page' } }),
        origin: { documentId: 'E', pageId: 'E-p3' },
        signal: new AbortController().signal,
        status: false,
      },
      sources(),
    )
    expect(page.runs).toHaveLength(2)
    expect(page.runs[1].pages.map((result) => result.pageId)).toEqual(['E-p3'])
    const pages = await runVisualSearch(
      {
        templates: [template],
        options: options({
          scope: { kind: 'pages', documentPages: [{ documentId: 'A', pageIndexes: [1] }] },
        }),
        origin: { documentId: 'E', pageId: 'E-p3' },
        signal: new AbortController().signal,
        status: false,
      },
      sources(),
    )
    expect(pages.runs[0].pages.map((result) => result.pageId)).toEqual(['A-p2'])
  })

  it('indexes a member in the background and places its pages again', async () => {
    let indexed = false
    const events: VisualSearchPageEvent[] = []
    const outcome = await runVisualSearch(
      {
        templates: [template],
        options: options({ scope: { kind: 'document' } }),
        origin: { documentId: 'E', pageId: 'E-p1' },
        signal: new AbortController().signal,
        status: false,
        onPage: (event) => events.push(event),
      },
      sources({
        index: async (document) =>
          indexed ? indexes[document.documentId] : indexOf(document, null),
        indexInBackground: async (documentId, firstPageId) => {
          expect([documentId, firstPageId]).toEqual(['E', 'E-p1'])
          await new Promise((resolve) => setTimeout(resolve, 5))
          indexed = true
        },
      }),
    )
    // Three pages placed unindexed (counting everywhere), then again with the legend left out.
    expect(events).toHaveLength(6)
    expect(events[0].result.scopePending).toBe(true)
    expect(events[0].result.hits.every((hit) => !hit.excluded)).toBe(true)
    const final = outcome.runs[0].pages
    expect(final).toHaveLength(3)
    expect(final.every((page) => !page.scopePending)).toBe(true)
    expect(final[0].hits[1].excluded).toBe('legend')
  })

  it('stops on cancel', async () => {
    const controller = new AbortController()
    const run = runVisualSearch(
      {
        templates: [template],
        options: options(),
        origin: { documentId: 'E', pageId: 'E-p1' },
        members,
        signal: controller.signal,
        onPage: () => controller.abort(),
      },
      sources(),
    )
    await expect(run).rejects.toMatchObject({ name: 'AbortError' })
    expect(visualSearchProgress()).toBeNull()
  })
})

describe('the pdf.visual-search job', () => {
  it('matches each template in process, and sends pages too dense to the raster fallback last', async () => {
    const calls: string[] = []
    const handler = createVisualSearchJob((page) => {
      calls.push(`vector ${page.pageIndex}`)
      return {
        documentId: page.documentId,
        pageIndex: page.pageIndex,
        hits: [],
        similar: [],
        ...(page.linework.tooDense ? { notSearched: 'too-dense' as const } : {}),
        ms: 1,
      }
    })
    const runner = inProcessJobRunner({ handlers: { 'pdf.visual-search': handler } })
    const dense = targetOf(E, new Set([0]))
    const progress: [number, number][] = []
    const outcome = await runVisualSearch(
      {
        templates: [template],
        options: options({ scope: { kind: 'document' } }),
        origin: { documentId: 'E', pageId: 'E-p1' },
        signal: new AbortController().signal,
        status: false,
        onProgress: (done, total) => progress.push([done, total]),
      },
      {
        target: async () => dense,
        index: async () => null,
        runner,
        rasterPages: async () => ({
          render: async (pageIndex, resolution) => {
            calls.push(`render ${pageIndex}`)
            return {
              pageIndex,
              widthPx: 1,
              heightPx: 1,
              pixels: new Uint8Array(1),
              pxPerMm: resolution(900, 600),
              widthMm: 900,
              heightMm: 600,
            }
          },
        }),
      },
    )
    // The vector pages first; at the end the template boxed again in gray on its own page
    // (`boxRasterTemplate`, the fixture's template is of page 1), then the dense first page rendered for the raster search.
    expect(calls).toEqual(['vector 0', 'vector 1', 'vector 2', 'render 1', 'render 0'])
    expect(progress.at(-1)).toEqual([4, 4])
    const pages = outcome.runs[0].pages
    expect(pages.map((page) => page.pageId)).toEqual(['E-p1', 'E-p2', 'E-p3'])
  })

  it('runs through the registered kind with the real matcher', async () => {
    const output = await runVisualSearchPage(
      {
        documentId: 'E',
        pageId: 'E-p1',
        pageIndex: 0,
        linework: linework(0, true),
        text: { pageIndex: 0, runs: [] },
        templates: [template],
        options: options(),
      },
      { signal: new AbortController().signal, runner: inProcessJobRunner() },
    )
    expect(output.results[0]).toMatchObject({ pageId: 'E-p1', notSearched: 'too-dense' })
  })
})
