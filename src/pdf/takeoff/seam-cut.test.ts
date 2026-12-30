/**
 * The cut at a seam: two sheets of one plan, left of x = 100 and right of it in grid mm. The left
 * page reads grid mm doubled (a 1:2 fit); the right is shifted and at another scale, so a test that
 * passes is not reading one frame for both.
 */
import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../geometry/vec2'
import type { PdfMeasureVertex } from '../model/measurement'
import { paperMeasure } from '../measure/quantities'
import { regionFilledArea } from '../model/region'
import {
  cutSeamCount,
  cutSeamLength,
  cutSeamPath,
  cutSeamRegion,
  recutSeamLength,
  recutSeamPath,
  recutSeamRegion,
  SEAM_CUT,
  type SeamCell,
  type SeamFrame,
  seamOwnerAt,
} from './seam-cut'

const cell = (
  key: string,
  pageId: string,
  minX: number,
  maxX: number,
  toGrid: (p: Point2) => Point2,
  toPage: (p: Point2) => Point2,
): SeamCell => ({
  key,
  documentId: 'd',
  pageId,
  sheetNumber: pageId.toUpperCase(),
  polygon: [
    { x: minX, y: 0 },
    { x: maxX, y: 0 },
    { x: maxX, y: 100 },
    { x: minX, y: 100 },
  ],
  holes: [],
  toGrid,
  toPage,
})

const left = cell(
  'a',
  's1',
  0,
  100,
  (p) => ({ x: p.x * 2, y: p.y * 2 }),
  (p) => ({ x: p.x / 2, y: p.y / 2 }),
)
const right = cell(
  'b',
  's2',
  100,
  200,
  (p) => ({ x: p.x + 100, y: p.y }),
  (p) => ({ x: p.x - 100, y: p.y }),
)
const frame: SeamFrame = { groupId: 'g', activeKey: 'a', cells: [left, right] }

/** A rectangle in the left page's mm (grid / 2). */
const rectangle = (x0: number, y0: number, x1: number, y1: number): PdfMeasureVertex[] => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
]

/** The real size of a piece, each at its own page's ratio. */
const ratio = { s1: 2, s2: 1 }
const areaOf = (piece: { cell: SeamCell; geometry: { loops: PdfMeasureVertex[][] } }) =>
  regionFilledArea(piece.geometry.loops) * ratio[piece.cell.pageId as 's1'] ** 2
const perimeterOf = (piece: { cell: SeamCell; geometry: { loops: PdfMeasureVertex[][] } }) => {
  const measured = paperMeasure({ kind: 'measure-area', geometry: piece.geometry } as never)
  return (measured.perimeterMm ?? 0) * ratio[piece.cell.pageId as 's1']
}

