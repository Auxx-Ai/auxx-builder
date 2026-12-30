import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../geometry/vec2'
import { pageGeometry } from './geometry'
import { readSlabOutline } from './slab-outline'
import { DrawnPage } from './test-fixtures'

/*
 * The slab edge as one closed loop, on cases modelled on the TOWER1 set: B4 to B6's slanted west
 * wall (a wedge outside it closed by thin lines came back as the bounding box), basement levels
 * with wall-enclosed boxes outside the perimeter, B7's loop closed with a diagonal across an
 * opening, and L46 and above where the slab edge is not drawn as a closed loop.
 */
const PT = 25.4 / 72
const HEAVY = { widthMm: 1.44 * PT }
const THIN = { widthMm: 0.36 * PT }
const POCHE = '#808080'

/** The ring of a convex outline (counterclockwise) `t` thick inward, as one filled path. */
function wallRing(page: DrawnPage, outer: [number, number][], t: number) {
  const n = outer.length
  const lines = outer.map((p, i) => {
    const q = outer[(i + 1) % n]
    const len = Math.hypot(q[0] - p[0], q[1] - p[1])
    const nx = -(q[1] - p[1]) / len
    const ny = (q[0] - p[0]) / len
    return { p: [p[0] + nx * t, p[1] + ny * t], d: [q[0] - p[0], q[1] - p[1]] }
  })
  const inner: [number, number][] = lines.map((line, i) => {
    const prev = lines[(i - 1 + n) % n]
    // prev.p + s * prev.d = line.p + u * line.d
    const den = prev.d[0] * line.d[1] - prev.d[1] * line.d[0]
    const s = ((line.p[0] - prev.p[0]) * line.d[1] - (line.p[1] - prev.p[1]) * line.d[0]) / den
    return [prev.p[0] + s * prev.d[0], prev.p[1] + s * prev.d[1]]
  })
  page.fill([outer, [...inner].reverse()], POCHE)
}

const rect = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
]

const near = (points: readonly Point2[], x: number, y: number, tol = 0.35) =>
  points.some((p) => Math.hypot(p.x - x, p.y - y) <= tol)

