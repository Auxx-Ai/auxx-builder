/**
 * Item mode of a count, mounted in the page view's tool overlay slot while the app holds a count
 * open (`PdfCountItemMode`). The page interactions still run, with the view picking only this
 * count: they hover, draw the marquee and report a click or a marquee to the pane, which picks
 * through `interaction/count-items.ts`. Here: the picks and the hovered item drawn in the selection
 * color (as picked edges are, `edge-picking.tsx`), and a drag.
 *
 * - A press on a picked item is claimed (`registerPdfPressOwner`, so no marquee starts). With travel
 *   it moves every picked item; the release saves one `moveCountPointsMutation`, one undo step. A
 *   press without travel is the click the page interactions yielded. Escape during a drag ends it
 *   with nothing saved.
 * - The move snaps by the pressed item's center, as a body drag snaps by a markup's own points.
 *
 * The canvas carries `data-count-items` (the picks) and `data-count-item-mode` (the count) for the
 * browser specs. The grips, the guide lines and the other Select-tool layers are off in this mode
 * (the pane's `pagePicks`).
 */
import { listenElement } from '../../ui/lib/listen-element'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Matrix4 } from 'three'
import { listenAppWindows } from '../../app-windows/listen'
import { DRAG_START_PX } from '../../config/editor-policy'
import type { Point2 } from '../../geometry/vec2'
import { createFrameCoalescer } from '../../scene/interaction/frame-coalescer'
import { beyondDragThreshold, releaseCapture } from '../../scene/interaction/pointer-drag'
import { countPointsMoved, moveCountPointsMutation } from '../commands/count-points'
import type { PdfRunCommand } from '../inspector/run-command'
import {
  clickedCountItems,
  countItemAtStack,
  countItemRing,
  type PdfCountMarkup,
} from '../interaction/count-items'
import { usePdfPageScene } from '../interaction/page-scene-context'
import { registerPdfPressOwner } from '../interaction/press-owners'
import { buildPageBatches, collectBatchItem } from '../markups/render/batch-model'
import { PageBatchMesh } from '../markups/render/batch-meshes'
import { usePageAppearance } from '../appearance/page-appearance-context'
import { displayBatchItems } from '../markups/render/display-items'
import type { MarkupBatchDrawer } from '../markups/render/markup-batch-drawing'
import { MARKUP_LAYER_Z, MarkupLayer, type MarkupHaloColors } from '../markups/render/markup-layer'
import { affineMatrixElements, pageToStackAffine } from '../markups/render/page-transform'
import { countGeometryWithout } from '../model/count-geometry'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup } from '../model/markup'
import { type PdfMovingPoint, type PdfPointSnap, snapPdfPoint } from '../snap/provider'
import { PDF_PAGE_OVERLAY_ORDER } from '../view/page-view'
import { movingSnapMarksOf, PdfSnapMarks, type PdfSnapMarksState } from './snap-marks'

/** How picked and hovered items are drawn (screen px; never below these widths). */
export const COUNT_ITEM_LOOK = Object.freeze({
  pickedPx: 3,
  pickedOpacity: 0.95,
  pickedFillOpacity: 0.3,
  hoverPx: 3,
  hoverOpacity: 0.5,
})

const DRAG = { px: DRAG_START_PX.item, touch: true } as const
const LAYER_Z = MARKUP_LAYER_Z + 0.8
const PREVIEW_Z = MARKUP_LAYER_Z + 1

export interface PdfCountItemModeProps {
  document: PdfDocument
  /** The count open in the mode. */
  markup: PdfCountMarkup
  /** The picked items, by point index. */
  picked: readonly number[]
  /** The new picks of this count (empty: none). */
  onPicks(indexes: number[]): void
  run: PdfRunCommand
  hiddenLayerIds: ReadonlySet<string>
  colors: MarkupHaloColors
  onMessage?(message: string | null): void
  snap?: PdfPointSnap
  drawMarkup?: MarkupBatchDrawer
}

