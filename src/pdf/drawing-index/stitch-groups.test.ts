/**
 * Stitch groups: reciprocal and one-sided lines, views left out and why, two members on one page,
 * an enlarged plan kept out; the cut: the side chosen, an overlap with no line, a turned member, a
 * jogged line; what a page asks for (`StitchGroups.page`).
 */
import { describe, expect, it } from 'vitest'
import { type Point2, signedArea } from '../../geometry/vec2'
import type { ProjectSheet } from '../../persistence/project-register'
import type { DocumentIndex, IndexedPageMatchLine, IndexedSheet, IndexedView } from './index-view'
import { jumpTarget, readLevelNavigation } from './level-navigation'
import {
  chainLines,
  planKindMatch,
  planKindOf,
  stitchCells,
  stitchGroups,
  stitchStepViews,
} from './stitch-groups'
import { viewToGrid } from './view-fits'

const box = (minX: number, minY: number, maxX: number, maxY: number) => ({ minX, minY, maxX, maxY })
const RATIO = 96

/** The grid, real mm: 1–7 along x every 6 m, A–C along y every 7 m. */
const NUMBERS: [string, number][] = [1, 2, 3, 4, 5, 6, 7].map((n, i) => [String(n), i * 6000])
const LETTERS: [string, number][] = [
  ['A', 0],
  ['B', 7000],
  ['C', 14000],
]

interface PlanOptions {
  /** The first and last gridline shown (0-based into `NUMBERS`). */
  from?: number
  to?: number
  /** Where grid x, y = 0, 0 lands on the page, page mm. */
  at?: Point2
  /** Turned about the page origin, degrees. */
  turnDeg?: number
  planType?: IndexedView['planType']
  coverage?: IndexedView['coverage']
  /** No grids read at all. */
  noGrids?: boolean
  /** A poor fit: the first crossing of the view is read this far off (real mm). */
  offMm?: number
  /** The view's box runs this far past its gridlines, real mm. */
  marginMm?: number
}

function plan(id: string, title: string, options: PlanOptions = {}): IndexedView {
  const { from = 0, to = 6, at = { x: 100, y: 100 }, turnDeg = 0, marginMm = 960 } = options
  const rad = (turnDeg * Math.PI) / 180
  const place = (x: number, y: number) => ({
    x: at.x + (x * Math.cos(rad) - y * Math.sin(rad)) / RATIO,
    y: at.y + (x * Math.sin(rad) + y * Math.cos(rad)) / RATIO,
  })
  const ns = NUMBERS.slice(from, to + 1)
  const crossings = ns.flatMap(([n, x]) =>
    LETTERS.map(([l, y]) => ({ grids: [n, l] as [string, string], point: place(x, y) })),
  )
  if (options.offMm) {
    const first = crossings[0]
    first.point = { x: first.point.x + options.offMm / RATIO, y: first.point.y }
  }
  const corners = [
    place(ns[0][1] - marginMm, -marginMm),
    place(ns.at(-1)![1] + marginMm, -marginMm),
    place(ns.at(-1)![1] + marginMm, 14000 + marginMm),
    place(ns[0][1] - marginMm, 14000 + marginMm),
  ]
  return {
    entryId: `view:${id}`,
    id,
    number: '1',
    title,
    kind: 'plan',
    planType: options.planType ?? 'framing',
    level: /LEVEL \d+/.exec(title)?.[0] ?? null,
    scale: '1/8" = 1\'-0"',
    boxMm: box(
      Math.min(...corners.map((p) => p.x)),
      Math.min(...corners.map((p) => p.y)),
      Math.max(...corners.map((p) => p.x)),
      Math.max(...corners.map((p) => p.y)),
    ),
    confidence: 'high',
    coverage:
      options.coverage === undefined ? { coverage: 'partial', reason: 'title' } : options.coverage,
    grids: options.noGrids
      ? null
      : {
          names: [...ns.map(([n]) => n), ...LETTERS.map(([l]) => l)],
          families: [
            { angleDeg: (90 + turnDeg) % 180, names: ns.map(([n]) => n) },
            { angleDeg: turnDeg % 180, names: LETTERS.map(([l]) => l) },
          ],
          crossings,
          range: null,
        },
  }
}

