/**
 * Scale regions as pure functions: the regions of a page, outline and overlap refusals, the next
 * "Region N" name, picking an outline and moving one of its vertices. Page mm. Regions on one page
 * never overlap: an outline that would is refused with `SCALE_REGIONS_OVERLAP_MESSAGE` and nothing
 * is added or changed.
 */
import { type Point2, pointRingDistance } from '../../geometry/vec2'
import type { PdfCalibration } from '../model/calibration'
import type { PdfDocument } from '../model/document'
import { calibrationsOnPage } from './calibrations-on-page'
import { SCALE_REGIONS_OVERLAP_MESSAGE } from '../model/measure-validation'
import { isSimplePolygon, POLYGON_EPSILON_MM, polygonsOverlap, signedArea2 } from '../model/polygon'

export { SCALE_REGIONS_OVERLAP_MESSAGE }

/**
 * How scale regions are drawn (presentation only, never printed): a thin dashed outline with the
 * name and scale at the upper left, and the same look for the tools' rubber band.
 */
export const SCALE_REGION_LOOK = Object.freeze({
  /** `#rrggbb`. */
  color: '#1f6feb',
  opacity: 0.9,
  /** Outline width on the page, mm; drawn at least `minPx` wide. */
  lineWidthMm: 0.25,
  minPx: 1,
  /** Dash `[on, off]`, page mm. */
  dashMm: Object.freeze([3, 1.5] as const),
  /** Label text height, paper mm. */
  labelHeightMm: 2.5,
  /** Label inset from the upper-left corner, paper mm. */
  labelInsetMm: 1,
  /** Vertex grip half size of a selected region, CSS px. */
  gripHalfPx: 4,
  /** Pick distance of an outline or a vertex, CSS px. */
  pickPx: 6,
})

/** A scale region: a calibration with a region. */
export type PdfScaleRegionCalibration = PdfCalibration & {
  region: NonNullable<PdfCalibration['region']>
}

export const isScaleRegion = (
  calibration: PdfCalibration,
): calibration is PdfScaleRegionCalibration => calibration.region !== null

export const REGION_TOO_FEW_POINTS_MESSAGE = 'A scale region needs at least three points.'
export const REGION_NOT_SIMPLE_MESSAGE = 'A scale region’s outline cannot cross itself.'
export const REGION_NO_AREA_MESSAGE = 'A scale region needs an area.'

/** The page scale of a page, or null. */
export function pageScaleOf(document: PdfDocument, pageId: string): PdfCalibration | null {
  return (
    calibrationsOnPage(document.records.calibrations, pageId).find((item) => !item.region) ?? null
  )
}

/** The scale regions of a page, in record order. */
export function pageRegions(document: PdfDocument, pageId: string): PdfScaleRegionCalibration[] {
  return calibrationsOnPage(document.records.calibrations, pageId).filter(
    (item): item is PdfScaleRegionCalibration => isScaleRegion(item),
  )
}

const collinear = (points: readonly Point2[]): boolean => {
  const [o, p] = points
  const span = Math.hypot(p.x - o.x, p.y - o.y) || 1
  return points.every(
    (q) =>
      Math.abs((p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x)) / span <= POLYGON_EPSILON_MM,
  )
}

/** Why `outline` cannot be a region's outline (too few points, crossing, no area), or null. */
export function regionOutlineRefusal(outline: readonly Point2[]): string | null {
  if (outline.length < 3) return REGION_TOO_FEW_POINTS_MESSAGE
  const area = Math.abs(signedArea2(outline)) / 2
  if (area > POLYGON_EPSILON_MM && !isSimplePolygon(outline)) return REGION_NOT_SIMPLE_MESSAGE
  if (!(area > POLYGON_EPSILON_MM)) {
    // A figure eight's lobes cancel: it crosses itself rather than lying on one line.
    return collinear(outline) ? REGION_NO_AREA_MESSAGE : REGION_NOT_SIMPLE_MESSAGE
  }
  return null
}

/** The regions of the page whose interior overlaps `outline` (`exceptId` aside). */
export function overlappingRegions(
  document: PdfDocument,
  pageId: string,
  outline: readonly Point2[],
  exceptId?: string,
): PdfScaleRegionCalibration[] {
  return pageRegions(document, pageId).filter(
    (region) => region.id !== exceptId && polygonsOverlap(region.region.outline, outline),
  )
}

