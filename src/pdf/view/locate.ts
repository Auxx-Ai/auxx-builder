/**
 * Locate: the camera path of the fly to a text hit and the screen rectangle the homing ring closes
 * on. The page view runs the fly frame by frame (`flyCamera`) and draws the ring over the canvas;
 * kept free of React and three.js.
 */
import { PDF_LOCATE } from '../../config/pdf-policy'
import type { PdfBox } from '../../integrations/pdf'
import type { PdfCamera } from '../workspace/contracts'
import { cssPxPerMm, stackToScreen, type ViewportSize } from './page-layout'

/** A fly from one camera to another, with the zoom's dip mid-way (a share of the zoom). */
export interface FlyPlan {
  from: PdfCamera
  to: PdfCamera
  dip: number
}

/**
 * The fly from `from` to `to` in a pane of `viewport`; null when there is nothing to fly (the
 * same view) or the hop is too long (`flyMaxDiagonals`), which jumps. A hop of more than a pane
 * dips the zoom mid-way, the more the longer, at most `flyZoomDip`.
 */
export function flyPlan(from: PdfCamera, to: PdfCamera, viewport: ViewportSize): FlyPlan | null {
  const diagonal = Math.hypot(viewport.width, viewport.height)
  if (diagonal <= 0) return null
  const scale = cssPxPerMm(Math.min(from.zoom, to.zoom))
  const hopPx = Math.hypot(to.pan.x - from.pan.x, to.pan.y - from.pan.y) * scale
  const zoomStep = Math.abs(Math.log(to.zoom / from.zoom))
  if (hopPx < 1 && zoomStep < 1e-3) return null
  const diagonals = hopPx / diagonal
  if (diagonals > PDF_LOCATE.flyMaxDiagonals) return null
  const dip = Math.min(PDF_LOCATE.flyZoomDip, Math.max(0, (diagonals - 1) * 0.1))
  return { from, to, dip }
}

/** Ease in and out (cubic): slow start and end, so the view leaves and lands gently. */
export const easeInOut = (t: number): number =>
  t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2

/**
 * The camera at `t` (0 to 1) of `plan`: the pan along the straight line, the zoom from one to the
 * other on a log scale with the dip at the middle; `plan.to` at 1.
 */
export function flyCamera(plan: FlyPlan, t: number): PdfCamera {
  if (t >= 1) return plan.to
  const e = easeInOut(Math.max(0, t))
  const { from, to } = plan
  const zoom = Math.exp(Math.log(from.zoom) + (Math.log(to.zoom) - Math.log(from.zoom)) * e)
  return {
    zoom: zoom * (1 - plan.dip * Math.sin(Math.PI * e)),
    pan: {
      x: from.pan.x + (to.pan.x - from.pan.x) * e,
      y: from.pan.y + (to.pan.y - from.pan.y) * e,
    },
  }
}

/** A rectangle in pane pixels (origin top-left). */
export interface LocateRect {
  left: number
  top: number
  width: number
  height: number
}

/** The ring's last place: the hit's stack box on screen under `camera`, `ringPadPx` out. */
export function locateRect(
  camera: PdfCamera,
  viewport: ViewportSize,
  stackBox: PdfBox,
): LocateRect {
  const a = stackToScreen(camera, viewport, { x: stackBox.minX, y: stackBox.maxY })
  const b = stackToScreen(camera, viewport, { x: stackBox.maxX, y: stackBox.minY })
  const pad = PDF_LOCATE.ringPadPx
  const left = Math.min(a.x, b.x) - pad
  const top = Math.min(a.y, b.y) - pad
  return {
    left,
    top,
    width: Math.abs(b.x - a.x) + 2 * pad,
    height: Math.abs(b.y - a.y) + 2 * pad,
  }
}

/** The box around every box of a hit (a hit across runs has one per run); null without any. */
export function unionBox(boxes: readonly PdfBox[]): PdfBox | null {
  if (!boxes.length) return null
  return boxes.reduce((all, box) => ({
    minX: Math.min(all.minX, box.minX),
    minY: Math.min(all.minY, box.minY),
    maxX: Math.max(all.maxX, box.maxX),
    maxY: Math.max(all.maxY, box.maxY),
  }))
}