function sheet(pageId: string, number: string, views: IndexedView[]): IndexedSheet {
  return {
    entryId: `sheet:${pageId}`,
    pageId,
    pageNumber: 1,
    sourceIndex: 0,
    sheetNumber: number,
    title: '',
    discipline: number.startsWith('S') ? 'structural' : 'architectural',
    scale: null,
    confidence: 'high',
    titleBlockMm: null,
    views,
  }
}

function index(sheets: IndexedSheet[], matchLines: IndexedPageMatchLine[] = []): DocumentIndex {
  return {
    documentId: 'pdf',
    name: 'pdf',
    pageCount: sheets.length,
    indexedPages: sheets.length,
    state: 'current',
    sheets,
    tables: [],
    tags: [],
    callouts: [],
    shapePages: [],
    shapes: [],
    tagLinks: {},
    unclaimed: [],
    spots: [],
    counts: [],
    matchLines,
  }
}

/** A vertical match line at grid x on a page placed at `at`, grid y 0 to 14 m. */
const lineAt = (
  pageId: string,
  gridX: number,
  named: string | null,
  at: Point2 = { x: 100, y: 100 },
): IndexedPageMatchLine => ({
  pageId,
  a: { x: at.x + gridX / RATIO, y: at.y },
  b: { x: at.x + gridX / RATIO, y: at.y + 14000 / RATIO },
  sheet: named,
  text: named ? `MATCH LINE - SEE ${named}` : null,
  confidence: named ? 0.95 : 0.6,
})

/** The floor split at grid 4: S-101 shows 1–4, S-102 shows 4–7, a box's margin past the line. */
const LEFT = { to: 3 }
const RIGHT = { from: 3 }
const TITLE = 'LEVEL 3 FRAMING PLAN - AREA'

const pair = (lines: IndexedPageMatchLine[], extra: IndexedSheet[] = []) => [
  index(
    [
      sheet('p1', 'S-101', [plan('a', `${TITLE} A`, LEFT)]),
      sheet('p2', 'S-102', [plan('b', `${TITLE} B`, RIGHT)]),
      ...extra,
    ],
    lines,
  ),
]

const X4 = 18000

const groupsOf = (indexes: DocumentIndex[], options?: Parameters<typeof stitchGroups>[1]) =>
  stitchGroups(readLevelNavigation(indexes), options)

const xs = (points: readonly Point2[]) => points.map((p) => p.x)
const ys = (points: readonly Point2[]) => points.map((p) => p.y)

