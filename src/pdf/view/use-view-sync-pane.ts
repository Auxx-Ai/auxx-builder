/**
 * A page view's side of synced scrolling: the ghost rows the wiring gives its presentation, and a
 * paged follower's window on one, read from the app's sync runtime (`pdfViewSync`). Both are empty
 * for a tab that is not linked, so an unlinked view lays out as before.
 */
import { useCallback, useSyncExternalStore } from 'react'
import { pdfViewSync, type ViewSyncGhost, type ViewSyncRuntime } from '../workspace/view-sync'

const NO_SUBSCRIPTION = () => () => {}
const NO_GHOSTS: readonly ViewSyncGhost[] = Object.freeze([])

/** The ghost rows of `presentationId` (null: none). */
export function useViewSyncGhosts(
  presentationId: string | null,
  runtime: ViewSyncRuntime = pdfViewSync,
): readonly ViewSyncGhost[] {
  const subscribe = useCallback(
    (listener: () => void) =>
      presentationId === null ? NO_SUBSCRIPTION() : runtime.subscribe(presentationId, listener),
    [runtime, presentationId],
  )
  return useSyncExternalStore(subscribe, () =>
    presentationId === null ? NO_GHOSTS : runtime.ghosts(presentationId),
  )
}

/** The ghost row a paged follower `presentationId` shows instead of its page, or null. */
export function useViewSyncGhostWindow(
  presentationId: string | null,
  runtime: ViewSyncRuntime = pdfViewSync,
): string | null {
  const subscribe = useCallback(
    (listener: () => void) =>
      presentationId === null ? NO_SUBSCRIPTION() : runtime.subscribe(presentationId, listener),
    [runtime, presentationId],
  )
  return useSyncExternalStore(subscribe, () =>
    presentationId === null ? null : runtime.ghostWindow(presentationId),
  )
}
