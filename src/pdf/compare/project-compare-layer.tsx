/**
 * Compare's regions drawn as clouds on a project tab's pages: a view layer, not markups (SH6), in
 * Compare's cloud look (`compareCloudMarkups`: the region's box grown by the cloud margin, colored
 * by what changed, the cloud's arcs), over the markups, in the page view's tool overlay slot as the
 * model on the sheet is (`../project/model-overlay.tsx`). Never printed, not pickable. What is
 * drawn is `projectCompareLayer`'s (`./project-compare.ts`): any `regions per page id` can be
 * handed in.
 *
 * A hidden element over the canvas (`data-testid="project-compare-clouds"`) carries the pages and
 * the count drawn, for tests and the agent's eyes.
 */
import { useMemo } from 'react'
import { Matrix4 } from 'three'
import type { Point2 } from '../../geometry/vec2'
import { usePdfPageScene } from '../interaction/page-scene-context'
import { cloudArcs, cloudRing } from '../markups/geometry/cloud'
import { applySimilarity } from '../model/page-alignment'
import { type BatchItem, buildPageBatches, collectBatchItem } from '../markups/render/batch-model'
import { PageBatchMesh } from '../markups/render/batch-meshes'
import { usePageAppearance } from '../appearance/page-appearance-context'
import { displayBatchItems } from '../markups/render/display-items'
import { MARKUP_LAYER_RENDER_ORDER, MARKUP_LAYER_Z } from '../markups/render/markup-layer'
import { affineMatrixElements, pageToStackAffine } from '../markups/render/page-transform'
import type { PageSlot } from '../view/page-layout'
import { useDomOverlay } from '../../scene/use-dom-overlay'
import { compareCloudMarkups, type CompareCloudStyle } from './clouds'
import type { CompareLayerRegion, CompareLayerRegions } from './project-compare'

/** The layer's look beyond Compare's clouds. */
export const PROJECT_COMPARE_LAYER_LOOK = Object.freeze({
  opacity: 0.9,
  /** Drawn at least this wide on screen, CSS px. */
  minPx: 1.25,
})

/** Over the markups, under the live overlay drawn over them and the model on the sheet. */
const LAYER_Z = MARKUP_LAYER_Z + 0.53
const RENDER_ORDER = MARKUP_LAYER_RENDER_ORDER + 5_300

/** One cloud of the layer: its outline (page mm) and color. */
export interface CompareLayerCloud {
  key: string
  ring: Point2[]
  color: string
  lineWidthMm: number
}

/**
 * The clouds of a page's regions, as Compare draws its cloud markups; an overlaid revision's
 * through the overlay's transform, in its tint.
 */
export function compareLayerClouds(
  regions: readonly CompareLayerRegion[],
  style?: Partial<CompareCloudStyle>,
): CompareLayerCloud[] {
  const markups = compareCloudMarkups({
    runId: 'project-compare-layer',
    pageId: 'layer',
    side: 'newer',
    regions: regions.map((region) => ({
      change: region.change,
      newerMm: region.boxMm,
      olderMm: region.boxMm,
      addedPx: 0,
      removedPx: 0,
    })),
    author: '',
    now: '',
    newId: () => '',
    ...(style ? { style } : {}),
  })
  return markups.flatMap((markup, index) => {
    if (markup.kind !== 'cloud') return []
    const overlay = regions[index].overlay
    const ring = cloudRing(cloudArcs(markup.geometry.points, markup.geometry.arcLengthMm, true))
    return [
      {
        key: regions[index].key,
        ring: overlay ? ring.map((point) => applySimilarity(overlay.transform, point)) : ring,
        color: overlay?.color ?? markup.style.strokeColor ?? '#ff0000',
        lineWidthMm: markup.style.lineWidthMm,
      },
    ]
  })
}

function cloudItems(regions: readonly CompareLayerRegion[]): BatchItem[] {
  return compareLayerClouds(regions).map((cloud) =>
    collectBatchItem(`compare-layer:${cloud.key}`, (out) => {
      out.line(cloud.ring, true, {
        widthMm: cloud.lineWidthMm,
        color: cloud.color,
        opacity: PROJECT_COMPARE_LAYER_LOOK.opacity,
        minPx: PROJECT_COMPARE_LAYER_LOOK.minPx,
      })
    }),
  )
}

function PageClouds({ slot, regions }: { slot: PageSlot; regions: readonly CompareLayerRegion[] }) {
  const matrix = useMemo(
    () => new Matrix4().fromArray(affineMatrixElements(pageToStackAffine(slot), LAYER_Z)),
    [slot],
  )
  const appearance = usePageAppearance(slot.pageId)
  const batches = useMemo(
    () => buildPageBatches(displayBatchItems(cloudItems(regions), appearance)),
    [regions, appearance],
  )
  return (
    <group matrix={matrix} matrixAutoUpdate={false} name={`pdf-compare-layer:${slot.pageId}`}>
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

export interface ProjectCompareLayerProps {
  /** By page id of the pane's document: the regions to draw. */
  regions: CompareLayerRegions
  /** The hidden marker's test id (default `project-compare-clouds`; Versions, the stack differ). */
  testId?: string
}

/** The clouds on a pane's pages, inside the page view's tool overlay slot. */
export function ProjectCompareLayer({
  regions,
  testId = 'project-compare-clouds',
}: ProjectCompareLayerProps) {
  const scene = usePdfPageScene()
  const drawn = scene.stack.slots.filter((slot) => regions.get(slot.pageId)?.length)
  const count = drawn.reduce((sum, slot) => sum + (regions.get(slot.pageId)?.length ?? 0), 0)
  useDomOverlay(
    scene.canvas.parentElement,
    <span
      hidden
      data-testid={testId}
      data-compare-cloud-pages={drawn.map((slot) => slot.pageId).join(' ')}
      data-compare-cloud-count={count}
    />,
  )
  return (
    <>
      {drawn.map((slot) => (
        <PageClouds key={slot.pageId} slot={slot} regions={regions.get(slot.pageId)!} />
      ))}
    </>
  )
}
