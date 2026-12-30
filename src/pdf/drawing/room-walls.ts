/**
 * Wall evidence for the rooms pass: a face map (`./face-map.ts`) takes every solid line for an
 * edge, so a dimension's witness lines, a match line, a floor joint, a counter or a tree outside
 * cut the plan into faces that are no rooms. Here each stretch between two faces is looked at for a
 * **wall**, and faces with none between them are joined; what is then open to the outside of the
 * drawing is outside. Pure, page mm.
 *
 * - **Wall cells** (`wallCells`): between the two faces of a wall body (`PageEdges.wallBodies`), a
 *   solid fill (poché) and its straight outline, and a door's jamb line. A plan drawn with single
 *   lines (few wall bodies along its faces) has no such evidence: it is left as it is.
 * - **Contacts:** along every row and column, where one face ends and another begins. One cell of
 *   plain line between them is **weak**. A wall cell or lines side by side over more than
 *   `plainCells` (glazing, a sliding panel) is **strong**. A chord, a virtual door and a slanted
 *   line's steps are a **guess**: they keep two rooms apart but are no wall to the outside. Faces narrower than `partitionRealMm` stand
 *   for the partition they lie in and are never joined.
 * - **Joining:** the pair with the largest weak share of the smaller face's boundary first, while it
 *   is at least `joinShare` (`clearJoinShare` with nothing but plain line between them, a joint
 *   across a corridor). Two faces that both hold a room tag stay apart. All open faces are one,
 *   the outside, which takes a face from `outsideShare` (`outsideTaggedShare` with a tag).
 * - **Two tags in one face** (`splitBetweenTags`): two rooms, whatever the lines say (a glass wall
 *   drawn too faint to be an edge). The face is cut at the narrowest place on the widest way from
 *   one tag to the other, when it does narrow there; an open plan stays one room.
 * - The lines inside a joined face become its cells, so its outline runs along its walls only.
 */
import { PDF_DETECT_ROOMS } from '../../config/pdf-policy'
import { PDF_ROOM_SPLIT, PDF_ROOM_WALLS } from '../../config/pdf-rooms-policy'
import type { Point2 } from '../../geometry/vec2'
import { isSolidObjectFill } from '../../integrations/pdf/linework'
import { EDGE_CLASS } from './edge-classes'
import { cellAt, type FaceInfo, type FaceMap, type FaceSegment } from './face-map'
import type { PageEdges } from './regions'
import { RegionRaster } from './region-raster'
import { edgeDistance } from './room-split'
import type { WallBody } from './wall-bodies'

const W = PDF_ROOM_WALLS

/** What a cell of a face map holds of a wall. */
export const WALL_CELL = Object.freeze({ none: 0, wall: 1, fill: 2, guess: 3 })

export interface RoomWalls {
  /** The map with its faces joined (the same map when nothing was). */
  map: FaceMap
  /** By label: the share of the face's boundary on walls rather than plain lines; null: no evidence read. */
  wallShare: Float32Array | null
  /** By label: the share of the face's cells inside a solid fill. */
  fillShare: Float32Array
}

/**
 * The cells of a map between the two faces of a wall body, half a cell beyond each face so a cavity
 * face's cells next to its lines count.
 */
