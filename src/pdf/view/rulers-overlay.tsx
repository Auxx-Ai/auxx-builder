/**
 * The rulers of a page tile: a top and a left ruler and the corner square where they meet, drawn
 * beside the canvas (the pane insets the canvas by `RULER_SIZE_PX`, so nothing is covered). Model
 * in `rulers.ts` (the plan's `rulers.tsx` is this file: a `.ts` and a `.tsx` of one name cannot
 * both be imported).
 *
 * Ticks, labels, the cursor marks and the shaded extents are drawn imperatively from the live
 * camera store (`pdfLiveCameras`), the pointer, the selection store and `pdfRulerExtents`: a pan,
 * a wheel step or a pointer move redraws two small canvases and renders nothing (the `PRP-1` rule).
 *
 * The corner square: a drag sets the page's ruler origin (RG3, `setRulerOriginMutation`), a
 * double-click resets it to the page's top left. A right-click on either ruler switches the page
 * between Real and Paper (RG2, `setRulerUnitsMutation`) and offers Hide rulers (View › Rulers off,
 * a per-browser view preference, so never refused). Where ruler settings cannot change
 * (`editRefusal`; none since project Sheets keep them for the session) the drag and the menu's
 * choices are disabled with that reason.
 *
 * ── Interface for guide lines ──────────────────────────────────────────────────────────
 * - `PdfRulersProps.onRulerDragStart(edge, event)` (through `PdfPaneRulers.onRulerDragStart`): a
 *   primary press on the top (`'top'`: a horizontal guide line) or left (`'left'`: a vertical one)
 *   ruler strip, not the corner. The rulers do nothing else with the press; the handler may capture
 *   the pointer on `event.currentTarget`.
 * - In `rulers.ts`: `rulerPartAt`, `pdfRulerExtents`, `formatRulerDistance`, `rulerScaleAt`,
 *   `rulerFrame`, `rulerReading`.
 */
