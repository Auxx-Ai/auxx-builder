/**
 * What each tile's bottom bar takes: the active tile's scene toolbar and the compact layout's
 * switcher stand clear of it. Only `SheetBar` knows its height (a short tile falls back to one
 * line, SHB4), so it reports it here and `PdfApp` hears one change per snap, none while the bar is
 * off. Made once by `PdfApp`. React-free.
 */
export interface SheetBarHeights {
  /** What the bar of `presentationId` takes from its tile's bottom, CSS px; 0: none. */
  bottomPx(presentationId: string): number
  /** Whether a bar shows `presentationId`, at either edge. */
  shows(presentationId: string): boolean
  /** The bar of `presentationId` takes `px` (0 at the top); null: it is gone. */
  report(presentationId: string, px: number | null): void
  /** Changes with each height, for `useSyncExternalStore`. */
  version(): number
  subscribe(listener: () => void): () => void
}

export function createSheetBarHeights(): SheetBarHeights {
  const heights = new Map<string, number>()
  const listeners = new Set<() => void>()
  let version = 0
  return {
    bottomPx: (presentationId) => heights.get(presentationId) ?? 0,
    shows: (presentationId) => heights.has(presentationId),
    report(presentationId, px) {
      const before = heights.get(presentationId) ?? 0
      if (px === null) heights.delete(presentationId)
      else heights.set(presentationId, px)
      if ((px ?? 0) === before) return
      version++
      for (const listener of [...listeners]) listener()
    },
    version: () => version,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
