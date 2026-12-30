/**
 * The model on the sheet in the PDF app: with View › Show model on sheet on, every page of the
 * followed PDF that a sheet link of its set ties to a design level draws that level's plan cut
 * (columns, walls, slab edges, doors and windows) through the link's transform, in a review color
 * apart from the drawing index's, on the markup batches over the markups, as the drawing index
 * overlay is (`../drawing-index/overlay-layer.tsx`). Never printed, not markups, not pickable.
 *
 * The plan cut is read through `AgentDesignSource.planCut` (`src/agent/core/designs.ts`), lent by
 * the design side, so the PDF app does not import the building model; where none is lent the
 * switch says so. Read again when the set or the library changes.
 *
 * A link names a page by its real document: on a project's sheets tab a sheet file's, matched to
 * the tab's pages through its store (`pageDocumentOf`), never by the tab's id.
 */
import { useEffect, useMemo, useState } from 'react'
import { Matrix4 } from 'three'
import { agentDesignSource, NO_DESIGN_SOURCE } from '../../agent/core/designs'
import type { AgentDesignPlanCut } from '../../agent/core/design-plan'
import type { Point2 } from '../../geometry/vec2'
import type { ProjectDocument } from '../../persistence/project-document'
import { designSheetLinks, type SetSheetLink } from '../../persistence/set-findings'
import { MM_PER_POINT } from '../../units/paper'
import { pageDocumentOf } from '../store/store-index'
import type { SheetStore } from '../store/types'
import { usePdfPageScene } from '../interaction/page-scene-context'
import { type BatchItem, buildPageBatches, collectBatchItem } from '../markups/render/batch-model'
import { PageBatchMesh } from '../markups/render/batch-meshes'
import { usePageAppearance } from '../appearance/page-appearance-context'
import { displayBatchItems } from '../markups/render/display-items'
import { MARKUP_LAYER_RENDER_ORDER, MARKUP_LAYER_Z } from '../markups/render/markup-layer'
import { affineMatrixElements, pageToStackAffine } from '../markups/render/page-transform'
import type { PageSlot } from '../view/page-layout'
import { MODEL_ON_SHEET_COLOR, type ModelOverlayShape, modelOverlayShapes } from './model-compare'

/** The review look of the model: a teal apart from the drawing index's orange. */
export const MODEL_OVERLAY_LOOK = Object.freeze({
  color: MODEL_ON_SHEET_COLOR,
  opacity: 0.9,
  /** Outline width on the page, mm; drawn at least `minPx` wide. */
  lineWidthMm: 0.35,
  /** Slab edges, thinner and dashed. */
  slabWidthMm: 0.25,
  slabDashMm: Object.freeze([3, 1.5] as const),
  /** Doors and windows: the line between the jambs. */
  openingWidthMm: 0.7,
  /** A light fill of columns and walls. */
  fillOpacity: 0.12,
  minPx: 1,
})

/** Above the markups, below the drawing index overlay. */
const LAYER_Z = MARKUP_LAYER_Z + 0.55
const RENDER_ORDER = MARKUP_LAYER_RENDER_ORDER + 5_500

/** One shape of the model on a page, page mm. */
export interface ModelOverlayItem {
  id: string
  kind: ModelOverlayShape['kind']
  label: string
  rings: Point2[][]
  closed: boolean
}

/** The shapes of `cut` on the page of `link`, page mm. */
export function modelOverlayItems(
  link: Pick<SetSheetLink, 'transform'>,
  cut: AgentDesignPlanCut,
): ModelOverlayItem[] {
  return modelOverlayShapes(link, cut).map((shape) => ({
    ...shape,
    rings: shape.rings.map((ring) =>
      ring.map((p) => ({ x: p.x * MM_PER_POINT, y: p.y * MM_PER_POINT })),
    ),
  }))
}

/** The batch items of a page's model overlay. */
export function modelOverlayBatchItems(items: readonly ModelOverlayItem[]): BatchItem[] {
  const look = MODEL_OVERLAY_LOOK
  return items.map((item, index) =>
    collectBatchItem(`${item.id}#${index}`, (out) => {
      const slab = item.kind === 'slab'
      const pen = {
        widthMm: slab
          ? look.slabWidthMm
          : item.kind === 'opening'
            ? look.openingWidthMm
            : look.lineWidthMm,
        color: look.color,
        opacity: look.opacity,
        minPx: look.minPx,
        dash: slab ? look.slabDashMm : null,
      }
      if (item.closed && !slab)
        out.fill(item.rings, { color: look.color, opacity: look.fillOpacity })
      for (const ring of item.rings) out.line(ring, item.closed, pen)
    }),
  )
}

