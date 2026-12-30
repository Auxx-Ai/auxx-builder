/**
 * Plan-box rejection and reuse of per-slab data in `slab-surface.ts`: skipping exact work for slabs
 * whose box a point or segment cannot touch, the boundary lookup by buckets, and the results kept
 * per slab and group. Each test fails if a skip drops a real result or a kept result goes stale.
 */
import { describe, expect, it } from 'vitest'
import type { Point2 } from './vec2'
import {
  closedMeshVolumeMm3,
  joinedValleyLines,
  type SlabEdgeInput,
  type SlabSurfaceInput,
  slabCovers,
  slabMesh,
  slabProfileAlong,
  slabTopAt,
  slabVolumeBelow,
} from './slab-surface'

const deg = (value: number) => (value * Math.PI) / 180
const at = (x: number, y: number): Point2 => ({ x, y })
const rectangle = (x0: number, y0: number, x1: number, y1: number): Point2[] => [
  at(x0, y0),
  at(x1, y0),
  at(x1, y1),
  at(x0, y1),
]
const roof = (
  outer: Point2[],
  edges: (SlabEdgeInput | undefined)[] = [],
  more: Partial<SlabSurfaceInput> = {},
): SlabSurfaceInput => ({
  outer,
  edges,
  referenceMm: 2700,
  thicknessMm: 200,
  layers: 'above',
  ...more,
})
const slope = (degrees: number): SlabEdgeInput => ({ slopeRadians: deg(degrees) })
/** A regular polygon, counterclockwise: many boundary segments. */
const polygon = (sides: number, radius: number, cx = 0, cy = 0): Point2[] =>
  Array.from({ length: sides }, (_, k) =>
    at(
      cx + radius * Math.cos((2 * Math.PI * k) / sides),
      cy + radius * Math.sin((2 * Math.PI * k) / sides),
    ),
  )
const area = (points: Point2[]) =>
  Math.abs(
    points.reduce((sum, p, i) => {
      const q = points[(i + 1) % points.length]
      return sum + p.x * q.y - q.x * p.y
    }, 0) / 2,
  )

describe('plan-box rejection keeps every answer', () => {
  const square = roof(rectangle(0, 0, 1000, 1000))

  it('still covers points on the footprint boundary and its box corners', () => {
    expect(slabCovers(square, at(0, 0))).toBe(true)
    expect(slabCovers(square, at(1000, 500))).toBe(true)
    expect(slabTopAt(square, at(1000, 1000))).not.toBeNull()
    expect(slabCovers(square, at(1000.01, 500))).toBe(false)
  })

  it('reads a slab inside the box of a hole but outside the hole', () => {
    const ring = roof(polygon(24, 2000), [], { holes: [polygon(4, 500)] })
    // Inside the hole's box, outside the diamond hole.
    expect(slabCovers(ring, at(400, 400))).toBe(true)
    expect(slabCovers(ring, at(0, 0))).toBe(false)
  })

  it('keeps a run along a segment that lies on the footprint edge', () => {
    const runs = slabProfileAlong(square, at(0, -500), at(0, 1500), 'top')
    expect(runs).toHaveLength(1)
    expect(runs[0][0].stationMm).toBeCloseTo(500, 6)
    expect(runs[0][runs[0].length - 1].stationMm).toBeCloseTo(1500, 6)
    expect(slabProfileAlong(square, at(-10, -500), at(-10, 1500), 'top')).toEqual([])
  })
})

describe('the boundary lookup by buckets', () => {
  it('closes the solid of a slab with many boundary segments and a hole', () => {
    const outer = polygon(40, 3000),
      hole = polygon(32, 800, 400, -300)
    const input = roof(outer, [], { holes: [hole] })
    // A missed boundary segment leaves a side wall out: the volume would come out wrong.
    expect(closedMeshVolumeMm3(slabMesh(input))).toBeCloseTo((area(outer) - area(hole)) * 200, 0)
  })
})

describe('results kept per slab', () => {
  it('hands out a volume below the surface that a caller may change', () => {
    const input = roof(polygon(20, 2000), [])
    const first = slabVolumeBelow(input, 'top', 0)
    const volume = closedMeshVolumeMm3(first)
    first.positions.fill(0)
    expect(closedMeshVolumeMm3(slabVolumeBelow(input, 'top', 0))).toBeCloseTo(volume, 3)
    // Another floor is another volume.
    expect(closedMeshVolumeMm3(slabVolumeBelow(input, 'top', -1000))).toBeGreaterThan(volume)
  })

  it('finds the valleys of a group again, and new ones for a changed member', () => {
    const main = roof(rectangle(0, 0, 9000, 6000), [slope(30), undefined, slope(30)])
    const wing = (degrees: number) =>
      roof(rectangle(3000, -3000, 7000, 3000), [
        undefined,
        slope(degrees),
        undefined,
        slope(degrees),
      ])
    const steep = wing(30)
    const first = joinedValleyLines([main, steep], 'underside')
    expect(first.map((line) => line.id).sort()).toEqual(['0.e0|1.e1', '0.e0|1.e3'])
    // The same members in a new array: the same lines.
    expect(joinedValleyLines([main, steep], 'underside')).toEqual(first)
    // A changed wing (a new input object) meets the main roof elsewhere.
    const flatter = joinedValleyLines([main, wing(20)], 'underside')
    const end = (lines: typeof first) =>
      Math.max(...lines.flatMap((line) => [line.a[1], line.b[1]]))
    expect(end(flatter)).not.toBeCloseTo(end(first), 3)
  })

  it('gives a pair the same valleys with a far slab in the group', () => {
    const main = roof(rectangle(0, 0, 9000, 6000), [slope(30), undefined, slope(30)])
    const wing = roof(rectangle(3000, -3000, 7000, 3000), [
      undefined,
      slope(30),
      undefined,
      slope(30),
    ])
    const far = roof(rectangle(50000, 50000, 56000, 56000), [slope(30), undefined, slope(30)])
    const near = roof(rectangle(8000, 1000, 12000, 5000), [
      slope(60),
      slope(60),
      slope(60),
      slope(60),
    ])
    const pair = joinedValleyLines([main, wing], 'top')
    expect(joinedValleyLines([main, wing, far], 'top')).toEqual(pair)
    // A slab that overlaps still adds its own valleys (the rejection only skips far ones).
    expect(joinedValleyLines([main, wing, near], 'top').length).toBeGreaterThan(pair.length)
  })
})