import {
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '../../ui/components/context-menu'
import { ownerWindow } from '../../app-windows/owner'
import { useTileWindow } from '../../app-windows/tile-window-context'
import type { PdfDisplayUnits } from '../app/format'
import { setRulerOriginMutation, setRulerUnitsMutation } from '../commands/guide-lines'
import type { PdfRunCommand } from '../inspector/run-command'
import { pdfSelectionStore } from '../interaction/selection'
import { markupBounds } from '../markups/geometry/hits'
import type { PdfDocument } from '../model/document'
import { type PdfRulerUnits, pageRulerUnits } from '../model/guide-line'
import { pdfLiveCameras } from '../workspace/camera-store'
import type { PdfPresentation } from '../workspace/contracts'
import { type PageFoldPlace, shownStack, stackPages } from './page-layout'
import { setPdfRulersShown } from './rulers-preference'
import {
  PDF_RULER_ATTRIBUTE,
  type PdfRulerEdge,
  pdfRulerExtents,
  RULER_SIZE_PX,
  type RulerFrame,
  rulerAxes,
  rulerExtentReadings,
  rulerFrame,
  rulerPageAt,
  rulerPagePoint,
  rulerScaleAt,
  rulerScaleRatio,
  rulerScaleSpec,
  rulerTicks,
  rulerUnitName,
} from './rulers'

// ── The component ────────────────────────────────────────────────────────────────────────────────

export interface PdfRulersProps {
  presentation: PdfPresentation
  document: PdfDocument
  /** The folds of hidden sheets, as the page view lays them out (`PdfPaneProps.sheetFolds`). */
  folds?: readonly PageFoldPlace[]
  /** The element the page view fills (the canvas, inset by the rulers): coordinates and pointer. */
  canvasRef: RefObject<HTMLElement | null>
  /** The frame's paper units (Paper, or nothing calibrated). */
  paperUnits: PdfDisplayUnits
  run: PdfRunCommand
  onMessage(message: string | null): void
  /** Why ruler settings cannot change here (a project view), or null. */
  editRefusal?: string | null
  /** The selection shading's color (the scene's selection blue). */
  selectionColor: string
  /** A primary press on the top or left ruler strip (drag out a guide line). */
  onRulerDragStart?(edge: PdfRulerEdge, event: ReactPointerEvent<HTMLElement>): void
}

const NO_FOLDS: readonly PageFoldPlace[] = Object.freeze([])
const FONT = '9px ui-sans-serif, system-ui, sans-serif'

/** What the rulers measure now, kept between draws. */
interface RulerNow {
  frame: RulerFrame | null
  /** The cursor over the pane (canvas px), or null outside it. */
  cursor: { x: number; y: number } | null
  /** The cursor is over the canvas (not a ruler): its page decides the page measured. */
  overCanvas: boolean
  /** The page measured last while the cursor was over the canvas (kept over the rulers). */
  hoveredPageId: string | null
}

export function PdfRulers(props: PdfRulersProps) {
  const { presentation, document } = props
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
  const stack = useMemo(
    () => shownStack(layout, presentation.pageId),
    [layout, presentation.pageId],
  )

  const rootRef = useRef<HTMLDivElement>(null)
  const topRef = useRef<HTMLCanvasElement>(null)
  const leftRef = useRef<HTMLCanvasElement>(null)
  const cornerTextRef = useRef<HTMLSpanElement>(null)
  const topMarkRef = useRef<HTMLDivElement>(null)
  const leftMarkRef = useRef<HTMLDivElement>(null)
  const crossRef = useRef<{ h: HTMLDivElement | null; v: HTMLDivElement | null }>({
    h: null,
    v: null,
  })
  const now = useRef<RulerNow>({
    frame: null,
    cursor: null,
    overCanvas: false,
    hoveredPageId: null,
  })

  // Everything the draw reads, current on every render (the draw itself runs outside React).
  const latest = useRef({ props, stack })
  latest.current = { props, stack }

  const drawRef = useRef<() => void>(() => {})
  drawRef.current = () => {
    const canvasElement = latest.current.props.canvasRef.current
    const top = topRef.current
    const left = leftRef.current
    if (!canvasElement || !top || !left) return
    const { props: p, stack: s } = latest.current
    const viewport = { width: canvasElement.clientWidth, height: canvasElement.clientHeight }
    const camera = pdfLiveCameras.get(p.presentation.id) ?? p.presentation.camera
    const state = now.current
    const slot = rulerPageAt(
      s,
      camera,
      viewport,
      state.overCanvas ? state.cursor : null,
      (state.cursor && state.hoveredPageId) || p.presentation.pageId,
    )
    if (state.overCanvas && slot) state.hoveredPageId = slot.pageId
    const page = slot ? p.document.pages.find((item) => item.id === slot.pageId) : undefined
    const frame = slot ? rulerFrame(slot, page) : null
    state.frame = frame
    const pointOnPage =
      frame && state.cursor && state.overCanvas
        ? rulerPagePoint(frame, camera, viewport, state.cursor)
        : null
    const scale = page
      ? rulerScaleAt(p.document, page, pointOnPage, p.paperUnits)
      : ({ kind: 'paper', units: p.paperUnits } as const)
    const ratio = rulerScaleRatio(scale)
    const spec = rulerScaleSpec(scale)
    const rootElement = rootRef.current
    if (rootElement && rootElement.dataset.pageId !== (frame?.pageId ?? ''))
      rootElement.dataset.pageId = frame?.pageId ?? ''
    const cornerText = cornerTextRef.current
    if (cornerText) {
      // The full name in the attribute and the tooltip; the square is too small for "ft-in".
      const name = rulerUnitName(spec)
      if (cornerText.dataset.pdfRulerUnits !== name) {
        cornerText.dataset.pdfRulerUnits = name
        cornerText.textContent = name === 'ft-in' || name === 'usft' ? 'ft' : name
        cornerText.title = `${scale.kind === 'real' ? 'Real' : 'Paper'} units: ${name}`
      }
    }
    const canvasRect = canvasElement.getBoundingClientRect()
    const topRect = top.getBoundingClientRect()
    const leftRect = left.getBoundingClientRect()
    const offsetX = topRect.left - canvasRect.left
    const offsetY = leftRect.top - canvasRect.top
    const axes = frame ? rulerAxes(frame, camera, viewport) : null

    // Extents: the selected markups on the measured page, and the other owners'.
    const extents: { top: [number, number]; left: [number, number] }[] = []
    const marks = { top: [] as [number, number][], left: [] as [number, number][] }
    if (frame) {
      const selected = pdfSelectionStore(p.presentation.id).get().ids
      if (selected.length) {
        const wanted = new Set(selected)
        let box: { minX: number; maxX: number; minY: number; maxY: number } | null = null
        for (const markup of p.document.records.markups) {
          if (!wanted.has(markup.id) || markup.pageId !== frame.pageId) continue
          const b = markupBounds(markup)
          if (![b.minX, b.maxX, b.minY, b.maxY].every(Number.isFinite)) continue
          box = box
            ? {
                minX: Math.min(box.minX, b.minX),
                maxX: Math.max(box.maxX, b.maxX),
                minY: Math.min(box.minY, b.minY),
                maxY: Math.max(box.maxY, b.maxY),
              }
            : b
        }
        if (box) {
          const r = rulerExtentReadings(frame, {
            x: [box.minX, box.maxX],
            y: [box.minY, box.maxY],
          })
          if (r.top && r.left) extents.push({ top: r.top, left: r.left })
        }
      }
      for (const extent of pdfRulerExtents.get(p.presentation.id)) {
        if (extent.pageId !== frame.pageId) continue
        const r = rulerExtentReadings(frame, extent)
        if (r.top) marks.top.push(r.top)
        if (r.left) marks.left.push(r.left)
      }
    }

    const color = ownerWindow(top).getComputedStyle(top).color
    const drawRuler = (
      element: HTMLCanvasElement,
      edge: PdfRulerEdge,
      lengthPx: number,
      startPx: number,
    ) => {
      const dpr = ownerWindow(element).devicePixelRatio || 1
      const across = RULER_SIZE_PX
      const widthPx = edge === 'top' ? lengthPx : across
      const heightPx = edge === 'top' ? across : lengthPx
      if (element.width !== Math.round(widthPx * dpr)) element.width = Math.round(widthPx * dpr)
      if (element.height !== Math.round(heightPx * dpr)) element.height = Math.round(heightPx * dpr)
      const ctx = element.getContext('2d')
      if (!ctx) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, widthPx, heightPx)
      if (!axes) return
      // Along the ruler: px from its start; across: from the canvas edge outwards (0 at the canvas).
      const valueAtStart = ((edge === 'top' ? axes.x0 : axes.y0) + startPx / axes.pxPerMm) * ratio
      const pxPerMm = axes.pxPerMm / ratio
      const span = (from: number, to: number): [number, number] => [
        (from * ratio - valueAtStart) * pxPerMm,
        (to * ratio - valueAtStart) * pxPerMm,
      ]
      const fillAlong = (a: number, b: number, alpha: number) => {
        const lo = Math.max(-1, Math.min(a, b))
        const hi = Math.min(lengthPx + 1, Math.max(a, b))
        if (hi < lo) return
        ctx.globalAlpha = alpha
        ctx.fillStyle = p.selectionColor
        const w = Math.max(2, hi - lo)
        const at = hi - lo < 2 ? (lo + hi) / 2 - 1 : lo
        if (edge === 'top') ctx.fillRect(at, 0, w, across)
        else ctx.fillRect(0, at, across, w)
        ctx.globalAlpha = 1
      }
      for (const extent of extents) fillAlong(...span(...extent[edge]), 0.28)
      for (const mark of marks[edge]) {
        const [a, b] = span(...mark)
        fillAlong(a, b, Math.abs(b - a) < 2 ? 1 : 0.28)
      }
      ctx.strokeStyle = color
      ctx.fillStyle = color
      ctx.lineWidth = 1
      ctx.font = FONT
      ctx.textBaseline = 'top'
      ctx.beginPath()
      const ticks = rulerTicks({ spec, valueAtStart, pxPerMm, lengthPx })
      // The labels as text on the strip, for assistive reading and tests (the canvas has none).
      const labels = ticks.flatMap((tick) => (tick.label ? [tick.label] : [])).join(' ')
      const stripElement = element.parentElement
      if (stripElement && stripElement.dataset.labels !== labels)
        stripElement.dataset.labels = labels
      for (const tick of ticks) {
        const at = Math.round(tick.px) + 0.5
        const from = tick.major ? 0 : across * 0.62
        if (edge === 'top') {
          ctx.moveTo(at, from)
          ctx.lineTo(at, across)
        } else {
          ctx.moveTo(from, at)
          ctx.lineTo(across, at)
        }
      }
      ctx.stroke()
      for (const tick of ticks) {
        if (!tick.label) continue
        if (edge === 'top') ctx.fillText(tick.label, Math.round(tick.px) + 3, 2)
        else {
          ctx.save()
          ctx.translate(2, Math.round(tick.px) - 3)
          ctx.rotate(-Math.PI / 2)
          ctx.fillText(tick.label, 0, 0)
          ctx.restore()
        }
      }
    }
    drawRuler(top, 'top', top.clientWidth, offsetX)
    drawRuler(left, 'left', left.clientHeight, offsetY)

    // The cursor marks (RG4).
    const cursor = state.cursor
    const topMark = topMarkRef.current
    const leftMark = leftMarkRef.current
    if (topMark) {
      const x = cursor ? cursor.x - offsetX : -1
      topMark.style.display = cursor && x >= 0 && x <= top.clientWidth ? '' : 'none'
      topMark.style.transform = `translateX(${x}px)`
    }
    if (leftMark) {
      const y = cursor ? cursor.y - offsetY : -1
      leftMark.style.display = cursor && y >= 0 && y <= left.clientHeight ? '' : 'none'
      leftMark.style.transform = `translateY(${y}px)`
    }
  }

  // One draw per frame at most, whatever asked for it.
  const tile = useTileWindow()
  const pending = useRef(0)
  const schedule = useRef(() => {})
  schedule.current = () => {
    if (pending.current) return
    pending.current = tile.window.requestAnimationFrame(() => {
      pending.current = 0
      drawRef.current()
    })
  }
  useEffect(() => () => tile.window.cancelAnimationFrame(pending.current), [tile])

  // Redraw after every render (document, page, units, selection color changed).
  useEffect(() => {
    drawRef.current()
  })

  const presentationId = presentation.id
  useEffect(() => {
    const redraw = () => schedule.current()
    const offCamera = pdfLiveCameras.subscribe(presentationId, redraw)
    const offSelection = pdfSelectionStore(presentationId).subscribe(redraw)
    const offExtents = pdfRulerExtents.subscribe(presentationId, redraw)
    return () => {
      offCamera()
      offSelection()
      offExtents()
    }
  }, [presentationId])

  // The pointer over the pane (canvas and rulers) and the sizes.
  const canvasRef = props.canvasRef
  useEffect(() => {
    const canvasElement = canvasRef.current
    const host = rootRef.current?.parentElement
    if (!canvasElement || !host) return
    const onMove = (event: PointerEvent) => {
      const rect = canvasElement.getBoundingClientRect()
      const x = event.clientX - rect.left
      const y = event.clientY - rect.top
      now.current.cursor = { x, y }
      now.current.overCanvas = x >= 0 && y >= 0 && x <= rect.width && y <= rect.height
      schedule.current()
    }
    const onLeave = () => {
      now.current.cursor = null
      now.current.overCanvas = false
      now.current.hoveredPageId = null
      schedule.current()
    }
    host.addEventListener('pointermove', onMove, { passive: true })
    host.addEventListener('pointerleave', onLeave)
    const observer =
      typeof ResizeObserver === 'undefined'
        ? null
        : new (ownerWindow(canvasElement).ResizeObserver)(() => schedule.current())
    observer?.observe(canvasElement)
    if (topRef.current) observer?.observe(topRef.current)
    if (leftRef.current) observer?.observe(leftRef.current)
    return () => {
      host.removeEventListener('pointermove', onMove)
      host.removeEventListener('pointerleave', onLeave)
      observer?.disconnect()
    }
  }, [canvasRef])

  // ── The corner square: origin drag and reset (RG3) ──
  const refusal = props.editRefusal ?? null
  const drag = useRef<{ pointerId: number } | null>(null)
  const showCross = (at: { x: number; y: number } | null) => {
    const { h, v } = crossRef.current
    for (const line of [h, v]) if (line) line.style.display = at ? '' : 'none'
    if (!at) return
    const canvasElement = canvasRef.current
    const host = rootRef.current
    if (!canvasElement || !host) return
    const hostRect = host.getBoundingClientRect()
    const rect = canvasElement.getBoundingClientRect()
    if (h) h.style.transform = `translateY(${at.y + rect.top - hostRect.top}px)`
    if (v) v.style.transform = `translateX(${at.x + rect.left - hostRect.left}px)`
  }
  const canvasPoint = (event: { clientX: number; clientY: number }) => {
    const rect = canvasRef.current?.getBoundingClientRect()
    if (!rect) return null
    const at = { x: event.clientX - rect.left, y: event.clientY - rect.top }
    return at.x >= 0 && at.y >= 0 && at.x <= rect.width && at.y <= rect.height ? at : null
  }
  const onCornerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || drag.current) return
    event.preventDefault()
    event.stopPropagation()
    if (refusal) {
      props.onMessage(refusal)
      return
    }
    drag.current = { pointerId: event.pointerId }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const onCornerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return
    showCross(canvasPoint(event))
  }
  const endDrag = (event: ReactPointerEvent<HTMLDivElement>, commit: boolean) => {
    if (drag.current?.pointerId !== event.pointerId) return
    drag.current = null
    showCross(null)
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId)
    const at = commit ? canvasPoint(event) : null
    const canvasElement = canvasRef.current
    if (!at || !canvasElement) return
    const viewport = { width: canvasElement.clientWidth, height: canvasElement.clientHeight }
    const camera = pdfLiveCameras.get(presentation.id) ?? presentation.camera
    const slot = rulerPageAt(stack, camera, viewport, at, presentation.pageId)
    if (!slot) return
    const point = rulerPagePoint(rulerFrame(slot), camera, viewport, at)
    const rounded = { x: Math.round(point.x * 100) / 100, y: Math.round(point.y * 100) / 100 }
    props.onMessage(props.run(setRulerOriginMutation(slot.pageId, rounded)))
  }
  const measuredPageId = () => now.current.frame?.pageId ?? presentation.pageId
  const onCornerDoubleClick = () => {
    if (refusal) return props.onMessage(refusal)
    const pageId = measuredPageId()
    const page = pageId ? document.pages.find((item) => item.id === pageId) : undefined
    if (!page?.rulerOrigin) return
    props.onMessage(props.run(setRulerOriginMutation(page.id, null)))
  }

  // ── The strips: hand a press to guide lines ──
  const onStripDown = (edge: PdfRulerEdge) => (event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0) return
    props.onRulerDragStart?.(edge, event)
  }

  const strip =
    'absolute overflow-hidden bg-muted text-muted-foreground select-none touch-none border-border'

  return (
    <div
      ref={rootRef}
      data-pdf-rulers=""
      className="pointer-events-none absolute inset-0 z-[5]"
      // A press or menu on the rulers never reaches the pane under them.
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <div className="contents">
            <div
              {...{ [PDF_RULER_ATTRIBUTE]: 'top' }}
              className={`${strip} pointer-events-auto border-b`}
              style={{
                left: RULER_SIZE_PX,
                right: 0,
                top: 'var(--editor-action-bar-height, 0px)',
                height: RULER_SIZE_PX,
              }}
              onPointerDown={onStripDown('top')}
            >
              <canvas ref={topRef} className="block h-full w-full" />
              <div
                ref={topMarkRef}
                data-pdf-ruler-cursor="top"
                className="pointer-events-none absolute inset-y-0 left-0 w-px bg-foreground"
                style={{ display: 'none' }}
              />
            </div>
            <div
              {...{ [PDF_RULER_ATTRIBUTE]: 'left' }}
              className={`${strip} pointer-events-auto border-r`}
              style={{
                left: 0,
                width: RULER_SIZE_PX,
                top: `calc(var(--editor-action-bar-height, 0px) + ${RULER_SIZE_PX}px)`,
                bottom: 0,
              }}
              onPointerDown={onStripDown('left')}
            >
              <canvas ref={leftRef} className="block h-full w-full" />
              <div
                ref={leftMarkRef}
                data-pdf-ruler-cursor="left"
                className="pointer-events-none absolute inset-x-0 top-0 h-px bg-foreground"
                style={{ display: 'none' }}
              />
            </div>
          </div>
        </ContextMenuTrigger>
        <RulerMenu
          unitsOf={() => {
            const pageId = measuredPageId()
            const page = pageId ? document.pages.find((item) => item.id === pageId) : undefined
            return page ? (pageRulerUnits(page) ?? 'real') : 'real'
          }}
          refusal={refusal}
          onUnits={(units) => {
            const pageId = measuredPageId()
            if (pageId) props.onMessage(props.run(setRulerUnitsMutation([pageId], units)))
          }}
          onResetOrigin={onCornerDoubleClick}
        />
      </ContextMenu>
      <div
        {...{ [PDF_RULER_ATTRIBUTE]: 'corner' }}
        role="button"
        tabIndex={-1}
        aria-label="Ruler origin: drag to set, double-click to reset"
        title={refusal ?? 'Drag to set the ruler origin; double-click to reset it'}
        className={`${strip} pointer-events-auto flex items-center justify-center border-r border-b text-[8px] leading-none ${refusal ? 'cursor-not-allowed' : 'cursor-crosshair'}`}
        style={{
          left: 0,
          top: 'var(--editor-action-bar-height, 0px)',
          width: RULER_SIZE_PX,
          height: RULER_SIZE_PX,
        }}
        onPointerDown={onCornerDown}
        onPointerMove={onCornerMove}
        onPointerUp={(event) => endDrag(event, true)}
        onPointerCancel={(event) => endDrag(event, false)}
        onLostPointerCapture={(event) => endDrag(event, false)}
        onDoubleClick={onCornerDoubleClick}
      >
        <span ref={cornerTextRef} data-pdf-ruler-units="" />
      </div>
      {/* The origin drag's cross hairs over the canvas. */}
      <div
        ref={(element) => {
          crossRef.current.h = element
        }}
        className="pointer-events-none absolute inset-x-0 top-0 h-px border-t border-dashed border-foreground"
        style={{ display: 'none' }}
      />
      <div
        ref={(element) => {
          crossRef.current.v = element
        }}
        className="pointer-events-none absolute inset-y-0 left-0 w-px border-l border-dashed border-foreground"
        style={{ display: 'none' }}
      />
    </div>
  )
}