export function wallBodyCells(
  map: FaceMap,
  bodies: readonly WallBody[],
  out = new Uint8Array(map.cols * map.rows),
): Uint8Array {
  const { cols, rows, cell, box } = map
  const w = map.window
  for (const body of bodies) {
    const [f0, f1] = body.faces
    const pts = [f0.a, f0.b, f1.a, f1.b]
    const minX = Math.min(...pts.map((p) => p.x))
    const maxX = Math.max(...pts.map((p) => p.x))
    const minY = Math.min(...pts.map((p) => p.y))
    const maxY = Math.max(...pts.map((p) => p.y))
    if (maxX < w.minX || minX > w.maxX || maxY < w.minY || minY > w.maxY) continue
    const length = Math.hypot(f0.b.x - f0.a.x, f0.b.y - f0.a.y)
    if (length < 1e-9) continue
    const u = { x: (f0.b.x - f0.a.x) / length, y: (f0.b.y - f0.a.y) / length }
    const nrm = { x: -u.y, y: u.x }
    const o1 = (f1.a.x - f0.a.x) * nrm.x + (f1.a.y - f0.a.y) * nrm.y
    const lo = Math.min(0, o1) - cell / 2
    const hi = Math.max(0, o1) + cell / 2
    const c0 = Math.max(0, Math.floor((minX - box.minX) / cell) - 1)
    const c1 = Math.min(cols - 1, Math.floor((maxX - box.minX) / cell) + 1)
    const r0 = Math.max(0, Math.floor((minY - box.minY) / cell) - 1)
    const r1 = Math.min(rows - 1, Math.floor((maxY - box.minY) / cell) + 1)
    for (let r = r0; r <= r1; r++)
      for (let c = c0; c <= c1; c++) {
        const x = box.minX + (c + 0.5) * cell - f0.a.x
        const y = box.minY + (r + 0.5) * cell - f0.a.y
        const t = x * u.x + y * u.y
        const o = x * nrm.x + y * nrm.y
        if (t >= 0 && t <= length && o >= lo && o <= hi) out[r * cols + c] = WALL_CELL.wall
      }
  }
  return out
}

/** Marks the cells inside the page's solid fills (even-odd over each filled path's segments). */
function fillCells(map: FaceMap, edges: PageEdges, out: Uint8Array): void {
  const { paths, coords: c } = edges.linework
  if (!paths) return
  const { cols, rows, cell, box } = map
  for (let p = 0; p < paths.count; p++) {
    const count = paths.segmentCount[p]
    const fill = paths.styles[paths.style[p]].fill
    if (count < 3 || !fill || !isSolidObjectFill(fill)) continue
    const first = paths.firstSegment[p]
    if (edges.classes[first] === EDGE_CLASS.hatch) continue
    let minY = Infinity
    let maxY = -Infinity
    for (let s = first; s < first + count; s++) {
      minY = Math.min(minY, c[4 * s + 1], c[4 * s + 3])
      maxY = Math.max(maxY, c[4 * s + 1], c[4 * s + 3])
    }
    const r0 = Math.max(0, Math.floor((minY - box.minY) / cell))
    const r1 = Math.min(rows - 1, Math.floor((maxY - box.minY) / cell))
    if (r1 < r0) continue
    // Each segment crosses its own rows only.
    const crossings: number[][] = Array.from({ length: r1 - r0 + 1 }, () => [])
    for (let s = first; s < first + count; s++) {
      const ay = c[4 * s + 1]
      const by = c[4 * s + 3]
      if (ay === by) continue
      const from = Math.max(r0, Math.ceil((Math.min(ay, by) - box.minY) / cell - 0.5))
      const to = Math.min(r1, Math.ceil((Math.max(ay, by) - box.minY) / cell - 0.5) - 1)
      for (let r = from; r <= to; r++) {
        const t = (box.minY + (r + 0.5) * cell - ay) / (by - ay)
        crossings[r - r0].push(c[4 * s] + t * (c[4 * s + 2] - c[4 * s]))
      }
    }
    crossings.forEach((xs, k) => {
      xs.sort((a, b) => a - b)
      for (let i = 0; i + 1 < xs.length; i += 2) {
        const c0 = Math.max(0, Math.ceil((xs[i] - box.minX) / cell - 0.5))
        const c1 = Math.min(cols - 1, Math.floor((xs[i + 1] - box.minX) / cell - 0.5))
        for (let q = c0; q <= c1; q++) out[(k + r0) * cols + q] = WALL_CELL.fill
      }
    })
  }
}