/**
 * Why `outline` cannot be a region on the page: an outline refusal, else the overlap message when
 * it overlaps another region of the page (`exceptId`: the region being edited), else null.
 */
export function regionPlacementRefusal(
  document: PdfDocument,
  pageId: string,
  outline: readonly Point2[],
  exceptId?: string,
): string | null {
  const refusal = regionOutlineRefusal(outline)
  if (refusal) return refusal
  return overlappingRegions(document, pageId, outline, exceptId).length
    ? SCALE_REGIONS_OVERLAP_MESSAGE
    : null
}

/** Whether any two regions of one page overlap (validation refuses such a document). */
export function pageRegionsOverlap(document: PdfDocument, pageId: string): boolean {
  const regions = pageRegions(document, pageId)
  for (let i = 0; i < regions.length; i++)
    for (let j = i + 1; j < regions.length; j++)
      if (polygonsOverlap(regions[i].region.outline, regions[j].region.outline)) return true
  return false
}

/** The axis-aligned rectangle with opposite corners `a` and `b`, counterclockwise from min x, y. */
export function rectangleOutline(a: Point2, b: Point2): Point2[] {
  const minX = Math.min(a.x, b.x)
  const maxX = Math.max(a.x, b.x)
  const minY = Math.min(a.y, b.y)
  const maxY = Math.max(a.y, b.y)
  return [
    { x: minX, y: minY },
    { x: maxX, y: minY },
    { x: maxX, y: maxY },
    { x: minX, y: maxY },
  ]
}

/** Whether `name` is taken by a region of the page (trimmed, case-insensitive; `exceptId` aside). */
export function regionNameTaken(
  document: PdfDocument,
  pageId: string,
  name: string,
  exceptId?: string,
): boolean {
  const wanted = name.trim().toLowerCase()
  return pageRegions(document, pageId).some(
    (region) => region.id !== exceptId && region.region.name.trim().toLowerCase() === wanted,
  )
}

/** The name of a new region: "Region N" with the smallest N from 1 not taken on the page. */
export function nextScaleRegionName(document: PdfDocument, pageId: string): string {
  for (let n = 1; ; n++) {
    const name = `Region ${n}`
    if (!regionNameTaken(document, pageId, name)) return name
  }
}

/** The bounding box of an outline. */
export function outlineBounds(outline: readonly Point2[]): {
  minX: number
  minY: number
  maxX: number
  maxY: number
} {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of outline) {
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  return { minX, minY, maxX, maxY }
}

/** Where a region's name and scale stand: the upper left of its bounds (page y points up). */
export function regionLabelAnchor(outline: readonly Point2[]): Point2 {
  const bounds = outlineBounds(outline)
  return { x: bounds.minX, y: bounds.maxY }
}

/**
 * The region of the page whose outline passes nearest `point` within `toleranceMm`, or null. Only
 * the outline picks (as a filled region's edge in a plan): the inside belongs to the measurements
 * and markups drawn on it, which win the pick (the Measure pick group).
 */
export function pickScaleRegion(
  document: PdfDocument,
  pageId: string,
  point: Point2,
  toleranceMm: number,
): PdfScaleRegionCalibration | null {
  let best: PdfScaleRegionCalibration | null = null
  let bestDistance = toleranceMm
  for (const region of pageRegions(document, pageId)) {
    const distance = pointRingDistance(point, region.region.outline)
    if (distance <= bestDistance) {
      best = region
      bestDistance = distance
    }
  }
  return best
}

/** The vertex grip of an outline nearest `point` within `toleranceMm`: its index, or -1. */
export function regionVertexAt(
  outline: readonly Point2[],
  point: Point2,
  toleranceMm: number,
): number {
  let best = -1
  let bestDistance = toleranceMm
  outline.forEach((vertex, index) => {
    const distance = Math.hypot(vertex.x - point.x, vertex.y - point.y)
    if (distance <= bestDistance) {
      best = index
      bestDistance = distance
    }
  })
  return best
}

/** `outline` with vertex `index` moved to `to` (a vertex grip drag). */
export function movedRegionVertex(outline: readonly Point2[], index: number, to: Point2): Point2[] {
  return outline.map((p, i) => (i === index ? { x: to.x, y: to.y } : { x: p.x, y: p.y }))
}
