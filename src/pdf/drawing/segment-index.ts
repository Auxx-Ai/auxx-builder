/**
 * A uniform grid over the straight segments of a page's linework (improvement plan IM-6), for the
 * drawing readers' local questions: what crosses this dimension line, what leaves this bubble.
 * Curve pieces and hatch are left out unless asked for. Page millimetres.
 */
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import { LINEWORK_CURVE, LINEWORK_HATCH, type PageLinework } from '../../integrations/pdf/linework'

export interface SegmentIndex {
  linework: PageLinework
  /** Segment indices whose box meets `box`, each once. */
  query(box: PdfBox): number[]
  /** Whether segment `s` is in the index (absent: not known). */
  has?(s: number): boolean
  /** The grid's origin and cell size (absent: no grid). */
  grid?: SegmentGrid
}

export interface SegmentGrid {
  minX: number
  minY: number
  cell: number
}

/** Cells per side at most, so a sparse page far outside its box keeps a small grid. */
const MAX_CELLS_PER_SIDE = 512

/**
 * The index of the segments of `linework` meeting `box` (all without one). Curve pieces and hatch
 * are left out unless `curves` or `hatch`.
 */
export function segmentIndex(
  linework: PageLinework,
  options: {
    box?: PdfBox
    curves?: boolean
    hatch?: boolean
    cellMm?: number
    /** Only the segments marked here (with the other options). */
    only?: Uint8Array
    /**
     * This grid instead of one fitted to the segments kept: with `only`, an index of fewer of
     * another index's segments answering in that index's order (each cell's segments ascending,
     * cells row by row), so a reader asking it instead finds the same.
     */
    grid?: SegmentGrid
  } = {},
): SegmentIndex {
  const c = linework.coords
  const n = linework.segmentCount
  const kept: number[] = []
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const box = options.box
  for (let i = 0; i < n; i++) {
    if (options.only && !options.only[i]) continue
    const flags = linework.segmentFlags[i]
    if (!options.curves && flags & LINEWORK_CURVE) continue
    if (!options.hatch && flags & LINEWORK_HATCH) continue
    const ax = c[4 * i]
    const ay = c[4 * i + 1]
    const bx = c[4 * i + 2]
    const by = c[4 * i + 3]
    const x0 = Math.min(ax, bx)
    const x1 = Math.max(ax, bx)
    const y0 = Math.min(ay, by)
    const y1 = Math.max(ay, by)
    if (box && (x1 < box.minX || x0 > box.maxX || y1 < box.minY || y0 > box.maxY)) continue
    kept.push(i)
    minX = Math.min(minX, x0)
    minY = Math.min(minY, y0)
    maxX = Math.max(maxX, x1)
    maxY = Math.max(maxY, y1)
  }
  if (kept.length === 0) return { linework, query: () => [], has: () => false }
  const member = new Uint8Array(n)
  for (const i of kept) member[i] = 1
  if (options.grid) {
    // The given origin lies at or before every segment kept (the other index held them all).
    minX = Math.min(minX, options.grid.minX)
    minY = Math.min(minY, options.grid.minY)
  }
  const cell =
    options.grid?.cell ??
    Math.max(
      options.cellMm ?? 10,
      (maxX - minX) / MAX_CELLS_PER_SIDE,
      (maxY - minY) / MAX_CELLS_PER_SIDE,
      1e-6,
    )
  const cols = Math.max(1, Math.ceil((maxX - minX) / cell) + 1)
  const rows = Math.max(1, Math.ceil((maxY - minY) / cell) + 1)
  const cells = new Map<number, number[]>()
  const col = (x: number) => Math.min(cols - 1, Math.max(0, Math.floor((x - minX) / cell)))
  const row = (y: number) => Math.min(rows - 1, Math.max(0, Math.floor((y - minY) / cell)))
  for (const i of kept) {
    const ax = c[4 * i]
    const ay = c[4 * i + 1]
    const bx = c[4 * i + 2]
    const by = c[4 * i + 3]
    const c0 = col(Math.min(ax, bx))
    const c1 = col(Math.max(ax, bx))
    const r0 = row(Math.min(ay, by))
    const r1 = row(Math.max(ay, by))
    for (let r = r0; r <= r1; r++)
      for (let k = c0; k <= c1; k++) {
        const key = r * cols + k
        const list = cells.get(key)
        if (list) list.push(i)
        else cells.set(key, [i])
      }
  }
  const stamp = new Uint32Array(n)
  let mark = 0
  return {
    linework,
    has: (s) => member[s] === 1,
    grid: { minX, minY, cell },
    query(q) {
      if (q.maxX < minX || q.minX > maxX || q.maxY < minY || q.minY > maxY) return []
      mark++
      const out: number[] = []
      const c0 = col(q.minX)
      const c1 = col(q.maxX)
      const r0 = row(q.minY)
      const r1 = row(q.maxY)
      for (let r = r0; r <= r1; r++)
        for (let k = c0; k <= c1; k++) {
          const list = cells.get(r * cols + k)
          if (!list) continue
          for (const i of list) {
            if (stamp[i] === mark) continue
            stamp[i] = mark
            const ax = c[4 * i]
            const ay = c[4 * i + 1]
            const bx = c[4 * i + 2]
            const by = c[4 * i + 3]
            if (
              Math.max(ax, bx) < q.minX ||
              Math.min(ax, bx) > q.maxX ||
              Math.max(ay, by) < q.minY ||
              Math.min(ay, by) > q.maxY
            )
              continue
            out.push(i)
          }
        }
      return out
    },
  }
}

