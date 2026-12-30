/**
 * A small raster of a window of the drawing, for closing regions: strong edges are drawn into
 * cells, a region is the 4-connected set of free cells flooded from a seed, and its outline is
 * traced around it (holes inside, such as columns or an X'd shaft standing free, are part of the
 * region). Working on cells makes crossings, T-junctions and dangling pieces (a leader, a section
 * mark) come out right without a planar arrangement: a piece that ends inside a region never splits
 * it. Pure, page mm.
 */
import { type Point2, pointSegmentDistance, turn } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf/page-geometry'

/** At most this many cells along a side; the cell grows to keep a large window cheap. */
export const RASTER_MAX_SIDE = 2400
/** The smallest cell, paper mm. */
export const RASTER_MIN_CELL_MM = 0.12

export class RegionRaster {
  readonly cols: number
  readonly rows: number
  readonly cell: number
  /** 1 where an edge is drawn. */
  readonly walls: Uint8Array

  constructor(
    readonly box: PdfBox,
    cellMm?: number,
    /** At most this many cells along a side (default `RASTER_MAX_SIDE`). */
    maxSide = RASTER_MAX_SIDE,
  ) {
    const w = Math.max(box.maxX - box.minX, 1e-3)
    const h = Math.max(box.maxY - box.minY, 1e-3)
    this.cell = Math.max(cellMm ?? RASTER_MIN_CELL_MM, w / maxSide, h / maxSide)
    this.cols = Math.max(1, Math.ceil(w / this.cell))
    this.rows = Math.max(1, Math.ceil(h / this.cell))
    this.walls = new Uint8Array(this.cols * this.rows)
  }

  col(x: number): number {
    return Math.floor((x - this.box.minX) / this.cell)
  }
  row(y: number): number {
    return Math.floor((y - this.box.minY) / this.cell)
  }
  inside(c: number, r: number): boolean {
    return c >= 0 && r >= 0 && c < this.cols && r < this.rows
  }
  /** The centre of a cell, page mm. */
  centre(c: number, r: number): Point2 {
    return {
      x: this.box.minX + (c + 0.5) * this.cell,
      y: this.box.minY + (r + 0.5) * this.cell,
    }
  }
  /** The cell index of a point, or -1 outside. */
  at(p: Point2): number {
    const c = this.col(p.x)
    const r = this.row(p.y)
    return this.inside(c, r) ? r * this.cols + c : -1
  }

  /** Marks every cell the segment a→b passes through (a supercover walk: no diagonal leaks). */
  segment(a: Point2, b: Point2, value = 1): void {
    const x0 = (a.x - this.box.minX) / this.cell
    const y0 = (a.y - this.box.minY) / this.cell
    const x1 = (b.x - this.box.minX) / this.cell
    const y1 = (b.y - this.box.minY) / this.cell
    // Clip to the raster with a margin (Liang–Barsky).
    let t0 = 0
    let t1 = 1
    const dx = x1 - x0
    const dy = y1 - y0
    const clip = (p: number, q: number) => {
      if (Math.abs(p) < 1e-12) return q >= 0
      const t = q / p
      if (p < 0) {
        if (t > t1) return false
        if (t > t0) t0 = t
      } else {
        if (t < t0) return false
        if (t < t1) t1 = t
      }
      return true
    }
    if (
      !clip(-dx, x0 + 1) ||
      !clip(dx, this.cols + 1 - x0) ||
      !clip(-dy, y0 + 1) ||
      !clip(dy, this.rows + 1 - y0)
    )
      return
    const sx = x0 + t0 * dx
    const sy = y0 + t0 * dy
    const ex = x0 + t1 * dx
    const ey = y0 + t1 * dy
    let c = Math.floor(sx)
    let r = Math.floor(sy)
    const ec = Math.floor(ex)
    const er = Math.floor(ey)
    const stepC = ex > sx ? 1 : -1
    const stepR = ey > sy ? 1 : -1
    const ddx = Math.abs(ex - sx)
    const ddy = Math.abs(ey - sy)
    const tDeltaX = ddx > 1e-12 ? 1 / ddx : Infinity
    const tDeltaY = ddy > 1e-12 ? 1 / ddy : Infinity
    let tMaxX = ddx > 1e-12 ? (stepC > 0 ? c + 1 - sx : sx - c) * tDeltaX : Infinity
    let tMaxY = ddy > 1e-12 ? (stepR > 0 ? r + 1 - sy : sy - r) * tDeltaY : Infinity
    const mark = (cc: number, rr: number) => {
      if (this.inside(cc, rr)) this.walls[rr * this.cols + cc] = value
    }
    mark(c, r)
    let guard = Math.abs(ec - c) + Math.abs(er - r) + 4
    while ((c !== ec || r !== er) && guard-- > 0) {
      if (tMaxX < tMaxY) {
        c += stepC
        tMaxX += tDeltaX
      } else {
        r += stepR
        tMaxY += tDeltaY
      }
      mark(c, r)
    }
  }

