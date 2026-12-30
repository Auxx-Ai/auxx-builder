/**
 * The readers for concrete (D6, W5), their pure parts on small synthetic fixtures: heights from
 * levels (given, two named levels, the plan's level to the next), wall runs with their confidence,
 * footing rows matched to plan marks with the unmatched listed apart, and the shared paging the
 * tools use.
 */
import { describe, expect, it, afterEach, beforeEach } from 'vitest'
import { listPage } from '../../agent/core/paging'
import type { DrawingElement, DrawingOccurrence } from '../drawing-index/elements'
import {
  footingReadings,
  type LevelLike,
  levelNamed,
  viewLevelAt,
  type WallRunLike,
  wallHeightOf,
  wallReadings,
  wallsByThickness,
} from './concrete-readers'
import type { PDFDocumentProxy } from 'pdfjs-dist'
import { createPdfReader } from '../../integrations/pdf/reader'
import { markupHistory } from '../commands/test-fixtures'
import type { PdfDocument } from '../model/document'
import { serializePdfDocument } from '../model/serialization'
import { createPdfDocumentReader } from './document-reader'
import { drawingSource } from './drawing-source'
import { registerAgentHost, registerAgentTools, runAgentTool } from '../../agent/core/registry'
import { PdfHistory, runPdfCommand } from '../commands/history'
import { createPdfAgentHost } from './host'
import { PDF_AGENT_TOOL_GROUP, PDF_AGENT_TOOLS } from './tools'
import { createFileSheetStore } from '../store/file-store'
import { fileSheetQuery } from '../store/file-query'
import { storeFixture, textReader } from '../store/test-fixtures'
import type { PageContent } from '../store/types'
import { storeReadSheets } from './document-reader-core'
import { targetContentAt, targetQuery } from './target-query'

const level = (
  id: string,
  name: string,
  order: number,
  mm: number,
  extra: Partial<LevelLike> = {},
): LevelLike => ({
  id,
  name,
  aliases: [],
  order,
  elevations: [{ discipline: 'structural', elevationMm: mm }],
  checks: [],
  ...extra,
})

const LEVELS = [
  level('l1', 'LEVEL 1', 0, 0, { aliases: ['L1'] }),
  level('l2', 'LEVEL 2', 1, 3600),
  level('roof', 'ROOF', 2, 7200),
]

