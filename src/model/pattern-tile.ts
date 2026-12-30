import type { FillPatternFamily } from './patterns'

/**
 * PT11: a tile of strokes snapped to a grid converts exactly to line families in the `.pat` layout
 * (`tileFamilies`), and a record's families convert back to a tile when they are strokes of a
 * common rectangular repeat (`tileOfFamilies`), which decides whether a record opens in the tile
 * editor or the families table. Pure geometry.
 *
 * Grid points are `[i, j]` with `i` along +X (0 to `divisions[0]`) and `j` along +Y (up). A stroke
 * between grid points has a rational direction in the tile's repeat lattice, so its line family
 * repeats with a finite period: lines along the primitive lattice vector `D = (P·W, Q·H)`, spaced
 * `W·H / |D|` apart, each next line shifted along `D` by the lattice vector `v` with
 * `P·s − Q·r = 1` (`v = (r·W, s·H)`), dashed `[stroke length, |D| − stroke length]`. Positions
 * along a family line are kept as integers in units of `|D| / U` (`U = P·n`, or `Q·m` when
 * `P = 0`), so merging strokes on one family line is exact.
 */

export type GridPoint = readonly [number, number]

export type TileStroke =
  | { kind: 'line'; a: GridPoint; b: GridPoint }
  | { kind: 'dot'; at: GridPoint }

export interface PatternTile {
  /** Tile size: paper mm (drafting) or model mm (model). */
  widthMm: number
  heightMm: number
  /** Snap grid divisions across and up. */
  divisions: readonly [number, number]
  strokes: readonly TileStroke[]
}

/** Bounds of a tile (editor policy, not geometry). */
export const TILE_LIMITS = Object.freeze({
  /** Snap grid divisions along either side. */
  maxDivisions: 120,
  /** Strokes of one tile. */
  maxStrokes: 512,
})

const isInteger = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)

/** Every problem of `tile`: a positive finite size, whole divisions within bounds, strokes on the grid. */
export function tileErrors(tile: PatternTile): string[] {
  const errors: string[] = []
  const positive = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > 0
  if (!positive(tile.widthMm) || !positive(tile.heightMm)) errors.push('invalid tile size')
  const [n, m] = tile.divisions ?? []
  const division = (v: unknown) => isInteger(v) && v >= 1 && v <= TILE_LIMITS.maxDivisions
  if (!division(n) || !division(m)) return [...errors, 'invalid tile divisions']
  if (!Array.isArray(tile.strokes)) return [...errors, 'invalid tile strokes']
  if (tile.strokes.length > TILE_LIMITS.maxStrokes) errors.push('tile has too many strokes')
  const onGrid = (p: unknown) =>
    Array.isArray(p) &&
    p.length === 2 &&
    isInteger(p[0]) &&
    isInteger(p[1]) &&
    p[0] >= 0 &&
    p[0] <= n &&
    p[1] >= 0 &&
    p[1] <= m
  tile.strokes.forEach((stroke, index) => {
    const points =
      stroke?.kind === 'line' ? [stroke.a, stroke.b] : stroke?.kind === 'dot' ? [stroke.at] : null
    if (!points) errors.push(`invalid tile stroke ${index}`)
    else if (!points.every(onGrid)) errors.push(`tile stroke ${index} is off the grid`)
  })
  return errors
}

const gcd = (a: number, b: number): number => {
  a = Math.abs(a)
  b = Math.abs(b)
  while (b) [a, b] = [b, a % b]
  return a
}

const mod = (a: number, b: number) => ((a % b) + b) % b

/** `[r, s]` with `p·s − q·r = 1` (p, q coprime). */
function bezout(p: number, q: number): [number, number] {
  // Extended Euclid on (p, q): x·p + y·q = 1 → s = x, r = −y.
  let [oldR, r] = [p, q]
  let [oldS, s] = [1, 0]
  let [oldT, t] = [0, 1]
  while (r !== 0) {
    const k = Math.trunc(oldR / r)
    ;[oldR, r] = [r, oldR - k * r]
    ;[oldS, s] = [s, oldS - k * s]
    ;[oldT, t] = [t, oldT - k * t]
  }
  const sign = oldR < 0 ? -1 : 1
  return [-oldT * sign, oldS * sign]
}

