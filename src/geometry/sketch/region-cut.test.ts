import Coordinate from 'jsts/org/locationtech/jts/geom/Coordinate.js'
import GeometryFactory from 'jsts/org/locationtech/jts/geom/GeometryFactory.js'
import OverlayOp from 'jsts/org/locationtech/jts/operation/overlay/OverlayOp.js'
import { describe, expect, it } from 'vitest'
import { NUMERIC_TOLERANCE_MM as TOL } from '../../config/editor-policy'
import type { LineStyle, SketchVertex } from '../../model/sketch'
import type { SketchChain } from './chains'
import { chainSegments } from './chains'
import { curvedLoopSignedArea, flattenCurve } from './curves'
import { splineFromFitPoints } from './spline'
import { analyzeLoops } from './loops'
import {
  addLoops,
  type CutPoint,
  cutLoopsByPolyline,
  intersectLoops,
  isInputSource,
  type RegionBooleanOutcome,
  type RegionCutOutcome,
  type RegionLoopSet,
  subtractLoops,
} from './region-cut'

type XY = [number, number]

const chain = (id: string, points: XY[], styles?: Record<string, LineStyle>): SketchChain => ({
  id,
  closed: true,
  vertices: points.map(([x, y], index) => ({ id: `${id}${index}`, x, y })),
  ...(styles ? { segmentStyles: styles } : {}),
})
const rect = (id: string, x0: number, y0: number, x1: number, y1: number): SketchChain =>
  chain(id, [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ])
const circle = (id: string, cx: number, cy: number, r: number): SketchChain => ({
  id,
  closed: true,
  vertices: [
    { id: `${id}0`, x: cx + r, y: cy, curve: { kind: 'arc', bulge: 1 } },
    { id: `${id}1`, x: cx - r, y: cy, curve: { kind: 'arc', bulge: 1 } },
  ],
})
const ellipse = (id: string, cx: number, cy: number, a: number, ratio: number): SketchChain => ({
  id,
  closed: true,
  vertices: [
    { id: `${id}0`, x: cx + a, y: cy, curve: { kind: 'half-ellipse', ratio, side: 1 } },
    { id: `${id}1`, x: cx - a, y: cy, curve: { kind: 'half-ellipse', ratio, side: 1 } },
  ],
})
const L = (): SketchChain =>
  chain('L', [
    [0, 0],
    [20, 0],
    [20, 10],
    [10, 10],
    [10, 20],
    [0, 20],
  ])
const U = (): SketchChain =>
  chain('U', [
    [0, 0],
    [30, 0],
    [30, 20],
    [20, 20],
    [20, 10],
    [10, 10],
    [10, 20],
    [0, 20],
  ])
const pts = (...points: XY[]): CutPoint[] => points.map(([x, y]) => ({ x, y }))

const areaOf = (loops: readonly SketchChain[]) =>
  loops.length
    ? analyzeLoops(loops.map((loop) => ({ id: loop.id, vertices: loop.vertices }))).netArea
    : 0

function pieces(outcome: RegionCutOutcome) {
  if (!outcome.ok) throw new Error(`refused: ${outcome.key}`)
  return outcome.pieces
}
function result(outcome: RegionBooleanOutcome) {
  if (!outcome.ok) throw new Error(`refused: ${outcome.key}`)
  return outcome
}
/** Every output set: loops valid, ids unique, provenance for every vertex and segment. */
function expectWellFormed(set: RegionLoopSet) {
  const analysis = analyzeLoops(set.loops.map((loop) => ({ id: loop.id, vertices: loop.vertices })))
  expect(analysis.valid).toBe(true)
  expect(set.area).toBeCloseTo(analysis.netArea, 6)
  const vertexIds = set.loops.flatMap((loop) => loop.vertices.map((vertex) => vertex.id))
  expect(new Set(vertexIds).size).toBe(vertexIds.length)
  expect(new Set(set.loops.map((loop) => loop.id)).size).toBe(set.loops.length)
  for (const id of vertexIds) {
    expect(set.vertexSources[id]).toBeDefined()
    expect(set.segmentSources[id]).toBeDefined()
  }
  for (const loop of set.loops) expect(loop.closed).toBe(true)
}

