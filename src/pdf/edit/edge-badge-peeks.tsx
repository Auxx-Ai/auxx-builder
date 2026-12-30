/**
 * The hover peek: with the pointer on an edge whose badge is a tick, the ordinary badge floats at
 * its home, over the other badges and under an open editor, and moves nothing. It keeps the badge's
 * data attribute, click and Shift; where the object can't be edited it is the read-only `<output>`,
 * which takes no pointer. None while the view moves or a press has travelled. Its own root, so that
 * one stacking order holds for both kinds: 6, between the overlays' 4 and the 7 of the overlay with
 * the open editor (the T and Fields buttons, at 5, hide while one is open).
 */
import { useContext, useEffect, useReducer, useState } from 'react'
import { listenAppWindows } from '../../app-windows/listen'
import { DRAG_START_PX } from '../../config/editor-policy'
import type { Point2 } from '../../geometry/vec2'
import { beyondDragThreshold } from '../../scene/interaction/pointer-drag'
import { type DisplayPreferences, formatDisplayLength } from '../../units/display'
import type { PdfFormScene } from '../forms/form-layer'
import { PdfDrawSlopeArrowContext } from '../inspector/field-rows-view'
import { formatSideSlope, type SideSlopeEdge } from '../measure/side-slope'
import type { PdfEdgeRef } from '../model/edge-tags'
import type { PdfMeasurementMarkup } from '../model/markup'
import { pageToStack, stackToScreen } from '../view/page-layout'
import { PdfEdgeBadge } from './edge-badge'
import {
  badgeEdgeId,
  type EdgeBadgeTick,
  sideSlopeBadgeKey,
  varyingBadgeKey,
} from './edge-badge-inputs'
import type { ArrangedEdgeBadge } from './edge-badge-layout'
import {
  EDGE_BADGE_PEEK_LINGER_MS,
  edgeBadgePeekLingers,
  NO_EDGE_BADGE_PEEK,
  stepEdgeBadgePeek,
} from './edge-badge-peek'
import { type PdfVaryingTarget, varyingEdgeBadgeTitle, varyingTargetText } from './varying-badges'

const PRESS = { px: DRAG_START_PX.item, touch: true } as const

/** A press under way has gone past a drag's start, wherever it began. */
export function usePressTravelled(): boolean {
  const [travelled, setTravelled] = useState(false)
  useEffect(() => {
    let press: { pointer: number; x: number; y: number } | null = null
    const down = (event: PointerEvent) => {
      press = { pointer: event.pointerId, x: event.clientX, y: event.clientY }
    }
    const move = (event: PointerEvent) => {
      if (event.pointerId !== press?.pointer) return
      if (
        beyondDragThreshold(press, { x: event.clientX, y: event.clientY }, PRESS, event.pointerType)
      )
        setTravelled(true)
    }
    const end = (event: PointerEvent) => {
      if (event.pointerId !== press?.pointer) return
      press = null
      setTravelled(false)
    }
    // In capture: a grip and a badge stop their presses before the window's bubble.
    const stops = [
      listenAppWindows('window', 'pointerdown', down, true),
      listenAppWindows('window', 'pointermove', move, true),
      listenAppWindows('window', 'pointerup', end, true),
      listenAppWindows('window', 'pointercancel', end, true),
    ]
    return () => {
      for (const stop of stops) stop()
    }
  }, [])
  return travelled
}

