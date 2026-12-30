/**
 * Faces split at their necks: where a face of a face map (`./face-map.ts`) narrows to a door's
 * width between two wider bodies, it is cut by a **virtual door**, a straight segment across the
 * narrowest place, rasterised into the labels as a chord is. One module for Fill area and the rooms
 * pass (RM2). Pure, page mm, on the map's cells.
 *
 * - **Two grids:** the necks are found on a coarse grid of blocks about `coarseRealMm` (150 mm)
 *   real, a block an edge when any of its cells is (`coarseGrid`); the cuts are drawn and the faces
 *   labelled again on the map's own cells. A door 0.9 m wide is still six blocks across, and the
 *   flood costs a 4th to a 60th of the cells.
 * - **Which faces:** every coarse face large enough to be two rooms (twice `minRoomM2`), open or
 *   closed. The neck test below is the irregularity test: a face with no waist is left whole
 *   whatever its size, and a corridor with rooms off it can be under `maxRoomM2`. Faces over
 *   `maxRoomM2` and open faces are cut at the looser `largeNeckRatio` (they are never one room).
 * - **Distance transform** (`edgeDistance`): every free cell's distance to the nearest edge cell
 *   (lines, walls, chords, boundaries), a chamfer 3-4 transform in two passes (3 per side step,
 *   4 per diagonal). **The window's border is not an edge:** an open face goes on past the view,
 *   so its cells by the border are as wide as the drawing shows them, and the outside is not
 *   narrowed into false necks along the border.
 * - **Watershed with persistence** (`findNecks`): the free cells are flooded from the widest (the
 *   transform's peaks) down, a union-find of bodies. A cell where two bodies meet is their saddle
 *   `s` (the neck's half-width). They stay apart only when the neck (1) is at most `maxDoorRealMm`
 *   wide (free width `2·s − 1` cells: the transform counts to edge cell centres), (2) is at most
 *   `neckRatio` of the narrower body's peak and at least `minNeckDepthRealMm` narrower (an L-shaped
 *   room has no saddle at its inner corner: from its arms the transform rises monotonically into
 *   the corner, so the arms are one body; a plateau's noise is never deep enough), and (3) the
 *   narrower body is at least `minRoomWidthRealMm` wide somewhere (no wall cavities). Otherwise
 *   they join. Cells below a kept saddle go to whichever body reaches them first, so the bodies
 *   meet across the neck.
 * - **Plausible rooms:** a body smaller than `minRoomM2` joins the neighbour it meets at the
 *   highest saddle; two bodies that both reach the window's border join (only the piece holding
 *   the leak stays open).
 * - **Virtual doors:** each connected run of cells where two bodies meet is one neck, running
 *   square to the mean step across it. A run longer than `maxDoorSpan` door widths is no door (the
 *   bodies join). On the map's cells the door is the shortest run from edge to edge along the
 *   neck within a block either side of it (the narrowest place, jamb to jamb), drawn into the
 *   face's own cells (a supercover walk, no diagonal leaks). The split faces are labelled again
 *   (a scanline flood in their boxes): the largest piece keeps the face's label, the others take
 *   new ones. A door whose two sides came out as one piece (a cut that did not close) is dropped;
 *   its cells stay an edge.
 *
 * Cost (Block 6 views of 1834–2400 × 2400 cells, warm): 40–60 ms on top of the face map.
 */
import { PDF_FILL_AREA } from '../../config/pdf-policy'
import { PDF_ROOM_SPLIT } from '../../config/pdf-rooms-policy'
import type { Point2 } from '../../geometry/vec2'
import type { FaceInfo, FaceSegment } from './face-map'
import type { CellGrid } from './region-raster'

export interface RoomSplitOptions {
  /** Openings up to this wide are necks, real mm (RM3). */
  maxDoorRealMm: number
  /** Real mm per paper mm; null: `PDF_FILL_AREA.unscaledRatio`. */
  ratio: number | null
  /** Overrides of `PDF_ROOM_SPLIT` (tests). */
  policy?: Partial<typeof PDF_ROOM_SPLIT>
}

/** A face map's labelling, split. */
export interface RoomSplit {
  /**
   * Per cell, as `FaceMap.labels`: −1 on an edge (now also on virtual doors). The map's own array
   * when nothing was split, else a new one.
   */
  labels: Int32Array
  /** By label: the faces not split as they were, the pieces of split faces recounted. */
  faces: FaceInfo[]
  /** The cuts, page mm. */
  virtualDoors: FaceSegment[]
}