/** The count with only the items `indexes`, moved by `delta` (a drag's preview). */
export function countItemsPreview(
  markup: PdfCountMarkup,
  indexes: readonly number[],
  delta: Point2,
): PdfCountMarkup {
  const picked = new Set(indexes)
  const others = markup.geometry.points.flatMap((_, i) => (picked.has(i) ? [] : [i]))
  const moved = countPointsMoved(markup.geometry, indexes, delta)
  return { ...markup, geometry: countGeometryWithout(moved, others) }
}

export function PdfCountItemMode(props: PdfCountItemModeProps) {
  const scene = usePdfPageScene()
  const [hovered, setHovered] = useState<number | null>(null)
  const [preview, setPreview] = useState<PdfMarkup[]>([])
  const [marks, setMarks] = useState<PdfSnapMarksState | null>(null)
  const latest = useRef({ props, scene })
  latest.current = { props, scene }
  const { canvas } = scene

  useEffect(() => {
    const now = () => latest.current
    const itemAt = (event: MouseEvent): number | null => {
      const { props: p, scene: s } = now()
      return countItemAtStack(p.markup, s.stack, s.toStack(event), s.mmPerPixel)
    }
    const panning = () => canvas.dataset.scenePan === 'true' || canvas.dataset.spacePan === 'true'
    const pickedAt = (event: MouseEvent): number | null => {
      const index = panning() ? null : itemAt(event)
      return index !== null && now().props.picked.includes(index) ? index : null
    }

    let press: {
      pointer: number
      index: number
      start: { x: number; y: number }
      startPage: Point2
      /** The own point the move snaps by, where it was at the press. */
      points: PdfMovingPoint[]
      moved: boolean
      delta: Point2
    } | null = null

    // Whether this hook set the cursor (it clears only its own).
    let cursor = false
    const setCursor = (value: string) => {
      if (!value && !cursor) return
      cursor = !!value
      canvas.style.cursor = value
    }
    const coalescer = createFrameCoalescer()
    let shown: number | null = null
    const hover = (index: number | null) => {
      setCursor(index === null ? '' : now().props.picked.includes(index) ? 'move' : 'pointer')
      if (index === shown) return
      shown = index
      setHovered(index)
      now().scene.invalidate()
    }
    const end = () => {
      if (press?.moved) releaseCapture(canvas, press.pointer)
      press = null
      setPreview([])
      setMarks(null)
      const { props: p, scene: s } = now()
      ;(p.snap ?? snapPdfPoint).release()
      s.invalidate()
    }
    const unregister = registerPdfPressOwner(
      canvas,
      (event) => event.button === 0 && pickedAt(event) !== null,
    )
    const down = (event: PointerEvent) => {
      if (event.button !== 0 || press) return
      if (event.pointerType === 'touch' && !event.isPrimary) return
      const index = pickedAt(event)
      if (index === null) return
      const { props: p, scene: s } = now()
      const startPage = s.toPageMm(p.markup.pageId, s.toStack(event))
      if (!startPage) return
      ;(p.snap ?? snapPdfPoint).release()
      press = {
        pointer: event.pointerId,
        index,
        start: { x: event.clientX, y: event.clientY },
        startPage,
        points: [{ key: `item-${index}`, point: { ...p.markup.geometry.points[index] } }],
        moved: false,
        delta: { x: 0, y: 0 },
      }
    }
    const move = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.pointer) {
        if (!press && !event.buttons && event.pointerType !== 'touch')
          coalescer.push(() => hover(itemAt(event)), 'hover')
        return
      }
      if (!press.moved) {
        const at = { x: event.clientX, y: event.clientY }
        if (!beyondDragThreshold(press.start, at, DRAG, event.pointerType)) return
        press.moved = true
        canvas.setPointerCapture?.(event.pointerId)
        coalescer.cancel()
        hover(null)
      }
      const { props: p, scene: s } = now()
      const at = s.toPageMm(p.markup.pageId, s.toStack(event))
      if (!at) return
      const snapped = (p.snap ?? snapPdfPoint).moving(
        {
          document: p.document,
          pageId: p.markup.pageId,
          mmPerPixel: s.mmPerPixel,
          exceptIds: new Set([p.markup.id]),
          hiddenLayerIds: p.hiddenLayerIds,
          free: event.altKey,
          pointerType: event.pointerType,
        },
        press.points,
        { x: at.x - press.startPage.x, y: at.y - press.startPage.y },
      )
      press.delta = snapped.delta
      setMarks(movingSnapMarksOf(snapped, at))
      setPreview([countItemsPreview(p.markup, p.picked, snapped.delta)])
      s.invalidate()
    }
    const up = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.pointer) return
      const { props: p } = now()
      const { index, moved, delta } = press
      end()
      if (!moved) return p.onPicks(clickedCountItems(p.picked, index, event.shiftKey))
      const refusal = p.run(
        moveCountPointsMutation({ markupId: p.markup.id, indexes: p.picked }, delta),
      )
      p.onMessage?.(refusal)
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
    const leave = () => {
      coalescer.cancel()
      if (!press) hover(null)
    }
    const stopCanvas = listenElement(canvas, {
      pointerdown: down,
      pointermove: move,
      pointerup: up,
      pointercancel: cancel,
      pointerleave: leave,
    })
    const stopKeys = listenAppWindows('window', 'keydown', key, true)
    return () => {
      unregister()
      coalescer.cancel()
      end()
      setCursor('')
      stopCanvas()
      stopKeys()
    }
  }, [canvas])

  const { markup, picked, colors } = props
  const pickedKey = picked.join(' ')
  useEffect(() => {
    canvas.dataset.countItemMode = markup.id
    canvas.dataset.countItems = pickedKey
    return () => {
      delete canvas.dataset.countItemMode
      delete canvas.dataset.countItems
    }
  }, [canvas, markup.id, pickedKey])

  const slot = scene.stack.byId.get(markup.pageId)
  const appearance = usePageAppearance(markup.pageId)
  const matrix = useMemo(
    () =>
      slot ? new Matrix4().fromArray(affineMatrixElements(pageToStackAffine(slot), LAYER_Z)) : null,
    [slot],
  )
  const batches = useMemo(() => {
    const count = markup.geometry.points.length
    const shown = hovered !== null && hovered < count && !picked.includes(hovered) ? hovered : null
    const items = picked.filter((index) => index < count)
    if (shown === null && !items.length) return null
    const item = collectBatchItem(`count-items:${markup.id}`, (out) => {
      const pen = (px: number, opacity: number) => ({
        widthMm: 0,
        minPx: px,
        color: colors.selection,
        opacity,
      })
      for (const index of items) {
        const ring = countItemRing(markup, index)
        out.fill([ring], { color: colors.selection, opacity: COUNT_ITEM_LOOK.pickedFillOpacity })
        out.line(ring, true, pen(COUNT_ITEM_LOOK.pickedPx, COUNT_ITEM_LOOK.pickedOpacity))
      }
      if (shown !== null)
        out.line(
          countItemRing(markup, shown),
          true,
          pen(COUNT_ITEM_LOOK.hoverPx, COUNT_ITEM_LOOK.hoverOpacity),
        )
    })
    return buildPageBatches(displayBatchItems([item], appearance))
  }, [markup, picked, hovered, colors.selection, appearance])
  const previewIds = useMemo(() => new Set(preview.map((m) => m.id)), [preview])
  if (!slot || !matrix) return null
  return (
    <>
      {batches && (
        <group matrix={matrix} matrixAutoUpdate={false} name={`pdf-count-items:${slot.pageId}`}>
          {batches.batches.map((batch) => (
            <PageBatchMesh
              key={`${batch.level}|${batch.key}`}
              batch={batch}
              renderOrder={PDF_PAGE_OVERLAY_ORDER.tool + 500 + batch.order}
            />
          ))}
        </group>
      )}
      {preview.length > 0 && (
        <MarkupLayer
          key={`count-items-preview:${slot.pageId}`}
          slot={slot}
          markups={preview}
          selectedIds={previewIds}
          colors={colors}
          z={PREVIEW_Z}
          renderOrder={PDF_PAGE_OVERLAY_ORDER.grips}
          {...(props.drawMarkup ? { drawMarkup: props.drawMarkup } : {})}
        />
      )}
      <PdfSnapMarks slot={slot} marks={marks} />
    </>
  )
}