  /**
   * The free cells 4-connected to `seed` (a cell index), as a mask, with whether it reached the
   * raster's border (a leak) and its cell count. Null when the seed is a wall or outside. With
   * `stopAtBorder` the flood stops at the first border cell, for a caller that drops a leaking
   * region: its mask, count and cells are then only what was flooded so far.
   */
  flood(seed: number, options?: { stopAtBorder?: boolean }): Flood | null {
    if (seed < 0 || this.walls[seed]) return null
    const { cols, rows, walls } = this
    const mask = new Uint8Array(cols * rows)
    const stack = floodStack(cols * rows)
    const stopAtBorder = options?.stopAtBorder === true
    let top = 0
    stack[top++] = seed
    mask[seed] = 1
    let count = 0
    let border = false
    let minC = cols
    let minR = rows
    let maxC = -1
    let maxR = -1
    while (top) {
      const i = stack[--top]
      count++
      const c = i % cols
      const r = (i - c) / cols
      if (c < minC) minC = c
      if (c > maxC) maxC = c
      if (r < minR) minR = r
      if (r > maxR) maxR = r
      if (c === 0 || r === 0 || c === cols - 1 || r === rows - 1) {
        border = true
        if (stopAtBorder) break
      }
      if (c > 0 && !mask[i - 1] && !walls[i - 1]) {
        mask[i - 1] = 1
        stack[top++] = i - 1
      }
      if (c < cols - 1 && !mask[i + 1] && !walls[i + 1]) {
        mask[i + 1] = 1
        stack[top++] = i + 1
      }
      if (r > 0 && !mask[i - cols] && !walls[i - cols]) {
        mask[i - cols] = 1
        stack[top++] = i - cols
      }
      if (r < rows - 1 && !mask[i + cols] && !walls[i + cols]) {
        mask[i + cols] = 1
        stack[top++] = i + cols
      }
    }
    return { mask, count, border, cells: { minC, minR, maxC, maxR } }
  }

  /** Whether cell `i` of `mask` lies within `radius` cells of a cell outside it. */
  nearEdge(mask: Uint8Array, p: Point2, radiusCells: number): boolean {
    const c0 = this.col(p.x)
    const r0 = this.row(p.y)
    let inside = false
    let outside = false
    for (let dr = -radiusCells; dr <= radiusCells; dr++)
      for (let dc = -radiusCells; dc <= radiusCells; dc++) {
        const c = c0 + dc
        const r = r0 + dr
        if (!this.inside(c, r)) {
          outside = true
          continue
        }
        if (mask[r * this.cols + c]) inside = true
        else outside = true
        if (inside && outside) return true
      }
    return false
  }

  /** Whether `p` is in the mask (or within `slack` cells of it). */
  holds(mask: Uint8Array, p: Point2, slack = 0): boolean {
    const c0 = this.col(p.x)
    const r0 = this.row(p.y)
    for (let dr = -slack; dr <= slack; dr++)
      for (let dc = -slack; dc <= slack; dc++) {
        const c = c0 + dc
        const r = r0 + dr
        if (this.inside(c, r) && mask[r * this.cols + c]) return true
      }
    return false
  }

