/**
 * Align to edge on a board: each selected clip that an edge connector ends on is turned parallel to
 * that edge and laid beside it (`placementAlongEdge`), as one undo step. The math is in
 * `src/board/align-edge.ts`.
 */
import {
  type AlignEdgeSide,
  boardEdgeOf,
  edgeConnectorInto,
  placementAlongEdge,
} from '../../board/align-edge'
import { boardItemFrame, clipItemFrame, type FrameOf } from '../../board/connectors'
import type { BoardDocument } from '../../board/document'
import type { BoardClip, BoardPlacement } from '../../board/model'
import type { HistoryMutation } from '../../shell/history/document-history'

/** A page's rotation (its `/Rotate`, clockwise) by document and page. */
export type PageRotationOf = (documentId: string, pageId: string) => number

/** The frames of a board's items as drawn now (page rotations applied to clips). */
export function boardFrames(
  board: Pick<BoardDocument, 'items'>,
  rotation: PageRotationOf,
): FrameOf {
  return (id) => {
    const item = board.items.find((candidate) => candidate.id === id)
    if (!item) return null
    if (item.kind === 'clip')
      return clipItemFrame(
        item,
        item.placement,
        rotation(item.source.documentId, item.source.pageId),
      )
    return boardItemFrame(item)
  }
}

/** The clips of `ids` that Align to edge can turn (an edge connector ends on them, not locked). */
export function edgeAlignableClips(
  board: Pick<BoardDocument, 'items'>,
  ids: readonly string[],
): BoardClip[] {
  return board.items.filter(
    (item): item is BoardClip =>
      item.kind === 'clip' &&
      ids.includes(item.id) &&
      !item.locked &&
      edgeConnectorInto(board.items, item.id) !== null,
  )
}

/** The new placements of `clips` beside their edges on `side`, by clip id. */
export function edgePlacements(
  board: Pick<BoardDocument, 'items'>,
  clips: readonly BoardClip[],
  side: AlignEdgeSide,
  rotation: PageRotationOf,
): Map<string, BoardPlacement> {
  const frameOf = boardFrames(board, rotation)
  const out = new Map<string, BoardPlacement>()
  for (const clip of clips) {
    const connector = edgeConnectorInto(board.items, clip.id)
    const read = connector ? boardEdgeOf(connector, frameOf) : null
    if (!read) continue
    const placement = placementAlongEdge(
      clip,
      read.edge,
      read.sourceCenter,
      side,
      rotation(clip.source.documentId, clip.source.pageId),
    )
    if (placement) out.set(clip.id, placement)
  }
  return out
}

/** The clips of `placements` placed there (one step for Align to edge). */
export const placeClips =
  (placements: ReadonlyMap<string, BoardPlacement>): HistoryMutation<BoardDocument> =>
  (board) => {
    board.items = board.items.map((item) => {
      const placement = placements.get(item.id)
      return placement && item.kind === 'clip' && !item.locked
        ? { ...item, placement: { ...placement } }
        : item
    })
  }
