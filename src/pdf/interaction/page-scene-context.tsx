/**
 * What the page view's canvas offers the parts mounted in its slots (PDF-2 brief, P2-g): tool
 * previews (`P2-h`, `P2-i`), grips (`P2-j`) and the text editor overlay. They read the stack, the
 * camera and the pane size, and convert pointer events to a page point, from `usePdfPageScene()`;
 * `PdfPageGroup` draws its children in one page's mm (the same transform as the markup layer).
 */
import { createContext, type ReactNode, useContext, useMemo, useSyncExternalStore } from 'react'
import { Matrix4 } from 'three'
import type { PdfPoint } from '../../integrations/pdf'
import { affineMatrixElements, pageToStackAffine } from '../markups/render/page-transform'
import {
  type PageStack,
  type ViewportSize,
  cssPxPerMm,
  screenToStack,
  stackToPageMm,
} from '../view/page-layout'
import type { PdfCamera } from '../workspace/contracts'
import { type PaneRect, pagePointAt } from './picking'
import { registerPerfProbe } from '../../integrations/pdf/perf-probes'

let overlayProviderRenders = 0
registerPerfProbe('pdfOverlayProviderRenders', () => overlayProviderRenders)
const noSubscription = () => () => {}
const noMarquee = () => {}

export interface PdfPageScene {
  /** The canvas (pointer listeners, pick providers on layers `model` and `dimensions`). */
  canvas: HTMLCanvasElement
  stack: PageStack
  camera: PdfCamera
  size: ViewportSize
  /** Stack (= page) mm per CSS pixel at the current zoom. */
  mmPerPixel: number
  /** A pointer event's position in stack mm. */
  toStack(event: { clientX: number; clientY: number }): PdfPoint
  /** The page under a pointer event and the point in its page mm; null off every page. */
  pagePointAt(event: {
    clientX: number
    clientY: number
  }): { pageId: string; point: PdfPoint } | null
  /** A stack point on page `pageId` in that page's mm (beyond the page it extrapolates). */
  toPageMm(pageId: string, point: PdfPoint): PdfPoint | null
  /** Asks for a frame (the canvas draws on demand). */
  invalidate(): void
  /** Shows a marquee in the view's shared `.marquee-overlay`, or none (a tool's, in pane px). */
  showMarquee(rect: PaneRect | null): void
}

const PdfPageSceneContext = createContext<PdfPageScene | null>(null)

/** The page scene of the enclosing page view; throws outside one. */
export function usePdfPageScene(): PdfPageScene {
  const scene = useContext(PdfPageSceneContext)
  if (!scene) throw new Error('usePdfPageScene: outside a PdfPageView canvas')
  return scene
}

export function PdfPageSceneProvider(props: {
  canvas: HTMLCanvasElement
  stack: PageStack
  camera: PdfCamera
  /** Exact camera updates are isolated to this overlay subtree, not the page/tile scene. */
  liveCamera?: {
    subscribeCamera(listener: () => void): () => void
    readCamera(): PdfCamera
  }
  size: ViewportSize
  invalidate(): void
  /** Absent: a host with no `.marquee-overlay` (a board's text editor); none is shown. */
  showMarquee?(rect: PaneRect | null): void
  children?: ReactNode
}) {
  overlayProviderRenders++
  const { canvas, stack, size, invalidate, liveCamera, showMarquee = noMarquee } = props
  const camera = useSyncExternalStore(
    liveCamera?.subscribeCamera ?? noSubscription,
    liveCamera?.readCamera ?? (() => props.camera),
    () => props.camera,
  )
  const value = useMemo<PdfPageScene>(() => {
    const toStack = (event: { clientX: number; clientY: number }) => {
      const bounds = canvas.getBoundingClientRect()
      return screenToStack(liveCamera?.readCamera() ?? camera, size, {
        x: event.clientX - bounds.left,
        y: event.clientY - bounds.top,
      })
    }
    return {
      canvas,
      stack,
      get camera() {
        return liveCamera?.readCamera() ?? camera
      },
      size,
      get mmPerPixel() {
        return 1 / cssPxPerMm((liveCamera?.readCamera() ?? camera).zoom)
      },
      toStack,
      pagePointAt: (event) => pagePointAt(stack, toStack(event)),
      toPageMm(pageId, point) {
        const slot = stack.byId.get(pageId)
        return slot ? stackToPageMm(slot, point) : null
      },
      invalidate,
      showMarquee,
    }
  }, [canvas, stack, camera, size, invalidate, liveCamera, showMarquee])
  return <PdfPageSceneContext.Provider value={value}>{props.children}</PdfPageSceneContext.Provider>
}

/** Children drawn in page `pageId`'s mm (origin lower-left of the unrotated page, Y up), at `z`. */
export function PdfPageGroup(props: { pageId: string; z?: number; children?: ReactNode }) {
  const { stack } = usePdfPageScene()
  const slot = stack.byId.get(props.pageId)
  const z = props.z ?? 0
  const matrix = useMemo(
    () => (slot ? new Matrix4().fromArray(affineMatrixElements(pageToStackAffine(slot), z)) : null),
    [slot, z],
  )
  if (!matrix) return null
  return (
    <group matrix={matrix} matrixAutoUpdate={false}>
      {props.children}
    </group>
  )
}
