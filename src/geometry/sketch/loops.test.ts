import Coordinate from 'jsts/org/locationtech/jts/geom/Coordinate.js'
import GeometryFactory, { type Polygon } from 'jsts/org/locationtech/jts/geom/GeometryFactory.js'
import OverlayOp from 'jsts/org/locationtech/jts/operation/overlay/OverlayOp.js'
import RelateOp from 'jsts/org/locationtech/jts/operation/relate/RelateOp.js'
import IsValidOp from 'jsts/org/locationtech/jts/operation/valid/IsValidOp.js'
import { describe, expect, it } from 'vitest'
import type { SketchLoop } from '../../model/sketch'
import { NUMERIC_TOLERANCE_MM as TOL } from '../../config/editor-policy'
import {
  analyzeChains,
  analyzeLoops,
  assembleLoops,
  filledPolygons,
  type LoopAnalysis,
  loopSignedArea,
  pointInLoop,
  type SketchChainInput,
} from './loops'
import { signedArea } from './segments'
import { flattenLoop } from './chains'
import { splineFromFitPoints } from './spline'

type XY = [number, number]
const loop = (id: string, points: XY[]): SketchLoop => ({
  id,
  vertices: points.map(([x, y], index) => ({ id: `${id}${index}`, x, y })),
})
const chain = (id: string, points: XY[], closed = false): SketchChainInput => ({
  ...loop(id, points),
  closed,
})
const square = (id: string, x: number, y: number, size: number): SketchLoop =>
  loop(id, [
    [x, y],
    [x + size, y],
    [x + size, y + size],
    [x, y + size],
  ])
const reversed = (l: SketchLoop): SketchLoop => ({ id: l.id, vertices: [...l.vertices].reverse() })
const kinds = (analysis: { errors: { kind: string }[] }) => analysis.errors.map((e) => e.kind)
const segmentKeys = (analysis: LoopAnalysis, kind: string) =>
  analysis.errors
    .find((e) => e.kind === kind)!
    .segments.map((s) => `${s.chainId}:${s.startVertexId}`)
    .sort()

describe('analyzeLoops valid fixtures', () => {
  it('single square', () => {
    const result = analyzeLoops([square('a', 0, 0, 1000)])
    expect(result.valid).toBe(true)
    expect(result.errors).toEqual([])
    expect(result.loops[0]).toMatchObject({ depth: 0, filled: true, area: 1e6, parentLoopId: null })
    expect(result.netArea).toBe(1e6)
  })

  it('square with hole', () => {
    const result = analyzeLoops([square('outer', 0, 0, 1000), square('hole', 250, 250, 500)])
    expect(result.valid).toBe(true)
    expect(result.loops.map((l) => [l.depth, l.filled, l.parentLoopId])).toEqual([
      [0, true, null],
      [1, false, 'outer'],
    ])
    expect(result.netArea).toBe(1e6 - 250000)
  })

  it('island inside a hole fills again', () => {
    const result = analyzeLoops([
      square('island', 400, 400, 200),
      square('outer', 0, 0, 1000),
      square('hole', 200, 200, 600),
    ])
    expect(result.valid).toBe(true)
    const byId = Object.fromEntries(result.loops.map((l) => [l.loop.id, l]))
    expect(byId.island).toMatchObject({ depth: 2, filled: true, parentLoopId: 'hole' })
    expect(byId.hole).toMatchObject({ depth: 1, filled: false, parentLoopId: 'outer' })
    expect(result.netArea).toBe(1e6 - 360000 + 40000)
    const polygons = filledPolygons(result)
    expect(polygons).toHaveLength(2)
    const outer = polygons.find((p) => p.holes.length === 1)!
    expect(signedArea(outer.shell)).toBeGreaterThan(0)
    expect(signedArea(outer.holes[0])).toBeLessThan(0)
    expect(polygons.find((p) => p.holes.length === 0)!.shell).toHaveLength(4)
  })

  it('two disjoint shells', () => {
    const result = analyzeLoops([square('a', 0, 0, 100), square('b', 500, 0, 100)])
    expect(result.valid).toBe(true)
    expect(result.loops.every((l) => l.depth === 0 && l.filled)).toBe(true)
    expect(result.netArea).toBe(20000)
    expect(filledPolygons(result)).toHaveLength(2)
  })

  it('is independent of loop order and winding', () => {
    const loops = [
      square('outer', 0, 0, 1000),
      square('hole', 200, 200, 600),
      square('island', 400, 400, 200),
    ]
    const reference = analyzeLoops(loops)
    const permutations = [
      [loops[2], loops[0], loops[1]],
      [reversed(loops[1]), loops[2], reversed(loops[0])],
      [loops[1], reversed(loops[2]), loops[0]],
    ]
    for (const order of permutations) {
      const result = analyzeLoops(order)
      expect(result.valid).toBe(true)
      expect(result.netArea).toBe(reference.netArea)
      const depth = Object.fromEntries(result.loops.map((l) => [l.loop.id, l.depth]))
      expect(depth).toEqual({ outer: 0, hole: 1, island: 2 })
    }
  })

  it('accepts collinear consecutive vertices (straight-through) and drops coincident ones', () => {
    const result = analyzeLoops([
      loop('a', [
        [0, 0],
        [500, 0],
        [1000, 0],
        [1000, 0 + TOL / 2],
        [1000, 1000],
        [0, 1000],
        [0, TOL / 3],
      ]),
    ])
    expect(result.valid).toBe(true)
    expect(result.loops[0].loop.vertices.map((v) => v.id)).toEqual(['a0', 'a1', 'a2', 'a4', 'a5'])
  })

  it('returns an empty error for no loops', () => {
    const result = analyzeLoops([])
    expect(result.valid).toBe(false)
    expect(kinds(result)).toEqual(['empty'])
  })
})

