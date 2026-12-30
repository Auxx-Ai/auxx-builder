import { describe, expect, it } from 'vitest'
import { pageGeometry } from './geometry'
import { DrawnPage } from './test-fixtures'

function plan() {
  const page = new DrawnPage()
  // Two gray columns 4 × 6 mm, one turned 30°; a gray wall with a hole; a white mask.
  page.fill(
    [
      [
        [10, 10],
        [14, 10],
        [14, 16],
        [10, 16],
      ],
    ],
    '#c0c0c0',
  )
  const c = Math.cos(Math.PI / 6)
  const s = Math.sin(Math.PI / 6)
  const turned = [
    [0, 0],
    [4, 0],
    [4, 6],
    [0, 6],
  ].map(([x, y]) => [50 + x * c - y * s, 10 + x * s + y * c] as [number, number])
  page.fill([turned], '#c0c0c0')
  page.fill(
    [
      [
        [100, 100],
        [140, 100],
        [140, 140],
        [100, 140],
      ],
      [
        [110, 110],
        [120, 110],
        [120, 120],
        [110, 120],
      ],
    ],
    '#c0c0c0',
  )
  page.fill(
    [
      [
        [200, 200],
        [210, 200],
        [210, 205],
        [200, 205],
      ],
    ],
    '#ffffff',
  )
  // A dash-dot gridline in four dashes (one joined line), a heavy cut line, a closed outline.
  page
    .line([
      [0, 50],
      [20, 50],
    ])
    .line([
      [24, 50],
      [44, 50],
    ])
    .line([
      [48, 50],
      [68, 50],
    ])
    .line([
      [72, 50],
      [92, 50],
    ])
  page.line(
    [
      [0, 80],
      [90, 80],
    ],
    { widthMm: 0.7 },
  )
  page.line(
    [
      [150, 10],
      [190, 10],
      [190, 40],
      [150, 40],
    ],
    {},
    true,
  )
  page.hatch(160, 60, 10, 8, 2)
  // Joined line over the dashes: segments 0..3 of those paths (indices after the fills).
  return page
}