  /**
   * The mask made fit to trace as one simple outline: necks a cell or two wide opened (eroded,
   * then grown back), cells touching only at a corner joined, and only the part holding `keep`
   * (a cell index, else the largest part) kept. Holes stay (the outline ignores them).
   */
  tidy(mask: Uint8Array, keep = -1): Uint8Array {
    const { cols, rows } = this
    const at = (m: Uint8Array, c: number, r: number) =>
      c >= 0 && r >= 0 && c < cols && r < rows ? m[r * cols + c] : 0
    // Erode then dilate (4-neighbours).
    const eroded = new Uint8Array(mask.length)
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++)
        if (
          at(mask, c, r) &&
          at(mask, c - 1, r) &&
          at(mask, c + 1, r) &&
          at(mask, c, r - 1) &&
          at(mask, c, r + 1)
        )
          eroded[r * cols + c] = 1
    const opened = new Uint8Array(mask.length)
    for (let r = 0; r < rows; r++)
      for (let c = 0; c < cols; c++)
        if (
          mask[r * cols + c] &&
          (at(eroded, c, r) ||
            at(eroded, c - 1, r) ||
            at(eroded, c + 1, r) ||
            at(eroded, c, r - 1) ||
            at(eroded, c, r + 1))
        )
          opened[r * cols + c] = 1
    // Corner-only contacts: fill one of the two empty cells of the 2×2 block.
    for (let pass = 0; pass < 4; pass++) {
      let changed = false
      for (let r = 0; r + 1 < rows; r++)
        for (let c = 0; c + 1 < cols; c++) {
          const a = opened[r * cols + c]
          const b = opened[r * cols + c + 1]
          const d = opened[(r + 1) * cols + c]
          const e = opened[(r + 1) * cols + c + 1]
          if (a && e && !b && !d) {
            opened[r * cols + c + 1] = 1
            changed = true
          } else if (b && d && !a && !e) {
            opened[r * cols + c] = 1
            changed = true
          }
        }
      if (!changed) break
    }
    // The part holding `keep`, else the largest.
    const label = new Int32Array(mask.length).fill(-1)
    const stack: number[] = []
    let best = -1
    let bestSize = 0
    let parts = 0
    for (let i = 0; i < opened.length; i++) {
      if (!opened[i] || label[i] >= 0) continue
      const part = parts++
      let size = 0
      label[i] = part
      stack.push(i)
      while (stack.length) {
        const k = stack.pop()!
        size++
        const c = k % cols
        for (const n of [c > 0 ? k - 1 : -1, c < cols - 1 ? k + 1 : -1, k - cols, k + cols]) {
          if (n < 0 || n >= opened.length || !opened[n] || label[n] >= 0) continue
          label[n] = part
          stack.push(n)
        }
      }
      if (size > bestSize) {
        bestSize = size
        best = part
      }
    }
    let wanted = best
    if (keep >= 0) {
      // The part nearest the kept cell (it may have been opened away).
      const c0 = keep % cols
      const r0 = (keep - c0) / cols
      for (let radius = 0; radius < 6; radius++) {
        let found = -1
        for (let dr = -radius; dr <= radius && found < 0; dr++)
          for (let dc = -radius; dc <= radius && found < 0; dc++) {
            const c = c0 + dc
            const r = r0 + dr
            if (c >= 0 && r >= 0 && c < cols && r < rows && label[r * cols + c] >= 0)
              found = label[r * cols + c]
          }
        if (found >= 0) {
          wanted = found
          break
        }
      }
    }
    const out = new Uint8Array(mask.length)
    for (let i = 0; i < out.length; i++) if (label[i] === wanted && wanted >= 0) out[i] = 1
    return out
  }

  /**
   * The outer outline of the mask's component holding its first cell (row by row), traced along
   * the cells' outer sides and simplified to its corners within `toleranceCells`; page mm,
   * counterclockwise. Holes are not traced (the region holds them).
   */
  outline(mask: Uint8Array, toleranceCells = 1.2): Point2[] {
    let start = -1
    for (let i = 0; i < mask.length; i++)
      if (mask[i]) {
        start = i
        break
      }
    if (start < 0) return []
    // The first cell's lower left corner, heading +x along its lower side (outside below, inside
    // above: the region on the left).
    const c0 = start % this.cols
    return traceLoop(this, mask, c0, (start - c0) / this.cols, 0, toleranceCells)
  }
}

/** One stack for every flood (they run one at a time), grown to the largest raster flooded. */
let sharedFloodStack = new Int32Array(0)

function floodStack(cells: number): Int32Array {
  if (sharedFloodStack.length < cells) sharedFloodStack = new Int32Array(cells)
  return sharedFloodStack
}

export interface Flood {
  mask: Uint8Array
  count: number
  /** The flood reached the raster's border: the region leaks out of the window. */
  border: boolean
  cells: { minC: number; minR: number; maxC: number; maxR: number }
}

/**
 * The cell ahead on the left (or right) of corner (x, y) heading `dir`: on the lattice, the cell
 * whose lower left corner is (c, r) spans x..x+1, y..y+1.
 */
