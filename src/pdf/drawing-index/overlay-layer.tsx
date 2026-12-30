/**
 * The drawing index on the page: with View › Show drawing index on, every page of a PDF with a
 * stored index draws what was found (title blocks, view boundaries, tables, text tags, callouts,
 * element occurrences) in a review color, drawn in page mm on the markup batches over the markups,
 * as the scale regions are (`../markups/render/scale-regions.tsx`). Never printed and not markups:
 * export and the Markups List do not read it. A rejected entry is dashed; the selected row's item
 * is drawn bold.
 *
 * In the Select tool a click that hits no markup (the markups win, as for scale regions) picks the
 * smallest item under it (`pickOverlayItem`) and selects its row in the panel.
 */
import { useEffect, useMemo, useRef } from 'react'
import { Matrix4 } from 'three'
import { DRAG_START_PX } from '../../config/editor-policy'
import { firstClickable } from '../../editor/cursor-candidates'
import { layoutText } from '../../geometry/text-layout'
import type { Point2 } from '../../geometry/vec2'
import { beyondDragThreshold } from '../../scene/interaction/pointer-drag'
import { usePdfPageScene } from '../interaction/page-scene-context'
import { type PdfPickSkip, skipsGroup } from '../interaction/pick-groups'
import { markupCandidatesAt, markupsByPage } from '../interaction/picking'
import { type BatchItem, buildPageBatches, collectBatchItem } from '../markups/render/batch-model'
import { PageBatchMesh } from '../markups/render/batch-meshes'
import { usePageAppearance } from '../appearance/page-appearance-context'
import { displayBatchItems } from '../markups/render/display-items'
import { MARKUP_LAYER_RENDER_ORDER, MARKUP_LAYER_Z } from '../markups/render/markup-layer'
import { affineMatrixElements, pageToStackAffine } from '../markups/render/page-transform'
import type { PdfDocument } from '../model/document'
import type { PageSlot } from '../view/page-layout'
import { type OverlayItem, pickOverlayItem } from './panel-model'

/** The review look: one color apart from the markups' and the selection's. */
export const DRAWING_INDEX_LOOK = Object.freeze({
  /** `#rrggbb`: an orange that reads on white paper and dark pages alike. */
  color: '#e8590c',
  opacity: 0.85,
  /** Outline width on the page, mm; drawn at least `minPx` wide. */
  lineWidthMm: 0.3,
  selectedWidthMm: 0.9,
  minPx: 1,
  /** Dash of a rejected entry, page mm. */
  rejectedDashMm: Object.freeze([2, 1.5] as const),
  /** A light fill of the selected item. */
  selectedFillOpacity: 0.08,
  /** Region proposals' tint, and the selected one's. */
  regionFillOpacity: 0.22,
  regionSelectedFillOpacity: 0.4,
  /** Label text height, paper mm (views and tables only). */
  labelHeightMm: 2.5,
  labelInsetMm: 1,
  /** An occurrence's ring radius, page mm. */
  pointRadiusMm: 2.5,
  /** The Edges overlay's lines (S10), page mm, and its chords' and extensions' patterns. */
  edgeWidthMm: 0.25,
  edgeOpacity: 0.9,
  edgeDashMm: Object.freeze([1.5, 1] as const),
  edgeDotMm: Object.freeze([0.3, 0.6] as const),
})

/** Above the markups and the scale regions. */
const LAYER_Z = MARKUP_LAYER_Z + 0.6
const RENDER_ORDER = MARKUP_LAYER_RENDER_ORDER + 6_000
const DRAG = { px: DRAG_START_PX.item, touch: true } as const

const ring = (at: Point2, r: number, steps = 16): Point2[] =>
  Array.from({ length: steps }, (_, i) => {
    const a = (i / steps) * Math.PI * 2
    return { x: at.x + Math.cos(a) * r, y: at.y + Math.sin(a) * r }
  })