describe('stitchGroups', () => {
  it('joins two views that name each other, surely', () => {
    const { groups } = groupsOf(pair([lineAt('p1', X4, 'S-102'), lineAt('p2', X4, 'S-101')]))
    expect(groups).toHaveLength(1)
    expect(groups[0].members.map((member) => member.sheetNumber)).toEqual(['S-101', 'S-102'])
    expect(groups[0].joins).toHaveLength(1)
    expect(groups[0].joins[0].strength).toBe('sure')
    expect(groups[0].level.name).toBe('LEVEL 3')
    expect(groups[0].discipline).toBe('structural')
    expect(groups[0].members[0].viewId).toBe('view:a')
  })

  it('joins on a line read from one side only, as named', () => {
    const { groups } = groupsOf(pair([lineAt('p1', X4, 'S-102')]))
    expect(groups[0].joins[0].strength).toBe('named')
  })

  it('finds no group without a line, and says so; touching is asked for', () => {
    const stitched = groupsOf(pair([]))
    expect(stitched.groups).toHaveLength(0)
    expect(stitched.page('pdf', 'p1')).toMatchObject({ group: null, cells: [] })
    expect(stitched.page('pdf', 'p1').leftOut[0].reason).toBe('not-joined')
    const touching = groupsOf(pair([]), { touch: true })
    expect(touching.groups[0].joins[0].strength).toBe('touch')
    expect(touching.groups[0].joins[0].seam).toBeNull()
  })

  it('does not join on a line naming a sheet far off in the grid', () => {
    // S-102 here shows 6–7: the line at grid 2 cannot reach it.
    const indexes = [
      index(
        [
          sheet('p1', 'S-101', [plan('a', `${TITLE} A`, { to: 1 })]),
          sheet('p2', 'S-102', [plan('b', `${TITLE} B`, { from: 5 })]),
        ],
        [lineAt('p1', 6000, 'S-102')],
      ),
    ]
    expect(groupsOf(indexes).groups).toHaveLength(0)
  })

  it('leaves out an unaligned view and a poor fit, named beside the gap', () => {
    const stitched = groupsOf([
      index(
        [
          sheet('p1', 'S-101', [plan('a', `${TITLE} A`, { to: 2 })]),
          sheet('p2', 'S-102', [plan('b', `${TITLE} B`, { from: 2, to: 3 })]),
          sheet('p3', 'S-103', [plan('c', `${TITLE} C`, { from: 3, to: 4, noGrids: true })]),
          sheet('p4', 'S-104', [plan('d', `${TITLE} D`, { from: 3, offMm: 700 })]),
        ],
        [lineAt('p1', 12000, 'S-102'), lineAt('p2', 18000, 'S-103'), lineAt('p2', 24000, 'S-104')],
      ),
    ])
    expect(stitched.groups).toHaveLength(1)
    const { leftOut, members } = stitched.groups[0]
    expect(members.map((member) => member.sheetNumber)).toEqual(['S-101', 'S-102'])
    const why = Object.fromEntries(leftOut.map((entry) => [entry.sheetNumber, entry]))
    expect(why['S-103']).toMatchObject({
      reason: 'unaligned',
      text: 'S-103 not fitted',
      named: true,
    })
    expect(why['S-104'].reason).toBe('poor-fit')
    expect(why['S-104'].text).toMatch(/fits the grid poorly/)
  })

  it('takes two members on one page, and a line naming its own sheet', () => {
    const b = { from: 3, at: { x: 100, y: 400 } }
    const indexes = [
      index(
        [sheet('p1', 'S-101', [plan('a', `${TITLE} A`, LEFT), plan('b', `${TITLE} B`, b)])],
        [lineAt('p1', X4, 'S-101'), lineAt('p1', X4, 'S-101', b.at)],
      ),
    ]
    const stitched = groupsOf(indexes)
    expect(stitched.groups).toHaveLength(1)
    expect(stitched.groups[0].members.map((member) => member.viewId)).toEqual(['view:a', 'view:b'])
    expect(stitched.groups[0].joins[0].strength).toBe('sure')
    // The page answers with the member at the point asked.
    const held = stitched.page('pdf', 'p1', { point: { x: 300, y: 450 } })
    expect(held.member?.viewId).toBe('view:b')
  })

  it('joins two views of one page on a labelled line naming no sheet', () => {
    const b = { from: 3, at: { x: 100, y: 400 } }
    const label = { ...lineAt('p1', X4, null), text: 'MATCHLINE' }
    const views = [plan('a', `${TITLE} A`, LEFT), plan('b', `${TITLE} B`, b)]
    const { groups } = groupsOf([index([sheet('p1', 'S-101', views)], [label])])
    expect(groups[0].joins[0].strength).toBe('named')
    // With no label a heavy dashed line says nothing.
    const silent = groupsOf([index([sheet('p1', 'S-101', views)], [lineAt('p1', X4, null)])])
    expect(silent.groups).toHaveLength(0)
  })

  it('keeps out an enlarged plan, an overall plan by its title and an earlier revision', () => {
    const lines = [lineAt('p1', X4, 'S-102'), lineAt('p3', X4, 'S-102')]
    const extra = [
      sheet('p3', 'S-103', [plan('e', `${TITLE} E`, { to: 3, planType: 'enlarged' })]),
      sheet('p4', 'S-100', [
        plan('o', 'LEVEL 3 OVERALL FRAMING PLAN', {
          coverage: { coverage: 'overall', reason: 'title' },
        }),
      ]),
    ]
    const stitched = groupsOf(pair(lines, extra))
    expect(stitched.groups[0].members.map((member) => member.sheetNumber)).toEqual([
      'S-101',
      'S-102',
    ])
    const why = Object.fromEntries(
      stitched.groups[0].leftOut.map((entry) => [entry.sheetNumber, entry.reason]),
    )
    expect(why).toMatchObject({ 'S-103': 'enlarged', 'S-100': 'overall' })

    const register: ProjectSheet[] = [
      {
        id: 'sheet-102',
        number: 'S-102',
        revisions: [
          { issueId: 'one', documentId: 'pdf', pageId: 'p2' },
          { issueId: 'two', documentId: 'pdf', pageId: 'p9' },
        ],
      },
    ]
    const old = stitchGroups(readLevelNavigation(pair(lines), { register }))
    expect(old.groups).toHaveLength(0)
    expect(old.leftOut.find((entry) => entry.pageId === 'p2')?.reason).toBe('superseded')
  })

  it('keeps out an overall plan at another scale that draws the parts’ match line', () => {
    const coarse = { ...plan('o', 'LEVEL 3 FRAMING PLAN'), scale: '1/16" = 1\'-0"' }
    const halved = (point: Point2) => ({
      x: 100 + (point.x - 100) / 2,
      y: 100 + (point.y - 100) / 2,
    })
    const grids = coarse.grids!
    const overall: IndexedView = {
      ...coarse,
      coverage: null,
      grids: {
        ...grids,
        crossings: grids.crossings.map((c) => ({ ...c, point: halved(c.point) })),
      },
      boxMm: box(50, 50, 400, 300),
    }
    const line = lineAt('p3', X4, 'S-102')
    const stitched = groupsOf(
      pair(
        [
          lineAt('p1', X4, 'S-102'),
          lineAt('p2', X4, 'S-101'),
          { ...line, a: halved(line.a), b: halved(line.b) },
        ],
        [sheet('p3', 'S-100', [overall])],
      ),
    )
    expect(stitched.groups[0].members.map((member) => member.sheetNumber)).toEqual([
      'S-101',
      'S-102',
    ])
    expect(stitched.groups[0].leftOut[0]).toMatchObject({
      sheetNumber: 'S-100',
      reason: 'other-scale',
      text: 'S-100 is at another scale',
    })
  })

  it('keeps disciplines, aspects and levels apart', () => {
    const indexes = [
      index(
        [
          sheet('p1', 'S-101', [plan('a', 'LEVEL 3 FRAMING PLAN - AREA A', LEFT)]),
          sheet('p2', 'S-102', [plan('b', 'LEVEL 4 FRAMING PLAN - AREA B', RIGHT)]),
          sheet('p3', 'A-102', [plan('c', 'LEVEL 3 FLOOR PLAN - AREA B', RIGHT)]),
        ],
        [lineAt('p1', X4, 'S-102'), lineAt('p1', X4, 'A-102')],
      ),
    ]
    expect(groupsOf(indexes).groups).toHaveLength(0)
  })
})

