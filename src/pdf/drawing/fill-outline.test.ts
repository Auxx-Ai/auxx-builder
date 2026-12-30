/**
 * Fill area's outlines (Finish steps 3 and 4): traced faces moved onto the drawing's lines, and
 * Measure to on double-line walls, poché, a wall with no far line, a T-junction, a door chord kept,
 * and holes; Measure to finds the walls the wall outputs find. Synthetic rooms at 1:100 (ratio
 * 100): walls 2 mm on paper (200 mm real).
 */
import { describe, expect, it } from 'vitest'
import type { Point2 } from '../../geometry/vec2'
import {
  type FillOutlineSegment,
  measureToNote,
  measureToOffset,
  refineOutline,
} from './fill-outline'
import { RegionRaster, ringArea } from './region-raster'
import { PageEdges, regionPage } from './regions'
import { DrawnPage } from './test-fixtures'

const CELL = 0.35
const ratioAt = () => 100

type Pt = [number, number]
const rect = (x0: number, y0: number, x1: number, y1: number): Pt[] => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
]

/** The face holding `seed`, flooded and traced from cells as the face map does. */
function traced(edges: PageEdges, seed: Point2, extra: FillOutlineSegment[] = []): Point2[] {
  const raster = new RegionRaster({ minX: -10, minY: -10, maxX: 60, maxY: 45 }, CELL)
  edges.draw(raster, { dashed: false })
  for (const chord of extra) raster.segment(chord.a, chord.b, 4)
  const flood = raster.flood(raster.at(seed))
  if (!flood) throw new Error('no face')
  return raster.outline(flood.mask, 0.5)
}

const edgesOf = (drawn: DrawnPage) => new PageEdges(drawn.linework(), new Set())

/** The ring's box, rounded to 1e-6. */
function box(ring: readonly Point2[]) {
  const r = (v: number) => Math.round(v * 1e6) / 1e6
  return {
    minX: r(Math.min(...ring.map((p) => p.x))),
    minY: r(Math.min(...ring.map((p) => p.y))),
    maxX: r(Math.max(...ring.map((p) => p.x))),
    maxY: r(Math.max(...ring.map((p) => p.y))),
  }
}

/** A room 0..40 × 0..30 inside walls 2 thick, as double lines. */
function doubleLineRoom(rightWall = true) {
  const drawn = new DrawnPage()
  if (rightWall) drawn.line(rect(0, 0, 40, 30), {}, true).line(rect(-2, -2, 42, 32), {}, true)
  else {
    // The right side is one line: no far side.
    drawn.line(rect(0, 0, 40, 30), {}, true)
    drawn.line([
      [42, -2],
      [-2, -2],
      [-2, 32],
      [42, 32],
    ])
  }
  return edgesOf(drawn)
}

