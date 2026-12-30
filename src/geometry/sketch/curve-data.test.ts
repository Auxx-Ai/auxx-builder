/**
 * Curves in the chain and loop operations: the per-segment data hooks of CRV-0 with
 * `SketchVertex.curve`, flattening, and loop validity, area and nesting on the true curves.
 */
import { describe, expect, it } from 'vitest'
import type { SketchCurve, SketchLoop, SketchVertex } from '../../model/sketch'
import {
  chainSegments,
  deleteVertex,
  flattenChain,
  flattenLoop,
  HALF_ELLIPSE_SPLIT_MESSAGE,
  insertVertex,
  joinChains,
  mirrorSegmentData,
  reverseChain,
  SegmentSplitRefusedError,
  segmentSplitRefusal,
  setChainClosed,
  splitChainAtPoint,
  type SketchChain,
  vertexAtPoint,
} from './chains'
import { arcGeometry, curveLength, curvePointAt, type CurveSegment } from './curves'
import {
  analyzeChains,
  analyzeLoops,
  assembleLoops,
  filledPolygons,
  loopSignedArea,
  pointInLoop,
} from './loops'
import { distance, pointInPolygon } from './segments'

const arc = (bulge: number): SketchCurve => ({ kind: 'arc', bulge })
const ellipse = (ratio: number, side: 1 | -1): SketchCurve => ({
  kind: 'half-ellipse',
  ratio,
  side,
})
const vx = (id: string, x: number, y: number, curve?: SketchCurve): SketchVertex =>
  curve ? { id, x, y, curve } : { id, x, y }
const chain = (vertices: SketchVertex[], closed = false, id = 'c'): SketchChain => ({
  id,
  vertices,
  closed,
})
/** A circle of radius r about (cx, cy): two vertices, two counterclockwise half-circle arcs. */
const circle = (id: string, cx: number, cy: number, r: number): SketchLoop => ({
  id,
  vertices: [vx(`${id}1`, cx + r, cy, arc(1)), vx(`${id}2`, cx - r, cy, arc(1))],
})
const square = (id: string, x0: number, y0: number, size: number): SketchLoop => ({
  id,
  vertices: [
    vx(`${id}1`, x0, y0),
    vx(`${id}2`, x0 + size, y0),
    vx(`${id}3`, x0 + size, y0 + size),
    vx(`${id}4`, x0, y0 + size),
  ],
})
const curvesOf = (vertices: readonly SketchVertex[]) =>
  Object.fromEntries(vertices.filter((v) => v.curve).map((v) => [v.id, v.curve]))
let next = 0
const newId = () => `n${next++}`