describe('stitchCells', () => {
  const sure = pair([lineAt('p1', X4, 'S-102'), lineAt('p2', X4, 'S-101')])

  it('keeps the side holding more of each box, with one shared seam', () => {
    const group = groupsOf(sure).groups[0]
    const [a, b] = stitchCells(group)
    const seamX = group.joins[0].seam![0].x
    expect(Math.max(...xs(a.polygon))).toBeCloseTo(seamX, 3)
    expect(Math.min(...xs(b.polygon))).toBeCloseTo(seamX, 3)
    // The box's outer edges stay, and the title block's side is not asked about here.
    expect(Math.min(...xs(a.polygon))).toBeCloseTo(seamX - 18000 - 960, 3)
    expect(Math.max(...xs(b.polygon))).toBeCloseTo(seamX + 18000 + 960, 3)
    expect(Math.abs(signedArea(a.polygon))).toBeCloseTo(18960 * 15920, -2)
  })

  it('cuts the plan to its gridlines as drawn, leaving a schedule below them out', () => {
    const left = plan('a', `${TITLE} A`, { ...LEFT, marginMm: 960 })
    const tall: IndexedView = {
      ...left,
      boxMm: { ...left.boxMm, minY: 0, maxY: 700 },
      grids: { ...left.grids!, extentMm: box(90, 90, 300, 260) },
    }
    const indexes = [
      index(
        [sheet('p1', 'S-101', [tall]), sheet('p2', 'S-102', [plan('b', `${TITLE} B`, RIGHT)])],
        [lineAt('p1', X4, 'S-102'), lineAt('p2', X4, 'S-101')],
      ),
    ]
    const [a] = stitchCells(groupsOf(indexes).groups[0])
    expect(Math.min(...ys(a.pageMm))).toBeCloseTo(85, 3)
    expect(Math.max(...ys(a.pageMm))).toBeCloseTo(265, 3)
    expect(Math.min(...xs(a.pageMm))).toBeCloseTo(90, 3)
  })

  it('gives each cell in page mm too, round its own box', () => {
    const [a] = stitchCells(groupsOf(sure).groups[0])
    expect(Math.max(...xs(a.pageMm))).toBeCloseTo(100 + X4 / RATIO, 3)
    expect(Math.min(...xs(a.pageMm))).toBeCloseTo(100 - 960 / RATIO, 3)
  })

  it('cuts an overlap with no line down its middle', () => {
    const group = groupsOf(pair([]), { touch: true }).groups[0]
    const [a, b] = stitchCells(group)
    // The boxes overlap by two margins round grid 4: the cut is at the line itself.
    const map = viewToGrid(a.member.fit)!
    const mid = map({ x: 100 + X4 / RATIO, y: 100 }).x
    expect(Math.max(...xs(a.polygon))).toBeCloseTo(mid, 3)
    expect(Math.min(...xs(b.polygon))).toBeCloseTo(mid, 3)
  })

  it('drops a line that leaves both on one side, and cuts the overlap', () => {
    // Read left of the middle of both boxes, whose overlap runs from x 5 040 to 18 960.
    const group = groupsOf([
      index(
        [
          sheet('p1', 'S-101', [plan('a', `${TITLE} A`, LEFT)]),
          sheet('p2', 'S-102', [plan('b', `${TITLE} B`, { from: 1 })]),
        ],
        [lineAt('p1', 5500, 'S-102')],
      ),
    ]).groups[0]
    const [a, b] = stitchCells(group)
    const offset = group.members[0].planGrid[0].x + 960
    expect(Math.max(...xs(a.polygon)) - offset).toBeCloseTo(12000, 3)
    expect(Math.min(...xs(b.polygon)) - offset).toBeCloseTo(12000, 3)
  })

  it('cuts a turned member along the same seam', () => {
    const at = { x: 500, y: 100 }
    const turned = { from: 3, at, turnDeg: 90 }
    // The second view is drawn turned a quarter: its match line runs across the page.
    const line: IndexedPageMatchLine = {
      pageId: 'p2',
      a: { x: at.x, y: at.y + X4 / RATIO },
      b: { x: at.x - 14000 / RATIO, y: at.y + X4 / RATIO },
      sheet: 'S-101',
      text: 'MATCH LINE - SEE S-101',
      confidence: 0.95,
    }
    const indexes = [
      index(
        [
          sheet('p1', 'S-101', [plan('a', `${TITLE} A`, LEFT)]),
          sheet('p2', 'S-102', [plan('b', `${TITLE} B`, turned)]),
        ],
        [lineAt('p1', X4, 'S-102'), line],
      ),
    ]
    const group = groupsOf(indexes).groups[0]
    expect(group.members[1].fit.rotationDeg).toBeCloseTo(-90, 1)
    const [a, b] = stitchCells(group)
    const seamX = group.joins[0].seam![0].x
    expect(Math.max(...xs(a.polygon))).toBeCloseTo(seamX, 2)
    expect(Math.min(...xs(b.polygon))).toBeCloseTo(seamX, 2)
    expect(Math.abs(signedArea(b.polygon))).toBeCloseTo(18960 * 15920, -2)
  })

  it('cuts along a jogged line, read as two lines naming one sheet', () => {
    const page = (x: number, y: number) => ({ x: 100 + x / RATIO, y: 100 + y / RATIO })
    const piece = (a: Point2, b: Point2): IndexedPageMatchLine => ({
      pageId: 'p1',
      a: page(a.x, a.y),
      b: page(b.x, b.y),
      sheet: 'S-102',
      text: 'MATCH LINE - SEE S-102',
      confidence: 0.95,
    })
    // At x 18 m below y 7 m, at x 15 m above it; the short leg across is not read.
    const jog = [
      piece({ x: X4, y: -960 }, { x: X4, y: 7000 }),
      piece({ x: X4 - 3000, y: 7000 }, { x: X4 - 3000, y: 14960 }),
    ]
    const indexes = [
      index(
        [
          sheet('p1', 'S-101', [plan('a', `${TITLE} A`, LEFT)]),
          sheet('p2', 'S-102', [plan('b', `${TITLE} B`, { from: 2 })]),
        ],
        jog,
      ),
    ]
    const group = groupsOf(indexes).groups[0]
    const seam = group.joins[0].seam!
    expect(seam).toHaveLength(4)
    const [a, b] = stitchCells(group)
    const map = viewToGrid(a.member.fit)!
    const at = (x: number, y: number) => map(page(x, y))
    // The jog is in both outlines, and no point is owned twice.
    const has = (polygon: readonly Point2[], p: Point2) =>
      polygon.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 1)
    expect(has(a.polygon, at(X4, 7000))).toBe(true)
    expect(has(a.polygon, at(X4 - 3000, 7000))).toBe(true)
    expect(has(b.polygon, at(X4, 7000))).toBe(true)
    expect(has(b.polygon, at(X4 - 3000, 7000))).toBe(true)
    const stepped = 18960 * 15920 - 3000 * 7960
    expect(Math.abs(signedArea(a.polygon))).toBeCloseTo(stepped, -2)
    expect(Math.max(...ys(a.polygon))).toBeGreaterThan(Math.min(...ys(a.polygon)))
  })

  it('takes out the asides it is given, in the page mm of each member', () => {
    const group = groupsOf(sure).groups[0]
    const aside = box(100, 100 + 14960 / RATIO - 40, 140, 100 + 14960 / RATIO)
    const [a] = stitchCells(group, {
      asides: (member) => (member.sheetNumber === 'S-101' ? [aside] : []),
    })
    const whole = stitchCells(group)[0]
    expect(Math.abs(signedArea(a.polygon))).toBeLessThan(Math.abs(signedArea(whole.polygon)))
  })
})

