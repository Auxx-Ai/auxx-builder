/**
 * The drawing tools on a project's sheets tab: each page of the tab is found in its own sheet
 * file's index (`store.refOf` / `indexKeyOf`), never the tab's id, and what the tools save names
 * the page's sheet file. The project is two twin floors whose files are both `sourceIndex` 0, so
 * their entries have the same entry ids (R9); a single PDF (the file store) reads as before.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { memoryDrawingIndexStore } from '../../persistence/drawing-index-store'
import type { SetSheetToSheetLink } from '../../persistence/set-findings'
import type { SetRegionEdges } from '../../persistence/set-region-edges'
import { loadRoomPage } from '../agent/room-page'
import type { PdfReadTarget } from '../agent/document-reader-core'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { markupHistory } from '../commands/test-fixtures'
import type { DrawingView } from '../drawing/views'
import { readIndexedScales, serviceDetectScalesIndex } from '../measure/detect-scales-index'
import type { DrawingIndexService } from './service'
import { createFileSheetStore } from '../store/file-store'
import { twinSheetsProject } from '../store/project-index-fixtures'
import { NO_OWN_FILE_MESSAGE } from '../store/project-view-source'
import { configureDrawingIndex } from './cache'
import { setRegionEdges, storeCalloutReading } from './callout-reading'
import { linkTransform } from './copy-takeoff'
import type { IndexedPageRegion } from './index-view'
import { viewCategoryPlans } from './level-categories'
import { measurementsOf } from './linked-sheets'
import type { IndexedRegionCallout } from './regions-pass'
import { regionProposals, rejectRegions } from './region-review'
import {
  indexOfPage,
  joinedIndex,
  joinedProgress,
  joinedStatus,
  PAGES_NOT_LOADED,
  requestPageDocuments,
  viewDocumentIds,
  viewIndexes,
} from './view-index'
import { serviceBatchLinkIndex } from '../batch-link/index-source'
import { openPageIn } from '../app/store-reads'
import { readerContentOf } from '../compare/align-pages-dialog'
import { fitPickPages } from './view-fit-pick'
import { previewSheetOf } from '../links/preview/preview-model'
import { DocumentIndexReader } from './index-view'
import type { ViewFit, ViewFitIndex } from './view-fits'
import type { PdfReader } from '../../integrations/pdf'
import { pageDocumentOf } from '../store/store-index'

const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY })

const plan = {
  id: 'v1',
  number: '1',
  title: 'LEVEL 2 FRAMING PLAN',
  titleBoxMm: null,
  scale: { text: '1/8" = 1\'-0"' },
  boxMm: box(100, 100, 600, 500),
  rotation: 0,
  source: 'title',
  confidence: 'high',
} as unknown as DrawingView

/** One slab callout closing a face: the same entry id on both twin floors. */
const SLAB: IndexedRegionCallout = {
  id: 'region:0:111',
  text: '14" CONC SLAB',
  role: 'slab',
  thicknessMm: 355.6,
  boxMm: box(10, 10, 30, 13),
  dot: { x: 50, y: 50 },
  leader: [],
  arrows: [],
  candidates: [
    {
      outline: [
        { x: 20, y: 20 },
        { x: 120, y: 20 },
        { x: 120, y: 120 },
        { x: 20, y: 120 },
      ],
      status: 'closed',
      closedBy: ['wall'],
      chords: [],
      gaps: [],
    },
  ],
  confidence: 0.9,
} as unknown as IndexedRegionCallout

afterEach(() => configureDrawingIndex(null))

async function twins(entries: Parameters<typeof twinSheetsProject>[1] = {}) {
  const index = memoryDrawingIndexStore()
  configureDrawingIndex(index)
  return { index, ...(await twinSheetsProject(index, entries)) }
}

