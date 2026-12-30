/**
 * Perimeter strips: a chain of edges picked on a plan clip, unrolled into a straight band on the
 * board. Pure; design-free.
 *
 * - **Own coordinates** (as `boardItemFrame` reads a strip): x along the band from −L/2 to L/2,
 *   where L is the chain's length in page mm; y across it from −H/2 to H/2, where H is
 *   `heightMm / zoom`; the frame scales both by the placement's zoom. So the band is as long on
 *   the board as the chain is on its clip at the same zoom, and `heightMm` high.
 * - **Edges** run left to right in chain order; a **corner** sits between two edges (and at both
 *   ends of a closed chain, the same corner), with the turn the chain makes there.
 * - **Connectors.** A new strip is linked to its edges: one connector per edge from the edge on
 *   the clip (an `edge` anchor) to the edge's middle on the band's top side (a `point` target).
 */
import { chainLength, type FrameOf, newConnector } from './connectors'
import { boundsOf, pointInPolygon } from '../geometry/vec2'
import {
  type BoardConnector,
  type BoardItem,
  boardItemLocked,
  type BoardPagePoint,
  type BoardPoint,
  type BoardStrip,
} from './model'

/** Adjustable constants of perimeter strips. */
export const BOARD_STRIPS = Object.freeze({
  /** A new band's height on the board, mm. */
  defaultHeightMm: 60,
  /** The heights the strip's bar offers, mm. */
  heightsMm: [30, 40, 60, 80, 100, 150, 200] as readonly number[],
  /** A new band lies this far below its clip, board mm. */
  gapMm: 25,
  /** Edges shorter than this (page mm) are dropped from a picked chain. */
  minEdgeMm: 0.01,
})

/** An edge of a strip's chain: its ends on the page and where it lies along the band. */
export interface StripEdge {
  index: number
  start: BoardPagePoint
  end: BoardPagePoint
  /** Page mm. */
  length: number
  /** Offsets along the band from its left end, page mm (unzoomed). */
  from: number
  to: number
}

/** The edges of a chain (closed: back to the first point), in order along the band. */
export function stripEdges(chain: readonly BoardPagePoint[], closed: boolean): StripEdge[] {
  const out: StripEdge[] = []
  const count = closed && chain.length > 2 ? chain.length : chain.length - 1
  let offset = 0
  for (let i = 0; i < count; i++) {
    const start = chain[i]
    const end = chain[(i + 1) % chain.length]
    const length = Math.hypot(end.x - start.x, end.y - start.y)
    out.push({ index: i, start, end, length, from: offset, to: offset + length })
    offset += length
  }
  return out
}

/** A corner of the band: its offset (page mm from the left end) and the chain's turn there. */
export interface StripCorner {
  offset: number
  /** Degrees, counterclockwise positive (a left turn), in (−180, 180]; null at an open end. */
  turnDeg: number | null
}