/** The family frame of the primitive tile-lattice direction `(P, Q)` (coprime) on a `W × H` tile. */
function latticeFrame(P: number, Q: number, W: number, H: number) {
  const D = { x: P * W, y: Q * H }
  const L = Math.hypot(D.x, D.y)
  const d = { x: D.x / L, y: D.y / L }
  const [r, s] = bezout(P, Q)
  const v = { x: r * W, y: s * H }
  return { D, L, d, r, s, shift: v.x * d.x + v.y * d.y, offset: (W * H) / L }
}

/** A run `[start, end]` on a circle of `period`, ends in the same units. */
type Run = [number, number]

/**
 * The union of `runs` on a circle of `period`, as runs in circular order starting at a run's
 * start, or null when they cover the whole circle. Runs touching within `tol` merge.
 */
function circularUnion(runs: readonly Run[], period: number, tol = 0): Run[] | null {
  const pieces: Run[] = []
  for (const [a, b] of runs) {
    if (b - a >= period - tol) return null
    let s = mod(a, period)
    if (s > period - tol) s = 0
    const e = s + (b - a)
    if (e > period) pieces.push([s, period], [0, e - period])
    else pieces.push([s, e])
  }
  pieces.sort((p, q) => p[0] - q[0] || p[1] - q[1])
  const merged: Run[] = []
  for (const piece of pieces) {
    const last = merged[merged.length - 1]
    if (last && piece[0] <= last[1] + tol) last[1] = Math.max(last[1], piece[1])
    else merged.push([piece[0], piece[1]])
  }
  if (!merged.length) return []
  const first = merged[0]
  const last = merged[merged.length - 1]
  if (first[0] <= tol && last[1] >= period - tol) {
    if (merged.length === 1) return null
    merged.shift()
    last[1] = first[1] + period
  }
  return merged
}

/** A stroke normalized to its family direction (`P > 0`, or `P = 0` and `Q = 1`). */
interface LatticeStroke {
  P: number
  Q: number
  a: GridPoint
  /** Length along the family line in units of `|D| / U`. */
  span: number
}

function latticeStroke(stroke: TileStroke, n: number, m: number): LatticeStroke {
  let a = stroke.kind === 'dot' ? stroke.at : stroke.a
  const b = stroke.kind === 'dot' ? stroke.at : stroke.b
  let di = b[0] - a[0]
  let dj = b[1] - a[1]
  // A dot sits on the family of horizontal lines (one dot per tile width).
  if (di === 0 && dj === 0) return { P: 1, Q: 0, a, span: 0 }
  const g = gcd(di * m, dj * n)
  let P = (di * m) / g
  let Q = (dj * n) / g
  if (P < 0 || (P === 0 && Q < 0)) {
    ;[P, Q, di, dj, a] = [-P, -Q, -di, -dj, b]
  }
  return { P, Q, a, span: P !== 0 ? di : dj }
}

/**
 * The line families of `tile` (lengths in the tile's mm). Without `merge`, one family per stroke,
 * in stroke order; with `merge`, strokes on the same family line (same direction and line set)
 * become one family whose dashes are their union, exact in grid units. A family whose strokes
 * cover its whole period draws continuous lines. Throws a `RangeError` for an invalid tile
 * (`tileErrors`).
 */