/** The cells a split reads: a face map's grid, labels and faces. */
export interface SplittableMap extends CellGrid {
  labels: Int32Array
  faces: readonly FaceInfo[]
}

/** Chamfer steps: side and diagonal. */
const SIDE = 3
const DIAGONAL = 4
const FAR = 65535

/**
 * Each cell's chamfer distance to the nearest edge cell (`labels` < 0), in thirds of a cell; the
 * border is not an edge (see the file comment). `FAR` where no edge is in reach.
 */
export function edgeDistance(labels: Int32Array, cols: number, rows: number): Uint16Array {
  const n = cols * rows
  const d = new Uint16Array(n)
  for (let i = 0; i < n; i++) d[i] = labels[i] < 0 ? 0 : FAR
  for (let r = 0; r < rows; r++) {
    const row = r * cols
    for (let c = 0; c < cols; c++) {
      const i = row + c
      let v = d[i]
      if (!v) continue
      if (c > 0 && d[i - 1] + SIDE < v) v = d[i - 1] + SIDE
      if (r > 0) {
        const up = i - cols
        if (d[up] + SIDE < v) v = d[up] + SIDE
        if (c > 0 && d[up - 1] + DIAGONAL < v) v = d[up - 1] + DIAGONAL
        if (c < cols - 1 && d[up + 1] + DIAGONAL < v) v = d[up + 1] + DIAGONAL
      }
      d[i] = v
    }
  }
  for (let r = rows - 1; r >= 0; r--) {
    const row = r * cols
    for (let c = cols - 1; c >= 0; c--) {
      const i = row + c
      let v = d[i]
      if (!v) continue
      if (c < cols - 1 && d[i + 1] + SIDE < v) v = d[i + 1] + SIDE
      if (r < rows - 1) {
        const down = i + cols
        if (d[down] + SIDE < v) v = d[down] + SIDE
        if (c < cols - 1 && d[down + 1] + DIAGONAL < v) v = d[down + 1] + DIAGONAL
        if (c > 0 && d[down - 1] + DIAGONAL < v) v = d[down - 1] + DIAGONAL
      }
      d[i] = v
    }
  }
  return d
}

/** Union-find of bodies with their peak and whether they reach the border. */
class Bodies {
  readonly parent: number[] = []
  readonly peak: number[] = []
  readonly area: number[] = []
  readonly open: boolean[] = []
  /** Saddles between bodies kept apart: `pairKey` → highest saddle. */
  readonly passes = new Map<number, number>()

  add(peak: number): number {
    const id = this.parent.length
    this.parent.push(id)
    this.peak.push(peak)
    this.area.push(0)
    this.open.push(false)
    return id
  }

  find(a: number): number {
    const parent = this.parent
    let root = a
    while (parent[root] !== root) root = parent[root]
    while (parent[a] !== root) {
      const next = parent[a]
      parent[a] = root
      a = next
    }
    return root
  }

  /** Joins `b` into `a` (both roots); `a` stays the root. */
  join(a: number, b: number): void {
    if (a === b) return
    this.parent[b] = a
    this.peak[a] = Math.max(this.peak[a], this.peak[b])
    this.area[a] += this.area[b]
    this.open[a] ||= this.open[b]
  }
}

const pairKey = (a: number, b: number) => (a < b ? a * 2 ** 26 + b : b * 2 ** 26 + a)
const pairOf = (key: number): [number, number] => [Math.floor(key / 2 ** 26), key % 2 ** 26]

/** The coarse grid the necks are found on: a cell per `k` × `k` cells of the map. */
interface CoarseGrid extends CellGrid {
  /** −1 where any cell of the block is an edge; else its 4-connected component. */
  labels: Int32Array
  /** By component: its cells and whether it reaches the border. */
  faces: { cellCount: number; open: boolean }[]
}