describe('refineOutline', () => {
  it('moves a traced room onto its wall faces', () => {
    const edges = doubleLineRoom()
    const ring = traced(edges, { x: 20, y: 15 })
    // The trace lies inside the faces, off by up to a cell.
    expect(box(ring).minX).toBeGreaterThan(0)
    const { rings, traced: kept } = refineOutline([ring], { edges, cellMm: CELL })
    expect(kept).toEqual([false])
    expect(rings[0]).toHaveLength(4)
    expect(box(rings[0])).toEqual({ minX: 0, minY: 0, maxX: 40, maxY: 30 })
  })

  it('straightens the steps of the cells along a slanted wall onto its line', () => {
    const edges = edgesOf(
      new DrawnPage().line(
        [
          [0, 0],
          [40, 0],
          [40, 30],
          [0, 10],
        ],
        {},
        true,
      ),
    )
    const { rings, traced: kept } = refineOutline([traced(edges, { x: 20, y: 8 })], {
      edges,
      cellMm: CELL,
    })
    expect(kept).toEqual([false])
    const corners = rings[0].map((p) => [Math.round(p.x * 1e6) / 1e6, Math.round(p.y * 1e6) / 1e6])
    expect(corners).toHaveLength(4)
    expect(corners).toEqual(
      expect.arrayContaining([
        [0, 0],
        [40, 0],
        [40, 30],
        [0, 10],
      ]),
    )
  })

  it('puts the corners of a room at a T-junction on the crossings', () => {
    const drawn = new DrawnPage()
      .line(rect(0, 0, 42, 30), {}, true)
      .line(rect(-2, -2, 44, 32), {}, true)
      // A partition 20..22 between two rooms, its faces meeting the outer walls' inner faces.
      .segment(20, 0, 20, 30)
      .segment(22, 0, 22, 30)
    const edges = edgesOf(drawn)
    const { rings } = refineOutline([traced(edges, { x: 10, y: 15 })], { edges, cellMm: CELL })
    expect(box(rings[0])).toEqual({ minX: 0, minY: 0, maxX: 20, maxY: 30 })
    const corners = rings[0].map((p) => [Math.round(p.x * 1e6) / 1e6, Math.round(p.y * 1e6) / 1e6])
    expect(corners).toEqual(
      expect.arrayContaining([
        [20, 0],
        [20, 30],
      ]),
    )
  })

  it('keeps an edge along a chord where it is, never on the lines beside it', () => {
    // A door 10..18 in the bottom wall: the faces break, jambs close the wall's ends.
    const drawn = new DrawnPage()
      .line([
        [10, 0],
        [0, 0],
        [0, 30],
        [40, 30],
        [40, 0],
        [18, 0],
      ])
      .line([
        [10, -2],
        [-2, -2],
        [-2, 32],
        [42, 32],
        [42, -2],
        [18, -2],
      ])
      .segment(10, 0, 10, -2)
      .segment(18, 0, 18, -2)
    const edges = edgesOf(drawn)
    // A Pen edge across the door, in the middle of the wall.
    const chord = { a: { x: 10, y: -1 }, b: { x: 18, y: -1 } }
    const ring = traced(edges, { x: 20, y: 15 }, [chord])
    const free = refineOutline([ring], { edges, cellMm: CELL }).rings[0]
    const kept = refineOutline([ring], { edges, cellMm: CELL, keep: [chord] }).rings[0]
    // Without the keep the door's edge stays where it was traced (no line within two cells).
    expect(box(free).minY).toBeGreaterThan(-1)
    expect(box(free).minY).toBeLessThan(-0.6)
    expect(box(kept)).toEqual({ minX: 0, minY: -1, maxX: 40, maxY: 30 })
    // The jambs and the faces beside the door are on their lines.
    const at = (x: number, y: number) =>
      kept.some((p) => Math.abs(p.x - x) < 1e-6 && Math.abs(p.y - y) < 1e-6)
    for (const [x, y] of [
      [10, 0],
      [10, -1],
      [18, -1],
      [18, 0],
    ])
      expect(at(x, y)).toBe(true)
  })

  it('moves holes onto the column they go round', () => {
    const drawn = new DrawnPage()
      .line(rect(0, 0, 40, 30), {}, true)
      .line(rect(-2, -2, 42, 32), {}, true)
      .fill([rect(18, 13, 22, 17)])
    const edges = edgesOf(drawn)
    const outer = traced(edges, { x: 5, y: 5 })
    // The column's hole as the trace leaves it: a little outside the poché.
    const hole: Point2[] = [
      { x: 17.8, y: 12.83 },
      { x: 22.17, y: 12.83 },
      { x: 22.17, y: 17.2 },
      { x: 17.8, y: 17.2 },
    ]
    const { rings } = refineOutline([outer, hole], { edges, cellMm: CELL })
    expect(box(rings[1])).toEqual({ minX: 18, minY: 13, maxX: 22, maxY: 17 })
    expect(box(rings[0])).toEqual({ minX: 0, minY: 0, maxX: 40, maxY: 30 })
  })
})

