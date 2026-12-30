/**
 * Edge hover and selection on the canvas, mounted in the page view's tool overlay slot. With one
 * area, perimeter or Linear selected (on a shown layer), the edge under the pointer is reported
 * (`onHover`) and drawn highlighted; a click on it picks it, ⇧ toggles it in the picked edges, and
 * a click elsewhere on the page drops them. A click that selected the markup only selects it: its
 * edges are picked from the next click on (`pressKeptTarget`). A ⇧ double-click on an edge adds its
 * whole loop (the app skips Edit sketch then, `edgeHover`; a plain double-click opens Edit sketch).
 * The picked edges are drawn in the selection color. The window that picks edges runs through the
 * page interactions' `onMarqueeBox` (the pane). The presses stay the markup drag's: a press with
 * travel still moves the markup. A selected Linear's segments that hold values of their own carry
 * the count item's marker at their midpoint (`segment-value-markers.ts`), over the picks.
 *
 * Its listeners only read; nothing here is saved. The edge under a point is `edgeAt`
 * (`markups/geometry/edge-hits.ts`) within the markup pick tolerance, or for a finger the touch
 * one, nearest edge first. A grip's wider touch target takes a finger's press from the canvas and
 * covers the whole of a short edge, so a tap there with no travel picks as well.
 */
import { listenElement } from '../../ui/lib/listen-element'
import { useEffect, useMemo, useRef } from 'react'
import { Matrix4 } from 'three'
import { isElement } from '../../app-windows/dom-guards'
import { listenAppWindows } from '../../app-windows/listen'
import { DRAG_START_PX, TOUCH_POINTER } from '../../config/editor-policy'
import type { Point2 } from '../../geometry/vec2'
import { beyondDragThreshold } from '../../scene/interaction/pointer-drag'
import { GRIP_DRAG } from '../../scene/primitives/annotation-grips'
import { usePdfPageScene } from '../interaction/page-scene-context'
import { type PdfSelectionStore, usePdfSelectionContent } from '../interaction/selection'
import {
  addedEdges,
  clickedEdges,
  edgeAt,
  edgePoints,
  loopEdgeRefs,
  sameEdge,
} from '../markups/geometry/edge-hits'
import { MARKUP_GEOMETRY } from '../markups/geometry/policy'
import { buildPageBatches, collectBatchItem } from '../markups/render/batch-model'
import { PageBatchMesh } from '../markups/render/batch-meshes'
import { usePageAppearance } from '../appearance/page-appearance-context'
import { displayBatchItems } from '../markups/render/display-items'
import { MARKUP_LAYER_Z } from '../markups/render/markup-layer'
import {
  segmentValueMarkers,
  writeSegmentValueMarkers,
} from '../markups/render/segment-value-markers'
import { affineMatrixElements, pageToStackAffine } from '../markups/render/page-transform'
import { resolveMeasurementSettings } from '../measure/chain'
import type { PdfDocument } from '../model/document'
import { hasTaggableEdges, type PdfEdgeRef, type PdfEdgeTagMarkup } from '../model/edge-tags'
import { hasLinearSegments } from '../model/linear-segments'
import type { PdfEdgeHover } from './edge-hover-store'
import { PDF_PAGE_OVERLAY_ORDER } from '../view/page-view'

export type { PdfEdgeHover } from './edge-hover-store'

/** The picked edges of one markup. */
export interface PdfEdgeSelection {
  markupId: string
  edges: readonly PdfEdgeRef[]
}

/** How picked and hovered edges are drawn (screen px; never below these widths). */
export const EDGE_PICK_LOOK = Object.freeze({
  pickedPx: 4,
  hoverPx: 6,
  hoverOpacity: 0.45,
  pickedOpacity: 0.9,
})

const PRESS = { px: DRAG_START_PX.item, touch: true } as const
const LAYER_Z = MARKUP_LAYER_Z + 0.8

/** The one selected markup whose edges can be picked, or null. */
export function edgePickTarget(
  document: PdfDocument,
  selectedIds: readonly string[],
  hiddenLayerIds: ReadonlySet<string>,
): PdfEdgeTagMarkup | null {
  if (selectedIds.length !== 1) return null
  const markup = document.records.markups.find((candidate) => candidate.id === selectedIds[0])
  if (!markup || !hasTaggableEdges(markup.kind) || hiddenLayerIds.has(markup.layerId)) return null
  return markup as PdfEdgeTagMarkup
}

/**
 * Whether a release may pick an edge: only if the press began with this same markup as the pick
 * target. The canvas settles a click's selection before the release is read here, so the markup a
 * click has just selected already counts as the target. Pure.
 */
export const pressKeptTarget = (atPress: string | null, atRelease: string | null): boolean =>
  atPress !== null && atPress === atRelease

/** How far from an edge a press takes it, screen px: a finger reaches further (EB7). */
export const edgePickReachPx = (pointerType: string | undefined): number =>
  pointerType === 'touch' ? TOUCH_POINTER.cursorFaceTolerancePx : MARKUP_GEOMETRY.pickTolerancePx

