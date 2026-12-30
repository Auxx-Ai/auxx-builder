/**
 * Guide lines in a pane's page view, mounted in the page view's tool overlay slot (it reads
 * `usePdfPageScene`):
 *
 * - **Drawing:** each guide line of a laid-out page as a thin line across its page (never past it)
 *   at a fixed screen width, in its own color or the guide-line color preference (cyan), the
 *   selection blue when selected, the hover blue when hovered, dashed when locked, its name at the
 *   page edge on the ruler side. Under the markups, above the drawing and its headers and footers.
 *   Nothing while Show guide lines is off (a line being dragged still shows).
 * - **Drag along the normal** (the Select tool, the Guide lines pick group on): a press on a guide
 *   line (where no markup lies over it and no selected markup is pressed) and a drag moves it, or
 *   the selected guide lines with it, snapped to the linework, markups and other guide lines (Alt:
 *   free); one undo step at the release. A locked guide line refuses the drag with its message. A
 *   press without travel selects as a click does. Escape ends a drag with nothing changed. With
 *   Drag on selection off only a selected guide line drags: a press on another one is the page
 *   interactions' (a click selects it, a drag draws a marquee). With Select Multiple (PSO3) the
 *   press without travel toggles the line.
 * - **Out of a ruler:** a press on the top ruler pulls out a horizontal guide line (as seen on
 *   screen), on the left ruler a vertical one; Shift switches; it snaps while dragged; dropped on a
 *   ruler or off the pages it makes nothing (`startGuideLineRulerDrag`).
 *
 * The line being dragged and the scene are written to the pane's session store for the location
 * badges (`PdfGuideLineBadges`, HTML over the canvas).
 */
import { isElement } from '../../app-windows/dom-guards'
import { listenAppWindows } from '../../app-windows/listen'
import { listenElement } from '../../ui/lib/listen-element'
import { ownerDocument, ownerWindow } from '../../app-windows/owner'
import { useEffect, useMemo, useRef, useSyncExternalStore } from 'react'
import { Matrix4 } from 'three'
import { DRAG_START_PX } from '../../config/editor-policy'
import { firstClickable } from '../../editor/cursor-candidates'
import { layoutText } from '../../geometry/text-layout'
import type { Point2 } from '../../geometry/vec2'
import { beyondDragThreshold, releaseCapture } from '../../scene/interaction/pointer-drag'
import { pickModifier } from '../../scene/touch-select'
import {
  addGuideLinesMutation,
  LOCKED_GUIDE_LINE_MESSAGE,
  moveGuideLinesMutation,
} from '../commands/guide-lines'
import { markupCommandId } from '../commands/markups'
import type { PdfRunCommand } from '../inspector/run-command'
import { usePdfPageScene } from '../interaction/page-scene-context'
import type { PdfPickSkip } from '../interaction/pick-groups'
import { markupCandidatesAt, markupsByPage } from '../interaction/picking'
import { registerPdfPressOwner } from '../interaction/press-owners'
import { type PdfSelectionStore, usePdfSelection } from '../interaction/selection'
import {
  DEFAULT_PDF_SELECTION_BEHAVIOUR,
  type PdfSelectionBehaviour,
  pdfClickMerge,
  pdfPressDrags,
} from '../interaction/selection-behaviour'
import { buildPageBatches, collectBatchItem } from '../markups/render/batch-model'
import { PageBatchMesh } from '../markups/render/batch-meshes'
import { usePageAppearance } from '../appearance/page-appearance-context'
import { displayBatchItems } from '../markups/render/display-items'
import { MARKUP_LAYER_RENDER_ORDER, MARKUP_LAYER_Z } from '../markups/render/markup-layer'
import { affineMatrixElements, pageToStackAffine } from '../markups/render/page-transform'
import type { PdfDocument } from '../model/document'
import {
  createGuideLine,
  guideLineFoot,
  guideLineSegment,
  guideLinesOf,
  movedGuideLine,
  type PdfGuideLine,
} from '../model/guide-line'
import { type PdfPointSnap, snapPdfPoint } from '../snap/provider'
import type { PageSlot } from '../view/page-layout'
import { type PdfRulerEdge, rulerPartAt } from '../view/rulers'
import { guideLineDirectionOnScreen } from './guide-line-tool'
import { guideLinesByPage, type PickableGuideLines } from './picking'
import {
  type GuideLineDrag,
  type GuideLineSessionStore,
  registerGuideLineRulerDrag,
} from './session'