describe('wall heights from levels', () => {
  it('takes a given height as it is, high', () => {
    const height = wallHeightOf({ input: 3000.4, list: LEVELS })
    expect(height).toMatchObject({ heightMm: 3000, from: 'input', confidence: 'high', reasons: [] })
  })

  it('takes two named levels (names or aliases, case aside)', () => {
    const height = wallHeightOf({ levels: { base: 'l1', top: 'level 2' }, list: LEVELS })
    expect(height).toMatchObject({
      heightMm: 3600,
      from: 'levels',
      base: { name: 'LEVEL 1', elevation: 0 },
      top: { name: 'LEVEL 2', elevation: 3600 },
      confidence: 'high',
    })
    expect(levelNamed(LEVELS, ' Level  2 ')?.id).toBe('l2')
  })

  it('refuses a level it does not know, or a top not above the base', () => {
    expect(wallHeightOf({ levels: { base: 'L1', top: 'L9' }, list: LEVELS })).toMatch(/“L9”/)
    expect(wallHeightOf({ levels: { base: 'ROOF', top: 'L1' }, list: LEVELS })).toMatch(/not above/)
  })

  it('reads the plan level to the next one up, medium (floor to floor)', () => {
    const height = wallHeightOf({ list: LEVELS, at: { levelId: 'l2', discipline: null } })
    expect(height).toMatchObject({
      heightMm: 3600,
      from: 'floor-to-floor',
      confidence: 'medium',
      reasons: ['floor-to-floor'],
    })
  })

  it('is low with levels in doubt, and without a level or a level above', () => {
    const doubtful = [LEVELS[0], { ...LEVELS[1], checks: ['two elevations'] }]
    expect(wallHeightOf({ list: doubtful, at: { levelId: 'l1', discipline: null } })).toMatchObject(
      { confidence: 'low', reasons: ['floor-to-floor', 'levels-in-doubt'] },
    )
    expect(wallHeightOf({ list: LEVELS, at: { levelId: 'roof', discipline: null } })).toMatchObject(
      { heightMm: null, confidence: 'low', reasons: ['no-level-above'] },
    )
    expect(wallHeightOf({ list: LEVELS, at: null })).toMatchObject({
      heightMm: null,
      reasons: ['plan-at-no-level'],
    })
    expect(wallHeightOf({ list: [] })).toMatchObject({ heightMm: null, reasons: ['no-levels'] })
  })

  it('takes the plan discipline’s elevation first', () => {
    const list = [
      level('a', 'A', 0, 0),
      {
        ...level('b', 'B', 1, 3000),
        elevations: [
          { discipline: 'structural', elevationMm: 3000 },
          { discipline: 'architectural', elevationMm: 3100 },
        ],
      },
    ]
    expect(
      (
        wallHeightOf({ list, at: { levelId: 'a', discipline: 'architectural' } }) as {
          heightMm: number
        }
      ).heightMm,
    ).toBe(3100)
  })

  it('places a page point in the smallest placed view holding it', () => {
    const views = [
      {
        documentId: 'd',
        pageId: 'p',
        boxMm: { minX: 0, minY: 0, maxX: 400, maxY: 300 },
        levelId: 'l1',
        discipline: 'structural',
      },
      {
        documentId: 'd',
        pageId: 'p',
        boxMm: { minX: 10, minY: 10, maxX: 100, maxY: 100 },
        levelId: 'l2',
        discipline: null,
      },
      {
        documentId: 'd',
        pageId: 'q',
        boxMm: { minX: 0, minY: 0, maxX: 400, maxY: 300 },
        levelId: 'roof',
        discipline: null,
      },
    ]
    expect(viewLevelAt(views, 'd', 'p', { x: 50, y: 50 })?.levelId).toBe('l2')
    expect(viewLevelAt(views, 'd', 'p', { x: 300, y: 200 })?.levelId).toBe('l1')
    expect(viewLevelAt(views, 'd', 'p', { x: 500, y: 200 })).toBeNull()
  })
})

const run = (
  lengthRealMm: number,
  thicknessRealMm: number,
  extra: Partial<WallRunLike> = {},
): WallRunLike => ({
  points: [
    { x: 0, y: 0 },
    { x: lengthRealMm / 100, y: 0 },
  ],
  closed: false,
  lengthRealMm,
  openingLengthRealMm: 0,
  thicknessMm: thicknessRealMm / 100,
  thicknessRealMm,
  doors: 0,
  ...extra,
})

describe('wall runs', () => {
  const given = wallHeightOf({ input: 3000, list: [] }) as Exclude<
    ReturnType<typeof wallHeightOf>,
    string
  >

  it('lists runs longest first with net length, face area and volume', () => {
    const walls = wallReadings(
      [run(2000, 200), run(6000, 300, { openingLengthRealMm: 1000, doors: 1 })],
      given,
      true,
    )
    expect(walls.map((w) => w.id)).toEqual(['wall-1', 'wall-2'])
    expect(walls[0]).toMatchObject({
      length: 6000,
      openingLength: 1000,
      netLength: 5000,
      thickness: 300,
      height: 3000,
      faceAreaM2: 15,
      volumeM3: 4.5,
      doors: 1,
      confidence: 'high',
      reasons: [],
    })
    // 0.3 m at 1:100 is 3 paper mm, about 8.5 pt.
    expect(walls[0].thicknessPt).toBeCloseTo(8.5, 1)
  })

  it('flags stubs low, short and thick runs medium, and a disagreeing scale', () => {
    const [thick, short, stub] = wallReadings(
      [run(5000, 500), run(800, 150), run(300, 200)],
      given,
      true,
    )
    expect(thick).toMatchObject({ confidence: 'medium', reasons: ['thick-for-a-wall'] })
    expect(short).toMatchObject({ confidence: 'medium', reasons: ['short-run'] })
    expect(stub).toMatchObject({ confidence: 'low', reasons: ['shorter-than-twice-thickness'] })
    const [scaled] = wallReadings([run(5000, 200)], given, false)
    expect(scaled).toMatchObject({ confidence: 'medium', reasons: ['scale-sources-disagree'] })
  })

  it('carries the height’s level and reasons, and no volume without a height', () => {
    const none = wallHeightOf({ list: [] }) as Exclude<ReturnType<typeof wallHeightOf>, string>
    const [wall] = wallReadings([run(5000, 200)], none, true)
    expect(wall).toMatchObject({
      height: null,
      faceAreaM2: null,
      volumeM3: null,
      confidence: 'low',
      reasons: ['no-levels'],
    })
  })

  it('sums the runs by thickness, thickest first', () => {
    const walls = wallReadings([run(4000, 200), run(2000, 200), run(3000, 300)], given, true)
    expect(wallsByThickness(walls)).toEqual([
      { thickness: 300, runs: 1, netLength: 3000, volumeM3: 2.7 },
      { thickness: 200, runs: 2, netLength: 6000, volumeM3: 3.6 },
    ])
  })
})