describe('segments carry their curve', () => {
  it('chainSegments gives each segment the curve of its start vertex', () => {
    const segments = chainSegments(chain([vx('a', 0, 0, arc(0.5)), vx('b', 10, 0), vx('c', 20, 0)]))
    expect(segments.map((s) => s.curve)).toEqual([arc(0.5), undefined])
    expect('curve' in segments[1]).toBe(false)
  })

  it('reverse moves each curve to the segment’s new start vertex and flips it', () => {
    const open = chain([vx('a', 0, 0, arc(0.5)), vx('b', 10, 0, ellipse(0.3, 1)), vx('c', 20, 0)])
    const reversed = reverseChain(open)
    expect(reversed.vertices.map((v) => v.id)).toEqual(['c', 'b', 'a'])
    expect(curvesOf(reversed.vertices)).toEqual({ c: ellipse(0.3, -1), b: arc(-0.5) })
    expect(reverseChain(reversed)).toEqual(open)
    // The reversed segments draw the same points.
    const before = chainSegments(open)[0],
      after = chainSegments(reversed)[1]
    expect(distance(curvePointAt(before, 0.3), curvePointAt(after, 0.7))).toBeLessThan(1e-9)
  })

  it('reverse of a closed loop flips every curve, the closing one included', () => {
    const loop = chain(circle('k', 0, 0, 100).vertices, true)
    const reversed = reverseChain(loop)
    expect(reversed.vertices.map((v) => [v.id, v.curve])).toEqual([
      ['k2', arc(-1)],
      ['k1', arc(-1)],
    ])
  })

  it('join reverses the second chain with its curves and moves its first curve onto the merged end', () => {
    const a = chain([vx('a1', 0, 0), vx('a2', 10, 0)], false, 'a')
    // b ends at a's end, so it is reversed before appending.
    const b = chain([vx('b1', 20, 10, arc(0.25)), vx('b2', 10, 0)], false, 'b')
    const { chain: joined } = joinChains(a, b, newId)
    expect(joined.vertices.map((v) => [v.id, v.curve])).toEqual([
      ['a1', undefined],
      ['a2', arc(-0.25)],
      ['b1', undefined],
    ])
  })

  it('assembled loops keep curves, flipped where a chain is walked backwards', () => {
    const first = chain([vx('p', 0, 0, arc(0.5)), vx('q', 100, 0)], false, 'one')
    // Drawn from p's point to q's, bulging the other way: walked backwards (q → p) in the loop.
    const second = chain([vx('r', 0, 0, arc(-0.5)), vx('s', 100, 0)], false, 'two')
    const { loops, errors } = assembleLoops([first, second])
    expect(errors).toEqual([])
    expect(loops[0].vertices.map((v) => [v.id, v.curve])).toEqual([
      ['p', arc(0.5)],
      ['q', arc(0.5)],
    ])
    expect(analyzeLoops(loops).valid).toBe(true)
  })

  it('a reflection flips the curve and keeps its vertex', () => {
    expect(mirrorSegmentData(vx('a', 0, 0, arc(0.4)))).toEqual(vx('a', 0, 0, arc(-0.4)))
    expect(mirrorSegmentData(vx('a', 0, 0, ellipse(2, 1)))).toEqual(vx('a', 0, 0, ellipse(2, -1)))
    expect(mirrorSegmentData(vx('a', 0, 0))).toEqual(vx('a', 0, 0))
  })
})