/** The batch items of a page's overlay. */
export function overlayBatchItems(
  items: readonly OverlayItem[],
  selectedId: string | null,
): BatchItem[] {
  const look = DRAWING_INDEX_LOOK
  return items.map((item, index) =>
    collectBatchItem(`${item.id}#${index}`, (out) => {
      const selected = item.id === selectedId
      const pen = {
        widthMm: selected ? look.selectedWidthMm : look.lineWidthMm,
        color: look.color,
        opacity: look.opacity,
        minPx: look.minPx,
        dash: item.rejected ? look.rejectedDashMm : null,
      }
      if (item.linesMm && item.tint) {
        // The Edges overlay (S10): one class's lines in its tint, thin, never selected.
        const edgePen = {
          widthMm: look.edgeWidthMm,
          color: item.tint,
          opacity: look.edgeOpacity,
          minPx: look.minPx,
          dash:
            item.linePattern === 'dashed'
              ? look.edgeDashMm
              : item.linePattern === 'dotted'
                ? look.edgeDotMm
                : null,
        }
        for (const line of item.linesMm) out.line([line.a, line.b], false, edgePen)
        return
      }
      if (item.pathMm && item.pathMm.length > 1 && item.tint) {
        // A match line or a drawn edge (region detection R2, R7): solid in its tint, the match
        // line's sheet beside its start.
        const color = item.tint
        out.line(item.pathMm, false, {
          ...pen,
          color,
          widthMm: look.selectedWidthMm,
          dash: item.rejected ? look.rejectedDashMm : null,
        })
        if (item.kind === 'match-line' && item.label)
          out.text({
            layout: layoutText({
              text: item.label,
              heightMm: look.labelHeightMm,
              weight: 'bold',
              italic: false,
              align: 'left',
              anchor: 'bottom',
            }),
            at: {
              x: item.pathMm[0].x + look.labelInsetMm,
              y: item.pathMm[0].y + look.labelInsetMm,
            },
            rotationRad: 0,
            color,
            opacity: look.opacity,
          })
        return
      }
      if (item.pathMm && item.pathMm.length > 1) {
        // A linked sheet's measurement: its path, dashed, never filled.
        out.line(item.pathMm, false, { ...pen, dash: look.rejectedDashMm })
        return
      }
      if (item.outlineMm && item.outlineMm.length > 2) {
        // A region or opening under review: filled in its thickness's tint.
        const color = item.tint ?? look.color
        out.fill([item.outlineMm], {
          color,
          opacity: selected ? look.regionSelectedFillOpacity : look.regionFillOpacity,
        })
        out.line(item.outlineMm, true, { ...pen, color })
        return
      }
      const outline: Point2[] = item.boxMm
        ? [
            { x: item.boxMm.minX, y: item.boxMm.minY },
            { x: item.boxMm.maxX, y: item.boxMm.minY },
            { x: item.boxMm.maxX, y: item.boxMm.maxY },
            { x: item.boxMm.minX, y: item.boxMm.maxY },
          ]
        : item.atMm
          ? ring(item.atMm, look.pointRadiusMm)
          : []
      if (!outline.length) return
      if (selected) out.fill([outline], { color: look.color, opacity: look.selectedFillOpacity })
      out.line(outline, true, pen)
      if (item.boxMm && (item.kind === 'view' || item.kind === 'table') && item.label)
        out.text({
          layout: layoutText({
            text: item.label,
            heightMm: look.labelHeightMm,
            weight: selected ? 'bold' : 'regular',
            italic: false,
            align: 'left',
            anchor: 'bottom',
          }),
          at: { x: item.boxMm.minX + look.labelInsetMm, y: item.boxMm.maxY + look.labelInsetMm },
          rotationRad: 0,
          color: look.color,
          opacity: look.opacity,
        })
    }),
  )
}

