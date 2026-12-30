/**
 * Constrained Delaunay triangulation of a plan domain: points, segments every triangulation edge
 * must respect, and a domain test that keeps the triangles inside an outline and outside its holes.
 * Pure; millimetres.
 *
 * Own implementation (evaluated against `cdt2d` and `poly2tri` with the tooling evaluation's
 * criteria, recorded in the plan): incremental insertion with Lawson flips, constraint recovery by
 * flipping the edges a segment crosses (Sloan), then Lawson flips again on unconstrained edges.
 * Everything runs in input order with index tie-breaks, so the same input always gives the same
 * triangles (acceptance case 13). No dependency, no randomness, no hashing of floats.
 *
 * Inputs range from a floor outline (tens of points) to a surveyed toposolid (about 20,000 points
 * and thousands of short contour breaklines), so nothing scans the whole mesh per point or per
 * segment: a uniform grid over the points remembers the last vertex inserted in each cell, and a
 * point is located by walking from a triangle at that vertex; each vertex remembers one triangle
 * at it, so a segment is recovered by walking from its start across the edges it crosses, and the
 * points lying on a segment are found through the grid. Insertion stays in input order (contours
 * arrive in walking order, and the order keeps cocircular ties as they were). The linear scans
 * remain only as fallbacks for degenerate walks.
 */
import type { Point2 } from './vec2'

export interface ConstrainedDelaunayInput {
  points: readonly Point2[]
  /** Index pairs into `points` that must be edges of the result (split at points lying on them). */
  segments?: readonly (readonly [number, number])[]
  /** Keeps a triangle when its centroid passes; absent = every triangle of the convex hull. */
  inside?: (centroid: Point2) => boolean
}

export interface ConstrainedDelaunayResult {
  /** Counterclockwise index triples into `points`, smallest index first, sorted. */
  triangles: [number, number, number][]
  /** The constrained edges as kept (input segments split at points on them), smaller index first. */
  constrained: [number, number][]
}

/** Why a triangulation failed; the input is then unusable as a surface. */
export class ConstrainedDelaunayError extends Error {}

/** Points closer than this are one vertex (the later one maps onto the earlier). */
const WELD_MM = 1e-6
/** A point this close to an edge's line lies on it. */
const ON_EDGE_MM = 1e-7
/** Cell size of the weld lookup; any size of at least `WELD_MM` finds every weld partner. */
const WELD_CELL_MM = 1

interface Mesh {
  v: Point2[]
  /** Three vertex indices per triangle, counterclockwise; edge i runs from v[i] to v[i + 1]. */
  tv: number[]
  /** The triangle across edge i, or -1. */
  tn: number[]
  /** A triangle having each vertex as a corner (-1 before the vertex is inserted). */
  vt: Int32Array
  /** Constrained edges by `edgeKey`. */
  constrained: Set<number>
}

const triangleCount = (mesh: Mesh): number => mesh.tv.length / 3

/** One number per undirected edge (vertex counts stay far below 2^26). */
const edgeKey = (mesh: Mesh, a: number, b: number): number =>
  a < b ? a * mesh.v.length + b : b * mesh.v.length + a

const orient = (a: Point2, b: Point2, c: Point2): number =>
  (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)

/** Signed distance of `c` from the line `a → b` (positive left); 0 for a degenerate base. */
function sideDistance(a: Point2, b: Point2, c: Point2): number {
  const dx = b.x - a.x,
    dy = b.y - a.y
  const length = Math.sqrt(dx * dx + dy * dy)
  return length > 0 ? orient(a, b, c) / length : 0
}