// ----- jsts oracle (flattened finely, for measuring only) -------------------------------------

const factory = new GeometryFactory()
const fine = (loop: SketchChain) => {
  const points: { x: number; y: number }[] = [loop.vertices[0]]
  for (const segment of chainSegments(loop)) points.push(...flattenCurve(segment, 1e-4, 20000))
  return points
}
const polygonOf = (loop: SketchChain) => {
  const ring = fine(loop)
  return factory.createPolygon(
    factory.createLinearRing(ring.map((p) => new Coordinate(p.x, p.y))),
    [],
  )
}
/** Even-odd: the symmetric difference of every loop's polygon. */
const regionOf = (loops: readonly SketchChain[]) =>
  loops
    .map(polygonOf)
    .reduce(
      (acc: unknown, polygon: unknown) => (acc ? OverlayOp.symDifference(acc, polygon) : polygon),
      null,
    )
const oracleIntersection = (a: readonly SketchChain[], b: readonly SketchChain[]) =>
  (OverlayOp.intersection(regionOf(a), regionOf(b)) as { getArea(): number }).getArea()

/** Seeded PRNG (mulberry32). */
function random(seed: number) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ----- Knife ------------------------------------------------------------------------------------

describe('cutLoopsByPolyline', () => {
  it('cuts a rectangle in two, largest first, keeping the loop id on both (+23 cases)', () => {
    // cuts a rectangle in two, largest first, keeping the loop id on both
    {
      const square = rect('r', 0, 0, 10, 10)
      const [big, small] = pieces(cutLoopsByPolyline([square], pts([4, -5], [4, 15])))
      expect(big.area).toBeCloseTo(60, 9)
      expect(small.area).toBeCloseTo(40, 9)
      for (const piece of [big, small]) {
        expectWellFormed(piece)
        expect(piece.cut).toBe(true)
        expect(piece.inputLoops).toEqual([{ loopIndex: 0, whole: false }])
        expect(piece.loops[0].id).toBe('r')
      }
      // The bigger piece keeps r1 and r2; the crossing vertices are shared and new.
      const bigIds = big.loops[0].vertices.map((vertex) => vertex.id)
      expect(bigIds).toEqual(expect.arrayContaining(['r1', 'r2']))
      expect(big.vertexSources.r1).toEqual({ loopIndex: 0, vertexId: 'r1' })
      const crossings = bigIds.filter((id) => !isInputSource(big.vertexSources[id]))
      expect(crossings).toHaveLength(2)
      const smallIds = small.loops[0].vertices.map((vertex) => vertex.id)
      expect(smallIds).toEqual(expect.arrayContaining(crossings))
      // One cut edge per piece; the others are parts of input segments.
      const cutEdges = bigIds.filter((id) => !isInputSource(big.segmentSources[id]))
      expect(cutEdges).toHaveLength(1)
      expect(big.segmentSources[cutEdges[0]]).toMatchObject({ cut: true, segmentIndex: 0 })
      // The counterclockwise outline starts at the earliest surviving vertex.
      expect(bigIds[0]).toBe('r1')
      expect(smallIds[0]).toBe('r0')
    }
    // carries segment styles to both halves of a split segment, none on the cut
    {
      const style = { color: 'red' as const }
      const square = chain(
        'r',
        [
          [0, 0],
          [10, 0],
          [10, 10],
          [0, 10],
        ],
        { r0: style },
      )
      const result = pieces(cutLoopsByPolyline([square], pts([4, -5], [4, 15])))
      for (const piece of result) {
        const bottom = Object.entries(piece.segmentSources).filter(
          ([, source]) => isInputSource(source) && source.startVertexId === 'r0',
        )
        expect(bottom).toHaveLength(1)
        expect(piece.loops[0].segmentStyles).toEqual({ [bottom[0][0]]: style })
      }
    }
    // takes fresh ids from newId, never one in use
    {
      let next = 0
      const ids = ['r1', 'x1', 'x2', 'x3']
      const result = pieces(
        cutLoopsByPolyline([rect('r', 0, 0, 10, 10)], pts([5, -1], [5, 11]), {
          newId: () => ids[next++] ?? `z${next}`,
        }),
      )
      const all = result.flatMap((piece) => piece.loops[0].vertices.map((vertex) => vertex.id))
      expect(all).toEqual(expect.arrayContaining(['x1', 'x2']))
      expect(all.filter((id) => id === 'r1')).toHaveLength(1)
    }
    // cuts one arm of an L shape
    {
      const [big, small] = pieces(cutLoopsByPolyline([L()], pts([-1, 15], [11, 15])))
      expect(small.area).toBeCloseTo(50, 9)
      expect(big.area).toBeCloseTo(250, 9)
      expectWellFormed(big)
      expectWellFormed(small)
    }
    // cuts a U shape across both arms into three pieces
    {
      const result = pieces(cutLoopsByPolyline([U()], pts([-1, 15], [31, 15])))
      expect(result.map((piece) => piece.area)).toEqual([
        expect.closeTo(400, 9),
        expect.closeTo(50, 9),
        expect.closeTo(50, 9),
      ])
      result.forEach(expectWellFormed)
    }
    // cuts with a polyline that crosses the outline six times
    {
      // A zigzag down, up and down through the rectangle: four pieces.
      const result = pieces(
        cutLoopsByPolyline([rect('r', 0, 0, 30, 10)], pts([5, 15], [10, -5], [15, 15], [20, -5])),
      )
      expect(result).toHaveLength(4)
      expect(result.reduce((sum, piece) => sum + piece.area, 0)).toBeCloseTo(300, 9)
      result.forEach(expectWellFormed)
    }
    // cuts with an L-shaped polyline into a corner piece
    {
      const result = pieces(
        cutLoopsByPolyline([rect('r', 0, 0, 10, 10)], pts([4, -1], [4, 6], [11, 6])),
      )
      expect(result.map((piece) => piece.area)).toEqual([
        expect.closeTo(64, 9),
        expect.closeTo(36, 9),
      ])
      const corner = result[1]
      const cutCorner = Object.values(corner.vertexSources).find(
        (source) => !isInputSource(source) && source.pointIndex === 1,
      )
      expect(cutCorner).toEqual({ cut: true, pointIndex: 1 })
    }
    // cuts arcs exactly
    {
      // A square whose top edge bulges up by a half circle of radius 5.
      const dome: SketchChain = {
        id: 'd',
        closed: true,
        vertices: [
          { id: 'd0', x: 0, y: 0 },
          { id: 'd1', x: 10, y: 0 },
          { id: 'd2', x: 10, y: 10, curve: { kind: 'arc', bulge: 1 } },
          { id: 'd3', x: 0, y: 10 },
        ],
      }
      const whole = 100 + (Math.PI * 25) / 2
      expect(areaOf([dome])).toBeCloseTo(whole, 9)
      const result = pieces(cutLoopsByPolyline([dome], pts([3, -1], [3, 20])))
      expect(result[0].area + result[1].area).toBeCloseTo(whole, 9)
      for (const piece of result) {
        expectWellFormed(piece)
        const arcs = piece.loops[0].vertices.filter((vertex) => vertex.curve?.kind === 'arc')
        expect(arcs).toHaveLength(1)
        expect(Math.abs((arcs[0].curve as { bulge: number }).bulge)).toBeLessThan(1)
      }
    }
    // cuts a circle through its centre into two half disks
    {
      const result = pieces(cutLoopsByPolyline([circle('c', 0, 0, 5)], pts([-1, -8], [1, 8])))
      for (const piece of result) {
        expect(piece.area).toBeCloseTo((Math.PI * 25) / 2, 9)
        expectWellFormed(piece)
      }
    }
    // sends a hole the cut does not touch to the piece that contains it, kept exactly
    {
      const outer = rect('o', 0, 0, 20, 10)
      const hole = rect('h', 12, 3, 16, 7)
      const [big, small] = pieces(cutLoopsByPolyline([outer, hole], pts([8, -1], [8, 11])))
      expect(big.area).toBeCloseTo(120 - 16, 9)
      expect(small.area).toBeCloseTo(80, 9)
      expect(big.loops).toContain(hole)
      expect(big.inputLoops).toEqual([
        { loopIndex: 0, whole: false },
        { loopIndex: 1, whole: true },
      ])
      expect(small.inputLoops).toEqual([{ loopIndex: 0, whole: false }])
    }
    // shares a hole the cut crosses between the pieces
    {
      const outer = rect('o', 0, 0, 20, 10)
      const hole = rect('h', 8, 3, 12, 7)
      const result = pieces(cutLoopsByPolyline([outer, hole], pts([-1, 5], [21, 5])))
      expect(result.map((piece) => piece.area)).toEqual([
        expect.closeTo(92, 9),
        expect.closeTo(92, 9),
      ])
      for (const piece of result) {
        expectWellFormed(piece)
        expect(piece.loops).toHaveLength(1)
        expect(piece.inputLoops).toEqual([
          { loopIndex: 0, whole: false },
          { loopIndex: 1, whole: false },
        ])
      }
    }
    // cuts through vertices (a diagonal through two corners)
    {
      const result = pieces(cutLoopsByPolyline([rect('r', 0, 0, 10, 10)], pts([-1, -1], [11, 11])))
      expect(result.map((piece) => piece.area)).toEqual([
        expect.closeTo(50, 9),
        expect.closeTo(50, 9),
      ])
      for (const piece of result) {
        expectWellFormed(piece)
        expect(piece.loops[0].vertices.map((vertex) => vertex.id).sort()).toEqual(
          expect.arrayContaining(['r0', 'r2']),
        )
        expect(Object.values(piece.vertexSources).every(isInputSource)).toBe(true)
      }
    }
    // accepts ends on the outline within the tolerance
    {
      const square = rect('r', 0, 0, 10, 10)
      expect(pieces(cutLoopsByPolyline([square], pts([5, 0], [5, 10])))).toHaveLength(2)
      expect(
        pieces(cutLoopsByPolyline([square], pts([5, TOL / 2], [5, 10 - TOL / 2]))),
      ).toHaveLength(2)
      expect(cutLoopsByPolyline([square], pts([5, 0.01], [5, 11]))).toEqual({
        ok: false,
        key: 'open-end',
        points: [{ x: 5, y: 0.01 }],
      })
    }
    // refuses an end inside the filled part (open-end)
    {
      const outcome = cutLoopsByPolyline([rect('r', 0, 0, 10, 10)], pts([5, -1], [5, 5]))
      expect(outcome).toMatchObject({ ok: false, key: 'open-end', points: [{ x: 5, y: 5 }] })
    }
    // allows an end inside a hole only if the cut still separates
    {
      const outer = rect('o', 0, 0, 20, 10)
      const hole = rect('h', 8, 3, 12, 7)
      // A dead end into the hole: the ring is slit, not separated.
      expect(cutLoopsByPolyline([outer, hole], pts([-1, 5], [10, 5]))).toMatchObject({
        ok: false,
        key: 'no-separation',
      })
      // In from below and back out below through the hole: one piece between.
      const result = pieces(
        cutLoopsByPolyline([outer, hole], pts([9, -1], [9, 5], [11, 5], [11, -1])),
      )
      expect(result.map((piece) => piece.area)).toEqual([
        expect.closeTo(178, 9),
        expect.closeTo(6, 9),
      ])
    }
    // refuses a cut that never enters (misses) or leaves one piece (no-separation)
    {
      const square = rect('r', 0, 0, 10, 10)
      expect(cutLoopsByPolyline([square], pts([-5, -5], [-5, 15]))).toMatchObject({ key: 'misses' })
      expect(cutLoopsByPolyline([square], pts([-1, -1], [-1, 5]))).toMatchObject({ key: 'misses' })
      expect(cutLoopsByPolyline([square], pts([1, 1]))).toMatchObject({ key: 'misses' })
      // Touching a corner from outside only.
      expect(cutLoopsByPolyline([square], pts([-1, 1], [1, -1]))).toMatchObject({ key: 'misses' })
    }
    // refuses a cut along an edge (along-edge)
    {
      const outcome = cutLoopsByPolyline([rect('r', 0, 0, 10, 10)], pts([-5, 0], [5, 0], [5, 15]))
      expect(outcome).toMatchObject({ ok: false, key: 'along-edge' })
      if (!outcome.ok) expect(outcome.points).toEqual(expect.arrayContaining([{ x: 0, y: 0 }]))
    }
    // refuses a cut across a half-ellipse (half-ellipse)
    {
      const outcome = cutLoopsByPolyline([ellipse('e', 0, 0, 10, 0.5)], pts([0, -10], [0, 10]))
      expect(outcome).toMatchObject({ ok: false, key: 'half-ellipse' })
    }
    // refuses a piece below the area limit (too-small)
    {
      const square = rect('r', 0, 0, 10, 10)
      const outcome = cutLoopsByPolyline([square], pts([9.99, -1], [9.99, 11]), { minAreaMm2: 1 })
      expect(outcome).toMatchObject({ ok: false, key: 'too-small' })
      expect(pieces(cutLoopsByPolyline([square], pts([9.99, -1], [9.99, 11])))).toHaveLength(2)
    }
    // refuses invalid input loops
    {
      expect(
        cutLoopsByPolyline(
          [rect('a', 0, 0, 10, 10), rect('b', 5, 5, 15, 15)],
          pts([1, -1], [1, 20]),
        ),
      ).toMatchObject({ ok: false, key: 'invalid-loops' })
    }
    // keeps an untouched island with the largest piece, or on its own
    {
      const left = rect('a', 0, 0, 10, 10)
      const right = rect('b', 20, 0, 25, 10)
      const merged = pieces(cutLoopsByPolyline([left, right], pts([3, -1], [3, 11])))
      expect(merged).toHaveLength(2)
      expect(merged[0].area).toBeCloseTo(120, 9)
      expect(merged[0].loops).toContain(right)
      const separate = pieces(
        cutLoopsByPolyline([left, right], pts([3, -1], [3, 11]), { untouched: 'separate' }),
      )
      expect(separate.map((piece) => [piece.area, piece.cut])).toEqual([
        [expect.closeTo(70, 9), true],
        [expect.closeTo(50, 9), false],
        [expect.closeTo(30, 9), true],
      ])
    }
    // keeps an island inside an untouched hole with the piece holding the hole
    {
      const outer = rect('o', 0, 0, 40, 10)
      const hole = rect('h', 25, 1, 35, 9)
      const island = rect('i', 28, 3, 32, 7)
      const result = pieces(cutLoopsByPolyline([outer, hole, island], pts([5, -1], [5, 11])))
      expect(result[0].loops).toEqual(expect.arrayContaining([hole, island]))
      expect(result[0].area).toBeCloseTo(350 - 80 + 16, 9)
      expectWellFormed(result[0])
    }
    // splits a polyline that runs back over itself without trouble
    {
      const result = pieces(
        cutLoopsByPolyline([rect('r', 0, 0, 10, 10)], pts([5, -1], [5, 11], [5, 4], [5, 12])),
      )
      expect(result.map((piece) => piece.area)).toEqual([
        expect.closeTo(50, 9),
        expect.closeTo(50, 9),
      ])
    }
    // property: the pieces of random cuts add up to the original
    {
      const shapes: SketchChain[][] = [
        [L()],
        [U()],
        [rect('o', 0, 0, 20, 20), rect('h', 6, 6, 14, 14)],
        [circle('c', 10, 10, 8)],
        [rect('o', 0, 0, 20, 20), circle('h', 10, 10, 4)],
        [
          {
            id: 'd',
            closed: true,
            vertices: [
              { id: 'd0', x: 0, y: 0, curve: { kind: 'arc', bulge: -0.4 } },
              { id: 'd1', x: 20, y: 0 },
              { id: 'd2', x: 20, y: 20, curve: { kind: 'arc', bulge: 0.7 } },
              { id: 'd3', x: 0, y: 20 },
            ],
          },
        ],
      ]
      const next = random(7)
      let cuts = 0
      for (let round = 0; round < 300; round += 1) {
        const loops = shapes[round % shapes.length]
        const original = areaOf(loops)
        const angle = next() * Math.PI * 2
        const far = { x: 10 + 40 * Math.cos(angle), y: 10 + 40 * Math.sin(angle) }
        const back = { x: 10 - 40 * Math.cos(angle), y: 10 - 40 * Math.sin(angle) }
        const middle: XY[] = Array.from({ length: Math.floor(next() * 3) }, () => [
          -2 + next() * 24,
          -2 + next() * 24,
        ])
        const cut = [far, ...middle.map(([x, y]) => ({ x, y })), back]
        const outcome = cutLoopsByPolyline(loops, cut)
        if (!outcome.ok) {
          expect(['no-separation', 'misses', 'invalid-result']).toContain(outcome.key)
          continue
        }
        cuts += 1
        const total = outcome.pieces.reduce((sum, piece) => sum + piece.area, 0)
        expect(total).toBeCloseTo(original, 6)
        for (const piece of outcome.pieces) expectWellFormed(piece)
        for (let i = 1; i < outcome.pieces.length; i += 1)
          expect(outcome.pieces[i - 1].area).toBeGreaterThanOrEqual(outcome.pieces[i].area)
      }
      expect(cuts).toBeGreaterThan(200)
    }
  })
})

