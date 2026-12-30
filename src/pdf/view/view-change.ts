/**
 * A page view's reported change against the view it is given: with live cameras the camera of a
 * change reaches the scene at once and its page, rotation and page mode with the caller's next
 * render, so the scene keeps the camera it shows until the view has the rest.
 */
import type { PdfPageViewChange, PdfPageViewState } from './page-view'

/** Whether `view` already shows the page, rotation and page mode `change` reports. */
export function viewHasChange(
  view: Pick<PdfPageViewState, 'pageId' | 'rotation' | 'pageMode' | 'coverPage'>,
  change: PdfPageViewChange,
): boolean {
  return (
    (change.pageId === undefined || change.pageId === view.pageId) &&
    (change.rotation === undefined || change.rotation === view.rotation) &&
    (change.pageMode === undefined || change.pageMode === view.pageMode) &&
    (change.coverPage === undefined || change.coverPage === view.coverPage)
  )
}