/** The map's edges on blocks of `k` × `k` cells, its free blocks labelled (see the file comment). */
export function coarseGrid(map: SplittableMap, k: number): CoarseGrid {
  const cols = Math.ceil(map.cols / k)
  const rows = Math.ceil(map.rows / k)
  const labels = new Int32Array(cols * rows)
  // −2 edge, −1 free and not yet labelled.
  labels.fill(-1)
  const fine = map.labels
  for (let r = 0, i = 0; r < map.rows; r++) {
    const row = Math.floor(r / k) * cols
    for (let c = 0, block = row, step = 0; c < map.cols; c++, i++) {
      if (fine[i] < 0) labels[block] = -2
      if (++step === k) {
        step = 0
        block++
      }
    }
  }
  const faces: { cellCount: number; open: boolean }[] = []
  const stack = new Int32Array(labels.length)
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] !== -1) continue
    const id = faces.length
    let sp = 0
    let count = 0
    let open = false
    labels[i] = id
    stack[sp++] = i
    while (sp) {
      const j = stack[--sp]
      count++
      const c = j % cols
      const r = (j - c) / cols
      if (c === 0 || r === 0 || c === cols - 1 || r === rows - 1) open = true
      if (c > 0 && labels[j - 1] === -1) (labels[j - 1] = id), (stack[sp++] = j - 1)
      if (c < cols - 1 && labels[j + 1] === -1) (labels[j + 1] = id), (stack[sp++] = j + 1)
      if (r > 0 && labels[j - cols] === -1) (labels[j - cols] = id), (stack[sp++] = j - cols)
      if (r < rows - 1 && labels[j + cols] === -1) (labels[j + cols] = id), (stack[sp++] = j + cols)
    }
    faces.push({ cellCount: count, open })
  }
  for (let i = 0; i < labels.length; i++) if (labels[i] === -2) labels[i] = -1
  return { box: map.box, cell: map.cell * k, cols, rows, labels, faces }
}

/** What the neck test reads, in the grid's cells (see the file comment). */
interface NeckRules {
  maxDoorRealMm: number
  /** Real mm per paper mm. */
  ratio: number
  policy: typeof PDF_ROOM_SPLIT
}

/** A neck found: a straight run across it, page mm, not yet carried on to the edges. */
interface Neck {
  a: Point2
  b: Point2
}

