import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../../../geometry/vec2'
import { DrawnPage } from '../../../drawing/test-fixtures'
import type { DetectFollowOption } from './detect-follow-option'
import { edgeJunctions, edgesNear, type LineFollowPage, walkLine } from './line-follow'
import {
  beamPage,
  followOf,
  shortRisePage,
  wallFacePage,
  wallPairPage,
} from './line-follow-fixtures'
import { lineHelper, lookAheadPast } from './line-look-ahead'

const EAST = { x: 1, y: 0 }
const NORTH = { x: 0, y: 1 }

const round = (points: readonly Point2[]) =>
  points.map((p) => ({ x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000 }))

const startOf = (page: LineFollowPage, point: Point2, direction: Point2) => {
  const near = edgesNear(page, point, 0.5)[0]
  return { edge: near.edge, point: near.point, direction }
}

/** One Tab's line (DF29) from `point` along `direction`. */
const tab = (page: LineFollowPage, point: Point2, direction: Point2) =>
  walkLine(page, startOf(page, point, direction), { oneLine: true })

const pages = (drawn: () => DrawnPage) => (option?: DetectFollowOption) =>
  followOf(drawn().linework(), null, option)

describe('junctions partway along an edge (pdf-detect-options.md, DO6)', () => {
  it('labels a crossing, a T into one side and a column’s side, in order along the edge', () => {
    const wall = followOf(wallFacePage().linework())
    const face = edgesNear(wall, { x: 5, y: 0 }, 0.1)[0].edge
    const found = edgeJunctions(wall, face)
    const crossing = found.find((j) => j.kind === 'crossing')
    expect(crossing?.t).toBeCloseTo(10)
    expect(crossing?.side).toBe(0)
    const tees = found.filter((j) => j.kind === 'tee' && Math.abs(j.t - 20) < 1e-9)
    expect(tees.map((j) => j.side)).toEqual([1, 1])
    expect(tees.some((j) => j.filled)).toBe(true)
    expect(found.map((j) => j.t)).toEqual([...found.map((j) => j.t)].sort((a, b) => a - b))
    expect(edgeJunctions(wall, face)).toBe(found)

    const beam = followOf(beamPage().linework())
    const line = edgesNear(beam, { x: 2, y: 0 }, 0.1)[0].edge
    const column = edgeJunctions(beam, line).filter((j) => j.t > 19 && j.t < 25)
    expect(column.length).toBeGreaterThan(0)
    expect(column.every((j) => j.shape >= 0 && j.side === -1)).toBe(true)
  })
})

describe('Follow line is the walk as before (DO8)', () => {
  it('runs past every junction to the stroke’s end', () => {
    const wall = pages(wallFacePage)
    for (const page of [wall(), wall('line')])
      expect(round(tab(page, { x: 5, y: 0 }, EAST).points)).toEqual([
        { x: 5, y: 0 },
        { x: 40, y: 0 },
      ])
    const rise = tab(pages(shortRisePage)('line'), { x: 0, y: 1 }, NORTH)
    expect(rise.stop).toBe('style')
    expect(round(rise.points).at(-1)).toEqual({ x: 0, y: 12 })
    const beam = tab(pages(beamPage)('line'), { x: 2, y: 0 }, EAST)
    expect(beam.stop).toBe('style')
    expect(round(beam.points).at(-1)).toEqual({ x: 80, y: 0 })
  })
})

describe('Outline (DO1, DO5)', () => {
  it('turns up the inner wall where the poché does, past the dashed hidden line', () => {
    const page = pages(wallFacePage)('outline')
    const one = tab(page, { x: 5, y: 0 }, EAST)
    expect(one.stop).toBe('corner')
    expect(round(one.points)).toEqual([
      { x: 5, y: 0 },
      { x: 20, y: 0 },
    ])
    // The next Tab's line goes on up the inner wall, the walk's own way.
    const past = lookAheadPast(page, {
      points: one.points,
      last: { edge: one.edges[0], direction: EAST },
    })
    expect(past?.choice?.forced).toBe(true)
    expect(round(past?.points ?? [])).toEqual([
      { x: 20, y: 0 },
      { x: 20, y: 20 },
    ])
  })

  it('goes round the poché and closes on its start', () => {
    const page = pages(wallFacePage)('outline')
    const walk = walkLine(page, startOf(page, { x: 5, y: 0 }, EAST))
    expect(walk.stop).toBe('closed')
    expect(round(walk.points)).toEqual([
      { x: 5, y: 0 },
      { x: 20, y: 0 },
      { x: 20, y: 20 },
      { x: 23, y: 20 },
      { x: 23, y: 0 },
      { x: 40, y: 0 },
      { x: 40, y: -3 },
      { x: 0, y: -3 },
      { x: 0, y: 0 },
      { x: 5, y: 0 },
    ])
  })

  it('turns onto the face meeting the short rise from the side, to follow the slab', () => {
    const rise = tab(pages(shortRisePage)('outline'), { x: 0, y: 1 }, NORTH)
    expect(rise.stop).toBe('corner')
    expect(round(rise.points)).toEqual([
      { x: 0, y: 1 },
      { x: 0, y: 5 },
    ])
  })

  it('reads a hatched slab as a filled one, the hatch shown or not', () => {
    const hatched = () => {
      let page = new DrawnPage()
        .segment(0, 0, 0, 12, { widthMm: 0.5 })
        .segment(0, 5, 15, 5, { widthMm: 0.5 })
        .hatch(1, 0, 5, 10, 1)
      for (let k = 0; k < 5; k++) page = page.hatch(0, k, 5 - k, 1, 1)
      return page
    }
    expect(round(tab(pages(hatched)('line'), { x: 0, y: 1 }, NORTH).points).at(-1)).toEqual({
      x: 0,
      y: 12,
    })
    expect(round(tab(pages(hatched)('outline'), { x: 0, y: 1 }, NORTH).points)).toEqual([
      { x: 0, y: 1 },
      { x: 0, y: 5 },
    ])
  })

  it('keeps to the outer face of a wall drawn as two lines, with no fill (DO11)', () => {
    const pair = pages(wallPairPage)
    expect(walkLine(pair('line'), startOf(pair('line'), { x: 5, y: 0 }, EAST)).stop).toBe('fork')
    const outer = walkLine(pair('outline'), startOf(pair('outline'), { x: 5, y: 0 }, EAST))
    expect(round(outer.points)).toEqual([
      { x: 5, y: 0 },
      { x: 40, y: 0 },
      { x: 40, y: 20 },
    ])
    // From the other line of the pair, the face away from it is the other way.
    const inner = walkLine(pair('outline'), startOf(pair('outline'), { x: 5, y: -3 }, EAST))
    expect(round(inner.points)).toEqual([
      { x: 5, y: -3 },
      { x: 40, y: -3 },
      { x: 40, y: -20 },
    ])
  })

  it('follows the line as before with no fill, hatch or pair beside it', () => {
    const page = pages(beamPage)('outline')
    expect(round(tab(page, { x: 2, y: 0 }, EAST).points).at(-1)).toEqual({ x: 80, y: 0 })
  })
})