describe('the pages of a view and their documents (SG-6)', () => {
  it('maps each page of the tab to its sheet file, and a single PDF’s to the PDF', async () => {
    const { store, tab, documents, pages } = await twins()
    const view = store.viewOf()
    expect(view.pages.map((page) => page.id)).toEqual(pages)
    expect(pageDocumentOf(store, pages[0])).toBe(documents[0])
    expect(pageDocumentOf(store, pages[1])).toBe(documents[1])
    expect(viewDocumentIds(store, view)).toEqual(documents)
    expect(viewDocumentIds(store, view, [pages[1]])).toEqual([documents[1]])
    // No store, or a page the store does not know: the view itself.
    expect(viewDocumentIds(null, view)).toEqual([tab])
    expect(pageDocumentOf(store, 'nope')).toBeNull()
    expect(indexOfPage([], store, tab, 'nope')).toBeNull()

    const history = new PdfHistory(markupHistory().document)
    const file = createFileSheetStore({
      document: () => history.currentDocument,
      reader: () => null,
      run: (mutate, options) => runPdfCommand(history, mutate, options),
    })
    const pdf = file.viewOf()
    expect(viewDocumentIds(file, pdf)).toEqual([pdf.documentId])
  })

  it('finds each page’s index by its sheet file, never by the tab’s id', async () => {
    const { store, tab, documents, pages } = await twins({ views: [plan] })
    const indexes = await store.indexOf()
    expect(indexes.map((index) => index.documentId)).toEqual(documents)
    // The set's other documents (another member) are left out.
    const other = { ...indexes[0]!, documentId: 'member-pdf' }
    const view = store.viewOf()
    expect(viewIndexes([other, ...indexes], store, view).map((i) => i.documentId)).toEqual(
      documents,
    )
    expect(indexOfPage(indexes, store, tab, pages[1])?.documentId).toBe(documents[1])
    expect(indexes.some((index) => index.documentId === tab)).toBe(false)
    // Joined under the tab's id for the lookups by page; one index stays itself.
    const joined = joinedIndex(tab, view.name, indexes)
    expect(joined.documentId).toBe(tab)
    expect(joined.sheets?.map((sheet) => sheet.pageId)).toEqual(pages)
    expect(joinedIndex(tab, view.name, [indexes[0]!])).toBe(indexes[0])
  })

  it('joins the runs of the pages’ files', () => {
    const run = (state: 'running' | 'done', pageId: string) =>
      ({ state, finished: { [pageId]: [] } }) as never
    expect(joinedStatus([null, null])).toBeNull()
    expect(joinedStatus([run('done', 'a'), run('running', 'b')])).toEqual({
      state: 'running',
      finished: { a: [], b: [] },
    })
  })
})

