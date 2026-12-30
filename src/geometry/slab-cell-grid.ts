import { EPS } from './slab-plan-polygons'
import type { Cell, Partition } from './slab-surface'
import { distance, turn, type Point2 } from './vec2'

/** A point this far outside a triangle (mm) still counts as on it. */
const IN_TRIANGLE = 1e-6

/**
 * A grid over a triangulated partition's cells (a toposolid's TIN has 40,000; site-and-toposolid
 * TS10): each bucket lists, in cell order, the cells a point in it can lie on or within
 * `IN_TRIANGLE` of. That region is the triangle with its edges moved out by `IN_TRIANGLE`, whose
 * corners lie `IN_TRIANGLE / sin(θ/2)` beyond the triangle's; each cell is listed over its box
 * grown by twice that. Cells that would span many buckets (slivers) are listed in `wide`.
 */
interface CellGrid {
  minX: number
  minY: number
  size: number
  columns: number
  rows: number
  buckets: number[][]
  wide: number[]
}

/** By the partition's shape plan (shared by the inputs of one shape), else by its cells. */
const cellGrids = new WeakMap<object, { points: Point2[]; grid: CellGrid | null }>()
/** Above this many buckets a cell goes to `CellGrid.wide`. */
const WIDE_CELL_BUCKETS = 64
/** Below this many cells a scan is as quick as the grid. */
const CELL_GRID_MIN = 64

function cellGrid(partition: Partition): CellGrid | null {
  // A shape's partitions share its points and triangles (the cells' rings): one grid for all.
  const key =
    partition.plan && partition.plan.points === partition.points ? partition.plan : partition.cells
  const known = cellGrids.get(key)
  if (known?.points === partition.points) return known.grid
  const cells = partition.cells,
    points = partition.points
  // Per usable cell: its index and its grown box (min x, min y, max x, max y).
  const indices: number[] = [],
    boxes: number[] = []
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity
  const sinHalf = (p: Point2, q: Point2, r: Point2): number => {
    const ux = q.x - p.x,
      uy = q.y - p.y,
      vx = r.x - p.x,
      vy = r.y - p.y
    const cos = (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy))
    return Math.sqrt(Math.max(0, (1 - cos) / 2))
  }
  for (let index = 0; index < cells.length; index += 1) {
    const ring = cells[index].ring
    const a = points[ring[0]],
      b = points[ring[1]],
      c = points[ring[2]]
    if (!(turn(a, b, c) > 0)) continue
    const sharpest = Math.min(sinHalf(a, b, c), sinHalf(b, c, a), sinHalf(c, a, b))
    const reach = sharpest > 0 ? (2 * IN_TRIANGLE) / sharpest + 1e-9 : Infinity
    const x0 = Math.min(a.x, b.x, c.x) - reach,
      y0 = Math.min(a.y, b.y, c.y) - reach,
      x1 = Math.max(a.x, b.x, c.x) + reach,
      y1 = Math.max(a.y, b.y, c.y) + reach
    indices.push(index)
    boxes.push(x0, y0, x1, y1)
    if (Number.isFinite(reach)) {
      minX = Math.min(minX, x0)
      minY = Math.min(minY, y0)
      maxX = Math.max(maxX, x1)
      maxY = Math.max(maxY, y1)
    }
  }
  let grid: CellGrid | null = null
  if (partition.cells.length >= CELL_GRID_MIN && minX < maxX && minY < maxY) {
    const side = Math.max(1, Math.ceil(Math.sqrt(indices.length)))
    const size = Math.max((maxX - minX) / side, (maxY - minY) / side, EPS)
    const columns = Math.floor((maxX - minX) / size) + 1,
      rows = Math.floor((maxY - minY) / size) + 1
    const built: CellGrid = {
      minX,
      minY,
      size,
      columns,
      rows,
      buckets: Array.from({ length: columns * rows }, () => []),
      wide: [],
    }
    const column = (x: number) => Math.min(columns - 1, Math.max(0, Math.floor((x - minX) / size)))
    const row = (y: number) => Math.min(rows - 1, Math.max(0, Math.floor((y - minY) / size)))
    for (let k = 0; k < indices.length; k += 1) {
      const index = indices[k],
        x0 = boxes[4 * k],
        y0 = boxes[4 * k + 1],
        x1 = boxes[4 * k + 2],
        y1 = boxes[4 * k + 3]
      if (!Number.isFinite(x0 + y0 + x1 + y1)) {
        built.wide.push(index)
        continue
      }
      const c0 = column(x0),
        c1 = column(x1),
        r0 = row(y0),
        r1 = row(y1)
      if ((c1 - c0 + 1) * (r1 - r0 + 1) > WIDE_CELL_BUCKETS) {
        built.wide.push(index)
        continue
      }
      for (let r = r0; r <= r1; r += 1)
        for (let c = c0; c <= c1; c += 1) built.buckets[r * columns + c].push(index)
    }
    grid = built
  }
  cellGrids.set(key, { points: partition.points, grid })
  return grid
}

/** The indices of the cells `tinCellAt` reads at `p`, ascending (every cell without a grid). */
function cellCandidates(partition: Partition, p: Point2): Iterable<number> {
  const grid = cellGrid(partition)
  if (!grid) return partition.cells.keys()
  const c = Math.floor((p.x - grid.minX) / grid.size),
    r = Math.floor((p.y - grid.minY) / grid.size)
  const bucket =
    c >= 0 && c < grid.columns && r >= 0 && r < grid.rows ? grid.buckets[r * grid.columns + c] : []
  if (!grid.wide.length) return bucket
  // Both lists ascend: merged in cell order.
  const merged: number[] = []
  let i = 0,
    j = 0
  while (i < bucket.length || j < grid.wide.length)
    merged.push(
      j >= grid.wide.length || (i < bucket.length && bucket[i] < grid.wide[j])
        ? bucket[i++]
        : grid.wide[j++],
    )
  return merged
}

/**
 * The cell of a triangulated partition holding `p`, with the barycentric weights of its corners;
 * the first in cell order on a shared edge. Null when no cell does.
 */
export function tinCellAt(
  partition: Partition,
  p: Point2,
): { cell: Cell; weights: [number, number, number] } | null {
  let best: { cell: Cell; weights: [number, number, number] } | null = null,
    bestOutside = Infinity
  // Only the cells that can count (`cellGrid`), in cell order: the same answer as every cell.
  for (const index of cellCandidates(partition, p)) {
    const cell = partition.cells[index]
    const [a, b, c] = cell.ring.map((id) => partition.points[id])
    const area = turn(a, b, c)
    if (!(area > 0)) continue
    const wa = turn(b, c, p) / area,
      wb = turn(c, a, p) / area,
      wc = turn(a, b, p) / area
    // How far outside, in mm (0 inside): the most negative weight times its height.
    const outside = Math.max(
      0,
      (-wa * area) / distance(b, c),
      (-wb * area) / distance(c, a),
      (-wc * area) / distance(a, b),
    )
    if (outside === 0) return { cell, weights: [wa, wb, wc] }
    if (outside <= IN_TRIANGLE && outside < bestOutside) {
      best = { cell, weights: [wa, wb, wc] }
      bestOutside = outside
    }
  }
  return best
}
