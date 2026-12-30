/**
 * Fill area's outlines (steps 3 and 4). Pure, page millimetres.
 *
 * **Onto the linework** (`refineOutline`): a face traced from the face map's cells lies about half a
 * cell inside its edges and steps along slanted ones. Each ring is simplified, then every edge is
 * fitted to the vector line running along it within `PDF_FILL_OUTLINE.snapCells` (joined lines
 * included: a dashed wall's gaps count), and the corners become the crossings of neighbouring
 * lines. A crossing far from the traced corner (two parallel lines, a wall getting thicker) joins
 * the two lines with a step at the traced corner instead. Edges along a `keep` segment (a chord,
 * a Pen edge, a boundary) take that segment's line and never move onto the drawing; edges with no
 * line near them keep their traced positions, except at a sharp tip: the cells stop short of a
 * narrow wedge, and a short run of edges on no line between two lines whose segments meet beyond it
 * becomes their crossing (`tipCorners`). A ring that would come out invalid is returned as traced
 * (simplified).
 *
 * **Measure to** (`measureToOffset`, F6): Inside face returns the rings unchanged. Centerline and
 * Outside face move each edge lying on a wall outwards (away from the area's filled side) by half
 * or all of the wall's thickness. The edge is a wall face when the drawing's lines (a poché's
 * outline or a stroke) cover most of it; the wall is the page's **wall body** (`./wall-bodies.ts`,
 * the one recognition of walls the wall outputs use too) with a face along the edge and its other
 * face beyond it, no thicker than the maximum (`maxWallRealMm`, real, through the page's scale; the
 * bodies' own range is `PDF_ROOM_CLASSES.wallMinRealMm` to `wallMaxRealMm`), found at one thickness
 * from most points along the edge. An edge on a line with no wall found stays on the inside face
 * and is reported (`fellBack`); an edge on no line (a door chord standing alone, a Pen edge) stays
 * where it is. Holes move the same way; a hole's edge on no wall (a column, a shaft) is measured
 * across the hole itself, and a hole that closes up (a column measured to its centerline) is
 * dropped.
 */
import { PDF_FILL_OUTLINE } from '../../config/pdf-policy'
import {
  addScaled,
  cross,
  distance,
  dot,
  type Point2,
  pointSegmentDistance,
  sub,
} from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import { padBox } from './frame'
import {
  cleanRing,
  pointsBox,
  ringArea,
  ringHolds,
  simpleRing,
  simplifyClosed,
} from './region-raster'
import { EDGE_CODES, type PageEdges } from './regions'
import type { WallBody } from './wall-bodies'

/** Where an Area's outline lies (F6); absent on a condition means `inside`. */
export type FillMeasureTo = 'inside' | 'centerline' | 'outside'

/** A straight piece in page mm (a chord, a Pen edge, a boundary). */
export interface FillOutlineSegment {
  a: Point2
  b: Point2
}

export interface FillOutlineContext {
  /** The page's edges, as the face map drew them. */
  edges: PageEdges
  /** The face map's cell, paper mm. */
  cellMm: number
  /** Edges that keep their position (chords, Pen edges, boundaries): never moved onto the drawing. */
  keep?: readonly FillOutlineSegment[]
  /** Segments of the page that are no edges for this outline (as `PageEdges.draw`'s `skip`). */
  skip?: ReadonlySet<number>
  /** Dashed lines count as lines to move onto (off by default: the face map leaves them out). */
  dashed?: boolean
  /** Real mm per paper mm at a point, null where the page has no scale (Measure to only). */
  ratioAt?: (p: Point2) => number | null
}

export interface RefinedOutline {
  /** The rings in the order given, moved onto the linework. */
  rings: Point2[][]
  /** Per ring: true when it is returned as traced (its refined shape was invalid). */
  traced: boolean[]
}

/** How Measure to treated one edge of an input ring. */
export type FillEdgeMeasure = 'wall' | 'no-wall' | 'free'

