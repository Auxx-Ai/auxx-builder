import { describe, expect, it } from 'vitest'
import { boardDocumentErrors, createBoardDocument } from '../../board/document'
import type { BoardClip } from '../../board/model'
import type { DrawingElement } from '../drawing-index/elements'
import type { DocumentIndex } from '../drawing-index/index-view'
import type { PdfDocument } from '../model/document'
import { defaultMeasureFormat } from '../model/factory'
import { formatMeasureLength } from '../measure/format'
import { snapStripPoint } from './strip-snap'
import {
  boardSubjectLabel,
  elementContextRegion,
  elementRecipe,
  floorRecipe,
  pourRecipe,
  pourRecipesOfZoneSet,
  regionElementRecipe,
  renamedSubject,
  scheduleRowRegions,
} from './board-recipes'
import {
  perimeterStripItems,
  stripEdgeLabels,
  stripLoopAt,
  stripTotalLabel,
} from './perimeter-strip'

const box = (x: number, y: number, width: number, height: number) => ({
  kind: 'box' as const,
  box: { x, y, width, height },
})
const page = (id: string, label: string) => ({
  id,
  sourceIndex: 0,
  label,
  widthMm: 900,
  heightMm: 600,
  rotation: 0 as const,
  scaleRegions: [],
})
const square = (x: number, y: number, side: number) => [
  { x, y },
  { x: x + side, y },
  { x: x + side, y: y + side },
  { x, y: y + side },
]
const zone = (
  id: string,
  name: string,
  zoneSetId: string,
  loops: { x: number; y: number }[][],
) => ({
  id,
  pageId: 'p1',
  kind: 'zone',
  zoneFields: { [zoneSetId]: name },
  geometry: { loops },
})
/** A PDF with two pages, two zones giving the Pours field (F12) and a scale of 1:48 on page 1. */
const document = {
  documentId: 'pdf',
  name: 'Plans',
  pages: [page('p1', 'S-101'), page('p2', 'S-501')],
  records: {
    markups: [
      zone('z1', 'Pour 1', 'pours', [square(100, 100, 200)]),
      zone('z2', 'Pour 2', 'pours', [square(400, 100, 100)]),
      zone('z3', 'Grid A', 'grids', [square(0, 0, 50)]),
    ],
    fields: [
      { id: 'pours', name: 'Pours', kind: 'choice', order: 0, choices: [] },
      { id: 'grids', name: 'Grids', kind: 'choice', order: 1, choices: [] },
    ],
    calibrations: [
      {
        id: 'cal',
        pageId: 'p1',
        region: null,
        ratio: 48,
        source: { kind: 'preset', presetId: 'x' },
        format: defaultMeasureFormat('metric'),
      },
    ],
  },
} as unknown as PdfDocument