/** Positive when `d` lies strictly inside the circle through the counterclockwise `a, b, c`. */
function inCircle(a: Point2, b: Point2, c: Point2, d: Point2): number {
  const adx = a.x - d.x,
    ady = a.y - d.y,
    bdx = b.x - d.x,
    bdy = b.y - d.y,
    cdx = c.x - d.x,
    cdy = c.y - d.y
  const al = adx * adx + ady * ady,
    bl = bdx * bdx + bdy * bdy,
    cl = cdx * cdx + cdy * cdy
  const t1 = al * (bdx * cdy - cdx * bdy),
    t2 = bl * (adx * cdy - cdx * ady),
    t3 = cl * (adx * bdy - bdx * ady)
  const det = t1 - t2 + t3
  // Relative bound: cocircular points (a rectangle's corners) must not flip back and forth.
  const bound = 1e-10 * (Math.abs(t1) + Math.abs(t2) + Math.abs(t3))
  return det > bound ? det : 0
}

function addTriangle(mesh: Mesh, a: number, b: number, c: number): number {
  const t = triangleCount(mesh)
  mesh.tv.push(a, b, c)
  mesh.tn.push(-1, -1, -1)
  mesh.vt[a] = mesh.vt[b] = mesh.vt[c] = t
  return t
}

function setTriangle(
  mesh: Mesh,
  t: number,
  vertices: [number, number, number],
  neighbours: [number, number, number],
): void {
  for (let i = 0; i < 3; i += 1) {
    mesh.tv[3 * t + i] = vertices[i]
    mesh.tn[3 * t + i] = neighbours[i]
    // Every operation sets each triangle it touches, so each vertex keeps a triangle it is in.
    mesh.vt[vertices[i]] = t
  }
}

/** Points the neighbour `n` (if any) at `next` where it pointed at `previous`. */
function relink(mesh: Mesh, n: number, previous: number, next: number): void {
  if (n < 0) return
  for (let i = 0; i < 3; i += 1) if (mesh.tn[3 * n + i] === previous) mesh.tn[3 * n + i] = next
}

/** The index of the edge `a → b` in triangle `t`, or -1. */
function edgeIndex(mesh: Mesh, t: number, a: number, b: number): number {
  for (let i = 0; i < 3; i += 1)
    if (mesh.tv[3 * t + i] === a && mesh.tv[3 * t + ((i + 1) % 3)] === b) return i
  return -1
}

/** The corner index of vertex `a` in triangle `t`, or -1. */
function cornerIndex(mesh: Mesh, t: number, a: number): number {
  for (let i = 0; i < 3; i += 1) if (mesh.tv[3 * t + i] === a) return i
  return -1
}

/**
 * Flips edge `i` of `t` (u → v, opposite w) with its neighbour (v → u, opposite x): the two become
 * (u, x, w) in `t` and (x, v, w) in the neighbour. Returns the neighbour, or -1 when there is none
 * or the quadrilateral is not strictly convex.
 */
function flip(mesh: Mesh, t: number, i: number): number {
  const s = mesh.tn[3 * t + i]
  if (s < 0) return -1
  const u = mesh.tv[3 * t + i],
    v = mesh.tv[3 * t + ((i + 1) % 3)],
    w = mesh.tv[3 * t + ((i + 2) % 3)]
  const j = edgeIndex(mesh, s, v, u)
  if (j < 0) return -1
  const x = mesh.tv[3 * s + ((j + 2) % 3)]
  const P = mesh.v
  // Strictly convex: u and v on opposite sides of w → x.
  if (!(orient(P[w], P[x], P[u]) < 0 && orient(P[w], P[x], P[v]) > 0)) return -1
  const tvw = mesh.tn[3 * t + ((i + 1) % 3)],
    twu = mesh.tn[3 * t + ((i + 2) % 3)],
    sux = mesh.tn[3 * s + ((j + 1) % 3)],
    sxv = mesh.tn[3 * s + ((j + 2) % 3)]
  setTriangle(mesh, t, [u, x, w], [sux, s, twu])
  setTriangle(mesh, s, [x, v, w], [sxv, tvw, t])
  relink(mesh, sux, s, t)
  relink(mesh, tvw, t, s)
  return s
}

