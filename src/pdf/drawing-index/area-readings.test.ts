/**
 * What the index reads inside an area on one level: slabs, openings and steps of the regions pass,
 * columns of the shapes pass with their tag's mark and the column schedule's size at the level,
 * walls from the page's poché; LG-6's clips read as compared here (`levelClipsOf`); a grid range as
 * an area. One structural plan at 1:100 whose grid origin is at page (40, 30) mm.
 */
import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../geometry/vec2'
import { DrawnPage } from '../drawing/test-fixtures'
import { type AreaLevelClip, levelClipsOf } from './area-changes'
import { areaLevelReading, gridRangePolygon } from './area-readings'
import type { DrawingElement } from './elements'
import type { DocumentIndex } from './index-view'
import type { LevelList } from './level-list'
import { areaClips } from './level-stack'
import type { FitTransform, ViewFit, ViewFitIndex } from './view-fits'

const FIT: FitTransform = [100, 0, 0, 100, -4000, -3000]
const toPage = (p: Point2): Point2 => ({ x: 40 + p.x / 100, y: 30 + p.y / 100 })
const AREA: Point2[] = [
  { x: 6000, y: 6000 },
  { x: 24000, y: 6000 },
  { x: 24000, y: 24000 },
  { x: 6000, y: 24000 },
]
const LEVELS = ['L1', 'L2', 'L3', 'L4', 'L5']

const rect = (x0: number, y0: number, x1: number, y1: number): Point2[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
]
const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY })

function clip(order = 1): AreaLevelClip {
  return {
    level: { id: `level-${order}`, name: LEVELS[order], order },
    discipline: 'structural',
    view: { documentId: 'pdf-s', viewId: 'view:1', pageId: 'p0', sheetNumber: 'S-102' },
    regionMm: AREA.map(toPage),
    transform: FIT,
    fitQuality: 'good',
  }
}

function index(): DocumentIndex {
  const candidate = (outline: Point2[]) => ({
    outline,
    status: 'closed' as const,
    closedBy: [],
    chords: [],
    gaps: [],
  })
  const callout = (id: string, role: 'slab' | 'ignore', outline: Point2[]) => ({
    id,
    pageId: 'p0',
    text: '10" SLAB',
    role,
    thicknessMm: 254,
    boxMm: box(0, 0, 1, 1),
    dot: null,
    leader: [],
    arrows: [],
    candidates: [candidate(outline)],
    confidence: 0.9,
  })
  return {
    documentId: 'pdf-s',
    name: 'Structural',
    pageCount: 1,
    indexedPages: 1,
    state: 'current',
    sheets: [],
    tables: [],
    tags: [{ entryId: 'tag:0:c3', pageId: 'p0', text: 'C3', boxMm: box(158, 156, 162, 158) }],
    callouts: [],
    shapePages: ['p0'],
    shapes: [
      // A 24" column at 3/C (12 m, 12 m), and a long thin fill (no column).
      {
        entryId: 'shape:0:c',
        pageId: 'p0',
        fill: '#808080',
        boxMm: box(156.95, 146.95, 163.05, 153.05),
        widthMm: 6.1,
        lengthMm: 6.1,
        rotationDeg: 0,
      },
      {
        entryId: 'shape:0:w',
        pageId: 'p0',
        fill: '#808080',
        boxMm: box(110, 209, 210, 212),
        widthMm: 3,
        lengthMm: 100,
        rotationDeg: 0,
      },
    ],
    tagLinks: {
      'tag:0:c3': { symbol: 'none', shapeId: 'shape:0:c', distanceMm: 1, ambiguous: false },
    },
    unclaimed: [],
    spots: [],
    regionPages: ['p0'],
    regions: [
      callout('region:a', 'slab', rect(30, 20, 340, 330)),
      callout('region:b', 'slab', rect(400, 20, 450, 60)),
      callout('region:c', 'ignore', rect(30, 20, 340, 330)),
    ],
    openings: [
      {
        id: 'opening:a',
        pageId: 'p0',
        outline: rect(210, 100, 230, 120),
        diagonals: [],
        kind: 'void',
        holeKind: 'opening',
        confidence: 0.9,
      },
      {
        id: 'opening:b',
        pageId: 'p0',
        outline: rect(300, 100, 310, 110),
        diagonals: [],
        kind: 'void',
        holeKind: 'opening',
        confidence: 0.9,
      },
    ],
    steps: [
      {
        pageId: 'p0',
        a: { x: 100, y: 180 },
        b: { x: 280, y: 180 },
        at: { x: 190, y: 180 },
        lowSide: { x: 0, y: -1 },
        depthMm: 50,
      },
    ],
    counts: [],
  } as DocumentIndex
}