// ----- Add, subtract, intersect -----------------------------------------------------------------

describe('subtractLoops', () => {
  it('cuts a notch out of a corner, keeping vertex ids and edge provenance (+8 cases)', () => {
    // cuts a notch out of a corner, keeping vertex ids and edge provenance
    {
      const square = rect('r', 0, 0, 10, 10)
      const outcome = result(subtractLoops([square], rect('s', 6, 6, 15, 15)))
      expect(outcome.area).toBeCloseTo(100 - 16, 9)
      expect(outcome.changed).toBe(true)
      expectWellFormed(outcome)
      const ids = outcome.loops[0].vertices.map((vertex) => vertex.id)
      expect(ids).toEqual(expect.arrayContaining(['r0', 'r1', 'r3']))
      expect(ids).not.toContain('r2')
      expect(ids).toContain('s0')
      expect(outcome.vertexSources.s0).toEqual({
        cut: true,
        shapeIndex: 0,
        pointIndex: 0,
        vertexId: 's0',
      })
      const shapeEdges = Object.values(outcome.segmentSources).filter(
        (source) => !isInputSource(source),
      )
      expect(shapeEdges).toHaveLength(2)
      expect(shapeEdges.every((source) => source.reversed)).toBe(true)
    }
    // subtracts a notch snapped to the corner (shared edges)
    {
      const outcome = result(subtractLoops([rect('r', 0, 0, 10, 10)], rect('s', 5, 5, 10, 10)))
      expect(outcome.area).toBeCloseTo(75, 9)
      expect(outcome.loops).toHaveLength(1)
      expect(outcome.loops[0].vertices).toHaveLength(6)
      expectWellFormed(outcome)
    }
    // subtracts across the outline, leaving two parts
    {
      const outcome = result(subtractLoops([rect('r', 0, 0, 10, 10)], rect('s', 4, -1, 6, 11)))
      expect(outcome.loops).toHaveLength(2)
      expect(outcome.area).toBeCloseTo(80, 9)
      const ids = outcome.loops.map((loop) => loop.id)
      expect(ids).toContain('r')
      expect(ids).not.toContain('s')
      expectWellFormed(outcome)
    }
    // subtracts a shape inside the filled part as a hole, kept as drawn
    {
      const shape = rect('s', 2, 2, 4, 4)
      const square = rect('r', 0, 0, 10, 10)
      const outcome = result(subtractLoops([square], shape))
      expect(outcome.loops).toEqual([square, shape])
      expect(outcome.area).toBeCloseTo(96, 9)
    }
    // refuses a shape that removes nothing (no-overlap)
    {
      const square = rect('r', 0, 0, 10, 10)
      expect(subtractLoops([square], rect('s', 20, 0, 30, 10))).toMatchObject({ key: 'no-overlap' })
      expect(subtractLoops([square], rect('s', 10, 0, 20, 10))).toMatchObject({ key: 'no-overlap' })
      expect(subtractLoops([], rect('s', 10, 0, 20, 10))).toMatchObject({ key: 'no-overlap' })
      expect(subtractLoops([square, rect('h', 2, 2, 8, 8)], rect('s', 3, 3, 5, 5))).toMatchObject({
        key: 'no-overlap',
      })
    }
    // removes everything a shape covers
    {
      const outcome = result(subtractLoops([rect('r', 0, 0, 10, 10)], rect('s', -1, -1, 11, 11)))
      expect(outcome.loops).toEqual([])
      expect(outcome.area).toBe(0)
    }
    // subtracts a circle exactly
    {
      const outcome = result(subtractLoops([rect('r', 0, 0, 10, 10)], circle('c', 10, 10, 4)))
      expect(outcome.area).toBeCloseTo(100 - 4 * Math.PI, 9)
      const arcs = outcome.loops[0].vertices.filter((vertex) => vertex.curve?.kind === 'arc')
      expect(arcs).toHaveLength(1)
      expectWellFormed(outcome)
    }
    // refuses a half-ellipse it would split, and an invalid shape
    {
      expect(subtractLoops([rect('r', 0, 0, 10, 10)], ellipse('e', 10, 5, 3, 0.5))).toMatchObject({
        key: 'half-ellipse',
      })
      expect(
        subtractLoops(
          [rect('r', 0, 0, 10, 10)],
          chain('s', [
            [0, 0],
            [5, 5],
            [5, 0],
            [0, 5],
          ]),
        ),
      ).toMatchObject({ key: 'invalid-shape' })
    }
    // keeps loops the shape does not touch exactly
    {
      const left = rect('a', 0, 0, 10, 10)
      const right = rect('b', 20, 0, 30, 10)
      const outcome = result(subtractLoops([left, right], rect('s', 5, -1, 6, 11)))
      expect(outcome.loops).toContain(right)
      expect(outcome.inputLoops).toEqual([
        { loopIndex: 0, whole: false },
        { loopIndex: 1, whole: true },
      ])
    }
  })
})