/** Lawson flips around a newly inserted point `p`, starting from the edges opposite it. */
function legalize(mesh: Mesh, p: number, start: number[]): void {
  const stack = start
  const checkConstrained = mesh.constrained.size > 0
  let guard = 0
  while (stack.length) {
    if ((guard += 1) > 1_000_000) throw new ConstrainedDelaunayError('The triangulation diverged.')
    const t = stack.pop() as number
    // The edge of `t` opposite `p`.
    let i = -1
    for (let k = 0; k < 3; k += 1) if (mesh.tv[3 * t + ((k + 2) % 3)] === p) i = k
    if (i < 0) continue
    const s = mesh.tn[3 * t + i]
    if (s < 0) continue
    const u = mesh.tv[3 * t + i],
      v = mesh.tv[3 * t + ((i + 1) % 3)]
    if (checkConstrained && mesh.constrained.has(edgeKey(mesh, u, v))) continue
    const j = edgeIndex(mesh, s, v, u)
    const x = mesh.tv[3 * s + ((j + 2) % 3)]
    if (!(inCircle(mesh.v[u], mesh.v[v], mesh.v[p], mesh.v[x]) > 0)) continue
    if (flip(mesh, t, i) < 0) continue
    stack.push(t, s)
  }
}

/**
 * Whether triangle `t` holds `point` (no edge has it farther than `ON_EDGE_MM` on its right): if so
 * the highest-index edge it lies on (-1: none), else an edge it lies beyond, the first counting
 * from edge `turn`.
 */
function classify(
  mesh: Mesh,
  t: number,
  point: Point2,
  turn: number,
): { inside: true; edge: number } | { inside: false; across: number } {
  const P = mesh.v
  let edge = -1,
    across = -1
  for (let k = 0; k < 3; k += 1) {
    const i = (k + turn) % 3
    const d = sideDistance(P[mesh.tv[3 * t + i]], P[mesh.tv[3 * t + ((i + 1) % 3)]], point)
    if (d < -ON_EDGE_MM) {
      if (across < 0) across = i
    } else if (d <= ON_EDGE_MM && i > edge) edge = i
  }
  return across >= 0 ? { inside: false, across } : { inside: true, edge }
}

/** The triangle holding `point` and the edge it lies on (-1: none), found by a scan. */
function locateByScan(mesh: Mesh, point: Point2): { t: number; edge: number } {
  const count = triangleCount(mesh)
  for (let t = 0; t < count; t += 1) {
    const found = classify(mesh, t, point, 0)
    if (found.inside) return { t, edge: found.edge }
  }
  throw new ConstrainedDelaunayError('A point lies outside the triangulation.')
}

/**
 * The triangle holding `point`, walking from `start` across the edges that have the point on their
 * far side (the first such edge, starting from a rotating index so degenerate walks cannot cycle
 * for long). Falls back to a scan when the walk leaves the mesh or runs too long.
 */
function locate(mesh: Mesh, point: Point2, start: number): { t: number; edge: number } {
  let t = start
  const limit = triangleCount(mesh) + 16
  for (let step = 0; step < limit && t >= 0; step += 1) {
    const found = classify(mesh, t, point, step % 3)
    if (found.inside) return { t, edge: found.edge }
    t = mesh.tn[3 * t + found.across]
  }
  return locateByScan(mesh, point)
}

