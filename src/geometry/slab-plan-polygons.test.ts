import { describe, expect, it } from 'vitest'
import { triangulate } from './slab-plan-polygons'
import { turn, type Point2 } from './vec2'

const pt = (x: number, y: number): Point2 => ({ x, y })

function ringSignedArea(ring: readonly Point2[]): number {
  let sum = 0
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += ring[j].x * ring[i].y - ring[i].x * ring[j].y
  }
  return sum / 2
}

function pointInRing(p: Point2, ring: readonly Point2[]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[j]
    const b = ring[i]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside
    }
  }
  return inside
}

function circleRing(
  cx: number,
  cy: number,
  radius: number,
  segments: number,
  cw = false,
): Point2[] {
  const pts: Point2[] = []
  for (let i = 0; i < segments; i += 1) {
    const angle = (cw ? -1 : 1) * ((2 * Math.PI * i) / segments)
    pts.push(pt(cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)))
  }
  return pts
}

function rectRing(x0: number, y0: number, x1: number, y1: number, cw = false): Point2[] {
  const ccw = [pt(x0, y0), pt(x1, y0), pt(x1, y1), pt(x0, y1)]
  return cw ? ccw.reverse() : ccw
}

function assertValidTriangulation(
  outer: readonly Point2[],
  holes: readonly Point2[][],
  triangles: readonly Point2[][],
  areaTol = 1e-4,
): void {
  expect(triangles.length).toBeGreaterThan(0)
  let totalArea = 0
  for (const tri of triangles) {
    expect(tri).toHaveLength(3)
    const doubled = turn(tri[0], tri[1], tri[2])
    expect(doubled).toBeGreaterThan(0)
    totalArea += doubled / 2

    const centroid = pt((tri[0].x + tri[1].x + tri[2].x) / 3, (tri[0].y + tri[1].y + tri[2].y) / 3)
    expect(pointInRing(centroid, outer)).toBe(true)
    for (const hole of holes) {
      expect(pointInRing(centroid, hole)).toBe(false)
    }
  }

  const expectedArea =
    Math.abs(ringSignedArea(outer)) -
    holes.reduce((sum, hole) => sum + Math.abs(ringSignedArea(hole)), 0)
  expect(totalArea).toBeCloseTo(expectedArea, areaTol < 1e-3 ? 3 : 1)
}

describe('triangulate', () => {
  it('triangulates convex polygons into CCW triangles matching exact area', () => {
    const triangle = [pt(0, 0), pt(1000, 0), pt(400, 800)]
    const triResult = triangulate(triangle, [])
    expect(triResult).toHaveLength(1)
    assertValidTriangulation(triangle, [], triResult)

    const rect = rectRing(0, 0, 4000, 2500)
    const rectResult = triangulate(rect, [])
    expect(rectResult).toHaveLength(2)
    assertValidTriangulation(rect, [], rectResult)

    const gon = circleRing(0, 0, 2000, 20)
    const gonResult = triangulate(gon, [])
    expect(gonResult).toHaveLength(18)
    assertValidTriangulation(gon, [], gonResult)
  })

  it('triangulates concave L-shape, U-shape, and star polygons', () => {
    const lShape = [
      pt(0, 0),
      pt(4000, 0),
      pt(4000, 1500),
      pt(1500, 1500),
      pt(1500, 4000),
      pt(0, 4000),
    ]
    assertValidTriangulation(lShape, [], triangulate(lShape, []))

    const uShape = [
      pt(0, 0),
      pt(5000, 0),
      pt(5000, 4000),
      pt(3800, 4000),
      pt(3800, 1200),
      pt(1200, 1200),
      pt(1200, 4000),
      pt(0, 4000),
    ]
    assertValidTriangulation(uShape, [], triangulate(uShape, []))

    const star: Point2[] = []
    for (let i = 0; i < 10; i += 1) {
      const r = i % 2 === 0 ? 3000 : 1100
      const a = (2 * Math.PI * i) / 10
      star.push(pt(r * Math.cos(a), r * Math.sin(a)))
    }
    assertValidTriangulation(star, [], triangulate(star, []))
  })

  it('handles degenerate inputs, duplicate vertices, and collinear mid-edge vertices', () => {
    expect(triangulate([], [])).toEqual([])
    expect(triangulate([pt(0, 0), pt(100, 0)], [])).toEqual([])
    expect(triangulate([pt(0, 0), pt(100, 0), pt(200, 0)], [])).toEqual([])

    const withDupesAndCollinear = [
      pt(0, 0),
      pt(0, 0),
      pt(500, 0),
      pt(1000, 0),
      pt(1000, 500),
      pt(1000, 1000),
      pt(1000, 1000),
      pt(0, 1000),
      pt(0, 0),
    ]
    assertValidTriangulation(rectRing(0, 0, 1000, 1000), [], triangulate(withDupesAndCollinear, []))
  })

  it('triangulates single and multiple holes including shared X coordinates and close holes', () => {
    const outer = rectRing(0, 0, 10000, 10000)

    // Single centered hole
    const singleHole = [rectRing(3000, 3000, 7000, 7000, true)]
    assertValidTriangulation(outer, singleHole, triangulate(outer, singleHole))

    // Multiple holes sharing the exact same leftmost X coordinate (stacked vertically)
    const stackedHoles = [
      rectRing(2000, 1000, 4000, 3000, true),
      rectRing(2000, 4000, 4000, 6000, true),
      rectRing(2000, 7000, 4000, 9000, true),
    ]
    assertValidTriangulation(outer, stackedHoles, triangulate(outer, stackedHoles))

    // Staggered and closely spaced holes (right hole's -X ray hits left hole)
    const staggeredHoles = [
      rectRing(1000, 2000, 3000, 8000, true),
      rectRing(3050, 2000, 5000, 4500, true),
      rectRing(3050, 4600, 5000, 8000, true),
      rectRing(5100, 3000, 8500, 7000, true),
    ]
    assertValidTriangulation(outer, staggeredHoles, triangulate(outer, staggeredHoles))
  })

  it('handles a concave outer notch horizontally aligned with a hole', () => {
    // Notch pokes right to (3000, 5000), aligned with the hole's leftmost vertex at (5000, 5000)
    const notched = [
      pt(0, 0),
      pt(10000, 0),
      pt(10000, 10000),
      pt(0, 10000),
      pt(0, 6000),
      pt(3000, 5000),
      pt(0, 4000),
    ]
    const hole = [pt(5000, 5000), pt(6500, 6500), pt(8000, 5000), pt(6500, 3500)]
    assertValidTriangulation(notched, [hole], triangulate(notched, [hole]))
  })

  it('triangulates a large 200-vertex curved polygon with 10 holes using spatial indexing', () => {
    const outer = circleRing(0, 0, 20000, 200)
    const holes: Point2[][] = []
    for (let i = 0; i < 10; i += 1) {
      const angle = (2 * Math.PI * i) / 10
      const cx = 10000 * Math.cos(angle)
      const cy = 10000 * Math.sin(angle)
      holes.push(circleRing(cx, cy, 1800, 16, true))
    }
    const triangles = triangulate(outer, holes)
    assertValidTriangulation(outer, holes, triangles, 1e-2)
  })
})