describe('a region across a seam', () => {
  // 80 to 140 by 20 to 60 in grid mm: 60 wide, 40 high.
  const loops = [rectangle(40, 10, 70, 30)]

  it('is one piece per sheet whose areas sum to the shape, on each sheet’s page', () => {
    const pieces = cutSeamRegion({ loops }, left.toGrid, frame)
    expect(pieces.map((piece) => piece.cell.pageId)).toEqual(['s1', 's2'])
    expect(areaOf(pieces[0])).toBeCloseTo(20 * 40, 6)
    expect(areaOf(pieces[1])).toBeCloseTo(40 * 40, 6)
    expect(pieces.reduce((sum, piece) => sum + areaOf(piece), 0)).toBeCloseTo(60 * 40, 6)
    // On the right page: grid x 100 to 140 reads 0 to 40.
    const xs = pieces[1].geometry.loops[0].map((vertex) => vertex.x)
    expect(Math.min(...xs)).toBeCloseTo(0, 6)
    expect(Math.max(...xs)).toBeCloseTo(40, 6)
  })

  it('gives each piece the slope arrow in its own page’s frame', () => {
    const arrow = {
      tail: { x: 45, y: 10 },
      head: { x: 45, y: 30 },
      specify: 'values' as const,
      tailValue: 300,
      headValue: 100,
    }
    const pieces = cutSeamRegion(
      { loops, varyingFieldIds: ['depth'], varyingArrows: { depth: arrow } } as never,
      left.toGrid,
      frame,
    )
    expect(pieces).toHaveLength(2)
    for (const piece of pieces) expect(piece.geometry.varyingFieldIds).toEqual(['depth'])
    // Grid (90, 20) to (90, 60): the left page halves it, the right page moves it 100 back.
    expect(pieces[0].geometry.varyingArrows?.depth.tail).toEqual({ x: 45, y: 10 })
    expect(pieces[1].geometry.varyingArrows?.depth).toMatchObject({
      tail: { x: -10, y: 20 },
      head: { x: -10, y: 60 },
      tailValue: 300,
    })
  })

  it('leaves the cut edge out of the perimeter', () => {
    const pieces = cutSeamRegion({ loops }, left.toGrid, frame)
    expect(perimeterOf(pieces[0]) + perimeterOf(pieces[1])).toBeCloseTo(2 * (60 + 40), 6)
    for (const piece of pieces)
      expect(piece.geometry.loops.flat().filter((vertex) => vertex.seamEdge)).toHaveLength(1)
  })

  it('counts an edge that lies on the seam, being a real edge', () => {
    const pieces = cutSeamRegion({ loops: [rectangle(30, 10, 50, 30)] }, left.toGrid, frame)
    expect(pieces).toHaveLength(1)
    expect(pieces[0].whole).toBe(true)
    expect(perimeterOf(pieces[0])).toBeCloseTo(2 * (40 + 40), 6)
  })

  it('keeps a shape that does not cross whole, arcs and all', () => {
    const bent: PdfMeasureVertex[] = [
      { x: 10, y: 10, bulge: 0.4 },
      { x: 30, y: 10 },
      { x: 30, y: 30 },
    ]
    const pieces = cutSeamRegion({ loops: [bent] }, left.toGrid, frame)
    expect(pieces).toHaveLength(1)
    expect(pieces[0].whole).toBe(true)
    expect(pieces[0].geometry.loops[0]).toEqual(bent)
  })

  it('holds a U across the seam as two loops of one piece on the sheet it crosses twice', () => {
    // A C opening to the left: its body right of the seam, both arms crossing it.
    const arch: PdfMeasureVertex[] = [
      { x: 40, y: 10 },
      { x: 60, y: 10 },
      { x: 60, y: 40 },
      { x: 40, y: 40 },
      { x: 40, y: 35 },
      { x: 55, y: 35 },
      { x: 55, y: 15 },
      { x: 40, y: 15 },
    ]
    const pieces = cutSeamRegion({ loops: [arch] }, left.toGrid, frame)
    expect(pieces).toHaveLength(2)
    const whole = regionFilledArea([arch]) * 4
    expect(pieces.reduce((sum, piece) => sum + areaOf(piece), 0)).toBeCloseTo(whole, 6)
    expect(Math.max(...pieces.map((piece) => piece.geometry.loops.length))).toBe(2)
  })

  it('carries a hole across and edge tags on their edges', () => {
    const tags = { set: ['Edge'] }
    const outer = rectangle(40, 10, 70, 30).map((vertex, index) =>
      index === 2 ? { ...vertex, edgeTags: tags } : vertex,
    )
    const hole = rectangle(60, 15, 65, 25)
    const pieces = cutSeamRegion(
      { loops: [outer, hole], holeFields: [null, { 'hole-type': 'Blockout' }] },
      left.toGrid,
      frame,
    )
    const onRight = pieces[1].geometry
    expect(onRight.loops).toHaveLength(2)
    expect(onRight.holeFields).toEqual([null, { 'hole-type': 'Blockout' }])
    expect(onRight.loops[0].some((vertex) => vertex.edgeTags)).toBe(true)
    expect(pieces[0].geometry.loops[0].some((vertex) => vertex.edgeTags)).toBe(true)
  })

  it('keeps a hole’s values with its hole, and on the notch a cut opens (HF6)', () => {
    const values = { 'hole-type': 'Blockout' }
    const outer = rectangle(40, 10, 70, 30)
    const whole = cutSeamRegion(
      { loops: [outer, rectangle(60, 15, 65, 25)], holeFields: [null, values] },
      left.toGrid,
      frame,
    )
    expect(whole[1].geometry.holeFields).toEqual([null, values])
    // A hole across the seam: each piece's notch holds them beside its share.
    const opened = cutSeamRegion(
      { loops: [outer, rectangle(45, 15, 65, 25)], holeFields: [null, values] },
      left.toGrid,
      frame,
    )
    const notches = opened.flatMap((piece) =>
      piece.geometry.loops.flatMap((loop) => loop.filter((vertex) => vertex.seamHole)),
    )
    expect(notches.length).toBeGreaterThan(0)
    expect(notches.every((vertex) => vertex.seamHole?.fields?.['hole-type'] === 'Blockout')).toBe(
      true,
    )
  })

  it('gives a part beyond every cell to the nearest sheet in the shape', () => {
    // Up to grid y 130, past the plan's top at 100, all on the left.
    const past = rectangle(40, 80 / 2, 70, 130 / 2)
    const pieces = cutSeamRegion({ loops: [past] }, left.toGrid, frame)
    expect(pieces.reduce((sum, piece) => sum + areaOf(piece), 0)).toBeCloseTo(60 * 50, 6)
    // All that lies past the plan is one part, and goes to one sheet: on the left, the first.
    expect(areaOf(pieces[0])).toBeCloseTo(20 * 20 + 60 * 30, 6)
    expect(areaOf(pieces[1])).toBeCloseTo(40 * 20, 6)
    expect(perimeterOf(pieces[0]) + perimeterOf(pieces[1])).toBeCloseTo(2 * (60 + 50), 6)
  })

  it('leaves a sliver past the seam on the sheet the shape is on', () => {
    const justOver = 100.2 / 2
    const pieces = cutSeamRegion({ loops: [rectangle(30, 10, justOver, 30)] }, left.toGrid, frame)
    expect(pieces).toHaveLength(1)
    expect(pieces[0].cell.pageId).toBe('s1')
    expect(pieces[0].whole).toBe(true)
  })

  it('joins reshaped pieces and cuts them again, the area following the reshape', () => {
    const pieces = cutSeamRegion({ loops }, left.toGrid, frame)
    // The right piece's far edge is dragged from grid 140 to 170.
    const reshaped = {
      loops: pieces[1].geometry.loops.map((loop) =>
        loop.map((vertex) => (vertex.x > 30 ? { ...vertex, x: vertex.x + 30 } : vertex)),
      ),
    }
    const recut = recutSeamRegion(
      [
        { geometry: pieces[0].geometry, toGrid: left.toGrid },
        { geometry: reshaped, toGrid: right.toGrid },
      ],
      frame,
    )
    expect(recut).toHaveLength(2)
    expect(recut.reduce((sum, piece) => sum + areaOf(piece), 0)).toBeCloseTo(90 * 40, 3)
    expect(perimeterOf(recut[0]) + perimeterOf(recut[1])).toBeCloseTo(2 * (90 + 40), 3)
  })

  it('heals pieces that meet only to within rounding', () => {
    const pieces = cutSeamRegion({ loops }, left.toGrid, frame)
    const noisy = pieces[1].geometry.loops.map((loop) =>
      loop.map((vertex) => ({ ...vertex, x: vertex.x + 0.002 })),
    )
    const recut = recutSeamRegion(
      [
        { geometry: pieces[0].geometry, toGrid: left.toGrid },
        { geometry: { loops: noisy }, toGrid: right.toGrid },
      ],
      frame,
    )
    expect(recut.map((piece) => piece.cell.pageId)).toEqual(['s1', 's2'])
    for (const piece of recut) expect(piece.geometry.loops).toHaveLength(1)
  })
})

