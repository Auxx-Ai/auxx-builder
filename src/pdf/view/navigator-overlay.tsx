/**
 * The PDF Navigator on a page tile (PDF Navigator plan): a floating `NavigatorPicture` of the tab's
 * current page over its page view. Each pane has its own, showing its own view; place, size and
 * switches are shared (`navigator-preference.ts`).
 *
 * Shown while the preference's `overlay` is on, the window is wider than a phone's
 * (`PHONE_MAX_WIDTH_PX`), the tile has room (`navigatorTooSmall`) and, with Hide when the page fits,
 * the view does not show the whole page. That last check follows the live camera without
 * rendering the app: the overlay renders only when its answer flips.
 *
 * A thin grip along the top edge (shown on hover and focus, always on touch) carries the page label
 * and moves the overlay on the floating surface (`useFloatingSurface`; no flight, no bob): live
 * while dragged, on release snapped to a corner or left where dropped, settling there. A
 * right-click opens the overlay's own menu (N4). Pointer, wheel and context menu events stay in the
 * overlay: the page view under it never sees them.
 */
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { flushSync } from 'react-dom'
import { deviceLayout, useDeviceLayout } from '../../ui/lib/device-layout'
import { PHONE_MAX_WIDTH_PX } from '../../config/editor-policy'
import { NAVIGATOR_SNAP_PX, PDF_NAVIGATOR } from '../../config/pdf-policy'
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from '../../ui/components/context-menu'
import { cn } from '../../ui/lib/utils'
import { FLOATING_SURFACE_CLASS, useFloatingSurface } from '../../ui/floating/use-floating-surface'
import { ownerWindow } from '../../app-windows/owner'
import { useTileWindow } from '../../app-windows/tile-window-context'
import {
  pdfNavigatorStore,
  setPdfNavigatorCorner,
  setPdfNavigatorPosition,
  updatePdfNavigator,
  usePdfNavigator,
} from '../app/navigator-preference'
import type { PdfNavigatorPreferences } from '../app/preferences'
import { measurementDrawer } from '../markups/render/measurements'
import type { PdfDocument, PdfPage } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { usePageFormDraws, usePageMarkups } from '../panel/page-thumbnail'
import { pdfLiveCameras } from '../workspace/camera-store'
import { pdfPaneSizes } from '../workspace/pane-sizes'
import type { PdfCamera, PdfPresentation } from '../workspace/contracts'
import type { HideIsolateView } from './hide-isolate'
import {
  isNavigatorOverlayShown,
  isWholePageVisible,
  type NavigatorCorner,
  type NavigatorSize,
  navigatorPictureSize,
  navigatorSlot,
} from './navigator'
import { useNavigatorMarkups } from './navigator-markups'
import { NavigatorPicture } from './navigator-picture'
import {
  type PageFoldPlace,
  type PageSlot,
  type PageStack,
  stackPages,
  type ViewportSize,
} from './page-layout'
import type { PageContentOf } from '../store/types'
import type { PdfPageFade } from './page-view'

export interface NavigatorOverlayProps {
  presentation: PdfPresentation
  document: PdfDocument
  /** What each page is drawn from, as the tab's page view (`PdfPageViewProps.contentOf`). */
  contentOf: PageContentOf
  /** The tab's headers and footers by page (`useHeaderFooterMarkups`), as its pane draws them. */
  headerFooters?: ReadonlyMap<string, readonly PdfMarkup[]>
  /** The tab's hidden set resolved and Fade drawing, as its pane receives them (N15). */
  hideIsolate?: HideIsolateView | null
  fadeDrawing?: PdfPageFade | null
  /** A camera for the tab: the pane's page view change `{ camera, pageId }`. */
  onCamera(camera: PdfCamera, pageId: string): void
  /** Context menu › Show in sidebar: opens the Navigator section; absent: no such item. */
  onShowInSidebar?(): void
  /**
   * The pane's place isolate bar is shown at its lower right: the overlay's room stops above it
   * (`PDF_NAVIGATOR.isolateBarClearancePx`), so an overlay in a bottom corner never sits under it.
   */
  isolateBarShown?: boolean
  /**
   * The folds of hidden sheets among `document.pages`, as the pane's page view lays them out, so
   * the overlay's page and camera are the view's. Absent: none.
   */
  folds?: readonly PageFoldPlace[]
}