const tag = (pageId: string, x: number, scale = '1/8"'): DrawingOccurrence => ({
  documentId: 'd',
  pageId,
  atMm: { x, y: 10 },
  scale,
  from: 'tag',
})

const footing = (
  mark: string,
  row: Partial<NonNullable<NonNullable<DrawingElement['schedule']>['row']>> | null,
  occurrences: DrawingOccurrence[],
  extra: Partial<DrawingElement> = {},
): DrawingElement => ({
  key: `footing|${mark}`,
  elementKind: 'footing',
  mark,
  schedule:
    row === null
      ? null
      : {
          documentId: 'd',
          tableEntryId: 't1',
          pageId: 'sched',
          title: 'FOOTING SCHEDULE',
          row: { index: 2, mark, values: { MARK: mark }, ...row },
          kind: 'footing',
        },
  occurrences,
  finding: null,
  status: 'candidate',
  ...extra,
})

describe('footings', () => {
  const sheetOf = (_: string, pageId: string) =>
    ({ plan: 'S-101', other: 'S-102', sched: 'S-001' })[pageId] ?? null

  it('matches rows to plan marks with sizes, and lists the unmatched apart', () => {
    const { footings, unmatched } = footingReadings({
      elements: [
        footing('F1', { widthMm: 1800, depthMm: 1800, thicknessMm: 600, size: '6\'-0" x 6\'-0"' }, [
          tag('plan', 10),
          tag('plan', 20),
        ]),
        footing('F2', { widthMm: 1200 }, [tag('plan', 30)]),
        footing('F3', { widthMm: 900, depthMm: 900, thicknessMm: 450 }, []),
        footing('F4', {}, [tag('plan', 40)]),
        footing('F5', { diameterMm: 1500, thicknessMm: 900 }, [tag('plan', 50)]),
      ],
      unscheduled: [{ mark: 'F12', documentId: 'd', pageId: 'plan', atMm: { x: 60, y: 10 } }],
      sheetOf,
    })
    const by = new Map(footings.map((f) => [f.mark, f]))
    expect(by.get('F1')).toMatchObject({
      matched: true,
      width: 1800,
      length: 1800,
      depth: 600,
      planMarks: 2,
      sizeText: '6\'-0" x 6\'-0"',
      schedule: { sheet: 'S-001', title: 'FOOTING SCHEDULE', row: 2 },
      confidence: 'high',
    })
    expect(by.get('F1')!.places[0]).toMatchObject({ sheet: 'S-101', pageId: 'plan' })
    expect(by.get('F2')).toMatchObject({
      confidence: 'medium',
      reasons: ['size-partial', 'no-depth'],
    })
    expect(by.get('F3')).toMatchObject({
      matched: false,
      confidence: 'low',
      reasons: ['no-plan-mark'],
    })
    expect(by.get('F4')).toMatchObject({ confidence: 'low', reasons: ['no-size'] })
    expect(by.get('F5')).toMatchObject({
      diameter: 1500,
      width: null,
      depth: 900,
      confidence: 'high',
    })
    expect(by.get('F12')).toMatchObject({
      matched: false,
      schedule: null,
      status: 'unscheduled',
      confidence: 'low',
      reasons: ['no-schedule-row'],
    })
    expect(unmatched.rows).toEqual(['F3'])
    expect(unmatched.marks).toMatchObject([{ mark: 'F12', sheet: 'S-101' }])
    expect(footings.map((f) => f.mark)).toEqual(['F1', 'F2', 'F3', 'F4', 'F5', 'F12'])
  })

  it('counts a mark once per scale, and flags a quantity that differs', () => {
    const { footings } = footingReadings({
      elements: [
        footing(
          'F1',
          { widthMm: 1800, depthMm: 1800, thicknessMm: 600 },
          [
            tag('plan', 10),
            tag('plan', 20),
            // The same footings on a key plan: not counted again.
            tag('other', 10, '1/32"'),
          ],
          { quantity: 3 },
        ),
      ],
      unscheduled: [],
      sheetOf,
    })
    expect(footings[0]).toMatchObject({
      planMarks: 2,
      quantity: 3,
      confidence: 'medium',
      reasons: ['count-differs'],
    })
  })

  it('keeps one plan’s marks, moving rows marked elsewhere to unmatched, and filters by mark', () => {
    const elements = [
      footing('F1', { widthMm: 1800, depthMm: 1800, thicknessMm: 600 }, [tag('plan', 10)]),
      footing('F2', { widthMm: 1200, depthMm: 1200, thicknessMm: 450 }, [tag('other', 10)]),
    ]
    const onPlan = footingReadings({
      elements,
      unscheduled: [],
      sheetOf,
      pageIds: new Set(['plan']),
    })
    expect(onPlan.footings.map((f) => f.mark)).toEqual(['F1'])
    expect(onPlan.unmatched.rows).toEqual(['F2'])
    const one = footingReadings({ elements, unscheduled: [], sheetOf, marks: ['f-2'] })
    expect(one.footings.map((f) => f.mark)).toEqual(['F2'])
  })

  it('leaves out other kinds, and lifts a confirmed medium reading to high', () => {
    const { footings } = footingReadings({
      elements: [
        footing('C1', { widthMm: 600, depthMm: 600 }, [tag('plan', 10)], { elementKind: 'column' }),
        footing('F2', { widthMm: 1200 }, [tag('plan', 30)], { status: 'confirmed' }),
      ],
      unscheduled: [],
      sheetOf,
    })
    expect(footings.map((f) => [f.mark, f.confidence])).toEqual([['F2', 'high']])
  })
})

