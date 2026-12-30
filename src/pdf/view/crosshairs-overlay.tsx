/**
 * View › Crosshairs: two thin lines across the canvas of the tile under the mouse, on-screen only,
 * and two dashed ones in its synced partner at the same place of the sheet. `PdfPane` mounts one
 * per page tile, Sheets and Stitch included; a board tab has no `PdfPane`, so no lines.
 *
 * Off: the lines are not mounted and nothing listens. On: a native `pointermove` on the pane moves
 * them by `style.transform` and renders nothing (the `PRP-1` rule), in any tile, not only the
 * active one. The cursor stays as it is (XH10).
 *
 * The echo (XH3): a linked tile publishes the page point under the mouse through `pdfViewSync`, per
 * move and again when its camera moves under a still mouse, at most once a frame; its partner hears
 * `onEcho` and draws the point, again when its own camera moves. A tile without a link reads no page
 * point, so it pays for the two lines only.
 *
 * The layer is fitted to the canvas, so the coordinates hold with the rulers on or off. It takes no
 * pointer and sits at the rulers' height, under the Navigator, the Page rail and every menu.
 */
import { type RefObject, useEffect, useRef } from 'react'
import { ownerWindow } from '../../app-windows/owner'
import { PDF_CROSSHAIRS_COLOR } from '../../config/pdf-policy'
import { useCrosshairsOn } from '../settings/crosshairs'
import { pdfLiveCameras } from '../workspace/camera-store'
import type { PdfPresentation } from '../workspace/contracts'
import { pdfViewSync } from '../workspace/view-sync'
import {
  type CrosshairPoint,
  crosshairEchoPoint,
  crosshairPagePoint,
  crosshairPoint,
  crosshairsFollow,
  crosshairsHiddenOver,
  crosshairTransforms,
} from './crosshairs'

/** A horizontal and a vertical line of the canvas layer. */
export interface CrosshairLinePair {
  horizontal: HTMLElement | null
  vertical: HTMLElement | null
}

/** Puts a pair of lines at a canvas point, or hides them for null. */
export function drawCrosshairLines(pair: CrosshairLinePair, at: CrosshairPoint | null): void {
  const { horizontal, vertical } = pair
  for (const line of [horizontal, vertical]) if (line) line.style.display = at ? '' : 'none'
  if (!at) return
  const transforms = crosshairTransforms(at)
  if (horizontal) horizontal.style.transform = transforms.horizontal
  if (vertical) vertical.style.transform = transforms.vertical
}

export interface PdfCrosshairsProps {
  /** The tile's tab: whose live camera and echo these are, and its camera until a live one. */
  presentation: Pick<PdfPresentation, 'id' | 'camera'>
  /** The element of the tile's canvas; the overlay's parent is the pane host it listens on. */
  canvasRef: RefObject<HTMLElement | null>
}

/** The crosshairs of a pane while View › Crosshairs is on. */
export function PdfCrosshairs(props: PdfCrosshairsProps) {
  return useCrosshairsOn() ? <CrosshairLines {...props} /> : null
}

const LINE_STYLE = { display: 'none', backgroundColor: PDF_CROSSHAIRS_COLOR }
const ECHO_STYLE = { display: 'none', borderColor: PDF_CROSSHAIRS_COLOR }

