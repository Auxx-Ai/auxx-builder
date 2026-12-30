/**
 * The spline kernel: a clamped, non-rational cubic B-spline saved in the chord frame of its two end
 * points (`model/spline.ts`). Pure and renderer-free; every consumer reads splines through this
 * module (`curves.ts` dispatches to it for the `spline` sketch curve kind).
 *
 * Two layers:
 * - **Frame data** (`SplineData`): what is saved. `splineFromFitPoints` fits Spline Through Points.
 * - **World splines** (`WorldSpline`): the data placed between two world points
 *   (`worldSpline(start, end, data)`), on which evaluation, length, closest point, split and the
 *   rest work, in millimeters.
 */
import { SPLINE_DERIVED_TOLERANCE_MM } from '../../config/tolerances'
import type { SplineData, SplineFramePoint } from '../../model/spline'
import { SPLINE_DEGREE } from '../../model/spline'
import type { Point2 } from '../vec2'

/** A spline placed in the world: the control polygon in millimeters and the clamped knots. */
export interface WorldSpline {
  knots: readonly number[]
  controlPoints: readonly Point2[]
}

// ----- Chord frame ------------------------------------------------------------------------------

/** World point of chord-frame point `p` on the chord `start → end`. */
export function frameToWorld(start: Point2, end: Point2, p: SplineFramePoint): Point2 {
  const dx = end.x - start.x,
    dy = end.y - start.y
  return { x: start.x + p.x * dx - p.y * dy, y: start.y + p.x * dy + p.y * dx }
}

/** Chord-frame point of world point `p` on the chord `start → end` (a zero chord gives `(0, 0)`). */
export function worldToFrame(start: Point2, end: Point2, p: Point2): SplineFramePoint {
  const dx = end.x - start.x,
    dy = end.y - start.y,
    c2 = dx * dx + dy * dy
  if (!(c2 > 0)) return { x: 0, y: 0 }
  const rx = p.x - start.x,
    ry = p.y - start.y
  return { x: (rx * dx + ry * dy) / c2, y: (ry * dx - rx * dy) / c2 }
}

/** The saved spline placed between `start` and `end`. */
export function worldSpline(start: Point2, end: Point2, data: SplineData): WorldSpline {
  return {
    knots: data.knots,
    controlPoints: data.controlPoints.map((p) => frameToWorld(start, end, p)),
  }
}

/** World fit points of a saved spline, ends included: `start`, the fit points, `end`. */
export function worldFitPoints(start: Point2, end: Point2, data: SplineData): Point2[] {
  return [start, ...(data.fitPoints ?? []).map((p) => frameToWorld(start, end, p)), end]
}

// ----- Evaluation -------------------------------------------------------------------------------

/** The knot span index `i` with `knots[i] <= u < knots[i + 1]` (the last span for `u = 1`). */
function findSpan(knots: readonly number[], n: number, u: number): number {
  const p = SPLINE_DEGREE
  if (u >= knots[n + 1]) return n
  if (u <= knots[p]) return p
  let low = p,
    high = n + 1
  while (high - low > 1) {
    const mid = (low + high) >> 1
    if (u < knots[mid]) high = mid
    else low = mid
  }
  return low
}

/** Basis function values and derivatives up to `order` at `u` in span `i` (The NURBS Book A2.3). */
function basisDerivatives(
  knots: readonly number[],
  i: number,
  u: number,
  order: number,
): number[][] {
  const p = SPLINE_DEGREE
  const ndu: number[][] = Array.from({ length: p + 1 }, () => new Array(p + 1).fill(0))
  const left = new Array(p + 1).fill(0),
    right = new Array(p + 1).fill(0)
  ndu[0][0] = 1
  for (let j = 1; j <= p; j++) {
    left[j] = u - knots[i + 1 - j]
    right[j] = knots[i + j] - u
    let saved = 0
    for (let r = 0; r < j; r++) {
      ndu[j][r] = right[r + 1] + left[j - r]
      const temp = ndu[r][j - 1] / ndu[j][r]
      ndu[r][j] = saved + right[r + 1] * temp
      saved = left[j - r] * temp
    }
    ndu[j][j] = saved
  }
  const ders: number[][] = Array.from({ length: order + 1 }, () => new Array(p + 1).fill(0))
  for (let j = 0; j <= p; j++) ders[0][j] = ndu[j][p]
  const a: number[][] = [new Array(p + 1).fill(0), new Array(p + 1).fill(0)]
  for (let r = 0; r <= p; r++) {
    let s1 = 0,
      s2 = 1
    a[0][0] = 1
    for (let k = 1; k <= order; k++) {
      let d = 0
      const rk = r - k,
        pk = p - k
      if (r >= k) {
        a[s2][0] = a[s1][0] / ndu[pk + 1][rk]
        d = a[s2][0] * ndu[rk][pk]
      }
      const j1 = rk >= -1 ? 1 : -rk
      const j2 = r - 1 <= pk ? k - 1 : p - r
      for (let j = j1; j <= j2; j++) {
        a[s2][j] = (a[s1][j] - a[s1][j - 1]) / ndu[pk + 1][rk + j]
        d += a[s2][j] * ndu[rk + j][pk]
      }
      if (r <= pk) {
        a[s2][k] = -a[s1][k - 1] / ndu[pk + 1][r]
        d += a[s2][k] * ndu[r][pk]
      }
      ders[k][r] = d
      const t = s1
      s1 = s2
      s2 = t
    }
  }
  let factor = p
  for (let k = 1; k <= order; k++) {
    for (let j = 0; j <= p; j++) ders[k][j] *= factor
    factor *= p - k
  }
  return ders
}

/** The point and derivatives up to `order` (at most 3) at parameter `u` in [0, 1]. */
export function splineDerivatives(
  spline: WorldSpline,
  u: number,
  order = 2,
  spanIndex?: number,
): Point2[] {
  const { knots, controlPoints } = spline
  const n = controlPoints.length - 1
  const t = Math.min(1, Math.max(0, u))
  const span = spanIndex ?? findSpan(knots, n, t)
  const d = Math.min(order, SPLINE_DEGREE)
  const basis = basisDerivatives(knots, span, t, d)
  const out: Point2[] = []
  for (let k = 0; k <= d; k++) {
    let x = 0,
      y = 0
    for (let j = 0; j <= SPLINE_DEGREE; j++) {
      const c = controlPoints[span - SPLINE_DEGREE + j]
      x += basis[k][j] * c.x
      y += basis[k][j] * c.y
    }
    out.push({ x, y })
  }
  return out
}