describe('paging (C2, the shared helpers the tools use)', () => {
  const items = Array.from({ length: 5 }, (_, i) => i)

  it('pages with limit and cursor, and says when it is cut', () => {
    expect(listPage(items, { limit: 2 }, 'read_walls')).toEqual({
      rows: [0, 1],
      page: { total: 5, truncated: true, nextCursor: '2' },
    })
    expect(listPage(items, { limit: 2, cursor: '4' }, 'read_walls')).toEqual({
      rows: [4],
      page: { total: 5, truncated: false },
    })
    expect(listPage([], { limit: 2 }, 'read_walls')).toEqual({
      rows: [],
      page: { total: 0, truncated: false },
    })
  })

  it('refuses a cursor it did not give, naming the next step', () => {
    expect(listPage(items, { limit: 2, cursor: 'x' }, 'read_walls')).toMatch(
      /not one read_walls gave/,
    )
    expect(listPage(items, { limit: 2, cursor: '-1' }, 'read_walls')).toMatch(/cursor/)
  })
})

describe('footings of the Ryan set (RY6b, RY7, RY8)', () => {
  const sheetOf = (_: string, pageId: string) => ({ plan: 'S-101' })[pageId] ?? null

  it('takes length from LENGTH, never the DEPTH read as thickness', () => {
    const { footings } = footingReadings({
      elements: [
        footing('F1', { widthMm: 1219.2, lengthMm: 1828.8, thicknessMm: 457.2 }, [tag('plan', 10)]),
      ],
      unscheduled: [],
      sheetOf,
    })
    expect(footings[0]).toMatchObject({ width: 1219, length: 1829, depth: 457 })
  })

  it('keeps the stacked tag’s column type and top of footing elevation on its place', () => {
    const stacked: DrawingOccurrence = {
      ...tag('plan', 10),
      stack: { above: 'C-A', elevation: { text: `199'-6"`, mm: 60807.6 } },
    }
    const { footings } = footingReadings({
      elements: [
        footing('F8', { widthMm: 2438.4, depthMm: 2438.4, thicknessMm: 609.6 }, [
          stacked,
          tag('plan', 20),
        ]),
      ],
      unscheduled: [],
      sheetOf,
    })
    expect(footings[0].topsOfFooting).toEqual([`199'-6"`])
    expect(footings[0].places[0]).toMatchObject({
      columnType: 'C-A',
      topOfFooting: { text: `199'-6"`, elevationMm: 60807.6 },
    })
    expect(footings[0].places[1].topOfFooting).toBeUndefined()
  })

  it('names a size cell filled but not read whole', () => {
    const { footings } = footingReadings({
      elements: [
        footing(
          'F11',
          {
            widthMm: 1828.8,
            thicknessMm: 457.2,
            size: `6'-0" x 6#-0" x 1'-6"`,
            sizeUnread: { column: 'SIZE', text: `6'-0" x 6#-0" x 1'-6"` },
          },
          [tag('plan', 10)],
        ),
      ],
      unscheduled: [],
      sheetOf,
    })
    expect(footings[0]).toMatchObject({
      sizeUnread: { column: 'SIZE', text: `6'-0" x 6#-0" x 1'-6"` },
      confidence: 'medium',
    })
    expect(footings[0].reasons).toContain('size-unread')
  })
})