describe('analyzeLoops invalid fixtures', () => {
  it('self-crossing bow-tie reports both crossing segments (+10 cases)', () => {
    // self-crossing bow-tie reports both crossing segments
    {
      const result = analyzeLoops([
        loop('b', [
          [0, 0],
          [100, 100],
          [100, 0],
          [0, 100],
        ]),
      ])
      expect(result.valid).toBe(false)
      expect(kinds(result)).toContain('crossing')
      expect(segmentKeys(result, 'crossing')).toEqual(['b:b0', 'b:b2'])
      const crossing = result.errors.find((e) => e.kind === 'crossing')!
      expect(crossing.message).toBe('Highlighted lines cross')
      expect(crossing.points[0].x).toBeCloseTo(50)
      expect(crossing.points[0].y).toBeCloseTo(50)
    }
    // two loops crossing report every crossing segment
    {
      const result = analyzeLoops([square('a', 0, 0, 100), square('b', 50, 50, 100)])
      expect(kinds(result)).toEqual(['crossing'])
      expect(segmentKeys(result, 'crossing')).toEqual(['a:a1', 'a:a2', 'b:b0', 'b:b3'])
      expect(result.errors[0].points).toHaveLength(2)
    }
    // loops touching at a point
    {
      const result = analyzeLoops([square('a', 0, 0, 100), square('b', 100, 100, 100)])
      expect(kinds(result)).toEqual(['touching'])
      expect(result.errors[0].message).toBe('Highlighted loops touch')
      expect(segmentKeys(result, 'touching')).toEqual(['a:a1', 'a:a2', 'b:b0', 'b:b3'])
    }
    // a vertex lying on another loop edge touches
    {
      const result = analyzeLoops([
        square('a', 0, 0, 100),
        loop('t', [
          [100, 50],
          [200, 0],
          [200, 100],
        ]),
      ])
      expect(kinds(result)).toEqual(['touching'])
      expect(segmentKeys(result, 'touching')).toEqual(['a:a1', 't:t0', 't:t2'])
    }
    // self-touching figure eight reports self touch
    {
      const result = analyzeLoops([
        loop('f', [
          [0, 0],
          [100, 0],
          [100, 100],
          [200, 100],
          [200, 200],
          [100, 200],
          [100, 100],
          [0, 100],
        ]),
      ])
      expect(kinds(result)).toEqual(['touching'])
      expect(result.errors[0].message).toBe('Highlighted lines touch')
    }
    // shared edge between loops is an overlap
    {
      const result = analyzeLoops([square('a', 0, 0, 100), square('b', 100, 0, 100)])
      // The shared corners are explained by the overlap and not reported again as touching.
      expect(kinds(result)).toEqual(['overlap'])
      expect(segmentKeys(result, 'overlap')).toEqual(['a:a1', 'b:b3'])
      expect(result.errors.find((e) => e.kind === 'overlap')!.message).toBe(
        'Highlighted lines overlap',
      )
    }
    // partial collinear overlap
    {
      const result = analyzeLoops([square('a', 0, 0, 100), square('b', 100, 50, 100)])
      expect(kinds(result)).toContain('overlap')
      const overlap = result.errors.find((e) => e.kind === 'overlap')!
      expect(overlap.points.map((p) => p.y).sort((a, b) => a - b)).toEqual([50, 100])
    }
    // adjacent fold-back is an overlap
    {
      const result = analyzeLoops([
        loop('k', [
          [0, 0],
          [100, 0],
          [50, 0],
          [50, 100],
        ]),
      ])
      expect(kinds(result)).toContain('overlap')
      expect(segmentKeys(result, 'overlap')).toEqual(['k:k0', 'k:k1'])
    }
    // zero-area sliver
    {
      const result = analyzeLoops([
        loop('z', [
          [0, 0],
          [1000, 0],
          [500, TOL / 10],
        ]),
      ])
      expect(kinds(result)).toContain('zero-area')
      expect(segmentKeys(result, 'zero-area')).toEqual(['z:z0', 'z:z1', 'z:z2'])
    }
    // too few vertices after normalization
    {
      const result = analyzeLoops([
        loop('p', [
          [0, 0],
          [100, 0],
          [100, TOL / 2],
        ]),
      ])
      expect(kinds(result)).toEqual(['too-few-vertices'])
    }
    // reports all errors at once, in priority order
    {
      const result = analyzeLoops([
        square('a', 0, 0, 100),
        square('b', 50, 50, 100),
        square('c', 500, 0, 100),
        square('d', 600, 0, 100),
      ])
      expect(kinds(result)).toEqual(['crossing', 'overlap'])
    }
  })
})