/**
 * Under the markups, above the drawing's tiles, highlights and headers and footers (z 4.5, render
 * order up to about 9.1): between those and the markups' first order.
 */
export const GUIDE_LINE_LAYER_Z = MARKUP_LAYER_Z - 0.25
export const GUIDE_LINE_RENDER_ORDER = MARKUP_LAYER_RENDER_ORDER - 0.5
/** A batch's order as a fraction, so every guide-line batch stays under the markups' first. */
const GUIDE_LINE_ORDER_STEP = 0.01

/** The look of guide lines on screen (RG14), CSS px. */
export const GUIDE_LINE_LOOK = Object.freeze({
  widthPx: 1,
  selectedWidthPx: 2,
  dashPx: [6, 4] as const,
  labelPx: 10,
  labelInsetPx: 4,
})

const DRAG = { px: DRAG_START_PX.item, touch: true } as const
/** The id of a guide line pulled out of a ruler until it is dropped. */
const NEW_LINE_ID = 'guide-line-new'

export interface PdfGuideLineLayerProps {
  presentationId: string
  document: PdfDocument
  selection: PdfSelectionStore
  session: GuideLineSessionStore
  run: PdfRunCommand
  onMessage(message: string | null): void
  snap?: PdfPointSnap
  hiddenLayerIds: ReadonlySet<string>
  /** View › Show guide lines. */
  shown: boolean
  /** The guide lines the Select tool may pick (those shown); null: none. */
  pickable: PickableGuideLines | null
  /**
   * What the Select tool skips: with the Guide lines group off a press drags only a guide line
   * already selected (by Tab or Select All).
   */
  pickSkip?: PdfPickSkip | null
  /** The Selection options' behaviour switches (PSO3, PSO15); absent: today's behaviour. */
  selectionBehaviour?: PdfSelectionBehaviour | null
  /** The guide-line color preference. */
  color: string
  selectionColor: string
  hoverColor: string
  /** Drags of guide lines run (the Select tool in the active pane, nothing else running). */
  interactive: boolean
  /** Ruler presses pull out guide lines (the active pane, or any pane in Select). */
  rulerDrags: boolean
  /** Why guide lines cannot change here (a project view), or null. */
  editRefusal: string | null
  /** A guide line was made (Show guide lines turns on). */
  onCreated?(): void
}

export function PdfGuideLineLayer(props: PdfGuideLineLayerProps) {
  const scene = usePdfPageScene()
  const session = props.session
  const { drag } = useSyncExternalStore(session.subscribe, session.get, session.get)
  const { ids, hoveredId } = usePdfSelection(props.selection)
  // The scene for the badges (HTML over the canvas).
  const { stack, size } = scene
  useEffect(() => {
    session.set({ scene: { stack, size } })
  }, [session, stack, size.width, size.height])
  useEffect(() => () => session.set({ scene: null, drag: null }), [session])
  useGuideLineDrag(props)
  useRulerDrag(props)

  const lines = guideLinesOf(props.document)
  const shownLines = useMemo(() => {
    if (!drag) return props.shown ? lines : []
    const moving = new Set(drag.lines.map((line) => line.id))
    const kept = props.shown ? lines.filter((line) => !moving.has(line.id)) : []
    return drag.discard && drag.creating ? kept : [...kept, ...drag.lines]
  }, [lines, drag, props.shown])
  const byPage = useMemo(() => guideLinesByPage(shownLines), [shownLines])
  const selected = useMemo(() => new Set(ids), [ids])
  return (
    <>
      {[...byPage].map(([pageId, list]) => {
        const slot = scene.stack.byId.get(pageId)
        return slot ? (
          <GuideLinePage
            key={pageId}
            slot={slot}
            lines={list}
            mmPerPixel={scene.mmPerPixel}
            selected={selected}
            hoveredId={hoveredId}
            dragged={drag ? new Set(drag.lines.map((line) => line.id)) : null}
            color={props.color}
            selectionColor={props.selectionColor}
            hoverColor={props.hoverColor}
          />
        ) : null
      })}
    </>
  )
}

