/**
 * Where a widget sits on screen (`FORM-e`): its box through the page's view transform
 * (`pageToStack`, which turns with the page's rotation and the view's) and the camera, as a CSS box
 * centred on the widget and turned so its text runs along the widget's own direction (`/MK /R`,
 * counter-clockwise on the page).
 */
import type { PdfPoint } from '../../integrations/pdf'
import { cssPxPerMm, type PageSlot, pageToStack, type ViewportSize } from '../view/page-layout'
import type { PdfCamera } from '../workspace/contracts'
import type { PdfFormWidget } from './field-cache'
import { widgetTextSize } from './field-values'

/** A widget's box on screen, CSS px in the pane (origin top-left). */
export interface WidgetPlacement {
  /** The centre. */
  x: number
  y: number
  /** Along the widget's text, and across it. */
  width: number
  height: number
  /** The turn of its text on screen, clockwise degrees (CSS `rotate`). */
  angleDeg: number
  /** CSS px per page mm at this zoom. */
  pxPerMm: number
}

/** A stack point (mm) in pane pixels: the inverse of `screenToStack`. */
export function stackToScreen(camera: PdfCamera, size: ViewportSize, point: PdfPoint): PdfPoint {
  const scale = cssPxPerMm(camera.zoom)
  return {
    x: (point.x - camera.pan.x) * scale + size.width / 2,
    y: size.height / 2 - (point.y - camera.pan.y) * scale,
  }
}

const round = (value: number, step: number) => Math.round(value / step) * step

/** The widget's box on screen for page `slot` under `camera`. */
export function widgetPlacement(
  slot: PageSlot,
  widget: Pick<PdfFormWidget, 'rectMm' | 'rotation'>,
  camera: PdfCamera,
  size: ViewportSize,
): WidgetPlacement {
  const box = widget.rectMm
  const centre = { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }
  const turn = (widget.rotation * Math.PI) / 180
  const ahead = { x: centre.x + Math.cos(turn), y: centre.y + Math.sin(turn) }
  const screen = (point: PdfPoint) => stackToScreen(camera, size, pageToStack(slot, point))
  const c = screen(centre)
  const a = screen(ahead)
  const pxPerMm = Math.hypot(a.x - c.x, a.y - c.y)
  const text = widgetTextSize(widget)
  return {
    x: round(c.x, 0.1),
    y: round(c.y, 0.1),
    width: text.widthMm * pxPerMm,
    height: text.heightMm * pxPerMm,
    angleDeg: round((Math.atan2(a.y - c.y, a.x - c.x) * 180) / Math.PI, 0.01) + 0,
    pxPerMm,
  }
}

/** Whether a placement's centre lies in the pane. */
export const placementShown = (placement: WidgetPlacement, size: ViewportSize): boolean =>
  placement.x >= 0 && placement.y >= 0 && placement.x <= size.width && placement.y <= size.height
