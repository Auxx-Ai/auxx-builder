/**
 * The dashed ghost a whole-markup Move leaves at the moved markups' old place: the outline paths
 * the selection halo draws (`haloBatches`), read from the markup's batch item. Collecting an item
 * only writes its primitives to arrays, and `markupBatchItem` keeps them per markup and drawer, so
 * the page's drawing has already paid for these and nothing here reaches the GPU. Curved parts are
 * their chords, so they are drawn too.
 */
import type { Point2 } from '../../geometry/vec2'
import {
  drawMarkupBatch,
  type MarkupBatchDrawer,
  markupBatchItem,
} from '../markups/render/markup-batch-drawing'
import type { PdfDocument } from '../model/document'
import { type PageSlot, pageToStack } from '../view/page-layout'

/** As `OverlayLine` takes them: stack mm segments, with distances restarting on each path. */
export interface MoveOriginalLines {
  positions: number[]
  lineDistances: number[]
}

/** The ghost of `ids` on `slot` at height `z`; null when none has an outline. */
export function moveOriginalLines(
  document: Pick<PdfDocument, 'records'>,
  ids: readonly string[],
  slot: PageSlot,
  z: number,
  draw: MarkupBatchDrawer = drawMarkupBatch,
): MoveOriginalLines | null {
  if (!ids.length) return null
  const wanted = new Set(ids)
  const positions: number[] = []
  const lineDistances: number[] = []
  const push = (point: Point2) => {
    const stack = pageToStack(slot, point)
    positions.push(stack.x, stack.y, z)
  }
  for (const markup of document.records.markups) {
    if (!wanted.has(markup.id)) continue
    for (const path of markupBatchItem(markup, draw).outline) {
      const points = path.closed ? [...path.points, path.points[0]] : path.points
      let along = 0
      for (let i = 1; i < points.length; i++) {
        const next =
          along + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y)
        push(points[i - 1])
        push(points[i])
        lineDistances.push(along, next)
        along = next
      }
    }
  }
  return positions.length ? { positions, lineDistances } : null
}