export function tileFamilies(
  tile: PatternTile,
  options: { merge?: boolean } = {},
): FillPatternFamily[] {
  const errors = tileErrors(tile)
  if (errors.length) throw new RangeError(errors[0])
  const [n, m] = tile.divisions
  const W = tile.widthMm
  const H = tile.heightMm
  const cw = W / n
  const ch = H / m
  const groups = new Map<string, { ref: LatticeStroke; runs: Run[] }>()
  const order: { ref: LatticeStroke; runs: Run[] }[] = []
  tile.strokes.forEach((stroke, index) => {
    const ls = latticeStroke(stroke, n, m)
    const { P, Q, a } = ls
    // The line class: κ is invariant along D and changes by n·m per line of the family.
    const kappa = P * a[1] * n - Q * a[0] * m
    const key = options.merge ? `${P},${Q},${mod(kappa, n * m)}` : String(index)
    let group = groups.get(key)
    if (!group) {
      group = { ref: ls, runs: [] }
      groups.set(key, group)
      order.push(group)
    }
    const ref = group.ref
    const k = (kappa - (P * ref.a[1] * n - Q * ref.a[0] * m)) / (n * m)
    const [r, s] = bezout(P, Q)
    const pos = P !== 0 ? a[0] - ref.a[0] - k * r * n : a[1] - ref.a[1] - k * s * m
    group.runs.push([pos, pos + ls.span])
  })
  return order.map(({ ref, runs }) => {
    const { P, Q } = ref
    const U = P !== 0 ? P * n : Q * m
    const frame = latticeFrame(P, Q, W, H)
    const unit = frame.L / U
    const union = circularUnion(runs, U)
    const start = union?.[0]?.[0] ?? 0
    const dashesMm: number[] = []
    if (union)
      union.forEach(([s, e], i) => {
        const next = i + 1 < union.length ? union[i + 1][0] : union[0][0] + U
        dashesMm.push((e - s) * unit, (next - e) * unit)
      })
    return {
      angleRad: Math.atan2(frame.D.y, frame.D.x),
      originMm: {
        x: ref.a[0] * cw + (start / U) * frame.D.x,
        y: ref.a[1] * ch + (start / U) * frame.D.y,
      },
      offsetMm: frame.offset,
      shiftMm: frame.shift,
      dashesMm,
    }
  })
}

// ── The inverse: families → tile ───────────────────────────────────────────────────────────────

/** Bounds of the search `tileOfFamilies` makes; beyond them a record opens in the families table. */
const SEARCH = Object.freeze({
  /** Lines of one family crossed by a tile side. */
  maxLinesPerSide: 4096,
  /** Multiples tried when two families' periods are combined. */
  maxPeriodMultiple: 64,
  /** Denominator of a family direction's slope in the tile lattice. */
  maxSlopeDenominator: 100_000,
  /** Relative tolerance of lengths (the `.pat` files' own rounding). */
  relTol: 1e-6,
})

interface FamilyView {
  d: { x: number; y: number }
  n: { x: number; y: number }
  o: { x: number; y: number }
  shift: number
  offset: number
  /** Absolute dash and gap lengths; empty for continuous lines. */
  dashes: number[]
  period: number
}

function familyView(f: FillPatternFamily): FamilyView | null {
  const values = [f.angleRad, f.originMm.x, f.originMm.y, f.shiftMm, f.offsetMm, ...f.dashesMm]
  if (!values.every(Number.isFinite) || f.offsetMm === 0) return null
  const d = { x: Math.cos(f.angleRad), y: Math.sin(f.angleRad) }
  const dashes = f.dashesMm.map(Math.abs)
  const period = dashes.reduce((sum, v) => sum + v, 0)
  const dashed = dashes.length >= 2 && period > 0
  return {
    d,
    n: { x: -d.y, y: d.x },
    o: f.originMm,
    shift: f.shiftMm,
    offset: f.offsetMm,
    dashes: dashed ? dashes : [],
    period: dashed ? period : 0,
  }
}

/**
 * The smallest length `w > 0` with `w·axis` a translation of `family`'s drawing, or null when any
 * length is (continuous lines along the axis) or none is found within the search bounds.
 */
function axisPeriod(f: FamilyView, axis: { x: number; y: number }, tol: number): number | null {
  const un = axis.x * f.n.x + axis.y * f.n.y
  const ud = axis.x * f.d.x + axis.y * f.d.y
  if (Math.abs(un) < 1e-12) return f.period > 0 ? f.period : null
  // w·axis = α·period·d + β·(shift·d + offset·n): β = w·un / offset, β a nonzero integer.
  const sign = Math.sign(un / f.offset)
  for (let k = 1; k <= SEARCH.maxLinesPerSide; k++) {
    const beta = sign * k
    const w = (beta * f.offset) / un
    if (f.period === 0) return w
    const along = w * ud - beta * f.shift
    const alpha = Math.round(along / f.period)
    if (Math.abs(along - alpha * f.period) <= tol) return w
  }
  return null
}

/** The smallest common multiple of `a` and `b` within the search bounds, or null. */
function commonPeriod(a: number | null, b: number | null, tol: number): number | null | undefined {
  if (a === null) return b
  if (b === null) return a
  for (let i = 1; i <= SEARCH.maxPeriodMultiple; i++) {
    const j = Math.round((i * a) / b)
    if (j >= 1 && Math.abs(i * a - j * b) <= tol) return i * a
  }
  return undefined
}