const NO_FOLDS: readonly PageFoldPlace[] = Object.freeze([])

/** A tablet's canvas bar: 44 px buttons and the gap around them. */
const TOUCH_BAR_CLEARANCE_PX = 56

const NO_SIZE: ViewportSize = Object.freeze({ width: 0, height: 0 })

const stopPropagation = (event: { stopPropagation(): void }) => event.stopPropagation()

const pressNeverIgnored = () => false

/**
 * Whether the window this renders in (a tile window's own) is wider than a phone's (N13), rendered
 * again only when that flips.
 */
export function useNavigatorWideWindow(): boolean {
  const tile = useTileWindow()
  const subscribe = useCallback(
    (listener: () => void) => {
      const win = tile.window
      win.addEventListener('resize', listener)
      return () => win.removeEventListener('resize', listener)
    },
    [tile],
  )
  return useSyncExternalStore(
    subscribe,
    () => tile.window.innerWidth > PHONE_MAX_WIDTH_PX && deviceLayout() !== 'phone',
    () => true,
  )
}

/**
 * The overlay's room (`tile`: the pane under the tile's action bar) and the page view's size
 * (`viewport`: the pane), from the element given to the callback ref and its parent. The page
 * view's size also goes to `pdfPaneSizes` for `presentationId`, where the sidebar's Navigator
 * section reads the active tab's (N12); forgotten when the pane goes.
 */
function usePaneSizes(presentationId: string) {
  const [sizes, setSizes] = useState({ tile: NO_SIZE, viewport: NO_SIZE })
  const observer = useRef<ResizeObserver | null>(null)
  const ref = useCallback(
    (element: HTMLDivElement | null) => {
      observer.current?.disconnect()
      observer.current = null
      const pane = element?.parentElement
      if (!element || !pane || typeof ResizeObserver === 'undefined') return
      const measure = () => {
        const tile = { width: element.clientWidth, height: element.clientHeight }
        const viewport = { width: pane.clientWidth, height: pane.clientHeight }
        pdfPaneSizes.set(presentationId, viewport)
        setSizes((before) =>
          before.tile.width === tile.width &&
          before.tile.height === tile.height &&
          before.viewport.width === viewport.width &&
          before.viewport.height === viewport.height
            ? before
            : { tile, viewport },
        )
      }
      // A size from the observer renders before the paint (flushSync), so the overlay moves in the
      // same frame as the room: the action bar showing or going never paints it at the old place.
      const observing = new (ownerWindow(element).ResizeObserver)(() => flushSync(measure))
      observer.current = observing
      observing.observe(element)
      observing.observe(pane)
      measure()
    },
    [presentationId],
  )
  useLayoutEffect(() => () => pdfPaneSizes.delete(presentationId), [presentationId])
  return [ref, sizes] as const
}