describe('document-reader-cache', () => {
  describe('the background reader’s parsed PDFs (CF-0)', () => {
    it('bug 7: reads an unchanged library PDF without parsing it again', async () => {
      let stored: PdfDocument = structuredClone(markupHistory().document)
      let reads = 0
      const reader = createPdfDocumentReader({
        library: {
          entries: async () => [{ id: stored.documentId, kind: 'pdf', trashed: false }],
          readPdf: async () => {
            reads++
            return JSON.parse(serializePdfDocument(stored))
          },
          bytes: async () => null,
        },
        openPdfs: () => null,
      })
      const first = await reader.target(null, stored.documentId)
      const second = await reader.target(null, stored.documentId)
      if ('refusal' in first || 'refusal' in second) throw new Error('not read')
      expect(reads).toBe(2)
      expect(second.document).toBe(first.document)
      stored = { ...stored, revisionId: 'rev-next', name: 'Renamed' }
      const third = await reader.target(null, stored.documentId)
      if ('refusal' in third) throw new Error('not read')
      expect(third.document).not.toBe(first.document)
      expect(third.document.name).toBe('Renamed')
    })
  })

  describe('reads of a PDF the session has open', () => {
    it('free each page the index reads (text, linework) through the session’s reader', async () => {
      const cleanups: number[] = []
      const proxies = [0, 1].map((i) => ({
        view: [0, 0, 612, 792],
        userUnit: 1,
        rotate: 0,
        getTextContent: async () => ({ items: [], styles: {} }),
        getOperatorList: async () => ({ fnArray: [], argsArray: [] }),
        cleanup: () => {
          cleanups.push(i)
          return true
        },
      }))
      const pdf = {
        numPages: 2,
        getPage: async (n: number) => proxies[n - 1],
        getPageLabels: async () => null,
      } as unknown as PDFDocumentProxy
      const forms = { prepare: async () => {}, setFormValues() {}, setEditingField() {} }
      const session = createPdfReader(pdf, forms)
      const live = markupHistory().document
      const reader = createPdfDocumentReader({
        library: {
          entries: async () => [{ id: live.documentId, kind: 'pdf', trashed: false }],
          readPdf: async () => null,
          bytes: async () => null,
        },
        openPdfs: () => ({
          document: (id) => (id === live.documentId ? live : null),
          reader: async () => session,
          author: () => '',
        }),
      })
      const target = await reader.target(null, live.documentId)
      if ('refusal' in target) throw new Error(target.refusal)
      expect(target.source).toBe('session')
      // What `indexPage` reads of each page (`./drawing-source`).
      const source = drawingSource(target)
      for (const page of live.pages) {
        await source.text(page.id)
        await source.linework(page.id, true)
      }
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect([...new Set(cleanups)].sort()).toEqual([0, 1])
      expect(reader.openReaders()).toBe(0)
    })
  })
})