/** The guide lines of one page, drawn as batches in its page mm. */
function GuideLinePage(props: {
  slot: PageSlot
  lines: readonly PdfGuideLine[]
  mmPerPixel: number
  selected: ReadonlySet<string>
  hoveredId: string | null
  dragged: ReadonlySet<string> | null
  color: string
  selectionColor: string
  hoverColor: string
}) {
  const { slot, lines, mmPerPixel } = props
  const appearance = usePageAppearance(slot.pageId)
  const matrix = useMemo(
    () =>
      new Matrix4().fromArray(affineMatrixElements(pageToStackAffine(slot), GUIDE_LINE_LAYER_Z)),
    [slot],
  )
  const batches = useMemo(() => {
    const look = GUIDE_LINE_LOOK
    const items = lines.flatMap((line) => {
      const segment = guideLineSegment(line, slot.pageSize)
      if (!segment) return []
      const selected = props.selected.has(line.id) || !!props.dragged?.has(line.id)
      const hovered = !selected && props.hoveredId === line.id
      const color = selected
        ? props.selectionColor
        : hovered
          ? props.hoverColor
          : (line.color ?? props.color)
      return [
        collectBatchItem(`guide-line:${line.id}`, (out) => {
          out.line([segment.a, segment.b], false, {
            widthMm: 0,
            color,
            opacity: 1,
            minPx: selected || hovered ? look.selectedWidthPx : look.widthPx,
            dash: line.locked ? look.dashPx.map((px) => px * mmPerPixel) : null,
          })
          if (!line.name) return
          // The name at the line's end on the ruler side: the page's top (upright) or left (level).
          const inset = look.labelInsetPx * mmPerPixel
          const vertical = line.direction === 'vertical'
          const at = vertical
            ? { x: segment.a.x + inset, y: Math.max(segment.a.y, segment.b.y) - inset }
            : { x: Math.min(segment.a.x, segment.b.x) + inset, y: segment.a.y - inset }
          out.text({
            layout: layoutText({
              text: line.name,
              heightMm: look.labelPx * mmPerPixel,
              weight: 'regular',
              italic: false,
              align: 'left',
              anchor: 'top',
            }),
            at,
            rotationRad: 0,
            color,
            opacity: 1,
          })
        }),
      ]
    })
    return buildPageBatches(displayBatchItems(items, appearance))
  }, [
    appearance,
    lines,
    slot,
    mmPerPixel,
    props.selected,
    props.hoveredId,
    props.dragged,
    props.color,
    props.selectionColor,
    props.hoverColor,
  ])
  return (
    <group matrix={matrix} matrixAutoUpdate={false} name={`pdf-guide-lines:${slot.pageId}`}>
      {batches.batches.map((batch) => (
        <PageBatchMesh
          key={`${batch.level}|${batch.key}`}
          batch={batch}
          renderOrder={GUIDE_LINE_RENDER_ORDER + batch.order * GUIDE_LINE_ORDER_STEP}
        />
      ))}
    </group>
  )
}

/** The page point a snapped pointer lands on (Alt: free). */
function snappedPagePoint(
  props: PdfGuideLineLayerProps,
  scene: ReturnType<typeof usePdfPageScene>,
  pageId: string,
  point: Point2,
  event: PointerEvent,
  exceptIds: ReadonlySet<string>,
): Point2 {
  if (event.altKey) return point
  const snap = props.snap ?? snapPdfPoint
  return snap({
    document: props.document,
    pageId,
    point,
    mmPerPixel: scene.mmPerPixel,
    hiddenLayerIds: props.hiddenLayerIds,
    exceptIds,
    pointerType: event.pointerType,
  }).point
}