describe('readSlabOutline (IL-83)', () => {
  it('follows a slanted poché wall and leaves the wedge and a dimension box outside it', () => {
    const page = new DrawnPage()
    const outer: [number, number][] = [
      [30, 20],
      [160, 20],
      [160, 120],
      [10, 120],
    ]
    wallRing(page, outer, 3)
    // The wedge beyond the slanted wall, closed by thin lines (the old bounding-box loop).
    page.segment(10, 20, 30, 20, THIN)
    page.segment(10, 20, 10, 120, THIN)
    // A dimension string under the south wall with its extension lines: a thin box.
    page.segment(30, 10, 160, 10, THIN)
    page.segment(30, 10, 30, 20, THIN)
    page.segment(160, 10, 160, 20, THIN)
    // Inside: columns, a tendon from wall to wall, an X'd shaft.
    page.fill([rect(60, 60, 63, 63)], POCHE)
    page.fill([rect(110, 60, 113, 63)], POCHE)
    page.line(
      [
        [27, 40],
        [90, 50],
        [157, 40],
      ],
      THIN,
    )
    page.line(rect(120, 90, 140, 110), HEAVY, true)
    page.segment(120, 90, 140, 110, THIN)
    page.segment(120, 110, 140, 90, THIN)

    const result = readSlabOutline({ linework: page.linework() })
    expect(result.main).not.toBeNull()
    const main = result.main!
    expect(main.outline).toHaveLength(4)
    for (const [x, y] of outer) expect(near(main.outline, x, y)).toBe(true)
    // Not the bounding box: no corner on the wedge's vertical line at the bottom.
    expect(near(main.outline, 10, 20, 2)).toBe(false)
    expect(main.areaMm2).toBeCloseTo(14_000, -2)
    expect(main).toMatchObject({ closed: true, level: 'high', lineWidthMm: null })
    expect(main.pocheShare).toBeGreaterThan(0.9)
    const areas = result.leftOut.map((part) => Math.round(part.areaMm2 / 100) * 100)
    expect(areas).toEqual(expect.arrayContaining([1300, 1000]))
    expect(result.leftOut.every((part) => part.kind === 'enclosure')).toBe(true)
  })

  it('leaves a wall-enclosed box outside the perimeter out of the loop', () => {
    const page = new DrawnPage()
    wallRing(page, rect(20, 20, 160, 120), 3)
    // A walled box against the north wall, outside (walls as thick as the perimeter's).
    page.fill([rect(60, 120, 63, 140)], POCHE)
    page.fill([rect(97, 120, 100, 140)], POCHE)
    page.fill([rect(60, 137, 100, 140)], POCHE)
    const result = readSlabOutline({ linework: page.linework() })
    const main = result.main!
    expect(main.box.maxY).toBeCloseTo(120, 0)
    expect(main.outline).toHaveLength(4)
    expect(main.areaMm2).toBeCloseTo(14_000, -2)
    expect(main.closed).toBe(true)
    expect(result.leftOut).toEqual([
      expect.objectContaining({ kind: 'enclosure', areaMm2: expect.closeTo(800, -2) }),
    ])
  })

  it('never closes across an opening with its diagonal', () => {
    const page = new DrawnPage()
    // The slab edge in heavy lines, broken where an opening at the edge has no outer side.
    page.segment(20, 20, 70, 20, HEAVY)
    page.segment(90, 20, 160, 20, HEAVY)
    page.line(
      [
        [160, 20],
        [160, 120],
        [20, 120],
        [20, 20],
      ],
      HEAVY,
    )
    page.line(
      [
        [70, 20],
        [70, 35],
        [90, 35],
        [90, 20],
      ],
      HEAVY,
    )
    page.segment(70, 20, 90, 35, THIN)
    page.segment(90, 20, 70, 35, THIN)
    const linework = page.linework()
    const result = readSlabOutline({ linework })
    const main = result.main!
    expect(main.outline).toHaveLength(8)
    expect(main.areaMm2).toBeCloseTo(14_000 - 300, -2)
    expect(near(main.outline, 70, 35)).toBe(true)
    // The outlines of get_page_geometry leave the X out too: the largest loop is notched.
    const geometry = pageGeometry({ linework, group: 'style' })
    expect(geometry.outlines[0].areaMm2).toBeCloseTo(13_700, 0)
  })

  it('cuts an X’d opening at the edge out of the loop as a notch', () => {
    const page = new DrawnPage()
    page.line(rect(20, 20, 160, 120), HEAVY, true)
    page.line(
      [
        [70, 20],
        [70, 35],
        [90, 35],
        [90, 20],
      ],
      HEAVY,
    )
    page.segment(70, 20, 90, 35, THIN)
    page.segment(90, 20, 70, 35, THIN)
    const result = readSlabOutline({ linework: page.linework() })
    const main = result.main!
    expect(main.areaMm2).toBeCloseTo(13_700, -2)
    expect(near(main.outline, 80, 35, 10.5)).toBe(true)
    expect(result.leftOut).toEqual([expect.objectContaining({ kind: 'opening' })])
  })

  it('says the edge does not close rather than taking a small box for the slab', () => {
    const page = new DrawnPage()
    page.segment(20, 20, 60, 20, HEAVY)
    page.segment(120, 20, 160, 20, HEAVY)
    page.segment(160, 20, 160, 60, HEAVY)
    page.segment(160, 120, 20, 120, HEAVY)
    page.segment(20, 120, 20, 90, HEAVY)
    // The core: a small closed box (the 425 sf rectangle).
    page.line(rect(80, 60, 100, 75), HEAVY, true)
    const result = readSlabOutline({ linework: page.linework() })
    expect(result.main).toBeNull()
    expect(result.closed).toBe(false)
    expect(result.notes[0]).toMatch(/does not close/)
  })

  it('bridges a door gap in the walls, with a lower confidence', () => {
    const page = new DrawnPage()
    // Walls as four fills with a 1.5 mm gap in the south wall (no lines).
    page.fill([rect(20, 20, 80, 23)], POCHE)
    page.fill([rect(81.5, 20, 160, 23)], POCHE)
    page.fill([rect(157, 20, 160, 120)], POCHE)
    page.fill([rect(20, 117, 160, 120)], POCHE)
    page.fill([rect(20, 20, 23, 120)], POCHE)
    const result = readSlabOutline({ linework: page.linework() })
    const main = result.main!
    expect(main.closed).toBe(false)
    expect(main.bridgedGapMm).toBeGreaterThan(0)
    expect(main.areaMm2).toBeCloseTo(14_000, -2)
    expect(main.confidence).toBeLessThan(0.9)
  })
  it('takes the exterior over a heavy small core that closes first, by confidence', () => {
    const page = new DrawnPage()
    // The exterior in thin lines, a heavy box beside it (a core drawn apart) closing first.
    page.line(rect(40, 40, 100, 100), THIN, true)
    page.line(rect(110, 50, 155, 92), HEAVY, true)
    // Grid lines far off widen the drawing's extent, so the box is a small loop.
    page.segment(10, 4, 150, 4, THIN)
    page.segment(10, 4, 10, 100, THIN)
    const result = readSlabOutline({ linework: page.linework() })
    const main = result.main!
    expect(main.areaMm2).toBeCloseTo(3600, -2)
    expect(main.lineWidthMm).toBeCloseTo(THIN.widthMm, 2)
    expect(result.candidates[0]).toBe(main)
    expect(result.candidates.some((loop) => Math.abs(loop.areaMm2 - 1890) < 150)).toBe(true)
    expect(main.confidence).toBeGreaterThanOrEqual(
      Math.max(...result.candidates.map((loop) => loop.confidence)),
    )
    expect(result.ambiguous).toBe(false)
  })

  it('marks a low-confidence loop ambiguous', () => {
    const page = new DrawnPage()
    page.line(rect(50, 50, 95, 92), HEAVY, true)
    page.segment(0, 0, 140, 0, THIN)
    page.segment(0, 0, 0, 100, THIN)
    const result = readSlabOutline({ linework: page.linework() })
    expect(result.main?.level).toBe('low')
    expect(result.ambiguous).toBe(true)
    expect(result.notes.join(' ')).toMatch(/confidence is low/)
  })

  it('leaves a schedule and the title block out of the drawing’s extent (RY13)', () => {
    const page = new DrawnPage()
    page.line(rect(20, 20, 80, 80), HEAVY, true)
    // A ruled schedule beside the plan: four rows, three columns, thin rules.
    const table = { minX: 120, minY: 20, maxX: 200, maxY: 100 }
    for (let y = 20; y <= 100; y += 20) page.segment(120, y, 200, y, THIN)
    for (const x of [120, 150, 175, 200]) page.segment(x, 20, x, 100, THIN)
    const linework = page.linework()
    const before = readSlabOutline({ linework })
    expect(before.main!.areaMm2).toBeCloseTo(3600, -2)
    expect(before.main!.extentShare).toBeLessThan(0.3)
    expect(before.notes.join(' ')).toMatch(/small against the drawing/)

    const after = readSlabOutline({ linework, excludeMm: [table] })
    expect(after.main!.areaMm2).toBeCloseTo(3600, -2)
    expect(after.extent!.maxX).toBeCloseTo(80, 0)
    expect(after.main!.extentShare).toBeGreaterThan(0.9)
    expect(after.main!.confidence).toBeGreaterThan(before.main!.confidence)
    expect(after.notes.join(' ')).not.toMatch(/small against the drawing/)
    // The schedule's cells are no candidate any more.
    expect(after.candidates.every((loop) => loop.box.maxX <= 81)).toBe(true)
  })
})