function CrosshairLines({ presentation, canvasRef }: PdfCrosshairsProps) {
  const { id } = presentation
  const layerRef = useRef<HTMLDivElement>(null)
  const pair = useRef<CrosshairLinePair>({ horizontal: null, vertical: null })
  const echoPair = useRef<CrosshairLinePair>({ horizontal: null, vertical: null })
  // Read outside React, current on every render.
  const savedCamera = useRef(presentation.camera)
  savedCamera.current = presentation.camera
  const refresh = useRef(() => {})

  useEffect(() => {
    const canvas = canvasRef.current
    const layer = layerRef.current
    const host = layer?.parentElement
    if (!canvas || !layer || !host) return
    const view = ownerWindow(canvas)
    const cameraNow = () => pdfLiveCameras.get(id) ?? savedCamera.current
    const viewportNow = () => ({ width: canvas.clientWidth, height: canvas.clientHeight })
    const fit = () => {
      const box = canvas.getBoundingClientRect()
      const hostBox = host.getBoundingClientRect()
      layer.style.left = `${box.left - hostBox.left}px`
      layer.style.top = `${box.top - hostBox.top}px`
      layer.style.width = `${box.width}px`
      layer.style.height = `${box.height}px`
    }

    // The mouse over the canvas, canvas px; null while the lines are hidden.
    let mouse: CrosshairPoint | null = null
    /** Tells the partner; null needs no pane, so it holds after the page view has gone too. */
    const publish = () => {
      if (!pdfViewSync.linked(id)) return
      const pane = mouse && pdfViewSync.pane(id)
      pdfViewSync.pointer(
        id,
        mouse && pane ? crosshairPagePoint(pane, cameraNow(), viewportNow(), mouse) : null,
      )
    }
    const setMouse = (at: CrosshairPoint | null) => {
      mouse = at
      drawCrosshairLines(pair.current, at)
      publish()
    }
    const hide = () => setMouse(null)
    const onMove = (event: PointerEvent) => {
      const shown = crosshairsFollow(event.pointerType) && !crosshairsHiddenOver(event.target)
      setMouse(shown ? crosshairPoint(event, canvas.getBoundingClientRect()) : null)
    }

    const drawEcho = () => {
      const echo = pdfViewSync.echo(id)
      const pane = echo && pdfViewSync.pane(id)
      drawCrosshairLines(
        echoPair.current,
        echo && pane ? crosshairEchoPoint(pane, cameraNow(), viewportNow(), echo) : null,
      )
    }

    // A still mouse over a moving camera is on another page point: mapped once a frame at most.
    let frame = 0
    const onViewMoved = () => {
      drawEcho()
      if (frame || !mouse || !pdfViewSync.linked(id)) return
      frame = view.requestAnimationFrame(() => {
        frame = 0
        publish()
      })
    }
    refresh.current = onViewMoved

    fit()
    drawEcho()
    // In capture: Stitch's gate and a tool's held press stop the move on its way down to the canvas.
    host.addEventListener('pointermove', onMove, { capture: true, passive: true })
    host.addEventListener('pointerleave', hide)
    const offCamera = pdfLiveCameras.subscribe(id, onViewMoved)
    const offEcho = pdfViewSync.onEcho(id, drawEcho)
    // A ghost window opened or closed on a paged tile changes what it shows.
    const offGhosts = pdfViewSync.subscribe(id, drawEcho)
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new view.ResizeObserver(() => {
            // The rulers coming or going move the canvas under a pointer that has not moved.
            hide()
            fit()
            drawEcho()
          })
    observer?.observe(canvas)
    return () => {
      host.removeEventListener('pointermove', onMove, { capture: true })
      host.removeEventListener('pointerleave', hide)
      offCamera()
      offEcho()
      offGhosts()
      observer?.disconnect()
      view.cancelAnimationFrame(frame)
      refresh.current = () => {}
      // The partner's echo ends with this tile's overlay: preference off, or another tab here.
      hide()
      drawCrosshairLines(echoPair.current, null)
    }
  }, [canvasRef, id])

  // The pane rendered: a page turned or a view rotated moves the point at either end, camera or not.
  useEffect(() => refresh.current())

  return (
    <div
      ref={layerRef}
      data-pdf-crosshairs=""
      aria-hidden
      className="pointer-events-none absolute z-[5] overflow-hidden"
    >
      <div
        ref={(element) => {
          pair.current.horizontal = element
        }}
        data-pdf-crosshair="horizontal"
        className="absolute inset-x-0 top-0 h-px"
        style={LINE_STYLE}
      />
      <div
        ref={(element) => {
          pair.current.vertical = element
        }}
        data-pdf-crosshair="vertical"
        className="absolute inset-y-0 left-0 w-px"
        style={LINE_STYLE}
      />
      <div
        ref={(element) => {
          echoPair.current.horizontal = element
        }}
        data-pdf-crosshair-echo="horizontal"
        className="absolute inset-x-0 top-0 h-px border-t border-dashed"
        style={ECHO_STYLE}
      />
      <div
        ref={(element) => {
          echoPair.current.vertical = element
        }}
        data-pdf-crosshair-echo="vertical"
        className="absolute inset-y-0 left-0 w-px border-l border-dashed"
        style={ECHO_STYLE}
      />
    </div>
  )
}