/** The point at parameter `u` in [0, 1]. */
export const splinePointAt = (spline: WorldSpline, u: number): Point2 =>
  splineDerivatives(spline, u, 0)[0]

/** The first derivative at `u` (not normalized). */
export const splineDerivativeAt = (spline: WorldSpline, u: number): Point2 =>
  splineDerivatives(spline, u, 1)[1]

/** Signed curvature at `u` (positive turning counterclockwise); 0 where the derivative vanishes. */
export function splineCurvatureAt(spline: WorldSpline, u: number): number {
  const [, d1, d2] = splineDerivatives(spline, u, 2)
  const speed = Math.hypot(d1.x, d1.y)
  return speed > 0 ? (d1.x * d2.y - d1.y * d2.x) / speed ** 3 : 0
}

/** The distinct interior knots, the parameters where one cubic span meets the next. */
export function splineBreakpoints(spline: WorldSpline): number[] {
  const inner = spline.knots.slice(SPLINE_DEGREE + 1, -(SPLINE_DEGREE + 1))
  return [0, ...inner.filter((k, i) => i === 0 || k !== inner[i - 1]), 1]
}

// ----- Fitting (Spline Through Points, SPL3) ----------------------------------------------------

/**
 * Centripetal parameters (α = 0.5) of `points`, from 0 to 1. Repeated points take a tiny step so the
 * parameters stay strictly increasing.
 */
export function centripetalParameters(points: readonly Point2[]): number[] {
  const steps = points
    .slice(1)
    .map((p, i) => Math.sqrt(Math.hypot(p.x - points[i].x, p.y - points[i].y)))
  const total = steps.reduce((a, b) => a + b, 0)
  if (!(total > 0)) return points.map((_, i) => i / Math.max(1, points.length - 1))
  const out = [0]
  for (const s of steps) out.push(out.at(-1)! + Math.max(s, total * 1e-9) / total)
  const last = out.at(-1)!
  return out.map((v, i) => (i === out.length - 1 ? 1 : v / last))
}

/** Solve the dense linear system `a · x = b` (rows of `a`), in place, by partial pivoting. */
function solve(a: number[][], b: number[][]): number[][] {
  const n = a.length
  for (let c = 0; c < n; c++) {
    let pivot = c
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[pivot][c])) pivot = r
    ;[a[c], a[pivot]] = [a[pivot], a[c]]
    ;[b[c], b[pivot]] = [b[pivot], b[c]]
    for (let r = c + 1; r < n; r++) {
      const f = a[r][c] / a[c][c]
      if (f === 0) continue
      for (let k = c; k < n; k++) a[r][k] -= f * a[c][k]
      for (let k = 0; k < b[r].length; k++) b[r][k] -= f * b[c][k]
    }
  }
  const x = b.map((row) => row.map(() => 0))
  for (let r = n - 1; r >= 0; r--)
    for (let k = 0; k < b[r].length; k++) {
      let s = b[r][k]
      for (let c = r + 1; c < n; c++) s -= a[r][c] * x[c][k]
      x[r][k] = s / a[r][r]
    }
  return x
}

/** Optional end tangents for a fit (directions; only their direction is used). */
export interface SplineFitEnds {
  startTangent?: Point2
  endTangent?: Point2
}

/**
 * The cubic B-spline through `points` (world, at least 2; the first and last are the ends), with
 * centripetal parameters, natural ends unless an end tangent is given (then the end direction is
 * that tangent, its magnitude the chord length). Returned as world control points and knots.
 */
export function fitWorldSpline(points: readonly Point2[], ends: SplineFitEnds = {}): WorldSpline {
  const m = points.length - 1
  const params = centripetalParameters(points)
  // Interpolation knots: the parameters as interior knots, plus two extra rows for the end conditions.
  const knots = [0, 0, 0, 0, ...params.slice(1, -1), 1, 1, 1, 1]
  const count = m + 3
  const rows: number[][] = []
  const rhs: number[][] = []
  const spline = (cps: Point2[]): WorldSpline => ({ knots, controlPoints: cps })
  const basisRow = (u: number, order: number): number[] => {
    const row = new Array(count).fill(0)
    const span = findSpan(knots, count - 1, u)
    const ders = basisDerivatives(knots, span, u, order)
    for (let j = 0; j <= SPLINE_DEGREE; j++) row[span - SPLINE_DEGREE + j] = ders[order][j]
    return row
  }
  const chord = Math.hypot(points[m].x - points[0].x, points[m].y - points[0].y) || 1
  const endRow = (u: number, tangent: Point2 | undefined): void => {
    if (tangent) {
      const l = Math.hypot(tangent.x, tangent.y) || 1
      rows.push(basisRow(u, 1))
      rhs.push([(tangent.x / l) * chord, (tangent.y / l) * chord])
    } else {
      rows.push(basisRow(u, 2))
      rhs.push([0, 0])
    }
  }
  rows.push(basisRow(0, 0))
  rhs.push([points[0].x, points[0].y])
  endRow(0, ends.startTangent)
  for (let k = 1; k < m; k++) {
    rows.push(basisRow(params[k], 0))
    rhs.push([points[k].x, points[k].y])
  }
  endRow(1, ends.endTangent)
  rows.push(basisRow(1, 0))
  rhs.push([points[m].x, points[m].y])
  const solved = solve(rows, rhs)
  const cps = solved.map(([x, y]) => ({ x, y }))
  cps[0] = { ...points[0] }
  cps[count - 1] = { ...points[m] }
  return spline(cps)
}