/** `[p, q]` (q ≥ 1) with `|x − p/q| ≤ tol`, by continued fractions, or null within `maxDen`. */
function rational(x: number, maxDen: number, tol: number): [number, number] | null {
  let [h0, h1, k0, k1] = [0, 1, 1, 0]
  let y = x
  for (let iteration = 0; iteration < 64; iteration++) {
    const a = Math.floor(y)
    ;[h0, h1] = [h1, a * h1 + h0]
    ;[k0, k1] = [k1, a * k1 + k0]
    if (k1 > maxDen) return null
    if (Math.abs(x - h1 / k1) <= tol) return [h1, k1]
    const frac = y - a
    if (frac < 1e-15) return null
    y = 1 / frac
  }
  return null
}

/** The primitive tile-lattice direction `(P, Q)` of `d` on a `W × H` tile, or null. */
function latticeDirection(
  d: { x: number; y: number },
  W: number,
  H: number,
): [number, number] | null {
  // (P·W, Q·H) ∥ d ⇔ Q / P = (W·dy) / (H·dx).
  if (Math.abs(d.x) < 1e-12) return [0, 1]
  if (Math.abs(d.y) < 1e-12) return [1, 0]
  const x = (W * d.y) / (H * d.x)
  const pq = rational(Math.abs(x), SEARCH.maxSlopeDenominator, 1e-10 * Math.max(1, Math.abs(x)))
  if (!pq) return null
  const [q, p] = pq
  return [p, x < 0 ? -q : q]
}

/** One family line of a drawing, reduced to one period of the tile lattice. */
interface CanonLine {
  /** Normal coordinate in `[0, tile line spacing)`. */
  c: number
  /** Dash runs along the line in `[0, |D|)`, or null for a continuous line. */
  runs: Run[] | null
}

/**
 * The drawing of `families` (all along the tile direction `(P, Q)`) over one period of the
 * `W × H` lattice: each family line's normal coordinate and dash runs, or null when a family does
 * not repeat with the lattice.
 */
function canonicalDrawing(
  families: readonly FamilyView[],
  P: number,
  Q: number,
  W: number,
  H: number,
  tol: number,
): CanonLine[] | null {
  const frame = latticeFrame(P, Q, W, H)
  const { d, L: LD, offset: offT, shift: shiftT } = frame
  const n = { x: -d.y, y: d.x }
  const raw: { c: number; runs: Run[] | null }[] = []
  for (const f of families) {
    const sigma = f.d.x * d.x + f.d.y * d.y
    if (Math.abs(Math.abs(sigma) - 1) > 1e-9) return null
    const sign = sigma > 0 ? 1 : -1
    const step = { x: f.shift * f.d.x + f.offset * f.n.x, y: f.shift * f.d.y + f.offset * f.n.y }
    const lines = offT / Math.abs(f.offset)
    const c = Math.round(lines)
    if (c < 1 || Math.abs(lines - c) * Math.abs(f.offset) > tol) return null
    let reps = 0
    if (f.period > 0) {
      const ratio = LD / f.period
      reps = Math.round(ratio)
      if (reps < 1 || Math.abs(ratio - reps) * f.period > tol) return null
    }
    for (let k = 0; k < c; k++) {
      const base = { x: f.o.x + k * step.x, y: f.o.y + k * step.y }
      let cn = base.x * n.x + base.y * n.y
      let tb = base.x * d.x + base.y * d.y
      const j = Math.floor((cn + tol) / offT)
      cn -= j * offT
      tb -= j * shiftT
      if (cn < 0) cn = 0
      if (f.period === 0) {
        raw.push({ c: cn, runs: null })
        continue
      }
      const runs: Run[] = []
      for (let rep = 0; rep < reps; rep++) {
        let at = rep * f.period
        for (let i = 0; i < f.dashes.length; i += 2) {
          const s = at
          const e = at + f.dashes[i]
          runs.push(sign > 0 ? [tb + s, tb + e] : [tb - e, tb - s])
          at = e + f.dashes[i + 1]
        }
      }
      raw.push({ c: cn, runs })
    }
  }
  // Union the runs of lines that coincide (normal coordinates equal on the circle of offT).
  const lines: { c: number; runs: Run[] | null }[] = []
  for (const line of raw) {
    const same = lines.find((l) => Math.abs(l.c - line.c) <= tol)
    if (!same) lines.push({ c: line.c, runs: line.runs && [...line.runs] })
    else if (same.runs && line.runs) same.runs.push(...line.runs)
    else same.runs = null
  }
  return lines
    .map((l) => {
      const runs = l.runs && circularUnion(l.runs, LD, tol)
      return { c: l.c, runs: runs ? linearRuns(runs, LD, tol) : null }
    })
    .sort((a, b) => a.c - b.c)
}