describe('inserting into and merging curved segments', () => {
  const quarter = () => chain([vx('a', 100, 0, arc(Math.tan(Math.PI / 8))), vx('b', 0, 100)])

  it('splits an arc into two arcs of the same circle through the inserted vertex', () => {
    const original = chainSegments(quarter())[0]
    const geometry = arcGeometry(
      original.start,
      original.end,
      (original.curve as Extract<SketchCurve, { kind: 'arc' }>).bulge,
    )!
    // Picked off the curve: the vertex goes to the nearest curve point.
    const split = insertVertex(quarter(), 'a', { x: 80, y: 80 }, 'm')
    const [first, second] = chainSegments(split)
    expect(split.vertices.map((v) => v.id)).toEqual(['a', 'm', 'b'])
    const m = split.vertices[1]
    expect(distance(m, geometry.center)).toBeCloseTo(geometry.radius, 9)
    expect(m.x).toBeCloseTo(m.y, 9)
    for (const piece of [first, second]) {
      expect(piece.curve?.kind).toBe('arc')
      const g = arcGeometry(
        piece.start,
        piece.end,
        (piece.curve as Extract<SketchCurve, { kind: 'arc' }>).bulge,
      )!
      expect(distance(g.center, geometry.center)).toBeLessThan(1e-9)
      expect(g.radius).toBeCloseTo(geometry.radius, 9)
    }
    expect(curveLength(first) + curveLength(second)).toBeCloseTo(curveLength(original), 9)
  })

  it('vertexAtPoint and Split land on the curve, not on its chord', () => {
    const at = vertexAtPoint(quarter(), { startVertexId: 'a', point: { x: 72, y: 70 } }, 'm')
    expect(at.inserted).toBe(true)
    const m = at.chain.vertices[1]
    expect(Math.hypot(m.x, m.y)).toBeCloseTo(100, 9)
    const pieces = splitChainAtPoint(
      quarter(),
      { startVertexId: 'a', point: { x: 71, y: 71 } },
      { newChainId: 'second', newVertexId: newId },
    )
    expect(pieces.map((piece) => piece.vertices.length)).toEqual([2, 2])
    expect(pieces.every((piece) => piece.vertices[0].curve?.kind === 'arc')).toBe(true)
    expect(pieces.every((piece) => piece.vertices[1].curve === undefined)).toBe(true)
  })

  it('refuses to split a half-ellipse, with a reason for the UI', () => {
    const oval = chain([vx('a', 0, 0, ellipse(0.5, 1)), vx('b', 100, 0)])
    expect(segmentSplitRefusal(oval, 'a')).toBe(HALF_ELLIPSE_SPLIT_MESSAGE)
    expect(segmentSplitRefusal(quarter(), 'a')).toBeNull()
    expect(segmentSplitRefusal(oval, 'b')).toBeNull()
    expect(() => insertVertex(oval, 'a', { x: 50, y: -25 }, 'm')).toThrow(SegmentSplitRefusedError)
    expect(() =>
      splitChainAtPoint(
        oval,
        { startVertexId: 'a', point: { x: 50, y: -25 } },
        { newChainId: 'x', newVertexId: newId },
      ),
    ).toThrow(HALF_ELLIPSE_SPLIT_MESSAGE)
  })

  it('a deleted vertex merges its two segments into a straight one', () => {
    const open = chain([
      vx('a', 0, 0, arc(0.5)),
      vx('b', 10, 0, arc(0.5)),
      vx('c', 20, 0, ellipse(1, 1)),
      vx('d', 30, 0),
    ])
    const merged = deleteVertex(open, 'b')!
    expect(curvesOf(merged.vertices)).toEqual({ c: ellipse(1, 1) })
    // Deleting an open end drops its segment and leaves the rest.
    expect(curvesOf(deleteVertex(open, 'a')!.vertices)).toEqual({ b: arc(0.5), c: ellipse(1, 1) })
  })

  it('a closed chain with a curve keeps two vertices; a circle cannot lose one', () => {
    const three = chain([vx('a', 0, 0, arc(1)), vx('b', 100, 0, arc(0.3)), vx('c', 50, 80)], true)
    const two = deleteVertex(three, 'c')!
    // b → a merged straight, a → b keeps its arc: a half disc.
    expect(two.vertices.map((v) => [v.id, v.curve])).toEqual([
      ['a', arc(1)],
      ['b', undefined],
    ])
    expect(deleteVertex(chain(circle('k', 0, 0, 10).vertices, true), 'k1')).toBeNull()
    const straight = chain([vx('a', 0, 0), vx('b', 100, 0), vx('c', 50, 80)], true)
    expect(deleteVertex(straight, 'c')).toBeNull()
  })

  it('closing a two-vertex chain needs a curve', () => {
    const curved = setChainClosed(chain([vx('a', 0, 0, arc(1)), vx('b', 100, 0)]), true)
    expect(curved.closed).toBe(true)
    expect(() => setChainClosed(chain([vx('a', 0, 0), vx('b', 100, 0)]), true)).toThrow()
  })
})