describe('board recipes (DB15)', () => {
  it('Floor: the plan sheet without its title block, the level as subject and name', () => {
    const recipe = floorRecipe({
      documentId: 'pdf',
      page: document.pages[0],
      titleBlock: { x: 800, y: 0, width: 100, height: 600 },
      level: 'Level 2',
    })
    expect(recipe).toMatchObject({
      name: 'Level 2',
      type: 'floor',
      subject: { kind: 'level', name: 'Level 2', documentId: 'pdf', pageId: 'p1' },
    })
    const clip = recipe.items[0] as BoardClip
    expect(clip.name).toBe('Level 2 plan')
    expect(clip.source.region).toEqual(box(0, 0, 800, 600))
    expect(boardSubjectLabel(recipe.subject)).toBe('Level 2')
    expect(boardDocumentErrors(createBoardDocument({ ...recipe, items: recipe.items }))).toEqual([])
  })

  it('Pour: the zone with its margin; one board per zone of a zone set', () => {
    const recipe = pourRecipe({ documentId: 'pdf', document, zoneId: 'z1', marginMm: 10 })
    if (typeof recipe === 'string') throw new Error(recipe)
    expect(recipe.subject).toEqual({
      kind: 'zone',
      documentId: 'pdf',
      zoneSetId: 'pours',
      zoneId: 'z1',
      name: 'Pour 1',
    })
    expect((recipe.items[0] as BoardClip).source.region).toEqual(box(90, 90, 220, 220))
    expect(pourRecipe({ documentId: 'pdf', document, zoneId: 'gone' })).toBe(
      'The zone is no longer in this PDF.',
    )
    const all = pourRecipesOfZoneSet({ documentId: 'pdf', document, zoneSetId: 'pours' })
    expect(all.recipes.map((item) => item.name)).toEqual(['Pour 1', 'Pour 2'])
    expect(all.skipped).toEqual([])
    // Renaming a subject keeps its kind; an element keeps its mark.
    expect(renamedSubject(recipe.subject!, 'Slab pour 1')).toMatchObject({
      kind: 'zone',
      name: 'Slab pour 1',
    })
    expect(renamedSubject({ kind: 'element', mark: 'C-1' }, 'X')).toEqual({
      kind: 'element',
      mark: 'C-1',
    })
  })

  it('Element: a plan window around its first occurrence and its schedule row with the header', () => {
    const element: Pick<DrawingElement, 'key' | 'mark' | 'schedule' | 'occurrences'> = {
      key: 'column|C12',
      mark: 'C-12',
      occurrences: [
        {
          documentId: 'pdf',
          pageId: 'p1',
          atMm: { x: 300, y: 200 },
          shape: {
            entryId: 's',
            pageId: 'p1',
            fill: '#000000',
            boxMm: { minX: 295, minY: 195, maxX: 305, maxY: 205 },
            widthMm: 10,
            lengthMm: 10,
            rotationDeg: 0,
          },
          from: 'tag',
        },
      ],
      schedule: {
        documentId: 'pdf',
        tableEntryId: 't1',
        pageId: 'p2',
        title: 'COLUMN SCHEDULE',
        row: { index: 2, mark: 'C-12', values: {} },
      },
    }
    const index = {
      sheets: [
        {
          pageId: 'p1',
          sheetNumber: 'S-101',
          titleBlockMm: null,
          views: [
            {
              boxMm: { minX: 250, minY: 0, maxX: 600, maxY: 400 },
              level: 'L2',
            },
          ],
        },
      ],
      // Four rows (a header and three marks) 10 mm each.
      tables: [
        {
          entryId: 't1',
          pageId: 'p2',
          boxMm: { minX: 100, minY: 100, maxX: 300, maxY: 140 },
          rows: [['MARK'], ['C-11'], ['C-12'], ['C-13']],
        },
      ],
    } as unknown as DocumentIndex
    const recipe = elementRecipe({
      element,
      reading: { document: () => document, index: () => index },
    })
    if (typeof recipe === 'string') throw new Error(recipe)
    expect(recipe.subject).toEqual({
      kind: 'element',
      mark: 'C-12',
      elementId: 'column|C12',
      documentId: 'pdf',
    })
    const [plan, header, row] = recipe.items as BoardClip[]
    // 60 mm each side, cut to the view on the left.
    expect(plan.source.region).toEqual(box(250, 140, 110, 120))
    expect(plan.name).toBe('C-12 · S-101')
    expect(header.source.region).toEqual(box(100, 129, 200, 11))
    expect(row.source.region).toEqual(box(100, 109, 200, 12))
    expect(row.name).toBe('COLUMN SCHEDULE · C-12')
    // The header sits on the row, both right of the plan, tops level.
    expect(header.placement.x).toBe(row.placement.x)
    expect(header.placement.y - 11 / 2).toBeCloseTo(row.placement.y + 12 / 2)
    expect(header.placement.y + 11 / 2).toBeCloseTo(60)
    expect(boardDocumentErrors(createBoardDocument({ ...recipe, items: recipe.items }))).toEqual([])
    expect(
      elementRecipe({
        element: { ...element, occurrences: [], schedule: null },
        reading: { document: () => document, index: () => index },
      }),
    ).toBe('C-12 has no occurrence or schedule row on a page.')
  })

  it('Element by region and the context window', () => {
    const recipe = regionElementRecipe({
      documentId: 'pdf',
      pageId: 'p1',
      region: box(10, 10, 50, 50),
      name: 'Core wall',
    })
    expect(recipe).toMatchObject({
      name: 'Core wall',
      type: 'element',
      subject: { kind: 'region', name: 'Core wall', pageId: 'p1' },
    })
    expect(boardSubjectLabel(recipe.subject)).toBe('Core wall')
    // Off the title block on the right.
    expect(
      elementContextRegion({
        at: { x: 780, y: 300 },
        page: { widthMm: 900, heightMm: 600 },
        titleBlock: { minX: 800, minY: 0, maxX: 900, maxY: 600 },
      }),
    ).toEqual(box(720, 240, 80, 120))
    expect(
      scheduleRowRegions({ boxMm: { minX: 0, minY: 0, maxX: 10, maxY: 10 }, rows: [] }, 0),
    ).toBeNull()
  })
})