describe('measureToOffset', () => {
  const refined = (edges: PageEdges, seed: Point2 = { x: 20, y: 15 }) =>
    refineOutline([traced(edges, seed)], { edges, cellMm: CELL }).rings

  it('measures a double-line room to the centerline and the outside face', () => {
    const edges = doubleLineRoom()
    const rings = refined(edges)
    const context = { edges, cellMm: CELL, ratioAt }
    const inside = measureToOffset(rings, context, 'inside')
    expect(inside.rings).toEqual(rings)
    const centre = measureToOffset(rings, context, 'centerline')
    expect(centre.fellBack).toBe(false)
    expect(box(centre.rings[0])).toEqual({ minX: -1, minY: -1, maxX: 41, maxY: 31 })
    expect(centre.edges[0].every((edge) => edge.measure === 'wall')).toBe(true)
    expect(centre.edges[0][0].thicknessMm).toBeCloseTo(2)
    const outside = measureToOffset(rings, context, 'outside')
    expect(box(outside.rings[0])).toEqual({ minX: -2, minY: -2, maxX: 42, maxY: 32 })
    expect(Math.abs(ringArea(outside.rings[0]))).toBeCloseTo(44 * 34)
  })

  it('measures to a poché wall', () => {
    // Walls as one grey fill with the room as its hole.
    const edges = edgesOf(new DrawnPage().fill([rect(-2, -2, 42, 32), rect(0, 0, 40, 30)]))
    const rings = refined(edges)
    expect(box(rings[0])).toEqual({ minX: 0, minY: 0, maxX: 40, maxY: 30 })
    const centre = measureToOffset(rings, { edges, cellMm: CELL, ratioAt }, 'centerline')
    expect(box(centre.rings[0])).toEqual({ minX: -1, minY: -1, maxX: 41, maxY: 31 })
    const outside = measureToOffset(rings, { edges, cellMm: CELL, ratioAt }, 'outside')
    expect(box(outside.rings[0])).toEqual({ minX: -2, minY: -2, maxX: 42, maxY: 32 })
  })

  it('keeps a wall with no far line on the inside face and says so', () => {
    const edges = doubleLineRoom(false)
    const rings = refined(edges)
    const centre = measureToOffset(rings, { edges, cellMm: CELL, ratioAt }, 'centerline')
    expect(centre.fellBack).toBe(true)
    expect(box(centre.rings[0])).toEqual({ minX: -1, minY: -1, maxX: 40, maxY: 31 })
    expect(centre.edges[0].filter((edge) => edge.measure === 'no-wall')).toHaveLength(1)
    expect(measureToNote(2)).toBe('2 rooms measured to the inside face where no wall was found')
    expect(measureToNote(1)).toBe('1 room measured to the inside face where no wall was found')
    expect(measureToNote(0)).toBeNull()
  })

  it('takes no line further than the maximum wall as a wall', () => {
    const edges = doubleLineRoom()
    const rings = refined(edges)
    // 150 mm real is less than the walls' 200.
    const centre = measureToOffset(rings, { edges, cellMm: CELL, ratioAt }, 'centerline', {
      maxWallRealMm: 150,
    })
    expect(centre.fellBack).toBe(true)
    expect(box(centre.rings[0])).toEqual({ minX: 0, minY: 0, maxX: 40, maxY: 30 })
    // Without a scale nothing is measured.
    const unscaled = measureToOffset(rings, { edges, cellMm: CELL }, 'outside')
    expect(unscaled).toMatchObject({ fellBack: true, noScale: true })
    expect(box(unscaled.rings[0])).toEqual({ minX: 0, minY: 0, maxX: 40, maxY: 30 })
  })

  it('measures a room at a T-junction to the partition centerline', () => {
    const edges = edgesOf(
      new DrawnPage()
        .line(rect(0, 0, 42, 30), {}, true)
        .line(rect(-2, -2, 44, 32), {}, true)
        .segment(20, 0, 20, 30)
        .segment(22, 0, 22, 30),
    )
    const rings = refined(edges, { x: 10, y: 15 })
    const centre = measureToOffset(rings, { edges, cellMm: CELL, ratioAt }, 'centerline')
    expect(centre.fellBack).toBe(false)
    expect(box(centre.rings[0])).toEqual({ minX: -1, minY: -1, maxX: 21, maxY: 31 })
  })

  it('moves holes too and drops one that closes up', () => {
    const edges = edgesOf(
      new DrawnPage()
        .line(rect(0, 0, 40, 30), {}, true)
        .line(rect(-2, -2, 42, 32), {}, true)
        .fill([rect(18, 13, 22, 17)]),
    )
    const outer = refined(edges, { x: 5, y: 5 })[0]
    const hole = rect(18, 13, 22, 17).map(([x, y]) => ({ x, y }))
    const context = { edges, cellMm: CELL, ratioAt }
    const inside = measureToOffset([outer, hole], context, 'inside')
    expect(inside.rings).toHaveLength(2)
    // The column is 400 mm: at its centerline the hole closes.
    const centre = measureToOffset([outer, hole], context, 'centerline')
    expect(centre.droppedHoles).toBe(1)
    expect(centre.rings).toHaveLength(1)
    expect(box(centre.rings[0])).toEqual({ minX: -1, minY: -1, maxX: 41, maxY: 31 })
    // A column wider than the thickest wall stays a hole, unmoved.
    const wide = measureToOffset([outer, hole], context, 'centerline', { maxWallRealMm: 300 })
    expect(wide.rings).toHaveLength(2)
    expect(box(wide.rings[1])).toEqual({ minX: 18, minY: 13, maxX: 22, maxY: 17 })
  })
})

describe('one recognition of walls (gross and the wall outputs)', () => {
  // At 1:50: a room 98 × 98 mm inside double lines `gap` apart (the PR #779 review's repro).
  const enclosure = (gap: number) => {
    const page = new DrawnPage()
    page.line(rect(10, 10, 110, 110), { widthMm: 0.5 }, true)
    page.line(rect(10 + gap, 10 + gap, 110 - gap, 110 - gap), { widthMm: 0.5 }, true)
    const read = regionPage({
      linework: page.linework(),
      runs: [],
      ratioAt: () => 50,
      openings: false,
    })!
    const room = rect(10 + gap, 10 + gap, 110 - gap, 110 - gap).map(([x, y]) => ({ x, y }))
    const gross = measureToOffset(
      [room],
      { edges: read.edges, cellMm: 0.25, ratioAt: () => 50 },
      'centerline',
    )
    return { bodies: read.edges.wallBodies(), gross }
  }

  it('takes a 50 mm double line for no wall in either', () => {
    const { bodies, gross } = enclosure(1)
    expect(bodies).toHaveLength(0)
    expect(gross.edges[0].every((edge) => edge.measure === 'no-wall')).toBe(true)
  })

  it('measures a 150 mm wall to the centerline of the wall bodies', () => {
    const { bodies, gross } = enclosure(3)
    expect(bodies).toHaveLength(4)
    expect(bodies.every((body) => body.thicknessRealMm === 150)).toBe(true)
    expect(gross.edges[0].every((edge) => edge.measure === 'wall')).toBe(true)
    expect(gross.edges[0][0].thicknessMm).toBeCloseTo(3)
    expect(box(gross.rings[0])).toEqual({ minX: 11.5, minY: 11.5, maxX: 108.5, maxY: 108.5 })
  })
})