describe('flattening', () => {
  it('flattens a circle into a ring on the circle through both vertices', () => {
    const ring = flattenLoop(circle('k', 50, 20, 1000).vertices)
    expect(ring.length).toBeGreaterThan(20)
    expect(ring[0]).toEqual({ x: 1050, y: 20 })
    expect(ring).toContainEqual({ x: -950, y: 20 })
    // No closing duplicate.
    expect(distance(ring[0], ring.at(-1)!)).toBeGreaterThan(1)
    for (const point of ring) expect(distance(point, { x: 50, y: 20 })).toBeCloseTo(1000, 6)
  })

  it('keeps straight chains as they are and ends an open chain at its last vertex', () => {
    const vertices = [vx('a', 0, 0), vx('b', 10, 0)]
    expect(flattenChain({ vertices, closed: false })).toBe(vertices)
    const points = flattenChain(chain([vx('a', 0, 0, arc(0.5)), vx('b', 100, 0), vx('c', 100, 50)]))
    expect(points[0]).toEqual({ x: 0, y: 0 })
    expect(points.at(-1)).toEqual({ x: 100, y: 50 })
    expect(points.at(-2)).toEqual({ x: 100, y: 0 })
    expect(points.length).toBeGreaterThan(4)
  })
})

describe('loops with curves', () => {
  it('a circle of two arcs is a valid loop of area πr² (+8 cases)', () => {
    // a circle of two arcs is a valid loop of area πr²
    {
      const analysis = analyzeLoops([circle('k', 0, 0, 500)])
      expect(analysis.errors).toEqual([])
      expect(analysis.loops[0].area).toBeCloseTo(Math.PI * 500 ** 2, 6)
      expect(loopSignedArea(circle('k', 0, 0, 500).vertices)).toBeGreaterThan(0)
      // Reversed: the same area, clockwise.
      const reversed = reverseChain(chain(circle('k', 0, 0, 500).vertices, true))
      expect(loopSignedArea(reversed.vertices)).toBeCloseTo(-Math.PI * 500 ** 2, 6)
    }
    // a half disc of one arc and its diameter is valid; two straight vertices are too few
    {
      const half = analyzeLoops([
        { id: 'd', vertices: [vx('a', -100, 0, arc(1)), vx('b', 100, 0)] },
      ])
      expect(half.valid).toBe(true)
      expect(half.loops[0].area).toBeCloseTo((Math.PI * 100 ** 2) / 2, 6)
      const flat = analyzeLoops([{ id: 'd', vertices: [vx('a', -100, 0), vx('b', 100, 0)] }])
      expect(flat.errors.map((e) => e.kind)).toEqual(['too-few-vertices'])
      const closed = analyzeChains([chain([vx('a', 0, 0), vx('b', 100, 0)], true)])
      expect(closed.errors.map((e) => e.kind)).toEqual(['too-few-vertices'])
    }
    // an ellipse of two half-ellipses is valid with area πab
    {
      const loop = {
        id: 'e',
        vertices: [vx('a', 300, 0, ellipse(0.5, 1)), vx('b', -300, 0, ellipse(0.5, 1))],
      }
      const analysis = analyzeLoops([loop])
      expect(analysis.valid).toBe(true)
      expect(analysis.loops[0].area).toBeCloseTo(Math.PI * 300 * 150, 6)
    }
    // reports a figure-eight of arcs that cross each other
    {
      const bowTie = {
        id: 'eight',
        vertices: [
          vx('a', 0, 0, arc(0.1)),
          vx('c', 1000, 1000),
          vx('b', 1000, 0, arc(0.1)),
          vx('d', 0, 1000),
        ],
      }
      const analysis = analyzeLoops([bowTie])
      expect(analysis.valid).toBe(false)
      const crossing = analysis.errors.find((error) => error.kind === 'crossing')!
      expect(crossing.segments).toEqual([
        { chainId: 'eight', startVertexId: 'a' },
        { chainId: 'eight', startVertexId: 'b' },
      ])
    }
    // reports an arc crossing an edge of its own loop although no vertex does
    {
      // A 1000 × 300 rectangle whose bottom edge is a half circle bulging up through the top edge.
      const loop = {
        id: 'r',
        vertices: [vx('a', 0, 0, arc(-1)), vx('b', 1000, 0), vx('c', 1000, 300), vx('d', 0, 300)],
      }
      const analysis = analyzeLoops([loop])
      expect(analysis.errors.map((e) => e.kind)).toContain('crossing')
      // The flattened ring would say the same, but the vertices alone are a valid rectangle.
      const straight = analyzeLoops([
        { id: 'r', vertices: loop.vertices.map(({ id, x, y }) => ({ id, x, y })) },
      ])
      expect(straight.valid).toBe(true)
    }
    // reports an arc crossing an edge of another loop although no vertex does
    {
      const left = square('s', 0, 0, 1000)
      // The neighbour's left edge (drawn downwards) bulges 250 mm into the square.
      const right = {
        id: 'n',
        vertices: [
          vx('n1', 1100, 0),
          vx('n2', 2000, 0),
          vx('n3', 2000, 1000),
          vx('n4', 1100, 1000, arc(0.5)),
        ],
      }
      const analysis = analyzeLoops([left, right])
      const crossing = analysis.errors.find((error) => error.kind === 'crossing')!
      expect(crossing.segments).toContainEqual({ chainId: 'n', startVertexId: 'n4' })
      expect(crossing.segments).toContainEqual({ chainId: 's', startVertexId: 's2' })
      expect(
        analyzeLoops([
          left,
          { ...right, vertices: right.vertices.map((v) => ({ ...v, curve: undefined })) },
        ]).valid,
      ).toBe(true)
    }
    // nests a circle hole in a square and fills the flattened rings
    {
      const analysis = analyzeLoops([square('s', 0, 0, 4000), circle('h', 2000, 2000, 500)])
      expect(analysis.errors).toEqual([])
      const hole = analysis.loops.find((entry) => entry.loop.id === 'h')!
      expect([hole.depth, hole.filled, hole.parentLoopId]).toEqual([1, false, 's'])
      expect(analysis.netArea).toBeCloseTo(4000 ** 2 - Math.PI * 500 ** 2, 4)
      const [polygon] = filledPolygons(analysis)
      expect(polygon.shell).toHaveLength(4)
      expect(polygon.holes[0].length).toBeGreaterThan(20)
    }
    // nests a circle within half a millimetre of its outer circle exactly (not by the flattened ring)
    {
      const outer = circle('o', 0, 0, 1000)
      const inner = circle('i', 0, 0, 999.7)
      // A point of the inner circle off the axis: inside the true outer circle, outside its
      // flattened ring (whose chords cut up to 0.5 mm inside the circle).
      const probe = { x: 999.7 * Math.cos(0.05), y: 999.7 * Math.sin(0.05) }
      expect(pointInLoop(probe, outer.vertices)).toBe(true)
      expect(pointInPolygon(probe, flattenLoop(outer.vertices))).toBe(false)
      const analysis = analyzeLoops([outer, inner])
      expect(analysis.errors).toEqual([])
      expect(analysis.loops.find((entry) => entry.loop.id === 'i')!.depth).toBe(1)
    }
    // a circle touching a square from inside is reported
    {
      const analysis = analyzeLoops([square('s', 0, 0, 1000), circle('c', 500, 500, 500)])
      expect(analysis.errors.map((e) => e.kind)).toEqual(['touching'])
    }
  })
})

describe('point in a curved loop', () => {
  it('follows the caps of arcs bulging out and in', () => {
    // A square whose bottom edge bulges out (down) and whose top edge bulges in (down too).
    const loop = [
      vx('a', 0, 0, arc(0.5)),
      vx('b', 1000, 0),
      vx('c', 1000, 1000, arc(-0.5)),
      vx('d', 0, 1000),
    ]
    expect(pointInLoop({ x: 500, y: -100 }, loop)).toBe(true)
    expect(pointInLoop({ x: 500, y: 900 }, loop)).toBe(false)
    expect(pointInLoop({ x: 500, y: 500 }, loop)).toBe(true)
    const segment: CurveSegment = chainSegments(chain(loop, true))[0]
    expect(curvePointAt(segment, 0.5).y).toBeCloseTo(-250, 9)
  })
})
