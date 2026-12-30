import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../../../geometry/vec2'
import { DrawnPage } from '../../../drawing/test-fixtures'
import { SNAP_CLASS } from '../../../snap/snap-class'
import {
  edgeLook,
  edgesNear,
  type LineFollowPage,
  sameLook,
  segmentStyleTable,
  walkLine,
} from './line-follow'
import { balconyPage, DEPRESSION, followOf } from './line-follow-fixtures'

const walkFrom = (page: LineFollowPage, point: Point2, direction: Point2) => {
  const near = edgesNear(page, point, 0.5)[0]
  return walkLine(page, { edge: near.edge, point: near.point, direction })
}
const EAST = { x: 1, y: 0 }
const WEST = { x: -1, y: 0 }

describe('the walk on the balcony (pdf-detect-follow.md)', () => {
  const page = followOf(balconyPage().linework())

  it('stops at the column’s face coming along the left line', () => {
    const walk = walkFrom(page, { x: 190, y: 390.5 }, EAST)
    expect(walk.stop).toBe('style')
    expect(walk.points.at(-1)).toEqual({ x: 202.5, y: 390.5 })
  })

  it('crosses the tick, turns at the far corner and stops at the slab edge, a fork', () => {
    const walk = walkFrom(page, { x: 215.2, y: 382.3 }, EAST)
    expect(walk.stop).toBe('fork')
    expect(walk.corners).toBe(1)
    expect(walk.lengthMm).toBeCloseTo(56.1, 1)
    expect(walk.points).toEqual([
      { x: 215.2, y: 382.3 },
      { x: 259.2, y: 382.3 },
      { x: 259.2, y: 370.2 },
    ])
  })

  it('stops at the column going left from the step, where the style changes', () => {
    const walk = walkFrom(page, { x: 220, y: 382.3 }, WEST)
    expect(walk.stop).toBe('style')
    expect(walk.points.at(-1)).toEqual({ x: 215.2, y: 387.6 })
  })

  it('stops at a line passing through whole as at two meeting there', () => {
    const whole = new DrawnPage().segment(0, 10, 0, 0).segment(-50, 0, 50, 0).linework()
    expect(walkFrom(followOf(whole), { x: 0, y: 5 }, { x: 0, y: -1 }).stop).toBe('fork')
  })
})

describe('junctions (DF18)', () => {
  it('counts two copies of one line in one direction once', () => {
    const copies = new DrawnPage()
      .segment(0, 0, 10, 0)
      .segment(10, 0, 10, 10)
      .segment(10, 0, 10, 10)
      .segment(10, 0, 10, 12)
      .linework()
    const walk = walkFrom(followOf(copies), { x: 5, y: 0 }, EAST)
    expect(walk.corners).toBe(1)
    expect(walk.points.at(-1)).toEqual({ x: 10, y: 12 })
  })

  it('turns onto the one way out in its style past others in another', () => {
    const page = new DrawnPage()
      .segment(0, 0, 10, 0, { widthMm: 0.3 })
      .segment(10, 0, 20, 0, { widthMm: 0.7 })
      .segment(10, 0, 10, 10, { widthMm: 0.3 })
      .linework()
    const walk = walkFrom(followOf(page), { x: 5, y: 0 }, EAST)
    expect(walk.points.at(-1)).toEqual({ x: 10, y: 10 })
  })

  it('takes straight on in its style through a fork', () => {
    const page = new DrawnPage()
      .segment(0, 0, 10, 0)
      .segment(10, 0, 20, 0)
      .segment(10, 0, 10, 10)
      .segment(10, 0, 10, -10)
      .linework()
    expect(walkFrom(followOf(page), { x: 5, y: 0 }, EAST).points.at(-1)).toEqual({ x: 20, y: 0 })
  })

  it('leaves no point where straight pieces join (DF16)', () => {
    const page = new DrawnPage()
      .segment(0, 0, 10, 0)
      .segment(10, 0, 20, 0)
      .segment(20, 0, 30, 0)
      .linework()
    const walk = walkFrom(followOf(page), { x: 5, y: 0 }, EAST)
    expect(walk.points).toEqual([
      { x: 5, y: 0 },
      { x: 30, y: 0 },
    ])
    expect(walk.corners).toBe(0)
    expect(walk.stop).toBe('dead-end')
  })

  it('closes a loop', () => {
    const square = new DrawnPage()
      .line(
        [
          [0, 0],
          [10, 0],
          [10, 10],
          [0, 10],
        ],
        {},
        true,
      )
      .linework()
    const walk = walkFrom(followOf(square), { x: 5, y: 0 }, EAST)
    expect(walk.stop).toBe('closed')
    expect(walk.corners).toBe(3)
    expect(walk.lengthMm).toBeCloseTo(40)
    expect(walk.points.at(-1)).toEqual({ x: 5, y: 0 })
  })
})