export interface FillEdgeResult {
  /** `wall`: moved; `no-wall`: on a line with no wall found, kept on the inside face; `free`: on no line, kept. */
  measure: FillEdgeMeasure
  /** The wall's thickness, paper mm (`wall` only). */
  thicknessMm: number | null
}

export interface MeasureToResult {
  /** The outer ring and the holes left, moved. */
  rings: Point2[][]
  /** Per input ring, per edge (point i to i + 1); empty lists for `inside`. */
  edges: FillEdgeResult[][]
  /**
   * Whether any edge lying on a line stayed on the inside face for want of a wall, or a ring was
   * kept as it was: the room counts in "N rooms measured to the inside face where no wall was found".
   */
  fellBack: boolean
  /** Holes that closed up and were dropped. */
  droppedHoles: number
  /** The page has no scale at the area: nothing moved (every wall face fell back). */
  noScale?: true
}

// ── Lines ────────────────────────────────────────────────────────────────────────────────────

/** A line through `p` along the unit direction `u`. */
interface Line {
  p: Point2
  u: Point2
}

const project = (q: Point2, line: Line): Point2 =>
  addScaled(line.p, line.u, dot(sub(q, line.p), line.u))

/** Where two lines cross, or null when they are (nearly) parallel. */
function crossing(a: Line, b: Line): Point2 | null {
  const den = cross(a.u, b.u)
  if (Math.abs(den) < Math.sin((PDF_FILL_OUTLINE.maxAngleDeg * Math.PI) / 180)) return null
  const t = cross(sub(b.p, a.p), b.u) / den
  return addScaled(a.p, a.u, t)
}

/**
 * The corners of a ring whose edge `i` (corner i to i + 1) lies on `lines[i]`: each corner the
 * crossing of its two lines, or a step at the old corner when they are parallel or cross too far.
 */
function cornersOf(ring: readonly Point2[], lines: readonly Line[], reach: number): Point2[] {
  const n = ring.length
  const out: Point2[] = []
  for (let i = 0; i < n; i++) {
    const before = lines[(i + n - 1) % n]
    const after = lines[i]
    const corner = ring[i]
    const x = crossing(before, after)
    if (x && distance(x, corner) <= reach) {
      out.push(x)
      continue
    }
    const a = project(corner, before)
    const b = project(corner, after)
    out.push(a)
    if (distance(a, b) > 1e-6) out.push(b)
  }
  return out
}

/** The ends of segment `s`, or of its joined line when it has one (a dashed line's gaps count). */
function segmentEnds(edges: PageEdges, s: number): [Point2, Point2] {
  const lw = edges.linework
  const l = lw.segmentLines[s]
  if (l >= 0) {
    const L = lw.lines
    return [
      { x: L[4 * l], y: L[4 * l + 1] },
      { x: L[4 * l + 2], y: L[4 * l + 3] },
    ]
  }
  const c = lw.coords
  return [
    { x: c[4 * s], y: c[4 * s + 1] },
    { x: c[4 * s + 2], y: c[4 * s + 3] },
  ]
}

/** A segment in the frame of an edge from `a` along `u` (normal `n`): its span along and its offset. */
interface Placed {
  t0: number
  t1: number
  /** Offset along the edge's normal at the middle of its overlap with the edge. */
  offset: number
  line: Line
  /** The segment the line is of (its drawn extent). */
  seg: readonly [Point2, Point2]
}