describe('perimeter strip on the PDF side (DB16)', () => {
  const clip: BoardClip = {
    kind: 'clip',
    id: 'plan',
    source: { documentId: 'pdf', pageId: 'p1', region: box(0, 0, 900, 600) },
    placement: { x: 0, y: 0, rotationDeg: 0, zoom: 1 },
    showMarkups: true,
  }

  it('labels edges at the page scale, else in paper mm', () => {
    const strip = { chain: square(100, 100, 200), closed: true }
    const format = defaultMeasureFormat('metric')
    expect(stripEdgeLabels(strip, document, 'p1')).toEqual(
      Array(4).fill(formatMeasureLength(200 * 48, format)),
    )
    expect(stripTotalLabel(strip, document, 'p1')).toBe(formatMeasureLength(800 * 48, format))
    expect(stripEdgeLabels(strip, document, 'p2')).toEqual(Array(4).fill('200 mm paper'))
    expect(stripEdgeLabels(strip, document, 'p2', 'in')).toEqual(Array(4).fill('7.87 in paper'))
    expect(stripTotalLabel(strip, document, 'p2')).toBeNull()
  })

  it('snaps to markup vertices in the clip and takes a zone outline whole', () => {
    const snap = (point: { x: number; y: number }) =>
      snapStripPoint({
        document,
        pageId: 'p1',
        point,
        toleranceMm: 5,
        region: { kind: 'polygon', points: square(0, 0, 350) },
      })
    expect(snap({ x: 302, y: 299 })).toEqual({ x: 300, y: 300 })
    expect(snap({ x: 502, y: 199 })).toBeNull()
    // The smallest loop under the point: Pour 1 at its middle; none off every zone.
    expect(stripLoopAt(document, 'p1', { x: 200, y: 200 })).toEqual(square(100, 100, 200))
    expect(stripLoopAt(document, 'p1', { x: 800, y: 500 })).toBeNull()
  })

  it('makes a named strip with a connector per edge, ready for one step', () => {
    const items = perimeterStripItems({
      items: [clip],
      clip,
      points: square(100, 100, 200),
      closed: true,
    })
    expect(items?.map((item) => item.kind)).toEqual([
      'strip',
      'connector',
      'connector',
      'connector',
      'connector',
    ])
    expect(items?.[0]).toMatchObject({ name: 'Perimeter', clipId: 'plan', closed: true })
    const board = createBoardDocument({ name: 'B', items: [clip, ...items!] })
    expect(boardDocumentErrors(board)).toEqual([])
    const again = perimeterStripItems({
      items: board.items,
      clip,
      points: square(100, 100, 50),
      closed: false,
    })
    expect(again?.[0]).toMatchObject({ name: 'Perimeter 2', closed: false })
    expect(
      perimeterStripItems({ items: [clip], clip, points: [{ x: 0, y: 0 }], closed: false }),
    ).toBeNull()
  })
})

describe('createBoardFromRecipe (DB15)', () => {
  it('saves the type, subject and items under a free name, batch names counted', async () => {
    const { createBoardFromRecipe } = await import('./new-board')
    const saved: unknown[] = []
    const library = {
      listLibrary: async () => [],
      saveBoard: async (board: unknown) => {
        saved.push(board)
        return board as never
      },
    }
    const recipe = pourRecipe({ documentId: 'pdf', document, zoneId: 'z1' })
    if (typeof recipe === 'string') throw new Error(recipe)
    const entries = [
      { id: 'x', kind: 'board' as const, name: 'Pour 1', trashed: false, modifiedAt: null },
    ]
    const first = await createBoardFromRecipe(library, recipe, entries)
    const second = await createBoardFromRecipe(library, recipe, entries)
    expect([first.name, second.name]).toEqual(['Pour 1 2', 'Pour 1 3'])
    expect(first).toMatchObject({ type: 'pour', subject: { kind: 'zone', zoneId: 'z1' } })
    expect(first.items).toHaveLength(1)
    expect(boardDocumentErrors(first)).toEqual([])
  })
})
