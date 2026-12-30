/**
 * Scale regions in a tab's page view (PDF-3 plan, "Tools and commands" > "Regions on the page"):
 * `ScaleRegionLayer` on every page that has regions, inside the page view's tool overlay slot, and
 * in the Select tool their picking and vertex grips:
 *
 * - a click on a shown region's outline selects it when no markup lies there (the markups win the
 *   pick, the Measure pick group); a click elsewhere releases it;
 * - the selected region's vertex grips drag (`regionVertexAt`, `movedRegionVertex`), previewed and
 *   committed with `setScaleRegionOutlineMutation` on release (one undo step); a refused outline
 *   (overlap, off the page) reports its message and nothing changes. Escape ends a drag.
 */
import { listenAppWindows } from '../../app-windows/listen'
import { useEffect, useMemo, useRef, useState } from 'react'
import { DRAG_START_PX } from '../../config/editor-policy'
import { firstClickable } from '../../editor/cursor-candidates'
import type { Point2 } from '../../geometry/vec2'
import { registerPdfPressOwner } from '../interaction/press-owners'
import { beyondDragThreshold, releaseCapture } from '../../scene/interaction/pointer-drag'
import { setScaleRegionOutlineMutation } from '../commands/calibrations'
import type { PdfRunCommand } from '../inspector/run-command'
import { usePdfPageScene } from '../interaction/page-scene-context'
import { type PdfPickSkip, skipsGroup } from '../interaction/pick-groups'
import { showNotPickableNote } from './not-pickable-note'
import { listenElement } from '../../ui/lib/listen-element'
import { markupCandidatesAt, markupsByPage } from '../interaction/picking'
import { ScaleRegionLayer } from '../markups/render/scale-regions'
import {
  movedRegionVertex,
  pickScaleRegion,
  regionVertexAt,
  SCALE_REGION_LOOK,
} from '../measure/regions'
import type { PdfCalibration } from '../model/calibration'
import type { PdfDocument } from '../model/document'

/** A press within this many CSS px of a vertex takes its grip, of an outline picks the region. */
const GRIP_HIT_PX = SCALE_REGION_LOOK.gripHalfPx * 2
const OUTLINE_HIT_PX = 5
const DRAG = { px: DRAG_START_PX.item, touch: true } as const

export interface PdfScaleRegionsProps {
  document: PdfDocument
  /** Every region of the shown pages is drawn (a measure tool runs, or View › Show › Scale regions). */
  visible: boolean
  selectedId: string | null
  /** Picks and grips work (the Select tool in the active pane). */
  interactive: boolean
  onSelect(id: string | null): void
  run: PdfRunCommand
  onMessage(message: string | null): void
  hiddenLayerIds: ReadonlySet<string>
  selectionColor: string
  /**
   * What the Select tool skips: with Scale regions off a click picks no region, and skipped markups
   * no longer win the pick over one.
   */
  pickSkip?: PdfPickSkip | null
}

export function PdfScaleRegions(props: PdfScaleRegionsProps) {
  const scene = usePdfPageScene()
  const [drag, setDrag] = useState<{ id: string; outline: Point2[] } | null>(null)
  const calibrations = props.document.records.calibrations
  const shown = useMemo<readonly PdfCalibration[]>(
    () =>
      drag
        ? calibrations.map((c) =>
            c.id === drag.id && c.region
              ? { ...c, region: { ...c.region, outline: drag.outline } }
              : c,
          )
        : calibrations,
    [calibrations, drag],
  )
  const pagesWithRegions = useMemo(
    () => new Set(calibrations.filter((c) => c.region).map((c) => c.pageId)),
    [calibrations],
  )
  useRegionInteraction(props, setDrag)
  return (
    <>
      {scene.stack.slots
        .filter((slot) => pagesWithRegions.has(slot.pageId))
        .map((slot) => (
          <ScaleRegionLayer
            key={slot.pageId}
            slot={slot}
            calibrations={shown}
            visible={props.visible}
            selectedId={props.selectedId}
            mmPerPixel={scene.mmPerPixel}
            selectionColor={props.selectionColor}
          />
        ))}
    </>
  )
}