/**
 * A grid over chosen segments registering each in the cells its line passes through, not every
 * cell of its box: a page's long diagonals cost a row of cells, not a square. `near(box)` lists the
 * segments in the cells `box` meets (each once, no further test): every segment with a point in
 * `box` is among them, with others close by. Page millimetres.
 */
export function lineCellGrid(
  coords: Float64Array,
  segments: readonly number[],
  cellMm: number,
): { near(box: PdfBox): number[] } {
  if (!segments.length) return { near: () => [] }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const i of segments) {
    minX = Math.min(minX, coords[4 * i], coords[4 * i + 2])
    maxX = Math.max(maxX, coords[4 * i], coords[4 * i + 2])
    minY = Math.min(minY, coords[4 * i + 1], coords[4 * i + 3])
    maxY = Math.max(maxY, coords[4 * i + 1], coords[4 * i + 3])
  }
  const cell = Math.max(cellMm, (maxX - minX) / 4096, (maxY - minY) / 4096, 1e-6)
  const cols = Math.max(1, Math.ceil((maxX - minX) / cell) + 1)
  const rows = Math.max(1, Math.ceil((maxY - minY) / cell) + 1)
  const col = (x: number) => Math.min(cols - 1, Math.max(0, Math.floor((x - minX) / cell)))
  const row = (y: number) => Math.min(rows - 1, Math.max(0, Math.floor((y - minY) / cell)))
  const cells = new Map<number, number[]>()
  const add = (key: number, i: number) => {
    const list = cells.get(key)
    if (list) list.push(i)
    else cells.set(key, [i])
  }
  for (const i of segments) {
    const ax = coords[4 * i]
    const ay = coords[4 * i + 1]
    const bx = coords[4 * i + 2]
    const by = coords[4 * i + 3]
    const c0 = col(Math.min(ax, bx))
    const c1 = col(Math.max(ax, bx))
    for (let k = c0; k <= c1; k++) {
      // The line's rows within this column's x range (the whole box when it is vertical), one
      // cell of slack against rounding.
      let y0 = Math.min(ay, by)
      let y1 = Math.max(ay, by)
      if (c0 !== c1 && bx !== ax) {
        const x0 = Math.max(Math.min(ax, bx), minX + k * cell)
        const x1 = Math.min(Math.max(ax, bx), minX + (k + 1) * cell)
        const ya = ay + ((x0 - ax) / (bx - ax)) * (by - ay)
        const yb = ay + ((x1 - ax) / (bx - ax)) * (by - ay)
        y0 = Math.max(y0, Math.min(ya, yb))
        y1 = Math.min(y1, Math.max(ya, yb))
      }
      const r0 = Math.max(0, row(y0) - 1)
      const r1 = Math.min(rows - 1, row(y1) + 1)
      for (let r = r0; r <= r1; r++) add(r * cols + k, i)
    }
  }
  const stamp = new Uint32Array(coords.length / 4)
  let mark = 0
  return {
    near(q) {
      if (q.maxX < minX || q.minX > maxX || q.maxY < minY || q.minY > maxY) return []
      mark++
      const out: number[] = []
      for (let r = row(q.minY); r <= row(q.maxY); r++)
        for (let k = col(q.minX); k <= col(q.maxX); k++) {
          const list = cells.get(r * cols + k)
          if (!list) continue
          for (const i of list) {
            if (stamp[i] === mark) continue
            stamp[i] = mark
            out.push(i)
          }
        }
      return out
    },
  }
}