function OverlayPageLayer({
  slot,
  items,
  selectedId,
}: {
  slot: PageSlot
  items: readonly OverlayItem[]
  selectedId: string | null
}) {
  const matrix = useMemo(
    () => new Matrix4().fromArray(affineMatrixElements(pageToStackAffine(slot), LAYER_Z)),
    [slot],
  )
  const appearance = usePageAppearance(slot.pageId)
  const batches = useMemo(
    () => buildPageBatches(displayBatchItems(overlayBatchItems(items, selectedId), appearance)),
    [items, selectedId, appearance],
  )
  return (
    <group matrix={matrix} matrixAutoUpdate={false} name={`pdf-drawing-index:${slot.pageId}`}>
      {batches.batches.map((batch) => (
        <PageBatchMesh
          key={`${batch.level}|${batch.key}`}
          batch={batch}
          renderOrder={RENDER_ORDER + batch.order}
        />
      ))}
    </group>
  )
}

export interface DrawingIndexOverlayProps {
  document: PdfDocument
  /** What each page shows, by page id (`overlayItems`). */
  items: ReadonlyMap<string, readonly OverlayItem[]>
  selectedId: string | null
  /** Picks work (the Select tool in the active pane). */
  interactive: boolean
  hiddenLayerIds: ReadonlySet<string>
  /**
   * What the Select tool skips: with Drawing index items off a click picks no item, and skipped
   * markups no longer win the pick over one.
   */
  pickSkip?: PdfPickSkip | null
  /** A click on an item while the group is off: the not-pickable note. */
  onSkippedPick?(groups: ['drawing-index']): void
  /** `additive`: Shift or ⌘/Ctrl was held (the rooms review adds to its selection). */
  onSelect(item: OverlayItem, modifiers?: { additive: boolean }): void
  /**
   * A click on a page, before markups and items are picked (Pick region and Draw edge in the slab
   * region review): true when it was taken.
   */
  onPagePoint?(
    pageId: string,
    point: Point2,
    modifiers?: { alt: boolean; mmPerPixel: number },
  ): boolean
}

/** The overlay of a pane's pages, inside the page view's tool overlay slot. */
export function DrawingIndexOverlay(props: DrawingIndexOverlayProps) {
  const scene = usePdfPageScene()
  const latest = useRef({ props, scene })
  latest.current = { props, scene }
  const { canvas } = scene
  const { interactive } = props
  useEffect(() => {
    if (!interactive) return
    let press: { pointer: number; start: Point2 } | null = null
    const down = (event: PointerEvent) => {
      if (event.button !== 0) return
      press = { pointer: event.pointerId, start: { x: event.clientX, y: event.clientY } }
    }
    const up = (event: PointerEvent) => {
      if (!press || event.pointerId !== press.pointer) return
      const start = press.start
      press = null
      if (
        beyondDragThreshold(start, { x: event.clientX, y: event.clientY }, DRAG, event.pointerType)
      )
        return
      const { props: p, scene: s } = latest.current
      const at = s.pagePointAt(event)
      if (!at) return
      if (p.onPagePoint?.(at.pageId, at.point, { alt: event.altKey, mmPerPixel: s.mmPerPixel }))
        return
      const items = p.items.get(at.pageId)
      if (!items?.length) return
      // The markups a click can take win the pick.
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
      if (firstClickable(markups)) return
      const item = pickOverlayItem(items, at.point, Math.max(1, 6 * s.mmPerPixel))
      // The Drawing index items group off: the click passes through (PSO4), with the
      // not-pickable note (PSO12).
      if (skipsGroup(p.pickSkip, 'drawing-index')) {
        if (item) p.onSkippedPick?.(['drawing-index'])
        return
      }
      if (item) p.onSelect(item, { additive: event.shiftKey || event.metaKey || event.ctrlKey })
    }
    const cancel = (event: PointerEvent) => {
      if (press?.pointer === event.pointerId) press = null
    }
    canvas.addEventListener('pointerdown', down)
    canvas.addEventListener('pointerup', up)
    canvas.addEventListener('pointercancel', cancel)
    return () => {
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointerup', up)
      canvas.removeEventListener('pointercancel', cancel)
    }
  }, [canvas, interactive])
  return (
    <>
      {scene.stack.slots.map((slot) => {
        const items = props.items.get(slot.pageId)
        return items?.length ? (
          <OverlayPageLayer
            key={slot.pageId}
            slot={slot}
            items={items}
            selectedId={props.selectedId}
          />
        ) : null
      })}
    </>
  )
}
