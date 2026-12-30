/**
 * A board clip of a replaced revision updated to the new revision (Boards): the board's own Update
 * (`updateClipVersions`, DB12) with the clip's source moved to the new revision's PDF and page, its
 * region and connectors kept (one undo step on the board, saved).
 *
 * The clip keeps (or takes) the sheet's id (`source.sheetId`), so the board's own Pin and Follow
 * read the register from then on. A clip of the sheet that shows another older revision than the
 * pair's (an issue skipped) is updated too; one already on the new revision is left.
 */
import { type BoardLibrary, openBoardStore } from '../board/board-store'
import { updateClipVersions } from '../board/clip-versions'
import type { IssuePair } from './register'

export async function updateBoardClipToRevision(
  library: BoardLibrary,
  boardId: string,
  clipId: string,
  pair: IssuePair,
): Promise<string | null> {
  const held = openBoardStore(library, boardId)
  try {
    const store = await held.store
    const clip = store.document.items.find((item) => item.id === clipId)
    if (!clip || clip.kind !== 'clip') return 'The clip is no longer on the board.'
    const onOlder =
      clip.source.pageId === pair.older.pageId && clip.source.documentId === pair.older.documentId
    const onNewer =
      clip.source.pageId === pair.newer.pageId && clip.source.documentId === pair.newer.documentId
    if (!onOlder && (clip.source.sheetId !== pair.sheetId || onNewer))
      return 'The clip shows another page now.'
    if (clip.locked || clip.version?.pinned) return 'The clip is locked or pinned.'
    const result = store.run(
      updateClipVersions([
        {
          clipId,
          fromPageId: clip.source.pageId,
          fromDocumentId: clip.source.documentId,
          source: {
            ...structuredClone(clip.source),
            sheetId: pair.sheetId,
            documentId: pair.newer.documentId,
            pageId: pair.newer.pageId,
          },
          found: 'kept',
        },
      ]),
      'Update clip',
    )
    if (!result.ok) return result.error
    await store.flush()
    return store.status.state === 'failed' || store.status.state === 'conflict'
      ? (store.status.message ?? 'The board could not be saved.')
      : null
  } catch (error) {
    return error instanceof Error ? error.message : 'The board cannot be read.'
  } finally {
    held.release()
  }
}
