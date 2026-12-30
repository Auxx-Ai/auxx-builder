/**
 * The stored index read back for the Drawing index panel: sheets with their views, tables, tags and
 * callouts from current entries only, with the document's page ids and numbers; nothing for another
 * page order, an older pass version or a changed sheet reading.
 */
import { describe, expect, it } from 'vitest'
import { memoryDrawingIndexStore } from '../../persistence/drawing-index-store'
import type { SheetRead } from '../drawing/title-block'
import { createPdfDocument } from '../model/factory'
import type { PdfDocument } from '../model/document'
import { textRun } from '../drawing/test-fixtures'
import { readCalloutCandidates, rememberSetCalloutKeys } from './callout-resolver'
import { DocumentIndexReader, readDocumentIndex } from './index-view'
import {
  areaVariant,
  INDEX_PASSES,
  PASS_VERSIONS,
  sheetContext,
  tablesBasis,
  viewsBasis,
} from './passes'

const ASSET = 'a'.repeat(64)
const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY })

const pdf = (sourceIndexes = [0, 1]): PdfDocument =>
  createPdfDocument({
    documentId: 'pdf-a',
    name: 'Arch',
    assetId: ASSET,
    fileName: 'A.pdf',
    byteLength: 1,
    pageCount: 2,
    pages: sourceIndexes.map((sourceIndex) => ({
      sourceIndex,
      widthMm: 914.4,
      heightMm: 609.6,
      rotation: 0,
    })),
  })

const stored = (number: string, title: string) => ({
  sheetNumber: { text: number, boxMm: box(800, 20, 880, 40) },
  title: { text: title, boxMm: box(800, 50, 880, 60) },
  scale: null,
  confidence: 'high' as const,
  titleBlockMm: box(780, 15, 900, 105),
})

/** Writes a full index of `document`'s pages (A-101 with a plan and a door schedule). */
async function seed(
  document: PdfDocument,
  store = memoryDrawingIndexStore(),
  passes: readonly (typeof INDEX_PASSES)[number][] = INDEX_PASSES,
) {
  const key = (sourceIndex: number, pass: (typeof INDEX_PASSES)[number]) => ({
    assetId: ASSET,
    sourceIndex,
    pass,
    passVersion: PASS_VERSIONS[pass],
  })
  const context = sheetContext(ASSET, document.pages)
  const sheets = [stored('A-101', 'FLOOR PLAN'), stored('A-601', 'SCHEDULES')]
  const read = (i: number): SheetRead => ({
    pageId: document.pages[i].id,
    number: i + 1,
    ...sheets[i],
  })
  for (const [i, page] of document.pages.entries()) {
    const s = page.sourceIndex
    if (passes.includes('sheet'))
      await store.put(key(s, 'sheet'), { context, sheet: sheets[i], layout: null })
    if (passes.includes('views'))
      await store.put(key(s, 'views'), {
        basis: viewsBasis(read(i)),
        views:
          i === 0
            ? [
                {
                  id: 'v1',
                  number: '1',
                  title: 'LEVEL 1 FLOOR PLAN',
                  titleBoxMm: null,
                  scale: null,
                  boxMm: box(100, 100, 500, 400),
                  rotation: 0,
                  source: 'title',
                  confidence: 'high',
                },
              ]
            : [],
      })
    if (passes.includes('tables'))
      await store.put(key(s, 'tables'), {
        basis: tablesBasis(read(i)),
        tables:
          i === 1
            ? [
                {
                  title: 'DOOR SCHEDULE',
                  boxMm: box(100, 300, 400, 500),
                  ruled: true,
                  rows: [
                    ['MARK', 'SIZE', 'TYPE'],
                    ['101A', '3-0 x 7-0', 'D3'],
                  ],
                  cells: [],
                  confidence: 'high',
                },
              ]
            : [],
        ids: i === 1 ? ['table:1:abc'] : [],
      })
    for (const pass of ['grids', 'levels'] as const)
      if (passes.includes(pass)) await store.put(key(s, pass), { variants: {} })
    if (passes.includes('tags'))
      await store.put(key(s, 'tags'), {
        pattern: 'p',
        tags: i === 0 ? [{ id: 'tag:0:t', text: '101A', boxMm: box(200, 200, 210, 205) }] : [],
      })
    if (passes.includes('callouts'))
      await store.put(
        key(s, 'callouts'),
        readCalloutCandidates(
          i === 0 ? [textRun('SEE A-601', 50, 50), textRun('5/S-201', 50, 70)] : [],
          s,
        ),
      )
  }
  return store
}