/** Inserts point `p` into the triangle `t` containing it (or splits its edge `onEdge`). */
function insert(mesh: Mesh, p: number, t: number, onEdge: number): void {
  const [a, b, c] = [mesh.tv[3 * t], mesh.tv[3 * t + 1], mesh.tv[3 * t + 2]]
  const [nab, nbc, nca] = [mesh.tn[3 * t], mesh.tn[3 * t + 1], mesh.tn[3 * t + 2]]
  if (onEdge < 0 || mesh.tn[3 * t + onEdge] < 0) {
    const t1 = addTriangle(mesh, b, c, p),
      t2 = addTriangle(mesh, c, a, p)
    setTriangle(mesh, t, [a, b, p], [nab, t1, t2])
    setTriangle(mesh, t1, [b, c, p], [nbc, t2, t])
    setTriangle(mesh, t2, [c, a, p], [nca, t, t1])
    relink(mesh, nbc, t, t1)
    relink(mesh, nca, t, t2)
    legalize(mesh, p, [t, t1, t2])
    return
  }
  // On edge `onEdge`: rotate so the edge is a → b, then split both triangles.
  const r = onEdge
  const ea = mesh.tv[3 * t + r],
    eb = mesh.tv[3 * t + ((r + 1) % 3)],
    ec = mesh.tv[3 * t + ((r + 2) % 3)]
  const nEbc = mesh.tn[3 * t + ((r + 1) % 3)],
    nEca = mesh.tn[3 * t + ((r + 2) % 3)],
    s = mesh.tn[3 * t + r]
  const j = edgeIndex(mesh, s, eb, ea)
  const d = mesh.tv[3 * s + ((j + 2) % 3)]
  const nAd = mesh.tn[3 * s + ((j + 1) % 3)],
    nDb = mesh.tn[3 * s + ((j + 2) % 3)]
  const t1 = addTriangle(mesh, p, eb, ec),
    s1 = addTriangle(mesh, p, ea, d)
  // t = (a, p, c), t1 = (p, b, c), s = (b, p, d), s1 = (p, a, d).
  setTriangle(mesh, t, [ea, p, ec], [s1, t1, nEca])
  setTriangle(mesh, t1, [p, eb, ec], [s, nEbc, t])
  setTriangle(mesh, s, [eb, p, d], [t1, s1, nDb])
  setTriangle(mesh, s1, [p, ea, d], [t, nAd, s])
  relink(mesh, nEbc, t, t1)
  relink(mesh, nAd, s, s1)
  // A constrained edge split by a point stays constrained in both halves.
  if (mesh.constrained.delete(edgeKey(mesh, ea, eb))) {
    mesh.constrained.add(edgeKey(mesh, ea, p))
    mesh.constrained.add(edgeKey(mesh, p, eb))
  }
  legalize(mesh, p, [t, t1, s, s1])
}

/** Whether open segments `a–b` and `c–d` cross at one interior point of both. */
function crosses(P: Point2[], a: number, b: number, c: number, d: number): boolean {
  if (a === c || a === d || b === c || b === d) return false
  const o1 = orient(P[a], P[b], P[c]),
    o2 = orient(P[a], P[b], P[d]),
    o3 = orient(P[c], P[d], P[a]),
    o4 = orient(P[c], P[d], P[b])
  return o1 * o2 < 0 && o3 * o4 < 0
}

/** A triangle with corner `a`: the remembered one, else by a scan. */
function triangleAt(mesh: Mesh, a: number): number {
  const t = mesh.vt[a]
  if (t >= 0 && cornerIndex(mesh, t, a) >= 0) return t
  const count = triangleCount(mesh)
  for (let other = 0; other < count; other += 1) if (cornerIndex(mesh, other, a) >= 0) return other
  return -1
}

/**
 * Calls `visit` with every triangle around vertex `a` (counterclockwise from a remembered one, then
 * clockwise when the fan is open) until it returns true; returns that triangle, or -1.
 */
function aroundVertex(mesh: Mesh, a: number, visit: (t: number) => boolean): number {
  const first = triangleAt(mesh, a)
  if (first < 0) return -1
  const limit = triangleCount(mesh)
  let t = first
  for (let guard = 0; guard < limit; guard += 1) {
    if (visit(t)) return t
    // Across the edge (previous → a): the next triangle counterclockwise around `a`.
    t = mesh.tn[3 * t + ((cornerIndex(mesh, t, a) + 2) % 3)]
    if (t === first) return -1
    if (t < 0) break
  }
  if (t >= 0) return -1
  t = mesh.tn[3 * first + cornerIndex(mesh, first, a)]
  for (let guard = 0; guard < limit && t >= 0 && t !== first; guard += 1) {
    if (visit(t)) return t
    t = mesh.tn[3 * t + cornerIndex(mesh, t, a)]
  }
  return -1
}