describe('page geometry (IL-19, IL-39 get_page_geometry)', () => {
  it('groups filled shapes by fill, largest first, with rectangles and holes', () => {
    const page = plan()
    const lw = page.linework()
    const geometry = pageGeometry({ linework: lw })
    expect(geometry.fills.map((g) => [g.fill, g.count])).toEqual([
      ['#c0c0c0', 3],
      ['#ffffff', 1],
    ])
    const [wall, ...columns] = geometry.fills[0].shapes
    expect(wall.areaMm2).toBeCloseTo(1500, 6)
    expect(wall.holes).toBe(1)
    expect(
      columns.map(
        (s) =>
          s.rectangle &&
          [s.rectangle.widthMm, s.rectangle.lengthMm].map((v) => Math.round(v * 1000) / 1000),
      ),
    ).toEqual([
      [4, 6],
      [4, 6],
    ])
    expect(
      columns.map((s) => Math.round(((s.rectangle?.rotationRad ?? 0) * 180) / Math.PI)).sort(),
    ).toEqual([0, 30])
    expect(geometry.hatches).toHaveLength(1)
    expect(geometry.hatches[0]).toMatchObject({ anglesDeg: [45], segmentCount: 8 })
  })

  it('groups lines by width, color and dash, joined dashes as one line, and lists closed outlines', () => {
    const page = plan()
    const base = page.linework()
    // The four dashes (the first segments after the fills' 4 + 4 + 8 + 4) joined into one line.
    const first = 20
    const lw = page.linework([[0, 50, 92, 50, [first, first + 1, first + 2, first + 3]]])
    expect(base.segmentCount).toBe(lw.segmentCount)
    const geometry = pageGeometry({ linework: lw, group: 'style' })
    expect(geometry.fills).toEqual([])
    const dashed = geometry.lineStyles.find((s) => s.dashed)!
    expect(dashed.lines).toEqual([{ a: { x: 0, y: 50 }, b: { x: 92, y: 50 }, lengthMm: 92 }])
    expect(dashed.lengthMm).toBeCloseTo(80, 6)
    const heavy = geometry.lineStyles.find((s) => s.widthMm === 0.7)!
    expect(heavy.lengthMm).toBeCloseTo(90, 6)
    expect(geometry.outlines).toHaveLength(1)
    expect(geometry.outlines[0].areaMm2).toBeCloseTo(1200, 6)
    expect(geometry.outlines[0].rectangle).toMatchObject({ widthMm: 30, lengthMm: 40 })
  })

  it('keeps only the region, caps every list and needs the painted paths', () => {
    const lw = plan().linework()
    const region = pageGeometry({
      linework: lw,
      box: { minX: 0, minY: 0, maxX: 60, maxY: 30 },
      group: 'fill',
    })
    expect(region.fills[0].count).toBe(2)
    const capped = pageGeometry({ linework: lw, limit: 1 })
    expect(capped.fills).toHaveLength(1)
    expect(capped.fills[0].shapes).toHaveLength(1)
    expect(capped.truncated).toBe(true)
    expect(pageGeometry({ linework: { ...lw, paths: undefined } }).fills).toEqual([])
  })

  it('counts the fills it leaves out and why (IL-65)', () => {
    const page = plan()
    // A speck under 1 mm² and a transparent fill.
    page.fill(
      [
        [
          [300, 300],
          [300.5, 300],
          [300.5, 300.5],
          [300, 300.5],
        ],
      ],
      '#c0c0c0',
    )
    page.fill(
      [
        [
          [310, 300],
          [320, 300],
          [320, 310],
          [310, 310],
        ],
      ],
      'none',
    )
    const geometry = pageGeometry({ linework: page.linework() })
    expect(geometry.skipped).toEqual(
      expect.arrayContaining([
        { reason: 'small', count: 1 },
        { reason: 'transparent', count: 1 },
      ]),
    )
    expect(geometry.fills.find((g) => g.fill === '#c0c0c0')?.count).toBe(3)
  })

  it('pages each list by offset and filters by fill and side (IL-66)', () => {
    const page = new DrawnPage()
    for (let k = 0; k < 5; k++) {
      const x = 10 + k * 20
      const side = 4 + k
      page.fill(
        [
          [
            [x, 10],
            [x + side, 10],
            [x + side, 10 + side],
            [x, 10 + side],
          ],
        ],
        '#c0c0c0',
      )
    }
    page.fill(
      [
        [
          [200, 10],
          [260, 10],
          [260, 70],
          [200, 70],
        ],
      ],
      '#ffffff',
    )
    const lw = page.linework()
    const first = pageGeometry({ linework: lw, group: 'fill', limit: 2 })
    expect(first.fills[0].shapes.map((s) => s.rectangle?.widthMm)).toEqual([60])
    const gray = (offset: number) =>
      pageGeometry({ linework: lw, group: 'fill', limit: 2, offset, fills: ['#C0C0C0'] })
    const a = gray(0)
    expect(a.fills.map((g) => g.fill)).toEqual(['#c0c0c0'])
    expect(a.fills[0].count).toBe(5)
    expect(a.fills[0].shapes.map((s) => Math.round(s.rectangle!.widthMm))).toEqual([8, 7])
    expect(a.nextOffset).toBe(2)
    const b = gray(2)
    expect(b.fills[0].shapes.map((s) => Math.round(s.rectangle!.widthMm))).toEqual([6, 5])
    const c = gray(4)
    expect(c.fills[0].shapes.map((s) => Math.round(s.rectangle!.widthMm))).toEqual([4])
    expect(c.nextOffset).toBeNull()
    expect(a.skipped).toEqual([{ reason: 'filtered', count: 1 }])
    const sized = pageGeometry({ linework: lw, group: 'fill', sideMm: { min: 5.5, max: 7.5 } })
    expect(sized.fills[0].shapes.map((s) => Math.round(s.rectangle!.widthMm))).toEqual([7, 6])
  })
})