/** `seg` placed against the edge (a, u, n, length), or null when it does not run along it. */
function place(
  seg: readonly [Point2, Point2],
  a: Point2,
  u: Point2,
  n: Point2,
  length: number,
): Placed | null {
  const d = sub(seg[1], seg[0])
  const l = Math.hypot(d.x, d.y)
  if (l < 1e-9) return null
  const v = { x: d.x / l, y: d.y / l }
  if (Math.abs(cross(u, v)) > Math.sin((PDF_FILL_OUTLINE.maxAngleDeg * Math.PI) / 180)) return null
  const ta = dot(sub(seg[0], a), u)
  const tb = dot(sub(seg[1], a), u)
  const t0 = Math.max(0, Math.min(ta, tb))
  const t1 = Math.min(length, Math.max(ta, tb))
  if (t1 <= t0) return null
  const oa = dot(sub(seg[0], a), n)
  const ob = dot(sub(seg[1], a), n)
  const mid = (t0 + t1) / 2
  const offset = Math.abs(tb - ta) < 1e-9 ? oa : oa + ((ob - oa) * (mid - ta)) / (tb - ta)
  const oriented = dot(v, u) >= 0 ? v : { x: -v.x, y: -v.y }
  return { t0, t1, offset, line: { p: seg[0], u: oriented }, seg }
}

/**
 * A short edge (a, b) at an angle to `seg` placed on it when both its ends lie within `reach` of
 * the segment: one of the cells' steps along a slanted line.
 */
function stepOn(
  seg: readonly [Point2, Point2],
  a: Point2,
  b: Point2,
  n: Point2,
  reach: number,
): Placed | null {
  const d = sub(seg[1], seg[0])
  const l = Math.hypot(d.x, d.y)
  if (l < 1e-9) return null
  const v = { x: d.x / l, y: d.y / l }
  const near = (p: Point2) => {
    const t = dot(sub(p, seg[0]), v)
    if (t < -reach || t > l + reach) return Infinity
    return Math.abs(cross(v, sub(p, seg[0])))
  }
  const da = near(a)
  const db = near(b)
  if (da > reach || db > reach) return null
  const u = { x: b.x - a.x, y: b.y - a.y }
  const oriented = dot(v, u) >= 0 ? v : { x: -v.x, y: -v.y }
  // Signed as `place`'s offsets: from the edge's middle to the line, along the edge's normal.
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  const foot = addScaled(seg[0], v, dot(sub(mid, seg[0]), v))
  const length = distance(a, b)
  return {
    t0: 0,
    t1: length,
    offset: dot(sub(foot, mid), n),
    line: { p: seg[0], u: oriented },
    seg,
  }
}

/** Whether an edge kind counts as a line to move onto. */
const usable = (code: number, dashed: boolean) =>
  code === EDGE_CODES.wall ||
  code === EDGE_CODES.line ||
  code === EDGE_CODES.match ||
  code === EDGE_CODES.step ||
  (dashed && code === EDGE_CODES.dashed)

/** The edge's unit direction and its left normal; null for a degenerate edge. */
function frame(a: Point2, b: Point2): { u: Point2; n: Point2; length: number } | null {
  const length = distance(a, b)
  if (length < 1e-9) return null
  const u = { x: (b.x - a.x) / length, y: (b.y - a.y) / length }
  return { u, n: { x: -u.y, y: u.x }, length }
}

/** +1 when the filled side of the edge is to its left (`n`), else −1 (even–odd over `rings`). */
function filledSide(
  rings: readonly (readonly Point2[])[],
  a: Point2,
  u: Point2,
  n: Point2,
  length: number,
  probe: number,
): 1 | -1 {
  const mid = addScaled(a, u, length / 2)
  const p = addScaled(mid, n, Math.min(probe, length / 4))
  let inside = false
  for (const ring of rings) if (ringHolds(ring, p)) inside = !inside
  return inside ? 1 : -1
}

const asPoints = (ring: readonly [number, number][]) => ring.map(([x, y]) => ({ x, y }))
const asPairs = (ring: readonly Point2[]): [number, number][] => ring.map((p) => [p.x, p.y])

// ── Onto the linework ───────────────────────────────────────────────────────────────────────

