/**
 * Test fixtures for filled shapes: a page's linework holding filled paths (each segment
 * `LINEWORK_FILLED`, the first of each path `LINEWORK_FILL_START`) and stroked outlines, as the
 * reader writes them, and its index.
 */
import type { Point2 } from '../../geometry/vec2'
import {
  LINEWORK_END_VERTEX,
  LINEWORK_FILL_START,
  LINEWORK_FILLED,
  LINEWORK_START_VERTEX,
  type LineworkArc,
  noJoinedLines,
  type PageLinework,
} from '../../integrations/pdf/linework'
import { createLineworkIndex, type LineworkIndex } from '../view/linework-cache'

const DEG = Math.PI / 180

/** A rectangle's corners: `w` along `deg`, `l` square to it, centered on `c` (page mm), counterclockwise. */
export function rectangleCorners(c: Point2, w: number, l: number, deg = 0): Point2[] {
  const cos = Math.cos(deg * DEG)
  const sin = Math.sin(deg * DEG)
  const at = (u: number, v: number) => ({ x: c.x + u * cos - v * sin, y: c.y + u * sin + v * cos })
  return [at(-w / 2, -l / 2), at(w / 2, -l / 2), at(w / 2, l / 2), at(-w / 2, l / 2)]
}

/** A path of a fixture page: a closed polygon, or a circle drawn as one arc in `pieces` pieces. */
export type FillFixturePath =
  | { points: Point2[]; filled?: boolean }
  | { circle: { center: Point2; radiusMm: number }; pieces?: number; filled?: boolean }

/** A page's linework of `paths` (filled unless `filled: false`), in order. */
export function fillLinework(paths: readonly FillFixturePath[]): PageLinework {
  const coords: number[] = []
  const flags: number[] = []
  const segmentArcs: number[] = []
  const arcs: LineworkArc[] = []
  for (const path of paths) {
    const filled = path.filled !== false
    let points: Point2[]
    let arc = -1
    if ('circle' in path) {
      const pieces = path.pieces ?? 32
      const { center, radiusMm } = path.circle
      points = Array.from({ length: pieces }, (_, i) => ({
        x: center.x + radiusMm * Math.cos((2 * Math.PI * i) / pieces),
        y: center.y + radiusMm * Math.sin((2 * Math.PI * i) / pieces),
      }))
      arc = arcs.length
      arcs.push({
        center,
        radiusMm,
        startAngle: 0,
        sweep: 2 * Math.PI,
        group: -1,
        firstSegment: coords.length / 4,
        segmentCount: pieces,
      })
    } else points = path.points
    points.forEach((p, i) => {
      const q = points[(i + 1) % points.length]
      coords.push(p.x, p.y, q.x, q.y)
      segmentArcs.push(arc)
      flags.push(
        LINEWORK_START_VERTEX |
          LINEWORK_END_VERTEX |
          (filled ? LINEWORK_FILLED | (i === 0 ? LINEWORK_FILL_START : 0) : 0),
      )
    })
  }
  const count = flags.length
  return {
    pageIndex: 0,
    segmentCount: count,
    coords: Float64Array.from(coords),
    segmentGroups: new Int32Array(count).fill(-1),
    segmentArcs: Int32Array.from(segmentArcs),
    segmentFlags: Uint8Array.from(flags),
    arcs,
    groups: [],
    tooDense: false,
    ...noJoinedLines(count),
  }
}

/** The index of `fillLinework(paths)`, every segment shown, hatch left out (as snapping reads it). */
export const fillIndex = (paths: readonly FillFixturePath[]): LineworkIndex =>
  createLineworkIndex(fillLinework(paths), () => undefined, undefined, { hatch: false })
