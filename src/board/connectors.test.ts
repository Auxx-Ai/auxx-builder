import { describe, expect, it } from 'vitest'
import {
  boardItemFrame,
  calloutSpotAt,
  chainHasConnector,
  clipItemFrame,
  connectorChain,
  connectorLabel,
  type FrameOf,
  legMiddles,
  nearestOnOutline,
  newConnector,
  resolveConnector,
  routeConnector,
  sourceAnchorAt,
  withBend,
} from './connectors'
import { pointPolylineDistance } from '../geometry/vec2'
import { createBoardDocument, boardDocumentErrors } from './document'
import type { BoardClip, BoardConnector, BoardItem } from './model'

const clip = (id: string, x: number, y = 0, rotationDeg = 0, zoom = 1): BoardClip => ({
  kind: 'clip',
  id,
  source: {
    documentId: 'pdf',
    pageId: 'p',
    region: { kind: 'box', box: { x: 100, y: 100, width: 100, height: 50 } },
  },
  placement: { x, y, rotationDeg, zoom },
  showMarkups: true,
})

const framesOf =
  (items: readonly BoardItem[]): FrameOf =>
  (id) => {
    const item = items.find((candidate) => candidate.id === id)
    return item ? boardItemFrame(item) : null
  }

const close = (actual: { x: number; y: number }, expected: { x: number; y: number }) => {
  expect(actual.x).toBeCloseTo(expected.x, 9)
  expect(actual.y).toBeCloseTo(expected.y, 9)
}

describe('connector anchors (DB8)', () => {
  // Clip a: region centre (150, 125) at the origin; clip b 300 mm to the right.
  const a = clip('a', 0)
  const b = clip('b', 300)
  const toB = (extra: Partial<BoardConnector> = {}): BoardConnector => ({
    ...newConnector(
      { kind: 'point', itemId: 'a', point: { x: 175, y: 125 } },
      { kind: 'side', itemId: 'b' },
      { id: 'c' },
    ),
    ...extra,
  })

  it('runs from a page point of the source clip to the nearest side of the target', () => {
    const route = resolveConnector(toB(), framesOf([a, b]))!
    close(route.start, { x: 25, y: 0 })
    // Clip b spans x 250 to 350: its left side, level with the source.
    close(route.end, { x: 250, y: 0 })
    expect(route.points).toHaveLength(2)
  })

  it('follows the source clip as it is moved, turned and zoomed (page coordinates)', () => {
    const turned = clip('a', 10, 20, 90, 2)
    const route = resolveConnector(toB(), framesOf([turned, b]))!
    // 25 mm right of centre on the page, zoom 2, turned 90°: 50 mm above the clip's centre.
    close(route.start, { x: 10, y: 70 })
    const frame = clipItemFrame(turned, turned.placement, 90)
    // The page's own /Rotate (90° clockwise) undoes the turn.
    const back = resolveConnector(toB(), (id) => (id === 'a' ? frame : framesOf([b])(id)))!
    close(back.start, { x: 60, y: 20 })
  })

  it('meets a target at a chosen point of its page', () => {
    const route = resolveConnector(
      toB({ to: { kind: 'point', itemId: 'b', point: { x: 100, y: 150 } } }),
      framesOf([a, b]),
    )!
    // Page (100, 150): the upper left corner of the region, clip b centred at 300.
    close(route.end, { x: 250, y: 25 })
  })

  it('leaves an edge at its point nearest to the target', () => {
    const route = resolveConnector(
      toB({
        from: { kind: 'edge', itemId: 'a', start: { x: 120, y: 100 }, end: { x: 120, y: 150 } },
      }),
      framesOf([a, b]),
    )!
    close(route.start, { x: -30, y: 0 })
    expect(route.edge).toHaveLength(2)
  })

  it('cannot be drawn without both items', () => {
    expect(resolveConnector(toB(), framesOf([a]))).toBeNull()
  })

  it('labels with its own text, else the callout reference', () => {
    const callout = newConnector(
      { kind: 'callout', itemId: 'a', reference: '3/A-501', point: { x: 1, y: 1 } },
      { kind: 'side', itemId: 'b' },
    )
    expect(connectorLabel(callout)).toBe('3/A-501')
    expect(connectorLabel({ ...callout, label: 'Footing' })).toBe('Footing')
    expect(connectorLabel(toB())).toBeUndefined()
  })
})