/** The traced rings (outer and holes, any orientation) moved onto the page's lines (step 3). */
export function refineOutline(
  rings: readonly (readonly Point2[])[],
  context: FillOutlineContext,
): RefinedOutline {
  const cell = context.cellMm
  const reach = PDF_FILL_OUTLINE.snapCells * cell + PDF_FILL_OUTLINE.snapSlackMm
  const cornerReach = PDF_FILL_OUTLINE.cornerCells * cell + PDF_FILL_OUTLINE.snapSlackMm
  const simplified = rings.map((ring) =>
    cleanRing(asPoints(simplifyClosed(asPairs(ring), PDF_FILL_OUTLINE.simplifyCells * cell))),
  )
  const traced: boolean[] = []
  const out = simplified.map((ring) => {
    if (ring.length < 3) {
      traced.push(true)
      return [...ring]
    }
    const fitted = ring.map((a, i) =>
      edgeLine(simplified, a, ring[(i + 1) % ring.length], context, reach),
    )
    const tipped = tipCorners(ring, fitted, reach, PDF_FILL_OUTLINE.tipCells * cell)
    const lines = tipped.ring.map(
      (a, i) =>
        tipped.fitted[i]?.line ?? {
          p: a,
          u: frame(a, tipped.ring[(i + 1) % tipped.ring.length])?.u ?? { x: 1, y: 0 },
        },
    )
    const refined = cleanRing(cornersOf(tipped.ring, lines, cornerReach))
    const valid =
      refined.length >= 3 &&
      simpleRing(refined) &&
      Math.sign(ringArea(refined)) === Math.sign(ringArea(ring)) &&
      Math.abs(ringArea(refined)) > 0.25 * Math.abs(ringArea(ring))
    traced.push(!valid)
    return valid ? refined : [...ring]
  })
  return { rings: out, traced }
}

/**
 * The ring with each sharp tip the cells stopped short of filled in: a run of edges on no line
 * (`fitted` null), at most `maxLength` long, between two lines that cross outside the ring within
 * `reach` of both their segments (the drawn corner) and not far beyond the run, becomes one corner
 * at the crossing. Returns the ring and its fits, edge i from corner i.
 */
function tipCorners(
  ring: readonly Point2[],
  fitted: readonly (Placed | null)[],
  reach: number,
  maxLength: number,
): { ring: Point2[]; fitted: (Placed | null)[] } {
  const n = ring.length
  const corner = ring.map((p) => ({ ...p }))
  const dropped = new Set<number>()
  for (let s = 0; s < n; s++) {
    const before = fitted[(s + n - 1) % n]
    if (fitted[s] || !before) continue
    let length = 0
    let e = s
    while (!fitted[e % n] && e - s < n) length += distance(ring[e % n], ring[++e % n])
    const after = fitted[e % n]
    if (!after || after === before || length > maxLength) continue
    const x = crossing(before.line, after.line)
    if (!x || ringHolds(ring, x)) continue
    if (pointSegmentDistance(x, before.seg[0], before.seg[1]) > reach) continue
    if (pointSegmentDistance(x, after.seg[0], after.seg[1]) > reach) continue
    const mid = { x: (ring[s].x + ring[e % n].x) / 2, y: (ring[s].y + ring[e % n].y) / 2 }
    if (distance(x, mid) > PDF_FILL_OUTLINE.tipReachRuns * length + reach) continue
    for (let k = s; k < e; k++) dropped.add(k % n)
    corner[e % n] = x
  }
  if (!dropped.size || n - dropped.size < 3) return { ring: [...ring], fitted: [...fitted] }
  const keep = ring.map((_, i) => i).filter((i) => !dropped.has(i))
  return { ring: keep.map((i) => corner[i]), fitted: keep.map((i) => fitted[i]) }
}

