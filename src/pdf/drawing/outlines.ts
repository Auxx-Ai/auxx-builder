/**
 * Outlines closed across line styles and fills, and X-crossed rectangles as openings (improvement
 * log IL-47, `get_page_geometry`). A slab edge or a shaft box is often drawn from pieces of several
 * paths: wall faces at one width, box sides at another, the X at a third, a side shared with a
 * poché wall's fill. No single path closes, so the outlines of `./geometry.ts` (one path's rings)
 * miss them. Pure: linework in, polygons in page millimetres out.
 *
 * - **Openings:** two straight lines that bisect each other with equal lengths are the diagonals of
 *   a rectangle; when its four sides are drawn (by any pieces, any style, fills included:
 *   `OUTLINE_SEARCH.sideCover` of them on average, `minSideCover` of each), the rectangle is reported as an opening (the drafting
 *   convention for shafts and floor openings). Dashed diagonals count as their joined line.
 * - **Outlines across styles:** every piece that is not hatch (strokes of any style, the edges of
 *   fills) becomes an edge between its two ends, ends within `OUTLINE_SEARCH.joinMm` joined. Pieces
 *   left hanging (one free end: gridlines, tendons, leaders) are taken away until none is left;
 *   what remains as simple loops (every corner joining two pieces) are the outlines. A loop drawn
 *   by one path alone is left to the single-path outlines and the fills. The diagonals of openings
 *   are taken out first, so a shaft box with its X closes too (and is reported once, as the
 *   opening). Loops that branch (a piece of another outline touching at a corner) are not split.
 */
import { midpoint, type Point2, polygonArea, turn } from '../../geometry/vec2'
import { LINEWORK_CURVE, LINEWORK_HATCH, type PageLinework } from '../../integrations/pdf/linework'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import { boxContains } from './frame'
import { cornersOf, type DrawnPolygon, drawnPolygon, samePolygon } from './polygon'
import type { SegmentIndex } from './segment-index'

/** Tuning, paper mm unless said otherwise. */
export const OUTLINE_SEARCH = Object.freeze({
  /** Ends this close are one corner. */
  joinMm: 0.2,
  /** Diagonals shorter than this are no opening's (a hatch tick, an arrow). */
  minDiagonalMm: 2,
  /** Diagonals cross at their middles within this distance (plus 1 % of their length). */
  midpointMm: 0.3,
  /** Diagonals of one rectangle have lengths within this share. */
  lengthShare: 0.02,
  /** The sides count as drawn when pieces cover this share of them on average… */
  sideCover: 0.85,
  /** …and at least this share of each (a divider between two boxes may stop short). */
  minSideCover: 0.6,
  /** Pieces lie on a side within this distance (plus 1 % of its length). */
  sideMm: 0.3,
  /** Faces walked further than this many corners are left out. */
  maxLoopCorners: 2000,
})

/** A segment's ends, page mm. */
const ends = (c: Float64Array, s: number): [Point2, Point2] => [
  { x: c[4 * s], y: c[4 * s + 1] },
  { x: c[4 * s + 2], y: c[4 * s + 3] },
]

/** The path of each segment (-1 outside a painted path). */
function pathOfSegments(linework: PageLinework): Int32Array {
  const out = new Int32Array(linework.segmentCount).fill(-1)
  const paths = linework.paths
  if (!paths) return out
  for (let p = 0; p < paths.count; p++)
    for (let k = 0; k < paths.segmentCount[p]; k++) out[paths.firstSegment[p] + k] = p
  return out
}

/** Whether a segment takes part: not hatch, and (with a box) its middle inside it. */
function usable(linework: PageLinework, s: number, box: PdfBox | undefined): boolean {
  if (linework.segmentFlags[s] & LINEWORK_HATCH) return false
  if (!box) return true
  const [a, b] = ends(linework.coords, s)
  return boxContains(box, midpoint(a, b))
}

/** A straight line that may be a diagonal: a segment, or the joined line of its dashes. */
interface Stroke {
  a: Point2
  b: Point2
  length: number
  /** The segments it is drawn with. */
  segments: number[]
}

