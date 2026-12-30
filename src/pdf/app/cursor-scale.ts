/** The scale readout follows the pointer without making PdfApp own pointer state. */
export interface PdfCursorScale {
  pageId: string
  point: { x: number; y: number }
  text: string
}

export function createPdfCursorScale() {
  let current: PdfCursorScale | null = null
  const listeners = new Set<() => void>()
  return {
    get: () => current,
    set(next: PdfCursorScale | null) {
      const before = current
      current = next
      // Retain the latest point for Calibrate, even when the printed scale stays the same.
      if (before?.pageId === next?.pageId && before?.text === next?.text) return
      for (const listener of [...listeners]) listener()
    },
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