/** Triangle and edge index holding the edge `a → b`, else `b → a`, or null. */
function findEdge(mesh: Mesh, a: number, b: number): { t: number; i: number } | null {
  let i = -1,
    reverse: { t: number; i: number } | null = null
  const t = aroundVertex(mesh, a, (candidate) => {
    i = edgeIndex(mesh, candidate, a, b)
    if (i < 0 && !reverse) {
      const j = edgeIndex(mesh, candidate, b, a)
      if (j >= 0) reverse = { t: candidate, i: j }
    }
    return i >= 0
  })
  return t >= 0 ? { t, i } : reverse
}

/**
 * The edges the open segment `a – b` crosses, by walking from the triangle at `a` that the segment
 * leaves through; null when the walk meets a vertex on the segment's line. Ordered as the scan
 * finds them (by the lower triangle index holding the edge, then its edge index), so the flips and
 * hence cocircular ties come out as they always have.
 */
function crossingsByWalk(mesh: Mesh, a: number, b: number): [number, number][] | null {
  const P = mesh.v
  let edge = -1
  let t = aroundVertex(mesh, a, (candidate) => {
    const k = cornerIndex(mesh, candidate, a)
    const p = mesh.tv[3 * candidate + ((k + 1) % 3)],
      q = mesh.tv[3 * candidate + ((k + 2) % 3)]
    if (!crosses(P, a, b, p, q)) return false
    edge = (k + 1) % 3
    return true
  })
  if (t < 0) return null
  const found: { u: number; v: number; order: number }[] = []
  const limit = triangleCount(mesh)
  for (let guard = 0; guard < limit; guard += 1) {
    const u = mesh.tv[3 * t + edge],
      v = mesh.tv[3 * t + ((edge + 1) % 3)]
    const s = mesh.tn[3 * t + edge]
    if (s < 0) return null
    const j = edgeIndex(mesh, s, v, u)
    found.push(t < s ? { u, v, order: 3 * t + edge } : { u: v, v: u, order: 3 * s + j })
    const x = mesh.tv[3 * s + ((j + 2) % 3)]
    if (x === b) {
      found.sort((p, q) => p.order - q.order)
      return found.map((entry): [number, number] => [entry.u, entry.v])
    }
    t = s
    if (crosses(P, a, b, u, x)) edge = (j + 1) % 3
    else if (crosses(P, a, b, x, v)) edge = (j + 2) % 3
    else return null
  }
  return null
}

/** The edges the open segment `a – b` crosses, by a scan of every triangle. */
function crossingsByScan(mesh: Mesh, a: number, b: number): [number, number][] {
  const out: [number, number][] = []
  const seen = new Set<number>()
  const count = triangleCount(mesh)
  for (let t = 0; t < count; t += 1)
    for (let i = 0; i < 3; i += 1) {
      const u = mesh.tv[3 * t + i],
        v = mesh.tv[3 * t + ((i + 1) % 3)]
      const key = edgeKey(mesh, u, v)
      if (seen.has(key) || !crosses(mesh.v, a, b, u, v)) continue
      seen.add(key)
      out.push([u, v])
    }
  return out
}