describe('region review on the tab (SG-6)', () => {
  it('proposes each twin floor’s slab, and a rejection names its own sheet file only', async () => {
    const { store, tab, documents, pages } = await twins({ views: [plan], regions: [SLAB] })
    const view = store.viewOf()
    const indexes = viewIndexes(await store.indexOf(), store, view)
    const proposals = (findings: Parameters<typeof regionProposals>[1]) =>
      indexes.flatMap((index) => regionProposals(index, findings, view))
    const first = proposals([])
    expect(first.map((p) => [p.documentId, p.pageId, p.entryId])).toEqual([
      [documents[0], pages[0], SLAB.id],
      [documents[1], pages[1], SLAB.id],
    ])
    const change = rejectRegions(
      [],
      [first[0]!.region as IndexedPageRegion],
      (pageId) => pageDocumentOf(store, pageId) ?? tab,
    )
    if ('refusal' in change) throw new Error(change.refusal)
    expect(change.findings[0]).toMatchObject({
      scope: { documentId: documents[0], pageId: pages[0] },
    })
    expect(proposals(change.findings).map((p) => p.rejected)).toEqual([true, false])
  })

  it('the project’s edge rules reach a sheet file through its register', async () => {
    const regionEdges: SetRegionEdges = { ignores: [] }
    const library = {
      projectsContaining: vi.fn(async () => []),
      readProject: vi.fn(async () => ({ regionEdges }) as never),
    }
    const { documents } = await twins()
    expect(await setRegionEdges(documents[0], { library })).toBeNull()
    const register = async (id: string) =>
      documents.includes(id) ? { projectId: 'twins', sheets: [] } : null
    expect(await setRegionEdges(documents[0], { library, register })).toBe(regionEdges)
    expect(library.readProject).toHaveBeenCalledWith('twins')
  })

  it('reads a page’s edge rules and index by its own document (Fill area, Detect rooms)', async () => {
    const { store, tab, documents, pages } = await twins()
    const view = store.viewOf()
    const rules: SetRegionEdges = {
      ignores: [
        { id: 'i1', documentId: documents[0], pageId: pages[0], segments: [3], createdAt: 'x' },
        { id: 'i2', documentId: tab, pageId: pages[0], segments: [7], createdAt: 'x' },
      ],
    }
    const reader = {
      linework: async () => ({ coords: new Float32Array(0) }),
      pageText: async () => ({ runs: [] }),
      layers: async () => [],
    }
    const target = {
      documentId: tab,
      source: 'session',
      document: view,
      activePageId: null,
      pageText: async () => ({ runs: [] }),
      contentOf: async () => ({ reader, sourceIndex: 0, fileKey: 'x' }),
      reader: () => Promise.reject(new Error('This PDF is not open.')),
    } as unknown as PdfReadTarget
    const indexDocument = store.indexDocumentOf({ documentId: tab, pageId: pages[0] })!
    const page = await loadRoomPage(target, pages[0], { rules, indexDocument })
    if (typeof page === 'string') throw new Error(page)
    // The sheet file's ignore, not one saved under the tab's id (SG1: such stay as they are).
    expect(page.edges?.ignore?.segments).toEqual([3])
  })
})

