/**
 * The golden-set label check and scorer on a hand-made index: what each measure counts.
 */
import { describe, expect, it } from 'vitest'
import type { DrawingElement, IndexCheck, IndexSchedule } from '../elements'
import type {
  IndexedMark,
  IndexedPageSpot,
  IndexedSheet,
  IndexedPageOpening,
  IndexedPageRegion,
} from '../index-view'
import { type GoldenSetLabels, labelProblems, parseGoldenLabels, pdfEnvName } from './labels'
import { fold, formatGoldenScore, passScore, scoreGoldenSet, polygonIoU } from './score'

const box = { minX: 0, minY: 0, maxX: 1, maxY: 1 }

const labels: GoldenSetLabels = {
  version: 1,
  name: 'tiny',
  pdf: 'tiny.pdf',
  pageCount: 3,
  checked: 'agent',
  sheets: [
    { page: 1, number: 'S1.01', title: 'FOUNDATION PLAN' },
    { page: 2, number: 'S1.02', title: 'LEVEL 2 FRAMING PLAN' },
    { page: 3, number: 'S4.01', title: 'SCHEDULES' },
  ],
  views: [{ page: 1, title: 'FOUNDATION PLAN', number: '1' }],
  schedules: [
    {
      page: 3,
      title: 'COLUMN SCHEDULE',
      kind: 'column',
      marks: ['C1', 'C2'],
      rows: [{ mark: 'C1', widthMm: 609.6, depthMm: 609.6 }],
    },
  ],
  tags: [
    { page: 1, element: 'column|C1', count: 2 },
    { page: 1, element: 'column|C2' },
  ],
  spots: [{ page: 1, text: 'EL. -4\'-0"', valueMm: -1219.2 }],
  issues: [{ kind: 'untagged-row', mark: 'C3' }],
  complete: { views: [1], tags: [1], spots: [1], issues: [1, 2, 3] },
}

const sheet = (n: number, number: string | null, title: string | null): IndexedSheet => ({
  entryId: `sheet:${n - 1}`,
  pageId: `p${n}`,
  pageNumber: n,
  sourceIndex: n - 1,
  sheetNumber: number,
  title,
  discipline: 'structural',
  scale: null,
  confidence: 'high',
  titleBlockMm: box,
  views:
    n === 1
      ? [
          {
            entryId: 'view:0:a',
            id: 'v1',
            number: '1',
            title: 'FOUNDATION PLAN',
            kind: 'plan',
            level: null,
            scale: null,
            boxMm: box,
            confidence: 'high',
          },
          {
            entryId: 'view:0:b',
            id: 'v2',
            number: null,
            title: 'GENERAL NOTES',
            kind: 'other',
            level: null,
            scale: null,
            boxMm: box,
            confidence: 'low',
          },
        ]
      : [],
})

const tag = (text: string, weak = false): IndexedMark => ({
  entryId: `tag:${text}:${Math.random()}`,
  pageId: 'p1',
  text,
  boxMm: box,
  ...(weak ? { weak } : {}),
})

const element = (mark: string, pages: string[]): DrawingElement => ({
  key: `column|${mark}`,
  elementKind: 'column',
  mark,
  schedule: null,
  occurrences: pages.map((pageId) => ({
    documentId: 'd',
    pageId,
    atMm: { x: 0, y: 0 },
    from: 'tag',
  })),
  finding: null,
  status: 'candidate',
})

const schedule = {
  documentId: 'd',
  documentName: 'd',
  table: {
    entryId: 'table:2:x',
    pageId: 'p3',
    pageNumber: 3,
    title: 'COLUMN SCHEDULE',
    boxMm: box,
    rows: [],
    ruled: true,
    confidence: 'high',
  },
  kindSource: 'read',
  reading: {
    kind: 'column',
    confidence: 'high',
    headers: ['MARK', 'SIZE'],
    headerRows: 1,
    keyColumn: 'MARK',
    keyIndex: 0,
    quantityColumn: null,
    rows: [
      { index: 1, mark: 'C1', values: {}, widthMm: 610, depthMm: 600 },
      { index: 2, mark: 'C9', values: {} },
    ],
  },
  elementKind: 'column',
} as unknown as IndexSchedule