/** Makes `a – b` an edge by flipping the edges that cross it (Sloan), then constrains it. */
function recover(mesh: Mesh, a: number, b: number): void {
  if (findEdge(mesh, a, b)) {
    mesh.constrained.add(edgeKey(mesh, a, b))
    return
  }
  const P = mesh.v
  const queue = crossingsByWalk(mesh, a, b) ?? crossingsByScan(mesh, a, b)
  for (const [u, v] of queue)
    if (mesh.constrained.has(edgeKey(mesh, u, v)))
      throw new ConstrainedDelaunayError('Two slope lines or edges cross.')
  let guard = 0
  const limit = 64 * (queue.length + 4) * (queue.length + 4)
  for (let head = 0; head < queue.length; head += 1) {
    if ((guard += 1) > limit) throw new ConstrainedDelaunayError('A slope line cannot be placed.')
    const [u, v] = queue[head]
    const at = findEdge(mesh, u, v)
    if (!at) continue
    const t = at.t,
      i = at.i
    const s = flip(mesh, t, i)
    if (s < 0) {
      queue.push([u, v])
      continue
    }
    // The new diagonal runs between the two opposite vertices, (x, w) of `flip`.
    const x = mesh.tv[3 * t + 1],
      w = mesh.tv[3 * t + 2]
    if (crosses(P, a, b, x, w)) queue.push([x, w])
  }
  if (!findEdge(mesh, a, b)) throw new ConstrainedDelaunayError('A slope line cannot be placed.')
  mesh.constrained.add(edgeKey(mesh, a, b))
}

/**
 * Lawson flips over every unconstrained edge until the triangulation is constrained Delaunay: one
 * pass over every triangle, then passes over the triangles the previous pass changed (in index
 * order), since only their edges can have become illegal.
 */
function restoreDelaunay(mesh: Mesh): void {
  const count = triangleCount(mesh)
  const marked = new Uint8Array(count)
  let pass: number[] = Array.from({ length: count }, (_, t) => t)
  for (let sweep = 0; sweep < 10_000 && pass.length; sweep += 1) {
    const next: number[] = []
    const mark = (t: number) => {
      if (t < 0 || marked[t]) return
      marked[t] = 1
      next.push(t)
    }
    for (const t of pass) {
      for (let i = 0; i < 3; i += 1) {
        const s = mesh.tn[3 * t + i]
        // The first pass sees every edge from both sides: check each once.
        if (s < 0 || (sweep === 0 && s < t)) continue
        const u = mesh.tv[3 * t + i],
          v = mesh.tv[3 * t + ((i + 1) % 3)],
          w = mesh.tv[3 * t + ((i + 2) % 3)]
        if (mesh.constrained.has(edgeKey(mesh, u, v))) continue
        const j = edgeIndex(mesh, s, v, u)
        const x = mesh.tv[3 * s + ((j + 2) % 3)]
        if (!(inCircle(mesh.v[u], mesh.v[v], mesh.v[w], mesh.v[x]) > 0)) continue
        if (flip(mesh, t, i) < 0) continue
        mark(t)
        mark(s)
        for (let k = 0; k < 3; k += 1) {
          mark(mesh.tn[3 * t + k])
          mark(mesh.tn[3 * s + k])
        }
      }
    }
    next.sort((p, q) => p - q)
    for (const t of next) marked[t] = 0
    pass = next
  }
}

/** A uniform grid over the welded points: bucketed vertices and one location hint per cell. */
interface Grid {
  minX: number
  minY: number
  maxX: number
  maxY: number
  cell: number
  columns: number
  rows: number
  /** Vertices of cell c: `items[start[c] .. start[c + 1])`, ascending. */
  start: Int32Array
  items: Int32Array
  /** The last vertex inserted in each cell, or -1. */
  hint: Int32Array
}

function buildGrid(v: Point2[], unique: number[]): Grid {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity
  for (const index of unique) {
    const p = v[index]
    minX = Math.min(minX, p.x)
    minY = Math.min(minY, p.y)
    maxX = Math.max(maxX, p.x)
    maxY = Math.max(maxY, p.y)
  }
  const cell = Math.max(maxX - minX, maxY - minY, 1) / Math.ceil(Math.sqrt(unique.length / 2))
  const columns = Math.floor((maxX - minX) / cell) + 1,
    rows = Math.floor((maxY - minY) / cell) + 1
  const grid: Grid = {
    minX,
    minY,
    maxX,
    maxY,
    cell,
    columns,
    rows,
    start: new Int32Array(columns * rows + 1),
    items: new Int32Array(unique.length),
    hint: new Int32Array(columns * rows).fill(-1),
  }
  const cells = unique.map((index) => cellOf(grid, v[index]))
  for (const c of cells) grid.start[c + 1] += 1
  for (let c = 0; c < columns * rows; c += 1) grid.start[c + 1] += grid.start[c]
  const fill = grid.start.slice(0, columns * rows)
  unique.forEach((index, k) => {
    grid.items[fill[cells[k]]] = index
    fill[cells[k]] += 1
  })
  return grid
}

