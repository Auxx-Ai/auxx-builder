/**
 * The pictures of hits in the results tree: the page's segments inside each hit's box, relative to
 * its pose point, read from the linework the set walk (`./run.ts`) already holds for the page, so
 * no page is read twice. Pure.
 */
import type { PageLinework } from '../../integrations/pdf/linework'
import { segmentIndex } from '../drawing/segment-index'
import type { VisualHit } from './model'
import { hitBox } from './results-model'

/** For each hit, `[ax, ay, bx, by]…` relative to its pose point, at most `max` segments. */
export function hitThumbnails(
  linework: PageLinework,
  hits: readonly VisualHit[],
  max: number,
): Map<string, number[]> {
  const out = new Map<string, number[]>()
  if (!hits.length || linework.tooDense || !linework.segmentCount) return out
  const boxes = hits.map(hitBox)
  const index = segmentIndex(linework, {
    curves: true,
    hatch: true,
    box: {
      minX: Math.min(...boxes.map((b) => b.minX)),
      minY: Math.min(...boxes.map((b) => b.minY)),
      maxX: Math.max(...boxes.map((b) => b.maxX)),
      maxY: Math.max(...boxes.map((b) => b.maxY)),
    },
  })
  const c = linework.coords
  for (const [i, hit] of hits.entries()) {
    const box = boxes[i]
    const inBox = (x: number, y: number) =>
      x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY
    const segments: number[] = []
    for (const s of index.query(box)) {
      const [ax, ay, bx, by] = [c[4 * s], c[4 * s + 1], c[4 * s + 2], c[4 * s + 3]]
      if (!inBox(ax, ay) && !inBox(bx, by)) continue
      segments.push(ax - hit.pose.x, ay - hit.pose.y, bx - hit.pose.x, by - hit.pose.y)
      if (segments.length >= max * 4) break
    }
    out.set(hit.id, segments)
  }
  return out
}
