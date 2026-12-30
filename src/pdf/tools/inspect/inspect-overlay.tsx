import { useRef, useState, type ReactNode, type PointerEvent, type CSSProperties } from 'react'
import type { PdfBox, PdfPoint } from '../../../integrations/pdf'
import { PortalContainerProvider } from '../../../ui/components/portal-container'
import { TooltipProvider } from '../../../ui/components/tooltip'
import { cn } from '../../../ui/lib/utils'
import { useDomOverlay } from '../../../scene/use-dom-overlay'
import { usePdfPageScene } from '../../interaction/page-scene-context'
import type { InspectEvidence } from '../../drawing-index/inspect-types'
import { pageToStack, screenToStack, stackToPageMm, stackToScreen } from '../../view/page-layout'
import {
  INSPECT_CARD_MIN_HEIGHT,
  InspectCardGripContext,
  inspectCardOffset,
  inspectCardPlace,
  inspectEvidenceOutlined,
  resizeInspectionBox,
  type InspectCardGrip,
  type InspectCorner,
} from './inspect-overlay-model'

export interface InspectOverlayWindow {
  id: string
  pageId: string
  boxMm: PdfBox
  pinned?: boolean
  label?: string
  card?: ReactNode
  cardOffset?: PdfPoint
}
export interface InspectPageOverlayProps {
  windows: readonly InspectOverlayWindow[]
  evidence?: readonly InspectEvidence[]
  activeId?: string
  onResize(id: string, boxMm: PdfBox): void
  onMoveCard(id: string, offset: PdfPoint): void
}
interface ScreenWindow extends InspectOverlayWindow {
  box: PdfBox
}

const ARROW_STEPS: Record<string, PdfPoint> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
}
const CARD_ARROW_PX = 10

/** Mounted in PdfPageView.overlays: page-paper geometry follows rotation, zoom and pan. */
export function InspectPageOverlay(props: InspectPageOverlayProps) {
  const scene = usePdfPageScene()
  const projectBox = (pageId: string, box: PdfBox) => {
    const slot = scene.stack.byId.get(pageId)
    if (!slot) return null
    const points = [
      { x: box.minX, y: box.minY },
      { x: box.maxX, y: box.maxY },
      { x: box.minX, y: box.maxY },
      { x: box.maxX, y: box.minY },
    ].map((point) => stackToScreen(scene.camera, scene.size, pageToStack(slot, point)))
    return {
      minX: Math.min(...points.map((p) => p.x)),
      minY: Math.min(...points.map((p) => p.y)),
      maxX: Math.max(...points.map((p) => p.x)),
      maxY: Math.max(...points.map((p) => p.y)),
    }
  }
  const windows = props.windows.flatMap((window) => {
    const box = projectBox(window.pageId, window.boxMm)
    return box ? [{ ...window, box }] : []
  })
  const evidence = (props.evidence ?? []).flatMap((item) => {
    const box = projectBox(item.pageId, item.boxMm)
    return box ? [{ box, label: item.label }] : []
  })
  const evidencePolygons = (props.evidence ?? []).flatMap((item) => {
    const slot = scene.stack.byId.get(item.pageId)
    if (!slot || !item.outline?.length) return []
    return [
      item.outline.map((point) =>
        stackToScreen(scene.camera, scene.size, pageToStack(slot, point)),
      ),
    ]
  })
  const resize = (id: string, screenBox: PdfBox) => {
    const window = props.windows.find((window) => window.id === id)
    const slot = window && scene.stack.byId.get(window.pageId)
    if (!window || !slot) return
    const a = stackToPageMm(
      slot,
      screenToStack(scene.camera, scene.size, { x: screenBox.minX, y: screenBox.minY }),
    )
    const b = stackToPageMm(
      slot,
      screenToStack(scene.camera, scene.size, { x: screenBox.maxX, y: screenBox.maxY }),
    )
    props.onResize(id, {
      minX: Math.min(a.x, b.x),
      minY: Math.min(a.y, b.y),
      maxX: Math.max(a.x, b.x),
      maxY: Math.max(a.y, b.y),
    })
  }
  useDomOverlay(
    scene.canvas.parentElement,
    <PortalContainerProvider value={{ container: scene.canvas.ownerDocument.body, hidden: false }}>
      {/* A root of its own: the app's tooltip provider does not reach it. */}
      <TooltipProvider>
        <InspectOverlay
          windows={windows}
          evidence={evidence}
          evidencePolygons={evidencePolygons}
          size={scene.size}
          activeId={props.activeId}
          onResize={resize}
          onMoveCard={props.onMoveCard}
        />
      </TooltipProvider>
    </PortalContainerProvider>,
  )
  return null
}

