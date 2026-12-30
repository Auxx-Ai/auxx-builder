import { describe, expect, it } from 'vitest'
import { DrawnPage } from './test-fixtures'
import {
  anchorCoverageMatcher,
  bandOf,
  exactShapeMatcher,
  hitsThrough,
  parseVisualSearchTruth,
  precisionOf,
  recallOf,
  samplePdfEnvName,
  scoreSheet,
  truthOn,
  truthSheets,
  type VisualSearchSamplePage,
} from './visual-search-bench'

/** A door-tag-like symbol: a 4 × 2 mm box with a 1 mm tick on its top, posed at (x, y). */
function tag(page: DrawnPage, x: number, y: number, turn = 0, mirror = false) {
  const pts: [number, number][] = [
    [-2, -1],
    [2, -1],
    [2, 1],
    [-2, 1],
  ]
  const tick: [number, number][] = [
    [1, 1],
    [1.5, 2],
  ]
  const pose = ([px, py]: [number, number]): [number, number] => {
    const mx = mirror ? -px : px
    const c = Math.cos(turn)
    const s = Math.sin(turn)
    return [x + mx * c - py * s, y + mx * s + py * c]
  }
  page.line(pts.map(pose), {}, true)
  page.line(tick.map(pose))
}

const sample = (page: DrawnPage): VisualSearchSamplePage => ({
  pageIndex: 0,
  linework: page.linework(),
  text: { pageIndex: 0, runs: [] },
})

const box = (x: number, y: number, r = 2.6) => ({
  minX: x - r,
  minY: y - r,
  maxX: x + r,
  maxY: y + r,
})

describe('Visual Search measurement (SSR-0)', () => {
  it('reads a truth file and lists sheets and instances by set', () => {
    const truth = parseVisualSearchTruth({
      version: 1,
      checked: 'agent',
      sets: [
        { name: 'a', pdf: '/a.pdf' },
        { name: 'b', pdf: '/b.pdf' },
      ],
      symbols: [
        {
          id: 's',
          name: 'S',
          set: 'a',
          template: { page: 1, boxMm: box(10, 10) },
          sheets: [1, { set: 'b', page: 3 }],
          instances: [
            { page: 1, x: 10, y: 10 },
            { set: 'b', page: 3, x: 5, y: 5 },
          ],
        },
      ],
    })
    const symbol = truth.symbols[0]
    expect(truthSheets(symbol)).toEqual([
      { set: 'a', page: 1 },
      { set: 'b', page: 3 },
    ])
    expect(truthOn(symbol, { set: 'b', page: 3 })).toHaveLength(1)
    expect(samplePdfEnvName('tower1-arch')).toBe('AUXX_GOLDEN_PDF_TOWER1_ARCH')
    expect(() => parseVisualSearchTruth({ version: 2, sets: [], symbols: [] })).toThrow()
  })

  it('pairs hits with instances nearest first and counts bands through', () => {
    const instances = [
      { page: 1, x: 0, y: 0 },
      { page: 1, x: 10, y: 0, where: 'legend' as const },
      { page: 1, x: 20, y: 0 },
    ]
    const hits = [
      { x: 0.3, y: 0, band: 'exact' as const },
      { x: 10, y: 0.2, band: 'strong' as const },
      { x: 40, y: 0, band: 'review' as const },
    ]
    const score = scoreSheet(instances, hits, 1, [{ page: 1, x: 40, y: 0 }])
    expect(score.truePositives).toBe(2)
    expect(score.falsePositives).toBe(1)
    expect(score.falseNegatives).toBe(1)
    expect(score.notCounted).toBe(1)
    expect(score.lookalikeHits).toBe(1)
    expect(precisionOf(score)).toBeCloseTo(2 / 3)
    expect(recallOf(score)).toBeCloseTo(2 / 3)
    expect(hitsThrough(hits, 'strong')).toHaveLength(2)
  })

  it('finds exact copies, turned and mirrored, with the shape-hash baseline', () => {
    const page = new DrawnPage()
    tag(page, 10, 10)
    tag(page, 30, 10, Math.PI / 2)
    tag(page, 50, 10, 0, true)
    page.segment(70, 0, 70, 20) // a wall
    tag(page, 72, 10) // touching the wall: joined into its cluster, missed
    const read = sample(page)
    const template = exactShapeMatcher.template(read, box(10, 10), {})
    expect(template).not.toBeNull()
    const hits = exactShapeMatcher.match(read, template!, {})
    expect(hits.map((h) => Math.round(h.x))).toEqual([10, 30, 50])
  })

  it('scores coverage and bands the prototype hits', () => {
    const page = new DrawnPage()
    tag(page, 10, 10)
    tag(page, 30, 10, 0.7)
    tag(page, 50, 10, 0, true)
    page.segment(70, 0, 70, 20) // a wall crossing the next copy
    tag(page, 70, 10)
    // A variant: an extra stroke inside the box.
    tag(page, 90, 10)
    page.segment(89, 9.5, 91, 9.5)
    const read = sample(page)
    const template = anchorCoverageMatcher.template(read, box(10, 10), {})
    expect(template).not.toBeNull()
    const hits = anchorCoverageMatcher.match(read, template!, {})
    const at = (x: number) => hits.find((h) => Math.abs(h.x - x) < 0.6)
    expect(at(10)?.band).toBe('exact')
    expect(at(30)?.band).toBe('exact')
    expect(at(50)?.mirrored).toBe(true)
    expect(at(70)?.band).toBe('exact')
    expect(at(90)?.band).not.toBe('exact')
    expect(bandOf(0.95, 0.01, {}, 0.3)).toBe('review')
    expect(bandOf(0.95, 0.01, {}, 0.1)).toBe('strong')
  })
})