/** What each cell holds of a wall (`WALL_CELL`; see the file comment). */
export function wallCells(map: FaceMap, edges: PageEdges, ratio: number): Uint8Array {
  const out = new Uint8Array(map.cols * map.rows)
  fillCells(map, edges, out)
  wallBodyCells(map, edges.wallBodies(), out)
  const raster = new RegionRaster(map.box, map.cell, Math.max(map.cols, map.rows))
  const c = edges.linework.coords
  for (const s of edges.index.query(map.window)) {
    // A fill's straight outline; not the ragged one of a tree.
    if (edges.classes[s] !== EDGE_CLASS.wall) continue
    const a = { x: c[4 * s], y: c[4 * s + 1] }
    const b = { x: c[4 * s + 2], y: c[4 * s + 3] }
    if (Math.hypot(b.x - a.x, b.y - a.y) * ratio >= W.minFillEdgeRealMm)
      raster.segment(a, b, WALL_CELL.wall)
  }
  for (const line of [...map.extensions, ...map.chords, ...map.virtualDoors])
    raster.segment(line.a, line.b, WALL_CELL.guess)
  for (const door of edges.doors) raster.segment(door.jamb.a, door.jamb.b, WALL_CELL.wall)
  if (raster.cols === map.cols && raster.rows === map.rows)
    for (let i = 0; i < out.length; i++) if (raster.walls[i] && !out[i]) out[i] = raster.walls[i]
  return out
}

/**
 * Specks per paper mm² over each face (a concrete wall's stipple): small symbol clusters whose
 * middles lie in it.
 */
export function stippleOf(map: FaceMap, edges: PageEdges): Float64Array {
  const out = new Float64Array(map.faces.length)
  for (const cluster of edges.clusters) {
    const b = cluster.box
    const size = Math.max(b.maxX - b.minX, b.maxY - b.minY)
    if (cluster.symbol === null || size > PDF_DETECT_ROOMS.stippleMaxMm) continue
    const i = cellAt(map, { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 })
    if (i >= 0 && map.labels[i] >= 0) out[map.labels[i]]++
  }
  map.faces.forEach((face, f) => {
    out[f] /= Math.max(1, face.cellCount) * map.cell * map.cell
  })
  return out
}

/**
 * By label: the share of a face's boundary with a wall body or a door behind it, looked for up to
 * `enclosedReachRealMm` past the edge, along rows and columns. Paving, planting and roof falls are
 * bounded by lines and fills, a room by walls.
 */
export function enclosedShares(map: FaceMap, edges: PageEdges, ratio: number): Float32Array {
  const { cols, rows, labels, cell } = map
  const walls = wallBodyCells(map, edges.wallBodies())
  const raster = new RegionRaster(map.box, cell, Math.max(cols, rows))
  for (const door of edges.doors) raster.segment(door.jamb.a, door.jamb.b)
  if (raster.cols === cols && raster.rows === rows)
    for (let i = 0; i < walls.length; i++) if (raster.walls[i]) walls[i] = WALL_CELL.wall
  const reach = Math.max(2, Math.round(W.enclosedReachRealMm / (cell * ratio)))
  const all = new Float32Array(map.faces.length)
  const held = new Float32Array(map.faces.length)
  const look = (i: number, step: number, room: number) => {
    const label = labels[i]
    all[label]++
    for (let k = 1; k <= Math.min(reach, room); k++)
      if (walls[i + k * step]) {
        held[label]++
        return
      }
  }
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c
      const label = labels[i]
      if (label < 0) continue
      if (c + 1 < cols && labels[i + 1] !== label) look(i, 1, cols - 1 - c)
      if (c && labels[i - 1] !== label) look(i, -1, c)
      if (r + 1 < rows && labels[i + cols] !== label) look(i, cols, rows - 1 - r)
      if (r && labels[i - cols] !== label) look(i, -cols, r)
    }
  return held.map((n, f) => n / Math.max(1, all[f]))
}

/** Between two faces: cells of plain line, of a guessed closing (chord, virtual door), of wall. */
interface Contact {
  weak: number
  guess: number
  strong: number
}

