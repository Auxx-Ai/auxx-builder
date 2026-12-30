/**
 * Wall bodies of a page: walls found once per page, for gross areas, wall centerlines and
 * perimeters. Pure, page mm.
 *
 * A wall body is two straight faces of class `line` or `wall` (the edges of a poché fill are
 * `wall`, so a filled wall is found the same way) that are parallel within
 * `PDF_ROOM_CLASSES.wallParallelDeg`, `wallMinRealMm` to `wallMaxRealMm` apart at the scale, each
 * the other's nearest parallel face on that side, and running together at least `wallMinRunRealMm`.
 * Pieces of one wall in line (faces broken at junctions, a wall drawn in parts) are joined into one
 * body. Per body its centerline, its two faces and its thickness.
 *
 * Fill area's Measure to still finds the wall behind each edge on its own; it can move onto these
 * bodies later.
 */
import { PDF_FILL_AREA, PDF_ROOM_CLASSES } from '../../config/pdf-policy'
import type { Point2 } from '../../geometry/vec2'
import type { PageLinework } from '../../integrations/pdf/linework'
import { EDGE_CLASS } from './edge-classes'
import type { SegmentIndex } from './segment-index'

/** A wall: two parallel faces and the line between them, page mm. */
export interface WallBody {
  /** The centerline, from one end to the other (a polyline: two points for a straight wall). */
  centerline: Point2[]
  /** Its two faces, each along the centerline. */
  faces: [{ a: Point2; b: Point2 }, { a: Point2; b: Point2 }]
  /** Face to face, paper mm. */
  thicknessMm: number
  /** At the scale, real mm; null without a scale. */
  thicknessRealMm: number | null
  /** The faces' segments. */
  segments: number[]
}

const C = PDF_ROOM_CLASSES

interface Piece {
  /** Unit direction (x ≥ 0, or x = 0 and y > 0) and normal. */
  u: Point2
  n: Point2
  /** Offset of the centerline along `n`, and its extent along `u`. */
  at: number
  t0: number
  t1: number
  /** The faces' offsets along `n`. */
  f0: number
  f1: number
  thickness: number
  ratio: number | null
  segments: number[]
}

