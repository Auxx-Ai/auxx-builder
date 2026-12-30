/**
 * The order the PDF app opens its documents' readers in: the documents a tile shows first, the
 * other restored tabs' after that, one at a time in the main-thread scheduler's `background` lane.
 * A hidden tab shown before its turn asks at once.
 */
import { type MainThreadScheduler, scheduleTask } from '../../platform/main-thread-scheduler'
import { type PdfWorkspaceState, pagesDocumentId } from '../workspace/contracts'

const mainThread: Pick<MainThreadScheduler, 'scheduleTask'> = { scheduleTask }

/**
 * The documents the workspace shows now, once each: the pages of each tile's displayed tab, and
 * the document the Markups List and the Summary follow.
 */
export function shownPdfDocumentIds(state: PdfWorkspaceState): string[] {
  const ids: string[] = []
  const add = (id: string | null) => {
    if (id !== null && !ids.includes(id)) ids.push(id)
  }
  for (const tile of state.tiles)
    add(pagesDocumentId(state.presentations[tile.displayedPresentationId]))
  if (state.followedPresentationId)
    add(pagesDocumentId(state.presentations[state.followedPresentationId]))
  return ids
}

/**
 * `openIds` (the session's open documents) split into the readers to open now (those `shownIds`
 * names) and later (the rest), each in `openIds`' order.
 */
export function readerOpenOrder(
  openIds: readonly string[],
  shownIds: readonly string[],
): { now: string[]; later: string[] } {
  const shown = new Set(shownIds)
  return {
    now: openIds.filter((id) => shown.has(id)),
    later: openIds.filter((id) => !shown.has(id)),
  }
}

/**
 * Calls `callback` in `scheduler`'s `background` lane: after visible work and waiting input, with no
 * forced timeout. Returns the cancel: a callback not run yet is dropped.
 */
export function whenIdle(
  callback: () => void,
  scheduler: Pick<MainThreadScheduler, 'scheduleTask'> = mainThread,
): () => void {
  const controller = new AbortController()
  scheduler
    .scheduleTask(callback, { priority: 'background', signal: controller.signal })
    .catch((error: unknown) => {
      if (!controller.signal.aborted) throw error
    })
  return () => controller.abort()
}