const clampCell = (value: number, size: number): number =>
  value < 0 ? 0 : value >= size ? size - 1 : Math.floor(value)

const cellOf = (grid: Grid, p: Point2): number =>
  clampCell((p.y - grid.minY) / grid.cell, grid.rows) * grid.columns +
  clampCell((p.x - grid.minX) / grid.cell, grid.columns)

/** The welded vertices other than `a` and `b` lying inside the segment `a – b`, ordered along it. */
function pointsOnSegment(
  v: Point2[],
  grid: Grid,
  unique: number[],
  a: number,
  b: number,
): number[] {
  const length = Math.hypot(v[b].x - v[a].x, v[b].y - v[a].y)
  const along: { index: number; t: number }[] = []
  const test = (index: number) => {
    if (index === a || index === b) return
    if (Math.abs(sideDistance(v[a], v[b], v[index])) > ON_EDGE_MM) return
    const t =
      ((v[index].x - v[a].x) * (v[b].x - v[a].x) + (v[index].y - v[a].y) * (v[b].y - v[a].y)) /
      (length * length)
    if (t * length > ON_EDGE_MM && (1 - t) * length > ON_EDGE_MM) along.push({ index, t })
  }
  const pad = 2 * ON_EDGE_MM
  const c0 = clampCell((Math.min(v[a].x, v[b].x) - pad - grid.minX) / grid.cell, grid.columns),
    c1 = clampCell((Math.max(v[a].x, v[b].x) + pad - grid.minX) / grid.cell, grid.columns),
    r0 = clampCell((Math.min(v[a].y, v[b].y) - pad - grid.minY) / grid.cell, grid.rows),
    r1 = clampCell((Math.max(v[a].y, v[b].y) + pad - grid.minY) / grid.cell, grid.rows)
  if ((c1 - c0 + 1) * (r1 - r0 + 1) > unique.length) for (const index of unique) test(index)
  else
    for (let r = r0; r <= r1; r += 1)
      for (let c = c0; c <= c1; c += 1) {
        const cell = r * grid.columns + c
        for (let k = grid.start[cell]; k < grid.start[cell + 1]; k += 1) test(grid.items[k])
      }
  along.sort((p, q) => p.t - q.t || p.index - q.index)
  return along.map((entry) => entry.index)
}

/** For each point, the earliest point within `WELD_MM` of it (itself when none). */
function weld(source: readonly Point2[]): number[] {
  const canonical: number[] = []
  const buckets = new Map<string, number[]>()
  const key = (x: number, y: number) => `${x}:${y}`
  for (let index = 0; index < source.length; index += 1) {
    const p = source[index]
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y))
      throw new ConstrainedDelaunayError('A point is not a number.')
    const cx = Math.floor(p.x / WELD_CELL_MM),
      cy = Math.floor(p.y / WELD_CELL_MM)
    let same = index
    for (let dy = -1; dy <= 1; dy += 1)
      for (let dx = -1; dx <= 1; dx += 1)
        for (const other of buckets.get(key(cx + dx, cy + dy)) ?? [])
          if (other < same && Math.hypot(source[other].x - p.x, source[other].y - p.y) <= WELD_MM)
            same = other
    canonical.push(same)
    if (same !== index) continue
    const bucket = buckets.get(key(cx, cy))
    if (bucket) bucket.push(index)
    else buckets.set(key(cx, cy), [index])
  }
  return canonical
}

