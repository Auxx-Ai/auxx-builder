import { describe, expect, it } from 'vitest'
import { DrawnPage, run } from './test-fixtures'
import { boxGrid, distanceToPolygon, isMaskFill, readTagObjects, tagSymbols } from './tag-objects'

const square = (x: number, y: number, side: number): [number, number][] => [
  [x, y],
  [x + side, y],
  [x + side, y + side],
  [x, y + side],
]

/** Gray columns 4 mm square; tags beside three of them, one in a circle, one in a hexagon. */
function plan() {
  const page = new DrawnPage()
  for (const x of [20, 60, 100, 140]) page.fill([square(x, 20, 4)], '#c0c0c0')
  // A white mask behind the first tag, and a wall too long to be a tagged object.
  page.fill([square(25, 26, 6)], '#ffffff')
  page.fill(
    [
      [
        [0, 60],
        [200, 60],
        [200, 62],
        [0, 62],
      ],
    ],
    '#c0c0c0',
  )
  page.circle(64, 30, 3)
  const hexagon: [number, number][] = Array.from({ length: 6 }, (_, k) => [
    104 + 3.5 * Math.cos((Math.PI / 3) * k),
    30 + 3.5 * Math.sin((Math.PI / 3) * k),
  ])
  page.line(hexagon, {}, true)
  const tags = [
    { text: 'C1', boxMm: run('C1', 26, 28).boxMm },
    { text: 'C2', boxMm: run('C2', 62.5, 29).boxMm },
    { text: 'C3', boxMm: run('C3', 102.5, 29).boxMm },
  ]
  return { linework: page.linework(), tags }
}

describe('tags and the shapes they point at (DI-3, IL-67)', () => {
  it('measures a point to a polygon edge', () => {
    const points = square(2, 0, 10).map(([x, y]) => ({ x, y }))
    expect(distanceToPolygon({ x: 0, y: 5 }, points)).toBeCloseTo(2, 6)
    expect(distanceToPolygon({ x: 5, y: 5 }, points)).toBe(0)
  })

  it('attaches each tag to its nearest column, names its symbol and reports the untagged one', () => {
    const { linework, tags } = plan()
    const read = readTagObjects(linework, tags)
    const columnAt = (index: number) => read.shapes[index]?.polygon.box.minX
    expect(read.tags.map((tag) => columnAt(tag.shape))).toEqual([20, 60, 100])
    expect(read.tags.map((tag) => tag.symbol)).toEqual(['box', 'circle', 'hexagon'])
    expect(read.tags[0].distanceMm).toBeGreaterThan(0)
    expect(read.tags.every((tag) => !tag.ambiguous)).toBe(true)
    // The fourth column has no tag; the long wall is not like the columns.
    expect(read.unclaimed.map(columnAt)).toEqual([140])
  })

  it('finds no object beyond the search distance', () => {
    const { linework, tags } = plan()
    const read = readTagObjects(linework, tags, { maxDistanceMm: 1 })
    expect(read.tags.map((tag) => tag.shape)).toEqual([-1, -1, -1])
    expect(read.unclaimed).toEqual([])
  })
})

describe('scale, form, masks and weak tags (DI-9)', () => {
  it('takes near-white fills as masks', () => {
    expect(['#ffffff', '#FAFAFA', '#f0f5ff'].map(isMaskFill)).toEqual([true, true, true])
    expect(['#c0c0c0', '#000000', '#ffffef', 'none'].map(isMaskFill)).toEqual([
      false,
      false,
      false,
      false,
    ])
  })

  it('a filled triangle the size of the columns is not like them: another form', () => {
    const { linework, tags } = (() => {
      const page = new DrawnPage()
      for (const x of [20, 60]) page.fill([square(x, 20, 4)], '#c0c0c0')
      page.fill(
        [
          [
            [100, 20],
            [104, 20],
            [102, 26],
          ],
        ],
        '#c0c0c0',
      )
      return { linework: page.linework(), tags: [{ text: 'C1', boxMm: run('C1', 26, 28).boxMm }] }
    })()
    const read = readTagObjects(linework, tags)
    // The second column is like the tagged one; the triangle (a north arrow) is not.
    expect(read.unclaimed.map((index) => read.shapes[index].polygon.box.minX)).toEqual([60])
  })

  it('a tag that may not claim gets its symbol only; the size limit may follow the shape', () => {
    const { linework, tags } = plan()
    const read = readTagObjects(linework, tags, { claims: [true, false, true] })
    expect(read.tags[1]).toMatchObject({ symbol: 'circle', shape: -1, distanceMm: null })
    expect(read.tags[0].shape).toBeGreaterThanOrEqual(0)
    // Shapes larger than 3 mm left out where x < 50 (a view at a smaller scale there).
    const scaled = readTagObjects(linework, tags, {
      maxSideMm: (box) => (box.minX < 50 ? 3 : 40),
    })
    expect(scaled.tags[0].shape).toBe(-1)
    expect(scaled.tags[1].shape).toBeGreaterThanOrEqual(0)
  })
})

