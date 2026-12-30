import { describe, expect, it } from 'vitest'
import { boardItemFrame, clipItemFrame, type FrameOf, resolveConnector } from './connectors'
import { boardDocumentErrors, createBoardDocument } from './document'
import { clipOutline } from './geometry'
import type { BoardClip, BoardItem, BoardMarkupItem } from './model'
import {
  cleanChain,
  newStrip,
  stripCorners,
  stripEdgeConnectors,
  stripEdges,
  stripRiders,
  stripSize,
  stripWithHeight,
} from './strips'

const plan: BoardClip = {
  kind: 'clip',
  id: 'plan',
  source: {
    documentId: 'pdf',
    pageId: 'p1',
    region: { kind: 'box', box: { x: 0, y: 0, width: 400, height: 300 } },
  },
  placement: { x: 0, y: 0, rotationDeg: 0, zoom: 2 },
  showMarkups: true,
}
// A 100 × 50 rectangle on the page, counterclockwise.
const rectangle = [
  { x: 100, y: 100 },
  { x: 200, y: 100 },
  { x: 200, y: 150 },
  { x: 100, y: 150 },
]

const framesOf =
  (items: readonly BoardItem[]): FrameOf =>
  (id) => {
    const item = items.find((candidate) => candidate.id === id)
    if (!item) return null
    return item.kind === 'clip' ? clipItemFrame(item) : boardItemFrame(item)
  }

describe('perimeter strips (DB16)', () => {
  it('unrolls a closed chain into edges with their offsets, corners with their turns', () => {
    const edges = stripEdges(rectangle, true)
    expect(edges.map((edge) => [edge.length, edge.from, edge.to])).toEqual([
      [100, 0, 100],
      [50, 100, 150],
      [100, 150, 250],
      [50, 250, 300],
    ])
    const corners = stripCorners(rectangle, true)
    expect(corners.map((corner) => corner.offset)).toEqual([0, 100, 150, 250, 300])
    expect(corners.map((corner) => corner.turnDeg)).toEqual([90, 90, 90, 90, 90])
    // An open chain: no turn at its ends, a right turn negative.
    const open = stripCorners(
      [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: -10 },
      ],
      false,
    )
    expect(open.map((corner) => corner.turnDeg)).toEqual([null, -90, null])
  })

  it('lies under its clip at the clip zoom, as long as the chain is drawn there', () => {
    const strip = newStrip({
      clipId: 'plan',
      chain: rectangle,
      closed: true,
      clipOutline: clipOutline(plan.source.region, plan.placement),
      zoom: plan.placement.zoom,
      heightMm: 60,
      id: 's',
    })
    // The clip is 800 × 600 on the board, centred on the origin: the band 25 mm below.
    expect(strip.placement).toEqual({ x: 0, y: -300 - 25 - 30, rotationDeg: 0, zoom: 2 })
    expect(stripSize(strip)).toEqual({ length: 300, height: 30 })
    const outline = boardItemFrame(strip)!.outline
    const xs = outline.map((p) => p.x)
    const ys = outline.map((p) => p.y)
    expect(Math.max(...xs) - Math.min(...xs)).toBeCloseTo(600)
    expect(Math.max(...ys) - Math.min(...ys)).toBeCloseTo(60)
  })

  it('links each edge to its stretch of the band by a connector', () => {
    const strip = newStrip({
      clipId: 'plan',
      chain: rectangle,
      closed: true,
      clipOutline: clipOutline(plan.source.region, plan.placement),
      zoom: 2,
      id: 's',
    })
    let n = 0
    const connectors = stripEdgeConnectors(strip, () => `k${++n}`)
    expect(connectors).toHaveLength(4)
    const items: BoardItem[] = [plan, strip, ...connectors]
    expect(boardDocumentErrors(createBoardDocument({ name: 'B', items }))).toEqual([])
    const frames = framesOf(items)
    const ends = connectors.map((connector) => resolveConnector(connector, frames)!.end)
    // The band runs from x −300 to 300 on the board, its top at y −325.
    expect(ends.map((p) => Math.round(p.x))).toEqual([-200, -50, 100, 250])
    for (const p of ends) expect(p.y).toBeCloseTo(-325)
    // A taller band keeps the targets on its top side.
    const taller = stripWithHeight(items, 's', 100)
    const tallFrames = framesOf(taller)
    const moved = taller.filter((item) => item.kind === 'connector')
    for (const connector of moved)
      expect(resolveConnector(connector, tallFrames)!.end.y).toBeCloseTo(-305)
  })

  it('cleans a picked chain: repeats dropped, a closing point closes it', () => {
    expect(
      cleanChain(
        [
          { x: 0, y: 0 },
          { x: 0, y: 0 },
          { x: 10, y: 0 },
          { x: 10, y: 10 },
          { x: 0, y: 0 },
        ],
        false,
      ),
    ).toEqual({
      chain: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
        { x: 10, y: 10 },
      ],
      closed: true,
    })
    expect(cleanChain([{ x: 0, y: 0 }], false)).toBeNull()
    expect(
      cleanChain(
        [
          { x: 0, y: 0 },
          { x: 1, y: 0 },
        ],
        true,
      ),
    ).toBeNull()
  })

  it('moves what lies on the band with it', () => {
    const strip = newStrip({
      clipId: 'plan',
      chain: rectangle,
      closed: true,
      clipOutline: clipOutline(plan.source.region, plan.placement),
      zoom: 2,
      id: 's',
    })
    const onBand: BoardClip = {
      ...plan,
      id: 'elevation',
      placement: { x: 100, y: strip.placement.y, rotationDeg: 0, zoom: 0.1 },
    }
    const note: BoardMarkupItem = {
      kind: 'markup',
      id: 'note',
      markup: {
        id: 'note',
        pageId: 'board',
        kind: 'rectangle',
        geometry: {
          box: {
            center: { x: 0, y: strip.placement.y },
            widthMm: 20,
            heightMm: 10,
            rotationDeg: 0,
          },
          cloudy: false,
          arcLengthMm: 10,
        },
        style: {},
        locked: false,
      },
    }
    const items: BoardItem[] = [plan, strip, onBand, note]
    expect(stripRiders(items, ['s'], framesOf(items)).sort()).toEqual(['elevation', 'note'])
    expect(stripRiders(items, ['plan'], framesOf(items))).toEqual([])
  })
})