/** Drag of existing guide lines along their normal (the Select tool). */
function useGuideLineDrag(props: PdfGuideLineLayerProps) {
  const scene = usePdfPageScene()
  const latest = useRef({ props, scene })
  latest.current = { props, scene }
  const { canvas } = scene
  const enabled = props.interactive && !!props.pickable

  useEffect(() => {
    if (!enabled) return
    const now = () => latest.current
    /** The guide line a press takes: the first pick when it is a guide line. */
    const lineAt = (event: MouseEvent): { id: string; pageId: string } | null => {
      const { props: p, scene: s } = now()
      const byPage = markupsByPage(p.document.records.markups)
      const list = markupCandidatesAt(
        s.stack,
        { byPage, hiddenLayerIds: p.hiddenLayerIds, guideLines: p.pickable, skip: p.pickSkip },
        s.toStack(event),
        s.mmPerPixel,
      )
      // A skipped guide line still drags once selected (PSO6), where nothing clickable lies over it.
      const first = (firstClickable(list) ??
        list.find((hit) => p.selection.has(hit.itemId)) ??
        null) as (typeof list)[number] | null
      if (!first || !p.document.records.guideLines?.some((line) => line.id === first.itemId))
        return null
      // A press on a selected markup is the markup drag's, though a guide line lies over it.
      if (list.some((hit) => hit !== first && p.selection.has(hit.itemId))) return null
      // Drag on selection off: an unselected guide line is left to the click and marquee (PSO15).
      const behaviour = p.selectionBehaviour ?? DEFAULT_PDF_SELECTION_BEHAVIOUR
      if (!pdfPressDrags(p.selection.has(first.itemId), behaviour)) return null
      return { id: first.itemId, pageId: first.pageId }
    }
    let press: {
      pointer: number
      id: string
      pageId: string
      start: Point2
      foot: Point2
      ids: string[]
      moved: boolean
      refused: boolean
      delta: Point2
    } | null = null
    const end = () => {
      if (press?.moved) releaseCapture(canvas, press.pointer)
      press = null
      now().props.session.set({ drag: null })
      now().scene.invalidate()
    }
    const unregister = registerPdfPressOwner(
      canvas,
      (event) => event.button === 0 && !!lineAt(event),
    )
    const down = (event: PointerEvent) => {
      if (event.button !== 0 || press) return
      if (event.pointerType === 'touch' && !event.isPrimary) return
      const hit = lineAt(event)
      if (!hit) return
      const { props: p, scene: s } = now()
      const line = p.document.records.guideLines?.find((item) => item.id === hit.id)
      const at = s.toPageMm(hit.pageId, s.toStack(event))
      if (!line || !at) return
      ;(p.snap ?? snapPdfPoint).release()
      press = {
        pointer: event.pointerId,
        id: hit.id,
        pageId: hit.pageId,
        start: { x: event.clientX, y: event.clientY },
        foot: guideLineFoot(line, at),
        ids: [hit.id],
        moved: false,
        refused: false,
        delta: { x: 0, y: 0 },
      }
    }
    const move = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.pointer || press.refused) return
      const { props: p, scene: s } = now()
      if (!press.moved) {
        if (
          !beyondDragThreshold(
            press.start,
            { x: event.clientX, y: event.clientY },
            DRAG,
            event.pointerType,
          )
        )
          return
        const all = p.document.records.guideLines ?? []
        // The selected guide lines of the page move together when the pressed one is selected.
        const ids = p.selection.has(press.id)
          ? all
              .filter((line) => line.pageId === press!.pageId && p.selection.has(line.id))
              .map((line) => line.id)
          : [press.id]
        if (p.editRefusal || all.some((line) => ids.includes(line.id) && line.locked)) {
          press.refused = true
          p.onMessage(p.editRefusal ?? LOCKED_GUIDE_LINE_MESSAGE)
          return
        }
        if (!p.selection.has(press.id)) p.selection.select([press.id])
        press.ids = ids
        press.moved = true
        canvas.setPointerCapture?.(event.pointerId)
      }
      const at = s.toPageMm(press.pageId, s.toStack(event))
      if (!at) return
      const snapped = snappedPagePoint(p, s, press.pageId, at, event, new Set(press.ids))
      press.delta = { x: snapped.x - press.foot.x, y: snapped.y - press.foot.y }
      const delta = press.delta
      const lines = (p.document.records.guideLines ?? [])
        .filter((line) => press!.ids.includes(line.id))
        .map((line) => movedGuideLine(line, delta))
      p.session.set({ drag: { lines, creating: false, discard: false } })
      s.invalidate()
    }
    const up = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.pointer) return
      const done = press
      const { props: p } = now()
      if (!done.moved) {
        end()
        if (done.refused) return
        // A press without travel: the click the page interactions yielded.
        const behaviour = p.selectionBehaviour ?? DEFAULT_PDF_SELECTION_BEHAVIOUR
        p.selection.selectPicked(
          [done.id],
          pdfClickMerge(pickModifier(event, false, 'pdf'), behaviour),
        )
        return
      }
      end()
      const refusal = p.run(moveGuideLinesMutation(done.ids, done.delta))
      p.onMessage(refusal)
    }
    const cancel = (event: PointerEvent) => {
      if (press && event.pointerId === press.pointer) end()
    }
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !press?.moved) return
      event.preventDefault()
      event.stopPropagation()
      end()
    }
    const stopCanvas = listenElement(canvas, {
      pointerdown: down,
      pointermove: move,
      pointerup: up,
      pointercancel: cancel,
    })
    const stopKeys = listenAppWindows('window', 'keydown', key, true)
    return () => {
      unregister()
      end()
      stopCanvas()
      stopKeys()
    }
  }, [canvas, enabled])
}

