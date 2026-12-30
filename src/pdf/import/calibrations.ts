/**
 * Calibrations from the file (owner answer 6; brief decision 6), per page:
 *
 * 1. Each `/VP` viewport with a scale becomes a scale region (its `/BBox`); one that covers the
 *    page (`PAGE_VIEWPORT_COVER`) is a page scale instead.
 * 2. The scale most of the page's remaining measurements use becomes the page scale (when the page
 *    has none yet). Scales are told apart by their ratio: a calibration of a measurement's ratio
 *    gives its value, whatever its display format (that of the first measurement of the ratio).
 * 3. Every other scale becomes a region around its measurements when that box overlaps no other
 *    region and no measurement of another scale.
 * 4. Any measurement the result does not give its own scale (`scaleAt` at its first point) keeps
 *    the scale from the file as `ownScale` until recalibrated.
 *
 * Existing calibrations of the page (a document calibrated before PDF-4) are kept: no second page
 * scale is added, and new regions never overlap existing ones.
 */
import type { Point2 } from '../../geometry/vec2'
import type { PdfRawNumberFormat } from '../../integrations/pdf/annotations'
import type { PdfPageFrame } from '../../integrations/pdf/page-geometry'
import { userSpaceToPageMm } from '../../integrations/pdf/page-geometry'
import type { PdfSourceViewport } from '../../integrations/pdf/viewports'
import type { PdfCalibration, PdfMeasureFormat, PdfOwnScale } from '../model/calibration'
import type { PdfMeasurementMarkup } from '../model/markup'
import { measurementExtentPoints, type PdfMeasurementGeometryOf } from '../model/measurement'
import { pointInPolygon, polygonsOverlap } from '../model/polygon'
import { regionOutlineRefusal } from '../measure/regions'
import { measureLengthFormat, pdfScaleLabel } from '../measure/format'
import { measurementFirstPoint } from '../measure/scale'
import { unitFamily } from '../../units/length'
import { type ImportedScale, measureFamily, ratioFromText, sameRatio } from './measure-format'
import { defaultMeasureFormat } from '../model/factory'

/** A viewport covering at least this share of the page's area is a page scale, not a region. */
export const PAGE_VIEWPORT_COVER = 0.95

/** Margin around a scale's measurements when it becomes a region, page mm. */
export const IMPORTED_REGION_MARGIN_MM = 2

/** One imported measurement of the page, for the calibration step. */
export interface PageMeasurement {
  kind: PdfMeasurementGeometryOf['kind']
  geometry: PdfMeasurementGeometryOf['geometry']
  scale: ImportedScale | null
}

export interface PageCalibrationInput {
  pageId: string
  frame: PdfPageFrame
  widthMm: number
  heightMm: number
  viewports: readonly PdfSourceViewport[]
  /** The page's calibrations already in the document. */
  existing: readonly PdfCalibration[]
  measurements: readonly PageMeasurement[]
  newId: () => string
}

export interface PageCalibrationResult {
  /** The new calibrations of the page (page scale first, then regions). */
  calibrations: PdfCalibration[]
  /** Per measurement (same order as the input): its own scale, or null when a calibration has it. */
  ownScales: (PdfOwnScale | null)[]
}

