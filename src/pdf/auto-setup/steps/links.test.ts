/** Auto-setup's links step: Batch Link's rows for the PDF in front. */
import { describe, expect, it, afterEach, vi } from 'vitest'
import { PdfHistory, runPdfCommand } from '../../commands/history'
import type { DrawingView } from '../../drawing/views'
import type { CalloutReading } from '../../drawing-index/callout-reading'
import {
  type IndexedCallout,
  type IndexPass,
  PASS_VERSIONS,
  sheetContext,
} from '../../drawing-index/passes'
import type { IndexJobState } from '../../drawing-index/service'
import type { PdfDocument } from '../../model/document'
import { createPdfDocument } from '../../model/factory'
import type { AutoSetupIndexRuns, AutoSetupEnvironment } from '../step'
import { testIndex } from '../test-fixtures'
import { type LinksStepData, linksStep, setIndexRuns } from './links'
import { markupHistory } from '../../commands/test-fixtures'
import { pdfDocumentErrors } from '../../model/validation'
import { bookmarksStep } from './bookmarks'
import { labelsStep } from './labels'
import { memoryDrawingIndexStore } from '../../../persistence/drawing-index-store'
import type { ProjectSheet } from '../../../persistence/project-register'
import { sheetFileDocumentId, sheetFilePageId } from '../../../persistence/sheet-file-ref'
import { textRun } from '../../drawing/test-fixtures'
import { configureDrawingIndex, indexKey } from '../../drawing-index/cache'
import { readCalloutCandidates } from '../../drawing-index/callout-resolver'

function documentOf(id: string, labels: readonly string[]): PdfDocument {
  const document = createPdfDocument({
    assetId: 'c'.repeat(64),
    fileName: `${id}.pdf`,
    byteLength: 10,
    pageCount: labels.length,
    pages: labels.map((_, sourceIndex) => ({
      sourceIndex,
      widthMm: 900,
      heightMm: 600,
      rotation: 0 as const,
    })),
  })
  document.documentId = id
  document.name = id
  document.pages.forEach((page, index) => {
    page.id = `${id}-p${index + 1}`
    page.label = labels[index]
  })
  return document
}

const callout = (reference: string, x: number, inDocuments?: string[]): IndexedCallout => ({
  id: `callout:${reference}:${x}`,
  text: `SEE ${reference}`,
  detail: null,
  sheet: reference,
  boxMm: { minX: x - 30, minY: 467, maxX: x + 30, maxY: 473 },
  reference,
  hotspot: { center: { x, y: 470 }, widthMm: 20, heightMm: 5, rotationDeg: 0 },
  targets: inDocuments
    ? inDocuments.map((documentId) => ({ sheet: reference, documentId }))
    : [{ sheet: reference }],
})

const reading = (callouts: Record<string, IndexedCallout[]> = {}): CalloutReading => ({
  sheetNumbers: new Map(),
  callouts: new Map(Object.entries(callouts)),
  views: new Map(),
})

describe('links step', () => {
  it('gives add rows in the PDF, choose rows for a sheet in two members, and applies them', () => {
    const front = documentOf('a', ['A-101', 'A-102'])
    const b = documentOf('b', ['A-501'])
    const c = documentOf('c', ['A-501'])
    const data: LinksStepData = {
      members: [b, c],
      fileNames: new Map(),
      readings: new Map([
        [
          'a',
          reading({
            'a-p1': [callout('A-102', 150), callout('A-501', 300, ['b', 'c'])],
            'a-p2': [],
          }),
        ],
        ['b', reading()],
        ['c', reading()],
      ]),
    }
    const input = { document: front, index: testIndex(front), data }
    const rows = linksStep.rows(input)
    expect(rows.map((row) => [row.kind, row.suggestion])).toEqual([
      ['add', 'A-102 → A-102'],
      ['choose', 'A-501'],
    ])
    expect(rows[1].choices?.map((choice) => choice.id)).toEqual(['b:b-p1', 'c:c-p1'])

    const history = new PdfHistory(front)
    const chosen = rows.map((row, i) => ({
      ...row,
      id: `links:${row.key}`,
      step: 'links' as const,
      ticked: true,
      ...(i === 1 ? { choice: 'c:c-p1' } : {}),
    }))
    expect(runPdfCommand(history, linksStep.mutation(chosen, input)).status).toBe('committed')
    const links = history.document.records.markups.filter((markup) => markup.kind === 'link')
    expect(links.map((link) => link.kind === 'link' && link.geometry.action.kind)).toEqual([
      'page',
      'document',
    ])
    // A second run reads both as kept: nothing to offer.
    expect(linksStep.rows({ ...input, document: history.document })).toEqual([])
  })
})