/** World spline → saved frame data between its own first and last control points. */
export function splineDataOf(spline: WorldSpline, fitPoints?: readonly Point2[]): SplineData {
  const start = spline.controlPoints[0],
    end = spline.controlPoints.at(-1)!
  const controlPoints = spline.controlPoints.map((p) => worldToFrame(start, end, p))
  controlPoints[0] = { x: 0, y: 0 }
  controlPoints[controlPoints.length - 1] = { x: 1, y: 0 }
  const interior = fitPoints?.slice(1, -1).map((p) => worldToFrame(start, end, p))
  return {
    knots: [...spline.knots],
    controlPoints,
    ...(interior && interior.length > 0 ? { fitPoints: interior } : {}),
  }
}

/**
 * Spline Through Points (SPL3) as saved data: the spline through `points` (world, ends included,
 * at least 3 distinct points, the ends distinct), with tangent flags for given end tangents.
 */
export function splineFromFitPoints(
  points: readonly Point2[],
  ends: SplineFitEnds = {},
): SplineData {
  const data = splineDataOf(fitWorldSpline(points, ends), points)
  return {
    ...data,
    ...(ends.startTangent ? { startTangent: true } : {}),
    ...(ends.endTangent ? { endTangent: true } : {}),
  }
}

/** Refit saved data whose end points moved or whose fit points changed (world fit points, ends included). */
export const refitSpline = splineFromFitPoints

// ----- Flattening -------------------------------------------------------------------------------

/**
 * Points along the spline from start to end, ends included, with at most `toleranceMm` chord error
 * (adaptive midpoint subdivision per cubic span, depth-limited).
 */
export function flattenSpline(spline: WorldSpline, toleranceMm = 0.5): Point2[] {
  const out: Point2[] = [splinePointAt(spline, 0)]
  const go = (u0: number, p0: Point2, u1: number, p1: Point2, depth: number) => {
    const um = (u0 + u1) / 2
    const pm = splinePointAt(spline, um)
    const q1 = splinePointAt(spline, (u0 + um) / 2),
      q3 = splinePointAt(spline, (um + u1) / 2)
    const dx = p1.x - p0.x,
      dy = p1.y - p0.y,
      l = Math.hypot(dx, dy)
    const dev = (q: Point2) =>
      l > 0
        ? Math.abs((q.x - p0.x) * dy - (q.y - p0.y) * dx) / l
        : Math.hypot(q.x - p0.x, q.y - p0.y)
    if (depth < 16 && (depth < 1 || Math.max(dev(pm), dev(q1), dev(q3)) > toleranceMm)) {
      go(u0, p0, um, pm, depth + 1)
      go(um, pm, u1, p1, depth + 1)
    } else out.push(p1)
  }
  const breaks = splineBreakpoints(spline)
  for (let i = 1; i < breaks.length; i++)
    go(
      breaks[i - 1],
      splinePointAt(spline, breaks[i - 1]),
      breaks[i],
      splinePointAt(spline, breaks[i]),
      0,
    )
  return out
}

// ----- Bézier form (PDF, SPL13) -----------------------------------------------------------------

/** One cubic Bézier span: start, two controls, end. */
export interface CubicBezier {
  p0: Point2
  c1: Point2
  c2: Point2
  p3: Point2
}

/**
 * The spline as exact cubic Béziers, one per nonzero knot span (Hermite form of each polynomial
 * span, derivatives taken inside the span so multiple knots stay exact).
 */
export function splineBeziers(spline: WorldSpline): CubicBezier[] {
  const { knots } = spline
  const out: CubicBezier[] = []
  for (let i = SPLINE_DEGREE; i < spline.controlPoints.length; i++) {
    const a = knots[i],
      b = knots[i + 1]
    if (!(b > a)) continue
    const [p0, d0] = splineDerivatives(spline, a, 1, i)
    const [p3, d3] = splineDerivatives(spline, b, 1, i)
    const h = (b - a) / 3
    out.push({
      p0,
      c1: { x: p0.x + d0.x * h, y: p0.y + d0.y * h },
      c2: { x: p3.x - d3.x * h, y: p3.y - d3.y * h },
      p3,
    })
  }
  return out
}

// ----- Arcs (SPL7) ------------------------------------------------------------------------------

/** One piece of a spline as an arc: `bulge` as a sketch arc's (`tan(sweep / 4)`), 0 for straight. */
export interface SplineArcPiece {
  start: Point2
  end: Point2
  bulge: number
}

const unitOf = (v: Point2): Point2 => {
  const l = Math.hypot(v.x, v.y)
  return l > 0 ? { x: v.x / l, y: v.y / l } : { x: 1, y: 0 }
}

/** The arc from `a` leaving along unit `t` to `b`. */
function arcPiece(a: Point2, t: Point2, b: Point2): SplineArcPiece {
  const cx = b.x - a.x,
    cy = b.y - a.y
  const sweep = 2 * Math.atan2(t.x * cy - t.y * cx, t.x * cx + t.y * cy)
  return { start: a, end: b, bulge: Math.abs(sweep) < 1e-12 ? 0 : Math.tan(sweep / 4) }
}

/** The biarc between two points with unit tangents (equal tangent lengths). */
function biarc(p0: Point2, t0: Point2, p1: Point2, t1: Point2): SplineArcPiece[] {
  const vx = p1.x - p0.x,
    vy = p1.y - p0.y
  const tx = t0.x + t1.x,
    ty = t0.y + t1.y
  const denom = 2 * (1 - (t0.x * t1.x + t0.y * t1.y))
  const vt = vx * tx + vy * ty,
    vv = vx * vx + vy * vy
  const d =
    Math.abs(denom) < 1e-12
      ? vv / (4 * Math.max(1e-12, vx * t1.x + vy * t1.y))
      : (-vt + Math.sqrt(vt * vt + denom * vv)) / denom
  const q0 = { x: p0.x + t0.x * d, y: p0.y + t0.y * d },
    q1 = { x: p1.x - t1.x * d, y: p1.y - t1.y * d }
  const j = { x: (q0.x + q1.x) / 2, y: (q0.y + q1.y) / 2 }
  return [arcPiece(p0, t0, j), arcPiece(j, unitOf({ x: q1.x - q0.x, y: q1.y - q0.y }), p1)]
}