const spot: IndexedPageSpot = {
  entryId: 'spot:0:a',
  pageId: 'p1',
  text: 'EL. -4\'-0"',
  valueMm: -1219.2,
  boxMm: box,
  target: { x: 0, y: 0 },
  confidence: 'high',
}

const check = (kind: IndexCheck['kind'], mark: string, pageId: string): IndexCheck => ({
  id: `${kind}:${mark}`,
  kind,
  text: '',
  documentId: 'd',
  pageId,
  atMm: null,
  boxMm: null,
  mark,
  entryIds: [],
})

describe('golden-set labels', () => {
  it('accept the documented format and name what is wrong', () => {
    expect(labelProblems(labels)).toEqual([])
    expect(parseGoldenLabels(labels)).toBe(labels)
    expect(
      labelProblems({
        ...labels,
        sheets: [{ page: 9, number: 'X' }],
        tags: [{ page: 1, element: 'C1' }],
      }),
    ).toEqual([
      'sheets[0] page out of range',
      'sheets[0] needs number and title',
      'tags[0] needs element as kind|MARK',
    ])
    expect(pdfEnvName('tower1-structural')).toBe('AUXX_GOLDEN_PDF_TOWER1_STRUCTURAL')
  })
})

describe('the golden-set scorer', () => {
  const score = scoreGoldenSet(labels, {
    index: {
      sheets: [
        sheet(1, 'S1.01', 'FOUNDATION PLAN'),
        sheet(2, 'S1.02', 'FRAMING PLAN'),
        sheet(3, null, 'SCHEDULES'),
      ],
      tags: [tag('C1'), tag('C1'), tag('C2'), tag('1', true), tag('A')],
      spots: [spot, { ...spot, entryId: 'spot:0:b', valueMm: 100, confidence: 'low' }],
    },
    schedules: [schedule],
    elements: [element('C1', ['p1', 'p1', 'p1']), element('C9', ['p2'])],
    checks: [check('untagged-row', 'C3', 'p3'), check('unscheduled-tag', 'C7', 'p1')],
  })

  it('scores sheet numbers and titles folded, per labelled page', () => {
    expect(score.sheetNumbers).toMatchObject({ truePositives: 2, predicted: 2, labelled: 3 })
    expect(score.sheetTitles).toMatchObject({ truePositives: 2, predicted: 3, labelled: 3 })
    expect(fold('S-1.01 ')).toBe('S101')
  })

  it('scores views, schedules, marks and sizes', () => {
    expect(score.views).toMatchObject({ truePositives: 1, predicted: 2, labelled: 1 })
    expect(score.schedules).toMatchObject({ truePositives: 1, predicted: 1, labelled: 1 })
    expect(score.scheduleMarks).toMatchObject({ truePositives: 1, predicted: 2, labelled: 2 })
    expect(score.sizes).toMatchObject({ labelled: 2, read: 2 })
    expect(score.sizes.meanErrorMm).toBeCloseTo(5, 6)
  })

  it('counts tags and tag-to-element links on complete pages only', () => {
    // Labelled C1 ×2, C2; read C1 ×2, C2, "1", "A".
    expect(score.tags).toMatchObject({ truePositives: 3, predicted: 5, labelled: 3 })
    // Links read: C1 ×3 on p1 (C9 on p2 is not on a complete page); labelled C1 ×2 and C2.
    expect(score.links).toMatchObject({ truePositives: 2, predicted: 3, labelled: 3 })
    expect(score.links.f1).toBeCloseTo(2 / 3, 6)
  })

  it('scores spots by value, issues against the labelled ones, and calibration per confidence', () => {
    expect(score.spots).toMatchObject({ truePositives: 1, predicted: 2, labelled: 1 })
    expect(score.issues).toMatchObject({
      total: 2,
      falseIssues: 1,
      truePositives: 1,
      falseOnComplete: 1,
    })
    expect(score.calibration).toContainEqual({
      pass: 'spots',
      confidence: 'low',
      count: 1,
      correct: 0,
    })
    expect(score.calibration).toContainEqual({
      pass: 'views',
      confidence: 'high',
      count: 1,
      correct: 1,
    })
  })

  it('formats a report', () => {
    const text = formatGoldenScore(score, { 'pass tags': 12.4 })
    expect(text).toContain('Golden set tiny (3 pages)')
    expect(text).toContain('tag links')
    expect(text).toContain('pass tags          12')
    expect(passScore(0, 0, 0)).toMatchObject({ precision: null, recall: null, f1: null })
  })
})

