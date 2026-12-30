/**
 * The size of each tab's page view (PDF Navigator plan, N12): the pane that shows a presentation
 * measures itself (its Navigator overlay's `ResizeObserver`) and writes the size here, outside app
 * state, so the sidebar's Navigator section can draw the active tab's visible part without the app
 * rendering on a resize frame. Only the readers of a presentation's entry render when it changes.
 */
import { useCallback, useSyncExternalStore } from 'react'

/** A page view's size, CSS px (`ViewportSize` of `page-layout.ts`). */
export interface PdfPaneSize {
  width: number
  height: number
}

export interface PdfPaneSizes {
  get(presentationId: string): PdfPaneSize | undefined
  /** Sets a presentation's page view size; nothing happens when it is the same. */
  set(presentationId: string, size: PdfPaneSize): void
  /** Forgets a presentation's size (its pane is gone). */
  delete(presentationId: string): void
  /** Called after a change of `presentationId`'s size. */
  subscribe(presentationId: string, listener: () => void): () => void
}

export function createPdfPaneSizes(): PdfPaneSizes {
  const sizes = new Map<string, PdfPaneSize>()
  const listeners = new Map<string, Set<() => void>>()
  const notify = (presentationId: string) => {
    for (const listener of [...(listeners.get(presentationId) ?? [])]) listener()
  }
  return {
    get: (presentationId) => sizes.get(presentationId),
    set(presentationId, size) {
      const before = sizes.get(presentationId)
      if (before && before.width === size.width && before.height === size.height) return
      sizes.set(presentationId, { width: size.width, height: size.height })
      notify(presentationId)
    },
    delete(presentationId) {
      if (sizes.delete(presentationId)) notify(presentationId)
    },
    subscribe(presentationId, listener) {
      let set = listeners.get(presentationId)
      if (!set) {
        set = new Set()
        listeners.set(presentationId, set)
      }
      set.add(listener)
      return () => {
        set.delete(listener)
        if (set.size === 0 && listeners.get(presentationId) === set)
          listeners.delete(presentationId)
      }
    },
  }
}

/** The app's page view sizes (presentation ids are unique over the workspace's life). */
export const pdfPaneSizes = createPdfPaneSizes()

const NO_SIZE: PdfPaneSize = Object.freeze({ width: 0, height: 0 })
const NO_SUBSCRIPTION = () => () => {}

/** The page view size of `presentationId` (0 × 0 while none is known), rendered when it changes. */
export function usePdfPaneSize(
  presentationId: string | null,
  sizes: PdfPaneSizes = pdfPaneSizes,
): PdfPaneSize {
  const subscribe = useCallback(
    (listener: () => void) =>
      presentationId === null ? NO_SUBSCRIPTION() : sizes.subscribe(presentationId, listener),
    [sizes, presentationId],
  )
  return useSyncExternalStore(
    subscribe,
    () => (presentationId === null ? NO_SIZE : (sizes.get(presentationId) ?? NO_SIZE)),
    () => NO_SIZE,
  )
}