/** DOM layer takes no pointer input except the card and the four window grips. */
export function InspectOverlay(props: {
  windows: readonly ScreenWindow[]
  evidence?: readonly { box: PdfBox; label: string }[]
  evidencePolygons?: readonly (readonly PdfPoint[])[]
  size: { width: number; height: number }
  activeId?: string
  onResize(id: string, screenBox: PdfBox): void
  onMoveCard(id: string, offset: PdfPoint): void
}) {
  const room = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<{
    id: string
    corner: InspectCorner
    box: PdfBox
    current: PdfBox
  } | null>(null)
  const [cardDrag, setCardDrag] = useState<{
    id: string
    x: number
    y: number
    start: PdfPoint
    current: PdfPoint
  } | null>(null)
  const cardGrip = (
    id: string,
    place: { left: number; top: number; width: number },
    offset: PdfPoint,
  ): InspectCardGrip => ({
    onPointerDown: (event) => {
      if (event.button !== 0) return
      // Not stopped: a menu open on this card dismisses on pointer-down at the document.
      event.preventDefault()
      event.currentTarget.setPointerCapture(event.pointerId)
      setCardDrag({ id, x: event.clientX, y: event.clientY, start: offset, current: offset })
    },
    onPointerMove: (event) => {
      if (cardDrag?.id !== id) return
      const wanted = {
        x: cardDrag.start.x + event.clientX - cardDrag.x,
        y: cardDrag.start.y + event.clientY - cardDrag.y,
      }
      setCardDrag({ ...cardDrag, current: inspectCardOffset(place, wanted, props.size) })
    },
    onPointerUp: (event) => {
      if (cardDrag?.id !== id) return
      event.currentTarget.releasePointerCapture(event.pointerId)
      setCardDrag(null)
      if (cardDrag.current !== cardDrag.start) props.onMoveCard(id, cardDrag.current)
    },
    onPointerCancel: () => setCardDrag(null),
    onLostPointerCapture: () => setCardDrag(null),
    onKeyDown: (event) => {
      const step = ARROW_STEPS[event.key]
      if (!step) return
      event.preventDefault()
      event.stopPropagation()
      const px = CARD_ARROW_PX * (event.shiftKey ? 5 : 1)
      const wanted = { x: offset.x + step.x * px, y: offset.y + step.y * px }
      props.onMoveCard(id, inspectCardOffset(place, wanted, props.size))
    },
  })
  const localPoint = (event: PointerEvent): PdfPoint => {
    const bounds = room.current?.getBoundingClientRect()
    return {
      x: Math.max(0, Math.min(props.size.width, event.clientX - (bounds?.left ?? 0))),
      y: Math.max(0, Math.min(props.size.height, event.clientY - (bounds?.top ?? 0))),
    }
  }
  return (
    <div
      ref={room}
      data-pdf-inspect-overlay=""
      className="pointer-events-none absolute inset-0 z-20 overflow-hidden"
    >
      {(props.evidence ?? []).map(({ box, label }, index) => (
        <div
          key={`${index}:${box.minX}:${box.minY}`}
          data-inspect-evidence=""
          className={cn(
            'absolute z-10 rounded-xs border-info',
            inspectEvidenceOutlined(box) ? 'border' : 'border-2 bg-info/15',
          )}
          style={boxStyle(box)}
        >
          {label && (
            <span className="absolute top-full left-0 mt-0.5 rounded-sm bg-info px-1 text-[10px] leading-4 whitespace-nowrap text-white">
              {label}
            </span>
          )}
        </div>
      ))}
      {!!props.evidencePolygons?.length && (
        <svg aria-hidden className="absolute inset-0 size-full overflow-visible">
          {props.evidencePolygons.map((points, index) => {
            const outlined = inspectEvidenceOutlined({
              minX: Math.min(...points.map((point) => point.x)),
              minY: Math.min(...points.map((point) => point.y)),
              maxX: Math.max(...points.map((point) => point.x)),
              maxY: Math.max(...points.map((point) => point.y)),
            })
            return (
              <polygon
                key={index}
                points={points.map((point) => `${point.x},${point.y}`).join(' ')}
                stroke="var(--info)"
                strokeWidth={outlined ? 1 : 2}
                fill={outlined ? 'none' : 'var(--info)'}
                fillOpacity="0.15"
              />
            )
          })}
        </svg>
      )}
      {props.windows.map((window) => {
        const box = drag?.id === window.id ? drag.current : window.box
        const anchor = inspectCardPlace(box, props.size)
        const offset =
          cardDrag?.id === window.id
            ? cardDrag.current
            : inspectCardOffset(anchor, window.cardOffset ?? { x: 0, y: 0 }, props.size)
        const place = { ...anchor, left: anchor.left + offset.x, top: anchor.top + offset.y }
        const beforeBox = place.left + place.width <= box.minX
        const corners: readonly InspectCorner[] = ['nw', 'ne', 'sw', 'se']
        return (
          <div key={window.id}>
            <div
              data-inspect-window={window.id}
              className="absolute border border-info bg-info/5"
              style={{ ...boxStyle(box), borderStyle: window.pinned ? 'dashed' : 'solid' }}
            >
              {window.label && (
                <span className="absolute bottom-full left-0 max-w-full truncate rounded-t-sm bg-popover px-1 text-[10px] text-popover-foreground">
                  {window.label}
                </span>
              )}
              {(!props.activeId || props.activeId === window.id) &&
                corners.map((corner) => (
                  <button
                    key={corner}
                    type="button"
                    aria-label={`Resize inspection ${corner}`}
                    className="pointer-events-auto absolute size-2.5 touch-none border border-info bg-background"
                    style={{
                      left: corner.endsWith('w') ? -5 : 'calc(100% - 5px)',
                      top: corner.startsWith('n') ? -5 : 'calc(100% - 5px)',
                      cursor: corner === 'nw' || corner === 'se' ? 'nwse-resize' : 'nesw-resize',
                    }}
                    onPointerDown={(event) => {
                      event.preventDefault()
                      event.stopPropagation()
                      event.currentTarget.setPointerCapture(event.pointerId)
                      setDrag({ id: window.id, corner, box, current: box })
                    }}
                    onPointerMove={(event) => {
                      if (!drag || drag.id !== window.id) return
                      event.stopPropagation()
                      const current = resizeInspectionBox(drag.box, drag.corner, localPoint(event))
                      setDrag({ ...drag, current })
                    }}
                    onPointerUp={(event) => {
                      if (!drag || drag.id !== window.id) return
                      event.preventDefault()
                      event.stopPropagation()
                      const next = resizeInspectionBox(drag.box, drag.corner, localPoint(event))
                      event.currentTarget.releasePointerCapture(event.pointerId)
                      setDrag(null)
                      if (next.maxX - next.minX >= 2 && next.maxY - next.minY >= 2)
                        props.onResize(window.id, next)
                    }}
                    onPointerCancel={() => setDrag(null)}
                    onLostPointerCapture={() => setDrag(null)}
                    onKeyDown={(event) => {
                      const step = ARROW_STEPS[event.key]
                      if (!step) return
                      event.preventDefault()
                      event.stopPropagation()
                      const current = {
                        x: corner.endsWith('w') ? box.minX : box.maxX,
                        y: corner.startsWith('n') ? box.minY : box.maxY,
                      }
                      const factor = event.shiftKey ? 10 : 1
                      const next = resizeInspectionBox(box, corner, {
                        x: current.x + step.x * factor,
                        y: current.y + step.y * factor,
                      })
                      if (next.maxX - next.minX >= 2 && next.maxY - next.minY >= 2)
                        props.onResize(window.id, next)
                    }}
                  />
                ))}
            </div>
            {window.card && (
              <>
                <svg aria-hidden className="absolute inset-0 size-full overflow-visible">
                  <line
                    x1={beforeBox ? box.minX : box.maxX}
                    y1={box.minY}
                    x2={beforeBox ? place.left + place.width : place.left}
                    y2={place.top + 12}
                    stroke="var(--color-info,currentColor)"
                    strokeWidth="1"
                    strokeDasharray={window.pinned ? '3 3' : undefined}
                  />
                </svg>
                <div
                  className="absolute"
                  data-inspect-card-for={window.id}
                  style={
                    {
                      left: place.left,
                      top: place.top,
                      maxWidth: place.width,
                      '--inspect-card-max-height': `${Math.max(INSPECT_CARD_MIN_HEIGHT, props.size.height - place.top - 8)}px`,
                    } as CSSProperties
                  }
                >
                  <InspectCardGripContext.Provider value={cardGrip(window.id, anchor, offset)}>
                    {window.card}
                  </InspectCardGripContext.Provider>
                </div>
              </>
            )}
          </div>
        )
      })}
    </div>
  )
}

const boxStyle = (box: PdfBox) => ({
  left: box.minX,
  top: box.minY,
  width: Math.max(1, box.maxX - box.minX),
  height: Math.max(1, box.maxY - box.minY),
})