describe('links step across the set', () => {
  /** Index runs that record what is asked, with each document's run state. */
  function runs(states: Record<string, IndexJobState> = {}) {
    const asked: [string, readonly IndexPass[], string][] = []
    const index: AutoSetupIndexRuns = {
      request: (documentId, passes, key) => void asked.push([documentId, passes, key]),
      state: (documentId) => states[documentId] ?? null,
      subscribe: () => () => {},
    }
    return { asked, index }
  }
  const detailCallout = (reference: string, x: number, documentId: string): IndexedCallout => ({
    ...callout(reference, x, [documentId]),
    detail: reference.split('/')[0],
    sheet: reference.split('/')[1],
    targets: [{ sheet: reference.split('/')[1], documentId }],
  })

  it('asks for the views of a member not indexed and waits for them while its run goes', () => {
    const front = documentOf('a', ['A-101'])
    const s = documentOf('s', ['S-301'])
    const readings = new Map<string, CalloutReading>([
      ['a', reading({ 'a-p1': [detailCallout('5/S-301', 300, 's')] })],
      ['s', { ...reading(), sheetNumbers: new Map([['s-p1', 'S-301']]) }],
    ])
    const { asked, index } = runs({ a: 'running', s: 'running' })
    setIndexRuns(front, [s], readings, index)
    expect(asked).toEqual([['s', ['sheet', 'views'], 'views:s']])
    expect(readings.get('s')?.viewsComing).toBe(true)
    const data: LinksStepData = { members: [s], fileNames: new Map(), readings }
    expect(linksStep.rows({ document: front, index: testIndex(front), data })).toEqual([])

    // The run is done: the views are read and the link opens the view.
    const view = {
      id: 'v1',
      number: '5',
      title: 'SECTION',
      titleBoxMm: null,
      scale: null,
      boxMm: { minX: 10, minY: 10, maxX: 100, maxY: 100 },
      rotation: 0,
      source: 'title',
      confidence: 'high',
    } as unknown as DrawingView
    const done = new Map(readings)
    done.set('s', { ...readings.get('s')!, views: new Map([['s-p1', [view]]]), viewsComing: false })
    const rows = linksStep.rows({
      document: front,
      index: testIndex(front),
      data: { ...data, readings: done },
    })
    expect(rows.map((row) => row.payload.action)).toMatchObject([
      { kind: 'document', documentId: 's', region: { from: { sheet: 'S-301', detail: '5' } } },
    ])
  })

  it('links the page of a member that is not a drawing set, without waiting', () => {
    const front = documentOf('a', ['A-101'])
    const s = documentOf('s', ['S-301'])
    const readings = new Map<string, CalloutReading>([
      ['a', reading({ 'a-p1': [detailCallout('5/S-301', 300, 's')] })],
      ['s', reading()],
    ])
    const { index } = runs({ s: 'not-a-drawing-set' })
    setIndexRuns(front, [s], readings, index)
    const data: LinksStepData = { members: [s], fileNames: new Map(), readings }
    const rows = linksStep.rows({ document: front, index: testIndex(front), data })
    expect(rows.map((row) => row.payload.action?.kind)).toEqual(['document'])
    expect(rows[0].payload.action).not.toHaveProperty('region')
  })

  it('reads the front PDF’s callouts after its own run where a page has none', () => {
    const front = documentOf('a', ['A-101', 'A-102'])
    // Page 2 has no raw callouts yet.
    const readings = new Map<string, CalloutReading>([['a', reading({ 'a-p1': [] })]])
    const going = runs({ a: 'running' })
    setIndexRuns(front, [], readings, going.index)
    expect(going.asked).toEqual([])
    const done = runs({ a: 'done' })
    setIndexRuns(front, [], readings, done.index)
    expect(done.asked.map(([id, passes]) => [id, passes])).toEqual([['a', ['callouts']]])
    expect(done.asked[0][2]).toBe('callouts:a')
  })
})