describe('readDocumentIndex (DI-2)', () => {
  it('reads the sheets, views, tables, tags and callouts of a fully indexed PDF', async () => {
    const document = pdf()
    const index = await readDocumentIndex(document, await seed(document))
    expect(index.state).toBe('current')
    expect(index.indexedPages).toBe(2)
    expect(
      index.sheets?.map((sheet) => [sheet.sheetNumber, sheet.title, sheet.discipline]),
    ).toEqual([
      ['A-101', 'FLOOR PLAN', 'architectural'],
      ['A-601', 'SCHEDULES', 'architectural'],
    ])
    const [first, second] = index.sheets!
    expect(first.pageId).toBe(document.pages[0].id)
    expect(first.entryId).toBe('sheet:0')
    expect(first.views?.map((view) => [view.title, view.kind, view.level])).toEqual([
      ['LEVEL 1 FLOOR PLAN', 'plan', 'LEVEL 1'],
    ])
    expect(second.views).toEqual([])
    expect(index.tables).toMatchObject([
      {
        entryId: 'table:1:abc',
        pageId: document.pages[1].id,
        pageNumber: 2,
        title: 'DOOR SCHEDULE',
      },
    ])
    expect(index.tables[0].rows[1][0]).toBe('101A')
    expect(index.tags).toMatchObject([{ entryId: 'tag:0:t', text: '101A' }])
    expect(index.callouts).toMatchObject([
      { pageId: document.pages[0].id, text: 'SEE A-601', sheet: 'A-601' },
    ])
    expect(index.callouts[0].entryId).toMatch(/^callout:0:/)
  })

  it('resolves the stored callouts against the set’s sheets as last read (PS-4)', async () => {
    const document = pdf()
    const store = await seed(document)
    const reader = new DocumentIndexReader(store)
    const before = await reader.read(document)
    expect(before.callouts.map((callout) => callout.sheet)).toEqual(['A-601'])
    // A new member of the set: no run, the same entries, the callout to it read.
    rememberSetCalloutKeys(document.documentId, [{ sheet: 'S-201', documentId: 'struct' }])
    try {
      const after = await reader.read(document)
      expect(after).not.toBe(before)
      expect(after.callouts.map((callout) => callout.sheet)).toEqual(['S-201', 'A-601'])
      expect(after.callouts[1].entryId).toBe(before.callouts[0].entryId)
    } finally {
      rememberSetCalloutKeys(document.documentId, [])
    }
  })

  it('reads nothing without a store or entries, and partial with some passes', async () => {
    const document = pdf()
    expect((await readDocumentIndex(document, null)).state).toBe('none')
    expect((await readDocumentIndex(document, memoryDrawingIndexStore())).sheets).toBeNull()
    const partial = await readDocumentIndex(document, await seed(document, undefined, ['sheet']))
    expect(partial.state).toBe('partial')
    expect(partial.indexedPages).toBe(0)
    expect(partial.sheets?.length).toBe(2)
    expect(partial.sheets?.[0].views).toBeNull()
  })

  it('takes no sheets for the same file in another page order, nor stale entries', async () => {
    const store = await seed(pdf())
    expect((await readDocumentIndex(pdf([1, 0]), store)).sheets).toBeNull()
    const bumped = { ...PASS_VERSIONS, views: PASS_VERSIONS.views + 1 }
    const stale = await readDocumentIndex(pdf(), store, bumped)
    expect(stale.state).toBe('partial')
    expect(stale.sheets?.[0].views).toBeNull()
    expect(stale.tables).toHaveLength(1)
  })

  it('reads the shapes pass where it ran, the tags it ties to shapes, and the count points (DI-3)', async () => {
    const document = pdf()
    const store = await seed(document)
    await store.put(
      { assetId: ASSET, sourceIndex: 0, pass: 'shapes', passVersion: PASS_VERSIONS.shapes },
      {
        shapes: [
          {
            id: 'shape:0:s',
            fill: '#c0c0c0',
            boxMm: box(212, 200, 216, 204),
            widthMm: 4,
            lengthMm: 4,
            rotationDeg: 0,
            areaMm2: 16,
          },
        ],
        tags: [{ tagId: 'tag:0:t', symbol: 'circle', shapeId: 'shape:0:s', distanceMm: 2 }],
        unclaimed: [],
        skipped: [],
      },
    )
    document.records.markups.push({
      id: 'count-1',
      pageId: document.pages[0].id,
      kind: 'measure-count',
      subject: 'Columns',
      geometry: { points: [{ x: 214, y: 202 }] },
    } as never)
    const index = await readDocumentIndex(document, store)
    // The expensive passes do not count toward "indexed".
    expect(index.state).toBe('current')
    expect(index.shapePages).toEqual([document.pages[0].id])
    expect(index.shapes).toMatchObject([{ entryId: 'shape:0:s', pageId: document.pages[0].id }])
    expect(index.tagLinks['tag:0:t']).toEqual({
      symbol: 'circle',
      shapeId: 'shape:0:s',
      distanceMm: 2,
      ambiguous: false,
    })
    expect(index.counts).toEqual([
      {
        markupId: 'count-1',
        pageId: document.pages[0].id,
        subject: 'Columns',
        points: [{ x: 214, y: 202 }],
      },
    ])
  })
})

