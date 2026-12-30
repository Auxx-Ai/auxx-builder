/**
 * Edge picking: the edge under a point (arcs exact), the edges a rectangle touches, a loop's edges
 * and the click rules of the edge selection.
 */
import { describe, expect, it } from 'vitest'
import type { PdfEdgeTagMarkup } from '../../model/edge-tags'
import type { PdfMeasureVertex } from '../../model/measurement'
import {
  addedEdges,
  clickedEdges,
  edgeAt,
  edgeDistance,
  edgePoints,
  edgesInBox,
  loopEdgeRefs,
} from './edge-hits'

const square = (x: number, y: number, w: number): PdfMeasureVertex[] => [
  { x, y },
  { x: x + w, y },
  { x: x + w, y: y + w },
  { x, y: y + w },
]
const area = (loops: PdfMeasureVertex[][]) =>
  ({ kind: 'measure-area', geometry: { loops } }) as unknown as PdfEdgeTagMarkup
const linear = (points: PdfMeasureVertex[]) =>
  ({ kind: 'measure-polylength', geometry: { points } }) as unknown as PdfEdgeTagMarkup

describe('edge picking', () => {
  const slab = area([square(0, 0, 100), square(20, 20, 20)])

  it('finds the nearest edge within the tolerance, holes included', () => {
    expect(edgeAt(slab, { x: 50, y: 1 }, 2)).toEqual({ loop: 0, index: 0 })
    expect(edgeAt(slab, { x: 99, y: 50 }, 2)).toEqual({ loop: 0, index: 1 })
    expect(edgeAt(slab, { x: 30, y: 41 }, 2)).toEqual({ loop: 1, index: 2 })
    expect(edgeAt(slab, { x: 60, y: 60 }, 2)).toBeNull()
  })

  it('measures an arc edge exactly (a bulge is honored)', () => {
    // A half circle from (0,0) to (100,0), bulge 1: counterclockwise, so it bows to y < 0.
    const a: PdfMeasureVertex = { x: 0, y: 0, bulge: 1 }
    const b = { x: 100, y: 0 }
    expect(edgeDistance({ x: 50, y: -50 }, a, b)).toBeCloseTo(0, 9)
    expect(edgeDistance({ x: 50, y: -40 }, a, b)).toBeCloseTo(10, 9)
    // The chord's middle is 50 away from the arc, not 0.
    expect(edgeDistance({ x: 50, y: 0 }, a, b)).toBeCloseTo(50, 9)
    // Off the sweep: the nearer end.
    expect(edgeDistance({ x: 50, y: 30 }, a, b)).toBeCloseTo(Math.hypot(50, 30), 9)
    const bowed = area([[a, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }]])
    expect(edgeAt(bowed, { x: 50, y: -49 }, 2)).toEqual({ loop: 0, index: 0 })
    expect(edgeAt(bowed, { x: 50, y: 1 }, 2)).toBeNull()
    const points = edgePoints(bowed, { loop: 0, index: 0 })
    expect(points.length).toBeGreaterThan(3)
    expect(points[0]).toEqual({ x: 0, y: 0 })
    expect(points.at(-1)).toEqual({ x: 100, y: 0 })
  })

  it('takes a Linear’s segments, not a closing one', () => {
    const line = linear([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ])
    expect(edgeAt(line, { x: 99, y: 60 }, 2)).toEqual({ loop: 0, index: 1 })
    expect(edgeAt(line, { x: 50, y: 50 }, 2)).toBeNull()
    expect(loopEdgeRefs(line, 0)).toHaveLength(2)
    expect(edgePoints(line, { loop: 0, index: 2 })).toEqual([])
  })

  it('selects the edges a rectangle touches, crossing or inside', () => {
    expect(edgesInBox(slab, { minX: 40, minY: -5, maxX: 60, maxY: 5 })).toEqual([
      { loop: 0, index: 0 },
    ])
    // Crossing the hole's left side and lying inside the outer loop: only the hole's edges.
    expect(edgesInBox(slab, { minX: 15, minY: 25, maxX: 25, maxY: 35 })).toEqual([
      { loop: 1, index: 3 },
    ])
    expect(edgesInBox(slab, { minX: 50, minY: 50, maxX: 60, maxY: 60 })).toEqual([])
    expect(edgesInBox(slab, { minX: -1, minY: -1, maxX: 101, maxY: 101 })).toHaveLength(8)
  })

  it('selects a whole loop and follows the click rules', () => {
    expect(loopEdgeRefs(slab, 1)).toEqual([0, 1, 2, 3].map((index) => ({ loop: 1, index })))
    const one = { loop: 0, index: 2 }
    const two = { loop: 1, index: 0 }
    expect(clickedEdges([two], one, false)).toEqual([one])
    expect(clickedEdges([two], one, true)).toEqual([one, two])
    expect(clickedEdges([one, two], one, true)).toEqual([two])
    expect(addedEdges([two], [one, two], true)).toEqual([one, two])
    expect(addedEdges([two], [one], false)).toEqual([one])
  })
})
