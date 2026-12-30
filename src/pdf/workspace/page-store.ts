/**
 * A presentation's current page, projected from the workspace's canonical state. The projection
 * owns no page state: callers must update the workspace first and publish after its camera is set.
 */
import { useCallback, useSyncExternalStore } from 'react'
import type { PdfPresentation } from './contracts'
import type { PdfWorkspace } from './state'

export interface PdfPageStore {
  getPage(presentationId: string): string | null
  /** The canonical presentation, read at the time a surface or command needs it. */
  getPresentation(presentationId: string): PdfPresentation | undefined
  subscribe(presentationId: string, listener: () => void): () => void
  /** Publish a committed transition after all associated camera updates are visible. */
  publish(before: PdfWorkspace, after: PdfWorkspace): void
}

export function createPdfPageStore(read: () => PdfWorkspace): PdfPageStore {
  const listeners = new Map<string, Set<() => void>>()
  const page = (state: PdfWorkspace, id: string) => state?.presentations[id]?.pageId ?? null
  return {
    getPage: (id) => page(read(), id),
    getPresentation: (id) => read()?.presentations[id],
    subscribe(id, listener) {
      let set = listeners.get(id)
      if (!set) listeners.set(id, (set = new Set()))
      set.add(listener)
      return () => {
        set.delete(listener)
        if (!set.size && listeners.get(id) === set) listeners.delete(id)
      }
    },
    publish(before, after) {
      // Iterate the subscriptions, not every sheet or presentation in the project.
      for (const [id, set] of [...listeners]) {
        if (page(before, id) !== page(after, id)) for (const listener of [...set]) listener()
      }
    },
  }
}

/** A narrow subscription for a page-specific controller or view. */
export function usePdfCurrentPage(
  store: PdfPageStore,
  presentationId: string | null,
): string | null {
  const subscribe = useCallback(
    (listener: () => void) =>
      presentationId ? store.subscribe(presentationId, listener) : () => {},
    [store, presentationId],
  )
  const read = () => (presentationId ? store.getPage(presentationId) : null)
  return useSyncExternalStore(subscribe, read, read)
}
