/**
 * The grips of the board's selection: a single selected clip's corner and turn grips, a selected
 * markup's grips, a selected connector's bend and leg handles. The painter draws them
 * (`painter.ts`) and the Select tool hits them (`tools/select-tool.ts`) through the same functions.
 */
import { legMiddles, withBend } from '../../../board/connectors'
import { clipFrame, frameCorners } from '../../../board/geometry'
import type { BoardClip, BoardConnector, BoardMarkupItem, BoardPoint } from '../../../board/model'
import { markupGrips } from '../../edit/grips'
import { itemMarkup } from '../markups'
import { CONNECTOR_LOOK } from '../connector-drawing'
import { BOARD_LOOK } from './board-look'
import type { BoardScene } from './scene'

/** A single selected clip's grips: corners and the turn grip in CSS px, corners in board mm. */
export interface ClipGrips {
  corners: BoardPoint[]
  cornersBoard: BoardPoint[]
  topMid: BoardPoint
  turn: BoardPoint
}

export function clipGrips(
  scene: BoardScene,
  clip: BoardClip,
  toScreen: (p: BoardPoint) => BoardPoint,
): ClipGrips {
  const frameNow = clipFrame(clip.source.region, scene.placementOf(clip), scene.pageRotation(clip))
  const cornersBoard = frameCorners(frameNow)
  const corners = cornersBoard.map(toScreen)
  const topMid = { x: (corners[2].x + corners[3].x) / 2, y: (corners[2].y + corners[3].y) / 2 }
  const center = toScreen(frameNow.center)
  const length = Math.hypot(topMid.x - center.x, topMid.y - center.y) || 1
  const turn = {
    x: topMid.x + ((topMid.x - center.x) / length) * BOARD_LOOK.turnOffsetPx,
    y: topMid.y + ((topMid.y - center.y) / length) * BOARD_LOOK.turnOffsetPx,
  }
  return { corners, cornersBoard, topMid, turn }
}

/** A selected markup's grips; its body moves it, so no centre grip. */
export const annotationGrips = (annotation: BoardMarkupItem, mmPerPixel: number) =>
  markupGrips(itemMarkup(annotation), mmPerPixel).filter((grip) => grip.key !== 'move')

/** A handle of the single selected connector: a bend, or a leg's middle (`added`: a new bend). */
export interface ConnectorHandle {
  connector: BoardConnector
  index: number
  added: boolean
  bends: BoardPoint[]
}

/** The handle of the single selected connector under screen point `at` (CSS px), or null. */
export function connectorHandleAt(
  scene: BoardScene,
  selection: readonly string[],
  at: BoardPoint,
  toScreen: (p: BoardPoint) => BoardPoint,
): ConnectorHandle | null {
  const chosen = scene.selectedConnectorRoute(selection)
  if (!chosen) return null
  const near = (p: BoardPoint) => {
    const q = toScreen(p)
    return Math.hypot(q.x - at.x, q.y - at.y) <= CONNECTOR_LOOK.handlePx
  }
  const bends = chosen.connector.bends
  const index = bends.findIndex(near)
  if (index >= 0) return { connector: chosen.connector, index, added: false, bends: [...bends] }
  const leg = legMiddles(chosen.route.start, bends, chosen.route.end).find((item) =>
    near(item.point),
  )
  if (leg)
    return {
      connector: chosen.connector,
      index: leg.index,
      added: true,
      bends: withBend(bends, leg.index, leg.point),
    }
  return null
}
