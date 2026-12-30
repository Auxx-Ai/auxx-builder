import { describe, expect, it } from 'vitest'
import { clipPolygonToBox, coveredArea, flattenCubic, polygonArea } from './path-area'

/** A circle of radius `r` around the origin as four cubics (the usual 0.5523 control length). */
function circle(r: number): number[] {
  const k = 0.5523 * r
  const out = [r, 0]
  flattenCubic(out, r, 0, r, k, k, r, 0, r)
  flattenCubic(out, 0, r, -k, r, -r, k, -r, 0)
  flattenCubic(out, -r, 0, -r, -k, -k, -r, 0, -r)
  flattenCubic(out, 0, -r, k, -r, r, -k, r, 0)
  return out
}

describe('path area', () => {
  it('measures polygons whatever their winding', () => {
    expect(polygonArea([0, 0, 10, 0, 10, 10, 0, 10])).toBe(100)
    expect(polygonArea([0, 0, 0, 10, 10, 10, 10, 0])).toBe(100)
    expect(polygonArea([0, 0, 10, 0, 0, 10])).toBe(50)
    expect(polygonArea([0, 0, 10, 0])).toBe(0)
  })

  it('flattens curves close to their true area', () => {
    expect(polygonArea(circle(50)) / (Math.PI * 2500)).toBeCloseTo(1, 2)
  })

  it('clips to the box, flipped boxes included', () => {
    const square = [-10, -10, 10, -10, 10, 10, -10, 10]
    expect(polygonArea(clipPolygonToBox(square, [0, 0, 100, 100]))).toBeCloseTo(100)
    expect(polygonArea(clipPolygonToBox(square, [100, 100, 0, 0]))).toBeCloseTo(100)
    expect(clipPolygonToBox(square, [50, 50, 60, 60])).toEqual([])
    // A diagonal triangle cut by the box's top: a trapezoid.
    expect(polygonArea(clipPolygonToBox([0, 0, 20, 0, 0, 20], [0, 0, 20, 10]))).toBeCloseTo(150)
  })

  it('sums subpaths inside the box, at most the box', () => {
    const box: [number, number, number, number] = [0, 0, 100, 100]
    expect(
      coveredArea(
        [
          [0, 0, 10, 0, 10, 10, 0, 10],
          [50, 50, 60, 50, 60, 60],
        ],
        box,
      ),
    ).toBeCloseTo(150)
    expect(
      coveredArea(
        [
          [0, 0, 100, 0, 100, 100, 0, 100],
          [0, 0, 100, 0, 100, 100, 0, 100],
        ],
        box,
      ),
    ).toBe(10000)
  })
})