/** The necks of a grid's faces: the transform, the flood, plausible rooms and the doors' runs. */
export function findNecks(
  grid: CellGrid & { labels: Int32Array; faces: readonly { cellCount: number; open: boolean }[] },
  rules: NeckRules,
): Neck[] {
  const { policy, ratio } = rules
  const { cols, rows, cell, labels, faces } = grid
  const n = cols * rows
  const cellReal = cell * ratio
  const cellM2 = (cellReal / 1000) ** 2
  const minRoomCells = policy.minRoomM2 / cellM2
  const maxRoomCells = policy.maxRoomM2 / cellM2
  // In thirds of a cell (the transform's unit).
  const toUnits = (realMm: number) => (realMm / cellReal) * SIDE
  /** The widest saddle cut: a free width of `2·s − 1` cells up to the door. */
  const maxSaddle = (toUnits(rules.maxDoorRealMm) + SIDE) / 2
  const minDepth = Math.max(toUnits(policy.minNeckDepthRealMm), SIDE)
  const minPeak = toUnits(policy.minRoomWidthRealMm) / 2

  // Faces examined: large enough to be two rooms.
  const examined = new Uint8Array(faces.length)
  const loose = new Uint8Array(faces.length)
  let any = false
  faces.forEach((face, label) => {
    if (face.cellCount < 2 * minRoomCells) return
    examined[label] = 1
    loose[label] = face.open || face.cellCount > maxRoomCells ? 1 : 0
    any = true
  })
  if (!any) return []

  const dist = edgeDistance(labels, cols, rows)
  // Bucket sort of the examined cells, widest first.
  let top = 0
  for (let i = 0; i < n; i++) {
    const label = labels[i]
    if (label >= 0 && examined[label] && dist[i] > top) top = dist[i]
  }
  const counts = new Int32Array(top + 2)
  let total = 0
  for (let i = 0; i < n; i++) {
    const label = labels[i]
    if (label >= 0 && examined[label]) {
      counts[top - dist[i]]++
      total++
    }
  }
  for (let k = 0, sum = 0; k < counts.length; k++) {
    const v = counts[k]
    counts[k] = sum
    sum += v
  }
  const order = new Int32Array(total)
  for (let i = 0; i < n; i++) {
    const label = labels[i]
    if (label >= 0 && examined[label]) order[counts[top - dist[i]]++] = i
  }

  // The flood.
  const bodies = new Bodies()
  const body = new Int32Array(n).fill(-1)
  const roots = [0, 0, 0, 0]
  const neighbours = [0, 0, 0, 0]
  const cuts = (s: number, a: number, b: number, isLoose: boolean) => {
    const low = Math.min(bodies.peak[a], bodies.peak[b])
    return (
      s <= maxSaddle &&
      low >= minPeak &&
      low - s >= minDepth &&
      s <= (isLoose ? policy.largeNeckRatio : policy.neckRatio) * low
    )
  }
  for (let k = 0; k < total; k++) {
    const i = order[k]
    const s = dist[i]
    const c = i % cols
    const r = (i - c) / cols
    let m = 0
    if (c > 0) neighbours[m++] = i - 1
    if (c < cols - 1) neighbours[m++] = i + 1
    if (r > 0) neighbours[m++] = i - cols
    if (r < rows - 1) neighbours[m++] = i + cols
    let found = 0
    for (let q = 0; q < m; q++) {
      const b = body[neighbours[q]]
      if (b < 0) continue
      const root = bodies.find(b)
      let seen = false
      for (let p = 0; p < found; p++) if (roots[p] === root) seen = true
      if (!seen) roots[found++] = root
    }
    let main: number
    if (!found) main = bodies.add(s)
    else {
      // Widest body first; each other one is cut from it or joins it.
      for (let p = 1; p < found; p++)
        for (let q = p; q > 0 && bodies.peak[roots[q]] > bodies.peak[roots[q - 1]]; q--) {
          const t = roots[q]
          roots[q] = roots[q - 1]
          roots[q - 1] = t
        }
      main = roots[0]
      const isLoose = loose[labels[i]] === 1
      for (let p = 1; p < found; p++) {
        const other = roots[p]
        if (cuts(s, main, other, isLoose)) {
          const key = pairKey(main, other)
          if (!((bodies.passes.get(key) ?? -1) >= s)) bodies.passes.set(key, s)
        } else bodies.join(main, other)
      }
    }
    body[i] = main
    bodies.area[main]++
    if (c === 0 || r === 0 || c === cols - 1 || r === rows - 1) bodies.open[main] = true
  }

  // Plausible rooms: the passes between roots, then small bodies and open pairs join.
  const adjacency = new Map<number, Map<number, number>>()
  const link = (a: number, b: number, s: number) => {
    if (a === b) return
    let row = adjacency.get(a)
    if (!row) adjacency.set(a, (row = new Map()))
    if ((row.get(b) ?? -1) < s) row.set(b, s)
  }
  for (const [key, s] of bodies.passes) {
    const [a, b] = pairOf(key)
    const ra = bodies.find(a)
    const rb = bodies.find(b)
    link(ra, rb, s)
    link(rb, ra, s)
  }
  if (!adjacency.size) return []
  const merge = (keep: number, gone: number) => {
    bodies.join(keep, gone)
    const row = adjacency.get(gone)
    adjacency.delete(gone)
    for (const [other, s] of row ?? []) {
      adjacency.get(other)?.delete(gone)
      if (other === keep) continue
      link(keep, other, s)
      link(other, keep, s)
    }
    adjacency.get(keep)?.delete(keep)
  }
  const small = (a: number) => bodies.area[a] < minRoomCells || bodies.peak[a] < minPeak
  for (let changed = true; changed; ) {
    changed = false
    const pending = [...adjacency.keys()].sort((a, b) => bodies.area[a] - bodies.area[b])
    for (const a of pending) {
      const row = adjacency.get(a)
      if (!row?.size) continue
      let best = -1
      let bestPass = -1
      for (const [b, s] of row)
        if ((small(a) || (bodies.open[a] && bodies.open[b])) && s > bestPass) {
          bestPass = s
          best = b
        }
      if (best < 0) continue
      merge(best, a)
      changed = true
    }
  }

  // The runs of cells where two bodies meet, with the step across (from the body of the lower id
  // to the other) summed per cell: the door runs square to it.
  const pairs: number[] = []
  const pairIds = new Map<number, number>()
  const meet = new Int32Array(n).fill(-1)
  const across = new Float32Array(2 * n)
  const meeting = (i: number, j: number, dx: number, dy: number) => {
    if (body[j] < 0) return
    const a = bodies.find(body[i])
    const b = bodies.find(body[j])
    if (a === b) return
    const key = pairKey(a, b)
    let id = pairIds.get(key)
    if (id === undefined) {
      id = pairs.length
      pairIds.set(key, id)
      pairs.push(key)
    }
    const sign = a < b ? 1 : -1
    meet[i] = id
    meet[j] = id
    across[2 * i] += sign * dx
    across[2 * i + 1] += sign * dy
    across[2 * j] += sign * dx
    across[2 * j + 1] += sign * dy
  }
  for (let k = 0; k < total; k++) {
    const i = order[k]
    if (i % cols < cols - 1) meeting(i, i + 1, 1, 0)
    if (i + cols < n) meeting(i, i + cols, 0, 1)
  }
  if (!pairs.length) return []
  const maxSpan = (policy.maxDoorSpan * rules.maxDoorRealMm) / ratio + 2 * cell
  const found: (Neck & { pair: number })[] = []
  const tooLong = new Set<number>()
  const visited = new Uint8Array(n)
  const run: number[] = []
  for (let k = 0; k < total; k++) {
    const start = order[k]
    if (meet[start] < 0 || visited[start]) continue
    const pair = meet[start]
    run.length = 0
    run.push(start)
    visited[start] = 1
    let sx = 0
    let sy = 0
    let cx = 0
    let cy = 0
    for (let q = 0; q < run.length; q++) {
      const i = run[q]
      const c = i % cols
      const r = (i - c) / cols
      sx += across[2 * i]
      sy += across[2 * i + 1]
      cx += c
      cy += r
      for (let dr = -1; dr <= 1; dr++)
        for (let dc = -1; dc <= 1; dc++) {
          const cc = c + dc
          const rr = r + dr
          if (cc < 0 || rr < 0 || cc >= cols || rr >= rows) continue
          const j = rr * cols + cc
          if (!visited[j] && meet[j] === pair) {
            visited[j] = 1
            run.push(j)
          }
        }
    }
    // Square to the mean step across, through the run's middle, as long as the run.
    const norm = Math.hypot(sx, sy) || 1
    const ux = -sy / norm
    const uy = sx / norm
    cx /= run.length
    cy /= run.length
    let lo = 0
    let hi = 0
    for (const i of run) {
      const c = i % cols
      const t = (c - cx) * ux + ((i - c) / cols - cy) * uy
      if (t < lo) lo = t
      if (t > hi) hi = t
    }
    if ((hi - lo) * cell > maxSpan) {
      tooLong.add(pair)
      continue
    }
    const at = (t: number): Point2 => ({
      x: grid.box.minX + (cx + 0.5 + t * ux) * cell,
      y: grid.box.minY + (cy + 0.5 + t * uy) * cell,
    })
    found.push({ pair, a: at(lo - 0.5), b: at(hi + 0.5) })
  }
  // A pair with a run too long for a door is one room.
  for (const pair of tooLong) {
    const [a, b] = pairOf(pairs[pair])
    const ra = bodies.find(a)
    const rb = bodies.find(b)
    if (ra !== rb) bodies.join(ra, rb)
  }
  return found
    .filter((neck) => {
      const [a, b] = pairOf(pairs[neck.pair])
      return bodies.find(a) !== bodies.find(b)
    })
    .map(({ a, b }) => ({ a, b }))
}

