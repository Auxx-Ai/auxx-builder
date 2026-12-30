/** Offset and Trim/Extend on chains with curves (sketch curves). */
import { describe, expect, it } from 'vitest'
import type { SketchCurve, SketchVertex } from '../../model/sketch'
import type { SketchChain } from './chains'
import { arcGeometry } from './curves'
import {
  curveSideOf,
  OFFSET_COLLAPSE_REASON,
  OFFSET_ELLIPSE_REASON,
  offsetChain,
  offsetCurvedChain,
  offsetPolyline,
  signedOffsetFor,
} from './offset'
import { sketchTrimExtendToCorner, TRIM_CURVE_REASON } from './trim-extend'

const arc = (bulge: number): SketchCurve => ({ kind: 'arc', bulge })
const v = (id: string, x: number, y: number, curve?: SketchCurve): SketchVertex => ({
  id,
  x,
  y,
  ...(curve ? { curve } : {}),
})
const near = (a: { x: number; y: number }, b: { x: number; y: number }, digits = 6) => {
  expect(a.x).toBeCloseTo(b.x, digits)
  expect(a.y).toBeCloseTo(b.y, digits)
}
const bulgeOf = (vertex: SketchVertex) => (vertex.curve as { bulge: number }).bulge

/** Line along +x to (100, 0), then a clockwise half circle about (150, 0) to (200, 0): a 90° corner. */
const corner = (): SketchChain => ({
  id: 'k',
  vertices: [v('k0', 0, 0), v('k1', 100, 0, arc(-1)), v('k2', 200, 0)],
  closed: false,
})

describe('offset of chains with curves', () => {
  it('a straight chain offsets exactly as before', () => {
    const chain: SketchChain = {
      id: 's',
      vertices: [v('a', 0, 0), v('b', 100, 0), v('c', 100, 100)],
      closed: false,
    }
    const moved = offsetChain(chain, 10, 1, {}, { keepIds: true })
    expect(moved.vertices.map(({ x, y }) => ({ x, y }))).toEqual(
      offsetPolyline(chain.vertices, false, 10),
    )
  })

  it('a circle offsets to a concentric circle; inward to its centre it collapses', () => {
    const circle: SketchChain = {
      id: 'o',
      vertices: [v('a', 50, 0, arc(1)), v('b', -50, 0, arc(1))],
      closed: true,
    }
    const out = offsetCurvedChain(circle, -20)
    near(out.points[0], { x: 70, y: 0 })
    near(out.points[1], { x: -70, y: 0 })
    expect(out.curves).toEqual([arc(1), arc(1)])
    expect(() => offsetCurvedChain(circle, 50)).toThrow(OFFSET_COLLAPSE_REASON)
  })

  it('joins an arc to a line at a corner where the offset line meets the offset circle', () => {
    // Left of the chain: the line moves to y = 10, the clockwise arc grows to radius 60.
    const result = offsetChain(corner(), 10, 1, {}, { keepIds: true })
    const [a, b, c] = result.vertices
    near(a, { x: 0, y: 10 })
    expect(b.y).toBeCloseTo(10, 6)
    expect(Math.hypot(b.x - 150, b.y)).toBeCloseTo(60, 6)
    expect(b.x).toBeCloseTo(150 - Math.sqrt(3500), 6)
    near(c, { x: 210, y: 0 })
    const geometry = arcGeometry(b, c, bulgeOf(b))!
    near(geometry.center, { x: 150, y: 0 })
    expect(geometry.radius).toBeCloseTo(60, 6)
    expect(bulgeOf(b)).toBeLessThan(0)
    expect(Math.abs(bulgeOf(b))).toBeLessThanOrEqual(1)
    expect(c.curve).toBeUndefined()
  })

  it('a copy takes new ids and keeps the curves', () => {
    let n = 0
    const copy = offsetChain(corner(), 10, 1, { newChainId: 'c', newVertexId: () => `n${++n}` })
    expect(copy.id).toBe('c')
    expect(copy.vertices.map((x) => x.id)).toEqual(['n1', 'n2', 'n3'])
    expect(copy.vertices[1].curve?.kind).toBe('arc')
  })

  it('refuses a half-ellipse', () => {
    const chain: SketchChain = {
      id: 'e',
      vertices: [v('a', 0, 0, { kind: 'half-ellipse', ratio: 0.5, side: 1 }), v('b', 100, 0)],
      closed: false,
    }
    expect(() => offsetChain(chain, 5, 1, {}, { keepIds: true })).toThrow(OFFSET_ELLIPSE_REASON)
  })

  it('takes the side of a curved segment from the curve', () => {
    // The counterclockwise half circle from (50, 0) to (−50, 0) passes (0, 50).
    const segment = { start: { x: 50, y: 0 }, end: { x: -50, y: 0 }, curve: arc(1) }
    // Between the chord and the arc: inside (left of counterclockwise travel).
    expect(curveSideOf(segment, { x: 0, y: 40 })).toBe(1)
    expect(curveSideOf(segment, { x: 0, y: 60 })).toBe(-1)
    const chain: SketchChain = {
      id: 'h',
      vertices: [v('a', 50, 0, arc(1)), v('b', -50, 0)],
      closed: false,
    }
    expect(signedOffsetFor(chain, 'a', { x: 0, y: 40 }, 5)).toBe(5)
  })
})

describe('Trim/Extend refuses curves', () => {
  const curved: SketchChain = {
    id: 'c',
    vertices: [v('a', 0, 0, arc(0.5)), v('b', 100, 0)],
    closed: false,
  }
  const straight: SketchChain = {
    id: 's',
    vertices: [v('p', 200, -50), v('q', 200, 50)],
    closed: false,
  }
  it('as the first or the second pick', () => {
    expect(() =>
      sketchTrimExtendToCorner(
        { chain: curved, startVertexId: 'a', point: { x: 10, y: 0 } },
        { chain: straight, startVertexId: 'p', point: { x: 200, y: 0 } },
      ),
    ).toThrow(TRIM_CURVE_REASON)
    expect(() =>
      sketchTrimExtendToCorner(
        { chain: straight, startVertexId: 'p', point: { x: 200, y: 0 } },
        { chain: curved, startVertexId: 'a', point: { x: 10, y: 0 } },
      ),
    ).toThrow(TRIM_CURVE_REASON)
  })
})