/**
 * The rulers' right-click menu (RG2): Real or Paper for the measured page, Reset origin and Hide
 * rulers.
 */
function RulerMenu(props: RulerMenuProps) {
  return (
    <ContextMenuContent data-pdf-ruler-menu="">
      <RulerMenuItems {...props} />
    </ContextMenuContent>
  )
}

interface RulerMenuProps {
  /** Read when the menu opens (the page measured then). */
  unitsOf(): PdfRulerUnits
  refusal: string | null
  onUnits(units: PdfRulerUnits): void
  onResetOrigin(): void
}

/** Mounted only while the menu is open, so the units are the measured page's at that moment. */
function RulerMenuItems(props: RulerMenuProps) {
  const [units] = useState(props.unitsOf)
  return (
    <>
      <ContextMenuRadioGroup
        value={units}
        onValueChange={(value) => {
          if (value === 'real' || value === 'paper') props.onUnits(value)
        }}
      >
        <ContextMenuRadioItem value="real" disabled={!!props.refusal}>
          Real
        </ContextMenuRadioItem>
        <ContextMenuRadioItem value="paper" disabled={!!props.refusal}>
          Paper
        </ContextMenuRadioItem>
      </ContextMenuRadioGroup>
      <ContextMenuSeparator />
      <ContextMenuItem disabled={!!props.refusal} onSelect={props.onResetOrigin}>
        Reset origin
      </ContextMenuItem>
      <ContextMenuSeparator />
      {/* View › Rulers off: a view preference of this browser, never refused. */}
      <ContextMenuItem onSelect={() => setPdfRulersShown(false)}>Hide rulers</ContextMenuItem>
      {props.refusal && (
        <ContextMenuLabel className="max-w-64 text-xs font-normal text-muted-foreground">
          {props.refusal}
        </ContextMenuLabel>
      )}
    </>
  )
}