describe('a path across a seam', () => {
  it('splits where it crosses', () => {
    const points = [
      { x: 30, y: 10 },
      { x: 80, y: 10 },
    ]
    const pieces = cutSeamPath({ points }, left.toGrid, frame)
    expect(pieces.map((piece) => piece.cell.pageId)).toEqual(['s1', 's2'])
    expect(pieces[0].geometry.points).toEqual([
      { x: 30, y: 10 },
      { x: 50, y: 10 },
    ])
    expect(pieces[1].geometry.points.map((p) => p.x)).toEqual([0, 60])
  })

  it('splits twice when it crosses twice, the runs in order and the length kept', () => {
    const points = [
      { x: 30, y: 10 },
      { x: 70, y: 10 },
      { x: 70, y: 30 },
      { x: 30, y: 30 },
    ]
    const pieces = cutSeamPath({ points }, left.toGrid, frame)
    expect(pieces.map((piece) => piece.cell.pageId)).toEqual(['s1', 's2', 's1'])
    const real = pieces.reduce((sum, piece) => {
      const { points: run } = piece.geometry
      const paper = run
        .slice(1)
        .reduce((total, p, i) => total + Math.hypot(p.x - run[i].x, p.y - run[i].y), 0)
      return sum + paper * ratio[piece.cell.pageId as 's1']
    }, 0)
    expect(real).toBeCloseTo((40 + 20 + 40) * 2, 6)
  })

  it('keeps each segment’s justification and tags, and none on a run’s last point', () => {
    const points: PdfMeasureVertex[] = [
      { x: 30, y: 10, justification: 'left', edgeTags: { set: ['A'] } },
      { x: 80, y: 10 },
    ]
    const pieces = cutSeamPath({ points }, left.toGrid, frame)
    expect(pieces[0].geometry.points[0].justification).toBe('left')
    expect(pieces[1].geometry.points[0].edgeTags).toEqual({ set: ['A'] })
    for (const piece of pieces) expect(piece.geometry.points.at(-1)?.edgeTags).toBeUndefined()
  })

  it('keeps a path that does not cross whole, arcs and all', () => {
    const points = [
      { x: 10, y: 10, bulge: 0.3 },
      { x: 30, y: 10 },
    ]
    const pieces = cutSeamPath({ points }, left.toGrid, frame)
    expect(pieces).toHaveLength(1)
    expect(pieces[0].geometry.points[0].bulge).toBe(0.3)
  })

  it('gives a run past the plan to the run before it', () => {
    const points = [
      { x: 30, y: 40 },
      { x: 30, y: 70 },
      { x: 70, y: 70 },
      { x: 70, y: 40 },
    ]
    const pieces = cutSeamPath({ points }, left.toGrid, frame)
    expect(pieces.map((piece) => piece.cell.pageId)).toEqual(['s1', 's2'])
  })

  it('joins reshaped pieces in the order they run and cuts them again', () => {
    const points = [
      { x: 30, y: 10 },
      { x: 70, y: 10 },
      { x: 70, y: 30 },
      { x: 30, y: 30 },
    ]
    const pieces = cutSeamPath({ points }, left.toGrid, frame)
    const given = [pieces[2], pieces[0], pieces[1]].map((piece) => ({
      geometry: piece.geometry,
      toGrid: piece.cell.toGrid,
    }))
    const recut = recutSeamPath(given, frame)
    expect(recut.map((piece) => piece.cell.pageId)).toEqual(['s1', 's2', 's1'])
    expect(recut[0].geometry.points[0]).toEqual({ x: 30, y: 10 })
    expect(recut[2].geometry.points.at(-1)).toEqual({ x: 30, y: 30 })
  })

  it('splits a dimension and leaves its string behind', () => {
    const pieces = cutSeamLength(
      { a: { x: 40, y: 10 }, b: { x: 70, y: 10 }, offsetMm: 4, stringId: 'st' },
      left.toGrid,
      frame,
    )
    expect(pieces).toHaveLength(2)
    expect(pieces[0].geometry.b.x).toBeCloseTo(50, 9)
    expect(pieces[0].geometry.offsetMm).toBeCloseTo(4, 9)
    expect(pieces[1].geometry.a.x).toBeCloseTo(0, 9)
    expect(pieces[1].geometry.offsetMm).toBeCloseTo(8, 9)
    expect(pieces[0].geometry.stringId).toBeUndefined()
    expect(pieces[0].geometry).not.toHaveProperty('witnessAMm')
    expect(pieces[1].geometry).not.toHaveProperty('witnessBMm')
  })

  it("keeps each witness start on the piece that holds its end, at that page's scale", () => {
    const pieces = cutSeamLength(
      { a: { x: 40, y: 10 }, b: { x: 70, y: 10 }, offsetMm: 4, witnessAMm: 3, witnessBMm: -2 },
      left.toGrid,
      frame,
    )
    expect(pieces).toHaveLength(2)
    expect(pieces[0].geometry.witnessAMm).toBeCloseTo(3, 9)
    expect(pieces[0].geometry).not.toHaveProperty('witnessBMm')
    expect(pieces[1].geometry.witnessBMm).toBeCloseTo(-4, 9)
    expect(pieces[1].geometry).not.toHaveProperty('witnessAMm')
  })

  it('scales both witness starts on a dimension that was not cut', () => {
    const [whole, ...rest] = cutSeamLength(
      { a: { x: 10, y: 10 }, b: { x: 20, y: 10 }, offsetMm: 4, witnessAMm: 3, witnessBMm: -2 },
      right.toGrid,
      frame,
    )
    expect(rest).toEqual([])
    expect(whole.whole).toBe(true)
    expect(whole.geometry.witnessAMm).toBeCloseTo(3, 9)
    expect(whole.geometry.witnessBMm).toBeCloseTo(-2, 9)
  })

  it('keeps witness starts through a recut, whichever order the pieces come in', () => {
    const pieces = cutSeamLength(
      { a: { x: 40, y: 10 }, b: { x: 70, y: 10 }, offsetMm: 4, witnessAMm: 3, witnessBMm: -2 },
      left.toGrid,
      frame,
    )
    const given = pieces.map((piece) => ({ geometry: piece.geometry, toGrid: piece.cell.toGrid }))
    for (const order of [given, [...given].reverse()]) {
      const recut = recutSeamLength(order, frame)
      expect(recut).toHaveLength(2)
      expect(recut[0].geometry.witnessAMm).toBeCloseTo(3, 9)
      expect(recut[1].geometry.witnessBMm).toBeCloseTo(-4, 9)
      expect(recut[0].geometry).not.toHaveProperty('witnessBMm')
      expect(recut[1].geometry).not.toHaveProperty('witnessAMm')
    }
  })
})