/**
 * The constrained Delaunay triangulation of `input`. Points closer than 1e-6 mm are welded onto
 * the earliest; triangles name the earliest index. Throws `ConstrainedDelaunayError` when two
 * segments cross or a segment cannot be recovered.
 */
export function constrainedDelaunay(input: ConstrainedDelaunayInput): ConstrainedDelaunayResult {
  const source = input.points
  const n = source.length
  const canonical = weld(source)
  const unique = canonical.flatMap((value, index) => (value === index ? [index] : []))
  if (unique.length < 3) return { triangles: [], constrained: [] }
  const v: Point2[] = source.map((p) => ({ x: p.x, y: p.y }))
  const grid = buildGrid(v, unique)
  const midX = (grid.minX + grid.maxX) / 2,
    midY = (grid.minY + grid.maxY) / 2,
    r = Math.max(grid.maxX - grid.minX, grid.maxY - grid.minY, 1)
  const s0 = v.push({ x: midX - 20 * r, y: midY - 10 * r }) - 1,
    s1 = v.push({ x: midX + 20 * r, y: midY - 10 * r }) - 1,
    s2 = v.push({ x: midX, y: midY + 20 * r }) - 1
  const mesh: Mesh = {
    v,
    tv: [],
    tn: [],
    vt: new Int32Array(v.length).fill(-1),
    constrained: new Set(),
  }
  addTriangle(mesh, s0, s1, s2)
  let last = 0
  for (const index of unique) {
    const cell = cellOf(grid, v[index])
    const hint = grid.hint[cell]
    const start = hint >= 0 ? triangleAt(mesh, hint) : last >= 0 ? triangleAt(mesh, last) : 0
    const at = locate(mesh, v[index], start < 0 ? 0 : start)
    insert(mesh, index, at.t, at.edge)
    grid.hint[cell] = index
    last = index
  }

  // Segments, split at every vertex lying on them, in input order.
  const pieces: [number, number][] = []
  const pieceKeys = new Set<number>()
  for (const [rawA, rawB] of input.segments ?? []) {
    const a = canonical[rawA],
      b = canonical[rawB]
    if (a === undefined || b === undefined) throw new ConstrainedDelaunayError('A line has no end.')
    if (a === b) continue
    const chain = [a, ...pointsOnSegment(v, grid, unique, a, b), b]
    for (let k = 0; k + 1 < chain.length; k += 1) {
      const key = edgeKey(mesh, chain[k], chain[k + 1])
      if (pieceKeys.has(key)) continue
      pieceKeys.add(key)
      pieces.push([chain[k], chain[k + 1]])
    }
  }
  for (const [a, b] of pieces) recover(mesh, a, b)
  restoreDelaunay(mesh)

  const triangles: [number, number, number][] = []
  const count = triangleCount(mesh)
  for (let t = 0; t < count; t += 1) {
    const i0 = mesh.tv[3 * t],
      i1 = mesh.tv[3 * t + 1],
      i2 = mesh.tv[3 * t + 2]
    if (i0 >= n || i1 >= n || i2 >= n) continue
    const a = v[i0],
      b = v[i1],
      c = v[i2]
    if (!(orient(a, b, c) > 0)) continue
    if (input.inside && !input.inside({ x: (a.x + b.x + c.x) / 3, y: (a.y + b.y + c.y) / 3 }))
      continue
    if (i0 < i1 && i0 < i2) triangles.push([i0, i1, i2])
    else if (i1 < i2) triangles.push([i1, i2, i0])
    else triangles.push([i2, i0, i1])
  }
  triangles.sort((p, q) => p[0] - q[0] || p[1] - q[1] || p[2] - q[2])
  const constrained = pieces
    .map(([a, b]): [number, number] => (a < b ? [a, b] : [b, a]))
    .sort((p, q) => p[0] - q[0] || p[1] - q[1])
  return { triangles, constrained }
}
