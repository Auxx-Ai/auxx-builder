/**
 * Hide similar on the page: the highlight on a canvas of its own over the page, in page mm, so a
 * pan or a hover redraws no tile, and the gesture's window and card on Inspect's overlay. A hover
 * draws here and sets no React state: the pointer listener asks `hitAt` once a frame and paints.
 */
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { PDF_HIDE_SIMILAR } from '../../../config/pdf-policy'
import type { PdfBox, PdfPoint } from '../../../integrations/pdf'
import { useDomOverlay } from '../../../scene/use-dom-overlay'
import { useSceneTheme } from '../../../scene/scene-theme'
import { usePdfPageScene } from '../../interaction/page-scene-context'
import { pageToStack, stackToScreen } from '../../view/page-layout'
import { InspectPageOverlay } from '../inspect/inspect-overlay'
import type { SimilarHighlightItems } from './hide-similar-model'

const paths = new WeakMap<SimilarHighlightItems, { lines: Path2D; boxes: Path2D }>()

/** The items as paths in page mm, once: a group can hold 100,000 lines. */
function pathsOf(items: SimilarHighlightItems) {
  const known = paths.get(items)
  if (known) return known
  const lines = new Path2D()
  const { lines: l, boxes: b } = items
  for (let i = 0; i < l.length; i += 4) {
    lines.moveTo(l[i], l[i + 1])
    lines.lineTo(l[i + 2], l[i + 3])
  }
  const boxes = new Path2D()
  for (let i = 0; i < b.length; i += 4)
    boxes.rect(b[i], b[i + 1], b[i + 2] - b[i], b[i + 3] - b[i + 1])
  const made = { lines, boxes }
  paths.set(items, made)
  return made
}

const count = (items: SimilarHighlightItems | null) =>
  items ? String(items.lines.length / 4 + items.boxes.length / 4) : '0'

export interface HideSimilarOverlayWindow {
  id: string
  pageId: string
  boxMm: PdfBox
  label: string
  card: ReactNode
  cardOffset?: PdfPoint
}

export function HideSimilarPageOverlay(props: {
  window: HideSimilarOverlayWindow | null
  /** A window can be resized; a click cannot. */
  resizable: boolean
  highlight: SimilarHighlightItems | null
  hitAt(pageId: string, point: PdfPoint, mmPerPixel: number): SimilarHighlightItems | null
  onResize(boxMm: PdfBox): void
  onMoveCard(offset: PdfPoint): void
}) {
  const scene = usePdfPageScene()
  const theme = useSceneTheme()
  const { canvas: pageCanvas, stack, camera, size, mmPerPixel } = scene
  const canvas = useRef<HTMLCanvasElement | null>(null)
  const hover = useRef<SimilarHighlightItems | null>(null)
  const latest = useRef({ ...props, stack, camera, size, mmPerPixel, theme })
  latest.current = { ...props, stack, camera, size, mmPerPixel, theme }

  const draw = useCallback(() => {
    const element = canvas.current
    const context = element?.getContext('2d')
    if (!element || !context) return
    const now = latest.current
    const ratio = element.ownerDocument.defaultView?.devicePixelRatio ?? 1
    const width = Math.round(now.size.width * ratio)
    const height = Math.round(now.size.height * ratio)
    if (element.width !== width) element.width = width
    if (element.height !== height) element.height = height
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.clearRect(0, 0, width, height)
    const paint = (items: SimilarHighlightItems, color: string, widthPx: number) => {
      const slot = now.stack.byId.get(items.pageId)
      if (!slot) return
      const screen = (x: number, y: number) =>
        stackToScreen(now.camera, now.size, pageToStack(slot, { x, y }))
      const o = screen(0, 0)
      const x = screen(1, 0)
      const y = screen(0, 1)
      context.setTransform(
        ratio * (x.x - o.x),
        ratio * (x.y - o.y),
        ratio * (y.x - o.x),
        ratio * (y.y - o.y),
        ratio * o.x,
        ratio * o.y,
      )
      const { lines, boxes } = pathsOf(items)
      context.lineWidth = widthPx * now.mmPerPixel
      context.lineCap = 'round'
      context.strokeStyle = color
      context.fillStyle = color
      context.globalAlpha = 1
      context.stroke(lines)
      context.stroke(boxes)
      context.globalAlpha = PDF_HIDE_SIMILAR.highlightTextOpacity
      context.fill(boxes)
      context.globalAlpha = 1
    }
    if (now.highlight) paint(now.highlight, now.theme.selection, PDF_HIDE_SIMILAR.highlightPx)
    if (hover.current) paint(hover.current, now.theme.hover, PDF_HIDE_SIMILAR.hoverPx)
    element.dataset.hideSimilarHighlight = count(now.highlight)
    element.dataset.hideSimilarHover = count(hover.current)
  }, [])

  useDomOverlay(
    pageCanvas.parentElement,
    <SimilarHighlightCanvas
      canvas={canvas}
      draw={draw}
      revision={[camera, size, props.highlight]}
    />,
  )

  // A new group or a hide: what lay under the pointer may be gone, until it moves again.
  useLayoutEffect(() => {
    hover.current = null
  }, [props.highlight])

  // A hover: once a frame, without React.
  useEffect(() => {
    const view = pageCanvas.ownerDocument.defaultView
    if (!view) return
    let frame = 0
    let pending: PointerEvent | null = null
    const answer = () => {
      frame = 0
      const event = pending
      pending = null
      if (!event) return
      const at = scene.pagePointAt(event)
      const next = at && latest.current.hitAt(at.pageId, at.point, latest.current.mmPerPixel)
      if (next === null && hover.current === null) return
      hover.current = next
      draw()
    }
    const onMove = (event: PointerEvent) => {
      if (event.buttons !== 0) return
      pending = event
      frame ||= view.requestAnimationFrame(answer)
    }
    const onLeave = () => {
      pending = null
      if (!hover.current) return
      hover.current = null
      draw()
    }
    pageCanvas.addEventListener('pointermove', onMove)
    pageCanvas.addEventListener('pointerleave', onLeave)
    return () => {
      view.cancelAnimationFrame(frame)
      pageCanvas.removeEventListener('pointermove', onMove)
      pageCanvas.removeEventListener('pointerleave', onLeave)
    }
  }, [pageCanvas, scene, draw])

  return (
    <InspectPageOverlay
      windows={props.window ? [props.window] : []}
      activeId={props.resizable ? undefined : 'none'}
      onResize={(_id, box) => props.onResize(box)}
      onMoveCard={(_id, offset) => props.onMoveCard(offset)}
    />
  )
}

/** The canvas in its own DOM root, under the card. Paints when the page or the group moves. */
function SimilarHighlightCanvas(props: {
  canvas: { current: HTMLCanvasElement | null }
  draw(): void
  revision: readonly unknown[]
}) {
  // A root closing late (StrictMode mounts twice in dev) must not clear the next root's canvas.
  const { canvas } = props
  const attach = useCallback(
    (element: HTMLCanvasElement) => {
      canvas.current = element
      return () => {
        if (canvas.current === element) canvas.current = null
      }
    },
    [canvas],
  )
  useLayoutEffect(props.draw, props.revision)
  return (
    <canvas
      ref={attach}
      aria-hidden
      data-hide-similar-overlay=""
      className="pointer-events-none absolute inset-0 z-10 size-full"
    />
  )
}