/** The wall bodies of a page (see the file comment). */
export function findWallBodies(
  linework: PageLinework,
  index: SegmentIndex,
  classes: Uint8Array,
  ratioAt?: (p: Point2) => number | null,
): WallBody[] {
  const c = linework.coords
  const n = linework.segmentCount
  const ratioOf = (p: Point2) => {
    const r = ratioAt?.(p)
    return r && r > 0 ? r : null
  }
  const face = (s: number) => classes[s] === EDGE_CLASS.line || classes[s] === EDGE_CLASS.wall
  const cosParallel = Math.cos((C.wallParallelDeg * Math.PI) / 180)
  // Per face segment: its direction and length (0: no candidate).
  const length = new Float64Array(n)
  for (let s = 0; s < n; s++) {
    if (!face(s)) continue
    const l = Math.hypot(c[4 * s + 2] - c[4 * s], c[4 * s + 3] - c[4 * s + 1])
    const mid = { x: (c[4 * s] + c[4 * s + 2]) / 2, y: (c[4 * s + 1] + c[4 * s + 3]) / 2 }
    const ratio = ratioOf(mid) ?? PDF_FILL_AREA.unscaledRatio
    if (l * ratio >= C.wallMinRunRealMm) length[s] = l
  }
  /** The faces that can pair with `s`, by side (−1, 1): their offset and segment. */
  const partners = (s: number) => {
    const ax = c[4 * s]
    const ay = c[4 * s + 1]
    const l = length[s]
    const u = { x: (c[4 * s + 2] - ax) / l, y: (c[4 * s + 3] - ay) / l }
    const nn = { x: -u.y, y: u.x }
    const ratio =
      ratioOf({ x: ax + (u.x * l) / 2, y: ay + (u.y * l) / 2 }) ?? PDF_FILL_AREA.unscaledRatio
    const min = C.wallMinRealMm / ratio
    const max = C.wallMaxRealMm / ratio
    const run = C.wallMinRunRealMm / ratio
    const box = {
      minX: Math.min(ax, c[4 * s + 2]) - max,
      minY: Math.min(ay, c[4 * s + 3]) - max,
      maxX: Math.max(ax, c[4 * s + 2]) + max,
      maxY: Math.max(ay, c[4 * s + 3]) + max,
    }
    const sides = new Map<number, { offset: number; t: number }[]>([
      [-1, []],
      [1, []],
    ])
    // Parallel faces far enough apart and running together long enough.
    for (const t of index.query(box)) {
      if (t === s || !length[t]) continue
      const bx = c[4 * t]
      const by = c[4 * t + 1]
      const tl = length[t]
      const cos = ((c[4 * t + 2] - bx) * u.x + (c[4 * t + 3] - by) * u.y) / tl
      if (Math.abs(cos) < cosParallel) continue
      const o0 = (bx - ax) * nn.x + (by - ay) * nn.y
      const o1 = (c[4 * t + 2] - ax) * nn.x + (c[4 * t + 3] - ay) * nn.y
      const offset = (o0 + o1) / 2
      if (Math.abs(offset) > max || Math.abs(offset) < min) continue
      const p0 = (bx - ax) * u.x + (by - ay) * u.y
      const p1 = (c[4 * t + 2] - ax) * u.x + (c[4 * t + 3] - ay) * u.y
      const overlap = Math.min(l, Math.max(p0, p1)) - Math.max(0, Math.min(p0, p1))
      if (overlap < run) continue
      sides.get(Math.sign(offset))!.push({ offset: Math.abs(offset), t })
    }
    return { u, real: ratioOf({ x: ax + (u.x * l) / 2, y: ay + (u.y * l) / 2 }), sides }
  }
  // Pairs: each face's nearest parallel faces on a side, when that nearest is a partner and `s` is
  // among its nearest too.
  const nearestOf = new Map<number, Map<number, Set<number>>>()
  const nearest = (s: number) => {
    let known = nearestOf.get(s)
    if (known) return known
    known = new Map()
    const { sides } = partners(s)
    for (const [side, list] of sides) {
      if (!list.length) continue
      const best = Math.min(...list.map((item) => item.offset))
      known.set(
        side,
        new Set(list.filter((item) => item.offset <= best + 0.1).map((item) => item.t)),
      )
    }
    nearestOf.set(s, known)
    return known
  }
  const pieces: Piece[] = []
  const seen = new Set<string>()
  for (let s = 0; s < n; s++) {
    if (!length[s]) continue
    const { u, real, sides } = partners(s)
    for (const [, list] of sides)
      for (const item of list) {
        const t = item.t
        const key = s < t ? `${s}:${t}` : `${t}:${s}`
        if (seen.has(key)) continue
        seen.add(key)
        const mine = [...nearest(s).values()].some((set) => set.has(t))
        const theirs = [...nearest(t).values()].some((set) => set.has(s))
        if (!mine || !theirs) continue
        // Normalized direction, so pieces of one wall compare.
        const flip = u.x < -1e-9 || (Math.abs(u.x) <= 1e-9 && u.y < 0)
        const du = flip ? { x: -u.x, y: -u.y } : u
        const dn = { x: -du.y, y: du.x }
        const proj = (k: number, e: number) => ({
          t: c[4 * k + e] * du.x + c[4 * k + e + 1] * du.y,
          o: c[4 * k + e] * dn.x + c[4 * k + e + 1] * dn.y,
        })
        const a0 = proj(s, 0)
        const a1 = proj(s, 2)
        const b0 = proj(t, 0)
        const b1 = proj(t, 2)
        const t0 = Math.max(Math.min(a0.t, a1.t), Math.min(b0.t, b1.t))
        const t1 = Math.min(Math.max(a0.t, a1.t), Math.max(b0.t, b1.t))
        const f0 = (a0.o + a1.o) / 2
        const f1 = (b0.o + b1.o) / 2
        pieces.push({
          u: du,
          n: dn,
          at: (f0 + f1) / 2,
          t0,
          t1,
          f0: Math.min(f0, f1),
          f1: Math.max(f0, f1),
          thickness: Math.abs(f1 - f0),
          ratio: real,
          segments: [s, t],
        })
      }
  }
  // Pieces of one wall in line: the same direction, centerline and thickness, touching.
  const parent = pieces.map((_, i) => i)
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])))
  const order = pieces.map((_, i) => i).sort((i, k) => pieces[i].at - pieces[k].at)
  for (let x = 0; x < order.length; x++) {
    const p = pieces[order[x]]
    for (let y = x + 1; y < order.length; y++) {
      const q = pieces[order[y]]
      if (q.at - p.at > 0.15) break
      if (p.u.x * q.u.x + p.u.y * q.u.y < cosParallel) continue
      if (Math.abs(p.thickness - q.thickness) > 0.15) continue
      const gap = Math.max(p.t0, q.t0) - Math.min(p.t1, q.t1)
      if (gap > Math.max(p.thickness, 0.5)) continue
      parent[root(order[y])] = root(order[x])
    }
  }
  const groups = new Map<number, Piece[]>()
  pieces.forEach((piece, i) => {
    const r = root(i)
    const list = groups.get(r)
    if (list) list.push(piece)
    else groups.set(r, [piece])
  })
  const out: WallBody[] = []
  for (const list of groups.values()) {
    const { u, n: nn } = list[0]
    const weight = list.reduce((sum, piece) => sum + (piece.t1 - piece.t0), 0) || 1
    const avg = (f: (piece: Piece) => number) =>
      list.reduce((sum, piece) => sum + f(piece) * (piece.t1 - piece.t0), 0) / weight
    const t0 = Math.min(...list.map((piece) => piece.t0))
    const t1 = Math.max(...list.map((piece) => piece.t1))
    const at = avg((piece) => piece.at)
    const f0 = avg((piece) => piece.f0)
    const f1 = avg((piece) => piece.f1)
    const point = (t: number, o: number) => ({ x: u.x * t + nn.x * o, y: u.y * t + nn.y * o })
    const thickness = f1 - f0
    const ratio = list[0].ratio
    out.push({
      centerline: [point(t0, at), point(t1, at)],
      faces: [
        { a: point(t0, f0), b: point(t1, f0) },
        { a: point(t0, f1), b: point(t1, f1) },
      ],
      thicknessMm: thickness,
      thicknessRealMm: ratio ? Math.round(thickness * ratio) : null,
      segments: [...new Set(list.flatMap((piece) => piece.segments))],
    })
  }
  return out
}
