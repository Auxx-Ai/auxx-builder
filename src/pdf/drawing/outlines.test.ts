import { describe, expect, it } from 'vitest'
import { pageGeometry } from './geometry'
import { DrawnPage } from './test-fixtures'

/*
 * A slab edge and shaft boxes drawn as on S2.09 of the TOWER1 set, from pieces of different widths
 * (wall faces 1.44 pt, box sides 0.96 pt, X 0.48 pt) and a poché wall's fill, so no single path
 * closes.
 */
const PT = 25.4 / 72
const WALL = { widthMm: 1.44 * PT }
const BOX = { widthMm: 0.96 * PT }
const X = { widthMm: 0.48 * PT }
const THIN = { widthMm: 0.36 * PT }

function slabWithShafts() {
  const page = new DrawnPage()
  // The slab edge: four sides drawn as five pieces of two widths; the south side in two pieces.
  page.segment(20, 20, 100, 20, BOX)
  page.segment(100, 20, 160, 20, WALL)
  page.segment(160, 20, 160, 120, BOX)
  page.segment(160, 120, 20, 120, WALL)
  page.segment(20, 120, 20, 20, BOX)
  // Tendons ending on the edge (T-junctions), a gridline running through it, a leader from the
  // edge to a tag box outside: none of them is an outline of its own.
  page.line(
    [
      [20, 60],
      [90, 70],
      [160, 60],
    ],
    THIN,
  )
  page.segment(70, 5, 70, 135, { widthMm: 0.18 * PT, dashed: true })
  page.segment(160, 100, 175, 100, THIN)
  page.line(
    [
      [175, 95],
      [195, 95],
      [195, 105],
      [175, 105],
    ],
    THIN,
    true,
  )
  // A poché wall (filled) whose east face is a side of the first shaft.
  page.fill(
    [
      [
        [40, 40],
        [50, 40],
        [50, 80],
        [40, 80],
      ],
    ],
    '#c0c0c0',
  )
  // Shaft 1: west side the wall's face, other sides box lines in pieces, the X thin.
  page.segment(50, 40, 70, 40, BOX)
  page.segment(70, 40, 70, 80, BOX)
  page.segment(70, 80, 50, 80, WALL)
  page.segment(50, 40, 70, 80, X)
  page.segment(50, 80, 70, 40, X)
  // Shaft 2: a box whose X is drawn in dashes joined into lines (see `linework`).
  page.line(
    [
      [100, 40],
      [130, 40],
      [130, 60],
      [100, 60],
    ],
    BOX,
    true,
  )
  // A box with a single diagonal: no opening.
  page.line(
    [
      [100, 80],
      [120, 80],
      [120, 100],
      [100, 100],
    ],
    BOX,
    true,
  )
  page.segment(100, 80, 120, 100, X)
  // A grid bubble: a circle is no outline.
  page.circle(70, 140, 4)
  return page
}

describe('openings and outlines across styles (IL-47)', () => {
  it('reports X-crossed rectangles as openings whatever their sides are drawn with', () => {
    const page = slabWithShafts()
    // Shaft 2's X in four dashes, two joined lines: segments are counted from the end of the page.
    const plain = page.linework()
    const n = plain.segmentCount
    page.segment(100, 40, 107, 44.67, X)
    page.segment(108.5, 45.67, 130, 60, X)
    page.segment(100, 60, 107, 55.33, X)
    page.segment(108.5, 54.33, 130, 40, X)
    const linework = page.linework([
      [100, 40, 130, 60, [n, n + 1]],
      [100, 60, 130, 40, [n + 2, n + 3]],
    ])
    const geometry = pageGeometry({ linework, group: 'style' })
    expect(geometry.openings).toHaveLength(2)
    const sizes = geometry.openings.map((o) => [
      Math.round(o.rectangle!.widthMm),
      Math.round(o.rectangle!.lengthMm),
    ])
    expect(sizes).toEqual([
      [20, 40],
      [20, 30],
    ])
    expect(geometry.openings[0].box).toEqual({ minX: 50, minY: 40, maxX: 70, maxY: 80 })
  })

  it('closes the slab edge across widths, past tendons, gridlines and tag leaders', () => {
    const geometry = pageGeometry({ linework: slabWithShafts().linework(), group: 'style' })
    const slab = geometry.outlines.find((o) => o.box.minX === 20 && o.box.maxX === 160)
    expect(slab).toBeDefined()
    expect(slab!.points).toHaveLength(4)
    expect(slab!.areaMm2).toBeCloseTo(140 * 100)
    expect(slab!.rectangle).toMatchObject({ widthMm: 100, lengthMm: 140 })
    // The shaft boxes are openings, not outlines again; the bubble is no outline; the tag box (one
    // path) is the one single-path outline.
    for (const o of geometry.outlines) {
      expect(o.box.minX === 50 && o.box.maxX === 70).toBe(false)
      expect(o.box.minX === 66 && o.box.maxX === 74).toBe(false)
    }
    expect(geometry.outlines.some((o) => o.box.minX === 175 && o.box.maxX === 195)).toBe(true)
  })

  it('comes with fills when asked for fills only', () => {
    const geometry = pageGeometry({ linework: slabWithShafts().linework(), group: 'fill' })
    expect(geometry.outlines).toEqual([])
    expect(geometry.lineStyles).toEqual([])
    expect(geometry.openings).toHaveLength(1)
    expect(geometry.fills[0].count).toBe(1)
  })
})