describe('Between shapes (DO5, DO10)', () => {
  it('stops at the first column’s face past the grid line, the next Tab taking the next bay', () => {
    const page = pages(beamPage)('shapes')
    const first = tab(page, { x: 2, y: 0 }, EAST)
    expect(first.stop).toBe('shape')
    expect(round(first.points)).toEqual([
      { x: 2, y: 0 },
      { x: 20, y: 0 },
    ])
    expect(first.lengthMm).toBeCloseTo(18)
    const next = lookAheadPast(page, {
      points: first.points,
      last: { edge: first.edges[0], direction: EAST },
    })
    expect(next?.choice?.forced).toBe(true)
    expect(round(next?.points ?? [])).toEqual([
      { x: 20, y: 0 },
      { x: 50, y: 0 },
    ])
    // Past the dashed line to the third column, where the line ends.
    const third = lookAheadPast(page, { points: next!.points, last: next!.last })
    expect(round(third?.points ?? [])).toEqual([
      { x: 50, y: 0 },
      { x: 80, y: 0 },
    ])
  })

  it('stops at a wall pair meeting the line, and goes on past its other line', () => {
    const page = pages(wallFacePage)('shapes')
    const wall = tab(page, { x: 5, y: 0 }, EAST)
    expect(wall.stop).toBe('shape')
    expect(round(wall.points).at(-1)).toEqual({ x: 20, y: 0 })
    const on = lookAheadPast(page, {
      points: wall.points,
      last: { edge: wall.edges[0], direction: EAST },
    })
    expect(round(on?.points ?? [])).toEqual([
      { x: 20, y: 0 },
      { x: 40, y: 0 },
    ])
  })
})

describe('Every junction (DO5)', () => {
  it('stops at the first line meeting or crossing it, in any look', () => {
    const wall = tab(pages(wallFacePage)('junction'), { x: 5, y: 0 }, EAST)
    expect(wall.stop).toBe('junction')
    expect(round(wall.points).at(-1)).toEqual({ x: 10, y: 0 })
    const rise = tab(pages(shortRisePage)('junction'), { x: 0, y: 1 }, NORTH)
    expect(round(rise.points).at(-1)).toEqual({ x: 0, y: 5 })
    const beam = tab(pages(beamPage)('junction'), { x: 2, y: 0 }, EAST)
    expect(round(beam.points).at(-1)).toEqual({ x: 10, y: 0 })
  })

  it('stops where a line meets the way on at the edge’s end, and starts past one', () => {
    const tee = () =>
      new DrawnPage().segment(0, 0, 10, 0).segment(10, 0, 20, 0).segment(10, 0, 10, 10)
    expect(round(tab(pages(tee)('line'), { x: 5, y: 0 }, EAST).points).at(-1)).toEqual({
      x: 20,
      y: 0,
    })
    const at = tab(pages(tee)('junction'), { x: 5, y: 0 }, EAST)
    expect(at.stop).toBe('junction')
    expect(round(at.points).at(-1)).toEqual({ x: 10, y: 0 })
    // From past the hidden line, the next junction is the inner wall.
    const wall = tab(pages(wallFacePage)('junction'), { x: 12, y: 0 }, EAST)
    expect(round(wall.points).at(-1)).toEqual({ x: 20, y: 0 })
  })
})

describe('the helper’s cache keys by option (DO5)', () => {
  it('shows each option’s own line on one page, and each stretch between junctions its own', () => {
    const line = followOf(beamPage().linework())
    const edge = edgesNear(line, { x: 2, y: 0 }, 0.1)[0].edge
    const shapes: LineFollowPage = { ...line, option: 'shapes' }
    const junction: LineFollowPage = { ...line, option: 'junction' }
    const from = (page: LineFollowPage, x: number) =>
      lineHelper(page, { edge, point: { x, y: 0 }, direction: EAST })?.points.at(-1)
    expect(from(line, 2)).toEqual({ x: 80, y: 0 })
    expect(from(shapes, 2)).toEqual({ x: 20, y: 0 })
    expect(from(junction, 2)).toEqual({ x: 10, y: 0 })
    expect(from(junction, 12)).toEqual({ x: 20, y: 0 })
    expect(from(line, 12)).toEqual({ x: 80, y: 0 })
    expect(from(shapes, 30)).toEqual({ x: 50, y: 0 })
  })
})