describe('bookmarks', () => {
  const BOX = { minX: 10, minY: 20, maxX: 110, maxY: 90 }

  /* Auto-setup's Sheets branch in the document's outline. */
  describe('bookmarksStep', () => {
    it('adds the Sheets branch, updates what it made and offers a replace for a hand edit', () => {
      const document = structuredClone(markupHistory().document)
      const sheets = (title: string) => [
        {
          pageId: 'page-1',
          sheetNumber: 'S-501',
          title,
          views: [{ number: '5', title: 'WALL SECTION', boxMm: BOX }],
        },
      ]
      const index = testIndex(document, sheets('WALL SECTIONS'))
      index.sheets![0].discipline = 'structural'
      const rows = bookmarksStep.rows({ document, index, data: undefined })
      expect(rows.map((row) => [row.pageId, row.kind])).toEqual([['page-1', 'add']])
      const chosen = rows.map((row) => ({
        ...row,
        id: `bookmarks:${row.key}`,
        step: 'bookmarks' as const,
        ticked: true,
      }))
      bookmarksStep.mutation(chosen, { document, index, data: undefined })(document, document)
      expect(
        document.records.outline?.map((entry) => [entry.depth, entry.title, entry.regionMm]),
      ).toEqual([
        [0, 'Sheets', undefined],
        [1, 'Structural', undefined],
        [2, 'S-501 Wall sections', undefined],
        [3, '5 · WALL SECTION', BOX],
      ])
      expect(pdfDocumentErrors(document)).toEqual([])
      expect(bookmarksStep.rows({ document, index, data: undefined })).toEqual([])

      const revised = testIndex(document, sheets('Wall sections and details'))
      expect(bookmarksStep.rows({ document, index: revised, data: undefined })[0].kind).toBe(
        'update',
      )

      const edited = document.records.outline![2]
      edited.title = 'My wall sections'
      delete edited.autoSetup
      const replace = bookmarksStep.rows({ document, index: revised, data: undefined })[0]
      expect(replace.kind).toBe('replace')
    })
  })
})

describe('labels', () => {
  /* Auto-setup's page labels. */
  describe('labelsStep', () => {
    it('adds, replaces, updates and asks to choose between duplicates', () => {
      const document = structuredClone(markupHistory().document)
      document.pages[1].label = 'Cover'
      const index = testIndex(document, [
        { pageId: 'page-1', sheetNumber: 'S-100' },
        { pageId: 'page-2', sheetNumber: 'S-200' },
      ])
      const rows = labelsStep.rows({ document, index, data: undefined })
      expect(rows.map((row) => [row.pageId, row.kind, row.suggestion])).toEqual([
        ['page-1', 'add', 'S-100'],
        ['page-2', 'replace', 'S-200'],
      ])

      const add = { ...rows[0], id: 'labels:page-1', step: 'labels' as const, ticked: true }
      labelsStep.mutation([add], { document, index, data: undefined })(document, document)
      expect(document.pages[0]).toMatchObject({ label: 'S-100', autoSetup: { step: 'labels' } })

      const revised = testIndex(document, [
        { pageId: 'page-1', sheetNumber: 'S-101' },
        { pageId: 'page-2', sheetNumber: 'S-101' },
      ])
      const again = labelsStep.rows({ document, index: revised, data: undefined })
      expect(again.map((row) => row.kind)).toEqual(['choose', 'choose'])

      const single = testIndex(document, [{ pageId: 'page-1', sheetNumber: 'S-101' }])
      const updated = labelsStep.rows({ document, index: single, data: undefined })
      expect(updated.find((row) => row.pageId === 'page-1')?.kind).toBe('update')
    })
  })
})