/** The nearest edge of `markup` a press at `point` (page mm) reaches, or null. */
export const edgePickAt = (
  markup: PdfEdgeTagMarkup,
  point: Point2,
  mmPerPixel: number,
  pointerType: string | undefined,
): PdfEdgeRef | null => edgeAt(markup, point, edgePickReachPx(pointerType) * mmPerPixel)

/**
 * Whether a press at `point` (page mm) lies on an edge of the one selected markup: there ⇧ picks the
 * edge (ET8), so the markup stays selected whatever Shift does to a selection, and a finger's tap on
 * no other markup keeps the selection, to pick the edge (EB7).
 */
export function pressOnPickableEdge(
  document: PdfDocument,
  selectedIds: readonly string[],
  hiddenLayerIds: ReadonlySet<string>,
  point: { x: number; y: number },
  mmPerPixel: number,
  pointerType?: string,
): boolean {
  const markup = edgePickTarget(document, selectedIds, hiddenLayerIds)
  return !!markup && !!edgePickAt(markup, point, mmPerPixel, pointerType)
}

export interface PdfEdgePickingProps {
  document: PdfDocument
  selection: PdfSelectionStore
  /** The Select tool runs in this pane (no drawing or modify tool, no text edit). */
  enabled: boolean
  hiddenLayerIds: ReadonlySet<string>
  /** The selection color. */
  color: string
  picked: PdfEdgeSelection | null
  hovered: PdfEdgeHover | null
  onHover(hover: PdfEdgeHover | null): void
  /** The new picked edges of `markupId` (empty: none). */
  onPick(markupId: string, edges: PdfEdgeRef[]): void
}

