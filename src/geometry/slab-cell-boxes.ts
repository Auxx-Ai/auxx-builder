/**
 * Plan boxes of a slab partition's cells (`slab-surface.ts`, `joinedValleyLines`), for skipping
 * cell pairs that cannot share area. Split from `slab-surface.ts`.
 */
import { boxOf, EPS, type PlanBox, ringPoints } from './slab-plan-polygons'
import type { Partition } from './slab-surface'

/** Plan boxes of a partition's cells, for skipping cell pairs that cannot share area. */
export interface CellBoxes {
  /** Per cell, the box of its corners (min x, min y, max x, max y). */
  own: Float64Array
  /**
   * Per cell, the box of everything `clipConvex` keeps when it clips to the cell: the cell with
   * its sides moved out by `EPS`, whose corners lie `EPS / sin(θ/2)` beyond the cell's. Infinite
   * for a cell with a side `clipConvex` skips (no longer than `EPS`) or no area at a corner.
   */
  grown: Float64Array
  /** The union of `own`, and of `grown`. */
  ownAll: PlanBox
  grownAll: PlanBox
}

const cellBoxCache = new WeakMap<Partition, CellBoxes>()

export function cellBoxes(partition: Partition): CellBoxes {
  const known = cellBoxCache.get(partition)
  if (known) return known
  const count = partition.cells.length,
    own = new Float64Array(4 * count),
    grown = new Float64Array(4 * count),
    ownAll: PlanBox = [Infinity, Infinity, -Infinity, -Infinity],
    grownAll: PlanBox = [Infinity, Infinity, -Infinity, -Infinity]
  partition.cells.forEach((cell, index) => {
    const polygon = ringPoints(partition.points, cell.ring),
      n = polygon.length
    const box = boxOf(polygon)
    let reach = 0
    for (let k = 0; k < n && reach < Infinity; k += 1) {
      const p = polygon[(k - 1 + n) % n],
        v = polygon[k],
        q = polygon[(k + 1) % n]
      const ux = p.x - v.x,
        uy = p.y - v.y,
        wx = q.x - v.x,
        wy = q.y - v.y,
        lu = Math.hypot(ux, uy),
        lw = Math.hypot(wx, wy)
      if (!(lw > 2 * EPS) || !(lu > 2 * EPS)) {
        reach = Infinity
        continue
      }
      const cos = (ux * wx + uy * wy) / (lu * lw),
        sinHalf = Math.sqrt(Math.max(0, (1 - cos) / 2))
      reach = sinHalf > 1e-9 ? Math.max(reach, (2 * EPS) / sinHalf) : Infinity
    }
    if (n < 3) reach = Infinity
    for (let k = 0; k < 4; k += 1) {
      own[4 * index + k] = box[k]
      grown[4 * index + k] = box[k] + (k < 2 ? -reach : reach)
    }
    for (const [all, from] of [
      [ownAll, own],
      [grownAll, grown],
    ] as const) {
      all[0] = Math.min(all[0], from[4 * index])
      all[1] = Math.min(all[1], from[4 * index + 1])
      all[2] = Math.max(all[2], from[4 * index + 2])
      all[3] = Math.max(all[3], from[4 * index + 3])
    }
  })
  const result = { own, grown, ownAll, grownAll }
  cellBoxCache.set(partition, result)
  return result
}