describe('addLoops', () => {
  it('merges an overlapping rectangle into one outline', () => {
    const outcome = result(addLoops([rect('r', 0, 0, 10, 10)], rect('s', 5, 5, 15, 15)))
    expect(outcome.merged).toBe(true)
    expect(outcome.loops).toHaveLength(1)
    expect(outcome.loops[0].id).toBe('r')
    expect(outcome.area).toBeCloseTo(175, 9)
    expectWellFormed(outcome)
  })

  it('merges a rectangle sharing an edge', () => {
    const outcome = result(addLoops([rect('r', 0, 0, 10, 10)], rect('s', 10, 0, 20, 10)))
    expect(outcome.loops).toHaveLength(1)
    expect(outcome.area).toBeCloseTo(200, 9)
  })

  it('keeps an added arc exact', () => {
    const outcome = result(addLoops([rect('r', 0, 0, 10, 10)], circle('c', 10, 5, 3)))
    expect(outcome.area).toBeCloseTo(100 + (Math.PI * 9) / 2, 9)
    const arcs = outcome.loops[0].vertices.filter((vertex) => vertex.curve?.kind === 'arc')
    expect(arcs.length).toBeGreaterThanOrEqual(1)
    expectWellFormed(outcome)
  })

  it('appends a shape that meets no loop (even-odd), or merges it with union', () => {
    const square = rect('r', 0, 0, 10, 10)
    const inside = rect('s', 2, 2, 4, 4)
    const appended = result(addLoops([square], inside))
    expect(appended).toMatchObject({ merged: false, changed: true })
    expect(appended.loops).toEqual([square, inside])
    expect(appended.area).toBeCloseTo(96, 9)
    const outside = result(addLoops([square], rect('t', 20, 0, 30, 10)))
    expect(outside.area).toBeCloseTo(200, 9)
    const union = result(addLoops([square], inside, { noContact: 'union' }))
    expect(union).toMatchObject({ merged: true, changed: false })
    expect(union.loops).toEqual([square])
  })

  it('renames shape ids that collide with the loops', () => {
    const square = rect('r', 0, 0, 10, 10)
    const shape = rect('r', 5, 5, 15, 15)
    const outcome = result(addLoops([square], { ...shape, id: 'x' }))
    expectWellFormed(outcome)
    const disjoint = result(addLoops([square], rect('r', 20, 0, 30, 10)))
    expectWellFormed(disjoint)
    expect(disjoint.loops[0].id).toBe('r')
    expect(disjoint.loops[1].id).not.toBe('r')
    expect(disjoint.vertexSources[disjoint.loops[1].vertices[0].id]).toMatchObject({
      vertexId: 'r0',
    })
  })

  it('adds to an empty set', () => {
    const shape = rect('s', 0, 0, 1, 1)
    expect(result(addLoops([], shape)).loops).toEqual([shape])
  })
})

