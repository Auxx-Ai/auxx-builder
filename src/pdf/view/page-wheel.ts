/**
 * The page view's wheel helpers (`page-view.tsx`): the wheel's telemetry, its scroll distance and
 * a paged mode's page-turn gesture.
 */
import { PDF_PAGE_VIEW } from '../../config/pdf-policy'
import { rollingInteraction } from '../../shell/actions/interaction-telemetry'
import { notePdfZoom } from '../app/telemetry-context'

/** A wheel scroll or zoom is at rest once its steps stop for this long. */
const PDF_WHEEL_REST_MS = 200

/**
 * Wheel zoom and scroll as the interactions `navigate.zoom` and `navigate.scroll`, ended once the
 * wheel rests; `zoomed` notes the zoom a wheel step aims for.
 */
export function pdfWheelTelemetry() {
  const navigation = rollingInteraction(undefined, PDF_WHEEL_REST_MS)
  return {
    note: (kind: 'navigate.zoom' | 'navigate.scroll') => navigation.note(kind),
    zoomed: (zoom: number) => notePdfZoom(zoom),
    end: () => navigation.end(),
  }
}

/** A wheel step's scroll in CSS pixels; Shift turns a vertical wheel horizontal. */
export function wheelScrollPx(event: WheelEvent, pageHeightPx: number) {
  const unit =
    event.deltaMode === 1 ? PDF_PAGE_VIEW.wheelLinePx : event.deltaMode === 2 ? pageHeightPx : 1
  let dx = event.deltaX * unit
  let dy = event.deltaY * unit
  if (event.shiftKey && dx === 0) [dx, dy] = [dy, 0]
  return { dx, dy }
}

/** A paged mode's wheel gesture toward a page turn (`page-view.tsx`). */
export interface PageFlipGesture {
  lastAt: number
  overflowPx: number
  flipped: boolean
  moved: boolean
}

/** The gesture `flip` continues at `timeStamp`: a pause longer than the gesture gap starts anew. */
export function continueFlipGesture(flip: PageFlipGesture, timeStamp: number): PageFlipGesture {
  if (timeStamp - flip.lastAt > PDF_PAGE_VIEW.pageFlipGestureGapMs) {
    flip.flipped = false
    flip.moved = false
    flip.overflowPx = 0
  }
  flip.lastAt = timeStamp
  return flip
}