/** The straight strokes of the area, joined dashes as one line. */
function strokesOf(linework: PageLinework, box: PdfBox | undefined): Stroke[] {
  const c = linework.coords
  const byLine = new Map<number, Stroke>()
  const out: Stroke[] = []
  for (let s = 0; s < linework.segmentCount; s++) {
    if (linework.segmentFlags[s] & LINEWORK_CURVE || !usable(linework, s, box)) continue
    const line = linework.segmentLines[s]
    if (line >= 0) {
      const known = byLine.get(line)
      if (known) {
        known.segments.push(s)
        continue
      }
      const l = linework.lines
      const a = { x: l[4 * line], y: l[4 * line + 1] }
      const b = { x: l[4 * line + 2], y: l[4 * line + 3] }
      const stroke = { a, b, length: Math.hypot(b.x - a.x, b.y - a.y), segments: [s] }
      byLine.set(line, stroke)
      out.push(stroke)
      continue
    }
    const [a, b] = ends(c, s)
    out.push({ a, b, length: Math.hypot(b.x - a.x, b.y - a.y), segments: [s] })
  }
  return out
}

/** How much of the side a→b the straight pieces near it cover (0 to 1), `skip` left out. */
export function sideCover(
  index: SegmentIndex,
  a: Point2,
  b: Point2,
  skip: ReadonlySet<number>,
): number {
  const length = Math.hypot(b.x - a.x, b.y - a.y)
  if (length < 1e-9) return 0
  const dir = { x: (b.x - a.x) / length, y: (b.y - a.y) / length }
  const tol = OUTLINE_SEARCH.sideMm + 0.01 * length
  const lw = index.linework
  const found = index.query({
    minX: Math.min(a.x, b.x) - tol,
    minY: Math.min(a.y, b.y) - tol,
    maxX: Math.max(a.x, b.x) + tol,
    maxY: Math.max(a.y, b.y) + tol,
  })
  const spans: [number, number][] = []
  for (const s of found) {
    if (skip.has(s) || lw.segmentFlags[s] & LINEWORK_HATCH) continue
    const [p, q] = ends(lw.coords, s)
    const off = (r: Point2) => Math.abs((r.x - a.x) * dir.y - (r.y - a.y) * dir.x)
    if (off(p) > tol || off(q) > tol) continue
    const tp = (p.x - a.x) * dir.x + (p.y - a.y) * dir.y
    const tq = (q.x - a.x) * dir.x + (q.y - a.y) * dir.y
    const t0 = Math.max(0, Math.min(tp, tq))
    const t1 = Math.min(length, Math.max(tp, tq))
    if (t1 > t0) spans.push([t0, t1])
  }
  spans.sort((x, y) => x[0] - y[0])
  let covered = 0
  let reach = 0
  for (const [t0, t1] of spans) {
    if (t1 <= reach) continue
    covered += t1 - Math.max(t0, reach)
    reach = t1
  }
  return covered / length
}

export interface CrossedRectangles {
  openings: DrawnPolygon[]
  /** The segments drawing their diagonals. */
  diagonals: Set<number>
}

