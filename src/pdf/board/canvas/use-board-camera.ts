/**
 * Pan and zoom of the board's canvas, as the PDF page view's (`src/pdf/view/page-view.tsx`):
 *
 * - Space or middle drag pans and a two-finger touch pinches, through the shared
 *   `useOrthoPanZoomOn` (`src/scene/ortho-pan-zoom.ts`) on the 2D canvas.
 * - Ctrl/⌘-wheel (and a trackpad pinch) zooms at the pointer, eased to its target over a few
 *   frames (`PDF_PAGE_VIEW.wheelZoomEaseMs`), at once with reduced motion.
 * - A plain wheel pans the board, both axes, Shift turning a vertical wheel sideways, with line and
 *   page wheel modes (`deltaMode`), as the page view scrolls its pages in Continuous.
 *
 * The camera steps continue from the last one reported (`live`) until the shown camera changes.
 */
import { useCallback, useEffect, useMemo, useRef } from 'react'
import { ownerWindow } from '../../../app-windows/owner'
import { useTileWindow } from '../../../app-windows/tile-window-context'
import { PDF_PAGE_VIEW } from '../../../config/pdf-policy'
import { type OrthoPanCamera, useOrthoPanZoomOn, wheelZoom } from '../../../scene/ortho-pan-zoom'
import { cssPxPerMm, easedZoom, screenToStack, zoomAbout } from '../../view/page-layout'
import type { PdfCamera } from '../../workspace/contracts'
import { type BoardViewport, clampBoardZoom } from '../board-camera'

/** The board's axes: X right, Y up, never turned. */
const BOARD_AXES = Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
const nothing = () => {}

export interface BoardCameraOptions {
  /** The canvas; its parent (the view's host) takes the wheel. */
  canvas: HTMLCanvasElement | null
  /** The camera shown. */
  camera: PdfCamera
  viewport: BoardViewport
  onCamera(camera: PdfCamera): void
}

export interface BoardCameraHandle {
  /** The camera the next step starts from: the shown one, or one reported and not yet shown. */
  live(): PdfCamera
  /** Reports a camera (a command's zoom, Fit); ends an eased wheel zoom. */
  emit(camera: PdfCamera): void
}

export function useBoardCamera(options: BoardCameraOptions): BoardCameraHandle {
  const { canvas, camera } = options
  const latest = useRef(options)
  latest.current = options
  const live = useRef(camera)
  const shown = useRef(camera)
  if (shown.current !== camera) live.current = shown.current = camera
  const ease = useRef({
    target: 0,
    anchor: { x: 0, y: 0 },
    frame: null as number | null,
    last: 0,
    emitting: false,
  })
  const tile = useTileWindow()
  const stopEase = useCallback(() => {
    if (ease.current.frame !== null) tile.window.cancelAnimationFrame(ease.current.frame)
    ease.current.frame = null
  }, [tile])
  const emit = useCallback(
    (next: PdfCamera) => {
      // Another zoom (a command, a pinch) ends an eased wheel zoom; a pan does not.
      if (!ease.current.emitting && next.zoom !== live.current.zoom) stopEase()
      live.current = next
      latest.current.onCamera(next)
    },
    [stopEase],
  )
  const zoomAtPointer = useCallback(
    (zoom: number, anchor: { x: number; y: number }) => {
      const current = live.current
      emit(zoomAbout(current, zoom, screenToStack(current, latest.current.viewport, anchor)))
    },
    [emit],
  )

  // Ctrl/⌘-wheel zooms at the pointer, eased; a plain wheel pans. Taken in the capture phase on
  // the canvas's parent, before the pan and zoom hook's own listener there (which keeps pinch).
  useEffect(() => {
    const source = canvas?.parentElement ?? canvas
    if (!canvas || !source) return
    const win = ownerWindow(canvas)
    const step = () => {
      const state = ease.current
      const now = performance.now()
      const zoom = easedZoom(
        live.current.zoom,
        state.target,
        now - state.last,
        PDF_PAGE_VIEW.wheelZoomEaseMs,
      )
      state.last = now
      state.emitting = true
      zoomAtPointer(zoom, state.anchor)
      state.emitting = false
      state.frame = zoom === state.target ? null : win.requestAnimationFrame(step)
    }
    const wheel = (event: WheelEvent) => {
      const bounds = canvas.getBoundingClientRect()
      event.preventDefault()
      if (event.ctrlKey || event.metaKey) {
        event.stopPropagation()
        const state = ease.current
        const from = state.frame !== null ? state.target : live.current.zoom
        state.target = clampBoardZoom(wheelZoom(from, event.deltaY))
        state.anchor = { x: event.clientX - bounds.left, y: event.clientY - bounds.top }
        if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
          zoomAtPointer(state.target, state.anchor)
          return
        }
        if (state.frame === null) {
          state.last = performance.now()
          state.frame = win.requestAnimationFrame(step)
        }
        return
      }
      const unit =
        event.deltaMode === 1
          ? PDF_PAGE_VIEW.wheelLinePx
          : event.deltaMode === 2
            ? latest.current.viewport.height
            : 1
      let dx = event.deltaX * unit
      let dy = event.deltaY * unit
      if (event.shiftKey && dx === 0) [dx, dy] = [dy, 0]
      const current = live.current
      const scale = cssPxPerMm(current.zoom)
      emit({
        zoom: current.zoom,
        pan: { x: current.pan.x + dx / scale, y: current.pan.y - dy / scale },
      })
    }
    source.addEventListener('wheel', wheel, { capture: true, passive: false })
    return () => {
      source.removeEventListener('wheel', wheel, { capture: true })
      stopEase()
    }
  }, [canvas, emit, zoomAtPointer, stopEase])

  // Space or middle drag and the touch pinch, on the canvas; the stand-in camera reads the live zoom.
  const panCamera = useMemo<OrthoPanCamera>(
    () => ({
      matrix: { elements: BOARD_AXES },
      get zoom() {
        return cssPxPerMm(live.current.zoom)
      },
    }),
    [],
  )
  useOrthoPanZoomOn(canvas, panCamera, nothing, {
    zoom: camera.zoom,
    onZoom: (zoom) => emit({ zoom, pan: live.current.pan }),
    pan: camera.pan,
    onPan: (pan) => emit({ zoom: live.current.zoom, pan }),
    clampZoom: clampBoardZoom,
    panMode: false,
    enabled: true,
    // The plain wheel was taken above.
    onOrdinaryWheel: () => true,
  })

  return useMemo(() => ({ live: () => live.current, emit }), [emit])
}