describe('chainLines', () => {
  const p = (x: number, y: number) => ({ x, y })

  it('keeps a line drawn twice once', () => {
    expect(
      chainLines(
        [
          [p(0, 0), p(0, 100)],
          [p(1, 10), p(1, 90)],
        ],
        2,
      ),
    ).toEqual([p(0, 0), p(0, 100)])
  })

  it('joins lines at their nearest ends, flipping one', () => {
    expect(
      chainLines(
        [
          [p(0, 0), p(0, 100)],
          [p(50, 200), p(50, 110)],
        ],
        2,
      ),
    ).toEqual([p(0, 0), p(0, 100), p(50, 110), p(50, 200)])
  })
})

describe('StitchGroups.page', () => {
  it('gives the viewer its group, each member with its fit and cell, and the bounds', () => {
    const stitched = groupsOf(pair([lineAt('p1', X4, 'S-102'), lineAt('p2', X4, 'S-101')]))
    const page = stitched.page('pdf', 'p2')
    expect(page.member?.sheetNumber).toBe('S-102')
    expect(page.cells.map((cell) => [cell.member.pageId, cell.member.viewId])).toEqual([
      ['p1', 'view:a'],
      ['p2', 'view:b'],
    ])
    expect(page.cells[0].member.fit.transform).not.toBeNull()
    expect(page.boundsGrid?.width).toBeCloseTo(37920, 3)
    expect(page.leftOut).toEqual([])
  })

  it('answers a page with no group with its reasons', () => {
    const stitched = groupsOf(pair([]))
    const page = stitched.page('pdf', 'nowhere')
    expect(page).toEqual({ group: null, member: null, cells: [], boundsGrid: null, leftOut: [] })
  })

  it('finds a typical floor at the level asked', () => {
    const indexes = [
      index(
        [
          sheet('p1', 'S-101', [plan('a', 'LEVELS 20-22 FRAMING PLAN - AREA A', LEFT)]),
          sheet('p2', 'S-102', [plan('b', 'LEVELS 20-22 FRAMING PLAN - AREA B', RIGHT)]),
        ],
        [lineAt('p1', X4, 'S-102')],
      ),
    ]
    const stitched = groupsOf(indexes)
    const levels = stitched.groups.map((group) => group.level.id)
    expect(levels.length).toBeGreaterThan(0)
    const at = stitched.page('pdf', 'p1', { levelId: levels.at(-1) })
    expect(at.group?.level.id).toBe(levels.at(-1))
  })
})

