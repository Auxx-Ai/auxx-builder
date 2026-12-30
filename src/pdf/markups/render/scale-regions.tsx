/**
 * Scale regions on a page: a thin dashed outline with the region's name and scale at its upper
 * left, drawn on the markup batches (`batch-model.ts`) in page mm over the markups. Never printed
 * and not markups: the export and the Markups List do not read this layer.
 *
 * Shown while `visible` (a measure tool runs, or View › Show › Scale regions) and always for the
 * selected region, which gets a grip on each vertex (dragged by the app with `movedRegionVertex`
 * and committed with `setScaleRegionOutlineMutation`). WIRING for `P3-o`: mount beside
 * `MarkupLayer` in the page view, once per shown page; pick with `pickScaleRegion` and
 * `regionVertexAt` (`src/pdf/measure/regions.ts`) after the markups (the Measure pick group).
 */
import { useMemo } from 'react'
import { Matrix4 } from 'three'
import { layoutText } from '../../../geometry/text-layout'
import type { Point2 } from '../../../geometry/vec2'
import { unitFamily } from '../../../units/length'
import { measureLengthFormat, pdfScaleLabel } from '../../measure/format'
import {
  isScaleRegion,
  type PdfScaleRegionCalibration,
  regionLabelAnchor,
  SCALE_REGION_LOOK,
} from '../../measure/regions'
import type { PdfCalibration } from '../../model/calibration'
import type { PageSlot } from '../../view/page-layout'
import {
  type BatchItem,
  type BatchItemWriter,
  buildPageBatches,
  collectBatchItem,
} from './batch-model'
import { PageBatchMesh } from './batch-meshes'
import { usePageAppearance } from '../../appearance/page-appearance-context'
import { displayBatchItems } from './display-items'
import { MARKUP_LAYER_RENDER_ORDER, MARKUP_LAYER_Z } from './markup-layer'
import { affineMatrixElements, pageToStackAffine } from './page-transform'

/** Above the markups and their halos. */
export const SCALE_REGION_LAYER_Z = MARKUP_LAYER_Z + 0.5
export const SCALE_REGION_RENDER_ORDER = MARKUP_LAYER_RENDER_ORDER + 5_000

export interface ScaleRegionLayerProps {
  slot: PageSlot
  /** The document's calibrations; page scales and other pages' regions are ignored. */
  calibrations: readonly PdfCalibration[]
  /** Show every region of the page (a measure tool runs, or View › Show › Scale regions). */
  visible: boolean
  /** The selected region: always shown, with vertex grips. */
  selectedId?: string | null
  /** The hovered region: drawn solid. */
  hoveredId?: string | null
  /** Page mm per CSS pixel at the current zoom (grip size). */
  mmPerPixel: number
  /** The pane's selection color for the grips. */
  selectionColor?: string
}

/** The text at a region's upper left: its name and scale ("Detail 5 · 1″ = 1′-0″"). */
export function scaleRegionLabel(region: PdfScaleRegionCalibration): string {
  const family = unitFamily(measureLengthFormat(region.format).displayUnits)
  return `${region.region.name} · ${pdfScaleLabel(region.ratio, family)}`
}

/** The regions of the page the layer shows, in record order. */
export function shownScaleRegions(
  calibrations: readonly PdfCalibration[],
  pageId: string,
  visible: boolean,
  selectedId: string | null = null,
): PdfScaleRegionCalibration[] {
  return calibrations.filter(
    (item): item is PdfScaleRegionCalibration =>
      item.pageId === pageId && isScaleRegion(item) && (visible || item.id === selectedId),
  )
}

const gripRing = (at: Point2, half: number): Point2[] => [
  { x: at.x - half, y: at.y - half },
  { x: at.x + half, y: at.y - half },
  { x: at.x + half, y: at.y + half },
  { x: at.x - half, y: at.y + half },
]

/** Writes one region: outline, label, and grips when selected. */
export function drawScaleRegion(
  region: PdfScaleRegionCalibration,
  out: BatchItemWriter,
  options: { selected: boolean; hovered: boolean; mmPerPixel: number; gripColor: string },
): void {
  const look = SCALE_REGION_LOOK
  const outline = region.region.outline
  out.line(outline, true, {
    widthMm: look.lineWidthMm,
    color: look.color,
    opacity: look.opacity,
    minPx: look.minPx,
    dash: options.hovered || options.selected ? null : look.dashMm,
  })
  out.outline(outline, true, look.lineWidthMm)
  const anchor = regionLabelAnchor(outline)
  out.text({
    layout: layoutText({
      text: scaleRegionLabel(region),
      heightMm: look.labelHeightMm,
      weight: 'regular',
      italic: false,
      align: 'left',
      anchor: 'top',
    }),
    at: { x: anchor.x + look.labelInsetMm, y: anchor.y - look.labelInsetMm },
    rotationRad: 0,
    color: look.color,
    opacity: look.opacity,
  })
  if (!options.selected) return
  const half = look.gripHalfPx * options.mmPerPixel
  const rings = outline.map((vertex) => gripRing(vertex, half))
  out.fill(rings, { color: '#ffffff', opacity: 1 })
  for (const ring of rings)
    out.line(ring, true, {
      widthMm: options.mmPerPixel,
      color: options.gripColor,
      opacity: 1,
      minPx: 1,
    })
}

/** The batch items of the shown regions (one per region). */
export function scaleRegionItems(
  regions: readonly PdfScaleRegionCalibration[],
  options: {
    selectedId: string | null
    hoveredId: string | null
    mmPerPixel: number
    gripColor: string
  },
): BatchItem[] {
  return regions.map((region) =>
    collectBatchItem(region.id, (out) =>
      drawScaleRegion(region, out, {
        selected: region.id === options.selectedId,
        hovered: region.id === options.hoveredId,
        mmPerPixel: region.id === options.selectedId ? options.mmPerPixel : 0,
        gripColor: options.gripColor,
      }),
    ),
  )
}

export function ScaleRegionLayer({
  slot,
  calibrations,
  visible,
  selectedId = null,
  hoveredId = null,
  mmPerPixel,
  selectionColor = SCALE_REGION_LOOK.color,
}: ScaleRegionLayerProps) {
  const matrix = useMemo(
    () =>
      new Matrix4().fromArray(affineMatrixElements(pageToStackAffine(slot), SCALE_REGION_LAYER_Z)),
    [slot],
  )
  const regions = useMemo(
    () => shownScaleRegions(calibrations, slot.pageId, visible, selectedId),
    [calibrations, slot.pageId, visible, selectedId],
  )
  // Only the selected region's grips follow the zoom: other regions are not rebuilt on zoom.
  const gripZoom = selectedId && regions.some((r) => r.id === selectedId) ? mmPerPixel : 0
  const appearance = usePageAppearance(slot.pageId)
  const batches = useMemo(
    () =>
      buildPageBatches(
        displayBatchItems(
          scaleRegionItems(regions, {
            selectedId,
            hoveredId,
            mmPerPixel: gripZoom,
            gripColor: selectionColor,
          }),
          appearance,
        ),
      ),
    [regions, selectedId, hoveredId, gripZoom, selectionColor, appearance],
  )
  if (!regions.length) return null
  return (
    <group matrix={matrix} matrixAutoUpdate={false} name={`pdf-scale-regions:${slot.pageId}`}>
      {batches.batches.map((batch) => (
        <PageBatchMesh
          key={`${batch.level}|${batch.key}`}
          batch={batch}
          renderOrder={SCALE_REGION_RENDER_ORDER + batch.order}
        />
      ))}
    </group>
  )
}