/** The circle of an arc piece (null: straight or degenerate). */
function pieceCircle(
  piece: SplineArcPiece,
): { center: Point2; radius: number; sweep: number } | null {
  const { start: a, end: b, bulge } = piece
  const cx = b.x - a.x,
    cy = b.y - a.y,
    chord = Math.hypot(cx, cy)
  if (bulge === 0 || !(chord > 0)) return null
  const radius = (chord * (1 + bulge * bulge)) / (4 * Math.abs(bulge))
  const offset = (chord * (1 - bulge * bulge)) / (4 * bulge)
  const center = {
    x: (a.x + b.x) / 2 - (cy / chord) * offset,
    y: (a.y + b.y) / 2 + (cx / chord) * offset,
  }
  return { center, radius, sweep: 4 * Math.atan(bulge) }
}

/** Distance from `p` to the arc piece itself (its sweep, not its whole circle). */
export function splineArcPieceDistance(piece: SplineArcPiece, p: Point2): number {
  const { start: a, end: b } = piece
  const toEnds = Math.min(Math.hypot(p.x - a.x, p.y - a.y), Math.hypot(p.x - b.x, p.y - b.y))
  const circle = pieceCircle(piece)
  if (!circle) {
    const cx = b.x - a.x,
      cy = b.y - a.y,
      c2 = cx * cx + cy * cy
    if (!(c2 > 0)) return toEnds
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * cx + (p.y - a.y) * cy) / c2))
    return Math.hypot(p.x - a.x - t * cx, p.y - a.y - t * cy)
  }
  const { center, radius, sweep } = circle
  const from = Math.atan2(a.y - center.y, a.x - center.x)
  const angle = Math.atan2(p.y - center.y, p.x - center.x)
  const tau = 2 * Math.PI
  const along = (((Math.sign(sweep) * (angle - from)) % tau) + tau) % tau
  if (along <= Math.abs(sweep)) return Math.abs(Math.hypot(p.x - center.x, p.y - center.y) - radius)
  return toEnds
}

/** A biarc of `splineArcRanges`: its two pieces and the spline parameters it replaces. */
export interface SplineArcRange {
  u0: number
  u1: number
  pieces: SplineArcPiece[]
}

/**
 * The biarcs of `splineToArcs` with the parameter range each replaces: per knot span, subdivided
 * until 16 samples of the range lie within `toleranceMm` of the biarc (true distance to the arcs).
 */
export function splineArcRanges(spline: WorldSpline, toleranceMm = 0.1): SplineArcRange[] {
  const out: SplineArcRange[] = []
  const go = (u0: number, u1: number, depth: number) => {
    const [p0, d0] = splineDerivatives(spline, u0, 1)
    const [p1, d1] = splineDerivatives(spline, u1, 1)
    const pair = biarc(p0, unitOf(d0), p1, unitOf(d1))
    let err = 0
    for (let i = 1; i < 16 && err <= toleranceMm; i++) {
      const q = splinePointAt(spline, u0 + ((u1 - u0) * i) / 16)
      err = Math.max(
        err,
        Math.min(splineArcPieceDistance(pair[0], q), splineArcPieceDistance(pair[1], q)),
      )
    }
    if (err <= toleranceMm || depth >= 14) {
      const pieces = pair.filter((p) => Math.hypot(p.end.x - p.start.x, p.end.y - p.start.y) > 1e-9)
      if (pieces.length) out.push({ u0, u1, pieces })
    } else {
      const um = (u0 + u1) / 2
      go(u0, um, depth + 1)
      go(um, u1, depth + 1)
    }
  }
  const breaks = splineBreakpoints(spline)
  for (let i = 1; i < breaks.length; i++) go(breaks[i - 1], breaks[i], 0)
  return out
}

/**
 * The spline as a tangent-continuous chain of arcs within `toleranceMm` (biarcs per knot span,
 * subdivided until 16 samples per piece lie within the tolerance). Ends are exact.
 */
export function splineToArcs(spline: WorldSpline, toleranceMm = 0.1): SplineArcPiece[] {
  return splineArcRanges(spline, toleranceMm).flatMap((range) => range.pieces)
}

// ----- Measures (SPL8) --------------------------------------------------------------------------

/** Re-exported from `config/tolerances`. */
export { SPLINE_DERIVED_TOLERANCE_MM }