describe('links-register', () => {
  const box = (minX: number, minY: number, maxX: number, maxY: number) => ({
    minX,
    minY,
    maxX,
    maxY,
  })

  async function pdf(
    store: ReturnType<typeof memoryDrawingIndexStore>,
    documentId: string,
    asset: string,
    numbers: readonly string[],
  ): Promise<PdfDocument> {
    const document = createPdfDocument({
      documentId,
      name: documentId,
      assetId: asset,
      fileName: `${documentId}.pdf`,
      byteLength: 1,
      pageCount: numbers.length,
      pages: numbers.map((_, sourceIndex) => ({
        sourceIndex,
        widthMm: 914,
        heightMm: 610,
        rotation: 0 as const,
      })),
    })
    document.pages.forEach((page, i) => {
      page.id = `${documentId}-p${i + 1}`
      page.label = numbers[i]
    })
    const context = sheetContext(asset, document.pages)
    for (const [i, number] of numbers.entries())
      await store.put(
        { assetId: asset, sourceIndex: i, pass: 'sheet', passVersion: PASS_VERSIONS.sheet },
        {
          context,
          sheet: {
            sheetNumber: { text: number, boxMm: box(860, 95, 890, 110) },
            title: null,
            scale: null,
            confidence: 'high',
            titleBlockMm: box(780, 15, 900, 300),
          },
          layout: null,
        },
      )
    return document
  }

  describe('links step with the register (PS-11)', () => {
    afterEach(() => {
      configureDrawingIndex(null)
    })

    it('opens only the members the callouts name and links a sheet file’s current revision', async () => {
      const store = memoryDrawingIndexStore()
      configureDrawingIndex(store)
      const front = await pdf(store, 'front', 'f'.repeat(64), ['F-001'])
      const arch = await pdf(store, 'arch', 'a'.repeat(64), ['A-201'])
      const struct = await pdf(store, 'struct', 'b'.repeat(64), ['S-201'])
      await store.put(
        indexKey(front, front.pages[0].id, 'callouts')!,
        readCalloutCandidates([textRun('SEE A-201', 100, 400), textRun('SEE S-201', 300, 400)], 0),
      )
      const C = 'c'.repeat(64)
      const sheets: ProjectSheet[] = [
        {
          id: 's1',
          number: 'A-201',
          revisions: [
            { issueId: 'issue-1', documentId: 'arch', pageId: 'arch-p1' },
            {
              issueId: 'issue-1',
              documentId: sheetFileDocumentId(C),
              pageId: sheetFilePageId(C, 0),
              sha256: C,
            },
          ],
        },
        {
          id: 's2',
          number: 'S-201',
          revisions: [{ issueId: 'issue-1', documentId: 'struct', pageId: 'struct-p1' }],
        },
      ]
      const project = {
        members: [
          { documentId: 'front' },
          { documentId: 'arch', fileName: 'Arch.pdf' },
          { documentId: 'struct', fileName: 'Struct.pdf' },
        ],
        sheets,
      }
      const documents = new Map([front, arch, struct].map((d) => [d.documentId, d]))
      const document = vi.fn(async (id: string) => documents.get(id) ?? null)
      const environment: AutoSetupEnvironment = {
        library: {
          projectsContaining: async () => [{ id: 'p1', name: 'P1' }],
          readProject: async () => project,
        } as unknown as AutoSetupEnvironment['library'],
        document,
      }
      const data = await linksStep.load!({ document: front, index: testIndex(front), environment })
      expect(document.mock.calls.map(([id]) => id)).toEqual(['struct'])
      expect(data.members.map((m) => m.documentId)).toEqual(['struct'])
      const rows = linksStep.rows({ document: front, index: testIndex(front), data })
      expect(rows.map((row) => [row.kind, row.payload.action])).toEqual([
        [
          'add',
          {
            kind: 'document',
            documentId: sheetFileDocumentId(C),
            fileName: 'A-201.pdf',
            pageIndex: 0,
          },
        ],
        [
          'add',
          {
            kind: 'document',
            documentId: 'struct',
            fileName: 'Struct.pdf',
            pageLabel: 'S-201',
            pageIndex: 0,
          },
        ],
      ])
    })
  })
})
