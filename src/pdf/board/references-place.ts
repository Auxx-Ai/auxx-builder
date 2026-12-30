/**
 * Placing references (first built as the tray's edits): a reference dragged onto the board, placed
 * with its Place button, or placed by Arrange references (the group's Place all) becomes a clip
 * with the connector from its callout (DB-2's `calloutConnector`) in one undo step. Pure placements
 * and the mutation for `BoardStore.run`; nothing about references is saved.
 *
 * The connector leaves from the clip the callout is on (`parentClipId`). A reference found inside a
 * view that is not on the board has no clip to connect from: it lands without a connector (the
 * automatic connectors of DB-2 join it once that view is placed, as any drop).
 */
import type { BoardDocument } from '../../board/document'
import { type ArrangeChild, arrangeAround } from '../../board/arrange'
import { clipItemFrame } from '../../board/connectors'
import { clipOutline, regionBounds } from '../../board/geometry'
import type { BoardBox, BoardClip, BoardConnector, BoardItem, BoardPoint } from '../../board/model'
import { applyAffine } from '../../geometry/affine2'
import { boundsOf } from '../../geometry/vec2'
import type { HistoryMutation } from '../../shell/history/document-history'
import { calloutConnector } from './board-references'
import { clipOf } from './edits'
import { type BoardReference, referenceName } from './references-read'

/** A reference placed: its new clip and, when its callout is on a clip, the callout's connector. */
export interface ReferencePlacement {
  /** The reference's key. */
  key: string
  clip: BoardClip
  connector: BoardConnector | null
}

/**
 * The placement of `reference` as a clip centred at `at` (board mm), connected from clip
 * `parentClipId` when it is on the board; null when it is unresolved.
 */
export function referencePlacementOf(
  board: Pick<BoardDocument, 'items'>,
  reference: BoardReference,
  parentClipId: string | null,
  at: BoardPoint,
  id?: string,
): ReferencePlacement | null {
  if (!reference.target) return null
  const clip = clipOf({ source: reference.target, name: referenceName(reference), at }, id)
  const parentIsClip =
    !!parentClipId && board.items.some((item) => item.kind === 'clip' && item.id === parentClipId)
  return {
    key: reference.key,
    clip,
    connector: parentIsClip
      ? calloutConnector({
          sourceItemId: parentClipId!,
          callout: {
            ...(reference.callout.calloutId ? { calloutId: reference.callout.calloutId } : {}),
            reference: reference.callout.reference,
            point: reference.callout.point,
          },
          targetItemId: clip.id,
        })
      : null,
  }
}

/**
 * `placements` on the board as one step (BA18): their clips and connectors, and `extra`, the
 * automatic connectors the new clips make.
 */
export const placeReferences =
  (
    placements: readonly ReferencePlacement[],
    extra: readonly BoardItem[] = [],
  ): HistoryMutation<BoardDocument> =>
  (board) => {
    board.items.push(...structuredClone(placements.map((placement) => placement.clip)))
    board.items.push(
      ...structuredClone(
        placements.flatMap((placement) => (placement.connector ? [placement.connector] : [])),
      ),
    )
    board.items.push(...structuredClone([...extra]))
  }

/** The size of `reference`'s clip on the board at printed size (page rotation applied). */
export function referenceClipSize(
  reference: Pick<BoardReference, 'target'>,
  pageRotationCw = 0,
): { width: number; height: number } {
  const bounds = reference.target ? regionBounds(reference.target.region) : { width: 0, height: 0 }
  const quarter = ((Math.round(pageRotationCw / 90) % 2) + 2) % 2 === 1
  return quarter
    ? { width: bounds.height, height: bounds.width }
    : { width: bounds.width, height: bounds.height }
}

/**
 * Arrange references (DB7, BA18): the placements of `references` (resolved, not placed) around
 * clip `parentId`, each on the side its callout is nearest, overlapping nothing on the board. One
 * reference is Place; all of a clip's not placed is Place all. Page rotations by document and page.
 */
export function arrangeReferencePlacements(
  board: Pick<BoardDocument, 'items'>,
  parentId: string,
  references: readonly BoardReference[],
  pageRotation: (documentId: string, pageId: string) => number = () => 0,
): ReferencePlacement[] {
  const parent = board.items.find(
    (item): item is BoardClip => item.kind === 'clip' && item.id === parentId,
  )
  if (!parent) return []
  const placeable = references.filter((reference) => reference.target)
  if (!placeable.length) return []
  const rotationOf = (clip: BoardClip) => pageRotation(clip.source.documentId, clip.source.pageId)
  const frame = clipItemFrame(parent, parent.placement, rotationOf(parent))
  const parentBox = boundsOf(frame.outline)
  const obstacles: BoardBox[] = board.items.flatMap((item) =>
    item.kind === 'clip' && item.id !== parentId
      ? [boundsOf(clipOutline(item.source.region, item.placement, rotationOf(item)))]
      : [],
  )
  const children: ArrangeChild[] = placeable.map((reference) => ({
    id: reference.key,
    ...referenceClipSize(
      reference,
      pageRotation(reference.target!.documentId, reference.target!.pageId),
    ),
    toward: applyAffine(frame.toBoard, reference.callout.point),
  }))
  const centres = arrangeAround(parentBox, children, obstacles)
  return placeable.flatMap((reference) => {
    const at = centres.get(reference.key)
    const placement = at ? referencePlacementOf(board, reference, parentId, at) : null
    return placement ? [placement] : []
  })
}