function useRegionInteraction(
  props: PdfScaleRegionsProps,
  setDrag: (drag: { id: string; outline: Point2[] } | null) => void,
) {
  const scene = usePdfPageScene()
  const latest = useRef({ props, scene })
  latest.current = { props, scene }
  const { canvas } = scene
  const { interactive } = props
  useEffect(() => {
    if (!interactive) return
    const now = () => latest.current
    const selected = () => {
      const { props: p } = now()
      const region = p.document.records.calibrations.find((c) => c.id === p.selectedId)
      return region?.region ? { ...region, region: region.region } : null
    }
    const vertexUnder = (event: MouseEvent) => {
      const region = selected()
      if (!region) return null
      const { scene: s } = now()
      const at = s.toPageMm(region.pageId, s.toStack(event))
      if (!at) return null
      const index = regionVertexAt(region.region.outline, at, GRIP_HIT_PX * s.mmPerPixel)
      return index < 0 ? null : { region, index }
    }
    let press: {
      pointer: number
      id: string
      pageId: string
      index: number
      outline: Point2[]
      start: Point2
      moved: boolean
      current: Point2[] | null
    } | null = null
    let click: { pointer: number; start: Point2 } | null = null
    const end = () => {
      if (press?.moved) releaseCapture(canvas, press.pointer)
      press = null
      setDrag(null)
      now().scene.invalidate()
    }
    const unregister = registerPdfPressOwner(
      canvas,
      (event) => event.button === 0 && !!vertexUnder(event),
    )
    const down = (event: PointerEvent) => {
      if (event.button !== 0 || press) return
      const hit = vertexUnder(event)
      if (!hit) {
        click = { pointer: event.pointerId, start: { x: event.clientX, y: event.clientY } }
        return
      }
      press = {
        pointer: event.pointerId,
        id: hit.region.id,
        pageId: hit.region.pageId,
        index: hit.index,
        outline: hit.region.region.outline,
        start: { x: event.clientX, y: event.clientY },
        moved: false,
        current: null,
      }
    }
    const move = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.pointer) return
      if (!press.moved) {
        const to = { x: event.clientX, y: event.clientY }
        if (!beyondDragThreshold(press.start, to, DRAG, event.pointerType)) return
        press.moved = true
        canvas.setPointerCapture?.(event.pointerId)
      }
      const { scene: s } = now()
      const at = s.toPageMm(press.pageId, s.toStack(event))
      if (!at) return
      press.current = movedRegionVertex(press.outline, press.index, at)
      setDrag({ id: press.id, outline: press.current })
      s.invalidate()
    }
    const up = (event: PointerEvent) => {
      if (press && event.pointerId === press.pointer) {
        const done = press
        end()
        if (!done.moved || !done.current) return
        const { props: p } = now()
        p.onMessage(p.run(setScaleRegionOutlineMutation(done.id, done.current)))
        return
      }
      if (!click || event.pointerId !== click.pointer) return
      const start = click.start
      click = null
      if (
        beyondDragThreshold(start, { x: event.clientX, y: event.clientY }, DRAG, event.pointerType)
      )
        return
      const { props: p, scene: s } = now()
      const at = s.pagePointAt(event)
      if (!at) return p.onSelect(null)
      // The markups win the pick: a region is only taken where no clickable markup lies.
      const markups = markupCandidatesAt(
        s.stack,
        {
          byPage: markupsByPage(p.document.records.markups),
          hiddenLayerIds: p.hiddenLayerIds,
          skip: p.pickSkip ?? null,
        },
        s.toStack(event),
        s.mmPerPixel,
      )
      const hit =
        !firstClickable(markups) && (p.visible || p.selectedId)
          ? pickScaleRegion(p.document, at.pageId, at.point, OUTLINE_HIT_PX * s.mmPerPixel)
          : null
      // Scale regions off: the click passes through, with the not-pickable note once (PSO12).
      const skipped = skipsGroup(p.pickSkip, 'scale-regions')
      if (skipped && hit && (p.visible || hit.id === p.selectedId))
        showNotPickableNote(['scale-regions'])
      const region = skipped ? null : hit
      // A hidden region (not shown) is only picked while it is the selected one.
      p.onSelect(region && (p.visible || region.id === p.selectedId) ? region.id : null)
    }
    const cancel = (event: PointerEvent) => {
      if (press && event.pointerId === press.pointer) end()
      if (click?.pointer === event.pointerId) click = null
    }
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !press?.moved) return
      event.preventDefault()
      event.stopPropagation()
      end()
    }
    const stopPointer = listenElement(canvas, {
      pointerdown: down,
      pointermove: move,
      pointerup: up,
      pointercancel: cancel,
    })
    const stopKeys = listenAppWindows('window', 'keydown', key, true)
    return () => {
      unregister()
      stopPointer()
      stopKeys()
      end()
    }
  }, [canvas, interactive])
}