describe('DocumentIndexReader (DI-11)', () => {
  it('reads again only what was written since, and the same object when nothing was', async () => {
    const document = pdf()
    const store = await seed(document)
    const reader = new DocumentIndexReader(store)
    const first = await reader.read(document)
    expect(first).toEqual(await readDocumentIndex(document, store))
    const fetched = reader.fetched
    expect(fetched).toBe(2 * INDEX_PASSES.length)
    expect(await reader.read(document)).toBe(first)
    expect(reader.fetched).toBe(fetched)

    await store.put(
      { assetId: ASSET, sourceIndex: 1, pass: 'tags', passVersion: PASS_VERSIONS.tags },
      { pattern: 'p', tags: [{ id: 'tag:1:u', text: '102', boxMm: box(10, 10, 20, 15) }] },
    )
    const second = await reader.read(document)
    expect(reader.fetched).toBe(fetched + 1)
    expect(second).not.toBe(first)
    expect(second).toEqual(await readDocumentIndex(document, store))
    expect(second.tags.map((tag) => tag.entryId)).toEqual(['tag:0:t', 'tag:1:u'])

    // An entry gone (a re-run from scratch) is gone from the read too.
    await store.clear(ASSET)
    const cleared = await reader.read(document)
    expect(cleared).toEqual(await readDocumentIndex(document, store))
    expect(cleared.state).toBe('none')
  })

  it('a document changed (pages, markups) is assembled again from the cache', async () => {
    const document = pdf()
    const store = await seed(document)
    const reader = new DocumentIndexReader(store)
    const first = await reader.read(document)
    const fetched = reader.fetched
    const edited = { ...document, records: { ...document.records, markups: [] } }
    const again = await reader.read(edited)
    expect(again).not.toBe(first)
    expect(again).toEqual(first)
    expect(reader.fetched).toBe(fetched)
  })

  it('an aborted read rejects with an AbortError', async () => {
    const document = pdf()
    const store = await seed(document)
    const controller = new AbortController()
    controller.abort()
    await expect(
      new DocumentIndexReader(store).read(document, controller.signal),
    ).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('grids, levels and coverage on the index (LG-1)', () => {
  const line = (name: string, start: { x: number; y: number }, end: { x: number; y: number }) => ({
    name,
    start,
    end,
    bubbles: 'end' as const,
    bubbleCentres: [end],
    bubbleRadiusMm: 4,
    text: name,
    lineFound: true,
    confidence: 'high' as const,
  })
  const grids = {
    grids: {
      grids: [
        line('1', { x: 150, y: 120 }, { x: 150, y: 380 }),
        line('2', { x: 300, y: 120 }, { x: 300, y: 380 }),
        line('3', { x: 450, y: 120 }, { x: 450, y: 380 }),
        line('A', { x: 120, y: 150 }, { x: 480, y: 150 }),
        line('B', { x: 120, y: 350 }, { x: 480, y: 350 }),
      ],
      families: [
        { angleRad: 0, names: ['A', 'B'], spacings: [] },
        { angleRad: Math.PI / 2, names: ['1', '2', '3'], spacings: [] },
      ],
      origin: null,
      skipped: [],
      duplicates: [],
    },
    scale: null,
    tooDense: false,
  }
  const level = (name: string, elevationMm: number) => ({
    name,
    elevationMm,
    nameText: name,
    elevationText: `${elevationMm}`,
    box: box(10, 10, 30, 14),
    source: 'tag' as const,
    line: null,
    symbol: false,
    confidence: 'high' as const,
  })

  it('reads a view’s grids (names, families, crossings, range) and a page’s levels', async () => {
    const document = pdf()
    const store = await seed(document)
    const key = (pass: 'grids' | 'levels') => ({
      assetId: ASSET,
      sourceIndex: 0,
      pass,
      passVersion: PASS_VERSIONS[pass],
    })
    await store.put(key('grids'), {
      variants: {
        [areaVariant(box(100, 100, 500, 400), { ratio: 96 }, null)]: grids,
        // A reading with an origin asked for (a tool's) is not the view's.
        [areaVariant(box(100, 100, 500, 400), { ratio: 96 }, ['2', 'B'])]: {
          ...grids,
          grids: { ...grids.grids, grids: grids.grids.grids.slice(0, 1) },
        },
      },
    })
    await store.put(key('levels'), {
      variants: {
        [areaVariant(null, null)]: {
          result: {
            levels: [level('LEVEL 2', 4000), level('LEVEL 3', 8000)],
            unique: [],
            conflicts: [{ name: 'LEVEL 3', elevationsMm: [8000, 8100] }],
          },
          tooDense: false,
        },
      },
    })
    const index = await readDocumentIndex(document, store)
    const view = index.sheets![0].views![0]
    expect(view.planType).toBe('floor')
    expect(view.grids).toMatchObject({
      names: ['1', '2', '3', 'A', 'B'],
      range: '1–3 / A–B',
      families: [
        { angleDeg: 90, names: ['1', '2', '3'] },
        { angleDeg: 0, names: ['A', 'B'] },
      ],
    })
    expect(view.grids!.crossings).toHaveLength(6)
    expect(view.grids!.crossings).toContainEqual({ grids: ['1', 'A'], point: { x: 150, y: 150 } })
    expect(index.levels).toEqual([
      {
        pageId: document.pages[0].id,
        levels: [
          expect.objectContaining({ name: 'LEVEL 2', elevationMm: 4000, source: 'tag' }),
          expect.objectContaining({ name: 'LEVEL 3', elevationMm: 8000 }),
        ],
        conflicts: [{ name: 'LEVEL 3', elevationsMm: [8000, 8100] }],
      },
      { pageId: document.pages[1].id, levels: [], conflicts: [] },
    ])
    // The sheet's discipline is on the one list; the designator keeps the UDS name.
    expect(index.sheets![0]).toMatchObject({
      discipline: 'architectural',
      designator: 'architectural',
    })
  })
})
