import { describe, expect, it } from 'vitest'
import { boardEdgeOf, edgeConnectorInto, placementAlongEdge } from './align-edge'
import { arrangeAround, sideToward } from './arrange'
import { clipItemFrame, newConnector } from './connectors'
import { boundsOf } from '../geometry/vec2'
import { clipFrame, clipOutline } from './geometry'
import type { BoardClip, BoardItem } from './model'

const box = (x: number, y: number, width: number, height: number) => ({
  kind: 'box' as const,
  box: { x, y, width, height },
})

/** A plan 400 × 300 page mm at the board's origin; a strip 200 × 40. */
const plan: BoardClip = {
  kind: 'clip',
  id: 'plan',
  source: { documentId: 'd', pageId: 'p1', region: box(0, 0, 400, 300) },
  placement: { x: 0, y: 0, rotationDeg: 0, zoom: 1 },
  showMarkups: true,
}
const strip: BoardClip = {
  kind: 'clip',
  id: 'strip',
  source: { documentId: 'd', pageId: 'p2', region: box(0, 0, 200, 40) },
  placement: { x: 900, y: 900, rotationDeg: 33, zoom: 1 },
  showMarkups: true,
}
const frameOf = (items: readonly BoardItem[]) => (id: string) => {
  const item = items.find((candidate) => candidate.id === id)
  return item?.kind === 'clip' ? clipItemFrame(item) : null
}
const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 6)

describe('Align to edge (DB11)', () => {
  /** The plan's top wall (page y = 300, x 50 to 350) → board y = 150. */
  const edgeConnector = newConnector(
    { kind: 'edge', itemId: 'plan', start: { x: 50, y: 300 }, end: { x: 350, y: 300 } },
    { kind: 'side', itemId: 'strip' },
    { id: 'k' },
  )
  const items: BoardItem[] = [plan, strip, edgeConnector]

  it('finds the edge connector into a clip and the edge on the board', () => {
    expect(edgeConnectorInto(items, 'strip')?.id).toBe('k')
    expect(edgeConnectorInto(items, 'plan')).toBeNull()
    const read = boardEdgeOf(edgeConnector, frameOf(items))!
    expect(read.edge).toEqual({ start: { x: -150, y: 150 }, end: { x: 150, y: 150 } })
    expect(read.sourceCenter).toEqual({ x: 0, y: 0 })
  })

  it('lays the clip parallel, outside, its bottom along the edge with the gap', () => {
    const read = boardEdgeOf(edgeConnector, frameOf(items))!
    const placed = placementAlongEdge(strip, read.edge, read.sourceCenter, 'outside', 0, 10)!
    close(placed.rotationDeg, 0)
    close(placed.x, 0)
    // Its bottom 10 mm above the wall: centre at 150 + 10 + 20.
    close(placed.y, 180)
    expect(placed.zoom).toBe(1)
    const inside = placementAlongEdge(strip, read.edge, read.sourceCenter, 'inside', 0, 10)!
    close(inside.rotationDeg, 180)
    close(inside.y, 120)
  })

  it('turns with a sloped edge and with the clip’s page rotation and zoom', () => {
    // A wall at 45° on the right of the plan, the source's centre to its left.
    const edge = { start: { x: 200, y: 0 }, end: { x: 300, y: 100 } }
    const zoomed = { ...strip, placement: { ...strip.placement, zoom: 2 } }
    const placed = placementAlongEdge(zoomed, edge, { x: 0, y: 0 }, 'outside', 0, 10)!
    close(placed.rotationDeg, 225)
    // Outward normal (√½, −√½); offset 10 + 40 (half of 40 × 2).
    close(placed.x, 250 + 50 * Math.SQRT1_2)
    close(placed.y, 50 - 50 * Math.SQRT1_2)
    // A page turned a quarter shows the region 40 wide and 200 tall: the half height is 100.
    const turned = placementAlongEdge(strip, edge, { x: 0, y: 0 }, 'outside', 90, 0)!
    const { height } = clipFrame(strip.source.region, turned, 90)
    close(height, 200)
    close(turned.x, 250 + 100 * Math.SQRT1_2)
    expect(
      placementAlongEdge(strip, { start: edge.start, end: edge.start }, { x: 0, y: 0 }, 'outside'),
    ).toBeNull()
  })

  it('places the clip so its outline clears the edge', () => {
    const read = boardEdgeOf(edgeConnector, frameOf(items))!
    const placed = placementAlongEdge(strip, read.edge, read.sourceCenter, 'outside', 0, 10)!
    const outline = boundsOf(clipOutline(strip.source.region, placed))
    close(outline.y, 160)
    close(outline.width, 200)
  })
})

describe('Arrange (DB7)', () => {
  const parent = { x: -200, y: -150, width: 400, height: 300 }

  it('puts each child on the side its callout is nearest to', () => {
    expect(sideToward(parent, { x: 190, y: 0 })).toBe('right')
    expect(sideToward(parent, { x: -190, y: 10 })).toBe('left')
    expect(sideToward(parent, { x: 0, y: 140 })).toBe('top')
    expect(sideToward(parent, { x: 10, y: -149 })).toBe('bottom')
  })

  it('packs a side in callout order, centred, clear of the parent', () => {
    const at = arrangeAround(
      parent,
      [
        { id: 'low', width: 100, height: 50, toward: { x: 190, y: -100 } },
        { id: 'high', width: 100, height: 50, toward: { x: 190, y: 100 } },
      ],
      [],
      20,
    )
    // A column right of the parent: 50 + 20 + 50 = 120 tall about y = 0, the higher callout first.
    expect(at.get('high')).toEqual({ x: 270, y: 35 })
    expect(at.get('low')).toEqual({ x: 270, y: -35 })
  })

  it('moves a child outward past anything in its way; nothing overlaps', () => {
    const obstacles = [{ x: 210, y: -40, width: 60, height: 80 }]
    const children = Array.from({ length: 8 }, (_, i) => ({
      id: `c${i}`,
      width: 80 + i * 10,
      height: 60,
      toward: [
        { x: 200, y: 0 },
        { x: 0, y: 150 },
        { x: -200, y: 0 },
        { x: 0, y: -150 },
      ][i % 4],
    }))
    const at = arrangeAround(parent, children, obstacles, 20)
    const boxes = [
      parent,
      ...obstacles,
      ...children.map((child) => {
        const c = at.get(child.id)!
        return {
          x: c.x - child.width / 2,
          y: c.y - child.height / 2,
          width: child.width,
          height: child.height,
        }
      }),
    ]
    for (let i = 0; i < boxes.length; i++)
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]
        const b = boxes[j]
        expect(
          a.x < b.x + b.width &&
            b.x < a.x + a.width &&
            a.y < b.y + b.height &&
            b.y < a.y + a.height,
          `${i} overlaps ${j}`,
        ).toBe(false)
      }
    // The child on the right went past the obstacle.
    expect(at.get('c0')!.x - 40).toBeGreaterThanOrEqual(270 + 20)
  })
})