export interface ModelOverlayData {
  /** By page id. */
  items: ReadonlyMap<string, readonly ModelOverlayItem[]>
  /** Why some or all links are not drawn, or null. */
  note: string | null
}

const NO_ITEMS: ModelOverlayData = { items: new Map(), note: null }

/**
 * The design links of `set` on the pages of tab `documentId`: those whose page the tab's `store`
 * holds on the link's document; without a store, those naming `documentId`.
 */
export function modelLinksOn(
  set: Pick<ProjectDocument, 'sheetLinks'> | null,
  documentId: string | null,
  store?: Pick<SheetStore, 'refOf' | 'indexKeyOf'> | null,
) {
  return designSheetLinks(set?.sheetLinks).filter((link) =>
    store
      ? pageDocumentOf(store, link.pdf.pageId) === link.pdf.documentId
      : link.pdf.documentId === documentId,
  )
}

/**
 * The model on the pages of PDF `documentId` (its `store`'s pages) from the sheet links of `set`
 * (the drawing index's set, `useDrawingIndex`), read while `enabled`; `changes` re-reads when the
 * library changes.
 */
export function useModelOverlay(host: {
  enabled: boolean
  documentId: string | null
  /** The tab's store (its pages' real documents); absent: `documentId` names them. */
  store?: Pick<SheetStore, 'refOf' | 'indexKeyOf'> | null
  set: ProjectDocument | null
  library: { subscribe(listener: () => void): () => void }
}): ModelOverlayData {
  const { enabled, documentId, set, library } = host
  const store = host.store ?? null
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!enabled) return
    return library.subscribe(() => setTick((n) => n + 1))
  }, [enabled, library])
  const links = useMemo(
    () => (documentId ? modelLinksOn(set, documentId, store) : []),
    [set, documentId, store],
  )
  const [data, setData] = useState<ModelOverlayData>(NO_ITEMS)
  useEffect(() => {
    if (!enabled || !documentId) {
      setData(NO_ITEMS)
      return
    }
    if (!links.length) {
      setData({
        items: new Map(),
        note: set ? 'No page of this PDF is registered to a design level.' : null,
      })
      return
    }
    const source = agentDesignSource()
    if (!source?.planCut) {
      setData({ items: new Map(), note: NO_DESIGN_SOURCE })
      return
    }
    let current = true
    void Promise.all(
      links.map(async (link) => {
        const cut = await source.planCut!(null, {
          documentId: link.design.documentId,
          level: link.design.levelId,
        }).catch((error: unknown) => ({
          refusal: error instanceof Error ? error.message : String(error),
        }))
        return { link, cut }
      }),
    ).then((read) => {
      if (!current) return
      const items = new Map<string, ModelOverlayItem[]>()
      const refused: string[] = []
      for (const { link, cut } of read) {
        if ('refusal' in cut) {
          refused.push(cut.refusal)
          continue
        }
        const list = items.get(link.pdf.pageId) ?? []
        list.push(...modelOverlayItems(link, cut))
        items.set(link.pdf.pageId, list)
      }
      setData({ items, note: refused.length ? [...new Set(refused)].join(' ') : null })
    })
    return () => {
      current = false
    }
  }, [enabled, documentId, links, set, tick])
  return data
}

function ModelPageLayer({ slot, items }: { slot: PageSlot; items: readonly ModelOverlayItem[] }) {
  const matrix = useMemo(
    () => new Matrix4().fromArray(affineMatrixElements(pageToStackAffine(slot), LAYER_Z)),
    [slot],
  )
  const appearance = usePageAppearance(slot.pageId)
  const batches = useMemo(
    () => buildPageBatches(displayBatchItems(modelOverlayBatchItems(items), appearance)),
    [items, appearance],
  )
  return (
    <group matrix={matrix} matrixAutoUpdate={false} name={`pdf-model-overlay:${slot.pageId}`}>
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

/** The model on a pane's pages, inside the page view's tool overlay slot. */
export function ModelSheetOverlay(props: {
  items: ReadonlyMap<string, readonly ModelOverlayItem[]>
}) {
  const scene = usePdfPageScene()
  return (
    <>
      {scene.stack.slots.map((slot) => {
        const items = props.items.get(slot.pageId)
        return items?.length ? <ModelPageLayer key={slot.pageId} slot={slot} items={items} /> : null
      })}
    </>
  )
}