/** Circular runs as sorted runs within `[0, period]`, split at the seam. */
function linearRuns(runs: readonly Run[], period: number, tol: number): Run[] {
  const out: Run[] = []
  for (const [s, e] of runs) {
    if (e > period + tol) out.push([s, period], [0, e - period])
    else out.push([s, Math.min(e, period)])
  }
  return out.sort((a, b) => a[0] - b[0])
}

function sameDrawing(a: CanonLine[], b: CanonLine[], tol: number): boolean {
  if (a.length !== b.length) return false
  return a.every((line, i) => {
    const other = b[i]
    if (Math.abs(line.c - other.c) > tol) return false
    if (!line.runs || !other.runs) return !line.runs && !other.runs
    if (line.runs.length !== other.runs.length) return false
    return line.runs.every(
      (run, j) =>
        Math.abs(run[0] - other.runs![j][0]) <= tol && Math.abs(run[1] - other.runs![j][1]) <= tol,
    )
  })
}

/**
 * The tile whose strokes draw exactly `families` (PT11: a record opens in the tile editor), or
 * null when they are not strokes of a common rectangular repeat on a snap grid within
 * `TILE_LIMITS` (a record from a file that opens in the families table). The repeat is found from
 * the families' own lattices; the result is checked against the families before it is returned.
 */
export function tileOfFamilies(families: readonly FillPatternFamily[]): PatternTile | null {
  if (!families.length) return null
  const views = families.map(familyView)
  if (views.some((v) => !v)) return null
  const fs = views as FamilyView[]
  const scale = Math.max(
    1,
    ...fs.map((f) => Math.max(Math.abs(f.offset), Math.abs(f.shift), f.period)),
  )
  const tol = SEARCH.relTol * scale
  let W: number | null | undefined = null
  let H: number | null | undefined = null
  for (const f of fs) {
    W = commonPeriod(W, axisPeriod(f, { x: 1, y: 0 }, tol), tol)
    H = commonPeriod(H, axisPeriod(f, { x: 0, y: 1 }, tol), tol)
    if (W === undefined || H === undefined) return null
  }
  // Continuous lines along one axis leave that side free: take the other.
  W ??= H
  H ??= W
  if (!W || !H || !(W > 0 && H > 0)) return null
  const tileTol = SEARCH.relTol * Math.max(W, H, scale)

  // Strokes in mm, each inside the tile (split where it crosses a side).
  const segments: { family: number; a: { x: number; y: number }; b: { x: number; y: number } }[] =
    []
  const directions: [number, number][] = []
  for (let index = 0; index < fs.length; index++) {
    const f = fs[index]
    const dir = latticeDirection(f.d, W, H)
    if (!dir) return null
    directions.push(dir)
    const frame = latticeFrame(dir[0], dir[1], W, H)
    const lines = Math.round(frame.offset / Math.abs(f.offset))
    if (lines < 1 || Math.abs(lines * Math.abs(f.offset) - frame.offset) > tileTol) return null
    const step = { x: f.shift * f.d.x + f.offset * f.n.x, y: f.shift * f.d.y + f.offset * f.n.y }
    const reps = f.period > 0 ? Math.round(frame.L / f.period) : 1
    if (reps < 1) return null
    for (let k = 0; k < lines; k++) {
      let base = { x: f.o.x + k * step.x, y: f.o.y + k * step.y }
      if (f.period === 0) {
        // A continuous line may start anywhere on it: start where it crosses a tile side.
        const t = Math.abs(f.d.y) > 1e-12 ? -base.y / f.d.y : -base.x / f.d.x
        base = { x: base.x + t * f.d.x, y: base.y + t * f.d.y }
        segments.push(...splitInTile(index, base, f.d, frame.L, W, H, tileTol))
        continue
      }
      for (let rep = 0; rep < reps; rep++) {
        let at = rep * f.period
        for (let i = 0; i < f.dashes.length; i += 2) {
          const start = { x: base.x + at * f.d.x, y: base.y + at * f.d.y }
          segments.push(...splitInTile(index, start, f.d, f.dashes[i], W, H, tileTol))
          at += f.dashes[i] + f.dashes[i + 1]
        }
      }
    }
    if (segments.length > TILE_LIMITS.maxStrokes) return null
  }

  // The snap grid: every coordinate a fraction of the side with a small denominator.
  const grid = (values: number[], side: number): number | null => {
    let divisions = 1
    for (const v of values) {
      const q = rational(v / side, TILE_LIMITS.maxDivisions, tileTol / side)
      if (!q) return null
      divisions = (divisions * q[1]) / gcd(divisions, q[1])
      if (divisions > TILE_LIMITS.maxDivisions) return null
    }
    return divisions
  }
  const n = grid(
    segments.flatMap((s) => [s.a.x, s.b.x]),
    W,
  )
  const m = grid(
    segments.flatMap((s) => [s.a.y, s.b.y]),
    H,
  )
  if (!n || !m) return null
  const snap = (p: { x: number; y: number }): GridPoint => [
    Math.min(n, Math.max(0, Math.round((p.x / W) * n))),
    Math.min(m, Math.max(0, Math.round((p.y / H) * m))),
  ]
  const strokesOf = (index: number): TileStroke[] =>
    segments
      .filter((s) => s.family === index)
      .map((s) => {
        const a = snap(s.a)
        const b = snap(s.b)
        return a[0] === b[0] && a[1] === b[1] ? { kind: 'dot', at: a } : { kind: 'line', a, b }
      })
  const tile: PatternTile = {
    widthMm: W,
    heightMm: H,
    divisions: [n, m],
    strokes: fs.flatMap((_, index) => strokesOf(index)),
  }
  if (tileErrors(tile).length) return null

  // Check: each family draws what its strokes draw.
  for (let index = 0; index < fs.length; index++) {
    const strokes = strokesOf(index)
    const [P, Q] = directions[index]
    const want = canonicalDrawing([fs[index]], P, Q, W, H, tileTol)
    const drawn = tileFamilies({ ...tile, strokes }, { merge: true }).map(familyView)
    if (!want || drawn.some((v) => !v)) return null
    const got = canonicalDrawing(drawn as FamilyView[], P, Q, W, H, tileTol)
    if (!got || !sameDrawing(want, got, tileTol)) return null
  }
  return tile
}