describe('the other drawing tools on the tab (SG-6)', () => {
  it('Takeoff categories plan both sheet files’ pages', async () => {
    const { store, documents, pages } = await twins({ views: [plan] })
    const indexes = await store.indexOf()
    const tags = {
      sheet: (documentId: string) =>
        documentId === documents[1] ? { discipline: { value: 'structural' } } : null,
      view: () => null,
    } as never
    const plans = viewCategoryPlans(indexes, { tags, levels: [] }, ['discipline'])
    expect(plans[0]?.views.map((view) => view.pageId)).toEqual([pages[1]])
  })

  it('linked-sheet measurements and Copy takeoff match saved links by the pages’ files', async () => {
    const { store, tab, documents, pages } = await twins()
    const documentOf = (pageId: string) => pageDocumentOf(store, pageId) ?? tab
    const link = {
      id: 'link-1',
      pdf: { documentId: documents[0], pageId: pages[0] },
      to: { documentId: documents[1], pageId: pages[1] },
      transform: [1, 0, 0, 1, 0, 0],
    } as unknown as SetSheetToSheetLink
    expect(linkTransform([link], tab, pages[0], pages[1])).toBeNull()
    expect(linkTransform([link], documentOf, pages[0], pages[1])?.link.id).toBe('link-1')
    const view = {
      ...store.viewOf(),
      records: {
        ...store.viewOf().records,
        markups: [
          {
            id: 'm1',
            kind: 'measure-length',
            pageId: pages[1],
            subject: 'Beam',
            geometry: { points: [{ x: 1, y: 2 }] },
          },
        ],
      },
    } as never
    expect(measurementsOf(view, documentOf).map((m) => m.documentId)).toEqual([documents[1]])
  })

  it('Batch Link reads each page’s callouts in its own file, keys asked per file', async () => {
    const { store, documents, pages } = await twins()
    const asked: string[] = []
    const reading = await storeCalloutReading(store.viewOf(), store, async (id) => {
      asked.push(id)
      return []
    })
    expect(asked).toEqual(documents)
    expect([...reading.sheetNumbers]).toEqual([
      [pages[0], 'S-102'],
      [pages[1], 'S-103'],
    ])
  })

  it('Detect scales reads each page’s views in its own file; its Index gives the store’s reason', async () => {
    const { store, pages } = await twins({ views: [plan] })
    const view = store.viewOf()
    // The view's own index (the stand-in) has nothing.
    expect((await readIndexedScales(view)).size).toBe(0)
    const read = await readIndexedScales(view, store)
    expect([...read.keys()]).toEqual(pages)
    expect(read.get(pages[0])?.views).toEqual([plan])
    const request = vi.fn()
    const index = serviceDetectScalesIndex(
      () => ({ request }) as unknown as DrawingIndexService,
      () => () => {},
    )
    expect(await index.index(view, pages)).toBe(NO_OWN_FILE_MESSAGE)
    expect(request).not.toHaveBeenCalled()
  })

  /** A service whose runs are kept by document: what each was asked, and its status. */
  const fakeService = () => {
    const asked: [string, unknown][] = []
    const statuses = new Map<string, { state: string; done: number; total: number; error: null }>()
    const service = {
      request: vi.fn(async (documentId: string, request: unknown) => {
        asked.push([documentId, request])
        const status = { state: 'running', done: 0, total: 1, error: null }
        statuses.set(documentId, status)
        return { ...status, documentId }
      }),
      status: (documentId: string) => statuses.get(documentId) ?? null,
      subscribe: () => () => {},
    }
    return { asked, statuses, service: service as unknown as DrawingIndexService }
  }

  it('an Analyze of the tab’s pages runs each page’s sheet file with its pages and passes', async () => {
    const { store, documents, pages } = await twins()
    const { asked, service } = fakeService()
    const run = await requestPageDocuments(service, store, pages, {
      passes: ['regions'],
      firstPageId: pages[1],
      pagePasses: { [pages[0]]: ['regions'], [pages[1]]: ['rooms' as never] },
    })
    expect(run).toEqual({ refusal: null, documentIds: documents })
    expect(asked).toEqual([
      [
        documents[0],
        {
          passes: ['regions'],
          pageIds: [pages[0]],
          firstPageId: null,
          pagePasses: { [pages[0]]: ['regions'] },
        },
      ],
      [
        documents[1],
        {
          passes: ['regions'],
          pageIds: [pages[1]],
          firstPageId: pages[1],
          pagePasses: { [pages[1]]: ['rooms'] },
        },
      ],
    ])
    // No page loaded: nothing runs, and why.
    expect(await requestPageDocuments(service, store, ['nope'])).toEqual({
      refusal: PAGES_NOT_LOADED,
      documentIds: [],
    })
  })

  it('Detect scales › Index on the tab runs the pages’ sheet files; its progress joins them', async () => {
    const { store, documents, pages } = await twins({ views: [plan] })
    const view = store.viewOf()
    const { asked, statuses, service } = fakeService()
    const index = serviceDetectScalesIndex(
      () => service,
      () => () => {},
    )
    expect(await index.index(view, [pages[1]], store)).toBeNull()
    expect(asked).toEqual([
      [documents[1], { passes: ['sheet', 'views'], pageIds: [pages[1]], firstPageId: null }],
    ])
    expect(asked.some(([id]) => id === view.documentId)).toBe(false)
    expect(index.progress(view.documentId)).toEqual({ running: true, done: 0, total: 1 })
    statuses.set(documents[1], { state: 'done', done: 1, total: 1, error: null })
    expect(index.progress(view.documentId)).toEqual({ running: false, done: 1, total: 1 })
  })

  it('Batch Link’s Index on the tab runs its pages’ sheet files, not the view', async () => {
    const { store, documents, pages } = await twins()
    const view = store.viewOf()
    const { asked, service } = fakeService()
    const index = serviceBatchLinkIndex(
      () => service,
      () => () => {},
    )
    expect(await index.index(view.documentId, { document: view, store })).toBeNull()
    expect(asked.map(([id]) => id)).toEqual(documents)
    expect(asked[0]![1]).toMatchObject({ passes: ['callouts', 'views'], pageIds: [pages[0]] })
    expect(index.progress(view.documentId)).toMatchObject({ state: 'running', done: 0, total: 2 })
    // A single PDF (it has its own file) still runs as itself.
    const pdf = markupHistory().document
    asked.length = 0
    await index.index(pdf.documentId, { document: pdf, store })
    expect(asked.map(([id]) => id)).toEqual([pdf.documentId])
  })

  it('joins the runs’ progress of the pages’ files', () => {
    const run = (state: 'running' | 'done', done: number, error: string | null = null) =>
      ({ state, done, total: 2, error }) as never
    expect(joinedProgress([null])).toBeNull()
    expect(joinedProgress([run('done', 2), run('running', 1, 'x')])).toEqual({
      state: 'running',
      done: 3,
      total: 4,
      error: 'x',
    })
  })
})

