import { describe, expect, it } from 'vitest'
import type { DocumentIndex, IndexedView } from './index-view'
import { inspectRegion } from './inspect'
import { drawnSizeText, enrichInspection, inheritedColumnMarks } from './inspect-related'
import type { InspectItem } from './inspect-types'
const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY })
function view(id: string, level: string, at: number, aligned = true): IndexedView {
  return {
    entryId: `view:${id}`,
    id,
    number: '1',
    title: `${level} FRAMING PLAN`,
    kind: 'plan',
    planType: 'framing',
    level,
    scale: '1:100',
    boxMm: box(0, 0, 300, 300),
    confidence: 'high',
    grids: aligned
      ? {
          names: ['1', '2', 'A', 'B'],
          families: [
            { angleDeg: 90, names: ['1', '2'] },
            { angleDeg: 0, names: ['A', 'B'] },
          ],
          crossings: [
            { grids: ['1', 'A'], point: { x: at, y: 20 } },
            { grids: ['2', 'A'], point: { x: at + 60, y: 20 } },
            { grids: ['1', 'B'], point: { x: at, y: 80 } },
            { grids: ['2', 'B'], point: { x: at + 60, y: 80 } },
          ],
          range: '1–2 / A–B',
        }
      : null,
  }
}
function index(
  doc: string,
  level: string,
  at: number,
  width: number,
  aligned = true,
): DocumentIndex {
  const pageId = `p-${doc}`,
    v = view(doc, level, at, aligned)
  return {
    documentId: doc,
    name: doc,
    pageCount: 1,
    indexedPages: 1,
    state: 'current',
    sheets: [
      {
        entryId: `sheet:${doc}`,
        pageId,
        pageNumber: 1,
        sourceIndex: 0,
        sheetNumber: `S-${doc}`,
        title: level,
        discipline: 'structural',
        scale: '1:100',
        confidence: 'high',
        titleBlockMm: null,
        views: [v],
      },
    ],
    tables: [],
    tags: [],
    callouts: [],
    shapePages: [pageId],
    shapes: [
      {
        entryId: 'column',
        pageId,
        fill: '#808080',
        boxMm: box(at + 27, 47, at + 27 + width, 47 + width),
        widthMm: width,
        lengthMm: width,
        rotationDeg: 0,
      },
    ],
    tagLinks: {},
    unclaimed: [],
    spots: [],
    counts: [],
  }
}
describe('inspection across aligned levels', () => {
  it('maps the item area through each view fit and flags physically different sizes', async () => {
    const indexes = [index('1', 'LEVEL 1', 20, 6), index('2', 'LEVEL 2', 80, 8)]
    const result = inspectRegion({
      documentId: '1',
      pageId: 'p-1',
      box: box(46, 46, 54, 54),
      index: indexes[0],
      indexes,
      realMmPerPaperMm: 100,
    })
    const related = await enrichInspection(result, { indexes })
    const row = related.items[0].related.find((r) => r.id.startsWith('level:'))
    expect(row?.label).toContain('LEVEL 2')
    expect(row?.evidence?.documentId).toBe('2')
    expect(row?.evidence?.boxMm.minX).toBeGreaterThan(100)
    expect(row?.warning).toContain('600 mm here, 800 mm there')
  })
  it('never compares an unaligned current view as though the pages share coordinates', async () => {
    const indexes = [index('1', 'LEVEL 1', 20, 6, false), index('2', 'LEVEL 2', 80, 8)]
    const result = inspectRegion({
      documentId: '1',
      pageId: 'p-1',
      box: box(46, 46, 54, 54),
      index: indexes[0],
      indexes,
      realMmPerPaperMm: 100,
    })
    const related = await enrichInspection(result, { indexes })
    expect(related.notices.join()).toContain('unaligned')
    expect(related.items[0].related).toHaveLength(0)
  })
  it('does not report absent walls when the destination page geometry was unavailable', async () => {
    const indexes = [index('1', 'LEVEL 1', 20, 6), index('2', 'LEVEL 2', 80, 8)]
    const result = inspectRegion({
      documentId: '1',
      pageId: 'p-1',
      box: box(46, 46, 54, 54),
      index: indexes[0],
      indexes,
      realMmPerPaperMm: 100,
    })
    result.items[0].kind = 'wall'
    const related = await enrichInspection(result, { indexes, linework: async () => null })
    expect(related.items[0].related[0].value).toContain('Not read')
    expect(related.items[0].related[0].warning).toBeUndefined()
  })
  describe('a column tagged on one level', () => {
    const tagged = (doc: string, level: string, at: number, width: number, mark: string) => {
      const base = index(doc, level, at, width)
      return {
        ...base,
        tags: [
          {
            entryId: `tag:${doc}`,
            pageId: `p-${doc}`,
            text: mark,
            boxMm: box(at + 40, 47, at + 44, 50),
          },
        ],
        tagLinks: {
          [`tag:${doc}`]: { symbol: 'none', shapeId: 'column', distanceMm: 1, ambiguous: false },
        },
      } as DocumentIndex
    }
    const c1 = (documentId: string) =>
      ({
        mark: 'C1',
        elementKind: 'column',
        occurrences: [],
        documentId,
      }) as never
    const read = (indexes: DocumentIndex[], at: string) =>
      inspectRegion({
        documentId: at,
        pageId: `p-${at}`,
        box: box(46, 46, 54, 54),
        index: indexes.find((i) => i.documentId === at),
        indexes,
        elements: [c1(at)],
        realMmPerPaperMm: 100,
      })

    it('reads an untagged column as the same column, not as one that stops', async () => {
      const indexes = [tagged('1', 'LEVEL 1', 20, 6, 'C1'), index('2', 'LEVEL 2', 20, 6)]
      const result = read(indexes, '1')
      result.items[0].kind = 'column'
      result.items[0].values.push({
        id: 'mark',
        label: 'Mark',
        value: 'C1',
        source: 'callout',
        certainty: 'specified',
        evidence: result.items[0].evidence,
      })
      const related = await enrichInspection(result, { indexes })
      const row = related.items[0].related.find((r) => r.id.startsWith('level:'))
      expect(row?.value).not.toContain('No C1')
      expect(row?.warning).toBeUndefined()
    })
    it('offers the sheets the shapes pass has not read instead of a limit', async () => {
      const unread = { ...index('2', 'LEVEL 2', 20, 6), shapePages: [], shapes: [] }
      const indexes = [index('1', 'LEVEL 1', 20, 6), unread]
      const result = read(indexes, '1')
      const related = await enrichInspection(result, { indexes })
      expect(related.unreadPages).toEqual([{ documentId: '2', pageId: 'p-2' }])
      expect(related.items[0].related[0].value).toBe('Not read yet')
      expect(related.notices.join()).not.toContain('page limit')
    })
    it('asks no page for a column the shapes pass has read', async () => {
      const indexes = [index('1', 'LEVEL 1', 20, 6), index('2', 'LEVEL 2', 20, 6)]
      const pages: string[] = []
      await enrichInspection(read(indexes, '1'), {
        indexes,
        linework: async (_, page) => {
          pages.push(page)
          return null
        },
      })
      expect(pages).toEqual([])
    })
    it('takes the mark of the nearest level below that tags the column', async () => {
      const { drawingElements } = await import('./elements')
      const below = tagged('1', 'LEVEL 1', 20, 6, 'C1')
      const schedule = {
        entryId: 'table:1',
        pageId: 'p-1',
        pageNumber: 1,
        title: 'COLUMN SCHEDULE',
        boxMm: box(200, 200, 280, 280),
        rows: [
          ['MARK', 'SIZE'],
          ['C1', '24x24'],
        ],
        cells: [],
        ruled: true,
        confidence: 'high',
      }
      const indexes = [
        { ...below, tables: [schedule] } as DocumentIndex,
        index('2', 'LEVEL 2', 20, 6),
      ]
      const elements = drawingElements(indexes, [])
      expect(elements.find((el) => el.mark === 'C1')?.elementKind).toBe('column')
      const first = inspectRegion({
        documentId: '2',
        pageId: 'p-2',
        box: box(46, 46, 54, 54),
        index: indexes[1],
        indexes,
        elements,
        realMmPerPaperMm: 100,
      })
      const marks = inheritedColumnMarks(first, { indexes })
      expect(Object.values(marks)[0]?.mark).toBe('C1')
      expect(Object.values(marks)[0]?.note).toContain('LEVEL 1')
    })
    it('names nothing with no level under the place, or an unfitted view', () => {
      const indexes = [index('1', 'LEVEL 1', 20, 6, false), tagged('2', 'LEVEL 2', 20, 6, 'C1')]
      expect(inheritedColumnMarks(read(indexes, '1'), { indexes })).toEqual({})
    })
  })
})

describe('the drawn size of a related row', () => {
  const size = (label: string, value: string) =>
    ({ label, value, numberMm: 1, source: 'drawn' }) as InspectItem['values'][number]
  it('names one value and lists several as a size', () => {
    expect(drawnSizeText({ values: [size('Width', '24"')] })).toBe('Width 24"')
    expect(drawnSizeText({ values: [size('Width', '15 1/16"'), size('Depth', '19 1/2"')] })).toBe(
      '15 1/16" × 19 1/2"',
    )
  })
})
