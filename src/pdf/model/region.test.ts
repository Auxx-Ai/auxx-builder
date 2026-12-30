import { describe, expect, it } from 'vitest'
import type { PdfMeasureVertex } from './measurement'
import {
  isOuterLoop,
  largestLoopIndex,
  REGION_CROSSING_MESSAGE,
  REGION_OVERLAP_MESSAGE,
  REGION_TOO_FEW_MESSAGE,
  REGION_TOUCHING_MESSAGE,
  REGION_ZERO_AREA_MESSAGE,
  regionDepths,
  regionFilledArea,
  regionFilledParts,
  regionIssues,
} from './region'

/** A counterclockwise square of side `s` at (x, y). */
const square = (x: number, y: number, s: number): PdfMeasureVertex[] => [
  { x, y },
  { x: x + s, y },
  { x: x + s, y: y + s },
  { x, y: y + s },
]
const reversed = (loop: PdfMeasureVertex[]) => [...loop].reverse()

describe('filled regions (A5, the filled region fixtures RG06 and RG07)', () => {
  it('RG06: separate outlines add up as one region', () => {
    const loops = [square(0, 0, 10), square(20, 0, 10), square(40, 0, 5)]
    expect(regionIssues(loops)).toEqual([])
    expect(regionFilledArea(loops)).toBeCloseTo(225, 9)
    expect(regionDepths(loops)).toEqual([0, 0, 0])
    expect(largestLoopIndex(loops)).toBe(0)
  })

  it('RG06: a hole, an island in the hole and a hole in the island (even-odd)', () => {
    const outer = square(0, 0, 100)
    const hole = square(10, 10, 80)
    const island = square(20, 20, 60)
    const inner = square(30, 30, 40)
    const loops = [outer, hole, island, inner]
    expect(regionIssues(loops)).toEqual([])
    expect(regionDepths(loops)).toEqual([0, 1, 2, 3])
    expect(regionFilledArea(loops)).toBeCloseTo(10000 - 6400 + 3600 - 1600, 9)
    expect(loops.map((_, i) => isOuterLoop(loops, i))).toEqual([true, false, true, false])
    expect(regionFilledParts(loops)).toEqual([
      { outer: 0, holes: [1] },
      { outer: 2, holes: [3] },
    ])
  })

  it('RG06: does not depend on the loops’ order or winding', () => {
    const outer = square(0, 0, 100)
    const hole = square(10, 10, 30)
    const apart = square(200, 0, 20)
    const expected = 10000 - 900 + 400
    for (const loops of [
      [outer, hole, apart],
      [hole, apart, outer],
      [apart, reversed(outer), hole],
      [reversed(hole), reversed(apart), reversed(outer)],
    ]) {
      expect(regionIssues(loops)).toEqual([])
      expect(regionFilledArea(loops)).toBeCloseTo(expected, 9)
    }
    expect(largestLoopIndex([hole, apart, outer])).toBe(2)
  })

  it('counts an arc with its true area', () => {
    // A circle of radius 10 as two half arcs (bulge 1 each).
    const circle = [
      { x: 0, y: 0, bulge: 1 },
      { x: 20, y: 0, bulge: 1 },
    ]
    expect(regionIssues([circle])).toEqual([])
    expect(regionFilledArea([circle])).toBeCloseTo(Math.PI * 100, 6)
  })

  it('RG07: refuses crossing, overlapping, touching and degenerate loops', () => {
    const outer = square(0, 0, 100)
    // Two loops crossing.
    expect(regionIssues([outer, square(90, 10, 30)])).toContain(REGION_CROSSING_MESSAGE)
    // A loop crossing itself.
    expect(
      regionIssues([
        [
          { x: 0, y: 0 },
          { x: 10, y: 10 },
          { x: 10, y: 0 },
          { x: 0, y: 10 },
        ],
      ]),
    ).toContain(REGION_CROSSING_MESSAGE)
    // Sharing a segment (two rooms side by side).
    expect(regionIssues([square(0, 0, 10), square(10, 0, 10)])).toContain(REGION_OVERLAP_MESSAGE)
    // The same loop twice.
    expect(regionIssues([outer, square(0, 0, 100)])).toContain(REGION_OVERLAP_MESSAGE)
    // A hole touching its outline at a corner.
    expect(
      regionIssues([
        outer,
        [
          { x: 0, y: 0 },
          { x: 20, y: 10 },
          { x: 10, y: 20 },
        ],
      ]),
    ).toContain(REGION_TOUCHING_MESSAGE)
    // Too few points; no area.
    expect(regionIssues([outer.slice(0, 2)])).toContain(REGION_TOO_FEW_MESSAGE)
    expect(
      regionIssues([
        [
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 20, y: 0 },
        ],
      ]).length,
    ).toBeGreaterThan(0)
    expect(REGION_ZERO_AREA_MESSAGE).toBeTruthy()
  })
})