export function NavigatorOverlay(props: NavigatorOverlayProps) {
  const { presentation, document } = props
  const preferences = usePdfNavigator()
  const wide = useNavigatorWideWindow()
  const tablet = useDeviceLayout() === 'tablet'
  const [roomRef, { tile, viewport }] = usePaneSizes(presentation.id)

  const folds = props.folds ?? NO_FOLDS
  const layout = useMemo(
    () =>
      stackPages(
        document.pages,
        presentation.rotation,
        { mode: presentation.pageMode, coverPage: presentation.coverPage },
        undefined,
        folds,
      ),
    [document.pages, presentation.rotation, presentation.pageMode, presentation.coverPage, folds],
  )
  const slot = navigatorSlot(layout, presentation.pageId)
  const page = slot ? document.pages.find((p) => p.id === slot.pageId) : undefined

  // Hide when the page fits (N10): the answer follows the live camera; a render only when it flips.
  const cameraId = presentation.id
  const savedCamera = presentation.camera
  const wholePage = useSyncExternalStore(
    useCallback((listener) => pdfLiveCameras.subscribe(cameraId, listener), [cameraId]),
    () => !!slot && isWholePageVisible(slot, pdfLiveCameras.get(cameraId) ?? savedCamera, viewport),
  )

  const extent = slot
    ? navigatorPictureSize(slot, PDF_NAVIGATOR.sizePx[preferences.size])
    : { width: 0, height: 0 }
  const shown =
    !!slot &&
    !!page &&
    isNavigatorOverlayShown({
      overlay: preferences.overlay,
      wide,
      tile,
      extent,
      autoHide: preferences.autoHide,
      wholePage,
    })

  return (
    // The overlay's room: the pane under the tile's action bar; it takes no pointer itself. Events
    // of the overlay and of its portalled menu end here, so the pane's menu trigger (right-click,
    // long press) never sees them.
    <div
      ref={roomRef}
      aria-hidden={!shown || undefined}
      className="pointer-events-none absolute inset-x-0 top-[var(--editor-action-bar-height,0px)] z-10"
      style={{
        bottom: props.isolateBarShown
          ? PDF_NAVIGATOR.isolateBarClearancePx
          : // Above a tablet's canvas bar, which takes most of the width.
            tablet
            ? TOUCH_BAR_CLEARANCE_PX
            : 0,
      }}
      onPointerDown={stopPropagation}
      onPointerMove={stopPropagation}
      onPointerUp={stopPropagation}
      onPointerCancel={stopPropagation}
      onContextMenu={stopPropagation}
      onClick={stopPropagation}
      onDoubleClick={stopPropagation}
    >
      {shown && slot && page && (
        <NavigatorFloat
          {...props}
          preferences={preferences}
          tile={tile}
          extent={extent}
          viewport={viewport}
          layout={layout}
          slot={slot}
          page={page}
        />
      )}
    </div>
  )
}

/** The shown overlay: placed, dragged by its grip, with its menu. */
function NavigatorFloat(
  props: NavigatorOverlayProps & {
    preferences: Readonly<PdfNavigatorPreferences>
    tile: ViewportSize
    extent: { width: number; height: number }
    viewport: ViewportSize
    layout: PageStack
    slot: PageSlot
    page: PdfPage
  },
) {
  const { presentation, document, preferences, tile, extent, slot, page } = props
  // The Pages previews' drawer (N2), made again only when the document changes.
  const drawMarkup = useMemo(() => measurementDrawer(document), [document])
  const pageMarkups = usePageMarkups(document).get(page.id)
  const formDraws = usePageFormDraws(document).get(page.id)
  const { markups, fade } = useNavigatorMarkups(page.id, pageMarkups, {
    hideIsolate: props.hideIsolate ?? null,
    fadeDrawing: props.fadeDrawing ?? null,
    showMarkups: preferences.markups,
  })

  // Placed in the room `usePaneSizes` measures, which moves it in the same frame as the room. The
  // grip is itself a `role="button"`, so no press in it is the surface's "interactive" kind.
  const surface = useFloatingSurface<HTMLDivElement>({
    placement: preferences,
    room: tile,
    size: extent,
    marginPx: PDF_NAVIGATOR.tileMarginPx,
    snapPx: NAVIGATOR_SNAP_PX,
    ignoreGrip: pressNeverIgnored,
    onPlace: (placement) => {
      const store = pdfNavigatorStore()
      const before = store.getValue()
      if (placement.corner) setPdfNavigatorCorner(placement.corner)
      else if (placement.position) setPdfNavigatorPosition(placement.position)
      return store.getValue() !== before
    },
  })

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        <div
          ref={surface.surfaceRef}
          {...surface.surfaceProps}
          data-pdf-navigator=""
          data-corner={preferences.corner ?? undefined}
          data-size={preferences.size}
          // No tooltip of the pane's (a hovered markup's value) over the overlay.
          title=""
          className={cn(
            FLOATING_SURFACE_CLASS,
            'group overflow-hidden rounded-md border border-border bg-background shadow-md select-none',
          )}
        >
          <NavigatorPicture
            content={props.contentOf(page.id)}
            page={page}
            layout={props.layout}
            slot={slot}
            presentationId={presentation.id}
            camera={presentation.camera}
            viewport={props.viewport}
            markups={markups}
            fade={fade}
            layerVisibility={presentation.layerVisibility}
            drawMarkup={drawMarkup}
            {...(props.headerFooters?.get(page.id)
              ? { headerFooters: props.headerFooters.get(page.id)! }
              : {})}
            {...(formDraws ? { formDraws } : {})}
            size={extent}
            onCamera={props.onCamera}
          />
          {/* The grip (N9): moves the overlay; shown on hover and focus, always on touch. */}
          <div
            data-pdf-navigator-grip=""
            role="button"
            tabIndex={0}
            aria-label={`Move navigator, page ${page.label}`}
            title={page.label}
            className={cn(
              'absolute inset-x-0 top-0 flex h-4 cursor-grab touch-none items-center justify-center border-b border-border bg-background/90 px-1.5 text-[10px] leading-none text-muted-foreground opacity-0 transition-opacity',
              'group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 active:cursor-grabbing',
            )}
            {...surface.grip}
          >
            <span className="truncate">{page.label}</span>
          </div>
        </div>
      </ContextMenuTrigger>
      <NavigatorMenu preferences={preferences} onShowInSidebar={props.onShowInSidebar} />
    </ContextMenu>
  )
}

