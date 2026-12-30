/**
 * Visual Search on the page: every hit as an outline in its band's color (Exact and Strong solid,
 * Review dashed, Not counted grey), a hit that is out crossed, the current hit bold over a light
 * fill; while the Visual Search tool runs, the template's kept segments in the accent color inside
 * its box (the preview of "The template"), the box with its grips (`../box-edit.ts`): a grip
 * dragged previews the box, its release boxes the template again (`editBox`). The box leaves the
 * page when the tool ends; the hits stay, for Review and the Select tool's clicks. Drawn in page mm
 * on the markup batches as the drawing index's overlay is
 * (`../../drawing-index/overlay-layer.tsx`), only for the pages in view, never printed and not
 * markups.
 *
 * In the Select tool a click that hits no markup (the markups win, as for the drawing index) on a
 * hit toggles it in or out and makes it the current hit.
 */
import { PDF_VISUAL_SEARCH } from '../../../config/pdf-policy'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Matrix4 } from 'three'
import { DRAG_START_PX } from '../../../config/editor-policy'
import type { Point2 } from '../../../geometry/vec2'
import type { PdfBox } from '../../../integrations/pdf'
import { AnnotationGrips } from '../../../scene/primitives/annotation-grips'
import { pageSketchPlane } from '../../edit/page-plane'
import { beyondDragThreshold } from '../../../scene/interaction/pointer-drag'
import { usePdfPageScene } from '../../interaction/page-scene-context'
import { markupCandidatesAt, markupsByPage } from '../../interaction/picking'
import {
  type BatchItem,
  buildPageBatches,
  collectBatchItem,
} from '../../markups/render/batch-model'
import { PageBatchMesh } from '../../markups/render/batch-meshes'
import { usePageAppearance } from '../../appearance/page-appearance-context'
import { displayBatchItems } from '../../markups/render/display-items'
import { MARKUP_LAYER_RENDER_ORDER, MARKUP_LAYER_Z } from '../../markups/render/markup-layer'
import { affineMatrixElements, pageToStackAffine } from '../../markups/render/page-transform'
import type { PdfDocument } from '../../model/document'
import { type PageSlot, visibleRect } from '../../view/page-layout'
import type { VisualHit, VisualTemplate } from '../model'
import { editTemplateBox, sameBox, type TemplateBoxGripKey, templateBoxGrips } from '../box-edit'
import { hitAt, hitBox, hitIncluded, type VisualDecision } from '../results-model'
import { useVisualSearchState, type VisualSearchStore } from '../results-store'

/** Above the markups and the drawing index's overlay. */
const LAYER_Z = MARKUP_LAYER_Z + 0.7
const RENDER_ORDER = MARKUP_LAYER_RENDER_ORDER + 7_000
const DRAG = { px: DRAG_START_PX.item, touch: true } as const

/** The outline of a hit as drawn: its hull, else its box, grown by `outlineMarginMm`. */
function drawnOutline(hit: VisualHit): Point2[] {
  const m = PDF_VISUAL_SEARCH.ui.outlineMarginMm
  const box = hitBox(hit)
  if (hit.outlineMm.length < 3)
    return [
      { x: box.minX - m, y: box.minY - m },
      { x: box.maxX + m, y: box.minY - m },
      { x: box.maxX + m, y: box.maxY + m },
      { x: box.minX - m, y: box.maxY + m },
    ]
  const cx = (box.minX + box.maxX) / 2
  const cy = (box.minY + box.maxY) / 2
  return hit.outlineMm.map((p) => {
    const d = Math.hypot(p.x - cx, p.y - cy) || 1
    return { x: p.x + ((p.x - cx) / d) * m, y: p.y + ((p.y - cy) / d) * m }
  })
}

/** The color a hit is drawn in. */
export function hitColor(hit: VisualHit, included: boolean): string {
  const look = PDF_VISUAL_SEARCH.ui
  if (hit.excluded) return look.notCountedColor
  if (!included && hit.band !== 'review') return look.outColor
  return look.bandColors[hit.band]
}