export function PdfEdgeBadgePeeks(props: {
  markup: PdfMeasurementMarkup
  scene: PdfFormScene
  editable: boolean
  /** The edge of this object under the pointer. */
  hovered: PdfEdgeRef | null
  moving: boolean
  arranged: ReadonlyMap<string, ArrangedEdgeBadge>
  ticks: readonly EdgeBadgeTick[]
  /** The shown varying field and its edges; null where the object has none. */
  varying: {
    fieldId: string
    fieldName: string
    edges: readonly PdfVaryingTarget[]
    length: DisplayPreferences
    onOpen(key: string): void
  } | null
  sideSlopeEdges: readonly SideSlopeEdge[]
  onOpenSideSlope(key: string): void
}) {
  const { markup, scene, editable, hovered, moving, arranged, ticks, varying } = props
  const drawArrow = useContext(PdfDrawSlopeArrowContext)
  const [peek, send] = useReducer(stepEdgeBadgePeek, NO_EDGE_BADGE_PEEK)

  // Only an edge with a tick: a hover moving onto a full badge's edge lets the linger run.
  const hoveredId = hovered && badgeEdgeId(hovered)
  const tickHovered = hoveredId && ticks.some((tick) => tick.edge === hoveredId) ? hoveredId : null
  useEffect(() => send({ type: 'hover', edge: tickHovered }), [tickHovered])

  const lingers = edgeBadgePeekLingers(peek)
  useEffect(() => {
    if (!lingers) return
    const timer = setTimeout(() => send({ type: 'expire' }), EDGE_BADGE_PEEK_LINGER_MS)
    return () => clearTimeout(timer)
  }, [lingers, peek.edge])

  // Another object's edges are not this one's, though their ids may read the same.
  useEffect(() => send({ type: 'hide' }), [markup.id])

  const travelled = usePressTravelled()
  const held = moving || travelled
  const collapsed = (key: string): ArrangedEdgeBadge | null => {
    const place = arranged.get(key)
    return place?.state === 'tick' ? place : null
  }
  const varyingPeeks = (varying?.edges ?? []).flatMap((edge) => {
    const place =
      !held && badgeEdgeId(edge.points[0]) === peek.edge
        ? collapsed(varyingBadgeKey(edge.key))
        : null
    return place ? [{ edge, at: place.at }] : []
  })
  const sideSlopePeeks = props.sideSlopeEdges.flatMap((edge) => {
    const key = sideSlopeBadgeKey(markup.id, edge)
    const place = !held && badgeEdgeId(edge) === peek.edge ? collapsed(key) : null
    return place ? [{ edge, key, at: place.at }] : []
  })
  const showing = varyingPeeks.length + sideSlopePeeks.length > 0

  // A peek taken off the sheet sends no leave, so nothing holds it from here.
  const gone = held || (peek.onPeek && !showing)
  useEffect(() => {
    if (gone) send({ type: 'hide' })
  }, [gone])

  if (!showing) return null
  const slot = scene.stack.byId.get(markup.pageId)
  const toPane = (point: Point2) =>
    slot ? stackToScreen(scene.camera, scene.size, pageToStack(slot, point)) : point
  const pointer = editable
    ? {
        onPointerEnter: () => send({ type: 'enter' }),
        onPointerLeave: () => send({ type: 'leave' }),
      }
    : {}
  return (
    <div
      className="pointer-events-none absolute inset-0 z-[6] overflow-hidden"
      data-edge-badge-peeks=""
    >
      {varying &&
        varyingPeeks.map(({ edge, at }) => (
          <PdfEdgeBadge
            key={edge.key}
            text={varyingTargetText(edge, (mm) => formatDisplayLength(mm, varying.length), toPane)}
            at={at}
            label={`${varying.fieldName} of this edge`}
            title={varyingEdgeBadgeTitle(edge)}
            muted={edge.calculated || edge.arrow}
            onOpen={
              editable
                ? () =>
                    edge.arrow
                      ? drawArrow?.(markup.id, varying.fieldId, true)
                      : varying.onOpen(edge.key)
                : undefined
            }
            {...pointer}
            attributes={{ 'data-varying-badge': edge.key, 'data-edge-badge-peek': peek.edge ?? '' }}
          />
        ))}
      {sideSlopePeeks.map(({ edge, key, at }) => (
        <PdfEdgeBadge
          key={key}
          text={formatSideSlope(edge.run)}
          at={at}
          label="Side slope of this edge"
          onOpen={editable ? () => props.onOpenSideSlope(key) : undefined}
          {...pointer}
          attributes={{ 'data-side-slope-badge': '', 'data-edge-badge-peek': peek.edge ?? '' }}
        />
      ))}
    </div>
  )
}
