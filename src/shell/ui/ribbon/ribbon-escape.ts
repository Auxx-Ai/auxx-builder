/**
 * Escape in the ribbon (Behaviour): the focus returns to the canvas. Each app lends where its
 * canvas is (`LentRibbon.focusCanvas`): the builder's view, the PDF app's page view or board, the
 * Estimator's grid. A canvas that is not shown (a hidden tile, a document with none open) cannot
 * take the focus; the ribbon then only blurs its control.
 */

/** What `focusShownCanvas` needs of an element (a DOM element, or a test's stand-in). */
export interface CanvasCandidate {
  readonly isConnected: boolean
  getClientRects(): { readonly length: number }
  focus(options?: FocusOptions): void
}

/**
 * Focuses the first of `candidates` that is in the page and shown, without scrolling; false when
 * none is (the caller blurs the ribbon's control instead).
 */
export function focusShownCanvas(
  candidates: Iterable<CanvasCandidate | null | undefined> | ArrayLike<CanvasCandidate>,
): boolean {
  for (const candidate of Array.from(candidates)) {
    if (!candidate?.isConnected || candidate.getClientRects().length === 0) continue
    candidate.focus({ preventScroll: true })
    return true
  }
  return false
}