/** The largest-first queue of joins (stale entries are skipped by their stamps). */
class JoinQueue {
  private readonly items: { share: number; a: number; b: number; stamp: number }[] = []
  push(item: { share: number; a: number; b: number; stamp: number }) {
    const h = this.items
    let i = h.push(item) - 1
    while (i > 0) {
      const up = (i - 1) >> 1
      if (h[up].share >= h[i].share) break
      ;[h[up], h[i]] = [h[i], h[up]]
      i = up
    }
  }
  pop() {
    const h = this.items
    const top = h[0]
    const last = h.pop()
    if (!top || !last || !h.length) return top
    h[0] = last
    for (let i = 0; ; ) {
      const l = 2 * i + 1
      let best = i
      if (l < h.length && h[l].share > h[best].share) best = l
      if (l + 1 < h.length && h[l + 1].share > h[best].share) best = l + 1
      if (best === i) return top
      ;[h[best], h[i]] = [h[i], h[best]]
      i = best
    }
  }
}

/** Joins the faces of `map` with no wall between them (see the file comment). */
export function joinFacesWithoutWalls(
  map: FaceMap,
  edges: PageEdges,
  ratio: number,
  /** Where the page's room tags stand: two of them are never joined into one room. */
  tags: readonly Point2[] = [],
): RoomWalls {
  const { cols, rows, labels, faces, cell } = map
  const n = cols * rows
  const count = faces.length
  const evidence = wallCells(map, edges, ratio)
  const filled = new Float32Array(count)
  for (let i = 0; i < n; i++)
    if (labels[i] >= 0 && evidence[i] === WALL_CELL.fill) filled[labels[i]]++
  for (let f = 0; f < count; f++) filled[f] /= Math.max(1, faces[f].cellCount)
  // Faces no wider than a partition are one.
  const distance = edgeDistance(labels, cols, rows)
  const depth = new Uint16Array(count)
  for (let i = 0; i < n; i++)
    if (labels[i] >= 0 && distance[i] > depth[labels[i]]) depth[labels[i]] = distance[i]
  const stipple = stippleOf(map, edges)
  const solid = (f: number) => {
    if (faces[f].open) return false
    const width = ((2 * depth[f]) / 3 - 1) * cell * ratio
    return (
      width < W.partitionRealMm ||
      // A thick wall, or the space between two, drawn as its outline.
      (width < W.thickWallRealMm &&
        faces[f].cellCount * (cell * ratio) ** 2 >= W.thickWallElongation * width * width) ||
      filled[f] >= W.fillShare ||
      (width <= PDF_DETECT_ROOMS.pocheMaxRealMm && stipple[f] >= PDF_DETECT_ROOMS.stippleDensity)
    )
  }
  const partition = new Uint8Array(count)
  for (let f = 0; f < count; f++) partition[f] = solid(f) ? 1 : 0

  // Contacts along rows and columns.
  const contacts: Map<number, Contact>[] = Array.from({ length: count }, () => new Map())
  const sums = {
    weak: new Float64Array(count),
    guess: new Float64Array(count),
    strong: new Float64Array(count),
  }
  const touch = (a: number, b: number, kind: keyof Contact) => {
    sums[kind][a]++
    sums[kind][b]++
    for (const [p, q] of [
      [a, b],
      [b, a],
    ]) {
      const known = contacts[p].get(q)
      const contact = known ?? { weak: 0, guess: 0, strong: 0 }
      contact[kind]++
      if (!known) contacts[p].set(q, contact)
    }
  }
  const scan = (lines: number, length: number, at: (line: number, k: number) => number) => {
    for (let line = 0; line < lines; line++) {
      let from = -1
      let gap = 0
      let wall = 0
      for (let k = 0; k < length; k++) {
        const i = at(line, k)
        const label = labels[i]
        if (label < 0) {
          gap++
          if (evidence[i] && wall !== WALL_CELL.wall)
            wall = evidence[i] === WALL_CELL.fill ? WALL_CELL.wall : evidence[i]
          continue
        }
        if (from >= 0 && gap && label !== from)
          touch(
            from,
            label,
            wall === WALL_CELL.wall || partition[from] || partition[label] || gap > W.plainCells
              ? 'strong'
              : wall === WALL_CELL.guess || gap > 1
                ? 'guess'
                : 'weak',
          )
        from = label
        gap = 0
        wall = 0
      }
    }
  }
  scan(rows, cols, (r, k) => r * cols + k)
  scan(cols, rows, (c, k) => k * cols + c)

  const boundary = (f: number) => sums.weak[f] + sums.guess[f] + sums.strong[f]
  let weakAll = 0
  let wallAll = 0
  for (let f = 0; f < count; f++) {
    if (partition[f] || faces[f].open) continue
    const m2 = (faces[f].cellCount * cell * cell * ratio * ratio) / 1e6
    if (m2 < W.evidenceMinM2) continue
    weakAll += sums.weak[f]
    wallAll += sums.strong[f]
  }
  // Single-line walls: nothing tells a wall from another line.
  if (wallAll < W.minWallShare * (weakAll + wallAll) || !wallAll)
    return { map, wallShare: null, fillShare: filled }

  const parent = Int32Array.from({ length: count }, (_, f) => f)
  const find = (f: number): number => {
    let root = f
    while (parent[root] !== root) root = parent[root]
    while (parent[f] !== root) [parent[f], f] = [root, parent[f]]
    return root
  }
  const tagged = new Uint8Array(count)
  for (const tag of tags) {
    const i = cellAt(map, tag)
    if (i >= 0 && labels[i] >= 0) tagged[labels[i]] = 1
  }
  const outside = Uint8Array.from(faces, (face) => (face.open ? 1 : 0))
  const stamps = new Int32Array(count)
  const queue = new JoinQueue()
  /** The share of the smaller face's boundary that is plain line to the other; 0: stay apart. */
  const shareOf = (a: number, b: number): number => {
    if (partition[a] || partition[b]) return 0
    const contact = contacts[a].get(b)
    if (!contact?.weak) return 0
    const between = contact.weak + contact.guess + contact.strong
    if (outside[a] || outside[b]) {
      const f = outside[a] ? b : a
      // Outside, a gap closed by a guess is as open as a line.
      const share = (contact.weak + contact.guess) / Math.max(1, boundary(f))
      return share >= (tagged[f] ? W.outsideTaggedShare : W.outsideShare) ? share : 0
    }
    if (tagged[a] && tagged[b]) return 0
    const share = contact.weak / Math.max(1, Math.min(boundary(a), boundary(b)))
    if (contact.weak >= W.clearShare * between) return share >= W.clearJoinShare ? share : 0
    return contact.weak >= W.weakShare * between && share >= W.joinShare ? share : 0
  }
  const offer = (a: number, b: number) => {
    const share = shareOf(a, b)
    if (share > 0) queue.push({ share, a, b, stamp: stamps[a] + stamps[b] })
  }
  const join = (a: number, b: number) => {
    // The one with more contacts takes the other's.
    const [keep, gone] = contacts[a].size >= contacts[b].size ? [a, b] : [b, a]
    const between = contacts[keep].get(gone) ?? { weak: 0, guess: 0, strong: 0 }
    parent[gone] = keep
    for (const kind of ['weak', 'guess', 'strong'] as const)
      sums[kind][keep] += sums[kind][gone] - 2 * between[kind]
    outside[keep] |= outside[gone]
    tagged[keep] |= tagged[gone]
    contacts[keep].delete(gone)
    for (const [other, contact] of contacts[gone]) {
      if (other === keep) continue
      contacts[other].delete(gone)
      const known = contacts[keep].get(other) ?? { weak: 0, guess: 0, strong: 0 }
      const sum = {
        weak: known.weak + contact.weak,
        guess: known.guess + contact.guess,
        strong: known.strong + contact.strong,
      }
      contacts[keep].set(other, sum)
      contacts[other].set(keep, sum)
    }
    contacts[gone].clear()
    stamps[keep] += stamps[gone] + 1
    for (const other of contacts[keep].keys()) offer(keep, other)
  }
  const open = [...outside.keys()].filter((f) => outside[f])
  for (const f of open.slice(1)) join(find(open[0]), find(f))
  for (let f = 0; f < count; f++)
    for (const other of contacts[f].keys()) if (other > f && find(f) === f) offer(f, other)
  for (let item = queue.pop(); item; item = queue.pop()) {
    const { a, b } = item
    if (find(a) !== a || find(b) !== b || stamps[a] + stamps[b] !== item.stamp) continue
    join(a, b)
  }

  // The joined labels; the plain lines inside a face become its cells.
  const next = new Int32Array(n)
  for (let i = 0; i < n; i++) next[i] = labels[i] < 0 ? -1 : find(labels[i])
  absorbLines(next, evidence, cols, rows)
  const joined = recount(map, next, faces, outside)
  const wallShare = new Float32Array(count)
  for (let f = 0; f < count; f++)
    wallShare[f] = sums.strong[f] / Math.max(1, sums.strong[f] + sums.weak[f])
  return { map: { ...map, labels: next, faces: joined }, wallShare, fillShare: filled }
}

