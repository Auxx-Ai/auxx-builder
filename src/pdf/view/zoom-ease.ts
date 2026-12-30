/**
 * The page view's eased zoom: a Ctrl/⌘-wheel's or a double tap's, about the point it was made at,
 * over a few frames (`wheelZoomEaseMs`); further steps move its target.
 */
import { ownerWindow } from '../../app-windows/owner'
import { PDF_PAGE_VIEW } from '../../config/pdf-policy'
import type { PdfPoint } from '../../integrations/pdf'
import { clampPdfZoom, easedZoom, screenToStack, type ViewportSize, zoomAbout } from './page-layout'
import type { PdfCamera } from '../workspace/contracts'

export interface ZoomEase {
  /** The zoom it is on its way to; null at rest. */
  target(): number | null
  /** Eases to `zoom` about pane point `at` (CSS px). */
  to(zoom: number, at: PdfPoint): void
  /** A zoom under way goes on with its target divided by `scale`. */
  rescale(scale: number): void
  stop(): void
  /** Runs `emit` as a step of the ease: the camera change in it does not end it. */
  within(emit: () => void): void
  /** A camera change of the ease itself is being emitted. */
  emitting(): boolean
}

export function createZoomEase(view: {
  canvas: HTMLCanvasElement
  camera(): PdfCamera
  size(): ViewportSize
  emit(camera: PdfCamera): void
}): ZoomEase {
  let target = 0
  let anchor: PdfPoint = { x: 0, y: 0 }
  let frame: number | null = null
  let last = 0
  let emitting = false
  const win = () => ownerWindow(view.canvas)
  const within = (emit: () => void) => {
    const before = emitting
    emitting = true
    emit()
    emitting = before
  }
  const step = () => {
    const now = performance.now()
    const camera = view.camera()
    const zoom = easedZoom(camera.zoom, target, now - last, PDF_PAGE_VIEW.wheelZoomEaseMs)
    last = now
    within(() => view.emit(zoomAbout(camera, zoom, screenToStack(camera, view.size(), anchor))))
    frame = zoom === target ? null : win().requestAnimationFrame(step)
  }
  return {
    target: () => (frame === null ? null : target),
    to(zoom, at) {
      target = zoom
      anchor = at
      if (frame !== null) return
      last = performance.now()
      frame = win().requestAnimationFrame(step)
    },
    rescale(scale) {
      if (frame !== null) target = clampPdfZoom(target / scale)
    },
    stop() {
      if (frame !== null) win().cancelAnimationFrame(frame)
      frame = null
    },
    within,
    emitting: () => emitting,
  }
}