/** What edge (a, b) of a traced ring lies on: a keep segment, the drawing's, or null (its own). */
function edgeLine(
  rings: readonly (readonly Point2[])[],
  a: Point2,
  b: Point2,
  context: FillOutlineContext,
  reach: number,
): Placed | null {
  const f = frame(a, b)
  if (!f) return null
  const { u, n, length } = f
  const minOverlap = PDF_FILL_OUTLINE.minOverlapShare * length
  const fits = (placed: Placed | null) =>
    !!placed &&
    Math.abs(placed.offset) <= reach &&
    placed.t1 - placed.t0 >= Math.min(minOverlap, PDF_FILL_OUTLINE.minOverlapShare * reach * 4)
  for (const seg of context.keep ?? []) {
    const placed = place([seg.a, seg.b], a, u, n, length)
    if (placed && fits(placed)) return placed
  }
  // A step of the cells along a slanted line (short, at an angle to it, both ends near it).
  const short = length <= PDF_FILL_OUTLINE.stepCells * context.cellMm
  // Lines on the open side are preferred: a traced face lies inside its edges.
  const filled = filledSide(rings, a, u, n, length, 0.25 * context.cellMm)
  const box = padBox(pointsBox([a, b]), reach)
  let best: Placed | null = null
  let bestScore = Infinity
  for (const s of context.edges.index.query(box)) {
    if (!usable(context.edges.kind[s], !!context.dashed) || context.skip?.has(s)) continue
    const ends = segmentEnds(context.edges, s)
    const placed = place(ends, a, u, n, length) ?? (short ? stepOn(ends, a, b, n, reach) : null)
    if (!placed || !fits(placed)) continue
    const inward = placed.offset * filled > 0.5 * context.cellMm
    const score = Math.abs(placed.offset) + (inward ? context.cellMm : 0)
    if (score < bestScore) {
      bestScore = score
      best = placed
    }
  }
  return best
}

// ── Measure to ──────────────────────────────────────────────────────────────────────────────

/**
 * The rings of one area (outer first, then holes; as `refineOutline` returns them) moved to the
 * walls' centerline or outside face (step 4). See the file comment.
 */
