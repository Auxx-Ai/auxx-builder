import { describe, expect, it } from 'vitest'
import { testMarkup } from '../commands/test-fixtures'
import { bulgeArc } from '../model/polygon'
import {
  deleteMarkupNode,
  hasNodes,
  insertMarkupNode,
  NODE_LINE_MINIMUM_MESSAGE,
  NODE_LOOP_MINIMUM_MESSAGE,
  NODE_ON_NODE_MESSAGE,
  nodeAt,
  nodeEdgeAt,
  type PdfNodeMarkup,
} from './nodes'

const square = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
  { x: 0, y: 100 },
]
const polygon = () =>
  testMarkup('polygon', { points: square.map((p) => ({ ...p })) }) as PdfNodeMarkup
const geometryOf = (edit: ReturnType<typeof insertMarkupNode>) => {
  if (!('geometry' in edit)) throw new Error(edit.refusal)
  return edit.geometry as { points: { x: number; y: number; bulge?: number }[] }
}

describe('nodes of chain markups (pdf-edit-nodes.md, NOD-2)', () => {
  it('covers the chain kinds only', () => {
    expect(['polyline', 'polygon', 'cloud', 'measure-area', 'zone'].every(hasNodes)).toBe(true)
    expect(['rectangle', 'line', 'measure-count'].some(hasNodes)).toBe(false)
  })

  it('finds the node and the edge under a point', () => {
    const markup = polygon()
    expect(nodeAt(markup, { x: 99, y: 1 }, 2)).toEqual({ loop: 0, index: 1 })
    expect(nodeAt(markup, { x: 50, y: 1 }, 2)).toBeNull()
    // The closing edge of an outline.
    expect(nodeEdgeAt(markup, { x: 1, y: 50 }, 2)).toEqual({ loop: 0, index: 3 })
  })

  it('adds a node on a straight edge at the nearest point', () => {
    const geometry = geometryOf(insertMarkupNode(polygon(), { loop: 0, index: 0 }, { x: 40, y: 3 }))
    expect(geometry.points).toEqual([square[0], { x: 40, y: 0 }, square[1], square[2], square[3]])
  })

  it('splits an arc edge into two arcs of its circle', () => {
    const markup = testMarkup('polyline', {
      points: [
        { x: 0, y: 0, bulge: 1 },
        { x: 100, y: 0 },
      ],
    }) as PdfNodeMarkup
    const circle = bulgeArc({ x: 0, y: 0 }, { x: 100, y: 0 }, 1)
    const geometry = geometryOf(insertMarkupNode(markup, { loop: 0, index: 0 }, { x: 50, y: -60 }))
    const [a, mid, b] = geometry.points
    expect(Math.hypot(mid.x - circle.center.x, mid.y - circle.center.y)).toBeCloseTo(
      circle.radiusMm,
    )
    expect(mid.x).toBeCloseTo(50)
    expect(a.bulge).toBeCloseTo(Math.tan(Math.PI / 8))
    expect(mid.bulge).toBeCloseTo(Math.tan(Math.PI / 8))
    expect(b.bulge).toBeUndefined()
  })

  it('refuses a node on a node', () => {
    expect(insertMarkupNode(polygon(), { loop: 0, index: 0 }, { x: -5, y: 0 })).toEqual({
      refusal: NODE_ON_NODE_MESSAGE,
    })
  })

  it('keeps a cloud’s points straight and its scallop', () => {
    const cloud = testMarkup('cloud', { points: square, arcLengthMm: 6 }) as PdfNodeMarkup
    const edit = insertMarkupNode(cloud, { loop: 0, index: 1 }, { x: 100, y: 30 })
    expect('geometry' in edit && edit.geometry).toEqual({
      points: [square[0], square[1], { x: 100, y: 30 }, square[2], square[3]],
      arcLengthMm: 6,
    })
  })

  it('removes a node, the merged edge straight with both edges’ tags (ET6)', () => {
    const area = testMarkup('measure-area', {
      loops: [
        [
          { x: 0, y: 0, bulge: 0.2, edgeTags: { e: ['A'] } },
          { x: 100, y: 0, edgeTags: { e: ['B'] } },
          { x: 100, y: 100 },
          { x: 0, y: 100 },
        ],
      ],
    }) as PdfNodeMarkup
    const edit = deleteMarkupNode(area, { loop: 0, index: 1 })
    const loop = ('geometry' in edit ? edit.geometry : null) as { loops: unknown[][] }
    expect(loop.loops[0]).toEqual([
      { x: 0, y: 0, edgeTags: { e: ['A', 'B'] } },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ])
  })

  it('removes the last node of a line, which then starts no edge', () => {
    const line = testMarkup('polyline', {
      points: [
        { x: 0, y: 0 },
        { x: 50, y: 0, bulge: 0.5 },
        { x: 50, y: 50 },
      ],
    }) as PdfNodeMarkup
    expect(geometryOf(deleteMarkupNode(line, { loop: 0, index: 2 })).points).toEqual([
      { x: 0, y: 0 },
      { x: 50, y: 0 },
    ])
  })

  it('refuses to leave a line with one node or an outline with two', () => {
    const line = testMarkup('polyline', { points: square.slice(0, 2) }) as PdfNodeMarkup
    expect(deleteMarkupNode(line, { loop: 0, index: 0 })).toEqual({
      refusal: NODE_LINE_MINIMUM_MESSAGE,
    })
    const triangle = testMarkup('polygon', { points: square.slice(0, 3) }) as PdfNodeMarkup
    expect(deleteMarkupNode(triangle, { loop: 0, index: 0 })).toEqual({
      refusal: NODE_LOOP_MINIMUM_MESSAGE,
    })
  })
})
