import { describe, expect, it } from 'vitest'
import { NUMERIC_TOLERANCE_MM as TOL } from '../../config/editor-policy'
import type { SketchChain } from './chains'
import { rectangleFromCornerAndSize, rectangleFromCorners } from './rectangle'
import { sketchTrimExtendToCorner } from './trim-extend'
import { analyzeLoops } from './loops'

type XY = [number, number]
const make = (id: string, points: XY[], closed = false): SketchChain => ({
  id,
  closed,
  vertices: points.map(([x, y], index) => ({ id: `${id}${index}`, x, y })),
})
const counter = () => {
  let n = 0
  return () => `v${n++}`
}

describe('sketchTrimExtendToCorner', () => {
  // Horizontal line ending short of the corner; vertical line overshooting it.
  const h = make('h', [
    [0, 0],
    [80, 0],
  ])
  const v = make('v', [
    [100, -50],
    [100, 120],
  ])

  it('extends one segment and trims the other to the corner (+7 cases)', () => {
    // extends one segment and trims the other to the corner
    {
      const result = sketchTrimExtendToCorner(
        { chain: h, startVertexId: 'h0', point: { x: 10, y: 0 } },
        { chain: v, startVertexId: 'v0', point: { x: 100, y: 60 } },
      )
      expect(result.corner).toEqual({ x: 100, y: 0 })
      expect(result.moves).toEqual([
        { chainId: 'h', vertexId: 'h1', from: { x: 80, y: 0 }, to: { x: 100, y: 0 } },
        { chainId: 'v', vertexId: 'v0', from: { x: 100, y: -50 }, to: { x: 100, y: 0 } },
      ])
      expect(result.vertices.h[1]).toEqual({ id: 'h1', x: 100, y: 0 })
      expect(result.vertices.v[0]).toEqual({ id: 'v0', x: 100, y: 0 })
    }
    // keeps the picked portion: picking the other side of the corner moves the other end
    {
      const result = sketchTrimExtendToCorner(
        { chain: h, startVertexId: 'h0', point: { x: 10, y: 0 } },
        { chain: v, startVertexId: 'v0', point: { x: 100, y: -20 } },
      )
      expect(result.moves.map((m) => m.vertexId)).toEqual(['h1', 'v1'])
    }
    // moves a shared vertex so the neighbor stretches
    {
      const chain = make('c', [
        [0, 50],
        [0, 0],
        [80, 0],
        [80, 50],
      ])
      const result = sketchTrimExtendToCorner(
        { chain, startVertexId: 'c1', point: { x: 10, y: 0 } },
        { chain: v, startVertexId: 'v0', point: { x: 100, y: 60 } },
      )
      expect(result.vertices.c.map((p) => [p.x, p.y])).toEqual([
        [0, 50],
        [0, 0],
        [100, 0],
        [80, 50],
      ])
    }
    // supports two segments of the same chain
    {
      const chain = make('s', [
        [0, 0],
        [80, 0],
        [200, 50],
        [100, 30],
        [100, 120],
      ])
      const result = sketchTrimExtendToCorner(
        { chain, startVertexId: 's0', point: { x: 10, y: 0 } },
        { chain, startVertexId: 's3', point: { x: 100, y: 100 } },
      )
      expect(result.vertices.s.map((p) => [p.x, p.y])).toEqual([
        [0, 0],
        [100, 0],
        [200, 50],
        [100, 0],
        [100, 120],
      ])
    }
    // only changes the sketch segment against a fixed boundary
    {
      const boundary = { start: { x: 100, y: -500 }, end: { x: 100, y: 500 } }
      const result = sketchTrimExtendToCorner(
        { chain: h, startVertexId: 'h0', point: { x: 10, y: 0 } },
        boundary,
      )
      expect(result.moves).toEqual([
        { chainId: 'h', vertexId: 'h1', from: { x: 80, y: 0 }, to: { x: 100, y: 0 } },
      ])
      expect(Object.keys(result.vertices)).toEqual(['h'])
      expect(boundary.start).toEqual({ x: 100, y: -500 })
    }
    // rejects parallel, collinear, same segment, pick at the corner, and off-segment picks
    {
      const parallel = make('p', [
        [0, 10],
        [80, 10],
      ])
      expect(() =>
        sketchTrimExtendToCorner(
          { chain: h, startVertexId: 'h0', point: { x: 10, y: 0 } },
          { chain: parallel, startVertexId: 'p0', point: { x: 10, y: 10 } },
        ),
      ).toThrow(/Parallel or collinear/)
      expect(() =>
        sketchTrimExtendToCorner(
          { chain: h, startVertexId: 'h0', point: { x: 10, y: 0 } },
          {
            start: { x: 200, y: 0 },
            end: { x: 300, y: 0 },
          },
        ),
      ).toThrow(/Parallel or collinear/)
      expect(() =>
        sketchTrimExtendToCorner(
          { chain: h, startVertexId: 'h0', point: { x: 10, y: 0 } },
          { chain: h, startVertexId: 'h0', point: { x: 20, y: 0 } },
        ),
      ).toThrow(/two different/)
      expect(() =>
        sketchTrimExtendToCorner(
          { chain: h, startVertexId: 'h0', point: { x: 10, y: 0 } },
          { chain: v, startVertexId: 'v0', point: { x: 100, y: 0 } },
        ),
      ).toThrow(/away from the corner/)
      expect(() =>
        sketchTrimExtendToCorner(
          { chain: h, startVertexId: 'h0', point: { x: 300, y: 0 } },
          { chain: v, startVertexId: 'v0', point: { x: 100, y: 60 } },
        ),
      ).toThrow(/on the segment/)
    }
    // rejects results that create a zero-length segment
    {
      // Moving d1 to the corner (100, 0) lands it on d2.
      const bent = make('d', [
        [0, 0],
        [80, 0],
        [100, 0],
        [100, 60],
      ])
      expect(() =>
        sketchTrimExtendToCorner(
          { chain: bent, startVertexId: 'd0', point: { x: 10, y: 0 } },
          { start: { x: 100, y: -10 }, end: { x: 100, y: 10 } },
        ),
      ).toThrow(/zero-length/)
    }
    // rejects when nothing would move
    {
      const l = make('l', [
        [0, 0],
        [100, 0],
        [100, 100],
      ])
      expect(() =>
        sketchTrimExtendToCorner(
          { chain: l, startVertexId: 'l0', point: { x: 10, y: 0 } },
          { chain: l, startVertexId: 'l1', point: { x: 100, y: 50 } },
        ),
      ).toThrow(/already meet/)
    }
  })
})

