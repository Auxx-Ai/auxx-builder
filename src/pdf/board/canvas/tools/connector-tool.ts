/**
 * The Connector tool: press on a clip (on a callout's hotspot, which the painter outlines while the
 * tool is armed, the connector anchors to the callout; elsewhere to the point; Alt drag marks an
 * edge) and release on the target clip (Alt: at that point, else its nearest side); or click the
 * source, then click the target. Escape drops a pending source, then ends the tool (the view).
 */
import { sourceAnchorAt } from '../../../../board/connectors'
import { type Affine2, applyAffine, invertAffine } from '../../../../geometry/affine2'
import type { BoardPoint, BoardSourceAnchor, BoardTargetAnchor } from '../../../../board/model'
import type { ItemFrame } from '../../../../board/connectors'
import { BOARD_DASHES, CONNECTOR_LOOK, dashes } from '../../connector-drawing'
import { BOARD_LOOK } from '../board-look'
import type { BoardCanvasTool, BoardToolHost } from './tool'

type ConnectGesture =
  /** A press on a source, dragged towards the target. */
  | {
      kind: 'connect'
      from: BoardSourceAnchor
      start: BoardPoint
      end: BoardPoint
      pressAt: BoardPoint
      dragged: boolean
    }
  /** With Alt: an edge marked on a clip (page mm). */
  | { kind: 'edge'; itemId: string; start: BoardPoint; end: BoardPoint; frame: ItemFrame }

/** A source clicked, waiting for the target's click. */
interface PendingConnect {
  from: BoardSourceAnchor
  start: BoardPoint
}

/** The source anchor at board point `p`, or null off every clip. */
function sourceAt(host: BoardToolHost, p: BoardPoint): PendingConnect | null {
  const scene = host.scene()
  const clip = scene.clipAt(p)
  if (!clip) return null
  const frame = scene.frameOf(clip.id)
  if (!frame) return null
  const page = applyAffine(invertAffine(frame.toBoard), p)
  const tolerance = (CONNECTOR_LOOK.hitPx * host.mmPerPixel()) / scene.placementOf(clip).zoom
  const from = sourceAnchorAt(clip.id, page, host.events.calloutSpots?.(clip) ?? [], tolerance)
  const start = from.kind === 'edge' ? p : applyAffine(frame.toBoard, from.point)
  return { from, start }
}

/** The target at board point `p` (not `sourceId`): its side, or the point (`atPoint`). */
function targetAt(
  host: BoardToolHost,
  p: BoardPoint,
  sourceId: string,
  atPoint: boolean,
): BoardTargetAnchor | null {
  const scene = host.scene()
  const clip = scene.clipAt(p)
  if (!clip || clip.id === sourceId) return null
  if (!atPoint) return { kind: 'side', itemId: clip.id }
  const frame = scene.frameOf(clip.id)
  return frame
    ? { kind: 'point', itemId: clip.id, point: applyAffine(invertAffine(frame.toBoard), p) }
    : null
}

function strokeLine(
  ctx: CanvasRenderingContext2D,
  screen: Affine2,
  ends: readonly BoardPoint[],
  color: string,
  width: number,
  dash: number[],
) {
  const [a, b] = ends.map((p) => applyAffine(screen, p))
  ctx.save()
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.setLineDash(dash)
  ctx.beginPath()
  ctx.moveTo(a.x, a.y)
  ctx.lineTo(b.x, b.y)
  ctx.stroke()
  ctx.restore()
}

export function createConnectorTool(): BoardCanvasTool {
  let gesture: ConnectGesture | null = null
  let pending: PendingConnect | null = null
  /** Where the pointer is (the rubber line of a pending source). */
  let pointer: BoardPoint | null = null

  /** The pending edge source's ends on the board, or null. */
  const pendingEdge = (host: BoardToolHost): BoardPoint[] | null => {
    const from = pending?.from
    if (from?.kind !== 'edge') return null
    const frame = host.scene().frameOf(from.itemId)
    return frame ? [from.start, from.end].map((p) => applyAffine(frame.toBoard, p)) : null
  }

  return {
    id: 'connector',
    cursor: 'crosshair',
    hovers: true,
    busy: () => gesture !== null,
    reset() {
      gesture = null
      pending = null
    },
    cancel() {
      if (!pending && !gesture) return false
      pending = null
      gesture = null
      return true
    },

    down({ at, board, altKey }, host) {
      if (host.readOnly) return false
      const held = pending
      if (held) {
        // The second click of click-click: the target, or nothing off every other clip.
        pending = null
        const to = targetAt(host, board, held.from.itemId, altKey)
        if (to) host.events.onConnect?.(held.from, to)
        host.schedule()
        return false
      }
      const scene = host.scene()
      const clip = scene.clipAt(board)
      if (!clip) return false
      const frame = scene.frameOf(clip.id)
      if (altKey && frame) {
        const page = applyAffine(invertAffine(frame.toBoard), board)
        gesture = { kind: 'edge', itemId: clip.id, start: page, end: page, frame }
        return true
      }
      const source = sourceAt(host, board)
      if (source)
        gesture = {
          kind: 'connect',
          from: source.from,
          start: source.start,
          end: board,
          pressAt: at,
          dragged: false,
        }
      return true
    },

    move({ at, board }, host) {
      pointer = board
      const current = gesture
      if (!current) {
        if (pending) host.schedule()
        return
      }
      if (current.kind === 'connect') {
        current.end = board
        if (
          Math.hypot(at.x - current.pressAt.x, at.y - current.pressAt.y) >= BOARD_LOOK.dragStartPx
        )
          current.dragged = true
      } else current.end = applyAffine(invertAffine(current.frame.toBoard), board)
      host.schedule()
    },

    leave() {
      pointer = null
    },

    up({ altKey }, host) {
      const current = gesture
      gesture = null
      if (!current) return
      if (current.kind === 'connect') {
        if (!current.dragged) pending = { from: current.from, start: current.start }
        else {
          const to = targetAt(host, current.end, current.from.itemId, altKey)
          if (to) host.events.onConnect?.(current.from, to)
        }
        return
      }
      const startBoard = applyAffine(current.frame.toBoard, current.start)
      const endBoard = applyAffine(current.frame.toBoard, current.end)
      const a = host.toScreen(startBoard)
      const b = host.toScreen(endBoard)
      if (Math.hypot(a.x - b.x, a.y - b.y) < BOARD_LOOK.dragStartPx) {
        const source = sourceAt(host, startBoard)
        if (source) pending = source
      } else
        pending = {
          from: { kind: 'edge', itemId: current.itemId, start: current.start, end: current.end },
          start: { x: (startBoard.x + endBoard.x) / 2, y: (startBoard.y + endBoard.y) / 2 },
        }
    },

    paint({ ctx, screen, dpr }, layer, host) {
      if (layer !== 'connectors') return
      const color = host.board.settings.connectorStyle.color
      // The line from the source to the pointer.
      const from = gesture?.kind === 'connect' ? gesture.start : (pending?.start ?? null)
      const to = gesture?.kind === 'connect' ? gesture.end : pointer
      if (from && to)
        strokeLine(ctx, screen, [from, to], color, 1.5 * dpr, dashes(BOARD_DASHES.rubber, dpr))
      // The edge being marked, or the pending edge source.
      const current = gesture
      const edge =
        current?.kind === 'edge'
          ? [current.start, current.end].map((p) => applyAffine(current.frame.toBoard, p))
          : pendingEdge(host)
      if (edge) strokeLine(ctx, screen, edge, color, 3 * dpr, [])
    },
  }
}
