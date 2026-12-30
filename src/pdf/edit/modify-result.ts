/**
 * The dashed result Trim/Extend and Align draw on whole markups instead of their dry run's markups
 * (ARX): the outline of every markup the dry run changes, as page-mm polylines, keeping only what
 * changed. A segment of a result markup's outline that is not a segment of the original's outline
 * (same id; either direction) has moved or changed length; consecutive changed segments join into
 * one polyline. So a trimmed or extended line gives the segment from its kept end to its new end, a
 * moved markup (Align, ARX1) its whole outline, and a new markup is changed whole. Outlines are the
 * paths the selection halo draws (`haloBatches`), read from the markup's batch item, so curves,
 * clouds and arrowheads read as drawn. Pure.
 */
import type { Point2 } from '../../geometry/vec2'
import {
  drawMarkupBatch,
  type MarkupBatchDrawer,
  markupBatchItem,
} from '../markups/render/markup-batch-drawing'
import type { PdfMarkup } from '../model/markup'

/** Two points closer than this (mm) are the same point: geometry tolerance, not display rounding. */
const SAME_POINT_MM = 1e-6

type Segment = readonly [Point2, Point2]

const samePoint = (a: Point2, b: Point2) =>
  Math.abs(a.x - b.x) <= SAME_POINT_MM && Math.abs(a.y - b.y) <= SAME_POINT_MM

const sameSegment = (a: Segment, b: Segment) =>
  (samePoint(a[0], b[0]) && samePoint(a[1], b[1])) ||
  (samePoint(a[0], b[1]) && samePoint(a[1], b[0]))

/** Each outline path of `markup` as its points, a closed path ending on its first point again. */
function outlinePaths(markup: PdfMarkup, draw: MarkupBatchDrawer): Point2[][] {
  return markupBatchItem(markup, draw)
    .outline.map((path) =>
      path.closed && path.points.length > 2 ? [...path.points, path.points[0]] : [...path.points],
    )
    .filter((points) => points.length > 1)
}

const segmentsOf = (paths: readonly Point2[][]): Segment[] =>
  paths.flatMap((points) => points.slice(1).map((point, i): Segment => [points[i], point]))

/** The runs of changed segments along `points` (a closed path: `points` ends on its start). */
function changedRuns(points: readonly Point2[], changed: readonly boolean[]): Point2[][] {
  const count = changed.length
  if (!changed.some(Boolean)) return []
  if (changed.every(Boolean)) return [[...points]]
  const closed = samePoint(points[0], points[points.length - 1])
  // A closed path's run may wrap past its start: begin after an unchanged segment.
  const start = closed ? changed.findIndex((value) => !value) + 1 : 0
  const runs: Point2[][] = []
  let run: Point2[] | null = null
  for (let step = 0; step < count; step++) {
    const i = (start + step) % count
    if (changed[i]) {
      run ??= [points[i]]
      run.push(points[i + 1])
    } else if (run) {
      runs.push(run)
      run = null
    }
  }
  if (run) runs.push(run)
  return runs
}

/**
 * The changed outlines of the dry run `result` against the markups as they are (`originals`, found
 * by id): what Trim/Extend and Align draw dashed. Empty when nothing changed.
 */
export function changedMarkupOutlines(
  originals: readonly PdfMarkup[],
  result: readonly PdfMarkup[],
  draw: MarkupBatchDrawer = drawMarkupBatch,
): Point2[][] {
  if (!result.length) return []
  const byId = new Map(originals.map((markup) => [markup.id, markup]))
  return result.flatMap((markup) => {
    const original = byId.get(markup.id)
    if (original === markup) return []
    const paths = outlinePaths(markup, draw)
    if (!original) return paths
    const before = segmentsOf(outlinePaths(original, draw))
    return paths.flatMap((points) =>
      changedRuns(
        points,
        points
          .slice(1)
          .map((point, i) => !before.some((segment) => sameSegment(segment, [points[i], point]))),
      ),
    )
  })
}