describe('the active member (`STV-3`)', () => {
  const twoOnOnePage = () => {
    const b = { from: 3, at: { x: 100, y: 400 } }
    return groupsOf([
      index(
        [sheet('p1', 'S-101', [plan('a', `${TITLE} A`, LEFT), plan('b', `${TITLE} B`, b)])],
        [lineAt('p1', X4, 'S-101'), lineAt('p1', X4, 'S-101', b.at)],
      ),
    ])
  }

  it('keeps the member shown on a page holding two, whatever the point says', () => {
    const stitched = twoOnOnePage()
    const [first, second] = stitched.groups[0].members
    const keep = { groupId: stitched.groups[0].id, memberKey: second.key }
    const inFirst = { x: first.fit.boxMm.minX + 10, y: first.fit.boxMm.minY + 10 }
    expect(stitched.page('pdf', 'p1', { point: inFirst }).member?.key).toBe(first.key)
    expect(stitched.page('pdf', 'p1', { point: inFirst, keep }).member?.key).toBe(second.key)
  })

  it('lets a member go once its page is left, and reads a known member directly', () => {
    const stitched = groupsOf(pair([lineAt('p1', X4, 'S-102'), lineAt('p2', X4, 'S-101')]))
    const group = stitched.groups[0]
    const keep = { groupId: group.id, memberKey: group.members[0].key }
    expect(stitched.page('pdf', 'p2', { keep }).member?.sheetNumber).toBe('S-102')
    expect(stitched.member(group.id, group.members[1].key)?.member?.pageId).toBe('p2')
    expect(stitched.member(group.id, 'gone')).toBeNull()
    expect(stitched.member('gone', group.members[1].key)).toBeNull()
  })

  it('keeps a sheet reached from a neighbour in its group; a level a jump chose wins', () => {
    const stitched = groupsOf([
      index(
        [
          sheet('p1', 'S-101', [plan('a', 'LEVELS 20-22 FRAMING PLAN - AREA A', LEFT)]),
          sheet('p2', 'S-102', [plan('b', 'LEVELS 20-22 FRAMING PLAN - AREA B', RIGHT)]),
        ],
        [lineAt('p1', X4, 'S-102')],
      ),
    ])
    const [low, high] = [stitched.groups[0], stitched.groups.at(-1)!]
    expect(low.id).not.toBe(high.id)
    const keep = { groupId: high.id, memberKey: high.members[0].key }
    const levelId = low.level.id
    expect(stitched.page('pdf', 'p1', { keep, levelId }).group?.id).toBe(high.id)
    expect(stitched.page('pdf', 'p1', { keep, levelId, levelAsked: true }).group?.id).toBe(low.id)
  })

  it('caches cells per asides', () => {
    const stitched = groupsOf(pair([lineAt('p1', X4, 'S-102'), lineAt('p2', X4, 'S-101')]))
    const none = stitched.page('pdf', 'p1')
    expect(stitched.page('pdf', 'p1').cells).toBe(none.cells)
    const asides = () => [box(150, 200, 200, 240)]
    const cut = stitched.page('pdf', 'p1', { asides })
    expect(cut.cells).not.toBe(none.cells)
    expect(cut.cells[0].holes.length).toBeGreaterThan(0)
    expect(stitched.page('pdf', 'p1', { asides }).cells).toBe(cut.cells)
  })
})