describe('a count across a seam', () => {
  it('puts each point on the one sheet that owns it, with its values', () => {
    const pieces = cutSeamCount(
      {
        points: [
          { x: 10, y: 10 },
          { x: 70, y: 10 },
          { x: 20, y: 20 },
        ],
        marks: ['A', 'B', 'C'],
      },
      left.toGrid,
      frame,
    )
    expect(pieces.map((piece) => piece.geometry.points.length)).toEqual([2, 1])
    expect(pieces[0].geometry.marks).toEqual(['A', 'C'])
    expect(pieces[1].geometry.marks).toEqual(['B'])
    expect(pieces[1].geometry.points[0].x).toBeCloseTo(40, 9)
  })

  it('takes a point exactly on the seam to the same sheet whichever is active', () => {
    const onSeam = { x: 100, y: 50 }
    expect(seamOwnerAt(frame, onSeam)?.key).toBe('a')
    expect(seamOwnerAt({ cells: [left, right] }, onSeam)?.key).toBe('a')
    const fromRight = cutSeamCount({ points: [{ x: 0, y: 50 }] }, right.toGrid, {
      ...frame,
      activeKey: 'b',
    })
    expect(fromRight.map((piece) => piece.cell.key)).toEqual(['a'])
    const fromLeft = cutSeamCount({ points: [{ x: 50, y: 25 }] }, left.toGrid, frame)
    expect(fromLeft.map((piece) => piece.cell.key)).toEqual(['a'])
  })

  it('takes a point in no cell to the nearest', () => {
    const pieces = cutSeamCount({ points: [{ x: 90, y: 150 }] }, right.toGrid, frame)
    expect(pieces[0].cell.key).toBe('b')
    expect(pieces[0].whole).toBe(true)
  })
})

it('reads thin parts by width, not by size', () => {
  expect(SEAM_CUT.minWidthMm).toBeGreaterThan(SEAM_CUT.toleranceMm)
})