/** The batch items of one page: its hits, and the template's preview when it is boxed there. */
export function visualSearchBatchItems(input: {
  hits: readonly VisualHit[]
  decisions: ReadonlyMap<string, VisualDecision>
  currentHitId: string | null
  preview: VisualTemplate | null
  /** The box as a grip drags it (its segments are left out until the template is boxed again). */
  box?: PdfBox | null
}): BatchItem[] {
  const look = PDF_VISUAL_SEARCH.ui
  const items: BatchItem[] = []
  const { preview } = input
  if (preview) {
    items.push(
      collectBatchItem('visual-search-template', (out) => {
        const b = input.box ?? preview.source.boxMm
        out.line(
          [
            { x: b.minX, y: b.minY },
            { x: b.maxX, y: b.minY },
            { x: b.maxX, y: b.maxY },
            { x: b.minX, y: b.maxY },
          ],
          true,
          {
            widthMm: look.outlineWidthMm,
            color: look.templateColor,
            opacity: look.opacity,
            minPx: 1,
            dash: look.reviewDashMm,
          },
        )
        const origin = preview.originMm
        if (!origin || (input.box && !sameBox(input.box, preview.source.boxMm))) return
        const pen = {
          widthMm: look.outlineWidthMm,
          color: look.templateColor,
          opacity: 1,
          minPx: look.minPx + 0.5,
          dash: null,
        }
        const s = preview.segments
        for (let i = 0; i + 3 < s.length; i += 4)
          out.line(
            [
              { x: origin.x + s[i], y: origin.y + s[i + 1] },
              { x: origin.x + s[i + 2], y: origin.y + s[i + 3] },
            ],
            false,
            pen,
          )
      }),
    )
  }
  for (const hit of input.hits) {
    items.push(
      collectBatchItem(`visual-search:${hit.id}`, (out) => {
        const included = hitIncluded(hit, input.decisions)
        const current = hit.id === input.currentHitId
        const color = hitColor(hit, included)
        const outline = drawnOutline(hit)
        if (current) out.fill([outline], { color, opacity: look.currentFillOpacity })
        out.line(outline, true, {
          widthMm: current ? look.currentWidthMm : look.outlineWidthMm,
          color,
          opacity: look.opacity,
          minPx: look.minPx,
          dash: hit.band === 'review' && !hit.excluded ? look.reviewDashMm : null,
        })
        // A hit that is out is crossed (a Review hit only once rejected).
        if (!included && (hit.band !== 'review' || input.decisions.get(hit.id) === 'out')) {
          const box = hitBox(hit)
          const pen = {
            widthMm: look.outlineWidthMm,
            color,
            opacity: look.opacity,
            minPx: look.minPx,
            dash: null,
          }
          out.line(
            [
              { x: box.minX, y: box.minY },
              { x: box.maxX, y: box.maxY },
            ],
            false,
            pen,
          )
          out.line(
            [
              { x: box.minX, y: box.maxY },
              { x: box.maxX, y: box.minY },
            ],
            false,
            pen,
          )
        }
      }),
    )
  }
  return items
}

