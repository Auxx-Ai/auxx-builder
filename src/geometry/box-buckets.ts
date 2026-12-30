/**
 * A uniform grid over a fixed list of plan boxes, for point queries that only need the boxes that
 * contain the point. Pure and rendering-independent; built once per list by its owner and read many
 * times (slab boundary lookups in `slab-surface.ts`).
 *
 * A query returns candidate indices in ascending order, so a caller that wants the first match of a
 * linear scan gets the same answer by scanning the candidates instead. Every box that contains the
 * point is among them (boxes that are not finite, or that span many buckets, are always listed).
 */
export interface BoxBuckets {
  minX: number
  minY: number
  size: number
  columns: number
  rows: number
  buckets: number[][]
  /** Boxes listed for every point: not finite, or spanning more than `WIDE_BUCKETS` buckets. */
  wide: number[]
}

/** Above this many buckets a box goes to `BoxBuckets.wide`. */
const WIDE_BUCKETS = 64

/**
 * Buckets over `boxes` (four numbers per box: min x, min y, max x, max y). Null for an empty list
 * or one with no finite extent; the caller then scans every box.
 */
export function boxBuckets(boxes: ArrayLike<number>): BoxBuckets | null {
  const count = Math.floor(boxes.length / 4)
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity
  for (let k = 0; k < count; k += 1) {
    const x0 = boxes[4 * k],
      y0 = boxes[4 * k + 1],
      x1 = boxes[4 * k + 2],
      y1 = boxes[4 * k + 3]
    if (!Number.isFinite(x0 + y0 + x1 + y1)) continue
    minX = Math.min(minX, x0)
    minY = Math.min(minY, y0)
    maxX = Math.max(maxX, x1)
    maxY = Math.max(maxY, y1)
  }
  if (!(minX <= maxX && minY <= maxY)) return null
  const side = Math.max(1, Math.ceil(Math.sqrt(count)))
  const size = Math.max((maxX - minX) / side, (maxY - minY) / side, 1e-9)
  const columns = Math.floor((maxX - minX) / size) + 1,
    rows = Math.floor((maxY - minY) / size) + 1
  const grid: BoxBuckets = {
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
  for (let k = 0; k < count; k += 1) {
    const x0 = boxes[4 * k],
      y0 = boxes[4 * k + 1],
      x1 = boxes[4 * k + 2],
      y1 = boxes[4 * k + 3]
    if (!Number.isFinite(x0 + y0 + x1 + y1)) {
      grid.wide.push(k)
      continue
    }
    const c0 = column(x0),
      c1 = column(x1),
      r0 = row(y0),
      r1 = row(y1)
    if ((c1 - c0 + 1) * (r1 - r0 + 1) > WIDE_BUCKETS) {
      grid.wide.push(k)
      continue
    }
    for (let r = r0; r <= r1; r += 1)
      for (let c = c0; c <= c1; c += 1) grid.buckets[r * columns + c].push(k)
  }
  return grid
}

const NONE: readonly number[] = []

/** The indices of the boxes that may contain `(x, y)`, ascending. */
export function boxCandidates(grid: BoxBuckets, x: number, y: number): readonly number[] {
  const c = Math.floor((x - grid.minX) / grid.size),
    r = Math.floor((y - grid.minY) / grid.size)
  // A point beyond the grid lies in no finite box: only the wide ones can hold it.
  const bucket =
    c >= 0 && c < grid.columns && r >= 0 && r < grid.rows
      ? grid.buckets[r * grid.columns + c]
      : NONE
  if (!grid.wide.length) return bucket
  if (!bucket.length) return grid.wide
  // Both lists ascend: merged in index order.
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
