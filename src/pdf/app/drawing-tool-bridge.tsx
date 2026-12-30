/** The running drawing tool inside the page view's canvas. */
import { useEffect } from 'react'
import { usePdfPageScene } from '../interaction/page-scene-context'
import { pageMarqueeRect } from '../interaction/picking'
import type { measurementDrawer } from '../markups/render/measurements'
import { type PdfToolHost, PdfToolOverlay, pointOnStack, usePdfToolPointer } from '../tools/host'
import type { ViewportSize } from '../view/page-layout'

/**
 * Inside the canvas: the drawing tool's pointer on the canvas (stack mm from the page scene's
 * camera), its preview, its cursor (a crosshair unless the tool gives one), and the canvas and pane size for the badges.
 */
export function DrawingToolBridge({
  host,
  onScene,
  drawMarkup,
  cursor,
}: {
  host: PdfToolHost
  onScene(scene: { canvas: HTMLCanvasElement; size: ViewportSize } | null): void
  drawMarkup: ReturnType<typeof measurementDrawer>
  cursor: string
}) {
  const scene = usePdfPageScene()
  usePdfToolPointer({
    element: scene.canvas,
    // Read at each event: the live camera (`scene.camera` is a getter), so a press given again
    // right after a stitched hand-over is read in the new sheet's terms.
    get camera() {
      return scene.camera
    },
    viewport: scene.size,
    send: host.send,
    // The app's stack, which the tool reads, can be a commit ahead of this scene's while sheets' real
    // sizes arrive: the cursor is read on the pages drawn, then given in the tool's frame.
    rebase: (point) => {
      const to = host.toolStack?.()
      return to ? pointOnStack(point, scene.stack, to) : point
    },
    enabled: true,
    modClicks: () => host.modClicks?.() ?? false,
    wantsTrail: () => host.wantsTrail?.() ?? false,
    takesContext: () => host.takesContext?.() ?? false,
  })
  const { canvas, size } = scene
  useEffect(() => {
    onScene({ canvas, size })
  }, [canvas, size.width, size.height])
  useEffect(() => () => onScene(null), [])
  useEffect(() => {
    canvas.style.cursor = cursor
    return () => {
      canvas.style.cursor = ''
    }
  }, [canvas, cursor])
  useEffect(() => {
    scene.invalidate()
  }, [host.preview])
  // A session's marquee in the shared `.marquee-overlay`: held in page mm, it follows the camera.
  const marquee = host.preview?.marquee ?? null
  const { camera, stack, showMarquee } = scene
  useEffect(() => {
    const slot = marquee && stack.byId.get(marquee.pageId)
    showMarquee(marquee && slot ? pageMarqueeRect(slot, camera, size, marquee) : null)
  }, [marquee, camera, stack, size, showMarquee])
  useEffect(() => () => showMarquee(null), [showMarquee])
  const acquiredCount = host.acquired?.points.length ?? 0
  useEffect(() => {
    canvas.dataset.pdfToolAcquired = String(acquiredCount)
    return () => {
      delete canvas.dataset.pdfToolAcquired
    }
  }, [canvas, acquiredCount])
  return (
    <PdfToolOverlay
      preview={host.preview}
      stack={scene.stack}
      drawMarkup={drawMarkup}
      acquired={host.acquired ?? null}
    />
  )
}