describe('the style of a line (DF6)', () => {
  const look = (widthMm: number, stroke = '#000000') => ({
    style: { widthMm, stroke, fill: null, dashed: false },
    dashed: false,
  })

  it('takes 10 % or 0.02 mm of width, and one color', () => {
    expect(sameLook(look(0.34), look(0.37))).toBe(true)
    expect(sameLook(look(0.34), look(0.51))).toBe(false)
    expect(sameLook(look(0.05), look(0.065))).toBe(true)
    expect(sameLook(look(0.05), look(0.08))).toBe(false)
    expect(sameLook(look(0.34), look(0.34, '#ff0000'))).toBe(false)
  })

  it('tells dashes from joined lines, whatever `dashed` says', () => {
    const drawn = new DrawnPage()
      .segment(0, 0, 10, 0)
      .segment(12, 0, 22, 0)
      .segment(24, 0, 34, 0)
      .segment(34, 0, 60, 0)
      .linework([[0, 0, 34, 0, [0, 1, 2]]])
    const page = followOf(drawn)
    const dashes = edgesNear(page, { x: 5, y: 0 }, 0.1)[0].edge
    expect(edgeLook(page, dashes).dashed).toBe(true)
    const walk = walkFrom(page, { x: 5, y: 0 }, EAST)
    expect(walk.stop).toBe('style')
    expect(walk.gaps).toBe(0)
    expect(walk.points.at(-1)).toEqual({ x: 34, y: 0 })
  })

  it('reads a joined line of touching pieces as solid', () => {
    const drawn = new DrawnPage()
      .segment(0, 0, 10, 0)
      .segment(10, 0, 20, 0)
      .linework([[0, 0, 20, 0, [0, 1]]])
    const page = followOf(drawn)
    expect(edgeLook(page, edgesNear(page, { x: 5, y: 0 }, 0.1)[0].edge).dashed).toBe(false)
  })

  it('keeps one table per linework', () => {
    const linework = balconyPage().linework()
    expect(segmentStyleTable(linework)).toBe(segmentStyleTable(linework))
  })
})

describe('gaps (DF7)', () => {
  const gapped = (gap: number, style = {}) =>
    new DrawnPage()
      .segment(0, 0, 10, 0)
      .segment(10 + gap, 0, 30, 0, style)
      .linework()

  it('bridges a line carrying straight on in its style', () => {
    const walk = walkFrom(followOf(gapped(2.5)), { x: 5, y: 0 }, EAST)
    expect(walk.gaps).toBe(1)
    expect(walk.points).toEqual([
      { x: 5, y: 0 },
      { x: 30, y: 0 },
    ])
    expect(walk.lengthMm).toBeCloseTo(25)
  })

  it('stops past `gapMm`, in another style, or off the line', () => {
    expect(walkFrom(followOf(gapped(3.5)), { x: 5, y: 0 }, EAST).stop).toBe('dead-end')
    expect(walkFrom(followOf(gapped(2, { widthMm: 0.7 })), { x: 5, y: 0 }, EAST).gaps).toBe(0)
    const beside = new DrawnPage().segment(0, 0, 10, 0).segment(12, 1, 30, 1).linework()
    expect(walkFrom(followOf(beside), { x: 5, y: 0 }, EAST).stop).toBe('dead-end')
  })
})

describe('which lines count (DF9, DF15)', () => {
  it('stops at a curve', () => {
    const page = new DrawnPage()
      .segment(0, 0, 10, 0)
      .arc(10, 5, 5, -90, 90, { recognised: true })
      .linework()
    expect(walkFrom(followOf(page), { x: 5, y: 0 }, EAST).stop).toBe('curve')
  })

  it('leaves out dimensions, and hatch; lines without classes count', () => {
    const page = new DrawnPage()
      .segment(0, 0, 10, 0)
      .segment(10, 0, 20, 0)
      .segment(10, 0, 10, 10)
      .linework()
    const classes = new Uint8Array(3)
    classes[0] = SNAP_CLASS.structure
    classes[1] = SNAP_CLASS.dimension
    classes[2] = SNAP_CLASS.line
    expect(walkFrom(followOf(page, classes), { x: 5, y: 0 }, EAST).points.at(-1)).toEqual({
      x: 10,
      y: 10,
    })
    expect(walkFrom(followOf(page), { x: 5, y: 0 }, EAST).points.at(-1)).toEqual({ x: 20, y: 0 })
    const hatched = new DrawnPage().hatch(0, 0, 10, 3, 1).linework()
    expect(edgesNear(followOf(hatched), { x: 5, y: 5 }, 1)).toEqual([])
  })

  it('takes a stroke before the fill repeating it', () => {
    const page = followOf(balconyPage().linework())
    const near = edgesNear(page, { x: 202.5, y: 392 }, 0.1)
    expect(near).toHaveLength(2)
    expect(edgeLook(page, near[0].edge).style?.widthMm).toBe(0.51)
    expect(edgeLook(page, near[1].edge).style?.stroke).toBeNull()
  })

  it('reads the depression line’s weight', () => {
    const page = followOf(balconyPage().linework())
    const near = edgesNear(page, { x: 190, y: 390.5 }, 0.1)[0]
    expect(edgeLook(page, near.edge).style?.widthMm).toBe(DEPRESSION.widthMm)
  })
})