export function measureToOffset(
  rings: readonly (readonly Point2[])[],
  context: FillOutlineContext,
  measureTo: FillMeasureTo,
  options: { maxWallRealMm?: number } = {},
): MeasureToResult {
  const copy = () => rings.map((ring) => ring.map((p) => ({ ...p })))
  if (measureTo === 'inside' || rings.length === 0)
    return { rings: copy(), edges: rings.map(() => []), fellBack: false, droppedHoles: 0 }
  const box = pointsBox(rings[0])
  const ratio = context.ratioAt?.({ x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 })
  const maxWall =
    ratio && ratio > 0 ? (options.maxWallRealMm ?? PDF_FILL_OUTLINE.maxWallRealMm) / ratio : 0
  const onLine = Math.max(
    PDF_FILL_OUTLINE.onLineMinMm,
    PDF_FILL_OUTLINE.onLineCells * context.cellMm,
  )
  const share = measureTo === 'centerline' ? 0.5 : 1
  let fellBack = false
  let droppedHoles = 0
  const edges: FillEdgeResult[][] = []
  const moved: Point2[][] = []
  rings.forEach((ring, r) => {
    const n = ring.length
    const lines: Line[] = []
    const results: FillEdgeResult[] = []
    for (let i = 0; i < n; i++) {
      const a = ring[i]
      const b = ring[(i + 1) % n]
      const f = frame(a, b)
      if (!f) {
        lines.push({ p: a, u: { x: 1, y: 0 } })
        results.push({ measure: 'free', thicknessMm: null })
        continue
      }
      const out = -filledSide(rings, a, f.u, f.n, f.length, onLine)
      const normal = { x: f.n.x * out, y: f.n.y * out }
      // Without a scale no wall can be measured: every wall face stays on the inside face. A hole
      // on no wall body (a column, a shaft) is measured across itself.
      let wall =
        maxWall > 0
          ? wallAt(context, a, f.u, normal, f.length, onLine, maxWall)
          : onLineCoverage(context, a, f.u, normal, f.length, onLine) >=
              PDF_FILL_OUTLINE.wallFaceShare
            ? 'none'
            : null
      if (r > 0 && wall === 'none') wall = acrossHole(ring, i, f.u, normal, onLine, maxWall) ?? wall
      const result: FillEdgeResult =
        wall === null
          ? { measure: 'free', thicknessMm: null }
          : wall === 'none'
            ? { measure: 'no-wall', thicknessMm: null }
            : { measure: 'wall', thicknessMm: wall }
      if (result.measure === 'no-wall') fellBack = true
      results.push(result)
      const by = result.measure === 'wall' ? share * (result.thicknessMm ?? 0) : 0
      lines.push({ p: addScaled(a, normal, by), u: f.u })
    }
    edges.push(results)
    const cornerReach = Math.max(PDF_FILL_OUTLINE.cornerCells * context.cellMm, 2 * maxWall)
    const next = cleanRing(cornersOf(ring, lines, cornerReach))
    const area = ringArea(ring)
    const valid =
      next.length >= 3 &&
      simpleRing(next) &&
      Math.sign(ringArea(next)) === Math.sign(area) &&
      Math.abs(ringArea(next)) > 1e-6
    if (r > 0) {
      // A hole moves inwards into itself: one that closes up or turns over is gone.
      if (!valid || Math.abs(ringArea(next)) > Math.abs(area)) droppedHoles++
      else moved.push(next)
      return
    }
    if (!valid || Math.abs(ringArea(next)) < Math.abs(area)) {
      fellBack = true
      moved.push(ring.map((p) => ({ ...p })))
    } else moved.push(next)
  })
  return {
    rings: moved,
    edges,
    fellBack,
    droppedHoles,
    ...(maxWall > 0 ? {} : { noScale: true as const }),
  }
}

/** The share of the edge (a, u, length) the page's lines lying on it cover. */
function onLineCoverage(
  context: FillOutlineContext,
  a: Point2,
  u: Point2,
  normal: Point2,
  length: number,
  onLine: number,
): number {
  const spans = onLineSpans(context, a, u, normal, length, onLine)
  return covered(spans) / length
}

function onLineSpans(
  context: FillOutlineContext,
  a: Point2,
  u: Point2,
  normal: Point2,
  length: number,
  onLine: number,
): [number, number][] {
  const box = padBox(pointsBox([a, addScaled(a, u, length)]), onLine)
  const spans: [number, number][] = []
  for (const s of context.edges.index.query(box)) {
    if (!usable(context.edges.kind[s], !!context.dashed) || context.skip?.has(s)) continue
    const placed = place(segmentEnds(context.edges, s), a, u, normal, length)
    if (placed && Math.abs(placed.offset) <= onLine) spans.push([placed.t0, placed.t1])
  }
  return spans
}

/** The length of the union of spans. */
function covered(spans: [number, number][]): number {
  spans.sort((p, q) => p[0] - q[0])
  let total = 0
  let end = -Infinity
  for (const [t0, t1] of spans) {
    if (t1 <= end) continue
    total += t1 - Math.max(t0, end)
    end = t1
  }
  return total
}

/** The page's wall bodies with their boxes, kept per page read (`PageEdges.wallBodies()`). */
const bodyBoxes = new WeakMap<PageEdges, { bodies: readonly WallBody[]; boxes: PdfBox[] }>()

function wallBodiesOf(edges: PageEdges): { bodies: readonly WallBody[]; boxes: PdfBox[] } {
  let known = bodyBoxes.get(edges)
  if (!known) {
    const bodies = edges.wallBodies()
    known = {
      bodies,
      boxes: bodies.map((body) =>
        pointsBox([body.faces[0].a, body.faces[0].b, body.faces[1].a, body.faces[1].b]),
      ),
    }
    bodyBoxes.set(edges, known)
  }
  return known
}