describe('score-regions', () => {
  const rect = (x0: number, y0: number, x1: number, y1: number) => [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ]
  const pairs = (points: { x: number; y: number }[]) =>
    points.map((p) => [p.x, p.y] as [number, number])

  const region = (
    text: string,
    thicknessMm: number,
    outline: { x: number; y: number }[] | null,
    confidence = 0.9,
  ): IndexedPageRegion => ({
    id: `region:0:${text.length}${thicknessMm}`,
    pageId: 'p1',
    text,
    role: 'slab',
    thicknessMm,
    boxMm: { minX: 0, minY: 0, maxX: 1, maxY: 1 },
    dot: null,
    leader: [],
    arrows: [],
    candidates: outline
      ? [{ outline, status: 'closed', closedBy: ['wall'], chords: [], gaps: [] }]
      : [],
    confidence,
  })

  const labels: GoldenSetLabels = parseGoldenLabels({
    version: 1,
    name: 'regions',
    pdf: 'x.pdf',
    pageCount: 2,
    checked: 'agent',
    sheets: [{ page: 1, number: 'S-101', title: 'PLAN' }],
    regions: [
      {
        page: 1,
        text: '14" CONC SLAB',
        thicknessMm: 355.6,
        role: 'slab',
        outline: pairs(rect(0, 0, 100, 100)),
      },
      {
        page: 1,
        text: '16" MILD SLAB',
        thicknessMm: 406.4,
        role: 'slab',
        outline: pairs(rect(200, 0, 300, 100)),
      },
      { page: 1, text: '18" CONC SLAB', thicknessMm: 457.2, role: 'slab' },
      { page: 2, text: '20" CONC SLAB', thicknessMm: 508, role: 'slab' },
    ],
    openings: [
      { page: 1, outline: pairs(rect(10, 10, 20, 20)), kind: 'void' },
      { page: 1, outline: pairs(rect(50, 50, 60, 60)), kind: 'infill' },
    ],
    complete: { regions: [1] },
  })

  const opening = (
    outline: { x: number; y: number }[],
    kind: IndexedPageOpening['kind'],
  ): IndexedPageOpening => ({
    id: `opening:0:${outline[0].x}`,
    pageId: 'p1',
    outline,
    diagonals: [],
    kind,
    holeKind: null,
    confidence: 0.6,
  })

  describe('regions in the golden-set score', () => {
    it('IoU of polygons', () => {
      expect(polygonIoU(rect(0, 0, 10, 10), rect(0, 0, 10, 10))).toBeCloseTo(1, 2)
      expect(polygonIoU(rect(0, 0, 10, 10), rect(5, 0, 15, 10))).toBeCloseTo(1 / 3, 1)
    })

    it('scores callouts, outlines at IoU ≥ 0.9 and openings at IoU ≥ 0.8 on complete pages', () => {
      const score = scoreGoldenSet(labels, {
        index: {
          sheets: [],
          tags: [],
          spots: [],
          regions: [
            region('14" CONC SLAB', 355.6, rect(0, 0, 100, 98)),
            region('16" MILD SLAB', 406.4, rect(200, 0, 260, 100)),
            region('12" CONC SLAB', 304.8, null, 0.3),
          ],
          openings: [
            opening(rect(10, 10, 20, 20), 'void'),
            opening(rect(50, 50, 60, 60), 'void'),
            opening(rect(80, 80, 90, 90), 'void'),
          ],
        },
        schedules: [],
        elements: [],
        checks: [],
      })
      expect(score.regionCallouts).toMatchObject({ truePositives: 2, predicted: 3, labelled: 3 })
      expect(score.regionOutlines).toMatchObject({ truePositives: 1, predicted: 2, labelled: 2 })
      expect(score.regionOutlines.closedRate).toBe(1)
      expect(score.openings).toMatchObject({ truePositives: 2, predicted: 3, labelled: 2 })
      expect(score.openings.kindAccuracy).toBe(0.5)
    })
  })
})