const elements = [
  {
    key: 'column|C3',
    elementKind: 'column',
    mark: 'C3',
    schedule: {
      documentId: 'pdf-s',
      tableEntryId: 'table:1',
      pageId: 'p9',
      title: 'COLUMN SCHEDULE',
      row: null,
      segments: [
        {
          mark: 'C3',
          fromLevel: 'L1',
          toLevel: 'L3',
          size: '24"x24"',
          widthMm: 609.6,
          depthMm: 609.6,
        },
        {
          mark: 'C3',
          fromLevel: 'L3',
          toLevel: 'L5',
          size: '18"x18"',
          widthMm: 457.2,
          depthMm: 457.2,
        },
      ],
    },
    occurrences: [],
    finding: null,
    status: 'candidate',
  },
] as unknown as DrawingElement[]

const levelOrder = (name: string) => {
  const i = LEVELS.indexOf(name)
  return i < 0 ? null : i
}

describe('what one level reads inside the area', () => {
  it('reads slabs, openings and steps of the regions pass in grid mm', () => {
    const read = areaLevelReading(clip(), index())
    expect(read.read).toEqual({ walls: false, regions: true, columns: true })
    expect(read.slabs).toHaveLength(1)
    expect(read.slabs[0]).toMatchObject({ thicknessMm: 254, text: '10" SLAB' })
    expect(read.slabs[0].outline[0].x).toBeCloseTo(-1000, 6)
    expect(read.openings).toHaveLength(1)
    expect(read.openings[0].outline[0].x).toBeCloseTo(17000, 6)
    expect(read.steps).toHaveLength(1)
    expect(read.steps[0].a.y).toBeCloseTo(15000, 6)
  })

  it('reads columns with their mark, the schedule’s size at the level over the drawn one', () => {
    const drawn = areaLevelReading(clip(), index())
    expect(drawn.columns).toHaveLength(1)
    expect(drawn.columns[0]).toMatchObject({ mark: 'C3', widthMm: 610, depthMm: 610, size: null })
    expect(drawn.columns[0].at.x).toBeCloseTo(12000, 6)
    const scheduled = (order: number) =>
      areaLevelReading(clip(order), index(), { elements, levelOrder }).columns[0]
    expect(scheduled(1)).toMatchObject({ size: '24"x24"', widthMm: 609.6 })
    expect(scheduled(4)).toMatchObject({ size: '18"x18"', widthMm: 457.2 })
  })

  it('reads walls from the poché of the page’s linework only', () => {
    const page = new DrawnPage()
      // A 300 mm wall on D (page y 209 to 212 at 1:100) and a column-sized fill.
      .fill([
        [
          [110, 209],
          [270, 209],
          [270, 212],
          [110, 212],
        ],
      ])
      .fill([
        [
          [157, 147],
          [163, 147],
          [163, 153],
          [157, 153],
        ],
      ])
    const read = areaLevelReading(clip(), index(), { linework: page.linework() })
    expect(read.read.walls).toBe(true)
    expect(read.walls).toHaveLength(1)
    expect(read.walls[0].thicknessMm).toBe(300)
    const ys = [read.walls[0].a.y, read.walls[0].b.y]
    for (const y of ys) expect(y).toBeCloseTo(18050, 6)
    expect(Math.abs(read.walls[0].b.x - read.walls[0].a.x)).toBeCloseTo(16000, 6)
  })

  it('reads nothing of an unaligned clip, nor kinds whose pass did not run', () => {
    const unaligned = areaLevelReading({ ...clip(), transform: null }, index())
    expect(unaligned.read).toEqual({ walls: false, regions: false, columns: false })
    const bare = areaLevelReading(clip(), { ...index(), regionPages: [], shapePages: [] })
    expect(bare.read).toEqual({ walls: false, regions: false, columns: false })
    expect(bare.slabs).toEqual([])
  })
})