/** A labelling's faces split at their necks (see the file comment). */
export function splitAtNecks(map: SplittableMap, options: RoomSplitOptions): RoomSplit {
  const policy = { ...PDF_ROOM_SPLIT, ...options.policy }
  const { cols, rows, cell } = map
  const none = (): RoomSplit => ({ labels: map.labels, faces: [...map.faces], virtualDoors: [] })
  if (!(options.maxDoorRealMm > 0) || !map.faces.length) return none()
  const ratio = options.ratio && options.ratio > 0 ? options.ratio : PDF_FILL_AREA.unscaledRatio
  const k = Math.max(1, Math.floor(policy.coarseRealMm / (cell * ratio)))
  const necks = findNecks(coarseGrid(map, k), {
    maxDoorRealMm: options.maxDoorRealMm,
    ratio,
    policy,
  })
  if (!necks.length) return none()
  const labels = map.labels.slice()
  const faces = map.faces.map((face) => ({ ...face, box: { ...face.box } }))

  // Each neck on the map's cells: from its middle along it to the face's edges either way.
  const cellOf = (p: Point2) => {
    const c = Math.floor((p.x - map.box.minX) / cell)
    const r = Math.floor((p.y - map.box.minY) / cell)
    return c >= 0 && r >= 0 && c < cols && r < rows ? r * cols + c : -1
  }
  /** The free cell nearest `p` within `radius` cells, or −1. */
  const freeNear = (p: Point2, radius: number) => {
    const c0 = Math.floor((p.x - map.box.minX) / cell)
    const r0 = Math.floor((p.y - map.box.minY) / cell)
    for (let d = 0; d <= radius; d++)
      for (let dr = -d; dr <= d; dr++)
        for (let dc = -d; dc <= d; dc++) {
          if (Math.max(Math.abs(dr), Math.abs(dc)) !== d) continue
          const c = c0 + dc
          const r = r0 + dr
          if (c < 0 || r < 0 || c >= cols || r >= rows) continue
          if (labels[r * cols + c] >= 0) return r * cols + c
        }
    return -1
  }
  const cut: number[] = []
  const doors: { a: Point2; b: Point2; mid: Point2; nx: number; ny: number }[] = []
  for (const neck of necks) {
    const length = Math.hypot(neck.b.x - neck.a.x, neck.b.y - neck.a.y)
    if (length < 1e-9) continue
    const ux = (neck.b.x - neck.a.x) / length
    const uy = (neck.b.y - neck.a.y) / length
    const start = freeNear({ x: (neck.a.x + neck.b.x) / 2, y: (neck.a.y + neck.b.y) / 2 }, k + 1)
    if (start < 0) continue
    const face = labels[start]
    const sc = start % cols
    const centre = {
      x: map.box.minX + (sc + 0.5) * cell,
      y: map.box.minY + ((start - sc) / cols + 0.5) * cell,
    }
    const steps = Math.ceil((length / 2 + 2 * k * cell) / (cell * 0.5)) + 4
    const toEdge = (from: Point2, sx: number, sy: number): Point2 | null => {
      for (let step = 1; step <= steps; step++) {
        const p = { x: from.x + sx * step * cell * 0.5, y: from.y + sy * step * cell * 0.5 }
        const i = cellOf(p)
        if (i < 0 || labels[i] !== face) return p
      }
      return null
    }
    // The narrowest place within a block either side: the shortest run across from edge to edge.
    let best: { a: Point2; b: Point2; mid: Point2; length: number } | null = null
    for (let o = 0; o <= 2 * k + 2; o++) {
      const offset = (o % 2 ? 1 : -1) * Math.ceil(o / 2)
      const mid = { x: centre.x - uy * offset * cell, y: centre.y + ux * offset * cell }
      const at = cellOf(mid)
      if (at < 0 || labels[at] !== face) continue
      const a = toEdge(mid, -ux, -uy)
      const b = toEdge(mid, ux, uy)
      if (!a || !b) continue
      const span = Math.hypot(b.x - a.x, b.y - a.y)
      if (!best || span < best.length - cell * 0.25) best = { a, b, mid, length: span }
    }
    if (!best) continue
    const { a, b, mid } = best
    drawCut(map, labels, cut, face, a, b)
    doors.push({ a, b, mid, nx: -uy, ny: ux })
  }
  if (!doors.length) return none()

  // Each split face labelled again without its doors' cells: a scanline flood inside its box,
  // a piece's cells marked −2 − piece while flooding and kept as runs along rows.
  const split = new Set<number>()
  for (const i of cut)
    if (labels[i] >= 0) {
      split.add(labels[i])
      labels[i] = -1
    }
  const pieces: { face: number; runs: number[]; info: FaceInfo }[] = []
  const seeds: number[] = []
  for (const face of split) {
    const box = faces[face].box
    const c0 = Math.max(0, Math.floor((box.minX - map.box.minX) / cell + 1e-6))
    const r0 = Math.max(0, Math.floor((box.minY - map.box.minY) / cell + 1e-6))
    const c1 = Math.min(cols - 1, Math.ceil((box.maxX - map.box.minX) / cell - 1e-6) - 1)
    const r1 = Math.min(rows - 1, Math.ceil((box.maxY - map.box.minY) / cell - 1e-6) - 1)
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        if (labels[r * cols + c] !== face) continue
        const mark = -2 - pieces.length
        const runs: number[] = []
        let count = 0
        let open = false
        let minC = cols
        let minR = rows
        let maxC = -1
        let maxR = -1
        seeds.length = 0
        seeds.push(r * cols + c)
        while (seeds.length) {
          const seed = seeds.pop()!
          if (labels[seed] !== face) continue
          const sr = (seed / cols) | 0
          const row = sr * cols
          let left = seed - row
          let right = left
          while (left > 0 && labels[row + left - 1] === face) left--
          while (right < cols - 1 && labels[row + right + 1] === face) right++
          labels.fill(mark, row + left, row + right + 1)
          runs.push(row + left, row + right + 1)
          count += right - left + 1
          if (left < minC) minC = left
          if (right > maxC) maxC = right
          if (sr < minR) minR = sr
          if (sr > maxR) maxR = sr
          if (left === 0 || right === cols - 1 || sr === 0 || sr === rows - 1) open = true
          for (const next of [sr - 1, sr + 1]) {
            if (next < 0 || next >= rows) continue
            const base = next * cols
            let inside = false
            for (let x = left; x <= right; x++) {
              const here = labels[base + x] === face
              if (here && !inside) seeds.push(base + x)
              inside = here
            }
          }
        }
        pieces.push({
          face,
          runs,
          info: {
            cellCount: count,
            open,
            box: {
              minX: map.box.minX + minC * cell,
              minY: map.box.minY + minR * cell,
              maxX: map.box.minX + (maxC + 1) * cell,
              maxY: map.box.minY + (maxR + 1) * cell,
            },
          },
        })
      }
  }
  // The largest piece of a face keeps its label; the others take new ones.
  const largest = new Map<number, number>()
  pieces.forEach((piece, id) => {
    const best = largest.get(piece.face)
    if (best === undefined || piece.info.cellCount > pieces[best].info.cellCount)
      largest.set(piece.face, id)
  })
  for (const [id, piece] of pieces.entries()) {
    let label = piece.face
    if (largest.get(piece.face) === id) faces[label] = piece.info
    else {
      label = faces.length
      faces.push(piece.info)
    }
    for (let q = 0; q < piece.runs.length; q += 2)
      labels.fill(label, piece.runs[q], piece.runs[q + 1])
  }

  // A door whose two sides came out as one piece did not close: dropped (its cells stay an edge).
  const side = (door: (typeof doors)[number], sign: number) => {
    for (let d = 1; d <= 2 * k + 3; d++) {
      const i = cellOf({
        x: door.mid.x + sign * door.nx * d * cell,
        y: door.mid.y + sign * door.ny * d * cell,
      })
      if (i >= 0 && labels[i] >= 0) return labels[i]
    }
    return -1
  }
  const virtualDoors: FaceSegment[] = []
  for (const door of doors) {
    const left = side(door, -1)
    const right = side(door, 1)
    if (left >= 0 && right >= 0 && left !== right) virtualDoors.push({ a: door.a, b: door.b })
  }
  return { labels, faces, virtualDoors }
}