describe('limits and offsets per list (IL-88)', () => {
  /** Three gray squares (8, 6, 4 mm) and three X-crossed boxes (30, 20, 10 mm wide). */
  function page() {
    const drawn = new DrawnPage()
    for (const [x, side] of [
      [10, 8],
      [30, 6],
      [50, 4],
    ] as const)
      drawn.fill(
        [
          [
            [x, 10],
            [x + side, 10],
            [x + side, 10 + side],
            [x, 10 + side],
          ],
        ],
        '#c0c0c0',
      )
    for (const [x, width] of [
      [20, 30],
      [70, 20],
      [110, 10],
    ] as const) {
      const box = { widthMm: 0.35 }
      drawn.segment(x, 100, x + width, 100, box)
      drawn.segment(x + width, 100, x + width, 120, box)
      drawn.segment(x + width, 120, x, 120, box)
      drawn.segment(x, 120, x, 100, box)
      drawn.segment(x, 100, x + width, 120, { widthMm: 0.18 })
      drawn.segment(x, 120, x + width, 100, { widthMm: 0.18 })
    }
    return drawn.linework()
  }

  it('cuts only the list it limits and names it with its next offset', () => {
    const lw = page()
    const shared = pageGeometry({ linework: lw, group: 'fill', limit: 1 })
    // The shared limit cuts the openings too (the IL-88 report).
    expect(shared.openings).toHaveLength(1)
    expect(shared.cut.map((c) => c.list)).toEqual(['shapes', 'openings'])
    const own = pageGeometry({ linework: lw, group: 'fill', limits: { shapes: 1 } })
    expect(own.fills[0].shapes).toHaveLength(1)
    expect(own.openings).toHaveLength(3)
    expect(own.cut).toEqual([
      { list: 'shapes', shown: 1, total: 3, offset: 0, nextOffset: 1, groups: 1 },
    ])
    expect(own.truncated).toBe(true)
    expect(own.nextOffset).toBe(1)
  })

  it('pages each list by its own offset', () => {
    const lw = page()
    const next = pageGeometry({
      linework: lw,
      group: 'fill',
      limits: { shapes: 2, openings: 1 },
      offsets: { shapes: 2, openings: 1 },
    })
    expect(next.fills[0].shapes.map((s) => Math.round(s.rectangle!.widthMm))).toEqual([4])
    expect(next.openings.map((o) => Math.round(o.box.maxX - o.box.minX))).toEqual([20])
    // Shapes came to their end; the openings are cut, at a next offset of their own.
    expect(next.cut).toEqual([{ list: 'openings', shown: 1, total: 3, offset: 1, nextOffset: 2 }])
    expect(next.nextOffset).toBe(2)
    const whole = pageGeometry({ linework: lw, group: 'fill', limit: 10 })
    expect(whole.cut).toEqual([])
    expect(whole.truncated).toBe(false)
    expect(whole.nextOffset).toBeNull()
  })

  it('leaves nextOffset to cut when the cut lists disagree', () => {
    const geometry = pageGeometry({
      linework: page(),
      group: 'fill',
      limits: { shapes: 1, openings: 2 },
    })
    expect(geometry.cut.map((c) => [c.list, c.nextOffset])).toEqual([
      ['shapes', 1],
      ['openings', 2],
    ])
    expect(geometry.nextOffset).toBeNull()
  })
})

describe('pageGeometry with a window to meet', () => {
  const window = { minX: 20, minY: 5, maxX: 30, maxY: 20 }
  const wall = (y: number) =>
    [
      [10, y],
      [110, y],
      [110, y + 3],
      [10, y + 3],
    ] as [number, number][]
  it('takes a path crossing the window with its centre outside, unlike `box`', () => {
    const linework = new DrawnPage()
      .fill([wall(10)])
      .fill([wall(50)])
      .linework()
    const shapes = (input: { box?: typeof window; meets?: typeof window }) =>
      pageGeometry({ linework, group: 'fill', ...input }).fills.flatMap((f) => f.shapes)
    expect(shapes({ meets: window })).toHaveLength(1)
    expect(shapes({ box: window })).toHaveLength(0)
  })
  it('applies the limit after the window, so what is outside does not count', () => {
    const page = new DrawnPage().fill([wall(10)])
    for (let i = 0; i < 5; i++) page.fill([wall(50 + i * 10)])
    const geometry = pageGeometry({
      linework: page.linework(),
      group: 'fill',
      meets: window,
      limit: 1,
    })
    expect(geometry.truncated).toBe(false)
    expect(geometry.fills[0].shapes).toHaveLength(1)
  })
  it('leaves the outlines of the rest of the page out', () => {
    const linework = new DrawnPage().line(wall(10), {}, true).line(wall(50), {}, true).linework()
    const outlines = pageGeometry({ linework, group: 'style', meets: window }).outlines
    expect(outlines).toHaveLength(1)
  })
  it('leaves the openings out when asked', () => {
    const page = new DrawnPage()
    page.line(
      [
        [10, 10],
        [50, 10],
        [50, 50],
        [10, 50],
      ],
      {},
      true,
    )
    page.segment(10, 10, 50, 50)
    page.segment(10, 50, 50, 10)
    const linework = page.linework()
    expect(pageGeometry({ linework, group: 'fill' }).openings).toHaveLength(1)
    expect(pageGeometry({ linework, group: 'fill', openings: false }).openings).toHaveLength(0)
  })
})