/**
 * The pieces of the segment from `p` along `d` for `length`, each moved by a tile translation
 * into `[0, W] × [0, H]` (a dot when `length` is 0).
 */
function splitInTile(
  family: number,
  p: { x: number; y: number },
  d: { x: number; y: number },
  length: number,
  W: number,
  H: number,
  tol: number,
) {
  // Start inside the tile, entering it rather than leaving through a side it sits on.
  let x = p.x - Math.floor(p.x / W) * W
  let y = p.y - Math.floor(p.y / H) * H
  if (x > W - tol) x = 0
  if (y > H - tol) y = 0
  if (x < tol && d.x < -1e-12 && length > tol) x = W
  if (y < tol && d.y < -1e-12 && length > tol) y = H
  const cuts = [0, length]
  const cross = (start: number, dir: number, side: number) => {
    if (Math.abs(dir) < 1e-12) return
    const end = start + dir * length
    const lo = Math.min(start, end)
    const hi = Math.max(start, end)
    for (let k = Math.floor(lo / side) + 1; k * side < hi; k++) {
      const t = (k * side - start) / dir
      if (t > tol && t < length - tol) cuts.push(t)
    }
  }
  cross(x, d.x, W)
  cross(y, d.y, H)
  cuts.sort((a, b) => a - b)
  const pieces: { family: number; a: { x: number; y: number }; b: { x: number; y: number } }[] = []
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [t0, t1] = [cuts[i], cuts[i + 1]]
    if (t1 - t0 <= tol && length > tol) continue
    const mid = (t0 + t1) / 2
    const dx = Math.floor((x + mid * d.x) / W) * W
    const dy = Math.floor((y + mid * d.y) / H) * H
    pieces.push({
      family,
      a: { x: x + t0 * d.x - dx, y: y + t0 * d.y - dy },
      b: { x: x + t1 * d.x - dx, y: y + t1 * d.y - dy },
    })
  }
  return pieces
}