describe('ovals (DI-9)', () => {
  it('names an oval drawn as arc pieces of several radii around a tag', () => {
    const linework = new DrawnPage().linework()
    // An ellipse 7 by 3.5 mm around (50, 50), as CAD writes it: eight arcs, each of its own radius.
    const arcs = Array.from({ length: 8 }, (_, k) => {
      const a = (Math.PI / 4) * k + Math.PI / 8
      const p = { x: 50 + 7 * Math.cos(a), y: 50 + 3.5 * Math.sin(a) }
      const r = 2 + (k % 3)
      const normal = Math.atan2(Math.sin(a) / 3.5, Math.cos(a) / 7)
      const center = { x: p.x - r * Math.cos(normal), y: p.y - r * Math.sin(normal) }
      // A short piece through p, along the ellipse.
      const sweep = (Math.PI / 4) * (3.5 / r) * 1.2
      return {
        center,
        radiusMm: r,
        startAngle: normal - sweep / 2,
        sweep,
        group: -1,
        firstSegment: 0,
        segmentCount: 0,
      }
    })
    const tag = { text: 'E109C2', boxMm: { minX: 45.6, minY: 48.4, maxX: 54.4, maxY: 51.6 } }
    const [none] = tagSymbols([tag], linework, [])
    expect(none.symbol).toBe('none')
    const [oval] = tagSymbols([tag], { ...linework, arcs }, [])
    expect(oval.symbol).toBe('oval')
  })
})

describe('boxGrid (DI-11)', () => {
  it('gives every box meeting the query (maybe more), ascending and once each', () => {
    // A small deterministic generator: the same boxes every run.
    let seed = 7
    const random = () => {
      seed = (seed * 16807) % 2147483647
      return seed / 2147483647
    }
    const boxOf = (span: number) => {
      const x = random() * 900
      const y = random() * 600
      return { minX: x, minY: y, maxX: x + random() * span, maxY: y + random() * span }
    }
    const boxes = [
      ...Array.from({ length: 400 }, () => boxOf(30)),
      ...Array.from({ length: 5 }, () => boxOf(800)),
      { minX: 10, minY: 10, maxX: 10, maxY: 10 },
    ]
    const grid = boxGrid(boxes)
    for (let q = 0; q < 300; q++) {
      const query = boxOf(q % 3 === 0 ? 0 : 60)
      const meets = boxes.flatMap((box, i) =>
        box.maxX >= query.minX &&
        box.minX <= query.maxX &&
        box.maxY >= query.minY &&
        box.minY <= query.maxY
          ? [i]
          : [],
      )
      const found = grid.query(query)
      expect(found).toEqual([...new Set(found)].sort((a, b) => a - b))
      for (const i of meets) expect(found).toContain(i)
    }
    expect(grid.query({ minX: 10, minY: 10, maxX: 10, maxY: 10 })).toContain(boxes.length - 1)
    expect(grid.query({ minX: 2000, minY: 2000, maxX: 2001, maxY: 2001 })).toEqual([])
    expect(boxGrid([]).query({ minX: 0, minY: 0, maxX: 1, maxY: 1 })).toEqual([])
  })
})