describe('tolerance edge cases', () => {
  it('gap just above tolerance is valid, at tolerance touches', () => {
    expect(analyzeLoops([square('a', 0, 0, 100), square('b', 100 + 2 * TOL, 0, 100)]).valid).toBe(
      true,
    )
    const near = analyzeLoops([
      square('a', 0, 0, 100),
      loop('t', [
        [100 + TOL / 2, 50],
        [200, 0],
        [200, 100],
      ]),
    ])
    expect(kinds(near)).toEqual(['touching'])
  })

  it('a thin but real loop is not zero area', () => {
    const result = analyzeLoops([
      loop('t', [
        [0, 0],
        [1000, 0],
        [1000, 0.001],
        [0, 0.001],
      ]),
    ])
    expect(result.valid).toBe(true)
    expect(result.netArea).toBeCloseTo(1)
  })

  it('nested loop close to but not touching its parent', () => {
    const result = analyzeLoops([square('o', 0, 0, 100), square('h', 3 * TOL, 3 * TOL, 50)])
    expect(result.valid).toBe(true)
    expect(result.loops[1].depth).toBe(1)
  })
})

describe('assembleLoops', () => {
  it('passes closed chains through with their IDs (+7 cases)', () => {
    // passes closed chains through with their IDs
    {
      const result = assembleLoops([
        chain(
          'c',
          [
            [0, 0],
            [10, 0],
            [10, 10],
          ],
          true,
        ),
      ])
      expect(result.errors).toEqual([])
      expect(result.loops).toEqual([
        loop('c', [
          [0, 0],
          [10, 0],
          [10, 10],
        ]),
      ])
    }
    // joins separate chains into one loop, reversing as needed
    {
      const result = assembleLoops([
        chain('a', [
          [0, 0],
          [100, 0],
          [100, 100],
        ]),
        // Drawn backwards relative to the loop direction, ends within tolerance.
        chain('b', [
          [0, 0 + TOL / 2],
          [0, 100],
          [100, 100 + TOL / 2],
        ]),
      ])
      expect(result.errors).toEqual([])
      expect(result.loops).toHaveLength(1)
      const [joined] = result.loops
      expect(joined.id).toBe('a')
      expect(joined.vertices.map((v) => v.id)).toEqual(['a0', 'a1', 'a2', 'b1'])
      expect(joined.vertices[2]).toEqual({ id: 'a2', x: 100, y: 100 })
      expect(result.mergedVertexIds).toEqual({ b2: 'a2', b0: 'a0' })
      // b's segments are walked in reverse: segment a2→b1 is b's segment starting at b1.
      expect(result.segmentSources.a).toEqual({
        a0: { chainId: 'a', startVertexId: 'a0' },
        a1: { chainId: 'a', startVertexId: 'a1' },
        a2: { chainId: 'b', startVertexId: 'b1' },
        b1: { chainId: 'b', startVertexId: 'b0' },
      })
    }
    // closes an open chain whose ends coincide
    {
      const result = assembleLoops([
        chain('a', [
          [0, 0],
          [100, 0],
          [100, 100],
          [0, 0],
        ]),
      ])
      expect(result.errors).toEqual([])
      expect(result.loops[0].vertices.map((v) => v.id)).toEqual(['a0', 'a1', 'a2'])
      expect(result.mergedVertexIds).toEqual({ a3: 'a0' })
    }
    // reports loose ends of an open chain
    {
      const result = assembleLoops([
        chain('a', [
          [0, 0],
          [100, 0],
          [100, 100],
        ]),
      ])
      expect(result.loops).toEqual([])
      expect(result.errors).toHaveLength(1)
      expect(result.errors[0]).toMatchObject({
        kind: 'open-chain',
        message: 'Lines must form closed loops',
        points: [
          { x: 0, y: 0 },
          { x: 100, y: 100 },
        ],
      })
      expect(result.errors[0].segments).toEqual([
        { chainId: 'a', startVertexId: 'a0' },
        { chainId: 'a', startVertexId: 'a1' },
      ])
    }
    // reports a T branch with all segments at the node
    {
      const result = assembleLoops([
        chain('a', [
          [0, 0],
          [100, 0],
        ]),
        chain('b', [
          [100, 0],
          [200, 0],
        ]),
        chain('c', [
          [100, 0],
          [100, 100],
        ]),
      ])
      const branch = result.errors.find((e) => e.kind === 'branch')!
      expect(branch.points).toEqual([{ x: 100, y: 0 }])
      expect(branch.segments.map((s) => s.chainId).sort()).toEqual(['a', 'b', 'c'])
      expect(result.errors.map((e) => e.kind)).toEqual(['open-chain', 'branch'])
    }
    // keeps valid loops while reporting others
    {
      const result = assembleLoops([
        chain(
          's',
          [
            [0, 0],
            [10, 0],
            [10, 10],
          ],
          true,
        ),
        chain('o', [
          [50, 0],
          [60, 0],
        ]),
      ])
      expect(result.loops.map((l) => l.id)).toEqual(['s'])
      expect(result.errors.map((e) => e.kind)).toEqual(['open-chain'])
    }
    // rejects two-vertex loops
    {
      const result = assembleLoops([
        chain('a', [
          [0, 0],
          [10, 0],
        ]),
        chain('b', [
          [10, 0],
          [0, 0],
        ]),
      ])
      expect(result.errors.map((e) => e.kind)).toEqual(['too-few-vertices'])
    }
    // assembled loop order does not depend on chain winding
    {
      const forward = analyzeChains([
        chain('a', [
          [0, 0],
          [100, 0],
          [100, 100],
        ]),
        chain('b', [
          [100, 100],
          [0, 100],
          [0, 0],
        ]),
      ])
      const flipped = analyzeChains([
        chain('b', [
          [0, 0],
          [0, 100],
          [100, 100],
        ]),
        chain('a', [
          [100, 100],
          [100, 0],
          [0, 0],
        ]),
      ])
      expect(forward.valid && flipped.valid).toBe(true)
      expect(forward.netArea).toBe(flipped.netArea)
    }
  })
})

