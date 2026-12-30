/**
 * The Page rail on a page tile: one tick per page in the tile's top-right corner, the current
 * page's longer in the accent, and a band for what the view shows. As the pointer comes close the
 * ticks near it spread and grow (R11); over the rail a label names the page under it (R12). A click
 * goes to that page, a drag scrubs through the pages and Esc puts the view back (R14, R15); as a
 * slider it takes the arrow keys (R16). A six-dot grip under it, shown on hover, moves it anywhere
 * in the tile on the floating surface (`useFloatingSurface`; no flight, no bob), snapping to a
 * corner and settling there as the Navigator does (R21); on the tile's left half its ticks grow to
 * the right.
 *
 * A fold of hidden sheets is a notch across the track between the ticks around it; hidden pages
 * take no ticks (`pageRailTicks`). The rail lays out `folds` as the page view does, so its rows and
 * ticks are the stack's.
 *
 * Shown while View › Page rail is on (`page-rail-preference.ts`), the window is wider than a
 * phone's, the document has two pages or more and the tile has room (`pageRailBox`).
 *
 * Drawn on one canvas outside React (the `PRP-1` rule): it follows the live camera and the pointer
 * by drawing again, and the label is set on its element; React renders only when the pages, the
 * current page, the tile or the switch change. Pointer, click and context menu events of the
 * rail end at its room, so the page view under it never sees them; a wheel over the rail goes on
 * to the page view's canvas.
 */
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { flushSync } from 'react-dom'
import { GripHorizontal } from 'lucide-react'
import {
  NAVIGATOR_SNAP_PX,
  PDF_NAVIGATOR,
  PDF_PAGE_RAIL,
  PDF_PAGE_VIEW,
} from '../../config/pdf-policy'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '../../ui/components/context-menu'
import { floatingPlacementAt } from '../../ui/floating-panel-placement'
import { FLOATING_SURFACE_CLASS, useFloatingSurface } from '../../ui/floating/use-floating-surface'
import { cn } from '../../ui/lib/utils'
import { listenAppWindows } from '../../app-windows/listen'
import { ownerWindow } from '../../app-windows/owner'
import { useTileWindow } from '../../app-windows/tile-window-context'
import { usePdfNavigator } from '../app/navigator-preference'
import {
  pdfPageRailStore,
  setPdfPageRail,
  setPdfPageRailCorner,
  setPdfPageRailPosition,
  usePdfPageRail,
} from '../app/page-rail-preference'
import type { PdfDocument } from '../model/document'
import { pdfLiveCameras } from '../workspace/camera-store'
import type { PdfCamera, PdfPresentation } from '../workspace/contracts'
import {
  type NavigatorCorner,
  navigatorBox,
  navigatorPictureSize,
  navigatorSlot,
} from './navigator'
import { useNavigatorWideWindow } from './navigator-overlay'
import { type PageFoldPlace, type PageStack, stackPages, type ViewportSize } from './page-layout'
import {
  type PageRailBox,
  type PageRailTicks,
  pageRailBand,
  pageRailBox,
  pageRailExtent,
  pageRailLabel,
  pageRailNearest,
  pageRailRoom,
  pageRailStrength,
  pageRailTickLength,
  pageRailTicks,
  pageRailWarp,
} from './page-rail'

export interface PageRailProps {
  presentation: PdfPresentation
  document: PdfDocument
  /** Goes to a page as the left panel does (the page view's Go to page, the zoom kept). */
  onGoToPage(pageId: string): void
  /** A camera for the tab: the pane's page view change `{ camera, pageId }` (Esc after a scrub). */
  onCamera(camera: PdfCamera, pageId: string): void
  /** The folds of hidden sheets among `document.pages`, as the page view gets them (none). */
  folds?: readonly PageFoldPlace[]
}

const NO_FOLDS: readonly PageFoldPlace[] = Object.freeze([])

const NO_SIZE: ViewportSize = Object.freeze({ width: 0, height: 0 })