function cellAhead(x: number, y: number, dir: number, left: boolean): [number, number] {
  switch (dir) {
    case 0:
      return left ? [x, y] : [x, y - 1]
    case 1:
      return left ? [x - 1, y] : [x, y]
    case 2:
      return left ? [x - 1, y - 1] : [x - 1, y]
    default:
      return left ? [x, y - 1] : [x - 1, y - 1]
  }
}

/** A raster's geometry: `cols` × `rows` cells of side `cell` from the lower left of `box`. */
export interface CellGrid {
  readonly box: PdfBox
  readonly cell: number
  readonly cols: number
  readonly rows: number
}

const DX = [1, 0, -1, 0]
const DY = [0, 1, 0, -1]

/**
 * One closed loop of a mask's boundary, crack following on the cells' corner lattice from corner
 * (x0, y0) heading `dir0` (0 +x, 1 +y, 2 −x, 3 −y) with filled cells on the left, simplified to
 * its corners within `toleranceCells`; page mm. The filled cells are taken 4-connected (at a pinch
 * the loop keeps to its component), so a component's outer loop runs counterclockwise and a hole's
 * clockwise.
 */
export function traceLoop(
  grid: CellGrid,
  mask: Uint8Array,
  x0: number,
  y0: number,
  dir0: number,
  toleranceCells = 1.2,
): Point2[] {
  const { cols, rows } = grid
  const filled = (c: number, r: number) =>
    c >= 0 && r >= 0 && c < cols && r < rows && mask[r * cols + c] !== 0
  const points: [number, number][] = []
  let x = x0
  let y = y0
  let dir = dir0
  const limit = 8 * (cols + rows) + 4 * mask.length
  for (let step = 0; step < limit; step++) {
    points.push([x, y])
    x += DX[dir]
    y += DY[dir]
    if (x === x0 && y === y0 && dir === dir0 && step > 0) break
    // At corner (x, y) heading dir: the cells ahead left and ahead right.
    const left = cellAhead(x, y, dir, true)
    const right = cellAhead(x, y, dir, false)
    const l = filled(left[0], left[1])
    const r = filled(right[0], right[1])
    if (l && !r) continue
    if (l && r)
      dir = (dir + 3) % 4 // turn right: the region bends around the corner
    else dir = (dir + 1) % 4 // turn left
    // (!l && r) is a pinch of 4-connected cells: turning left keeps the component.
    if (x === x0 && y === y0 && dir === dir0) break
  }
  const corners = simplifyClosed(points, toleranceCells)
  return corners.map(([cx, cy]) => ({
    x: grid.box.minX + cx * grid.cell,
    y: grid.box.minY + cy * grid.cell,
  }))
}

/** One 4-connected part of a mask as rings: its outer outline and the holes inside it. */
export interface MaskPart {
  /** Page mm, counterclockwise. */
  outer: Point2[]
  /** Page mm, clockwise; the islands of other parts inside a hole are parts of their own. */
  holes: Point2[][]
  /** The part's cells. */
  cellCount: number
  /** A cell of the part (its first, row by row). */
  firstCell: number
}

/**
 * Every 4-connected part of `mask` (cells ≠ 0) with its holes, traced and simplified within
 * `toleranceCells` (what Finish turns into Areas). A hole is an 8-connected run of empty cells that
 * does not reach the grid's border; it belongs to the part below its first cell. Parts come in the
 * order of their first cell, row by row.
 */
