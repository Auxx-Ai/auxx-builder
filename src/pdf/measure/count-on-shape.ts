/**
 * Count points off what they count (improvement log IL-76): one rule shared by the Drawing index
 * check `count-off-shape` (`../drawing-index/elements.ts`, over the shapes pass) and the Markups
 * List's flag (over the tab's linework, `countPointsOffShapeIn`). A point is off its shape when no
 * filled shape lies under it or within `COUNT_ON_SHAPE_MM`; a count is checked only when some of
 * its points sit on shapes, so a count of things that are no filled shapes (doors, fixtures drawn
 * as outlines) is never flagged.
 *
 * Pure. Coordinates in page mm.
 */
import { PDF_SIZED_COUNT } from '../../config/pdf-policy'
import type { Point2 } from '../../geometry/vec2'
import type { PdfDocument } from '../model/document'
import type { DetectLineworkIndex } from './detect-footprint'
import { onFilledShape } from './detect-fill'
import { scaleAt } from './scale'

/** A count markup point this close to a shape counts as on it, paper mm. */
export const COUNT_ON_SHAPE_MM = 1.5

/**
 * Without a scale, a filled shape with a side above this (paper mm) is no counted object (the
 * Drawing index's `TAG_SEARCH.maxSideMm`); with one, `PDF_SIZED_COUNT.maxSizeMm` at the scale.
 */
export const COUNT_SHAPE_MAX_PAPER_MM = 40

/**
 * The indexes of `points` off any shape (`onShape` false) when at least one point is on one; none
 * when no point is (see the module comment).
 */
export function countPointsOffShape(
  points: readonly Point2[],
  onShape: (point: Point2) => boolean,
): number[] {
  const on = points.map(onShape)
  if (!on.some(Boolean)) return []
  return on.flatMap((value, index) => (value ? [] : [index]))
}

/**
 * The count points of `document` off their shapes, by markup id, on the pages whose linework
 * `lineworkFor` gives (pages not read yet are not checked): the filled shapes of the snapping
 * linework (`../measure/detect-fill`).
 */
export function countPointsOffShapeIn(
  document: PdfDocument,
  lineworkFor: (pageId: string) => DetectLineworkIndex | null,
): Map<string, number[]> {
  const out = new Map<string, number[]>()
  for (const markup of document.records.markups) {
    if (markup.kind !== 'measure-count' || markup.geometry.points.length < 2) continue
    const index = lineworkFor(markup.pageId)
    if (!index) continue
    const off = countPointsOffShape(markup.geometry.points, (point) => {
      const scale = scaleAt(document, markup.pageId, point)
      const maxSizeMm =
        scale && scale.ratio > 0
          ? PDF_SIZED_COUNT.maxSizeMm / scale.ratio
          : COUNT_SHAPE_MAX_PAPER_MM
      return onFilledShape(index, point, COUNT_ON_SHAPE_MM, maxSizeMm)
    })
    if (off.length) out.set(markup.id, off)
  }
  return out
}