describe('connector routing and bends (DB9)', () => {
  it('routes straight through bends, or orthogonally with the last leg square to the side', () => {
    const start = { x: 0, y: 0 }
    const end = { x: 100, y: 50 }
    expect(routeConnector(start, [{ x: 50, y: 80 }], end, 'straight')).toEqual([
      start,
      { x: 50, y: 80 },
      end,
    ])
    // The longer leg first.
    expect(routeConnector(start, [], end, 'orthogonal')).toEqual([start, { x: 100, y: 0 }, end])
    // A last leg along X (a side along Y).
    expect(routeConnector(start, [], end, 'orthogonal', 'x')).toEqual([start, { x: 0, y: 50 }, end])
    // In line: no elbow.
    expect(routeConnector(start, [], { x: 100, y: 0 }, 'orthogonal')).toEqual([
      start,
      { x: 100, y: 0 },
    ])
  })

  it('routes an orthogonal connector into a side square to it', () => {
    const a = clip('a', 0)
    const b = clip('b', 300, 200)
    const connector: BoardConnector = {
      ...newConnector(
        { kind: 'point', itemId: 'a', point: { x: 150, y: 125 } },
        { kind: 'side', itemId: 'b' },
        { id: 'c' },
      ),
      routing: 'orthogonal',
    }
    const route = resolveConnector(connector, framesOf([a, b]))!
    // The nearest point of b's outline from (0, 0) is its lower left corner (250, 175).
    close(route.end, { x: 250, y: 175 })
    for (let i = 1; i < route.points.length; i++) {
      const dx = route.points[i].x - route.points[i - 1].x
      const dy = route.points[i].y - route.points[i - 1].y
      expect(Math.abs(dx) < 1e-9 || Math.abs(dy) < 1e-9).toBe(true)
    }
  })

  it('pulls new bends out of the middle of a leg', () => {
    const start = { x: 0, y: 0 }
    const end = { x: 100, y: 0 }
    const legs = legMiddles(start, [{ x: 50, y: 50 }], end)
    expect(legs).toEqual([
      { index: 0, point: { x: 25, y: 25 } },
      { index: 1, point: { x: 75, y: 25 } },
    ])
    expect(withBend([{ x: 50, y: 50 }], 1, { x: 75, y: 25 })).toEqual([
      { x: 50, y: 50 },
      { x: 75, y: 25 },
    ])
  })

  it('measures hits to a route and outlines', () => {
    expect(
      pointPolylineDistance({ x: 5, y: 3 }, [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ]),
    ).toBe(3)
    const square = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ]
    expect(nearestOnOutline(square, { x: 20, y: 4 })).toEqual({ point: { x: 10, y: 4 }, side: 1 })
  })
})

describe('the Connector tool anchors (DB8)', () => {
  const spots = [
    {
      id: 'k1',
      reference: '3/A-501',
      center: { x: 50, y: 50 },
      widthMm: 10,
      heightMm: 4,
      rotationDeg: 0,
    },
  ]
  it('anchors to a callout under or near the point, else to the point', () => {
    expect(calloutSpotAt(spots, { x: 54, y: 51 }, 0)?.id).toBe('k1')
    expect(calloutSpotAt(spots, { x: 57, y: 50 }, 1)).toBeNull()
    expect(calloutSpotAt(spots, { x: 57, y: 50 }, 3)?.id).toBe('k1')
    expect(sourceAnchorAt('a', { x: 50, y: 50 }, spots, 1)).toEqual({
      kind: 'callout',
      itemId: 'a',
      calloutId: 'k1',
      reference: '3/A-501',
      point: { x: 50, y: 50 },
    })
    expect(sourceAnchorAt('a', { x: 0, y: 0 }, spots, 1)).toEqual({
      kind: 'point',
      itemId: 'a',
      point: { x: 0, y: 0 },
    })
  })

  it('makes connectors the saved board accepts', () => {
    const connector = newConnector(
      { kind: 'point', itemId: 'a', point: { x: 1, y: 1 } },
      { kind: 'side', itemId: 'b' },
      { automatic: true },
    )
    const board = createBoardDocument({
      name: 'B',
      items: [clip('a', 0), clip('b', 300), connector],
    })
    expect(boardDocumentErrors(board)).toEqual([])
    expect(connector.automatic).toBe(true)
  })
})

describe('chains (DB10)', () => {
  // plan → section → detail, and plan → other; a loose clip.
  const items: BoardItem[] = [
    clip('plan', 0),
    clip('section', 300),
    clip('detail', 600),
    clip('other', 0, 300),
    clip('loose', 0, 600),
    newConnector(
      { kind: 'point', itemId: 'plan', point: { x: 0, y: 0 } },
      { kind: 'side', itemId: 'section' },
      { id: 'c1' },
    ),
    newConnector(
      { kind: 'point', itemId: 'section', point: { x: 0, y: 0 } },
      { kind: 'side', itemId: 'detail' },
      { id: 'c2' },
    ),
    newConnector(
      { kind: 'point', itemId: 'plan', point: { x: 0, y: 0 } },
      { kind: 'side', itemId: 'other' },
      { id: 'c3' },
    ),
  ]
  it('takes an item with its parents and children through connectors', () => {
    expect([...connectorChain(items, ['section'])].sort()).toEqual(
      ['c1', 'c2', 'detail', 'plan', 'section'].sort(),
    )
    // The plan's children: everything connected below it, but not the loose clip.
    expect([...connectorChain(items, ['plan'])].sort()).toEqual(
      ['c1', 'c2', 'c3', 'detail', 'other', 'plan', 'section'].sort(),
    )
  })

  it('takes a connector with its source parents and its target children', () => {
    expect([...connectorChain(items, ['c2'])].sort()).toEqual(
      ['c1', 'c2', 'detail', 'plan', 'section'].sort(),
    )
  })

  it('dims nothing for an item without connectors', () => {
    const chain = connectorChain(items, ['loose'])
    expect([...chain]).toEqual(['loose'])
    expect(chainHasConnector({ items }, chain)).toBe(false)
    expect(connectorChain(items, []).size).toBe(0)
  })
})