describe('LG-6’s clips as compared', () => {
  const fit = (viewId: string, transform: FitTransform | null, scale: number | null) =>
    ({
      documentId: 'pdf-s',
      viewId,
      transform,
      scale,
      expectedScale: scale,
      quality: transform ? 'good' : null,
    }) as ViewFit
  const view = (
    viewId: string,
    pageId: string,
    discipline: string,
    boxMm: ReturnType<typeof box>,
    aspect: string | null = 'general',
  ) => ({
    documentId: 'pdf-s',
    pageId,
    sheetNumber: pageId.toUpperCase(),
    discipline,
    aspect,
    view: { entryId: viewId, title: `${viewId} PLAN`, boxMm },
  })
  const fits = [
    fit('v-overall', FIT, 100),
    // A finer plan covering only a corner of the area: page (40, 30) + grid / 50.
    fit('v-part', [50, 0, 0, 50, -2000, -1500], 50),
    fit('v-rebar', FIT, 100),
    fit('v-arch', FIT, 100),
    fit('v-l2', null, null),
  ]
  const fitIndex = {
    grid: null,
    fits,
    fit: (_: string, id: string) => fits.find((f) => f.viewId === id),
  } as unknown as ViewFitIndex
  const list = {
    levels: [
      {
        id: 'level-0',
        name: 'L1',
        order: 0,
        views: [
          view('v-part', 'p1', 'structural', box(0, 0, 200, 200)),
          view('v-overall', 'p0', 'structural', box(0, 0, 400, 400)),
          view('v-rebar', 'p2', 'structural', box(0, 0, 400, 400), 'rebar-top'),
          view('v-arch', 'p3', 'architectural', box(0, 0, 400, 400)),
        ],
      },
      {
        id: 'level-1',
        name: 'L2',
        order: 1,
        views: [view('v-l2', 'p4', 'structural', box(0, 0, 400, 400))],
      },
    ],
    unplaced: [],
    view: () => undefined,
  } as unknown as LevelList

  const PROJECT_AREA = { id: 'area-1', name: 'Core', polygon: AREA }
  const of = (disciplines?: ('structural' | 'architectural')[]) =>
    levelClipsOf(
      areaClips(PROJECT_AREA, { list, fits: fitIndex, ...(disciplines && { disciplines }) }),
    )
  const key = (c: AreaLevelClip) => `${c.level.name}|${c.discipline}`

  it('takes per level and discipline the general plan covering the area, missing cells left out', () => {
    const clips = of()
    expect(clips.map((c) => [c.level.name, c.discipline, c.view.viewId]).sort()).toEqual([
      ['L1', 'architectural', 'v-arch'],
      ['L1', 'structural', 'v-overall'],
      ['L2', 'structural', 'v-l2'],
    ])
    const overall = clips.find((c) => key(c) === 'L1|structural')!
    expect(overall.regionMm.map((p) => [p.x, p.y])).toEqual(AREA.map(toPage).map((p) => [p.x, p.y]))
    expect(clips.find((c) => key(c) === 'L2|structural')).toMatchObject({
      transform: null,
      regionMm: [],
      fitQuality: null,
    })
    expect(of(['architectural']).map((c) => c.view.viewId)).toEqual(['v-arch'])
  })
})

describe('an area by grids', () => {
  const grid = {
    families: [
      { angleDeg: 0, lines: ['A', 'B', 'C', 'D'].map((name, i) => ({ name, offsetMm: i * 6000 })) },
      {
        angleDeg: 90,
        lines: ['1', '2', '3', '4'].map((name, i) => ({ name, offsetMm: -i * 6000 })),
      },
    ],
  }

  it('reads a range of each family as the crossings’ polygon, with a margin', () => {
    const round = (points: Point2[] | null) =>
      points?.map((p) => [Math.round(p.x), Math.round(p.y)])
    expect(round(gridRangePolygon(grid, 'B–D/2–4'))).toEqual([
      [6000, 6000],
      [6000, 18000],
      [18000, 18000],
      [18000, 6000],
    ])
    expect(round(gridRangePolygon(grid, '2-4 / B-D', 1000))).toEqual([
      [5000, 5000],
      [17000 + 2000, 5000],
      [19000, 19000],
      [5000, 19000],
    ])
    expect(gridRangePolygon(grid, 'B–D/X–4')).toBeNull()
    expect(gridRangePolygon(grid, 'B–D/A–C')).toBeNull()
  })
})