function OverlayPage({ slot, items }: { slot: PageSlot; items: BatchItem[] }) {
  const matrix = useMemo(
    () => new Matrix4().fromArray(affineMatrixElements(pageToStackAffine(slot), LAYER_Z)),
    [slot],
  )
  const appearance = usePageAppearance(slot.pageId)
  const batches = useMemo(
    () => buildPageBatches(displayBatchItems(items, appearance)),
    [items, appearance],
  )
  return (
    <group matrix={matrix} matrixAutoUpdate={false} name={`pdf-visual-search:${slot.pageId}`}>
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

/** Whether a slot meets the stack area in view. */
function slotInView(
  slot: PageSlot,
  view: { minX: number; minY: number; maxX: number; maxY: number },
) {
  const minY = Math.min(slot.top, slot.bottom)
  const maxY = Math.max(slot.top, slot.bottom)
  return slot.left <= view.maxX && slot.right >= view.minX && minY <= view.maxY && maxY >= view.minY
}

export interface VisualSearchOverlayProps {
  store: VisualSearchStore
  document: PdfDocument
  /** Clicks toggle hits (the Select tool in the active pane). */
  interactive: boolean
  hiddenLayerIds: ReadonlySet<string>
  /**
   * The Visual Search tool runs: the template's box is drawn with its grips, and an edited box
   * boxes the template again (`VisualSearchPaneProps.editBox`). Absent: no box on the page.
   */
  editBox?(pageId: string, box: PdfBox): Promise<void>
}

/** The overlay of a pane's pages, inside the page view's tool overlay slot. */
export function VisualSearchOverlay(props: VisualSearchOverlayProps) {
  const scene = usePdfPageScene()
  const state = useVisualSearchState(props.store)
  const latest = useRef({ props, scene, state })
  latest.current = { props, scene, state }
  const { canvas } = scene
  const { interactive } = props
  const documentId = props.document.documentId
  /** The hits of this document by page (`pageId`, else its place in the page order). */
  const byPage = useMemo(() => {
    const map = new Map<string, VisualHit[]>()
    for (const page of state.pages) {
      if (page.documentId !== documentId) continue
      const pageId = page.pageId ?? props.document.pages[page.pageIndex]?.id
      if (pageId) map.set(pageId, [...page.hits, ...page.similar.flatMap((group) => group.hits)])
    }
    return map
  }, [state.pages, documentId, props.document])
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
      const { props: p, scene: s, state: now } = latest.current
      const at = s.pagePointAt(event)
      if (!at) return
      const slot = s.stack.slots.find((item) => item.pageId === at.pageId)
      if (!slot) return
      const page = now.pages.find(
        (item) =>
          item.documentId === p.document.documentId &&
          (item.pageId ?? p.document.pages[item.pageIndex]?.id) === slot.pageId,
      )
      if (!page?.hits.length) return
      const hit = hitAt(page.hits, at.point, Math.max(0.5, 4 * s.mmPerPixel))
      if (!hit) return
      const markups = markupCandidatesAt(
        s.stack,
        { byPage: markupsByPage(p.document.records.markups), hiddenLayerIds: p.hiddenLayerIds },
        s.toStack(event),
        s.mmPerPixel,
      )
      if (markups.length) return
      p.store.toggle(hit.id)
      p.store.setCurrent(hit.id)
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
  /** The box as a grip drags it, then until the template is boxed again from it. */
  const [movedBox, setMovedBox] = useState<PdfBox | null>(null)
  const view = visibleRect(scene.camera, scene.size)
  const { editBox } = props
  const preview =
    editBox && state.template?.source.documentId === documentId ? state.template : null
  const boxSlot =
    preview && state.templatePageId ? scene.stack.byId.get(state.templatePageId) : undefined
  const boxPage = boxSlot ? props.document.pages.find((page) => page.id === boxSlot.pageId) : null
  return (
    <>
      {scene.stack.slots.map((slot) => {
        const hits = byPage.get(slot.pageId)
        const previewHere = preview && state.templatePageId === slot.pageId ? preview : null
        if ((!hits?.length && !previewHere) || !slotInView(slot, view)) return null
        return (
          <OverlayPageMemo
            key={slot.pageId}
            slot={slot}
            hits={hits ?? NO_HITS}
            decisions={state.decisions}
            currentHitId={state.currentHitId}
            preview={previewHere}
            box={previewHere ? movedBox : null}
          />
        )
      })}
      {preview && boxSlot && boxPage && editBox && (
        <TemplateBoxGrips
          slot={boxSlot}
          box={movedBox ?? preview.source.boxMm}
          page={boxPage}
          onPreview={(box) => {
            if (box) setMovedBox(box)
          }}
          onCommit={(box) => {
            if (sameBox(box, preview.source.boxMm)) return setMovedBox(null)
            setMovedBox(box)
            void editBox(boxSlot.pageId, box).finally(() => setMovedBox(null))
          }}
          onCancel={() => setMovedBox(null)}
        />
      )}
    </>
  )
}

/** The grips of the template's box (`../box-edit.ts`), as a rectangle markup's are drawn. */
function TemplateBoxGrips(props: {
  slot: PageSlot
  box: PdfBox
  page: { widthMm: number; heightMm: number }
  onPreview(box: PdfBox | null): void
  onCommit(box: PdfBox): void
  onCancel(): void
}) {
  const plane = useMemo(() => pageSketchPlane(props.slot, LAYER_Z + 0.1), [props.slot])
  const latest = useRef(props)
  latest.current = props
  /** The box the drag started from: a grip's edit reads it, not the previewed box. */
  const start = useRef<PdfBox | null>(null)
  /** A drag ended: a release commits right after (`onCommit`), a cancel does not. */
  const ended = useRef(false)
  return (
    <AnnotationGrips<TemplateBoxGripKey, PdfBox>
      id="template"
      hook="pdf-visual-search"
      plane={plane}
      grips={(mmPerPixel) => templateBoxGrips(latest.current.box, mmPerPixel)}
      edit={(key, point) => {
        const l = latest.current
        start.current ??= l.box
        return editTemplateBox(start.current, key, point, l.page)
      }}
      onPreview={(box) => {
        if (box) return latest.current.onPreview(box)
        // Released or cancelled: a release commits at once (`onCommit`), a cancel puts it back.
        if (!start.current) return
        start.current = null
        ended.current = true
        queueMicrotask(() => {
          if (!ended.current) return
          ended.current = false
          latest.current.onCancel()
        })
      }}
      onCommit={(box) => {
        ended.current = false
        latest.current.onCommit(box)
      }}
    />
  )
}

const NO_HITS: readonly VisualHit[] = Object.freeze([])

function OverlayPageMemo(props: {
  slot: PageSlot
  hits: readonly VisualHit[]
  decisions: ReadonlyMap<string, VisualDecision>
  currentHitId: string | null
  preview: VisualTemplate | null
  box: PdfBox | null
}) {
  const { hits, decisions, currentHitId, preview, box } = props
  const items = useMemo(
    () => visualSearchBatchItems({ hits, decisions, currentHitId, preview, box }),
    [hits, decisions, currentHitId, preview, box],
  )
  return <OverlayPage slot={props.slot} items={items} />
}