/** An axis-aligned box. */
export interface SplineBox {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

const boxOf = (points: readonly Point2[]): SplineBox => {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity
  for (const p of points) {
    if (p.x < minX) minX = p.x
    if (p.y < minY) minY = p.y
    if (p.x > maxX) maxX = p.x
    if (p.y > maxY) maxY = p.y
  }
  return { minX, minY, maxX, maxY }
}

/** The box of the control polygon: it contains the curve (convex hull property). Cheap. */
export const splineHullBox = (spline: WorldSpline): SplineBox => boxOf(spline.controlPoints)

const speedAt = (spline: WorldSpline, u: number, span?: number): number => {
  const d = splineDerivatives(spline, u, 1, span)[1]
  return Math.hypot(d.x, d.y)
}

// Gauss–Legendre, 5 points on [-1, 1].
const GL5_X = [0, -0.5384693101056831, 0.5384693101056831, -0.906179845938664, 0.906179845938664]
const GL5_W = [
  0.5688888888888889, 0.47862867049936647, 0.47862867049936647, 0.23692688505618908,
  0.23692688505618908,
]
// Gauss–Legendre, 3 points: exact for polynomials up to degree 5.
const GL3_X = [-0.7745966692414834, 0, 0.7745966692414834]
const GL3_W = [0.5555555555555556, 0.8888888888888888, 0.5555555555555556]

/** The knot span of the open interval (a, b) inside one polynomial piece. */
const spanOf = (spline: WorldSpline, a: number, b: number): number =>
  findSpan(spline.knots, spline.controlPoints.length - 1, (a + b) / 2)

function gaussSpeed(spline: WorldSpline, a: number, b: number, span: number): number {
  const half = (b - a) / 2,
    mid = (a + b) / 2
  let sum = 0
  for (let i = 0; i < 5; i++) sum += GL5_W[i] * speedAt(spline, mid + half * GL5_X[i], span)
  return sum * half
}

/** Length on [a, b] inside one polynomial piece, adaptive Gauss–Legendre to about 1e-9 mm. */
function pieceLength(spline: WorldSpline, a: number, b: number): number {
  if (!(b > a)) return 0
  const span = spanOf(spline, a, b)
  const go = (lo: number, hi: number, whole: number, depth: number): number => {
    const mid = (lo + hi) / 2
    const left = gaussSpeed(spline, lo, mid, span),
      right = gaussSpeed(spline, mid, hi, span)
    if (depth >= 24 || Math.abs(left + right - whole) <= 1e-10 * Math.max(1, whole))
      return left + right
    return go(lo, mid, left, depth + 1) + go(mid, hi, right, depth + 1)
  }
  return go(a, b, gaussSpeed(spline, a, b, span), 0)
}

/** Length along the spline from parameter `u0` to `u1` (default the whole curve), in millimeters. */
export function splineLength(spline: WorldSpline, u0 = 0, u1 = 1): number {
  const a = Math.max(0, Math.min(u0, u1)),
    b = Math.min(1, Math.max(u0, u1))
  const breaks = splineBreakpoints(spline)
  let sum = 0
  for (let i = 1; i < breaks.length; i++) {
    const lo = Math.max(a, breaks[i - 1]),
      hi = Math.min(b, breaks[i])
    if (hi > lo) sum += pieceLength(spline, lo, hi)
  }
  return sum
}

/** The parameter at which the length from the start is `lengthMm` (clamped to the curve). */
export function splineParameterAtLength(spline: WorldSpline, lengthMm: number): number {
  if (!(lengthMm > 0)) return 0
  const breaks = splineBreakpoints(spline)
  let walked = 0
  for (let i = 1; i < breaks.length; i++) {
    const lo = breaks[i - 1],
      hi = breaks[i]
    const piece = pieceLength(spline, lo, hi)
    if (walked + piece < lengthMm && i < breaks.length - 1) {
      walked += piece
      continue
    }
    // The length ends exactly at this span's end (an interior knot) or beyond the last span.
    if (walked + piece <= lengthMm) return hi
    // Newton on L(lo, u) = target, kept inside a shrinking bracket.
    const target = lengthMm - walked
    let low = lo,
      high = hi,
      u = lo + ((hi - lo) * target) / Math.max(piece, 1e-300)
    for (let step = 0; step < 60; step++) {
      const f = pieceLength(spline, lo, u) - target
      if (Math.abs(f) <= 1e-9) break
      if (f > 0) high = u
      else low = u
      const speed = speedAt(spline, u)
      let next = speed > 0 ? u - f / speed : (low + high) / 2
      if (!(next > low && next < high)) next = (low + high) / 2
      if (Math.abs(next - u) < 1e-15) break
      u = next
    }
    return u
  }
  return 1
}

/** The parameter `fraction` (0 to 1) of the way along the spline by length. */
export const splineParameterAtFraction = (spline: WorldSpline, fraction: number): number =>
  fraction <= 0
    ? 0
    : fraction >= 1
      ? 1
      : splineParameterAtLength(spline, fraction * splineLength(spline))

/** The polynomial pieces as exact cubic Béziers with their parameter ranges. */
export function splineSpanBeziers(
  spline: WorldSpline,
): { u0: number; u1: number; bezier: CubicBezier }[] {
  const breaks = splineBreakpoints(spline)
  return breaks
    .slice(1)
    .map((u1, i) => ({ u0: breaks[i], u1, bezier: subBezier(spline, breaks[i], u1) }))
}

/** The exact cubic Bézier of the spline on [a, b] inside one polynomial piece. */
function subBezier(spline: WorldSpline, a: number, b: number): CubicBezier {
  const span = spanOf(spline, a, b)
  const [p0, d0] = splineDerivatives(spline, a, 1, span)
  const [p3, d3] = splineDerivatives(spline, b, 1, span)
  const h = (b - a) / 3
  return {
    p0,
    c1: { x: p0.x + d0.x * h, y: p0.y + d0.y * h },
    c2: { x: p3.x - d3.x * h, y: p3.y - d3.y * h },
    p3,
  }
}

/** Roots in (0, 1) of a t² + b t + c. */
function quadraticRoots01(a: number, b: number, c: number): number[] {
  const scale = Math.max(Math.abs(a), Math.abs(b), Math.abs(c))
  if (!(scale > 0)) return []
  const out: number[] = []
  if (Math.abs(a) <= 1e-12 * scale) {
    if (Math.abs(b) > 1e-12 * scale) out.push(-c / b)
  } else {
    const disc = b * b - 4 * a * c
    if (disc >= 0) {
      const q = -0.5 * (b + Math.sign(b || 1) * Math.sqrt(disc))
      out.push(q / a)
      if (q !== 0) out.push(c / q)
    }
  }
  return out.filter((t) => t > 0 && t < 1)
}

/**
 * Parameters in (0, 1) where `dot(point, direction)` is stationary (the roots of the derivative of
 * each Bézier piece), in order. With `[0, 1]` they give the extremes along `direction`.
 */
export function splineStationaryParameters(spline: WorldSpline, direction: Point2): number[] {
  const out: number[] = []
  for (const { u0, u1, bezier } of splineSpanBeziers(spline)) {
    const f = (p: Point2) => p.x * direction.x + p.y * direction.y
    const d0 = f(bezier.c1) - f(bezier.p0),
      d1 = f(bezier.c2) - f(bezier.c1),
      d2 = f(bezier.p3) - f(bezier.c2)
    for (const t of quadraticRoots01(d0 - 2 * d1 + d2, 2 * (d1 - d0), d0))
      out.push(u0 + t * (u1 - u0))
  }
  return out.sort((a, b) => a - b)
}

/** Exact axis-aligned bounds of the spline. */
export function splineBounds(spline: WorldSpline): SplineBox {
  const points = [splinePointAt(spline, 0), splinePointAt(spline, 1)]
  for (const direction of [
    { x: 1, y: 0 },
    { x: 0, y: 1 },
  ])
    for (const u of splineStationaryParameters(spline, direction))
      points.push(splinePointAt(spline, u))
  return boxOf(points)
}

/**
 * Signed area between the chord and the curve, positive where the curve runs to the right of
 * start → end (as `curveAreaTerm`): ½ ∮ (p − start) × dp along the curve, exact (3-point Gauss per
 * polynomial piece integrates the quintic integrand exactly).
 */
export function splineAreaTerm(spline: WorldSpline): number {
  const s = splinePointAt(spline, 0)
  const breaks = splineBreakpoints(spline)
  let sum = 0
  for (let i = 1; i < breaks.length; i++) {
    const a = breaks[i - 1],
      b = breaks[i]
    const span = spanOf(spline, a, b)
    const half = (b - a) / 2,
      mid = (a + b) / 2
    for (let k = 0; k < 3; k++) {
      const [p, d] = splineDerivatives(spline, mid + half * GL3_X[k], 1, span)
      sum += GL3_W[k] * half * ((p.x - s.x) * d.y - (p.y - s.y) * d.x)
    }
  }
  return sum / 2
}

/** The closest point of the spline to `p`: its parameter, point and distance. */
export function splineClosestPoint(
  spline: WorldSpline,
  p: Point2,
): { u: number; point: Point2; distance: number } {
  const breaks = splineBreakpoints(spline)
  const samples: { u: number; d: number }[] = []
  const perSpan = 8
  for (let i = 1; i < breaks.length; i++)
    for (let k = i === 1 ? 0 : 1; k <= perSpan; k++) {
      const u = breaks[i - 1] + ((breaks[i] - breaks[i - 1]) * k) / perSpan
      const q = splinePointAt(spline, u)
      samples.push({ u, d: Math.hypot(q.x - p.x, q.y - p.y) })
    }
  // Newton from every local minimum of the samples.
  const starts = samples.filter(
    (s, i) =>
      (i === 0 || s.d <= samples[i - 1].d) && (i === samples.length - 1 || s.d <= samples[i + 1].d),
  )
  let best = { u: 0, point: splinePointAt(spline, 0), distance: Infinity }
  for (const start of starts) {
    let u = start.u
    for (let step = 0; step < 40; step++) {
      const [c, d1, d2] = splineDerivatives(spline, u, 2)
      const rx = c.x - p.x,
        ry = c.y - p.y
      const g = rx * d1.x + ry * d1.y
      const h = d1.x * d1.x + d1.y * d1.y + rx * d2.x + ry * d2.y
      const next = Math.min(
        1,
        Math.max(0, h > 0 ? u - g / h : u - g / Math.max(1e-300, d1.x * d1.x + d1.y * d1.y)),
      )
      if (Math.abs(next - u) < 1e-15) break
      u = next
    }
    const point = splinePointAt(spline, u)
    const distance = Math.hypot(point.x - p.x, point.y - p.y)
    if (distance < best.distance) best = { u, point, distance }
    if (start.d < best.distance) {
      const q = splinePointAt(spline, start.u)
      best = { u: start.u, point: q, distance: start.d }
    }
  }
  return best
}

// ----- Split (knot insertion) -------------------------------------------------------------------

/** One insertion of knot `u` (Boehm). */
function insertKnot(spline: WorldSpline, u: number): WorldSpline {
  const p = SPLINE_DEGREE
  const { knots, controlPoints: cps } = spline
  const k = findSpan(knots, cps.length - 1, u)
  const next: Point2[] = []
  for (let i = 0; i <= cps.length; i++) {
    if (i <= k - p) next.push(cps[i])
    else if (i > k) next.push(cps[i - 1])
    else {
      const a = (u - knots[i]) / (knots[i + p] - knots[i])
      next.push({
        x: a * cps[i].x + (1 - a) * cps[i - 1].x,
        y: a * cps[i].y + (1 - a) * cps[i - 1].y,
      })
    }
  }
  return { knots: [...knots.slice(0, k + 1), u, ...knots.slice(k + 1)], controlPoints: next }
}

/** Interior knots closer than this (parameter) to a split are taken as the split itself. */
const KNOT_SNAP = 1e-9

/**
 * The spline cut at parameter `u` (strictly inside (0, 1)) into two clamped splines, each
 * reparameterized to [0, 1] (knot insertion to full multiplicity: exact, the halves draw the same
 * curve). Null when `u` is not inside.
 */
export function splitSpline(spline: WorldSpline, u: number): [WorldSpline, WorldSpline] | null {
  if (!(u > KNOT_SNAP && u < 1 - KNOT_SNAP)) return null
  const near = spline.knots.find((k) => k > 0 && k < 1 && Math.abs(k - u) <= KNOT_SNAP)
  const at = near ?? u
  let current: WorldSpline = spline
  const multiplicity = () => current.knots.filter((k) => k === at).length
  while (multiplicity() < SPLINE_DEGREE) current = insertKnot(current, at)
  const r = current.knots.indexOf(at)
  const knots = current.knots,
    cps = current.controlPoints
  const left: WorldSpline = {
    knots: [...knots.slice(0, r + SPLINE_DEGREE), at].map((k) => (k === at ? 1 : k / at)),
    controlPoints: cps.slice(0, r),
  }
  const right: WorldSpline = {
    knots: [at, ...knots.slice(r)].map((k) => (k === at ? 0 : (k - at) / (1 - at))),
    controlPoints: cps.slice(r - 1),
  }
  return [left, right]
}

/**
 * Saved data `data` between `start` and `end` cut at parameter `u`: each half as saved data in
 * its own chord frame, and the cut point. Fit points go to the half they lie on (one at the cut is
 * dropped: it becomes the new vertex); the start's tangent flag stays with the first half, the
 * end's with the second, and both halves are flagged tangent at the cut (they meet smoothly). Null when `u` is not inside (0, 1).
 */
export function splitSplineData(
  start: Point2,
  end: Point2,
  data: SplineData,
  u: number,
): { first: SplineData; second: SplineData; point: Point2 } | null {
  const world = worldSpline(start, end, data)
  const halves = splitSpline(world, u)
  if (!halves) return null
  const [left, right] = halves
  const point = right.controlPoints[0]
  const fits = (data.fitPoints ?? []).map((f) => frameToWorld(start, end, f))
  const fitU = fits.map((f) => splineClosestPoint(world, f).u)
  const leftFits = fits.filter((_, i) => fitU[i] < u - KNOT_SNAP)
  const rightFits = fits.filter((_, i) => fitU[i] > u + KNOT_SNAP)
  const first = splineDataOf(left, [start, ...leftFits, point])
  const second = splineDataOf(right, [point, ...rightFits, end])
  if (data.startTangent) first.startTangent = true
  if (data.endTangent) second.endTangent = true
  // The halves meet tangent-continuously at the cut, so each is tangent to the other there (SPL5).
  first.endTangent = true
  second.startTangent = true
  return { first, second, point }
}

// ----- Curvature (SPL8, SPL26) ------------------------------------------------------------------

/** A curvature extreme: its parameter and signed curvature (1/mm, positive turning counterclockwise). */
export interface SplineCurvaturePoint {
  u: number
  curvature: number
}

/**
 * The interior local extremes of the signed curvature (dense samples per polynomial piece, refined
 * by golden-section search), in order. Together with the ends they hold the tightest point.
 */
export function splineCurvatureExtremes(spline: WorldSpline): SplineCurvaturePoint[] {
  const breaks = splineBreakpoints(spline)
  const us: number[] = []
  const perSpan = 24
  for (let i = 1; i < breaks.length; i++)
    for (let k = i === 1 ? 0 : 1; k <= perSpan; k++)
      us.push(breaks[i - 1] + ((breaks[i] - breaks[i - 1]) * k) / perSpan)
  const ks = us.map((u) => splineCurvatureAt(spline, u))
  const out: SplineCurvaturePoint[] = []
  for (let i = 1; i < us.length - 1; i++) {
    const isMax = ks[i] >= ks[i - 1] && ks[i] > ks[i + 1]
    const isMin = ks[i] <= ks[i - 1] && ks[i] < ks[i + 1]
    if (!isMax && !isMin) continue
    const sign = isMax ? 1 : -1
    const f = (u: number) => sign * splineCurvatureAt(spline, u)
    let a = us[i - 1],
      b = us[i + 1]
    const g = (Math.sqrt(5) - 1) / 2
    let c = b - g * (b - a),
      d = a + g * (b - a)
    let fc = f(c),
      fd = f(d)
    for (let step = 0; step < 60 && b - a > 1e-12; step++) {
      if (fc > fd) {
        b = d
        d = c
        fd = fc
        c = b - g * (b - a)
        fc = f(c)
      } else {
        a = c
        c = d
        fc = fd
        d = a + g * (b - a)
        fd = f(d)
      }
    }
    const u = (a + b) / 2
    out.push({ u, curvature: splineCurvatureAt(spline, u) })
  }
  return out
}

/**
 * The tightest point of the spline: its parameter, point and radius (1 / the largest |curvature|),
 * for bend findings (SPL26). Null for a straight spline (no curvature anywhere).
 */
export function splineMinimumRadius(
  spline: WorldSpline,
): { u: number; point: Point2; radiusMm: number } | null {
  const candidates: SplineCurvaturePoint[] = [
    ...splineBreakpoints(spline).map((u) => ({ u, curvature: splineCurvatureAt(spline, u) })),
    ...splineCurvatureExtremes(spline),
  ]
  let best = candidates[0]
  for (const c of candidates) if (Math.abs(c.curvature) > Math.abs(best.curvature)) best = c
  if (!(Math.abs(best.curvature) > 1e-15)) return null
  return { u: best.u, point: splinePointAt(spline, best.u), radiusMm: 1 / Math.abs(best.curvature) }
}

/**
 * Parameters where a line from `from` touches the spline (tangent points), in order: the roots of
 * (C(u) − from) × C′(u), by sign changes of dense samples and bisection.
 */
export function splineTangentParameters(spline: WorldSpline, from: Point2): number[] {
  const g = (u: number) => {
    const [c, d] = splineDerivatives(spline, u, 1)
    return (c.x - from.x) * d.y - (c.y - from.y) * d.x
  }
  const breaks = splineBreakpoints(spline)
  const out: number[] = []
  const perSpan = 16
  for (let i = 1; i < breaks.length; i++) {
    let u0 = breaks[i - 1],
      g0 = g(u0)
    for (let k = 1; k <= perSpan; k++) {
      const u1 = breaks[i - 1] + ((breaks[i] - breaks[i - 1]) * k) / perSpan
      const g1 = g(u1)
      if (g0 === 0 && u0 > 0) out.push(u0)
      else if (g0 * g1 < 0) {
        let a = u0,
          b = u1,
          ga = g0
        for (let step = 0; step < 80 && b - a > 1e-15; step++) {
          const m = (a + b) / 2,
            gm = g(m)
          if (ga * gm <= 0) b = m
          else {
            a = m
            ga = gm
          }
        }
        out.push((a + b) / 2)
      }
      u0 = u1
      g0 = g1
    }
  }
  return out.filter((u, i) => u > 0 && u < 1 && (i === 0 || u - out[i - 1] > 1e-12))
}

// ----- Intersections (SPL8) ---------------------------------------------------------------------

/**
 * A parametric curve on [0, 1] as the intersection search reads it: `box(t0, t1)` must contain the
 * curve between `t0` and `t1` whenever both lie within one piece of `breaks` (0 first, 1 last).
 */
export interface ParametricCurve {
  point(t: number): Point2
  derivative(t: number): Point2
  box(t0: number, t1: number): SplineBox
  breaks: readonly number[]
}

/** A contact found by `intersectParametric`: parameters on both curves, point and residual. */
export interface ParametricHit {
  t: number
  u: number
  point: Point2
  error: number
}

/** The spline as a `ParametricCurve` (boxes of exact sub-Béziers). */
export function splineParametric(spline: WorldSpline): ParametricCurve {
  return {
    point: (t) => splinePointAt(spline, t),
    derivative: (t) => splineDerivativeAt(spline, t),
    box: (t0, t1) => {
      const b = subBezier(spline, t0, t1)
      return boxOf([b.p0, b.c1, b.c2, b.p3])
    },
    breaks: splineBreakpoints(spline),
  }
}

/** The straight segment `p0 → p1` as a `ParametricCurve`. */
export function segmentParametric(p0: Point2, p1: Point2): ParametricCurve {
  const at = (t: number) => ({ x: p0.x + (p1.x - p0.x) * t, y: p0.y + (p1.y - p0.y) * t })
  return {
    point: at,
    derivative: () => ({ x: p1.x - p0.x, y: p1.y - p0.y }),
    box: (t0, t1) => boxOf([at(t0), at(t1)]),
    breaks: [0, 1],
  }
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

/** Refines A(t) = B(u) by damped Gauss–Newton (Levenberg–Marquardt), clamped to [0, 1]². */
function refinePair(a: ParametricCurve, b: ParametricCurve, t0: number, u0: number) {
  let t = t0,
    u = u0
  let pa = a.point(t),
    pb = b.point(u)
  let rx = pa.x - pb.x,
    ry = pa.y - pb.y
  let error = Math.hypot(rx, ry)
  let damping = 1e-9
  for (let step = 0; step < 100 && error > 1e-12; step++) {
    const da = a.derivative(t),
      db = b.derivative(u)
    const h11 = da.x * da.x + da.y * da.y,
      h22 = db.x * db.x + db.y * db.y,
      h12 = -(da.x * db.x + da.y * db.y)
    const g1 = da.x * rx + da.y * ry,
      g2 = -(db.x * rx + db.y * ry)
    const s = Math.max(h11, h22, 1e-30)
    const m11 = h11 + damping * s,
      m22 = h22 + damping * s
    const det = m11 * m22 - h12 * h12
    if (!(Math.abs(det) > 0)) {
      damping *= 10
      continue
    }
    const nt = clamp01(t + (-g1 * m22 + g2 * h12) / det),
      nu = clamp01(u + (-g2 * m11 + g1 * h12) / det)
    const qa = a.point(nt),
      qb = b.point(nu)
    const nrx = qa.x - qb.x,
      nry = qa.y - qb.y
    const nextError = Math.hypot(nrx, nry)
    if (nextError < error) {
      const moved = Math.abs(nt - t) + Math.abs(nu - u)
      t = nt
      u = nu
      pa = qa
      pb = qb
      rx = nrx
      ry = nry
      error = nextError
      damping = Math.max(damping / 10, 1e-15)
      if (moved < 1e-15) break
    } else {
      damping *= 10
      if (damping > 1e12) break
    }
  }
  return { t, u, error, point: { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 } }
}

const diagonal = (b: SplineBox) => Math.hypot(b.maxX - b.minX, b.maxY - b.minY)

/**
 * Contacts of two parametric curves within `toleranceMm`: recursive subdivision of both parameter
 * ranges while their boxes (grown by the tolerance) overlap, then Levenberg–Marquardt refinement
 * from each small pair. Contacts closer than the tolerance are one (the smaller residual kept);
 * ordered by `t`. Coincident stretches give many contacts along them: callers detect overlap first.
 */
export function intersectParametric(
  a: ParametricCurve,
  b: ParametricCurve,
  toleranceMm: number,
): ParametricHit[] {
  type Range = { t0: number; t1: number; box: SplineBox }
  const ranges = (c: ParametricCurve): Range[] =>
    c.breaks.slice(1).map((t1, i) => ({ t0: c.breaks[i], t1, box: c.box(c.breaks[i], t1) }))
  const ra = ranges(a),
    rb = ranges(b)
  const whole = (rs: Range[]) =>
    diagonal({
      minX: Math.min(...rs.map((r) => r.box.minX)),
      minY: Math.min(...rs.map((r) => r.box.minY)),
      maxX: Math.max(...rs.map((r) => r.box.maxX)),
      maxY: Math.max(...rs.map((r) => r.box.maxY)),
    })
  const leafA = Math.max(toleranceMm, whole(ra) * 1e-3),
    leafB = Math.max(toleranceMm, whole(rb) * 1e-3)
  const overlaps = (p: SplineBox, q: SplineBox) =>
    p.minX - toleranceMm <= q.maxX &&
    q.minX - toleranceMm <= p.maxX &&
    p.minY - toleranceMm <= q.maxY &&
    q.minY - toleranceMm <= p.maxY
  const stack: [Range, Range, number][] = []
  for (const x of ra) for (const y of rb) if (overlaps(x.box, y.box)) stack.push([x, y, 0])
  const found: ParametricHit[] = []
  let budget = 20000
  const halves = (c: ParametricCurve, r: Range): Range[] => {
    const m = (r.t0 + r.t1) / 2
    return [
      { t0: r.t0, t1: m, box: c.box(r.t0, m) },
      { t0: m, t1: r.t1, box: c.box(m, r.t1) },
    ]
  }
  while (stack.length && budget-- > 0) {
    const [x, y, depth] = stack.pop()!
    const sa = diagonal(x.box),
      sb = diagonal(y.box)
    const smallA = sa <= leafA,
      smallB = sb <= leafB
    if ((smallA && smallB) || depth >= 60) {
      const hit = refinePair(a, b, (x.t0 + x.t1) / 2, (y.t0 + y.t1) / 2)
      if (hit.error <= toleranceMm) found.push(hit)
      continue
    }
    const splitA = !smallA && (smallB || sa / leafA >= sb / leafB)
    if (splitA) {
      for (const h of halves(a, x)) if (overlaps(h.box, y.box)) stack.push([h, y, depth + 1])
    } else for (const h of halves(b, y)) if (overlaps(x.box, h.box)) stack.push([x, h, depth + 1])
  }
  found.sort((p, q) => p.t - q.t)
  const hits: ParametricHit[] = []
  for (const hit of found) {
    const same = hits.find(
      (h) => Math.hypot(h.point.x - hit.point.x, h.point.y - hit.point.y) <= toleranceMm,
    )
    if (!same) hits.push({ ...hit })
    else if (hit.error < same.error) Object.assign(same, hit)
  }
  return hits
}

/** Contacts of a spline and the straight segment `p0 → p1` (`t` on the spline, `u` on the segment). */
export const splineSegmentIntersections = (
  spline: WorldSpline,
  p0: Point2,
  p1: Point2,
  toleranceMm: number,
): ParametricHit[] =>
  intersectParametric(splineParametric(spline), segmentParametric(p0, p1), toleranceMm)

/** Contacts of two splines (`t` on the first, `u` on the second). */
export const splineSplineIntersections = (
  a: WorldSpline,
  b: WorldSpline,
  toleranceMm: number,
): ParametricHit[] => intersectParametric(splineParametric(a), splineParametric(b), toleranceMm)