describe('rectangle', () => {
  it('builds four vertices from opposite corners, horizontal first', () => {
    const vertices = rectangleFromCorners({ x: 10, y: 20 }, { x: -90, y: 70 }, counter())
    expect(vertices).toEqual([
      { id: 'v0', x: 10, y: 20 },
      { id: 'v1', x: -90, y: 20 },
      { id: 'v2', x: -90, y: 70 },
      { id: 'v3', x: 10, y: 70 },
    ])
    const analysis = analyzeLoops([{ id: 'r', vertices }])
    expect(analysis.valid).toBe(true)
    expect(analysis.netArea).toBe(5000)
  })
  it('builds from a corner and signed size', () => {
    const vertices = rectangleFromCornerAndSize({ x: 0, y: 0 }, 300, -200, counter())
    expect(vertices.map((v) => [v.x, v.y])).toEqual([
      [0, 0],
      [300, 0],
      [300, -200],
      [0, -200],
    ])
  })
  it('rejects zero width or height and non-finite input', () => {
    expect(() => rectangleFromCorners({ x: 0, y: 0 }, { x: TOL / 2, y: 10 }, counter())).toThrow(
      /width/,
    )
    expect(() => rectangleFromCornerAndSize({ x: 0, y: 0 }, 10, 0, counter())).toThrow(/height/)
    expect(() => rectangleFromCornerAndSize({ x: 0, y: 0 }, Number.NaN, 1, counter())).toThrow(
      /finite/,
    )
  })
})