/** Rectangles drawn with an X across them (see the module comment). */
export function crossedRectangles(
  linework: PageLinework,
  index: SegmentIndex,
  box?: PdfBox,
): CrossedRectangles {
  const strokes = strokesOf(linework, box).filter((s) => s.length >= OUTLINE_SEARCH.minDiagonalMm)
  // Strokes by their middle, in cells a little larger than the tolerance.
  const cell = 1
  const cells = new Map<string, number[]>()
  const key = (x: number, y: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`
  strokes.forEach((stroke, i) => {
    const m = midpoint(stroke.a, stroke.b)
    const k = key(m.x, m.y)
    const list = cells.get(k)
    if (list) list.push(i)
    else cells.set(k, [i])
  })
  const openings: DrawnPolygon[] = []
  const diagonals = new Set<number>()
  const taken = new Set<number>()
  strokes.forEach((first, i) => {
    if (taken.has(i)) return
    const m = midpoint(first.a, first.b)
    const cx = Math.floor(m.x / cell)
    const cy = Math.floor(m.y / cell)
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const k of cells.get(`${cx + dx},${cy + dy}`) ?? []) {
          if (k <= i || taken.has(i) || taken.has(k)) continue
          const second = strokes[k]
          const n = midpoint(second.a, second.b)
          const tol = OUTLINE_SEARCH.midpointMm + 0.01 * first.length
          if (Math.hypot(m.x - n.x, m.y - n.y) > tol) continue
          if (
            Math.abs(first.length - second.length) >
            OUTLINE_SEARCH.lengthShare * Math.max(first.length, second.length)
          )
            continue
          // Not parallel: the sine of the angle between them at least sin 10°.
          const cross =
            ((first.b.x - first.a.x) * (second.b.y - second.a.y) -
              (first.b.y - first.a.y) * (second.b.x - second.a.x)) /
            (first.length * second.length)
          if (Math.abs(cross) < 0.17) continue
          const corners = [first.a, second.a, first.b, second.b]
          const skip = new Set([...first.segments, ...second.segments])
          const covers = corners.map((p, c) => sideCover(index, p, corners[(c + 1) % 4], skip))
          const drawn =
            covers.every((cover) => cover >= OUTLINE_SEARCH.minSideCover) &&
            covers.reduce((sum, cover) => sum + cover, 0) / 4 >= OUTLINE_SEARCH.sideCover
          if (!drawn) continue
          taken.add(i)
          taken.add(k)
          for (const s of skip) diagonals.add(s)
          openings.push(drawnPolygon(corners, polygonArea(corners), 0))
        }
  })
  return { openings, diagonals }
}

/** What makes two strokes an X across an opening, whatever its sides are drawn with. */
export const X_DIAGONALS = Object.freeze({
  /** Strokes shorter than this are no diagonals, paper mm. */
  minMm: 2,
  /** Neither stroke within this angle of an axis, degrees (a side is no diagonal). */
  axisDeg: 8,
  /** They cross at this angle at least, degrees. */
  minCrossDeg: 15,
  /** They cross inside the middle of each: this share of its length kept off either end. */
  endShare: 0.15,
  /** The shorter is at least this share of the longer. */
  lengthShare: 0.5,
})

/**
 * The segments of X's: two straight strokes that cross each other well inside both, neither near an
 * axis, at a clear angle. Unlike `crossedRectangles` the sides need not be drawn, so an opening at
 * the slab edge whose outer side is missing still has its X left out of the outlines: a diagonal
 * never closes a loop across an opening. A trapezoid's X (not bisecting) counts too.
 */
export function crossingDiagonals(
  linework: PageLinework,
  index: SegmentIndex,
  box?: PdfBox,
): Set<number> {
  const c = linework.coords
  const sinAxis = Math.sin((X_DIAGONALS.axisDeg * Math.PI) / 180)
  const sinCross = Math.sin((X_DIAGONALS.minCrossDeg * Math.PI) / 180)
  const candidate = (s: number) => {
    if (linework.segmentFlags[s] & (LINEWORK_CURVE | LINEWORK_HATCH)) return false
    const [a, b] = ends(c, s)
    const length = Math.hypot(b.x - a.x, b.y - a.y)
    if (length < X_DIAGONALS.minMm) return false
    const ux = Math.abs(b.x - a.x) / length
    const uy = Math.abs(b.y - a.y) / length
    return Math.min(ux, uy) >= sinAxis && (!box || boxContains(box, midpoint(a, b)))
  }
  const out = new Set<number>()
  for (let s = 0; s < linework.segmentCount; s++) {
    if (out.has(s) || !candidate(s)) continue
    const [a, b] = ends(c, s)
    const found = index.query({
      minX: Math.min(a.x, b.x),
      minY: Math.min(a.y, b.y),
      maxX: Math.max(a.x, b.x),
      maxY: Math.max(a.y, b.y),
    })
    for (const t of found) {
      if (t === s || !candidate(t)) continue
      const [p, q] = ends(c, t)
      const r = { x: b.x - a.x, y: b.y - a.y }
      const d = { x: q.x - p.x, y: q.y - p.y }
      const lr = Math.hypot(r.x, r.y)
      const ld = Math.hypot(d.x, d.y)
      if (Math.min(lr, ld) < X_DIAGONALS.lengthShare * Math.max(lr, ld)) continue
      const den = r.x * d.y - r.y * d.x
      if (Math.abs(den) < sinCross * lr * ld) continue
      const ts = ((p.x - a.x) * d.y - (p.y - a.y) * d.x) / den
      const tt = ((p.x - a.x) * r.y - (p.y - a.y) * r.x) / den
      const lo = X_DIAGONALS.endShare
      if (ts < lo || ts > 1 - lo || tt < lo || tt > 1 - lo) continue
      out.add(s)
      out.add(t)
    }
  }
  return out
}

/** Outlines closed by pieces of more than one path (see the module comment). */
export function outlinesAcrossStyles(
  linework: PageLinework,
  index: SegmentIndex,
  options: { box?: PdfBox; skip?: ReadonlySet<number> } = {},
): DrawnPolygon[] {
  const c = linework.coords
  const pathOf = pathOfSegments(linework)
  const join = OUTLINE_SEARCH.joinMm
  const taking = (s: number) => !options.skip?.has(s) && usable(linework, s, options.box)
  // Corners: ends within `join` are one (a hash of cells `join` wide, neighbours searched).
  const nodes: Point2[] = []
  const nodeCells = new Map<string, number[]>()
  const nodeAt = (p: Point2): number => {
    const cx = Math.floor(p.x / join)
    const cy = Math.floor(p.y / join)
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const n of nodeCells.get(`${cx + dx},${cy + dy}`) ?? [])
          if (Math.hypot(nodes[n].x - p.x, nodes[n].y - p.y) <= join) return n
    const n = nodes.push(p) - 1
    const k = `${cx},${cy}`
    const list = nodeCells.get(k)
    if (list) list.push(n)
    else nodeCells.set(k, [n])
    return n
  }
  // Where an end of one piece lands inside another, that piece is split (a T: a box side ending
  // on a wall face).
  const splits = new Map<number, number[]>()
  for (let s = 0; s < linework.segmentCount; s++) {
    if (!taking(s)) continue
    for (const p of ends(c, s))
      for (const t of index.query({
        minX: p.x - join,
        minY: p.y - join,
        maxX: p.x + join,
        maxY: p.y + join,
      })) {
        if (t === s || !taking(t)) continue
        const [a, b] = ends(c, t)
        const length = Math.hypot(b.x - a.x, b.y - a.y)
        if (length < 1e-9) continue
        const along = ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / length
        if (along <= join || along >= length - join) continue
        const off = Math.abs(((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) / length)
        if (off > join) continue
        const list = splits.get(t)
        if (list) list.push(along / length)
        else splits.set(t, [along / length])
      }
  }
  // Edges: one per pair of corners, with the paths drawing it.
  const edges = new Map<string, { a: number; b: number; paths: Set<number> }>()
  const addEdge = (p: Point2, q: Point2, path: number) => {
    const a = nodeAt(p)
    const b = nodeAt(q)
    if (a === b) return
    const k = a < b ? `${a},${b}` : `${b},${a}`
    const edge = edges.get(k)
    if (edge) edge.paths.add(path)
    else edges.set(k, { a, b, paths: new Set([path]) })
  }
  for (let s = 0; s < linework.segmentCount; s++) {
    if (!taking(s)) continue
    const [p, q] = ends(c, s)
    const at = [0, ...(splits.get(s) ?? []).sort((x, y) => x - y), 1]
    for (let k = 1; k < at.length; k++) {
      const point = (t: number) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t })
      addEdge(point(at[k - 1]), point(at[k]), pathOf[s])
    }
  }
  const around: number[][] = nodes.map(() => [])
  const list = [...edges.values()]
  list.forEach((edge, e) => {
    around[edge.a].push(e)
    around[edge.b].push(e)
  })
  // Take hanging pieces away until none is left.
  const gone = new Uint8Array(list.length)
  const degree = around.map((es) => es.length)
  const queue: number[] = []
  degree.forEach((d, n) => {
    if (d === 1) queue.push(n)
  })
  while (queue.length) {
    const n = queue.pop()!
    if (degree[n] !== 1) continue
    const e = around[n].find((k) => !gone[k])
    if (e === undefined) continue
    gone[e] = 1
    degree[n] = 0
    const other = list[e].a === n ? list[e].b : list[e].a
    degree[other]--
    if (degree[other] === 1) queue.push(other)
  }
  // Pieces no loop runs through (a leader between a tag's box and the slab edge) are taken away
  // too, so each set of loops is walked on its own.
  for (const e of bridges(nodes.length, list, gone)) gone[e] = 1
  // The faces of what remains: half-edge 2e runs a → b, 2e + 1 back. Around each corner its
  // pieces by angle; from u → v the face goes on along the piece next clockwise from v → u, so a
  // bounded face is walked counterclockwise (positive area) and the outside of each connected set
  // of loops clockwise (its overall outline).
  const tail = (h: number) => (h % 2 === 0 ? list[h >> 1].a : list[h >> 1].b)
  const head = (h: number) => (h % 2 === 0 ? list[h >> 1].b : list[h >> 1].a)
  const outgoing: number[][] = nodes.map(() => [])
  list.forEach((_, e) => {
    if (gone[e]) return
    outgoing[list[e].a].push(2 * e)
    outgoing[list[e].b].push(2 * e + 1)
  })
  outgoing.forEach((hs, n) => {
    const angle = (h: number) => {
      const to = nodes[head(h)]
      return Math.atan2(to.y - nodes[n].y, to.x - nodes[n].x)
    }
    hs.sort((x, y) => angle(x) - angle(y))
  })
  const slot = new Int32Array(2 * list.length).fill(-1)
  outgoing.forEach((hs) =>
    hs.forEach((h, i) => {
      slot[h] = i
    }),
  )
  const next = (h: number) => {
    const twin = h ^ 1
    const hs = outgoing[head(h)]
    return hs[(slot[twin] - 1 + hs.length) % hs.length]
  }
  const visited = new Uint8Array(2 * list.length)
  const outlines: DrawnPolygon[] = []
  for (let h0 = 0; h0 < 2 * list.length; h0++) {
    if (visited[h0] || gone[h0 >> 1]) continue
    const points: Point2[] = []
    const paths = new Set<number>()
    let h = h0
    let closed = false
    for (let step = 0; step <= OUTLINE_SEARCH.maxLoopCorners; step++) {
      visited[h] = 1
      points.push(nodes[tail(h)])
      for (const p of list[h >> 1].paths) paths.add(p)
      h = next(h)
      if (h === h0) {
        closed = true
        break
      }
      if (visited[h]) break
    }
    if (!closed || points.length < 3 || paths.size < 2 || !simple(points)) continue
    // Corners only: pieces split where something ends on them run on straight.
    const corners = cornersOf(points)
    if (corners.length < 3) continue
    const polygon = drawnPolygon(corners, polygonArea(corners), 0)
    if (!outlines.some((o) => samePolygon(o, polygon))) outlines.push(polygon)
  }
  return outlines
}

/** The edges whose removal splits their connected set (iterative Tarjan over the live edges). */
function bridges(
  nodeCount: number,
  edges: readonly { a: number; b: number }[],
  gone: Uint8Array,
): number[] {
  const around: number[][] = Array.from({ length: nodeCount }, () => [])
  edges.forEach((edge, e) => {
    if (gone[e]) return
    around[edge.a].push(e)
    around[edge.b].push(e)
  })
  const order = new Int32Array(nodeCount).fill(-1)
  const low = new Int32Array(nodeCount)
  const found: number[] = []
  let time = 0
  for (let root = 0; root < nodeCount; root++) {
    if (order[root] >= 0 || around[root].length === 0) continue
    // Stack of [node, edge it was reached by, next index into its edges].
    const stack: [number, number, number][] = [[root, -1, 0]]
    order[root] = low[root] = time++
    while (stack.length) {
      const top = stack[stack.length - 1]
      const [n, via] = top
      if (top[2] < around[n].length) {
        const e = around[n][top[2]++]
        if (e === via) continue
        const other = edges[e].a === n ? edges[e].b : edges[e].a
        if (order[other] < 0) {
          order[other] = low[other] = time++
          stack.push([other, e, 0])
        } else low[n] = Math.min(low[n], order[other])
        continue
      }
      stack.pop()
      if (via < 0) continue
      const parent = edges[via].a === n ? edges[via].b : edges[via].a
      low[parent] = Math.min(low[parent], low[n])
      if (low[n] > order[parent]) found.push(via)
    }
  }
  return found
}

/** Whether no two sides of the closed outline cross (a face of crossing pieces is no outline). */
function simple(points: readonly Point2[]): boolean {
  const n = points.length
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
    }
  }
  return true
}