/**
 * The wall the edge lies on, from the page's wall bodies (`./wall-bodies.ts`: the one recognition
 * of walls, shared with the wall outputs): its thickness (paper mm) when the edge lies on a body's
 * face with the other face on its outer side, no thicker than `maxWall`; `none` when the edge lies
 * on lines but on no such body; null when it lies on no line (a free edge).
 */
function wallAt(
  context: FillOutlineContext,
  a: Point2,
  u: Point2,
  normal: Point2,
  length: number,
  onLine: number,
  maxWall: number,
): number | 'none' | null {
  const spans = onLineSpans(context, a, u, normal, length, onLine)
  if (covered([...spans]) < PDF_FILL_OUTLINE.wallFaceShare * length) return null
  const { bodies, boxes } = wallBodiesOf(context.edges)
  const reach = padBox(pointsBox([a, addScaled(a, u, length)]), maxWall + onLine)
  const sin = Math.sin((PDF_FILL_OUTLINE.maxAngleDeg * Math.PI) / 180)
  // Bodies with a face along the edge and the other beyond it: their span along the edge.
  const faces: { t0: number; t1: number; thickness: number }[] = []
  bodies.forEach((body, k) => {
    const b = boxes[k]
    if (b.maxX < reach.minX || b.minX > reach.maxX || b.maxY < reach.minY || b.minY > reach.maxY)
      return
    if (body.thicknessMm > maxWall + onLine) return
    for (const [mine, other] of [
      [body.faces[0], body.faces[1]],
      [body.faces[1], body.faces[0]],
    ] as const) {
      const d = sub(mine.b, mine.a)
      const l = Math.hypot(d.x, d.y)
      if (l < 1e-9 || Math.abs(cross(u, { x: d.x / l, y: d.y / l })) > sin) continue
      const off = (p: Point2) => dot(sub(p, a), normal)
      if (Math.abs(off(mine.a)) > onLine || Math.abs(off(mine.b)) > onLine) continue
      if ((off(other.a) + off(other.b)) / 2 <= onLine) continue
      const ta = dot(sub(mine.a, a), u)
      const tb = dot(sub(mine.b, a), u)
      faces.push({ t0: Math.min(ta, tb), t1: Math.max(ta, tb), thickness: body.thicknessMm })
    }
  })
  const samples = PDF_FILL_OUTLINE.wallSamples
  const hits: number[] = []
  let looked = 0
  for (let k = 0; k < samples; k++) {
    const t = ((k + 0.5) / samples) * length
    // Only where the edge lies on a line (not across a door opening).
    if (!spans.some(([t0, t1]) => t >= t0 - onLine && t <= t1 + onLine)) continue
    looked++
    let nearest = Infinity
    for (const face of faces)
      if (t >= face.t0 - onLine && t <= face.t1 + onLine && face.thickness < nearest)
        nearest = face.thickness
    if (Number.isFinite(nearest)) hits.push(nearest)
  }
  if (!looked) return 'none'
  hits.sort((p, q) => p - q)
  const median = hits[Math.floor(hits.length / 2)]
  const agreeing = hits.filter(
    (h) => Math.abs(h - median) <= PDF_FILL_OUTLINE.wallThicknessSpread * median + onLine,
  )
  if (!hits.length || agreeing.length < PDF_FILL_OUTLINE.wallHitShare * looked) return 'none'
  return agreeing.reduce((sum, h) => sum + h, 0) / agreeing.length
}

/**
 * A hole's edge `i` measured across the hole (a column or a shaft, no wall): the nearest edge of
 * the same ring parallel to it on its outer side (into the hole) and beside it, up to `maxWall`.
 */