describe('Pick fit and Align pages on the tab (SG-6)', () => {
  it('a sheet file’s page opens on the tab showing it (Pick fit’s openPage)', async () => {
    const { store, tab, documents, pages } = await twins()
    const views = [
      ['other-pdf', null],
      [tab, store],
    ] as const
    expect(openPageIn(views, { documentId: documents[1], pageId: pages[1] })).toEqual({
      documentId: tab,
      pageId: pages[1],
    })
    expect(openPageIn(views, { documentId: 'sf-elsewhere', pageId: 'sf-elsewhere-p0' })).toBeNull()
  })

  it('Pick fit opens a twin’s view against the other twin’s fit, both on the tab', async () => {
    const { store, tab, documents, pages } = await twins()
    const fit = (i: 0 | 1, status: ViewFit['status']) =>
      ({
        documentId: documents[i],
        viewId: 'view:0:v1',
        pageId: pages[i],
        status,
        quality: 'good',
        pairs: [],
      }) as unknown as ViewFit
    const fits: ViewFitIndex = {
      grid: null,
      fits: [fit(0, 'unaligned'), fit(1, 'grid')],
      fit: (documentId, viewId) =>
        fits.fits.find((each) => each.documentId === documentId && each.viewId === viewId),
    } as ViewFitIndex
    const openPage = (ref: { documentId: string; pageId: string }) =>
      openPageIn([[tab, store]], ref)
    const view = store.viewOf()
    const picked = fitPickPages(
      fits,
      { documentId: documents[0], viewId: 'view:0:v1' },
      [view],
      openPage,
    )
    expect(picked.missing).toBeNull()
    expect(picked.reference).toBe(fits.fits[1])
    expect(picked.older).toEqual({ documentId: tab, pageId: pages[0] })
    expect(picked.newer).toEqual({ documentId: tab, pageId: pages[1] })
    // Without the tab's resolution, the sheet files read as not open.
    expect(
      fitPickPages(fits, { documentId: documents[0], viewId: 'view:0:v1' }, [view]).missing,
    ).toBe('Open the PDF of the view first.')
  })

  it('Align pages draws a revision’s page from its document’s reader at its place', () => {
    const history = markupHistory()
    const document = history.document
    const reader = {} as PdfReader
    const contentOf = readerContentOf([document], (id) =>
      id === document.documentId ? reader : null,
    )
    expect(contentOf(document.documentId, 'page-2')).toEqual({
      reader,
      sourceIndex: 1,
      fileKey: document.source.assetId,
    })
    expect(contentOf(document.documentId, 'nope')).toBeNull()
    expect(contentOf('other', 'page-1')).toBeNull()
  })
})

describe('link previews on the tab (SG-6)', () => {
  it('captions a page of the tab from its own sheet file’s index, not the view’s', async () => {
    const { index, store, pages } = await twins()
    const view = store.viewOf()
    const reader = new DocumentIndexReader(index)
    expect(await previewSheetOf(view, pages[1], reader, store)).toMatchObject({
      pageId: pages[1],
      sheetNumber: 'S-103',
    })
    // The view's own index (the stand-in) has no sheet.
    expect(await previewSheetOf(view, pages[1], reader)).toBeNull()
  })
})