const stopPropagation = (event: { stopPropagation(): void }) => event.stopPropagation()

const pressNeverIgnored = () => false

const media = (query: string) =>
  typeof window !== 'undefined' && !!window.matchMedia?.(query).matches

/** The rail's room (the pane under the tile's action bar) and the page view's size (the pane). */
function useRoomSizes() {
  const [sizes, setSizes] = useState({ tile: NO_SIZE, viewport: NO_SIZE })
  const observer = useRef<ResizeObserver | null>(null)
  const ref = useCallback((element: HTMLDivElement | null) => {
    observer.current?.disconnect()
    observer.current = null
    const pane = element?.parentElement
    if (!element || !pane || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      const tile = { width: element.clientWidth, height: element.clientHeight }
      const viewport = { width: pane.clientWidth, height: pane.clientHeight }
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
  }, [])
  return [ref, sizes] as const
}

export function PageRail(props: PageRailProps) {
  const { presentation, document } = props
  const folds = props.folds ?? NO_FOLDS
  const preferences = usePdfPageRail()
  const wide = useNavigatorWideWindow()
  const navigator = usePdfNavigator()
  const [coarse] = useState(() => media('(pointer: coarse)'))
  const [roomRef, { tile, viewport }] = useRoomSizes()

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
  const ticks = useMemo(() => pageRailTicks(layout), [layout])

  // A Navigator over the rail's place moves it below or above (R18); where the Navigator is,
  // whether it hides for now or not, so the rail does not jump as the view zooms.
  const slot = navigatorSlot(layout, presentation.pageId)
  const navigatorPlace =
    navigator.overlay && slot
      ? navigatorBox(
          tile,
          navigator,
          navigatorPictureSize(slot, PDF_NAVIGATOR.sizePx[navigator.size]),
        )
      : null
  const hitWidth = coarse ? PDF_PAGE_RAIL.coarseHitWidthPx : PDF_PAGE_RAIL.hitWidthPx
  const box = pageRailBox(tile, hitWidth, preferences, navigatorPlace)
  const shown = preferences.shown && wide && ticks.total >= 2 && !!box

  return (
    <div
      ref={roomRef}
      data-pdf-page-rail-room=""
      aria-hidden={!shown || undefined}
      className="pointer-events-none absolute inset-x-0 top-[var(--editor-action-bar-height,0px)] bottom-0 z-10"
      onPointerDown={stopPropagation}
      onPointerMove={stopPropagation}
      onPointerUp={stopPropagation}
      onPointerCancel={stopPropagation}
      onContextMenu={stopPropagation}
      onClick={stopPropagation}
      onDoubleClick={stopPropagation}
    >
      {shown && box && (
        <RailStrip
          {...props}
          layout={layout}
          ticks={ticks}
          box={box}
          tile={tile}
          viewport={viewport}
          corner={preferences.corner}
        />
      )}
    </div>
  )
}

const CORNERS: readonly { corner: NavigatorCorner; label: string }[] = [
  { corner: 'tl', label: 'Top left' },
  { corner: 'tr', label: 'Top right' },
  { corner: 'bl', label: 'Bottom left' },
  { corner: 'br', label: 'Bottom right' },
]

/** The pointer and the magnification, kept outside React. */
interface RailState {
  /** The pointer's height on the rail, rest px from its top; null before any. */
  pointerY: number | null
  /** The pointer is over the hit strip. */
  over: boolean
  strength: number
  target: number
  scrub: { pointerId: number; camera: PdfCamera; pageId: string | null; index: number } | null
  /** Each tick's shown px as last drawn, for the label and hit tests. */
  positions: number[]
  frame: number
  time: number
}

function RailStrip(
  props: PageRailProps & {
    layout: PageStack
    ticks: PageRailTicks
    box: PageRailBox
    tile: ViewportSize
    viewport: ViewportSize
    corner: NavigatorCorner | null
  },
) {
  const { presentation, document, ticks, box } = props
  const tile = useTileWindow()
  const stripRef = useRef<HTMLDivElement>(null)
  const floatRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const accentRef = useRef<HTMLSpanElement>(null)
  const labelRef = useRef<HTMLDivElement>(null)
  const state = useRef<RailState>({
    pointerY: null,
    over: false,
    strength: 0,
    target: 0,
    scrub: null,
    positions: [],
    frame: 0,
    time: 0,
  })
  const current = Math.max(0, ticks.pageIds.indexOf(presentation.pageId ?? ''))
  const labels = useMemo(
    () => new Map(document.pages.map((page) => [page.id, page.label])),
    [document.pages],
  )
  const latest = useRef({ ...props, current, labels })
  latest.current = { ...props, current, labels }

  /** Each tick's shown px now, and the warp, for the pointer and strength as they are. */
  const positionsNow = useCallback(() => {
    const { ticks, box } = latest.current
    const s = state.current
    const scale = box.height / Math.max(1, ticks.total)
    const focus = s.pointerY ?? box.height / 2
    const warp = pageRailWarp(box.height, scale, focus, s.strength)
    return { scale, focus, warp, positions: ticks.centers.map((u) => warp(u * scale)) }
  }, [])

  const draw = useCallback(() => {
    const canvas = canvasRef.current
    const strip = stripRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !strip || !context) return
    const { ticks, box, layout, viewport, current, presentation, labels } = latest.current
    const s = state.current
    const canvasWindow = ownerWindow(canvas)
    const ratio = canvasWindow.devicePixelRatio || 1
    const width = box.width
    const height = box.height
    if (
      canvas.width !== Math.round(width * ratio) ||
      canvas.height !== Math.round(height * ratio)
    ) {
      canvas.width = Math.round(width * ratio)
      canvas.height = Math.round(height * ratio)
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, width, height)
    const { scale, focus, warp, positions } = positionsNow()
    s.positions = positions
    const ink = canvasWindow.getComputedStyle(canvas).color
    const accent = accentRef.current ? canvasWindow.getComputedStyle(accentRef.current).color : ink
    const { rest, focus: longest } = PDF_PAGE_RAIL.tickPx
    // The ticks start at the edge of the rail nearer the tile's edge and grow inward (R21).
    const onRight = box.side === 'right'
    const edge = onRight ? width - 4 : 4
    const tick = (y: number, length: number, thickness: number) =>
      context.fillRect(onRight ? edge - length : edge, y - thickness / 2, length, thickness)

    // The track: a hairline down the ticks' outer ends.
    context.globalAlpha = 0.35
    context.fillStyle = ink
    const first = positions[0] ?? 0
    const last = positions[positions.length - 1] ?? 0
    context.fillRect(onRight ? edge : edge - 1, first, 1, Math.max(1, last - first))

    // The folds (HS9): a notch across the track at each, between the ticks around it.
    context.globalAlpha = 0.75
    const notch = PDF_PAGE_RAIL.foldNotchPx
    for (const at of ticks.notches) {
      const y = Math.min(
        height - notch.thickness / 2,
        Math.max(notch.thickness / 2, warp(at * scale)),
      )
      context.fillRect(
        (onRight ? edge + 0.5 : edge - 0.5) - notch.length / 2,
        y - notch.thickness / 2,
        notch.length,
        notch.thickness,
      )
    }

    // The band of the view (R8).
    if (viewport.width > 0 && viewport.height > 0) {
      const camera = pdfLiveCameras.get(presentation.id) ?? presentation.camera
      const band = pageRailBand(layout, ticks, camera, viewport)
      let top = warp(band.top * scale)
      let bottom = warp(band.bottom * scale)
      if (bottom - top < PDF_PAGE_RAIL.minBandPx) {
        const middle = (top + bottom) / 2
        top = middle - PDF_PAGE_RAIL.minBandPx / 2
        bottom = middle + PDF_PAGE_RAIL.minBandPx / 2
      }
      context.globalAlpha = 0.2
      context.fillStyle = accent
      const bandWidth = PDF_PAGE_RAIL.currentTickPx + 3
      context.beginPath()
      const bandLeft = onRight ? edge + 2 - bandWidth : edge - 2
      context.roundRect(bandLeft, top, bandWidth, bottom - top, 2)
      context.fill()
    }

    // The ticks: dense ones a strip with every tenth page longer (R9), the current one last.
    const dense = scale < PDF_PAGE_RAIL.denseSpacingPx
    context.fillStyle = ink
    context.globalAlpha = 0.75
    const lengthOf = (i: number, base: number) =>
      s.strength > 0 ? pageRailTickLength(Math.abs(positions[i] - focus), s.strength, base) : base
    for (let i = 0; i < positions.length; i++) {
      if (i === current) continue
      const base = dense && (i + 1) % 10 === 0 ? rest + 4 : rest
      const length = Math.min(longest, lengthOf(i, base))
      tick(positions[i], length, 1)
    }
    context.globalAlpha = 1
    context.fillStyle = accent
    const currentLength = Math.max(PDF_PAGE_RAIL.currentTickPx, lengthOf(current, rest))
    if (positions[current] !== undefined) tick(positions[current], currentLength, 2)

    // The label of the page under the pointer (R12), over the rail or while scrubbing.
    const label = labelRef.current
    if (label) {
      const index =
        s.scrub?.index ??
        (s.over && s.pointerY !== null ? pageRailNearest(positions, s.pointerY) : -1)
      const pageId = ticks.pageIds[index]
      if (pageId === undefined) label.hidden = true
      else {
        label.hidden = false
        label.textContent = pageRailLabel(labels.get(pageId), index, ticks.total)
        label.style.top = `${positions[index]}px`
      }
    }
  }, [positionsNow])

  // One frame at a time; frames go on while the magnification eases.
  const schedule = useCallback(() => {
    const s = state.current
    if (s.frame) return
    s.frame = tile.window.requestAnimationFrame(function step(now) {
      s.frame = 0
      const dt = s.time ? now - s.time : 16
      s.time = now
      const reduced = media('(prefers-reduced-motion: reduce)')
      if (reduced) s.strength = 0
      else if (s.strength !== s.target) {
        s.strength += (s.target - s.strength) * (1 - Math.exp(-dt / PDF_PAGE_RAIL.easeMs))
        if (Math.abs(s.target - s.strength) < 0.01) s.strength = s.target
      }
      draw()
      if (!reduced && s.strength !== s.target) s.frame = tile.window.requestAnimationFrame(step)
      else s.time = 0
    })
  }, [draw, tile])

  // Fully shown while the view moves, the pointer is near or the grip is held; faded after a rest
  // (R19).
  const gripPointer = useRef<number | null>(null)
  const fadeTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const wake = useCallback(() => {
    const float = floatRef.current
    if (!float) return
    float.style.opacity = '1'
    if (fadeTimer.current) clearTimeout(fadeTimer.current)
    fadeTimer.current = setTimeout(
      () => {
        fadeTimer.current = null
        const s = state.current
        if (s.target > 0 || s.scrub || gripPointer.current !== null) return
        if (floatRef.current) floatRef.current.style.opacity = String(PDF_PAGE_RAIL.idleOpacity)
      },
      Math.max(PDF_PAGE_RAIL.idleFadeMs, PDF_PAGE_VIEW.viewRestMs),
    )
  }, [])
  useEffect(
    () => () => {
      if (fadeTimer.current) clearTimeout(fadeTimer.current)
      tile.window.cancelAnimationFrame(state.current.frame)
      state.current.frame = 0
    },
    [tile],
  )

  // Draw again on every render's change (pages, current page, tile) and on the live camera.
  useLayoutEffect(() => {
    draw()
  })
  const presentationId = presentation.id
  useEffect(() => {
    wake()
    return pdfLiveCameras.subscribe(presentationId, () => {
      wake()
      schedule()
    })
  }, [presentationId, schedule, wake])

  // The approach (R11): the pointer anywhere over the pane; a drag of a tool passes untouched.
  useEffect(() => {
    const strip = stripRef.current
    const pane = strip?.closest('[data-pdf-page-rail-room]')?.parentElement
    if (!strip || !pane) return
    const s = state.current
    const away = () => {
      if (s.scrub) return
      s.over = false
      s.target = 0
      schedule()
      wake()
    }
    const move = (event: PointerEvent) => {
      if (event.buttons !== 0 && !s.scrub) return away()
      const rect = strip.getBoundingClientRect()
      const dx =
        event.clientX < rect.left
          ? rect.left - event.clientX
          : event.clientX > rect.right
            ? event.clientX - rect.right
            : 0
      const dy =
        event.clientY < rect.top
          ? rect.top - event.clientY
          : event.clientY > rect.bottom
            ? event.clientY - rect.bottom
            : 0
      const distance = Math.hypot(dx, dy)
      const strength = pageRailStrength(distance)
      if (strength <= 0 && s.target <= 0 && !s.over && !s.scrub) return
      s.pointerY = Math.max(0, Math.min(rect.height, event.clientY - rect.top))
      s.over = distance === 0 || !!s.scrub
      s.target = s.scrub ? 1 : strength
      wake()
      schedule()
    }
    pane.addEventListener('pointermove', move, { passive: true })
    pane.addEventListener('pointerleave', away)
    return () => {
      pane.removeEventListener('pointermove', move)
      pane.removeEventListener('pointerleave', away)
    }
  }, [schedule, wake])

  // A wheel over the rail scrolls the view as over the page (R15).
  useEffect(() => {
    const strip = stripRef.current
    if (!strip) return
    const wheel = (event: WheelEvent) => {
      event.preventDefault()
      const pane = strip.closest('[data-pdf-page-rail-room]')?.parentElement
      const target = pane?.querySelector('[data-pdf-page-view] canvas')
      target?.dispatchEvent(
        new WheelEvent('wheel', {
          bubbles: true,
          cancelable: true,
          clientX: event.clientX,
          clientY: event.clientY,
          deltaX: event.deltaX,
          deltaY: event.deltaY,
          deltaZ: event.deltaZ,
          deltaMode: event.deltaMode,
          ctrlKey: event.ctrlKey,
          metaKey: event.metaKey,
          shiftKey: event.shiftKey,
          altKey: event.altKey,
        }),
      )
    }
    strip.addEventListener('wheel', wheel, { passive: false })
    return () => strip.removeEventListener('wheel', wheel)
  }, [])

  // Click and scrub (R14, R15): the page under the pointer, as it changes; Esc puts the view back.
  const goToIndex = (index: number) => {
    const s = state.current
    const pageId = latest.current.ticks.pageIds[index]
    if (pageId === undefined) return
    if (s.scrub) {
      if (s.scrub.index === index) return
      s.scrub.index = index
    }
    latest.current.onGoToPage(pageId)
  }
  const indexAt = (clientY: number) => {
    const strip = stripRef.current
    if (!strip) return -1
    const s = state.current
    s.pointerY = Math.max(
      0,
      Math.min(latest.current.box.height, clientY - strip.getBoundingClientRect().top),
    )
    return pageRailNearest(positionsNow().positions, s.pointerY)
  }
  const endScrub = useRef<(() => void) | null>(null)
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const s = state.current
    if (event.button !== 0 || s.scrub) return
    event.preventDefault()
    const strip = event.currentTarget
    strip.setPointerCapture(event.pointerId)
    const { presentation } = latest.current
    s.scrub = {
      pointerId: event.pointerId,
      camera: pdfLiveCameras.get(presentation.id) ?? presentation.camera,
      pageId: presentation.pageId ?? null,
      index: -1,
    }
    s.over = true
    s.target = 1
    const key = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key !== 'Escape' || !s.scrub) return
      keyEvent.preventDefault()
      keyEvent.stopPropagation()
      const { camera, pageId } = s.scrub
      const back = pageId ?? latest.current.ticks.pageIds[latest.current.current]
      finish()
      if (back !== undefined) latest.current.onCamera(camera, back)
    }
    const finish = () => {
      stopKey()
      endScrub.current = null
      const pointerId = s.scrub?.pointerId
      s.scrub = null
      if (pointerId !== undefined && strip.hasPointerCapture(pointerId))
        strip.releasePointerCapture(pointerId)
      if (event.pointerType !== 'mouse') {
        s.over = false
        s.target = 0
      }
      wake()
      schedule()
    }
    endScrub.current = finish
    const stopKey = listenAppWindows('window', 'keydown', key, true)
    goToIndex(indexAt(event.clientY))
    wake()
    schedule()
  }
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const s = state.current
    if (s.scrub?.pointerId !== event.pointerId) return
    goToIndex(indexAt(event.clientY))
    schedule()
  }
  const onPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (state.current.scrub?.pointerId === event.pointerId) endScrub.current?.()
  }
  useEffect(() => () => endScrub.current?.(), [])

  // The grip (R21): moves the rail and its grip as one on the floating surface; on release snapped
  // to a corner or left where dropped, settling there. `pageRailBox` rests the rail off its saved
  // place at times (under the top right's clearance, around a Navigator), so the surface is given
  // where it rests as fractions, and a drag starts from there. What is saved is the drop's place.
  // The grip is itself a `role="button"`, so no press in it is the surface's "interactive" kind.
  const room = pageRailRoom(props.tile)
  const extent = pageRailExtent(box)
  const surface = useFloatingSurface<HTMLDivElement>({
    placement: floatingPlacementAt(room, box, extent, PDF_PAGE_RAIL.marginPx),
    room,
    size: extent,
    marginPx: PDF_PAGE_RAIL.marginPx,
    snapPx: NAVIGATOR_SNAP_PX,
    ignoreGrip: pressNeverIgnored,
    onPlace: (placement) => {
      const store = pdfPageRailStore()
      const before = store.getValue()
      if (placement.corner) setPdfPageRailCorner(placement.corner)
      else if (placement.position) setPdfPageRailPosition(placement.position)
      return store.getValue() !== before
    },
  })
  const { surfaceRef } = surface
  const setFloat = useCallback(
    (element: HTMLDivElement | null) => {
      floatRef.current = element
      surfaceRef(element)
    },
    [surfaceRef],
  )
  const onGripDown = (event: ReactPointerEvent<HTMLElement>) => {
    surface.grip.onPointerDown(event)
    if (event.button !== 0 || gripPointer.current !== null) return
    gripPointer.current = event.pointerId
    wake()
  }
  const releaseGrip = (event: ReactPointerEvent<HTMLElement>) => {
    if (gripPointer.current !== event.pointerId) return
    gripPointer.current = null
    wake()
  }

  // The keyboard (R16): a slider over the pages.
  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const { current: index, ticks } = latest.current
    const to =
      event.key === 'ArrowUp' || event.key === 'ArrowLeft' || event.key === 'PageUp'
        ? index - 1
        : event.key === 'ArrowDown' || event.key === 'ArrowRight' || event.key === 'PageDown'
          ? index + 1
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? ticks.total - 1
              : null
    if (to === null) return
    event.preventDefault()
    event.stopPropagation()
    goToIndex(Math.max(0, Math.min(ticks.total - 1, to)))
  }

  const currentId = ticks.pageIds[current]
  const valueText = pageRailLabel(
    currentId !== undefined ? labels.get(currentId) : undefined,
    current,
    ticks.total,
  )

  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>
        {/* The rail and its grip, moved as one (R21); the grip shows on hover of either. */}
        <div
          ref={setFloat}
          {...surface.surfaceProps}
          data-pdf-page-rail-float=""
          data-corner={props.corner ?? undefined}
          data-side={box.side}
          // No tooltip of the pane's (a hovered markup's value) over the rail.
          title=""
          className={cn(
            FLOATING_SURFACE_CLASS,
            'group flex flex-col opacity-100 transition-opacity duration-300 select-none',
          )}
        >
          <div
            ref={stripRef}
            data-pdf-page-rail=""
            role="slider"
            tabIndex={0}
            aria-label="Page rail"
            aria-orientation="vertical"
            aria-valuemin={1}
            aria-valuemax={ticks.total}
            aria-valuenow={current + 1}
            aria-valuetext={valueText}
            className="relative shrink-0 cursor-pointer touch-none rounded-full outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring"
            style={{ height: box.height }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerEnd}
            onPointerCancel={onPointerEnd}
            onLostPointerCapture={onPointerEnd}
            onKeyDown={onKeyDown}
          >
            {/*
             * The Agent panel's glass (`agent-panel.css`): a pill of paper tinted at OKLCH 260 over
             *                 a blur, past the ticks' ends, so the ticks keep the strip's height.
             */}
            <div
              aria-hidden="true"
              className={cn(
                'pointer-events-none absolute inset-x-0 -top-3 -bottom-1.5 rounded-full backdrop-blur-[24px]',
                '[background:linear-gradient(180deg,oklch(92%_0.012_260/0.55),oklch(92%_0.012_260/0.35)),oklch(92%_0.012_260/0.25)] shadow-md shadow-[oklch(14%_0.012_260/0.12)]',
                'dark:[background:linear-gradient(180deg,oklch(27%_0.012_260/0.4),oklch(27%_0.012_260/0.18)),oklch(27%_0.012_260/0.15)] dark:shadow-black/40',
              )}
            />
            <canvas
              ref={canvasRef}
              aria-hidden="true"
              className="absolute inset-0 size-full text-muted-foreground"
            />
            <span ref={accentRef} aria-hidden="true" className="hidden text-accent-500" />
            <div
              ref={labelRef}
              data-pdf-page-rail-label=""
              aria-hidden="true"
              hidden
              className={cn(
                'pointer-events-none absolute -translate-y-1/2 rounded-md border border-border bg-popover px-1.5 py-0.5 text-xs whitespace-nowrap text-popover-foreground shadow-sm',
                box.side === 'right' ? 'right-full mr-1.5' : 'left-full ml-1.5',
              )}
            />
          </div>
          {/* The grip (R21): six dots, on hover and focus, always on touch. */}
          <div
            data-pdf-page-rail-grip=""
            role="button"
            tabIndex={0}
            aria-label="Move page rail"
            className={cn(
              'flex shrink-0 cursor-grab touch-none items-center justify-center rounded-full text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground',
              'group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100 active:cursor-grabbing',
            )}
            style={{
              marginTop: PDF_PAGE_RAIL.gripGapPx,
              height: box.grip - PDF_PAGE_RAIL.gripGapPx,
            }}
            onPointerDown={onGripDown}
            onPointerMove={surface.grip.onPointerMove}
            onPointerUp={(event) => {
              surface.grip.onPointerUp(event)
              releaseGrip(event)
            }}
            onPointerCancel={(event) => {
              surface.grip.onPointerCancel(event)
              releaseGrip(event)
            }}
            onLostPointerCapture={(event) => {
              surface.grip.onLostPointerCapture(event)
              releaseGrip(event)
            }}
          >
            <GripHorizontal aria-hidden="true" className="size-3" />
          </div>
        </div>
      </ContextMenuTrigger>
      <ContextMenuContent data-pdf-page-rail-menu="">
        {CORNERS.map(({ corner, label }) => (
          <ContextMenuItem key={corner} onSelect={() => setPdfPageRailCorner(corner)}>
            {label}
          </ContextMenuItem>
        ))}
        <ContextMenuSeparator />
        <ContextMenuItem onSelect={() => setPdfPageRail(false)}>Hide page rail</ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}