const headingDeg = (a: BoardPoint, b: BoardPoint) =>
  (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI
const turn = (inDeg: number, outDeg: number) => {
  let d = outDeg - inDeg
  while (d <= -180) d += 360
  while (d > 180) d -= 360
  return d
}

/**
 * The corners of the band: between each pair of edges, and at both ends (an open chain's ends
 * have no turn; a closed chain's ends are its first corner, shown at both).
 */
export function stripCorners(chain: readonly BoardPagePoint[], closed: boolean): StripCorner[] {
  const edges = stripEdges(chain, closed)
  if (!edges.length) return []
  const heading = edges.map((edge) => headingDeg(edge.start, edge.end))
  const total = edges[edges.length - 1].to
  const out: StripCorner[] = []
  const first = closed ? turn(heading[heading.length - 1], heading[0]) : null
  out.push({ offset: 0, turnDeg: first })
  for (let i = 1; i < edges.length; i++)
    out.push({ offset: edges[i].from, turnDeg: turn(heading[i - 1], heading[i]) })
  out.push({ offset: total, turnDeg: first })
  return out
}

/** The band's length and height in its own (unzoomed) coordinates. */
export function stripSize(strip: Pick<BoardStrip, 'chain' | 'closed' | 'heightMm' | 'placement'>) {
  return {
    length: chainLength(strip.chain, strip.closed),
    height: strip.heightMm / strip.placement.zoom,
  }
}

/** The point of the band's top side at `offset` (page mm from its left end), own coordinates. */
export function stripTopPoint(
  strip: Pick<BoardStrip, 'chain' | 'closed' | 'heightMm' | 'placement'>,
  offset: number,
): BoardPoint {
  const { length, height } = stripSize(strip)
  return { x: offset - length / 2, y: height / 2 }
}

/**
 * A chain picked on a clip, cleaned: repeated points and edges shorter than `minEdgeMm` dropped,
 * a closing point equal to the first removed (the chain is closed then). Null when fewer than two
 * points are left (three for a closed chain).
 */
export function cleanChain(
  points: readonly BoardPagePoint[],
  closed: boolean,
): { chain: BoardPagePoint[]; closed: boolean } | null {
  const chain: BoardPagePoint[] = []
  for (const p of points) {
    const last = chain[chain.length - 1]
    if (last && Math.hypot(p.x - last.x, p.y - last.y) < BOARD_STRIPS.minEdgeMm) continue
    chain.push({ x: p.x, y: p.y })
  }
  let isClosed = closed
  if (chain.length > 2) {
    const a = chain[0]
    const b = chain[chain.length - 1]
    if (Math.hypot(a.x - b.x, a.y - b.y) < BOARD_STRIPS.minEdgeMm) {
      chain.pop()
      isClosed = true
    }
  }
  if (chain.length < 2 || (isClosed && chain.length < 3)) return null
  return { chain, closed: isClosed }
}

/**
 * A new strip of `chain` on clip `clipId`, under the clip (its outline on the board, `clipOutline`):
 * centred below it, `gapMm` clear, at the clip's zoom so the band is as long as the chain is drawn.
 */
export function newStrip(input: {
  clipId: string
  chain: readonly BoardPagePoint[]
  closed: boolean
  clipOutline: readonly BoardPoint[]
  zoom: number
  heightMm?: number
  name?: string
  id?: string
}): BoardStrip {
  const heightMm = input.heightMm ?? BOARD_STRIPS.defaultHeightMm
  const box = boundsOf(input.clipOutline)
  return {
    kind: 'strip',
    id: input.id ?? crypto.randomUUID(),
    ...(input.name?.trim() ? { name: input.name.trim() } : {}),
    clipId: input.clipId,
    chain: input.chain.map((p) => ({ x: p.x, y: p.y })),
    closed: input.closed,
    placement: {
      x: box.x + box.width / 2,
      y: box.y - BOARD_STRIPS.gapMm - heightMm / 2,
      rotationDeg: 0,
      zoom: input.zoom,
    },
    heightMm,
  }
}

/** The connectors linking a strip to its edges (DB16): one per edge, automatic. */
export function stripEdgeConnectors(
  strip: BoardStrip,
  newId: () => string = () => crypto.randomUUID(),
): BoardConnector[] {
  return stripEdges(strip.chain, strip.closed).map((edge) =>
    newConnector(
      { kind: 'edge', itemId: strip.clipId, start: { ...edge.start }, end: { ...edge.end } },
      {
        kind: 'point',
        itemId: strip.id,
        point: stripTopPoint(strip, (edge.from + edge.to) / 2),
      },
      { id: newId(), automatic: true },
    ),
  )
}

/** A strip's band height changed, its connectors' targets kept on its top side. */
export function stripWithHeight(
  items: readonly BoardItem[],
  stripId: string,
  heightMm: number,
): BoardItem[] {
  const strip = items.find(
    (item): item is BoardStrip => item.kind === 'strip' && item.id === stripId,
  )
  if (!strip) return [...items]
  const next: BoardStrip = { ...strip, heightMm }
  const before = stripSize(strip).height
  const after = stripSize(next).height
  return items.map((item) => {
    if (item.id === stripId) return next
    if (
      item.kind === 'connector' &&
      item.to.itemId === stripId &&
      item.to.kind === 'point' &&
      Math.abs(item.to.point.y - before / 2) < 1e-6
    )
      return { ...item, to: { ...item.to, point: { x: item.to.point.x, y: after / 2 } } }
    return item
  })
}

/**
 * What rides on the strips of `ids` when they move (DB16: clips and markups placed on a band):
 * the clips and markups not in `ids` whose centre lies on one of the strips' bands.
 */
export function stripRiders(
  items: readonly BoardItem[],
  ids: readonly string[],
  frameOf: FrameOf,
): string[] {
  const moving = new Set(ids)
  const outlines: BoardPoint[][] = []
  for (const item of items)
    if (item.kind === 'strip' && moving.has(item.id)) {
      const frame = frameOf(item.id)
      if (frame) outlines.push(frame.outline)
    }
  if (!outlines.length) return []
  return items
    .filter(
      (item) =>
        (item.kind === 'clip' || item.kind === 'markup') &&
        !moving.has(item.id) &&
        !boardItemLocked(item),
    )
    .filter((item) => {
      const frame = frameOf(item.id)
      return !!frame && outlines.some((outline) => pointInPolygon(frame.center, outline))
    })
    .map((item) => item.id)
}