describe('intersectLoops', () => {
  it('clips loops to a shape', () => {
    const outcome = result(intersectLoops([L()], rect('s', 5, 5, 25, 25)))
    expect(outcome.area).toBeCloseTo(75 + 50, 9)
    expectWellFormed(outcome)
  })
})

describe('booleans, property', () => {
  it('area(add) = a + b − a∩b and area(subtract) = a − a∩b over random shapes', () => {
    const base: SketchChain[] = [L(), rect('h', 3, 3, 6, 6)]
    const a = areaOf(base)
    const next = random(11)
    let checked = 0
    for (let round = 0; round < 120; round += 1) {
      const shape =
        round % 2
          ? rect('s', -5 + next() * 20, -5 + next() * 20, 0, 0)
          : circle('s', -2 + next() * 24, -2 + next() * 24, 1 + next() * 8)
      if (round % 2) {
        const [x0, y0] = [shape.vertices[0].x, shape.vertices[0].y]
        const w = 1 + next() * 15,
          h = 1 + next() * 15
        shape.vertices = rect('s', x0, y0, x0 + w, y0 + h).vertices as SketchVertex[]
      }
      const b = areaOf([shape])
      const overlap = oracleIntersection(base, [shape])
      const exact = intersectLoops(base, shape)
      if (exact.ok) expect(exact.area).toBeCloseTo(overlap, 2)
      const added = addLoops(base, shape, { noContact: 'union' })
      if (added.ok) expect(added.area).toBeCloseTo(a + b - overlap, 2)
      else expect(added.key).toBe('invalid-result')
      const subtracted = subtractLoops(base, shape)
      if (subtracted.ok) {
        expect(subtracted.area).toBeCloseTo(a - overlap, 2)
        expectWellFormed(subtracted)
        checked += 1
      } else expect(['no-overlap', 'invalid-result']).toContain(subtracted.key)
      if (added.ok && exact.ok) expect(added.area + exact.area).toBeCloseTo(a + b, 6)
    }
    expect(checked).toBeGreaterThan(40)
  })
})