describe('analyzeChains', () => {
  it('maps loop errors back to the source chain segments', () => {
    // Bow-tie made of two chains; the second is walked in reverse.
    const result = analyzeChains([
      chain('a', [
        [0, 0],
        [100, 100],
        [100, 0],
      ]),
      chain('b', [
        [0, 0],
        [0, 100],
        [100, 0],
      ]),
    ])
    expect(result.valid).toBe(false)
    const crossing = result.errors.find((e) => e.kind === 'crossing')!
    expect(crossing.segments.map((s) => `${s.chainId}:${s.startVertexId}`).sort()).toEqual([
      'a:a0',
      'b:b1',
    ])
  })

  it('does not add an empty error on top of assembly errors', () => {
    const result = analyzeChains([
      chain('a', [
        [0, 0],
        [1, 0],
      ]),
    ])
    expect(kinds(result)).toEqual(['open-chain'])
  })
})

// Independent cross-check with jsts (not the source of highlights).
const factory = new GeometryFactory()
const ring = (l: SketchLoop) =>
  factory.createLinearRing([...l.vertices, l.vertices[0]].map((v) => new Coordinate(v.x, v.y)))
const relateIntersects = (a: unknown, b: unknown) =>
  (RelateOp as unknown as { intersects(a: unknown, b: unknown): boolean }).intersects(a, b)