export function PdfEdgePicking(props: PdfEdgePickingProps) {
  const scene = usePdfPageScene()
  const { ids } = usePdfSelectionContent(props.selection)
  const target = props.enabled ? edgePickTarget(props.document, ids, props.hiddenLayerIds) : null
  const latest = useRef({ props, scene, target })
  latest.current = { props, scene, target }
  const { canvas } = scene
  const active = !!target

  useEffect(() => {
    if (!active) return
    const now = () => latest.current
    const hitAt = (event: MouseEvent, pointerType?: string): PdfEdgeHover | null => {
      const { scene: s, target: markup } = now()
      if (!markup) return null
      const point = s.toPageMm(markup.pageId, s.toStack(event))
      if (!point) return null
      const edge = edgePickAt(markup, point, s.mmPerPixel, pointerType)
      return edge ? { markupId: markup.id, edge } : null
    }
    let shown: PdfEdgeHover | null = now().props.hovered
    const report = (hover: PdfEdgeHover | null) => {
      const same =
        hover === shown ||
        (!!hover &&
          !!shown &&
          hover.markupId === shown.markupId &&
          sameEdge(hover.edge, shown.edge))
      if (same) return
      shown = hover
      now().props.onHover(hover)
      now().scene.invalidate()
    }
    let press: {
      pointer: number
      start: { x: number; y: number }
      moved: boolean
      target: string | null
    } | null = null
    const down = (event: PointerEvent) => {
      if (event.button !== 0 || press) return
      press = {
        pointer: event.pointerId,
        start: { x: event.clientX, y: event.clientY },
        moved: false,
        target: now().target?.id ?? null,
      }
    }
    const move = (event: PointerEvent) => {
      if (press && event.pointerId === press.pointer) {
        if (
          !press.moved &&
          beyondDragThreshold(
            press.start,
            { x: event.clientX, y: event.clientY },
            PRESS,
            event.pointerType,
          )
        ) {
          press.moved = true
          report(null)
        }
        if (press.moved) return
      }
      if (event.pointerType !== 'touch') report(hitAt(event))
    }
    const up = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.pointer) return
      const { moved, target: pressed } = press
      press = null
      if (moved || event.metaKey || event.ctrlKey || event.altKey) return
      const { props: p, target: markup } = now()
      if (!markup) return
      // This click moved the selection here: it picks nothing, and what the last markup had goes.
      if (!pressKeptTarget(pressed, markup.id)) return p.onPick(markup.id, [])
      const hit = hitAt(event, event.pointerType)
      const current = p.picked?.markupId === markup.id ? p.picked.edges : []
      if (hit) p.onPick(markup.id, clickedEdges(current, hit.edge, event.shiftKey))
      else if (!event.shiftKey && current.length) p.onPick(markup.id, [])
    }
    // A finger on a corner's or the label's wider touch target: the grip keeps the press, so these listen in capture and
    // only read. Past the grip's own threshold it is its drag.
    let gripPress: {
      pointer: number
      start: { x: number; y: number }
      target: string | null
    } | null = null
    const gripDown = (event: PointerEvent) => {
      const onGrip =
        isElement(event.target) &&
        !!event.target.closest('[data-pdf-markup-grips], [data-pdf-label-grips]')
      const box = canvas.getBoundingClientRect()
      gripPress =
        onGrip &&
        event.pointerType === 'touch' &&
        event.button === 0 &&
        !(event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) &&
        event.clientX >= box.left &&
        event.clientX <= box.right &&
        event.clientY >= box.top &&
        event.clientY <= box.bottom
          ? {
              pointer: event.pointerId,
              start: { x: event.clientX, y: event.clientY },
              target: now().target?.id ?? null,
            }
          : null
    }
    const gripTravelled = (event: PointerEvent) =>
      !!gripPress &&
      beyondDragThreshold(
        gripPress.start,
        { x: event.clientX, y: event.clientY },
        GRIP_DRAG,
        event.pointerType,
      )
    const gripMove = (event: PointerEvent) => {
      if (event.pointerId === gripPress?.pointer && gripTravelled(event)) gripPress = null
    }
    const gripUp = (event: PointerEvent) => {
      if (event.pointerId !== gripPress?.pointer) return
      const travelled = gripTravelled(event)
      const pressed = gripPress.target
      gripPress = null
      const { props: p, target: markup } = now()
      if (!markup || !pressKeptTarget(pressed, markup.id)) return
      const hit = travelled ? null : hitAt(event, event.pointerType)
      if (hit) p.onPick(markup.id, [hit.edge])
    }
    const gripCancel = (event: PointerEvent) => {
      if (event.pointerId === gripPress?.pointer) gripPress = null
    }
    const doubleClick = (event: MouseEvent) => {
      // ⇧ double-click picks the edge's loop, added to the picked edges (a plain double-click opens
      // Edit sketch, the app's).
      if (!event.shiftKey) return
      const { props: p, target: markup } = now()
      const hit = hitAt(event)
      if (!markup || !hit) return
      const current = p.picked?.markupId === markup.id ? p.picked.edges : []
      p.onPick(markup.id, addedEdges(current, loopEdgeRefs(markup, hit.edge.loop), true))
    }
    const cancel = (event: PointerEvent) => {
      if (press?.pointer === event.pointerId) press = null
    }
    const leave = () => report(null)
    const stopCanvas = listenElement(canvas, {
      pointerdown: down,
      pointermove: move,
      pointerup: up,
      pointercancel: cancel,
      pointerleave: leave,
      dblclick: doubleClick,
    })
    const gripStops = [
      listenAppWindows('window', 'pointerdown', gripDown, true),
      listenAppWindows('window', 'pointermove', gripMove, true),
      listenAppWindows('window', 'pointerup', gripUp, true),
      listenAppWindows('window', 'pointercancel', gripCancel, true),
    ]
    return () => {
      for (const stop of gripStops) stop()
      stopCanvas()
      report(null)
    }
  }, [canvas, active])

  const slot = target ? scene.stack.byId.get(target.pageId) : undefined
  const hovered = target && props.hovered?.markupId === target.id ? props.hovered.edge : null
  const picked = target && props.picked?.markupId === target.id ? props.picked.edges : null
  const appearance = usePageAppearance(target?.pageId ?? '')
  const matrix = useMemo(
    () =>
      slot ? new Matrix4().fromArray(affineMatrixElements(pageToStackAffine(slot), LAYER_Z)) : null,
    [slot],
  )
  const { document } = props
  const batches = useMemo(() => {
    if (!target) return null
    const settings =
      target.kind === 'measure-polylength' && hasLinearSegments(target.geometry.points)
        ? resolveMeasurementSettings(document, target)
        : null
    const markers = settings ? segmentValueMarkers(target, settings.countSizeMm) : []
    if (!hovered && !picked?.length && !markers.length) return null
    const item = collectBatchItem(`edges:${target.id}`, (out) => {
      const pen = (px: number, opacity: number) => ({
        widthMm: 0,
        minPx: px,
        color: props.color,
        opacity,
      })
      for (const edge of picked ?? [])
        out.line(
          edgePoints(target, edge),
          false,
          pen(EDGE_PICK_LOOK.pickedPx, EDGE_PICK_LOOK.pickedOpacity),
        )
      if (hovered)
        out.line(
          edgePoints(target, hovered),
          false,
          pen(EDGE_PICK_LOOK.hoverPx, EDGE_PICK_LOOK.hoverOpacity),
        )
      // Over the picks, so a picked segment still shows that it holds its own values.
      if (settings && markers.length)
        writeSegmentValueMarkers(out, markers, {
          color: settings.style.strokeColor ?? props.color,
          opacity: settings.style.opacity,
        })
    })
    return buildPageBatches(displayBatchItems([item], appearance))
  }, [document, target, hovered, picked, props.color, appearance])
  if (!slot || !matrix || !batches) return null
  return (
    <group matrix={matrix} matrixAutoUpdate={false} name={`pdf-edge-picks:${slot.pageId}`}>
      {batches.batches.map((batch) => (
        <PageBatchMesh
          key={`${batch.level}|${batch.key}`}
          batch={batch}
          renderOrder={PDF_PAGE_OVERLAY_ORDER.tool + 500 + batch.order}
        />
      ))}
    </group>
  )
}