describe('splines in regions (SPL11, SPL14)', () => {
  // A 10 × 6 m outline whose bottom edge is an S-shaped spline.
  const outline = (): SketchChain => ({
    id: 's',
    closed: true,
    vertices: [
      {
        id: 's0',
        x: 0,
        y: 0,
        curve: {
          kind: 'spline',
          ...splineFromFitPoints([
            { x: 0, y: 0 },
            { x: 3000, y: -800 },
            { x: 7000, y: 800 },
            { x: 10000, y: 0 },
          ]),
        },
      },
      { id: 's1', x: 10000, y: 0 },
      { id: 's2', x: 10000, y: 6000 },
      { id: 's3', x: 0, y: 6000 },
    ],
  })

  it('cuts across the spline into pieces whose exact areas add up', () => {
    const whole = curvedLoopSignedArea(chainSegments(outline()))
    const result = pieces(cutLoopsByPolyline([outline()], pts([5200, -2000], [4800, 8000])))
    expect(result).toHaveLength(2)
    expect(result[0].area + result[1].area).toBeCloseTo(whole, 3)
    // The spline was split into two splines, one in each piece.
    for (const piece of result)
      expect(piece.loops[0].vertices.filter((v) => v.curve?.kind === 'spline')).toHaveLength(1)
  })
})