/** Cells of plain line with one face on both sides become that face's, crossings in later passes. */
function absorbLines(labels: Int32Array, evidence: Uint8Array, cols: number, rows: number): void {
  for (let pass = 0; pass < 3; pass++) {
    const set: number[] = []
    for (let r = 1; r < rows - 1; r++)
      for (let c = 1; c < cols - 1; c++) {
        const i = r * cols + c
        if (labels[i] >= 0 || evidence[i]) continue
        const l = labels[i - 1]
        const u = labels[i - cols]
        if (l >= 0 && l === labels[i + 1]) set.push(i, l)
        else if (u >= 0 && u === labels[i + cols]) set.push(i, u)
      }
    if (!set.length) return
    for (let k = 0; k < set.length; k += 2) labels[set[k]] = set[k + 1]
  }
}

function recount(
  map: FaceMap,
  labels: Int32Array,
  faces: readonly FaceInfo[],
  outside: Uint8Array,
): FaceInfo[] {
  const { cols, cell, box } = map
  const cells = new Float64Array(faces.length)
  const c0 = new Int32Array(faces.length).fill(cols)
  const c1 = new Int32Array(faces.length).fill(-1)
  const r0 = new Int32Array(faces.length).fill(map.rows)
  const r1 = new Int32Array(faces.length).fill(-1)
  for (let i = 0; i < labels.length; i++) {
    const f = labels[i]
    if (f < 0) continue
    const c = i % cols
    const r = (i - c) / cols
    cells[f]++
    if (c < c0[f]) c0[f] = c
    if (c > c1[f]) c1[f] = c
    if (r < r0[f]) r0[f] = r
    if (r > r1[f]) r1[f] = r
  }
  return faces.map((face, f) =>
    cells[f]
      ? {
          cellCount: cells[f],
          box: {
            minX: box.minX + c0[f] * cell,
            minY: box.minY + r0[f] * cell,
            maxX: box.minX + (c1[f] + 1) * cell,
            maxY: box.minY + (r1[f] + 1) * cell,
          },
          open: !!outside[f],
        }
      : { ...face, cellCount: 0, open: false },
  )
}