export function maskRings(grid: CellGrid, mask: Uint8Array, toleranceCells = 1.2): MaskPart[] {
  const { cols, rows } = grid
  const n = cols * rows
  const part = new Int32Array(n).fill(-1)
  const stack = new Int32Array(n)
  const parts: MaskPart[] = []
  for (let i = 0; i < n; i++) {
    if (!mask[i] || part[i] >= 0) continue
    const id = parts.length
    let top = 0
    let count = 0
    const visit = (m: number) => {
      if (!mask[m] || part[m] >= 0) return
      part[m] = id
      stack[top++] = m
    }
    visit(i)
    while (top) {
      const k = stack[--top]
      count++
      const c = k % cols
      if (c > 0) visit(k - 1)
      if (c < cols - 1) visit(k + 1)
      if (k >= cols) visit(k - cols)
      if (k + cols < n) visit(k + cols)
    }
    const c0 = i % cols
    parts.push({
      outer: traceLoop(grid, mask, c0, (i - c0) / cols, 0, toleranceCells),
      holes: [],
      cellCount: count,
      firstCell: i,
    })
  }
  // Empty runs, 8-connected; those reaching the border are outside.
  const empty = new Uint8Array(n)
  for (let i = 0; i < n; i++) {
    if (mask[i] || empty[i]) continue
    let top = 0
    let border = false
    stack[top++] = i
    empty[i] = 1
    while (top) {
      const k = stack[--top]
      const c = k % cols
      const r = (k - c) / cols
      if (c === 0 || r === 0 || c === cols - 1 || r === rows - 1) border = true
      for (let dr = -1; dr <= 1; dr++)
        for (let dc = -1; dc <= 1; dc++) {
          const cc = c + dc
          const rr = r + dr
          if (cc < 0 || rr < 0 || cc >= cols || rr >= rows) continue
          const m = rr * cols + cc
          if (mask[m] || empty[m]) continue
          empty[m] = 1
          stack[top++] = m
        }
    }
    if (border) continue
    // `i` is the hole's first cell: the cell below it is filled (the hole does not reach the
    // border), and the loop runs along the crack between them, heading −x.
    const c = i % cols
    const r = (i - c) / cols
    const owner = part[i - cols]
    if (owner < 0) continue
    parts[owner].holes.push(traceLoop(grid, mask, c + 1, r, 2, toleranceCells))
  }
  return parts
}

/** Douglas–Peucker over a closed ring, then collinear corners dropped. */
export function simplifyClosed(
  ring: readonly [number, number][],
  tolerance: number,
): [number, number][] {
  if (ring.length < 4) return [...ring]
  // Split at the two points furthest apart (the first point and the one furthest from it).
  let far = 0
  let best = -1
  for (let i = 1; i < ring.length; i++) {
    const d = (ring[i][0] - ring[0][0]) ** 2 + (ring[i][1] - ring[0][1]) ** 2
    if (d > best) {
      best = d
      far = i
    }
  }
  const a = simplifyOpen(ring.slice(0, far + 1), tolerance)
  const b = simplifyOpen([...ring.slice(far), ring[0]], tolerance)
  const out = [...a.slice(0, -1), ...b.slice(0, -1)]
  return out.length >= 3 ? out : [...ring]
}

function simplifyOpen(points: readonly [number, number][], tolerance: number): [number, number][] {
  if (points.length <= 2) return [...points]
  const keep = new Uint8Array(points.length)
  keep[0] = 1
  keep[points.length - 1] = 1
  const stack: [number, number][] = [[0, points.length - 1]]
  while (stack.length) {
    const [i, j] = stack.pop()!
    const [ax, ay] = points[i]
    const [bx, by] = points[j]
    const len = Math.hypot(bx - ax, by - ay)
    let worst = -1
    let at = -1
    for (let k = i + 1; k < j; k++) {
      const [px, py] = points[k]
      const d =
        len < 1e-9
          ? Math.hypot(px - ax, py - ay)
          : Math.abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / len
      if (d > worst) {
        worst = d
        at = k
      }
    }
    if (worst > tolerance && at > 0) {
      keep[at] = 1
      stack.push([i, at], [at, j])
    }
  }
  return points.filter((_, k) => keep[k])
}

/**
 * A ring without repeated points, spikes or straight-through corners (what snapping a traced
 * outline onto the drawing can leave), repeated until nothing changes.
 */
export function cleanRing(points: readonly Point2[], tolerance = 0.02): Point2[] {
  let ring = [...points]
  for (let pass = 0; pass < 8 && ring.length > 3; pass++) {
    const out: Point2[] = []
    for (let i = 0; i < ring.length; i++) {
      const prev = out.length ? out[out.length - 1] : ring[ring.length - 1]
      const p = ring[i]
      const next = ring[(i + 1) % ring.length]
      if (Math.hypot(p.x - prev.x, p.y - prev.y) <= tolerance) continue
      const ax = p.x - prev.x
      const ay = p.y - prev.y
      const bx = next.x - p.x
      const by = next.y - p.y
      const la = Math.hypot(ax, ay)
      const lb = Math.hypot(bx, by)
      // On the line from prev to next (straight on, or a spike back along it).
      if (lb > 1e-9 && Math.abs(ax * by - ay * bx) / (la * lb) < 1e-3) continue
      out.push(p)
    }
    if (out.length === ring.length || out.length < 3) {
      ring = out.length >= 3 ? out : ring
      break
    }
    ring = out
  }
  return ring
}