/** Lists the cells of `face` the segment a→b passes through (a supercover walk). */
function drawCut(
  map: CellGrid,
  labels: Int32Array,
  cut: number[],
  face: number,
  a: Point2,
  b: Point2,
): void {
  const { cols, rows, cell } = map
  const x0 = (a.x - map.box.minX) / cell
  const y0 = (a.y - map.box.minY) / cell
  const x1 = (b.x - map.box.minX) / cell
  const y1 = (b.y - map.box.minY) / cell
  let c = Math.floor(x0)
  let r = Math.floor(y0)
  const ec = Math.floor(x1)
  const er = Math.floor(y1)
  const stepC = x1 > x0 ? 1 : -1
  const stepR = y1 > y0 ? 1 : -1
  const dx = Math.abs(x1 - x0)
  const dy = Math.abs(y1 - y0)
  const tDeltaX = dx > 1e-12 ? 1 / dx : Infinity
  const tDeltaY = dy > 1e-12 ? 1 / dy : Infinity
  let tMaxX = dx > 1e-12 ? (stepC > 0 ? c + 1 - x0 : x0 - c) * tDeltaX : Infinity
  let tMaxY = dy > 1e-12 ? (stepR > 0 ? r + 1 - y0 : y0 - r) * tDeltaY : Infinity
  const mark = (cc: number, rr: number) => {
    if (cc < 0 || rr < 0 || cc >= cols || rr >= rows) return
    const i = rr * cols + cc
    if (labels[i] === face) cut.push(i)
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