/**
 * Cuts the faces of `map` that hold two room tags or more at the narrowest place between them (see
 * the file comment); the cuts are virtual doors.
 */
export function splitBetweenTags(
  walls: RoomWalls,
  ratio: number,
  tags: readonly Point2[],
): RoomWalls {
  const { map } = walls
  const held = new Map<number, number[]>()
  for (const tag of tags) {
    const i = cellAt(map, tag)
    if (i < 0 || map.labels[i] < 0 || map.faces[map.labels[i]].open) continue
    const list = held.get(map.labels[i])
    if (list) list.push(i)
    else held.set(map.labels[i], [i])
  }
  let out = map
  // A new piece has its face's evidence.
  const from: number[] = []
  for (const [label, cells] of held) {
    if (cells.length < 2) continue
    out = splitFace(out, label, cells, ratio)
    while (map.faces.length + from.length < out.faces.length) from.push(label)
  }
  const extended = (shares: Float32Array) =>
    Float32Array.from([...shares, ...from.map((label) => shares[label])])
  return {
    map: out,
    wallShare: walls.wallShare && extended(walls.wallShare),
    fillShare: extended(walls.fillShare),
  }
}

/** One face cut between its tags' cells (see `splitBetweenTags`). */
function splitFace(map: FaceMap, label: number, tags: readonly number[], ratio: number): FaceMap {
  const { cols, cell } = map
  const face = map.faces[label]
  const c0 = Math.max(0, Math.round((face.box.minX - map.box.minX) / cell) - 1)
  const r0 = Math.max(0, Math.round((face.box.minY - map.box.minY) / cell) - 1)
  const c1 = Math.min(cols - 1, Math.round((face.box.maxX - map.box.minX) / cell))
  const r1 = Math.min(map.rows - 1, Math.round((face.box.maxY - map.box.minY) / cell))
  const w = c1 - c0 + 1
  const h = r1 - r0 + 1
  const local = (i: number) => (Math.floor(i / cols) - r0) * w + ((i % cols) - c0)
  // 0 in the face, −1 beside it.
  const grid = new Int32Array(w * h).fill(-1)
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++)
      if (map.labels[(r + r0) * cols + c + c0] === label) grid[r * w + c] = 0
  const minCells = (PDF_ROOM_SPLIT.minRoomM2 * 1e6) / (cell * cell * ratio * ratio)
  const cuts: FaceSegment[] = []
  /** The piece holding `from`, and the cell where the widest way to another tag is narrowest. */
  const widestWay = (from: number, others: ReadonlySet<number>) => {
    const depth = edgeDistance(grid, w, h)
    const seen = new Uint8Array(w * h)
    const buckets: number[][] = []
    let level = depth[from]
    const push = (i: number) => {
      seen[i] = 1
      ;(buckets[depth[i]] ??= []).push(i)
      if (depth[i] > level) level = depth[i]
    }
    push(from)
    let narrow = from
    for (; level > 0; ) {
      const i = buckets[level]?.pop()
      if (i === undefined) {
        level--
        continue
      }
      if (depth[i] < depth[narrow]) narrow = i
      if (others.has(i)) return { depth, narrow }
      const c = i % w
      if (c > 0 && !grid[i - 1] && !seen[i - 1]) push(i - 1)
      if (c < w - 1 && !grid[i + 1] && !seen[i + 1]) push(i + 1)
      if (i >= w && !grid[i - w] && !seen[i - w]) push(i - w)
      if (i < w * (h - 1) && !grid[i + w] && !seen[i + w]) push(i + w)
    }
    return null
  }
  /** The shortest line across the face through cell `at`, edge to edge. */
  const across = (at: number) => {
    const c = at % w
    const r = Math.floor(at / w)
    let best: { a: [number, number]; b: [number, number]; length: number } | null = null
    for (let k = 0; k < 36; k++) {
      const x = Math.cos((k * Math.PI) / 36)
      const y = Math.sin((k * Math.PI) / 36)
      const reach = (sign: number) => {
        for (let t = 1; ; t++) {
          const cc = Math.round(c + sign * t * x)
          const rr = Math.round(r + sign * t * y)
          if (cc < 0 || rr < 0 || cc >= w || rr >= h || grid[rr * w + cc]) return t
        }
      }
      const p = reach(1)
      const q = reach(-1)
      if (!best || p + q < best.length)
        best = { a: [c + p * x, r + p * y], b: [c - q * x, r - q * y], length: p + q }
    }
    return best
  }
  const flood = (from: number) => {
    const seen = new Uint8Array(w * h)
    const stack = [from]
    seen[from] = 1
    let count = 0
    let peak = 0
    const depth = edgeDistance(grid, w, h)
    while (stack.length) {
      const i = stack.pop()!
      count++
      if (depth[i] > peak) peak = depth[i]
      const c = i % w
      for (const j of [
        c > 0 ? i - 1 : -1,
        c < w - 1 ? i + 1 : -1,
        i - w,
        i + w < w * h ? i + w : -1,
      ])
        if (j >= 0 && !grid[j] && !seen[j]) {
          seen[j] = 1
          stack.push(j)
        }
    }
    return { seen, count, peak }
  }
  const points = [...new Set(tags.map(local))].filter((i) => !grid[i])
  for (const from of points.slice(0, -1)) {
    const others = new Set(points.filter((i) => i !== from))
    const undo = grid.slice()
    const made: FaceSegment[] = []
    let narrowest = 0
    for (let tries = 0; ; tries++) {
      const way = widestWay(from, others)
      if (!way) break
      const line = across(way.narrow)
      if (tries === W.maxTagCuts || !line || line.length * cell * ratio > W.maxTagOpeningRealMm) {
        made.length = 0
        break
      }
      narrowest = Math.max(narrowest, way.depth[way.narrow])
      const at = ([c, r]: [number, number]) => ({
        x: map.box.minX + (c + c0 + 0.5) * cell,
        y: map.box.minY + (r + r0 + 0.5) * cell,
      })
      const cut = { a: at(line.a), b: at(line.b) }
      const raster = new RegionRaster(map.box, cell, Math.max(cols, map.rows))
      raster.segment(cut.a, cut.b)
      for (let r = 0; r < h; r++)
        for (let c = 0; c < w; c++)
          if (raster.walls[(r + r0) * raster.cols + c + c0]) grid[r * w + c] = -1
      made.push(cut)
      if (grid[from]) {
        made.length = 0
        break
      }
    }
    const here = made.length ? flood(from) : null
    const there = here ? [...others].filter((i) => !grid[i] && !here.seen[i]).map(flood) : []
    const narrows = (peak: number) => narrowest <= W.tagNeckRatio * peak
    if (
      here &&
      here.count >= minCells &&
      narrows(here.peak) &&
      there.some((piece) => piece.count >= minCells && narrows(piece.peak))
    )
      cuts.push(...made)
    else grid.set(undo)
  }
  if (!cuts.length) return map
  // The pieces labelled again: the first keeps the face's label.
  const labels = map.labels.slice()
  const faces = [...map.faces]
  for (let r = 0; r < h; r++)
    for (let c = 0; c < w; c++) {
      const i = (r + r0) * cols + c + c0
      if (labels[i] === label && grid[r * w + c]) labels[i] = -1
    }
  let first = true
  for (let start = 0; start < grid.length; start++) {
    if (grid[start]) continue
    const mine = first ? label : faces.length
    first = false
    let count = 0
    const e = { c0: w, r0: h, c1: -1, r1: -1 }
    const stack = [start]
    grid[start] = 1
    while (stack.length) {
      const i = stack.pop()!
      const c = i % w
      const r = (i - c) / w
      labels[(r + r0) * cols + c + c0] = mine
      count++
      e.c0 = Math.min(e.c0, c)
      e.c1 = Math.max(e.c1, c)
      e.r0 = Math.min(e.r0, r)
      e.r1 = Math.max(e.r1, r)
      for (const j of [
        c > 0 ? i - 1 : -1,
        c < w - 1 ? i + 1 : -1,
        i - w,
        i + w < w * h ? i + w : -1,
      ])
        if (j >= 0 && !grid[j]) {
          grid[j] = 1
          stack.push(j)
        }
    }
    faces[mine] = {
      cellCount: count,
      box: {
        minX: map.box.minX + (e.c0 + c0) * cell,
        minY: map.box.minY + (e.r0 + r0) * cell,
        maxX: map.box.minX + (e.c1 + c0 + 1) * cell,
        maxY: map.box.minY + (e.r1 + r0 + 1) * cell,
      },
      open: false,
    }
  }
  return { ...map, labels, faces, virtualDoors: [...map.virtualDoors, ...cuts] }
}