/**
 * Whether a ring is simple: no two sides that are not neighbours meet (cross, touch or overlap)
 * within `tolerance`. Rings of more than `maxPoints` corners are taken as they are.
 */
export function simpleRing(points: readonly Point2[], tolerance = 1e-3, maxPoints = 600): boolean {
  const n = points.length
  if (n < 3) return false
  if (n > maxPoints) return true
  for (let i = 0; i < n; i++) {
    const a = points[i]
    const b = points[(i + 1) % n]
    for (let k = i + 2; k < n; k++) {
      if (i === 0 && k === n - 1) continue
      const p = points[k]
      const q = points[(k + 1) % n]
      const d1 = turn(a, b, p)
      const d2 = turn(a, b, q)
      const d3 = turn(p, q, a)
      const d4 = turn(p, q, b)
      if (d1 * d2 < 0 && d3 * d4 < 0) return false
      if (
        pointSegmentDistance(p, a, b) <= tolerance ||
        pointSegmentDistance(q, a, b) <= tolerance ||
        pointSegmentDistance(a, p, q) <= tolerance ||
        pointSegmentDistance(b, p, q) <= tolerance
      )
        return false
    }
  }
  return true
}

/** The area of a ring (positive counterclockwise). */
export function ringArea(points: readonly Point2[]): number {
  let sum = 0
  for (let i = 0; i < points.length; i++) {
    const a = points[i]
    const b = points[(i + 1) % points.length]
    sum += a.x * b.y - b.x * a.y
  }
  return sum / 2
}

/** Whether `p` lies inside the ring (even–odd). */
export function ringHolds(points: readonly Point2[], p: Point2): boolean {
  let inside = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i]
    const b = points[j]
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x)
      inside = !inside
  }
  return inside
}

/** The box of points. */
export function pointsBox(points: readonly Point2[]): PdfBox {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of points) {
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  return { minX, minY, maxX, maxY }
}

/** The cell box (inclusive) of the cells `inside` holds, or null when none. */
export function cellBox(
  grid: CellGrid,
  inside: (i: number) => boolean,
): { c0: number; r0: number; c1: number; r1: number } | null {
  let c0 = grid.cols
  let r0 = grid.rows
  let c1 = -1
  let r1 = -1
  const n = grid.cols * grid.rows
  for (let i = 0; i < n; i++) {
    if (!inside(i)) continue
    const c = i % grid.cols
    const r = (i - c) / grid.cols
    if (c < c0) c0 = c
    if (c > c1) c1 = c
    if (r < r0) r0 = r
    if (r > r1) r1 = r
  }
  return c1 < 0 ? null : { c0, r0, c1, r1 }
}

/**
 * The parts of the cells `inside` holds, traced (`maskRings`) on a crop of the grid one cell
 * larger than their box, so the trace costs what the selection covers; page mm. `box`: the cell box
 * when already known (a face's).
 */
export function maskParts(
  grid: CellGrid,
  inside: Uint8Array | ((i: number) => boolean),
  toleranceCells = 1.2,
  box?: { c0: number; r0: number; c1: number; r1: number } | null,
): MaskPart[] {
  const test = typeof inside === 'function' ? inside : (i: number) => inside[i] !== 0
  const found = box === undefined ? cellBox(grid, test) : box
  if (!found) return []
  const c0 = Math.max(0, found.c0 - 1)
  const r0 = Math.max(0, found.r0 - 1)
  const c1 = Math.min(grid.cols - 1, found.c1 + 1)
  const r1 = Math.min(grid.rows - 1, found.r1 + 1)
  // One empty cell all around (outside the grid where the crop meets its edge), so empty runs
  // outside the selection reach the crop's border and only true holes stay holes.
  const cols = c1 - c0 + 3
  const rows = r1 - r0 + 3
  const crop: CellGrid = {
    box: {
      minX: grid.box.minX + (c0 - 1) * grid.cell,
      minY: grid.box.minY + (r0 - 1) * grid.cell,
      maxX: grid.box.minX + (c0 - 1 + cols) * grid.cell,
      maxY: grid.box.minY + (r0 - 1 + rows) * grid.cell,
    },
    cell: grid.cell,
    cols,
    rows,
  }
  const mask = new Uint8Array(cols * rows)
  for (let r = r0; r <= r1; r++)
    for (let c = c0; c <= c1; c++)
      if (test(r * grid.cols + c)) mask[(r - r0 + 1) * cols + (c - c0 + 1)] = 1
  return maskRings(crop, mask, toleranceCells)
}