function acrossHole(
  ring: readonly Point2[],
  i: number,
  u: Point2,
  normal: Point2,
  onLine: number,
  maxWall: number,
): number | null {
  const n = ring.length
  const a = ring[i]
  const length = distance(a, ring[(i + 1) % n])
  const sin = Math.sin((PDF_FILL_OUTLINE.maxAngleDeg * Math.PI) / 180)
  let best: number | null = null
  for (let j = 0; j < n; j++) {
    if (j === i) continue
    const p = ring[j]
    const q = ring[(j + 1) % n]
    const f = frame(p, q)
    if (!f || Math.abs(cross(u, f.u)) > sin) continue
    const offset = (dot(sub(p, a), normal) + dot(sub(q, a), normal)) / 2
    if (offset <= onLine || offset > maxWall + onLine) continue
    const tp = dot(sub(p, a), u)
    const tq = dot(sub(q, a), u)
    if (Math.min(length, Math.max(tp, tq)) - Math.max(0, Math.min(tp, tq)) <= 0) continue
    if (best === null || offset < best) best = offset
  }
  return best
}

/** The status note of a Finish (step 4): null when every room found its walls. */
export function measureToNote(roomsOnInsideFace: number): string | null {
  if (roomsOnInsideFace <= 0) return null
  return `${roomsOnInsideFace} ${roomsOnInsideFace === 1 ? 'room' : 'rooms'} measured to the inside face where no wall was found`
}

// ── Parts (Fill area's Finish and the rooms pass) ────────────────────────────────────────────

/** One part as traced, or after refining: its outer ring and its holes, page mm. */
export interface FillTracedPart {
  outer: Point2[]
  inner: Point2[][]
}

/** What refining needs of the page. */
export interface FillRefineContext {
  /** The page's edges as the face map drew them; absent: nothing is refined. */
  edges?: PageEdges
  /** Segments of the page that are no edges (`RegionPage.excluded`). */
  skip?: ReadonlySet<number>
  /** The face map's cell, paper mm. */
  cellMm: number
  /** Edges that keep their place: chords, boundaries, Pen edges. */
  keep: readonly FillOutlineSegment[]
  ratioAt?: (p: Point2) => number | null
  measureTo: FillMeasureTo
  /** The thickest wall Measure to recognises, real mm (default `PDF_FILL_OUTLINE`'s). */
  maxWallRealMm?: number
}

/** A part after refining. */
export interface FillRefinedPart extends FillTracedPart {
  /** Measure to left an edge on the inside face for want of a wall (F6's note). */
  fellBack: boolean
  /** The rings as traced, the fallback when the refined region is not valid. */
  traced: FillTracedPart
}

/**
 * The seam of Finish's steps 3 and 4: parts as traced → parts on the linework, measured to the
 * condition's face, with the count of parts measured to the inside face for want of a wall.
 */
export function refineFillParts(
  parts: readonly FillTracedPart[],
  context: FillRefineContext,
): { parts: FillRefinedPart[]; fellBack: number; note: string | null } {
  let fellBack = 0
  const out = parts.map((part): FillRefinedPart => {
    const traced = { outer: part.outer, inner: part.inner }
    if (!context.edges) return { ...traced, fellBack: false, traced }
    const outline: FillOutlineContext = {
      edges: context.edges,
      cellMm: context.cellMm,
      keep: context.keep,
      ...(context.skip ? { skip: context.skip } : {}),
      ...(context.ratioAt ? { ratioAt: context.ratioAt } : {}),
    }
    const refined = refineOutline([part.outer, ...part.inner], outline)
    const measured = measureToOffset(refined.rings, outline, context.measureTo, {
      ...(context.maxWallRealMm !== undefined ? { maxWallRealMm: context.maxWallRealMm } : {}),
    })
    if (measured.fellBack) fellBack++
    const [outer = part.outer, ...inner] = measured.rings
    return { outer, inner, fellBack: measured.fellBack, traced }
  })
  return { parts: out, fellBack, note: measureToNote(fellBack) }
}