const symDifference = (a: unknown, b: unknown) =>
  (OverlayOp as unknown as { symDifference(a: unknown, b: unknown): Polygon }).symDifference(a, b)

function jstsCheck(loops: SketchLoop[]): { valid: boolean; evenOddArea: number } {
  const rings = loops.map(ring)
  const polygons = rings.map((r) => factory.createPolygon(r, []))
  let valid = polygons.every((p) => IsValidOp.isValid(p) && p.getArea() > 0)
  for (let i = 0; valid && i < rings.length; i += 1)
    for (let j = i + 1; j < rings.length; j += 1)
      if (relateIntersects(rings[i], rings[j])) valid = false
  let fill: Polygon | undefined
  if (valid) for (const polygon of polygons) fill = fill ? symDifference(fill, polygon) : polygon
  return { valid, evenOddArea: fill?.getArea() ?? 0 }
}

describe('jsts cross-check', () => {
  const fixtures: Record<string, SketchLoop[]> = {
    square: [square('a', 0, 0, 1000)],
    hole: [square('o', 0, 0, 1000), square('h', 250, 250, 500)],
    island: [square('o', 0, 0, 1000), square('h', 200, 200, 600), square('i', 400, 400, 200)],
    disjoint: [square('a', 0, 0, 100), square('b', 500, 0, 100)],
    concave: [
      loop('l', [
        [0, 0],
        [300, 0],
        [300, 100],
        [100, 100],
        [100, 300],
        [0, 300],
      ]),
      reversed(square('h', 20, 20, 50)),
    ],
    bowTie: [
      loop('b', [
        [0, 0],
        [100, 100],
        [100, 0],
        [0, 100],
      ]),
    ],
    crossing: [square('a', 0, 0, 100), square('b', 50, 50, 100)],
    touchingPoint: [square('a', 0, 0, 100), square('b', 100, 100, 100)],
    touchingEdge: [
      square('a', 0, 0, 100),
      loop('t', [
        [100, 50],
        [200, 0],
        [200, 100],
      ]),
    ],
    sharedEdge: [square('a', 0, 0, 100), square('b', 100, 0, 100)],
    overlap: [square('a', 0, 0, 100), square('b', 100, 50, 100)],
    holeTouchingShell: [square('o', 0, 0, 100), square('h', 0, 20, 50)],
    foldBack: [
      loop('k', [
        [0, 0],
        [100, 0],
        [50, 0],
        [50, 100],
      ]),
    ],
  }
  for (const [name, loops] of Object.entries(fixtures))
    it(`agrees on ${name}`, () => {
      const ours = analyzeLoops(loops),
        theirs = jstsCheck(loops)
      expect(ours.valid).toBe(theirs.valid)
      if (ours.valid) expect(ours.netArea).toBeCloseTo(theirs.evenOddArea, 6)
    })
})

describe('loops with a spline edge', () => {
  // The bottom edge runs below the chord, then above it (an S-curve).
  const fits: { x: number; y: number }[] = [
    { x: 0, y: 0 },
    { x: 3000, y: -800 },
    { x: 7000, y: 800 },
    { x: 10000, y: 0 },
  ]
  const shape: SketchLoop = {
    id: 's',
    vertices: [
      { id: 's0', x: 0, y: 0, curve: { kind: 'spline', ...splineFromFitPoints(fits) } },
      { id: 's1', x: 10000, y: 0 },
      { id: 's2', x: 10000, y: 6000 },
      { id: 's3', x: 0, y: 6000 },
    ],
  }

  it('is a valid loop with the exact area, and contains points by the curve, not the chord', () => {
    const analysis = analyzeLoops([shape])
    expect(analysis.valid).toBe(true)
    const flat = signedArea(flattenLoop(shape.vertices))
    expect(Math.abs(loopSignedArea(shape.vertices) - flat) / flat).toBeLessThan(1e-4)
    // Below the chord where the spline dips: inside; above the chord where it rises: outside.
    expect(pointInLoop({ x: 3000, y: -400 }, shape.vertices)).toBe(true)
    expect(pointInLoop({ x: 7000, y: 400 }, shape.vertices)).toBe(false)
    expect(pointInLoop({ x: 7000, y: 1500 }, shape.vertices)).toBe(true)
  })

  it('reports a line crossing the spline', () => {
    const crossing = loop('x', [
      [5000, -2000],
      [5200, -2000],
      [5200, 2000],
      [5000, 2000],
    ])
    expect(kinds(analyzeLoops([shape, crossing]))).toContain('crossing')
  })
})