const CORNERS: readonly { corner: NavigatorCorner; label: string }[] = [
  { corner: 'tl', label: 'Top left' },
  { corner: 'tr', label: 'Top right' },
  { corner: 'bl', label: 'Bottom left' },
  { corner: 'br', label: 'Bottom right' },
]

const SIZES: readonly { size: NavigatorSize; label: string }[] = [
  { size: 'small', label: 'Small' },
  { size: 'medium', label: 'Medium' },
  { size: 'large', label: 'Large' },
]

const isSize = (value: string): value is NavigatorSize => SIZES.some((s) => s.size === value)

/** The overlay's menu (N4, the plan's "Context menu" table). */
function NavigatorMenu({
  preferences,
  onShowInSidebar,
}: {
  preferences: Readonly<PdfNavigatorPreferences>
  onShowInSidebar?: (() => void) | undefined
}) {
  return (
    <ContextMenuContent data-pdf-navigator-menu="">
      {CORNERS.map(({ corner, label }) => (
        <ContextMenuItem key={corner} onSelect={() => setPdfNavigatorCorner(corner)}>
          {label}
        </ContextMenuItem>
      ))}
      <ContextMenuSeparator />
      <ContextMenuSub>
        <ContextMenuSubTrigger>Size</ContextMenuSubTrigger>
        <ContextMenuSubContent data-pdf-navigator-submenu="Size">
          <ContextMenuRadioGroup
            value={preferences.size}
            onValueChange={(value) => isSize(value) && updatePdfNavigator({ size: value })}
          >
            {SIZES.map(({ size, label }) => (
              <ContextMenuRadioItem key={size} value={size}>
                {label}
              </ContextMenuRadioItem>
            ))}
          </ContextMenuRadioGroup>
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuCheckboxItem
        checked={preferences.markups}
        onCheckedChange={(checked) => updatePdfNavigator({ markups: checked === true })}
      >
        Show markups
      </ContextMenuCheckboxItem>
      <ContextMenuCheckboxItem
        checked={preferences.autoHide}
        onCheckedChange={(checked) => updatePdfNavigator({ autoHide: checked === true })}
      >
        Hide when the page fits
      </ContextMenuCheckboxItem>
      <ContextMenuSeparator />
      {onShowInSidebar && (
        <ContextMenuItem onSelect={onShowInSidebar}>Show in sidebar</ContextMenuItem>
      )}
      <ContextMenuItem onSelect={() => updatePdfNavigator({ overlay: false })}>
        Hide navigator
      </ContextMenuItem>
    </ContextMenuContent>
  )
}