describe('stepping from a stitched plan (`STV-3`)', () => {
  /** LEVEL 3 and LEVEL 4, each with framing and reinforcing plans over two sheets. */
  const tower = (level4: 'both' | 'framing-whole' = 'both') => {
    const rows = [
      ['p1', 'S-301', 'LEVEL 3 FRAMING PLAN - NORTH', LEFT],
      ['p2', 'S-302', 'LEVEL 3 FRAMING PLAN - SOUTH', RIGHT],
      ['p3', 'S-301R', 'LEVEL 3 REINFORCING PLAN - NORTH', LEFT],
      ['p4', 'S-302R', 'LEVEL 3 REINFORCING PLAN - SOUTH', RIGHT],
      ['p5', 'S-401R', 'LEVEL 4 REINFORCING PLAN - NORTH', LEFT],
      ['p6', 'S-402R', 'LEVEL 4 REINFORCING PLAN - SOUTH', RIGHT],
      ['p7', 'S-401', 'LEVEL 4 FRAMING PLAN - NORTH', LEFT],
      ['p8', 'S-402', 'LEVEL 4 FRAMING PLAN - SOUTH', RIGHT],
    ] as const
    const kept = level4 === 'both' ? rows : rows.filter(([id]) => id !== 'p8')
    const lines = [
      ['p1', 'S-302'],
      ['p2', 'S-301'],
      ['p3', 'S-302R'],
      ['p4', 'S-301R'],
      ['p5', 'S-402R'],
      ['p6', 'S-401R'],
      ...(level4 === 'both'
        ? [
            ['p7', 'S-402'],
            ['p8', 'S-401'],
          ]
        : []),
    ]
    return [
      index(
        kept.map(([id, number, title, part]) =>
          sheet(id, number, [
            plan(
              id,
              title,
              level4 !== 'both' && id === 'p7' ? { coverage: null, planType: 'framing' } : part,
            ),
          ]),
        ),
        lines.map(([id, named]) => lineAt(id, X4, named)),
      ),
    ]
  }

  it('reads the kind of plan from a title', () => {
    expect([...planKindOf('LEVEL B7 REINFORCING PLAN - NORTH', 'LEVEL B7')]).toEqual([
      'REINFORCING',
    ])
    expect(planKindMatch(planKindOf('L3 FRAMING PLAN'), planKindOf('L4 REINFORCING PLAN'))).toBe(0)
    expect(planKindMatch(planKindOf('LEVEL 3 PLAN'), planKindOf('L4 REINFORCING'))).toBeNull()
  })

  it('goes up to the same kind of plan with both at the level, at the same grid spot', () => {
    const indexes = tower()
    const nav = readLevelNavigation(indexes)
    const read = stitchGroups(nav)
    const spot = { x: 100 + 6000 / RATIO, y: 100 + 7000 / RATIO }
    for (const [pageId, sheetNumber] of [
      ['p1', 'S-401'],
      ['p3', 'S-401R'],
    ]) {
      const from = read.page('pdf', pageId).group!
      const place = { documentId: 'pdf', pageId, centerMm: spot, zoom: 1 }
      const narrow = (views: Parameters<typeof stitchStepViews>[2], name: string) =>
        stitchStepViews(read, from, views, name) as never
      const up = jumpTarget(nav, place, { level: 'up', narrow })
      if ('refusal' in up) throw new Error(up.refusal)
      expect(up.view.sheetNumber).toBe(sheetNumber)
      expect(up.place.centerMm.x).toBeCloseTo(spot.x)
      expect(up.place.centerMm.y).toBeCloseTo(spot.y)
    }
  })

  it('takes the sheet at the grid spot, on the neighbour’s side of the seam', () => {
    const nav = readLevelNavigation(tower())
    const read = stitchGroups(nav)
    const from = read.page('pdf', 'p3').group!
    const pastSeam = { x: 100 + 30000 / RATIO, y: 100 + 7000 / RATIO }
    const narrow = (views: Parameters<typeof stitchStepViews>[2], name: string) =>
      stitchStepViews(read, from, views, name) as never
    const up = jumpTarget(
      nav,
      { documentId: 'pdf', pageId: 'p3', centerMm: pastSeam, zoom: 1 },
      { level: 'up', narrow },
    )
    if ('refusal' in up) throw new Error(up.refusal)
    expect(up.view.sheetNumber).toBe('S-402R')
  })

  it('takes a view of the kind in no group over a group of another kind', () => {
    const indexes = tower('framing-whole')
    const read = stitchGroups(readLevelNavigation(indexes))
    const from = read.page('pdf', 'p1').group!
    const level = readLevelNavigation(indexes).list.levels.find((each) => each.name.includes('4'))!
    const chosen = stitchStepViews(read, from, level.views, level.name)
    expect(chosen.map((view) => view.sheetNumber)).toEqual(['S-401'])
  })

  it('stays with a group where no plan of the kind is at the level, and leaves the rest alone', () => {
    const indexes = tower()
    const read = stitchGroups(readLevelNavigation(indexes))
    const from = read.page('pdf', 'p1').group!
    const views = [
      { key: 'x', view: { title: 'ROOF DRAINAGE PLAN' } },
      { key: 'y', view: { title: null } },
    ]
    expect(stitchStepViews(read, from, views)).toEqual(views)
  })
})