/** Pulling a guide line out of a ruler (RG7). */
function useRulerDrag(props: PdfGuideLineLayerProps) {
  const scene = usePdfPageScene()
  const latest = useRef({ props, scene })
  latest.current = { props, scene }
  const { presentationId, rulerDrags } = props

  useEffect(() => {
    if (!rulerDrags) return
    const now = () => latest.current
    let running: (() => void) | null = null
    const start = (edge: PdfRulerEdge, down: PointerEvent) => {
      const { props: p } = now()
      if (p.editRefusal) {
        p.onMessage(p.editRefusal)
        return
      }
      running?.()
      const pointer = down.pointerId
      const target = isElement(down.target) ? down.target : null
      // The ruler's window: the drag's moves, release and Escape come to it.
      const dragWindow = ownerWindow(down)
      target?.setPointerCapture?.(pointer)
      ;(p.snap ?? snapPdfPoint).release()
      let last: GuideLineDrag | null = null
      const lineAt = (event: PointerEvent): GuideLineDrag => {
        const { props: q, scene: s } = now()
        const at = s.pagePointAt(event)
        const slot = at ? s.stack.byId.get(at.pageId) : undefined
        if (!at || !slot) return { lines: last?.lines ?? [], creating: true, discard: true }
        const level = (edge === 'top') !== event.shiftKey
        const point = snappedPagePoint(q, s, at.pageId, at.point, event, new Set())
        const line = createGuideLine({
          id: NEW_LINE_ID,
          pageId: at.pageId,
          direction: guideLineDirectionOnScreen(slot, level ? 'level' : 'upright'),
          point,
        })
        return {
          lines: [line],
          creating: true,
          discard: rulerPartAt(ownerDocument(event), event.clientX, event.clientY) !== null,
        }
      }
      const show = (event: PointerEvent) => {
        last = lineAt(event)
        now().props.session.set({ drag: last })
        now().scene.invalidate()
      }
      const finish = () => {
        dragWindow.removeEventListener('pointermove', move, true)
        dragWindow.removeEventListener('pointerup', up, true)
        dragWindow.removeEventListener('pointercancel', cancelled, true)
        dragWindow.removeEventListener('keydown', key, true)
        if (target?.hasPointerCapture?.(pointer)) target.releasePointerCapture(pointer)
        running = null
        now().props.session.set({ drag: null })
        now().scene.invalidate()
      }
      const move = (event: PointerEvent) => {
        if (event.pointerId === pointer) show(event)
      }
      const up = (event: PointerEvent) => {
        if (event.pointerId !== pointer) return
        const drop = lineAt(event)
        finish()
        const [line] = drop.lines
        if (drop.discard || !line) return
        const { props: q } = now()
        const made = { ...line, id: markupCommandId() }
        const refusal = q.run(addGuideLinesMutation([made]))
        q.onMessage(refusal)
        if (refusal) return
        q.selection.select([made.id])
        q.onCreated?.()
      }
      const cancelled = (event: PointerEvent) => {
        if (event.pointerId === pointer) finish()
      }
      const key = (event: KeyboardEvent) => {
        if (event.key === 'Shift' && last) {
          // Shift switches the orientation at once, without waiting for a move.
          return
        }
        if (event.key !== 'Escape') return
        event.preventDefault()
        event.stopPropagation()
        finish()
      }
      dragWindow.addEventListener('pointermove', move, true)
      dragWindow.addEventListener('pointerup', up, true)
      dragWindow.addEventListener('pointercancel', cancelled, true)
      dragWindow.addEventListener('keydown', key, true)
      running = finish
      show(down)
    }
    const unregister = registerGuideLineRulerDrag(presentationId, start)
    return () => {
      unregister()
      running?.()
    }
  }, [presentationId, rulerDrags])
}
