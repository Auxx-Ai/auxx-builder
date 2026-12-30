/**
 * The marker of a Linear's segment that holds values of its own (package 5): the count item's disc
 * (`writeCountItemMarker`, the same size for the Linear's count size and the same light rim) at the
 * segment's midpoint along its path, an arc's included. Drawn on screen only while the Linear is
 * selected (`edge-picking.tsx`).
 */
import type { Point2 } from '../../../geometry/vec2'
import type { PdfMarkup } from '../../model/markup'
import { edgeSegmentPoints } from '../geometry/edge-hits'
import type { BatchItemWriter, BatchPaint } from './batch-model'
import { MEASURE_DRAWING, writeCountItemMarker } from './measurements'

/** One segment's marker (page mm). */
export interface SegmentValueMarker {
  /** The segment, by the index of the vertex it starts from. */
  index: number
  center: Point2
  radiusMm: number
}

/** The point halfway along `points` (a polyline); null for none. */
export function polylineMidpoint(points: readonly Point2[]): Point2 | null {
  if (!points.length) return null
  const lengths = points.slice(1).map((p, i) => Math.hypot(p.x - points[i].x, p.y - points[i].y))
  let left = lengths.reduce((sum, length) => sum + length, 0) / 2
  for (let i = 0; i < lengths.length; i++) {
    if (left <= lengths[i] && lengths[i] > 0) {
      const t = left / lengths[i]
      const a = points[i]
      const b = points[i + 1]
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
    }
    left -= lengths[i]
  }
  return { ...points[points.length - 1] }
}

/**
 * The markers of `markup`'s segments that hold values, in segment order; empty for any other markup
 * or a Linear on its own values alone. `countSizeMm` is the Linear's count size (its settings'),
 * which sizes the disc as a count item's.
 */
export function segmentValueMarkers(markup: PdfMarkup, countSizeMm: number): SegmentValueMarker[] {
  if (markup.kind !== 'measure-polylength') return []
  const { points } = markup.geometry
  const radiusMm = countSizeMm * MEASURE_DRAWING.countItemMarker
  const out: SegmentValueMarker[] = []
  for (let index = 0; index < points.length - 1; index++) {
    const fields = points[index].segment?.fields
    if (!fields || !Object.keys(fields).length) continue
    const center = polylineMidpoint(edgeSegmentPoints(points[index], points[index + 1]))
    if (center) out.push({ index, center, radiusMm })
  }
  return out
}

/** Writes `markers` in `paint` (the Linear's line color), each over its light rim. */
export function writeSegmentValueMarkers(
  out: BatchItemWriter,
  markers: readonly SegmentValueMarker[],
  paint: BatchPaint,
): void {
  for (const marker of markers) writeCountItemMarker(out, marker, paint)
}
