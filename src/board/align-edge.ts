/**
 * Align to edge: a clip turned parallel to the edge its connector is anchored to and laid beside
 * that edge, on the side chosen. Pure; board mm, Y up, degrees counterclockwise.
 *
 * The edge is a connector's `edge` source anchor (page mm of the source clip or strip), mapped to
 * the board through the source's frame. The clip turns so that its displayed bottom runs along the
 * edge and its top points away from it (an elevation strip unfolded around a plan: its base on the
 * wall line), centred on the edge's middle, `gap` clear of it. **Outside** is the side away from
 * the source's centre (a ring of elevations around the plan); **Inside** the other.
 */
import type { FrameOf } from './connectors'
import { applyAffine } from '../geometry/affine2'
import { clipFrame, normalizedDegrees } from './geometry'
import type { BoardClip, BoardConnector, BoardItem, BoardPlacement, BoardPoint } from './model'

/** Adjustable constants of Align to edge. */
export const BOARD_ALIGN_EDGE = Object.freeze({
  /** Space between the edge and the clip, board mm. */
  gapMm: 10,
})

export type AlignEdgeSide = 'outside' | 'inside'

/** The edge connector into `clipId` (the first, in drawing order); null when there is none. */
export function edgeConnectorInto(
  items: readonly BoardItem[],
  clipId: string,
): (BoardConnector & { from: { kind: 'edge' } }) | null {
  for (const item of items)
    if (item.kind === 'connector' && item.to.itemId === clipId && item.from.kind === 'edge')
      return item as BoardConnector & { from: { kind: 'edge' } }
  return null
}

/** An edge on the board: its two ends. */
export interface BoardEdge {
  start: BoardPoint
  end: BoardPoint
}

/** The board edge of an `edge` anchor through its source's frame; null when it cannot be placed. */
export function boardEdgeOf(
  connector: BoardConnector,
  frameOf: FrameOf,
): { edge: BoardEdge; sourceCenter: BoardPoint } | null {
  if (connector.from.kind !== 'edge') return null
  const frame = frameOf(connector.from.itemId)
  if (!frame) return null
  return {
    edge: {
      start: applyAffine(frame.toBoard, connector.from.start),
      end: applyAffine(frame.toBoard, connector.from.end),
    },
    sourceCenter: frame.center,
  }
}

/**
 * The placement of `clip` (zoom kept) beside `edge` on `side` of it, parallel to it: its bottom
 * along the edge, `gap` away, centred on the edge's middle. Null for an edge without length.
 */
export function placementAlongEdge(
  clip: Pick<BoardClip, 'source' | 'placement'>,
  edge: BoardEdge,
  sourceCenter: BoardPoint,
  side: AlignEdgeSide,
  pageRotationCw = 0,
  gap: number = BOARD_ALIGN_EDGE.gapMm,
): BoardPlacement | null {
  const dx = edge.end.x - edge.start.x
  const dy = edge.end.y - edge.start.y
  const length = Math.hypot(dx, dy)
  if (!(length > 1e-9)) return null
  const mid = { x: (edge.start.x + edge.end.x) / 2, y: (edge.start.y + edge.end.y) / 2 }
  // The normal pointing away from the source's centre (outside), or toward it (inside).
  let n = { x: -dy / length, y: dx / length }
  const away = (sourceCenter.x - mid.x) * n.x + (sourceCenter.y - mid.y) * n.y <= 0
  if (away !== (side === 'outside')) n = { x: -n.x, y: -n.y }
  // The clip's displayed up (0, 1) turned by `rotationDeg` is `n`.
  const rotationDeg = normalizedDegrees((Math.atan2(n.y, n.x) * 180) / Math.PI - 90)
  const { height } = clipFrame(clip.source.region, clip.placement, pageRotationCw)
  const offset = gap + height / 2
  return {
    x: mid.x + n.x * offset,
    y: mid.y + n.y * offset,
    rotationDeg,
    zoom: clip.placement.zoom,
  }
}