interface Box {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

const boxOutline = (b: Box): Point2[] => [
  { x: b.minX, y: b.minY },
  { x: b.maxX, y: b.minY },
  { x: b.maxX, y: b.maxY },
  { x: b.minX, y: b.maxY },
]

function boxOfPoints(points: readonly Point2[]): Box {
  return {
    minX: Math.min(...points.map((p) => p.x)),
    minY: Math.min(...points.map((p) => p.y)),
    maxX: Math.max(...points.map((p) => p.x)),
    maxY: Math.max(...points.map((p) => p.y)),
  }
}

const boxesOverlap = (a: Box, b: Box) =>
  a.minX <= b.maxX && b.minX <= a.maxX && a.minY <= b.maxY && b.minY <= a.maxY

/** The format of a viewport's scale: a measurement's of the same ratio, else the unit's family default. */
function viewportFormat(
  viewport: PdfSourceViewport,
  ratio: number,
  measurements: readonly PageMeasurement[],
): PdfMeasureFormat {
  const same = measurements.find((m) => m.scale && sameRatio(m.scale.ratio, ratio))
  if (same?.scale) return structuredClone(same.scale.format)
  const imperial = measureFamily([{ unit: viewport.unit } as PdfRawNumberFormat]) === 'imperial'
  return defaultMeasureFormat(imperial ? 'imperial' : 'metric')
}

/** A region's name from its scale (`1/8″ = 1′-0″`). */
const scaleRegionName = (scale: ImportedScale): string =>
  pdfScaleLabel(scale.ratio, unitFamily(measureLengthFormat(scale.format).displayUnits))

/** A name not yet used on the page (case-insensitive): `base`, else `base 2`, … */
function uniqueName(base: string, used: Set<string>): string {
  const trimmed = base.trim() || 'Region'
  let name = trimmed
  for (let n = 2; used.has(name.toLowerCase()); n++) name = `${trimmed} ${n}`
  used.add(name.toLowerCase())
  return name
}

/** The calibrations and own scales of one page's imported measurements. */
export function pageCalibrations(input: PageCalibrationInput): PageCalibrationResult {
  const { pageId, newId, measurements } = input
  const all: PdfCalibration[] = [...input.existing]
  const added: PdfCalibration[] = []
  const usedNames = new Set(
    input.existing.flatMap((c) => (c.region ? [c.region.name.trim().toLowerCase()] : [])),
  )
  const hasPageScale = () => all.some((c) => c.pageId === pageId && !c.region)
  const regions = () => all.filter((c) => c.pageId === pageId && c.region)
  const add = (calibration: PdfCalibration) => {
    all.push(calibration)
    added.push(calibration)
  }
  const canPlace = (outline: Point2[]) =>
    regionOutlineRefusal(outline) === null &&
    !regions().some((c) => polygonsOverlap(c.region!.outline, outline))

  // 1. Viewports.
  const pageArea = input.widthMm * input.heightMm
  for (const [index, viewport] of input.viewports.entries()) {
    const ratio = viewport.ratio ?? ratioFromText(viewport.ratioText)
    if (ratio === null || !viewport.bbox) continue
    const [x0, y0, x1, y1] = viewport.bbox
    const a = userSpaceToPageMm(input.frame, { x: x0, y: y0 })
    const b = userSpaceToPageMm(input.frame, { x: x1, y: y1 })
    const box = boxOfPoints([a, b])
    const format = viewportFormat(viewport, ratio, measurements)
    const source = { kind: 'file' as const, text: viewport.ratioText ?? '' }
    const covers = ((box.maxX - box.minX) * (box.maxY - box.minY)) / pageArea >= PAGE_VIEWPORT_COVER
    if (covers) {
      if (!hasPageScale()) add({ id: newId(), pageId, region: null, ratio, source, format })
      continue
    }
    const outline = boxOutline(box)
    if (!canPlace(outline)) continue
    const name = uniqueName(viewport.name ?? `Viewport ${index + 1}`, usedNames)
    add({ id: newId(), pageId, region: { name, outline }, ratio, source, format })
  }

  // Each measurement's place: its first point and its extent's box.
  const placed = measurements.map((m) => {
    const markup = { kind: m.kind, geometry: m.geometry } as PdfMeasurementMarkup
    return {
      measurement: m,
      first: measurementFirstPoint(markup),
      box: boxOfPoints(
        measurementExtentPoints({ kind: m.kind, geometry: m.geometry } as PdfMeasurementGeometryOf),
      ),
    }
  })
  const resolve = (point: Point2): PdfCalibration | null => {
    let pageScale: PdfCalibration | null = null
    for (const c of all) {
      if (c.pageId !== pageId) continue
      if (!c.region) pageScale ??= c
      else if (pointInPolygon(point, c.region.outline) !== 'outside') return c
    }
    return pageScale
  }
  // A calibration of the same ratio gives the file's values: its format (units, precision) may
  // differ from the file's, as an existing calibration of the user's does.
  const matches = (calibration: PdfCalibration | null, scale: ImportedScale) =>
    !!calibration && sameRatio(calibration.ratio, scale.ratio)
  const ratioKey = (scale: ImportedScale) => scale.ratio.toPrecision(6)

  // 2. The page scale: the scale most measurements not yet resolved use.
  const groups = new Map<string, { scale: ImportedScale; items: typeof placed }>()
  for (const item of placed) {
    const { scale } = item.measurement
    if (!scale || matches(resolve(item.first), scale)) continue
    const group = groups.get(ratioKey(scale)) ?? { scale, items: [] }
    group.items.push(item)
    groups.set(ratioKey(scale), group)
  }
  const ordered = [...groups.values()].sort((a, b) => b.items.length - a.items.length)
  if (!hasPageScale() && ordered.length) {
    const { scale } = ordered.shift()!
    add({
      id: newId(),
      pageId,
      region: null,
      ratio: scale.ratio,
      source: structuredClone(scale.source),
      format: structuredClone(scale.format),
    })
  }

  // 3. Every other scale: a region around its measurements, when nothing else is in the way.
  for (const group of ordered) {
    const box = boxOfPoints(
      group.items.flatMap((i) => [
        { x: i.box.minX, y: i.box.minY },
        { x: i.box.maxX, y: i.box.maxY },
      ]),
    )
    const grown = {
      minX: box.minX - IMPORTED_REGION_MARGIN_MM,
      minY: box.minY - IMPORTED_REGION_MARGIN_MM,
      maxX: box.maxX + IMPORTED_REGION_MARGIN_MM,
      maxY: box.maxY + IMPORTED_REGION_MARGIN_MM,
    }
    const blocked = placed.some(
      (other) =>
        (!other.measurement.scale || ratioKey(other.measurement.scale) !== ratioKey(group.scale)) &&
        boxesOverlap(other.box, grown),
    )
    const outline = boxOutline(grown)
    if (blocked || !canPlace(outline)) continue
    add({
      id: newId(),
      pageId,
      region: {
        name: uniqueName(scaleRegionName(group.scale), usedNames),
        outline,
      },
      ratio: group.scale.ratio,
      source: structuredClone(group.scale.source),
      format: structuredClone(group.scale.format),
    })
  }

  // 4. Own scales where the calibrations do not give the file's scale.
  const ownScales = placed.map(({ measurement, first }) => {
    const { scale } = measurement
    if (!scale || matches(resolve(first), scale)) return null
    return {
      ratio: scale.ratio,
      source: structuredClone(scale.source),
      format: structuredClone(scale.format),
    }
  })
  return { calibrations: added, ownScales }
}
