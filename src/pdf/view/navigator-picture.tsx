/**
 * The PDF Navigator's picture (PDF Navigator plan): the current page with its markups
 * (`PageThumbnail` from the reader's cache, turned as the page view shows it), the part the view
 * shows as a rectangle in the selection blue, the rest dimmed slightly. Used by the overlay on each
 * page tile and by the sidebar section.
 *
 * **No app render per frame** (the `PRP-1` rule): the rectangle follows the presentation's live
 * camera (`pdfLiveCameras`) by setting its element's style; the picture renders again only when
 * the page, its markups or the sizes change.
 *
 * **Pointer (N8):** a drag of the rectangle pans; a press outside it centers the view there and
 * goes on as a drag; the wheel zooms about the point under the pointer; a double-click fits the
 * page. Each step is handed to `onCamera` as the page view hands a pan or wheel step to the app:
 * the app keeps the moving camera in the live store and takes it into the workspace at rest, so
 * the camera is not undoable and a drag renders the page view's scene, not the app.
 */
import { useLayoutEffect, useRef } from 'react'
import { cn } from '../../ui/lib/utils'
import { usePreviewPaper } from '../appearance/use-preview-tone'
import { useTileWindow } from '../../app-windows/tile-window-context'
import type { PlacedFormDraw } from '../forms/appearance-paint'
import type { MarkupBatchDrawer } from '../markups/render/markup-batch-drawing'
import type { PdfPage } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { PageThumbnail } from '../panel/page-thumbnail'
import { thumbnailEdgeFor } from '../panel/reader-data'
import { type PdfLiveCameras, pdfLiveCameras } from '../workspace/camera-store'
import type { PdfCamera } from '../workspace/contracts'
import {
  type NavigatorExtent,
  navigatorCenterCamera,
  navigatorDragCamera,
  navigatorFitCamera,
  navigatorVisibleRect,
  navigatorWheelCamera,
} from './navigator'
import { placeNavigatorRect, useNavigatorPointer } from './navigator-pointer'
import type { PageContent } from '../store/types'
import type { PageSlot, PageStack, ViewportSize } from './page-layout'
import type { PdfPageFade } from './page-view'

export interface NavigatorPictureProps {
  /** What the page is drawn from (`PdfPageViewProps.contentOf` of `page`); null while it opens. */
  content: PageContent | null
  /** The page shown (`slot.pageId`'s page of the document). */
  page: PdfPage
  /** The tab's whole layout (`stackPages` with its rotation and page mode), for Fit page. */
  layout: PageStack
  /** The page's slot in `layout` (`navigatorSlot`): its turn is the picture's. */
  slot: PageSlot
  /** The tab whose live camera the rectangle follows. */
  presentationId: string
  /** The tab's saved camera (`PdfPresentation.camera`), shown while it has no live one. */
  camera: PdfCamera
  /** The tab's page view size, CSS px. */
  viewport: ViewportSize
  /** The markups to draw and Fade drawing (`useNavigatorMarkups`). */
  markups: readonly PdfMarkup[]
  fade: PdfPageFade | null
  /** The tab's PDF layer visibility (`PdfPresentation.layerVisibility`). */
  layerVisibility: Readonly<Record<string, boolean>>
  drawMarkup: MarkupBatchDrawer
  /** The page's headers and footers and owned form fields, as the Pages previews draw them. */
  headerFooters?: readonly PdfMarkup[]
  formDraws?: readonly PlacedFormDraw[]
  /** The picture's size, CSS px (`navigatorPictureSize`). */
  size: NavigatorExtent
  /** A camera for the tab, on page `pageId`: the page view's ordinary change `{ camera, pageId }`. */
  onCamera(camera: PdfCamera, pageId: string): void
  /** Where live cameras are kept; the app's by default. */
  cameras?: PdfLiveCameras
  className?: string
}

export function NavigatorPicture(props: NavigatorPictureProps) {
  const { slot, presentationId, camera, viewport, size } = props
  const cameras = props.cameras ?? pdfLiveCameras
  const tile = useTileWindow()
  const paper = usePreviewPaper()
  const rectRef = useRef<HTMLDivElement>(null)
  const latest = useRef(props)
  latest.current = props

  // The rectangle follows the live camera without rendering.
  useLayoutEffect(() => {
    const place = () => {
      const element = rectRef.current
      if (!element) return
      placeNavigatorRect(
        element,
        navigatorVisibleRect(slot, cameras.get(presentationId) ?? camera, viewport),
      )
    }
    place()
    return cameras.subscribe(presentationId, place)
  }, [cameras, presentationId, slot, camera, viewport.width, viewport.height])

  const { pictureRef, handlers } = useNavigatorPointer({
    cameraNow: () => cameras.get(latest.current.presentationId) ?? latest.current.camera,
    rectOf: (at) => navigatorVisibleRect(latest.current.slot, at, latest.current.viewport),
    center: (at, point) =>
      navigatorCenterCamera(latest.current.slot, at, latest.current.viewport, point),
    drag: (start, delta) =>
      navigatorDragCamera(latest.current.slot, start, latest.current.viewport, delta),
    zoom: (at, point, deltaY) =>
      navigatorWheelCamera(latest.current.slot, at, latest.current.viewport, point, deltaY),
    fit: () =>
      navigatorFitCamera(latest.current.layout, latest.current.slot, latest.current.viewport),
    viewportHeight: () => latest.current.viewport.height,
    emit: (next) => latest.current.onCamera(next, latest.current.slot.pageId),
  })

  const pixelRatio = typeof window === 'undefined' ? 1 : tile.window.devicePixelRatio || 1
  return (
    <div
      ref={pictureRef}
      data-pdf-navigator-picture=""
      data-page-id={slot.pageId}
      className={cn('relative cursor-crosshair overflow-hidden bg-white', props.className)}
      style={{ ...paper, width: size.width, height: size.height, touchAction: 'none' }}
      {...handlers}
    >
      <PageThumbnail
        reader={props.content?.reader ?? null}
        {...(props.content ? { sourceIndex: props.content.sourceIndex } : {})}
        page={props.page}
        rotation={slot.rotation}
        layerVisibility={props.layerVisibility}
        markups={props.markups}
        drawMarkup={props.drawMarkup}
        {...(props.headerFooters ? { headerFooters: props.headerFooters } : {})}
        {...(props.formDraws ? { formDraws: props.formDraws } : {})}
        veil={props.fade}
        current={false}
        variant="fill"
        edgePx={thumbnailEdgeFor(Math.max(size.width, size.height), pixelRatio)}
        className="size-full"
      />
      {/* The visible part; its shadow dims the rest of the page. */}
      <div
        ref={rectRef}
        aria-hidden="true"
        data-pdf-navigator-rect=""
        className="absolute cursor-move border-2 border-info bg-info/10 shadow-[0_0_0_9999px_rgb(0_0_0/0.16)]"
        style={{ display: 'none' }}
      />
    </div>
  )
}