describe('host-condition', () => {
  describe('hostConditionId on the condition tools', () => {
    let history: PdfHistory
    const cleanups: (() => void)[] = []
    beforeEach(() => {
      history = new PdfHistory(structuredClone(markupHistory().document))
      cleanups.push(registerAgentTools(PDF_AGENT_TOOL_GROUP, PDF_AGENT_TOOLS))
      cleanups.push(
        registerAgentHost(
          createPdfAgentHost({
            document: () => history.document,
            history: () => history,
            busy: () => null,
            activeTool: () => null,
            run: (mutate, options) => runPdfCommand(history, mutate, options),
            undo: () => !!history.undo(),
            redo: () => !!history.redo(),
            selection: () => [],
            select: () => {},
            activePageId: () => 'page-1',
            author: () => 'Agent Ann',
            pageText: async () => ({ pageIndex: 0, runs: [] }),
            renderPage: async () => ({ png: new Uint8Array(), width: 1, height: 1 }),
          }),
        ),
      )
    })
    afterEach(() => {
      while (cleanups.length) cleanups.pop()!()
    })

    const made = async (kind: string, name: string) => {
      const result = await runAgentTool('create_condition', { kind, name })
      if (!result.ok) throw new Error(result.reason)
      return (result.value as { condition: { id: string } }).condition.id
    }
    const hostOf = (id: string) =>
      history.document.records.measurementTypes.find((type) => type.id === id)?.hostConditionId

    it('edit_condition sets and clears it, each one undo step, and refuses what cannot hold it', async () => {
      const wall = await made('linear', 'Wall')
      const blockout = await made('area', 'Blockout')
      const elevation = await made('area', 'Elevation')
      expect(
        (await runAgentTool('edit_condition', { conditionId: blockout, hostConditionId: wall })).ok,
      ).toBe(true)
      expect(hostOf(blockout)).toBe(wall)
      history.undo()
      expect(hostOf(blockout)).toBeUndefined()

      const refused = await runAgentTool('edit_condition', {
        conditionId: blockout,
        hostConditionId: elevation,
      })
      expect(refused).toMatchObject({ ok: false })
      expect(hostOf(blockout)).toBeUndefined()

      await runAgentTool('edit_condition', { conditionId: blockout, hostConditionId: wall })
      await runAgentTool('edit_condition', { conditionId: blockout, hostConditionId: null })
      expect(hostOf(blockout)).toBeUndefined()
    })

    it('create_condition takes it, and the dry run reads it back', async () => {
      const wall = await made('linear', 'Wall')
      const result = await runAgentTool('create_condition', {
        kind: 'area',
        name: 'Blockout',
        hostConditionId: wall,
        dryRun: true,
      })
      expect(JSON.stringify(result)).toContain(`"hostConditionId":"${wall}"`)
    })
  })
})

describe('target-query', () => {
  function target() {
    const history = new PdfHistory(storeFixture().document)
    const document = history.currentDocument
    const reader = textReader(['a', 'b'])
    const store = createFileSheetStore({
      document: () => history.currentDocument,
      reader: () => reader,
      run: (mutate) => runPdfCommand(history, mutate),
    })
    const own: PageContent = { reader, sourceIndex: 99, fileKey: 'own' }
    const contentOf = async () => own
    return { document, history, store, reader, contentOf, own }
  }

  describe('targetQuery and targetContentAt', () => {
    it('read the store while it answers for the target document', async () => {
      const { document, store, contentOf, history } = target()
      const sheets = storeReadSheets(store, document, contentOf)
      const read = { documentId: document.documentId, document, contentOf, sheets }
      expect(targetQuery(read)).toBe(store.query)
      const page = document.pages[0]
      const content = await targetContentAt(read, {
        documentId: document.documentId,
        pageId: page.id,
      })
      expect(content.sourceIndex).toBe(page.sourceIndex)
      // An edit moves the store past the target's document: the document's own scan answers.
      runPdfCommand(history, (candidate) => {
        candidate.name = 'Renamed'
      })
      expect(targetQuery(read)).toBe(fileSheetQuery(document))
    })

    it('fall back to the file without a store, refusing another document', async () => {
      const { document, contentOf, own } = target()
      const read = { documentId: document.documentId, document, contentOf }
      expect(targetQuery(read)).toBe(fileSheetQuery(document))
      const page = document.pages[0].id
      await expect(
        targetContentAt(read, { documentId: document.documentId, pageId: page }),
      ).resolves.toBe(own)
      await expect(targetContentAt(read, { documentId: 'other', pageId: page })).rejects.toThrow()
    })
  })
})
