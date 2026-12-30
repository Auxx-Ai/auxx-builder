/**
 * Irregular pattern fills for snapping: concrete stipple (dots, ticks and tiny triangles at
 * random), gravel (pebbles as small closed loops), earth or basket-weave hatch (short loose
 * strokes), batt insulation and brick or CMU courses, which `LWS-3`'s hatch recognition (regular
 * parallel line sets) misses. Their marks are `hatch` for snapping, so they offer nothing while
 * Snap to hatching is off. Pure and worker-safe; read by `snapClassesOf` (`./snap-classes.ts`)
 * only, region detection is unchanged.
 *
 * How they are written (100 Main, Binding 1B A5.02, "02 FOOTING AT FOUNDATION"): every mark its own
 * one-segment path, hairline, black, no clip, no layer: stipple dots of zero length, ticks 0.3 to
 * 1.2 mm and triangles of three such paths meeting at their ends; pebbles as closed rings of 0.5 to
 * 1.5 mm chords, 2 to 4 mm across; earth as loose 5 mm strokes. So the rule does not lean on paths:
 *
 * 1. **Marks.** Strokes of dashed paths are never marks. Segments sharing an end (within `joinMm`) form components; filled ones and full
 *    circles the reader recognized (rebar, bolts) are no marks. A component is a *tiny mark* when
 *    at most `tinyMarkMaxMm` across (a tick or small triangle), a *ring* when a closed (or
 *    nearly) unbranched loop of at least three segments up to `ringMaxMm`, not thin
 *    (`ringMinAspect`; a pebble), a *loose
 *    stroke* when one segment up to `looseMaxMm` long (earth). A segment joined into a dashed line
 *    (`segmentLines`, its pieces covering at least `dashCoverage` of it) is none of these. Lone
 *    dots (zero length) and pieces of flattened curves are *maybe marks*, as are other
 *    components up to `markMaxMm` made of short chords only (a pebble cut by
 *    the fill's outline, pebbles touching) and *other marks* else (letters, symbols, door swings). A
 *    component touching anything longer is none: an arrowhead on its leader, a pattern's outline.
 * 2. **Fields.** Marks go into `cellMm` cells by their centre (a mark drawn again on itself counts
 *    once, `duplicateMm`); a cell is judged on its 3 × 3 window.
 *    Loose strokes count only when they run several ways (not `oneWayShare` of them within two
 *    neighbouring direction bins: stair treads and plain hatch run one way, basket weave two), and
 *    ticks (tiny single segments) likewise (a stair's risers, a dashed arc's dashes). A
 *    cell is in a field when tiny marks, rings and counted loose strokes are at least `minShare` of
 *    the window's marks (maybe marks aside), there are at least `minTiny` tiny marks, `minRings`
 *    rings or `minLoose` counted loose strokes, and they spread in two directions (the minor axis
 *    of their centres at least `minSpreadMm`: a row of ticks or squares is one direction; a thin
 *    band of plaster needs only `minBandSpreadMm` with twice the tiny marks). A cell
 *    with the share beside a field cell is in the field too (the fill's rim).
 * 3. The marks centred in a field cell (tiny, rings, maybe, and loose strokes where counted) are
 *    the result.
 *
 * Kept: arrowheads and ticks (they touch their lines), dimension ticks and isolated small symbols
 * (too few), text (other marks; SHX is its own class and wins anyway), column outlines and pattern
 * outlines (longer than a mark).
 */
import type { PdfBox } from '../../integrations/pdf'
import type { PageLinework } from '../../integrations/pdf/linework'
import { LINEWORK_CURVE, LINEWORK_FILLED } from '../../integrations/pdf/linework'
import { SNAP_CLASS } from '../snap/snap-class'

/** The constants of the rule (see the file comment); mm on paper. */
export const PATTERN_FILL = Object.freeze({
  /** Segment ends closer than this are one point. */
  joinMm: 0.02,
  /** Dots, ticks and tiny triangles of stipple are at most this across. */
  tinyMarkMaxMm: 1.6,
  /** Shapes of several segments count as marks up to this across. */
  markMaxMm: 6,
  /** Pebbles (rings) are at most this across (a washer's circle on a plan is larger), */
  ringMaxMm: 4.5,
  /** and their box's short side is at least this share of the long one (a stair tread is thin). */
  ringMinAspect: 0.35,
  /** Tiny marks of one segment at least this long (width plus height of the box) are ticks. */
  tickMinMm: 0.2,
  /** A loose straight stroke (earth, basket weave: 6.35 mm on A5.02) counts up to this long. */
  looseMaxMm: 8,
  /** A ring may stay open by this much (or `ringGapShare` of its size, the larger). */
  ringGapMm: 0.3,
  ringGapShare: 0.1,
  /** A joined line whose pieces cover this share of its length is a dashed line, not a pattern. */
  dashCoverage: 0.25,
  /**
   * Loose strokes (or ticks) of a window run one way when this share of them lies in two
   * neighbouring 22.5° bins.
   */
  oneWayShare: 0.75,
  /** Marks whose boxes agree to this (and with as many segments) are one drawn twice. */
  duplicateMm: 0.05,
  /** Repeated curves: chords at most this long, */
  chordMaxMm: 3,
  /** at least this many in a chain, */
  chainMinChords: 6,
  /** turning smoothly: this share of its joints turn at most */
  chainMinSmooth: 0.9,
  /** this much (degrees; a zig-zag or a stair turns 90° or more), */
  chainMaxTurnDeg: 35,
  /** waving: points on both sides of the line between its ends, by this share of its length, */
  chainMinWave: 0.02,
  /** copies compared at this resolution, */
  chordQuantumMm: 0.3,
  /**
   * in a run of at least this many copies, each within `chainReach` times the chain's size of
   * the next (a run of curves that do not wave, a batt's bulbs, needs `chainMinRun`: door swings
   * and basins come in pairs),
   */
  chainMinCopies: 3,
  chainMinRun: 6,
  chainReach: 2,
  /** Cell size of the density grid. */
  cellMm: 5,
  /** A window is a field with this many tiny marks (stipple: 30 to 80 on A5.02), */
  minTiny: 16,
  /** or this many rings (gravel), */
  minRings: 10,
  /** or this many loose strokes running several ways (earth). */
  minLoose: 12,
  /** Share of the window's marks that are tiny marks, rings and counted loose strokes. */
  minShare: 0.8,
  /** Standard deviation of the pattern marks' centres across their main direction, */
  minSpreadMm: 2,
  /** or this in a band holding `bandTinyFactor` times `minTiny` tiny marks. */
  minBandSpreadMm: 0.3,
  bandTinyFactor: 2,
  /** Masonry courses (`masonryCourses`): head joints at least this long, */
  jointMinMm: 0.3,
  /** and at most this (a CMU course at 3" = 1'-0" is 51 mm). */
  jointMaxMm: 60,
  /** Joints of one course span the same band to this (or `courseTolShare` of its height). */
  courseTolMm: 0.06,
  courseTolShare: 0.04,
  /** Joints closer than this share of the course height are one double joint (a unit's two ends). */
  pairShare: 0.5,
  /** The next course starts at most this share of the course height above (the bed joint). */
  bedShare: 0.5,
  /** A unit is this many course heights long at least and at most (CMU 2, brick 3, tile 5). */
  unitMinAspect: 1.4,
  unitMaxAspect: 8,
  /** A course stops where its joints stop for more than this many units (another wall). */
  runGapUnits: 3,
  /** Joint spacings and the half-unit offset of running bond agree to this share of the unit. */
  unitTolShare: 0.12,
  /** Neighbouring courses match on at least this many joints, */
  minLinkedJoints: 2,
  /** and a field has this many courses (`minStackCourses` in stack bond, which tables resemble) */
  minCourses: 3,
  minStackCourses: 4,
  /** and this many head joints with a unit on either side, */
  minFieldJoints: 8,
  /**
   * and text runs inside it fewer than this share of those joints (a table drawn cell by cell has
   * text in most cells; a brick elevation a few notes).
   */
  maxTextShare: 0.1,
})

const FILLED = 1
const JOINED = 2
const BRANCHED = 4
const NOT_ARC = 8
const NOT_CURVE = 16
/** An arc sweeping this much is a circle (radians). */
const FULL_CIRCLE = 1.9 * Math.PI
/**
 * Component kinds: pattern marks count for a field, other marks against, maybe for neither; loose
 * strokes are pattern marks unless their window's loose strokes all run one way.
 */
const MARK = Object.freeze({ none: 0, tiny: 1, ring: 2, loose: 3, maybe: 4, other: 5 })
/** Direction bins of loose strokes over 180°. */
const BINS = 8

/** Optional per-segment exclusions (segments the caller already classified for good). */
export interface PatternFillOptions {
  /** Segments that never count as marks and never join one (non-zero: skipped). */
  skip?: Uint8Array
  /** The page's text runs (their boxes, page mm): masonry courses holding text are tables. */
  text?: readonly { boxMm: PdfBox }[]
}

/** `skip` with the segments of dashed paths added (a copy; `skip` itself when there are none). */
function withDashed(linework: PageLinework, skip: Uint8Array | undefined): Uint8Array | undefined {
  const paths = linework.paths
  if (!paths) return skip
  let out = skip
  for (let p = 0; p < paths.count; p++) {
    if (!paths.styles[paths.style[p]]?.dashed) continue
    if (out === skip) out = skip ? Uint8Array.from(skip) : new Uint8Array(linework.segmentCount)
    ;(out as Uint8Array).fill(
      1,
      paths.firstSegment[p],
      paths.firstSegment[p] + paths.segmentCount[p],
    )
  }
  return out
}

/** Per segment 1 when it belongs to an irregular pattern fill (see the file comment). */
export function patternFillSegments(
  linework: PageLinework,
  options: PatternFillOptions = {},
): Uint8Array {
  const n = linework.segmentCount
  const out = new Uint8Array(n)
  if (n === 0 || linework.tooDense) return out
  const P = PATTERN_FILL
  const c = linework.coords
  // Strokes of a dashed style (the dashes of a dashed arc or line) are never marks.
  const skip = withDashed(linework, options.skip)

  // 1. Components of segments sharing an end.
  const parent = new Int32Array(n)
  for (let s = 0; s < n; s++) parent[s] = s
  const find = (s: number) => {
    while (parent[s] !== s) {
      parent[s] = parent[parent[s]]
      s = parent[s]
    }
    return s
  }
  // Joined lines drawn as dashes: their pieces cover at least `dashCoverage` of the line (a dashed
  // or dash-dot line). Stipple written as a pattern of sparse dashes (AutoCAD's AR-CONC) is joined
  // too, but covers little of its line.
  const lineInk = new Float64Array(linework.lineCount)
  for (let s = 0; s < n; s++) {
    const l = linework.segmentLines[s]
    if (l >= 0) lineInk[l] += Math.hypot(c[4 * s + 2] - c[4 * s], c[4 * s + 3] - c[4 * s + 1])
  }
  const dashed = (l: number) => {
    const L = linework.lines
    const length = Math.hypot(L[4 * l + 2] - L[4 * l], L[4 * l + 3] - L[4 * l + 1])
    return lineInk[l] >= P.dashCoverage * length
  }
  const owner = new Map<number, number>()
  const degree = new Map<number, number>()
  const keyOf = (x: number, y: number) =>
    Math.round(x / P.joinMm) * 1_000_003 + Math.round(y / P.joinMm)
  const ends = new Float64Array(2 * n)
  for (let s = 0; s < n; s++) {
    if (skip?.[s]) continue
    for (let e = 0; e < 2; e++) {
      const key = keyOf(c[4 * s + 2 * e], c[4 * s + 2 * e + 1])
      ends[2 * s + e] = key
      degree.set(key, (degree.get(key) ?? 0) + 1)
      const first = owner.get(key)
      if (first === undefined) owner.set(key, s)
      else {
        const a = find(first)
        const b = find(s)
        if (a !== b) parent[a] = b
      }
    }
  }

  // Per component: box, segment count, longest segment, filled, joined into a line, its ends of
  // degree 1 (two kept, for a ring left open by a hair) and above 2 (two shapes touching).
  const minX = new Float64Array(n).fill(Infinity)
  const minY = new Float64Array(n).fill(Infinity)
  const maxX = new Float64Array(n).fill(-Infinity)
  const maxY = new Float64Array(n).fill(-Infinity)
  const count = new Int32Array(n)
  const longest = new Float64Array(n)
  const flags = new Uint8Array(n) // FILLED, JOINED, BRANCHED
  const free = new Int32Array(n)
  const freeAt = new Float64Array(4 * n)
  let pageMinX = Infinity
  let pageMinY = Infinity
  let pageMaxX = -Infinity
  let pageMaxY = -Infinity
  for (let s = 0; s < n; s++) {
    if (skip?.[s]) continue
    const r = find(s)
    const ax = c[4 * s]
    const ay = c[4 * s + 1]
    const bx = c[4 * s + 2]
    const by = c[4 * s + 3]
    minX[r] = Math.min(minX[r], ax, bx)
    minY[r] = Math.min(minY[r], ay, by)
    maxX[r] = Math.max(maxX[r], ax, bx)
    maxY[r] = Math.max(maxY[r], ay, by)
    count[r]++
    longest[r] = Math.max(longest[r], Math.hypot(bx - ax, by - ay))
    if (linework.segmentFlags[s] & LINEWORK_FILLED) flags[r] |= FILLED
    const arc = linework.segmentArcs[s]
    if (!(linework.segmentFlags[s] & LINEWORK_CURVE)) flags[r] |= NOT_CURVE
    if (arc < 0 || Math.abs(linework.arcs[arc]?.sweep ?? 0) < FULL_CIRCLE) flags[r] |= NOT_ARC
    if (linework.segmentLines[s] >= 0 && dashed(linework.segmentLines[s])) flags[r] |= JOINED
    for (let e = 0; e < 2; e++) {
      const d = degree.get(ends[2 * s + e]) ?? 0
      if (d > 2) flags[r] |= BRANCHED
      else if (d === 1) {
        if (free[r] < 2) {
          freeAt[4 * r + 2 * free[r]] = c[4 * s + 2 * e]
          freeAt[4 * r + 2 * free[r] + 1] = c[4 * s + 2 * e + 1]
        }
        free[r]++
      }
    }
    pageMinX = Math.min(pageMinX, ax, bx)
    pageMinY = Math.min(pageMinY, ay, by)
    pageMaxX = Math.max(pageMaxX, ax, bx)
    pageMaxY = Math.max(pageMaxY, ay, by)
  }
  if (!(pageMaxX >= pageMinX)) return out

  // Kind per component root (`MARK`).
  const kind = new Uint8Array(n)
  for (let r = 0; r < n; r++) {
    if (!count[r] || parent[r] !== r) continue
    const size = Math.max(maxX[r] - minX[r], maxY[r] - minY[r])
    // Filled shapes (arrowheads, tessellated strips, poché) and circles (rebar, bolts, holes: full
    // circles the reader recognized) are drawn things, never pattern marks. Pebbles fitted with
    // partial arcs stay.
    if (flags[r] & FILLED || !(flags[r] & NOT_ARC)) continue
    if (count[r] === 1) {
      // A dot or tick, or a loose stroke of earth or basket-weave hatch; a dash or dot of a dashed
      // or dash-dot line (joined into a line) counts for nothing.
      if (flags[r] & JOINED) continue
      // A lone dot, or a lone piece of a flattened curve (a dash of a dashed arc), is counted for
      // nothing: some exporters scatter zero-length pieces over their drawings (TOWER2).
      if (size === 0 || linework.segmentFlags[r] & LINEWORK_CURVE) kind[r] = MARK.maybe
      else if (size <= P.tinyMarkMaxMm) kind[r] = MARK.tiny
      else if (size <= P.looseMaxMm) kind[r] = MARK.loose
      continue
    }
    if (size > P.markMaxMm) continue
    if (size <= P.tinyMarkMaxMm) {
      // Pieces of a flattened curve (a dash of a dashed arc) are no stipple.
      kind[r] = flags[r] & NOT_CURVE ? MARK.tiny : MARK.maybe
      continue
    }
    const gap =
      free[r] === 2
        ? Math.hypot(freeAt[4 * r + 2] - freeAt[4 * r], freeAt[4 * r + 3] - freeAt[4 * r + 1])
        : Infinity
    const w = maxX[r] - minX[r]
    const h = maxY[r] - minY[r]
    const ring =
      size <= P.ringMaxMm &&
      Math.min(w, h) >= P.ringMinAspect * size &&
      count[r] >= 3 &&
      !(flags[r] & BRANCHED) &&
      (free[r] === 0 || gap <= Math.max(P.ringGapMm, P.ringGapShare * size))
    if (ring) kind[r] = MARK.ring
    // Chords only: a pebble cut by the fill's outline, or pebbles touching each other.
    else if (longest[r] <= P.tinyMarkMaxMm) kind[r] = MARK.maybe
    else kind[r] = MARK.other
  }

  // 2. Cells: marks by centre; per cell the counts per kind, loose strokes by direction (`BINS`
  // bins over 180°) and, for the pattern marks, the sums for their spread.
  const cols = Math.max(1, Math.ceil((pageMaxX - pageMinX) / P.cellMm) + 1)
  const rows = Math.max(1, Math.ceil((pageMaxY - pageMinY) / P.cellMm) + 1)
  const cells = cols * rows
  const tiny = new Int32Array(cells)
  const rings = new Int32Array(cells)
  const loose = new Int32Array(cells)
  const other = new Int32Array(cells)
  const maybe = new Uint8Array(cells)
  const bins = new Int32Array(cells * BINS)
  // Ticks (tiny marks of one segment with a length) by direction, the same way.
  const ticks = new Int32Array(cells)
  const tickBins = new Int32Array(cells * BINS)
  const binOf = (s: number) => {
    let t = Math.atan2(c[4 * s + 3] - c[4 * s + 1], c[4 * s + 2] - c[4 * s])
    if (t < 0) t += Math.PI
    return Math.floor((t / Math.PI) * BINS) % BINS
  }
  const sx = new Float64Array(cells)
  const sy = new Float64Array(cells)
  const sxx = new Float64Array(cells)
  const syy = new Float64Array(cells)
  const sxy = new Float64Array(cells)
  const cellOf = new Int32Array(n).fill(-1)
  // Shapes drawn again on themselves (TOWER2 draws some ten times) count once.
  const seen = new Set<string>()
  const q = (v: number) => Math.round(v / P.duplicateMm)
  for (let r = 0; r < n; r++) {
    const k = kind[r]
    if (!k) continue
    const x = (minX[r] + maxX[r]) / 2
    const y = (minY[r] + maxY[r]) / 2
    const cell =
      Math.floor((y - pageMinY) / P.cellMm) * cols + Math.floor((x - pageMinX) / P.cellMm)
    cellOf[r] = cell
    const box = `${q(minX[r])},${q(minY[r])},${q(maxX[r])},${q(maxY[r])},${count[r]}`
    if (seen.has(box)) continue
    seen.add(box)
    if (k === MARK.other) {
      other[cell]++
      continue
    }
    if (k === MARK.maybe) {
      maybe[cell] = 1
      continue
    }
    if (k === MARK.tiny) {
      tiny[cell]++
      // A component of one segment is that segment (its root).
      if (count[r] === 1 && maxX[r] - minX[r] + (maxY[r] - minY[r]) >= P.tickMinMm) {
        ticks[cell]++
        tickBins[cell * BINS + binOf(r)]++
      }
    } else if (k === MARK.ring) rings[cell]++
    else {
      loose[cell]++
      bins[cell * BINS + binOf(r)]++
    }
    // Relative to the cell's corner, so the sums keep their precision.
    const lx = x - pageMinX - (cell % cols) * P.cellMm
    const ly = y - pageMinY - Math.floor(cell / cols) * P.cellMm
    sx[cell] += lx
    sy[cell] += ly
    sxx[cell] += lx * lx
    syy[cell] += ly * ly
    sxy[cell] += lx * ly
  }

  // Per cell from its 3 × 3 window: 1 a field cell, 2 the share without the evidence or spread.
  const field = new Uint8Array(cells)
  const oneWay = new Uint8Array(cells)
  const minVar = P.minSpreadMm * P.minSpreadMm
  const wBins = new Int32Array(BINS)
  const wTicks = new Int32Array(BINS)
  const mainShare = (b: Int32Array) => {
    let main = 0
    for (let i = 0; i < BINS; i++) main = Math.max(main, b[i] + b[(i + 1) % BINS])
    return main
  }
  for (let cell = 0; cell < cells; cell++) {
    if (!tiny[cell] && !rings[cell] && !loose[cell] && !maybe[cell]) continue
    const cx = cell % cols
    const cy = Math.floor(cell / cols)
    let t = 0
    let g = 0
    let l = 0
    let o = 0
    let mx = 0
    let my = 0
    let mxx = 0
    let myy = 0
    let mxy = 0
    let tk = 0
    wBins.fill(0)
    wTicks.fill(0)
    for (let dy = -1; dy <= 1; dy++) {
      const y = cy + dy
      if (y < 0 || y >= rows) continue
      for (let dx = -1; dx <= 1; dx++) {
        const x = cx + dx
        if (x < 0 || x >= cols) continue
        const k = y * cols + x
        o += other[k]
        const m = tiny[k] + rings[k] + loose[k]
        if (!m) continue
        t += tiny[k]
        g += rings[k]
        l += loose[k]
        tk += ticks[k]
        for (let b = 0; b < BINS; b++) {
          wBins[b] += bins[k * BINS + b]
          wTicks[b] += tickBins[k * BINS + b]
        }
        // Shift the cell's sums to the window's frame (offset dx, dy cells).
        const ox = dx * P.cellMm
        const oy = dy * P.cellMm
        mx += sx[k] + m * ox
        my += sy[k] + m * oy
        mxx += sxx[k] + 2 * ox * sx[k] + m * ox * ox
        myy += syy[k] + 2 * oy * sy[k] + m * oy * oy
        mxy += sxy[k] + ox * sy[k] + oy * sx[k] + m * ox * oy
      }
    }
    // Loose strokes mostly one way (stair treads, a hatch `LWS-3` left) are no pattern here.
    const lines = l > 0 && mainShare(wBins) >= P.oneWayShare * l
    if (lines) oneWay[cell] = 1
    // Ticks mostly one way (a stair's risers, the dashes of a dashed arc) are no stipple either:
    // they count for nothing, the window's dots and triangles still do.
    if (tk >= 4 && mainShare(wTicks) >= P.oneWayShare * tk) t -= tk
    const p = t + g + (lines ? 0 : l)
    if (p <= 0 || p < P.minShare * (p + o)) continue
    field[cell] = 2
    if (t < P.minTiny && g < P.minRings && (lines || l < P.minLoose)) continue
    const all = t + g + l
    const ex = mx / all
    const ey = my / all
    const vxx = mxx / all - ex * ex
    const vyy = myy / all - ey * ey
    const vxy = mxy / all - ex * ey
    // The smaller eigenvalue of the covariance: the spread across the main direction.
    const half = (vxx + vyy) / 2
    const minor = half - Math.sqrt(Math.max(0, ((vxx - vyy) / 2) ** 2 + vxy * vxy))
    // A thin band (plaster in a wall section) holds a field when its tiny marks are many.
    const bandVar = P.minBandSpreadMm * P.minBandSpreadMm
    if (minor >= minVar || (t >= P.bandTinyFactor * P.minTiny && minor >= bandVar)) field[cell] = 1
  }

  // The field's rim: a cell with the share beside a field cell (marks along the fill's outline,
  // pebbles cut by it), whose window is half outside the fill.
  const inField = new Uint8Array(cells)
  for (let cell = 0; cell < cells; cell++) {
    if (field[cell] === 1) {
      inField[cell] = 1
      continue
    }
    if (field[cell] !== 2) continue
    const cx = cell % cols
    const cy = Math.floor(cell / cols)
    for (let dy = -1; dy <= 1 && !inField[cell]; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        const x = cx + dx
        const y = cy + dy
        if (x >= 0 && x < cols && y >= 0 && y < rows && field[y * cols + x] === 1) {
          inField[cell] = 1
          break
        }
      }
  }

  // 3. The marks centred in a field cell (loose strokes only where they run several ways).
  for (let s = 0; s < n; s++) {
    if (skip?.[s]) continue
    const r = find(s)
    const k = kind[r]
    if (!k || k === MARK.other || !inField[cellOf[r]]) continue
    if (k === MARK.loose && oneWay[cellOf[r]]) continue
    out[s] = 1
  }
  periodicChains(linework, skip, out)
  masonryCourses(linework, skip, out, options.text ?? [])
  return out
}

/**
 * 4. **Repeated curves** (batt insulation's loops: every chord its own path, the loops meeting at
 * the faces): chords up to `chordMaxMm` joined end to end through points where exactly two meet,
 * so a chain runs from one meeting point (or free end) to the next. An open chain of at least
 * `chainMinChords` chords turning smoothly (`chainMinSmooth` of its joints turn at most
 * `chainMaxTurnDeg`), not on a recognized arc, drawn again by translation (the same box and chord
 * sums to `chordQuantumMm`, mirrored or not) in a run of copies each within `chainReach` times its
 * size of the next, is a fill: a run of `chainMinCopies` when the chain waves (crosses the line
 * between its ends by `chainMinWave` of its length: the S of a batt), of `chainMinRun` when it does
 * not (a batt's bulbs). A zig-zag (a drainage mat) or a stair turns sharply; rebar and bolt circles
 * are closed; door swings and basins come in pairs; one-off curves have no copies.
 */
function periodicChains(linework: PageLinework, skip: Uint8Array | undefined, out: Uint8Array) {
  const P = PATTERN_FILL
  const n = linework.segmentCount
  const c = linework.coords
  const parent = new Int32Array(n).fill(-1)
  const find = (s: number) => {
    while (parent[s] !== s) {
      parent[s] = parent[parent[s]]
      s = parent[s]
    }
    return s
  }
  // Per point the segment ends meeting there, as (segment, end) pairs.
  const at = new Map<number, number[]>()
  const keyOf = (x: number, y: number) =>
    Math.round(x / P.joinMm) * 1_000_003 + Math.round(y / P.joinMm)
  let any = false
  for (let s = 0; s < n; s++) {
    if (skip?.[s] || out[s]) continue
    const length = Math.hypot(c[4 * s + 2] - c[4 * s], c[4 * s + 3] - c[4 * s + 1])
    if (length === 0 || length > P.chordMaxMm) continue
    parent[s] = s
    any = true
    for (let e = 0; e < 2; e++) {
      const key = keyOf(c[4 * s + 2 * e], c[4 * s + 2 * e + 1])
      const list = at.get(key)
      if (list) list.push(s, e)
      else at.set(key, [s, e])
    }
  }
  if (!any) return
  // A point where exactly two chords meet joins them (and is a joint); any other point ends a chain.
  const open = new Uint8Array(n)
  const joints = new Int32Array(n)
  const smooth = new Int32Array(n)
  const maxTurn = (P.chainMaxTurnDeg * Math.PI) / 180
  // The direction leaving the point at end `e` of segment `s`.
  const away = (s: number, e: number) =>
    e === 0
      ? Math.atan2(c[4 * s + 3] - c[4 * s + 1], c[4 * s + 2] - c[4 * s])
      : Math.atan2(c[4 * s + 1] - c[4 * s + 3], c[4 * s] - c[4 * s + 2])
  const turns: number[] = []
  const chainEnds: number[] = []
  for (const list of at.values()) {
    if (list.length !== 4) {
      for (let i = 0; i < list.length; i += 2) {
        open[list[i]] = 1
        chainEnds.push(list[i], list[i + 1])
      }
      continue
    }
    const a = find(list[0])
    const b = find(list[2])
    if (a !== b) parent[a] = b
    let d = Math.abs(away(list[0], list[1]) - away(list[2], list[3])) % (2 * Math.PI)
    if (d > Math.PI) d = 2 * Math.PI - d
    // Two chords leaving one point: going straight on, they leave half a turn apart.
    turns.push(list[0], Math.PI - d <= maxTurn ? 1 : 0)
  }
  for (let i = 0; i < turns.length; i += 2) {
    const r = find(turns[i])
    joints[r]++
    smooth[r] += turns[i + 1]
  }
  // Per chain: chords, open, on an arc, box, chord sums.
  const count = new Int32Array(n)
  const isOpen = new Uint8Array(n)
  const onArc = new Uint8Array(n)
  const minX = new Float64Array(n).fill(Infinity)
  const minY = new Float64Array(n).fill(Infinity)
  const maxX = new Float64Array(n).fill(-Infinity)
  const maxY = new Float64Array(n).fill(-Infinity)
  const sumX = new Float64Array(n)
  const sumY = new Float64Array(n)
  for (let s = 0; s < n; s++) {
    if (parent[s] < 0) continue
    const r = find(s)
    count[r]++
    if (open[s]) isOpen[r] = 1
    if (linework.segmentArcs[s] >= 0) onArc[r] = 1
    const ax = c[4 * s]
    const ay = c[4 * s + 1]
    const bx = c[4 * s + 2]
    const by = c[4 * s + 3]
    minX[r] = Math.min(minX[r], ax, bx)
    minY[r] = Math.min(minY[r], ay, by)
    maxX[r] = Math.max(maxX[r], ax, bx)
    maxY[r] = Math.max(maxY[r], ay, by)
    sumX[r] += Math.abs(bx - ax)
    sumY[r] += Math.abs(by - ay)
  }
  // A chain's ends (the first two found) and how far its points lie either side of the line
  // through them, as a share of that line's length: a wave crosses it, an arc or a swing does not.
  const endCount = new Uint8Array(n)
  const ends = new Float64Array(4 * n)
  for (let i = 0; i < chainEnds.length; i += 2) {
    const s = chainEnds[i]
    const r = find(s)
    if (endCount[r] >= 2) continue
    ends[4 * r + 2 * endCount[r]] = c[4 * s + 2 * chainEnds[i + 1]]
    ends[4 * r + 2 * endCount[r] + 1] = c[4 * s + 2 * chainEnds[i + 1] + 1]
    endCount[r]++
  }
  const left = new Float64Array(n)
  const right = new Float64Array(n)
  for (let s = 0; s < n; s++) {
    if (parent[s] < 0) continue
    const r = find(s)
    if (endCount[r] < 2) continue
    const ax = ends[4 * r]
    const ay = ends[4 * r + 1]
    const ux = ends[4 * r + 2] - ax
    const uy = ends[4 * r + 3] - ay
    const length = Math.hypot(ux, uy)
    if (length === 0) continue
    const side = ((c[4 * s + 2] - ax) * uy - (c[4 * s + 3] - ay) * ux) / (length * length)
    if (side > left[r]) left[r] = side
    if (-side > right[r]) right[r] = -side
  }
  // Candidate chains by shape (waving or not).
  const q = (v: number) => Math.round(v / P.chordQuantumMm)
  const byShape = new Map<string, number[]>()
  const waves = new Uint8Array(n)
  for (let r = 0; r < n; r++) {
    if (parent[r] !== r || count[r] < P.chainMinChords || !isOpen[r] || onArc[r]) continue
    if (smooth[r] < P.chainMinSmooth * joints[r]) continue
    waves[r] = Math.min(left[r], right[r]) >= P.chainMinWave ? 1 : 0
    const key = `${waves[r]},${q(maxX[r] - minX[r])},${q(maxY[r] - minY[r])},${q(sumX[r])},${q(sumY[r])}`
    const list = byShape.get(key)
    if (list) list.push(r)
    else byShape.set(key, [r])
  }
  // Copies within reach of each other form a run; a run long enough is a fill.
  const periodic = new Uint8Array(n)
  const run = new Map<number, number>()
  const top = (r: number): number => {
    let t = r
    while (run.get(t) !== t) t = run.get(t) as number
    return t
  }
  for (const chains of byShape.values()) {
    const r0 = chains[0]
    const need = waves[r0] ? P.chainMinCopies : P.chainMinRun
    if (chains.length < need) continue
    const reach = P.chainReach * Math.max(maxX[r0] - minX[r0], maxY[r0] - minY[r0], P.chordMaxMm)
    const cells = new Map<number, number[]>()
    const cellOf = (x: number, y: number) =>
      Math.floor(x / reach) * 1_000_003 + Math.floor(y / reach)
    for (const r of chains) {
      run.set(r, r)
      const k = cellOf(minX[r], minY[r])
      const list = cells.get(k)
      if (list) list.push(r)
      else cells.set(k, [r])
    }
    for (const r of chains) {
      const cx = Math.floor(minX[r] / reach)
      const cy = Math.floor(minY[r] / reach)
      for (let dx = -1; dx <= 1; dx++)
        for (let dy = -1; dy <= 1; dy++)
          for (const o of cells.get((cx + dx) * 1_000_003 + cy + dy) ?? []) {
            if (o === r || Math.hypot(minX[o] - minX[r], minY[o] - minY[r]) > reach) continue
            const a = top(o)
            const b = top(r)
            if (a !== b) run.set(a, b)
          }
    }
    const size = new Map<number, number>()
    for (const r of chains) size.set(top(r), (size.get(top(r)) ?? 0) + 1)
    for (const r of chains) if ((size.get(top(r)) ?? 0) >= need) periodic[r] = 1
  }
  for (let s = 0; s < n; s++) if (parent[s] >= 0 && periodic[find(s)]) out[s] = 1
}

/** A course of `masonryCourses`: head joints spanning one band, by position along the course. */
interface Course {
  /** The band across the courses (along the joints). */
  b0: number
  b1: number
  /** Head joint positions along the course (a double joint once) and their segments. */
  at: number[]
  members: number[][]
  /** The unit (median joint spacing); 0 when the course is no masonry. */
  unit: number
  /** Per position: 2 with a unit on either side (`unitTolShare`), 1 on one side, else 0. */
  regular: Uint8Array
  /** Extent of the joints along the course. */
  from: number
  to: number
}

/**
 * 5. **Masonry courses** (brick and CMU in elevation or as a course hatch): parallel courses of
 * equal height with short head joints across each, one unit apart, offset half a unit on
 * alternate courses (running bond) or not (stack bond). How they are written: 100 Main Binding
 * 1B A4.18's brick tile elevation draws every brick as its own rectangle of four one-segment paths
 * (6.14 × 1.19 mm, 0.21 mm mortar, so double joints and double course lines); Structural S4.31's
 * CMU elevations draw long course lines (`LWS-3` hatch already, 6.35 mm apart) and one-segment head
 * joints spanning one course, 12.7 mm apart, mostly hatch fields of the edge classes already.
 *
 * Per direction (0.5°): straight segments `jointMinMm` to `jointMaxMm` long spanning the same band
 * across the direction (`courseTolMm` + `courseTolShare` of its height) are a *course*; joints
 * closer than `pairShare` of the height are one (a unit's two ends), and a course stops where its
 * joints stop for more than `runGapUnits` units. The unit is the median spacing, `unitMinAspect` to
 * `unitMaxAspect` heights. A joint with a unit on either side is *regular* when it ends on
 * perpendicular segments at both ends (course lines, or the units' own edges; the dashes of
 * dash-dot gridlines drawn piece by piece end in the air). Courses link to the course starting at
 * most `bedShare` of a height above with the same height and unit when at least
 * `minLinkedJoints` joints lie half a unit apart (running) or level (stack). A field (linked
 * courses) needs `minCourses` courses (`minStackCourses` with a stack link), `minFieldJoints`
 * regular joints, a *course line* at every course boundary on average (a perpendicular segment on
 * the boundary between two of its courses, lying half or more inside them) and text runs centred
 * in it fewer than `maxTextShare` of its regular joints. The result:
 * its joints with a unit on at least one side, its course lines, and on the outer side of its top
 * and bottom courses the segments at most a unit long (each unit's own edge, A4.18). A longer line
 * there is the field's outline and stays.
 *
 * Not masonry: tables (column rules at uneven spacings; drawn cell by cell at even spacings, text in
 * the cells), stair risers (one per course), muntins and curtain wall grids (few, or units narrower
 * than `unitMinAspect` heights), lap siding and boards (no head joints), dashed lines side by side
 * (no course lines), dash-dot gridlines drawn dash by dash (no anchored joints). Large-scale CMU
 * sections and plans (A5.31, A5.59: face shells cross-hatched, cells as rounded rectangles, one bed
 * joint per 8") are drawn objects, too few courses, and stay. Brick pavers in plan (Mission Bay
 * Arch A508's stair landings: 1.41 by 4.23 mm, running bond) and staggered deck boards (A229's
 * landscape) are caught too: fills as well.
 */
function masonryCourses(
  linework: PageLinework,
  skip: Uint8Array | undefined,
  out: Uint8Array,
  text: readonly { boxMm: PdfBox }[],
) {
  const P = PATTERN_FILL
  const n = linework.segmentCount
  const c = linework.coords
  const angleTol = (0.5 * Math.PI) / 180
  const theta = new Float64Array(n)
  const ids: number[] = []
  for (let s = 0; s < n; s++) {
    if (skip?.[s] || linework.segmentFlags[s] & (LINEWORK_CURVE | LINEWORK_FILLED)) continue
    if (linework.segmentArcs[s] >= 0) continue
    const dx = c[4 * s + 2] - c[4 * s]
    const dy = c[4 * s + 3] - c[4 * s + 1]
    if (Math.hypot(dx, dy) < P.jointMinMm) continue
    let t = Math.atan2(dy, dx)
    if (t < 0) t += Math.PI
    if (t >= Math.PI - angleTol) t -= Math.PI
    theta[s] = t
    ids.push(s)
  }
  if (ids.length < P.minFieldJoints) return
  ids.sort((x, y) => theta[x] - theta[y])
  // Direction clusters: consecutive ids within `angleTol` of the cluster's first.
  const clusters: { ids: number[]; angle: number }[] = []
  for (let k = 0; k < ids.length; ) {
    let e = k + 1
    while (e < ids.length && theta[ids[e]] - theta[ids[k]] <= angleTol) e++
    if (e - k >= 2) {
      const members = ids.slice(k, e)
      let sum = 0
      for (const s of members) sum += theta[s]
      clusters.push({ ids: members, angle: sum / members.length })
    }
    k = e
  }
  for (const joints of clusters) {
    if (joints.ids.length < P.minFieldJoints) continue
    let perpendicular = joints.angle + Math.PI / 2
    if (perpendicular >= Math.PI - angleTol) perpendicular -= Math.PI
    const lines = clusters.find((k) => Math.abs(k.angle - perpendicular) <= 2 * angleTol)
    if (lines) courseField(linework, joints.ids, joints.angle, lines.ids, out, text)
  }
}

/** `masonryCourses` for one joint direction `angle` and its perpendicular segments `lines`. */
function courseField(
  linework: PageLinework,
  joints: readonly number[],
  angle: number,
  lines: readonly number[],
  out: Uint8Array,
  text: readonly { boxMm: PdfBox }[],
) {
  const P = PATTERN_FILL
  const c = linework.coords
  // u along the joints (across the courses), v along the courses.
  const ux = Math.cos(angle)
  const uy = Math.sin(angle)
  const along = (x: number, y: number) => -uy * x + ux * y
  const across = (x: number, y: number) => ux * x + uy * y
  const tolOf = (h: number) => P.courseTolMm + P.courseTolShare * h
  // Joints with their band (b0, b1) and position a, by b0 then b1.
  const items: { s: number; b0: number; b1: number; a: number }[] = []
  for (const s of joints) {
    const p = across(c[4 * s], c[4 * s + 1])
    const q = across(c[4 * s + 2], c[4 * s + 3])
    const h = Math.abs(q - p)
    if (h < P.jointMinMm || h > P.jointMaxMm) continue
    const a = along((c[4 * s] + c[4 * s + 2]) / 2, (c[4 * s + 1] + c[4 * s + 3]) / 2)
    items.push({ s, b0: Math.min(p, q), b1: Math.max(p, q), a })
  }
  if (items.length < P.minFieldJoints) return

  // The perpendicular segments by offset (buckets of `courseTolMm`), each bucket by start along
  // the courses with the running furthest end: whether one covers a point is two lookups.
  const buckets = new Map<number, { e0: number[]; reach: number[] }>()
  {
    const rows = new Map<number, [number, number][]>()
    for (const s of lines) {
      const ax = c[4 * s]
      const ay = c[4 * s + 1]
      const bx = c[4 * s + 2]
      const by = c[4 * s + 3]
      const key = Math.round(across((ax + bx) / 2, (ay + by) / 2) / P.courseTolMm)
      const p = along(ax, ay)
      const q = along(bx, by)
      const list = rows.get(key)
      const interval: [number, number] = [Math.min(p, q), Math.max(p, q)]
      if (list) list.push(interval)
      else rows.set(key, [interval])
    }
    for (const [key, list] of rows) {
      list.sort((x, y) => x[0] - y[0])
      const reach: number[] = []
      let far = Number.NEGATIVE_INFINITY
      for (const [, e1] of list) reach.push((far = Math.max(far, e1)))
      buckets.set(key, { e0: list.map((x) => x[0]), reach })
    }
  }
  /** Whether a perpendicular segment passes within `tol` of the point (b across, a along). */
  const onLine = (b: number, a: number, tol: number) => {
    for (
      let key = Math.round((b - tol) / P.courseTolMm);
      key <= Math.round((b + tol) / P.courseTolMm);
      key++
    ) {
      const bucket = buckets.get(key)
      if (!bucket) continue
      // The last start at or before a + tol.
      let lo = 0
      let hi = bucket.e0.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (bucket.e0[mid] <= a + tol) lo = mid + 1
        else hi = mid
      }
      if (lo > 0 && bucket.reach[lo - 1] >= a - tol) return true
    }
    return false
  }
  /** Whether a joint ends on course lines at both ends (dashes of a dashed line end in the air). */
  const anchored = (s: number) => {
    const ax = c[4 * s]
    const ay = c[4 * s + 1]
    const bx = c[4 * s + 2]
    const by = c[4 * s + 3]
    const pa = across(ax, ay)
    const pb = across(bx, by)
    const tol = tolOf(Math.abs(pb - pa))
    return onLine(pa, along(ax, ay), tol) && onLine(pb, along(bx, by), tol)
  }

  items.sort((x, y) => x.b0 - y.b0)
  const courses: Course[] = []
  const byB1: typeof items = []
  const flush = () => {
    byB1.sort((x, y) => x.b1 - y.b1)
    for (let k = 0; k < byB1.length; ) {
      const tol = tolOf(byB1[k].b1 - byB1[k].b0)
      let e = k + 1
      while (e < byB1.length && byB1[e].b1 - byB1[k].b1 <= tol) e++
      if (e - k >= 3) addCourse(byB1.slice(k, e))
      k = e
    }
    byB1.length = 0
  }
  const addCourse = (row: typeof items) => {
    row.sort((x, y) => x.a - y.a)
    const b0 = row[0].b0
    const b1 = row[0].b1
    const h = b1 - b0
    const at: number[] = []
    const members: number[][] = []
    for (const j of row) {
      const last = at.length - 1
      if (last >= 0 && j.a - at[last] <= P.pairShare * h) {
        members[last].push(j.s)
        // The double joint's middle.
        at[last] = (at[last] * (members[last].length - 1) + j.a) / members[last].length
      } else {
        at.push(j.a)
        members.push([j.s])
      }
    }
    if (at.length < 3) return
    // Split where the joints stop for more than `runGapUnits` units (another wall or detail at the
    // same height), with the row's unit.
    const unit = medianGap(at, 0, at.length)
    let first = 0
    for (let k = 1; k <= at.length; k++) {
      if (k < at.length && at[k] - at[k - 1] <= P.runGapUnits * unit) continue
      if (k - first >= 3) addRun(b0, b1, at.slice(first, k), members.slice(first, k))
      first = k
    }
  }
  const medianGap = (at: number[], from: number, to: number) => {
    const gaps: number[] = []
    for (let k = from + 1; k < to; k++) gaps.push(at[k] - at[k - 1])
    gaps.sort((x, y) => x - y)
    return gaps[Math.floor(gaps.length / 2)]
  }
  const addRun = (b0: number, b1: number, at: number[], members: number[][]) => {
    const h = b1 - b0
    const unit = medianGap(at, 0, at.length)
    if (unit < P.unitMinAspect * h || unit > P.unitMaxAspect * h) return
    const tol = P.unitTolShare * unit
    // 1: a unit on one side (marked when the field holds), 2: on both (counts for the field).
    const regular = new Uint8Array(at.length)
    let any = false
    for (let k = 0; k < at.length; k++) {
      const left = k > 0 && Math.abs(at[k] - at[k - 1] - unit) <= tol
      const right = k + 1 < at.length && Math.abs(at[k + 1] - at[k] - unit) <= tol
      regular[k] = !members[k].every(anchored) ? 0 : left && right ? 2 : left || right ? 1 : 0
      if (regular[k] === 2) any = true
    }
    if (!any) return
    courses.push({ b0, b1, at, members, unit, regular, from: at[0], to: at[at.length - 1] })
  }
  for (let k = 0; k < items.length; ) {
    const tol = tolOf(items[k].b1 - items[k].b0)
    let e = k
    while (e < items.length && items[e].b0 - items[k].b0 <= tol) byB1.push(items[e++])
    flush()
    k = e
  }
  if (courses.length < P.minCourses) return

  // Courses by b0 (made so) and by b1, for the course above and the lines between courses.
  courses.sort((x, y) => x.b0 - y.b0)
  const order = courses.map((_, k) => k).sort((x, y) => courses[x].b1 - courses[y].b1)
  const firstAtLeast = (keys: (k: number) => number, count: number, value: number) => {
    let lo = 0
    let hi = count
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (keys(mid) < value) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  const nearest = (list: number[], value: number) => {
    const k = firstAtLeast((i) => list[i], list.length, value)
    let best = Number.POSITIVE_INFINITY
    if (k < list.length) best = list[k] - value
    if (k > 0) best = Math.min(best, value - list[k - 1])
    return best
  }
  const parent = courses.map((_, k) => k)
  const find = (k: number): number => {
    while (parent[k] !== k) {
      parent[k] = parent[parent[k]]
      k = parent[k]
    }
    return k
  }
  const stack = new Uint8Array(courses.length)
  for (let r = 0; r < courses.length; r++) {
    const low = courses[r]
    const h = low.b1 - low.b0
    const tol = tolOf(h)
    const top = low.b1 + P.bedShare * h + tol
    for (
      let k = firstAtLeast((i) => courses[i].b0, courses.length, low.b1 - tol);
      k < courses.length && courses[k].b0 <= top;
      k++
    ) {
      const high = courses[k]
      if (Math.abs(high.b1 - high.b0 - h) > 0.15 * h) continue
      if (Math.abs(high.unit - low.unit) > P.unitTolShare * low.unit) continue
      const t = P.unitTolShare * low.unit
      let level = 0
      let half = 0
      for (const a of low.at) {
        const d = nearest(high.at, a)
        if (d <= t) level++
        else if (Math.abs(d - low.unit / 2) <= t) half++
      }
      const running = half >= P.minLinkedJoints && half >= 2 * level
      const stacked = level >= P.minLinkedJoints && level >= 2 * half
      if (!running && !stacked) continue
      const a = find(r)
      const b = find(k)
      if (a !== b) parent[a] = b
      if (stacked) stack[r] = stack[k] = 1
    }
  }

  // Course lines: perpendicular segments on the boundary between two linked courses.
  const lineOf: number[] = []
  const lineField: number[] = []
  const lineInterior: number[] = []
  let maxHeight = 0
  for (const r of courses) maxHeight = Math.max(maxHeight, r.b1 - r.b0)
  const maxBed = P.bedShare * maxHeight + tolOf(maxHeight)
  for (const s of lines) {
    const ax = c[4 * s]
    const ay = c[4 * s + 1]
    const bx = c[4 * s + 2]
    const by = c[4 * s + 3]
    const off = across((ax + bx) / 2, (ay + by) / 2)
    const p = along(ax, ay)
    const q = along(bx, by)
    const e0 = Math.min(p, q)
    const e1 = Math.max(p, q)
    const inside = (k: number) => {
      const r = courses[k]
      const overlap = Math.min(e1, r.to + r.unit / 2) - Math.max(e0, r.from - r.unit / 2)
      return overlap >= 0.5 * (e1 - e0)
    }
    // A course below ending at the line (or a bed joint under it) and one above starting there.
    let below = -1
    for (
      let i = firstAtLeast((i) => courses[order[i]].b1, order.length, off - maxBed);
      i < order.length && courses[order[i]].b1 <= off + tolOf(maxHeight);
      i++
    ) {
      const r = courses[order[i]]
      const h = r.b1 - r.b0
      if (r.b1 < off - P.bedShare * h - tolOf(h) || r.b1 > off + tolOf(h)) continue
      if (inside(order[i])) {
        below = order[i]
        break
      }
    }
    let above = -1
    for (
      let k = firstAtLeast((i) => courses[i].b0, courses.length, off - tolOf(maxHeight));
      k < courses.length && courses[k].b0 <= off + maxBed;
      k++
    ) {
      const r = courses[k]
      const h = r.b1 - r.b0
      if (k === below || r.b0 < off - tolOf(h) || r.b0 > off + P.bedShare * h + tolOf(h)) continue
      if (inside(k) && (below < 0 || find(k) === find(below))) {
        above = k
        break
      }
    }
    if (below >= 0 && above >= 0) {
      lineOf.push(s)
      lineField.push(find(below))
      lineInterior.push(1)
      continue
    }
    // On the outer side of the top or bottom course: a unit's own edge (every unit drawn as a
    // rectangle) is part of the field; a longer line is its outline.
    const one = below >= 0 ? below : above
    if (one >= 0 && e1 - e0 <= (1 + P.unitTolShare) * courses[one].unit) {
      lineOf.push(s)
      lineField.push(find(one))
      lineInterior.push(0)
    }
  }

  // Fields: courses, regular joints and course lines per linked set.
  interface Field {
    courses: number
    joints: number
    lines: number
    stack: boolean
    text: number
    /** Extent along (a) and across (b) the courses. */
    a0: number
    a1: number
    b0: number
    b1: number
  }
  const size = new Map<number, Field>()
  for (let r = 0; r < courses.length; r++) {
    const f = find(r)
    const course = courses[r]
    let entry = size.get(f)
    if (!entry) {
      entry = {
        courses: 0,
        joints: 0,
        lines: 0,
        stack: false,
        text: 0,
        a0: Infinity,
        a1: -Infinity,
        b0: Infinity,
        b1: -Infinity,
      }
      size.set(f, entry)
    }
    entry.courses++
    for (const v of course.regular) if (v === 2) entry.joints++
    if (stack[r]) entry.stack = true
    entry.a0 = Math.min(entry.a0, course.from)
    entry.a1 = Math.max(entry.a1, course.to)
    entry.b0 = Math.min(entry.b0, course.b0)
    entry.b1 = Math.max(entry.b1, course.b1)
  }
  // Text runs centred in a field of enough courses (a table's cells).
  const fields = [...size.values()].filter((e) => e.courses >= P.minCourses)
  if (fields.length)
    for (const run of text) {
      const x = (run.boxMm.minX + run.boxMm.maxX) / 2
      const y = (run.boxMm.minY + run.boxMm.maxY) / 2
      const a = along(x, y)
      const b = across(x, y)
      for (const e of fields) if (a >= e.a0 && a <= e.a1 && b >= e.b0 && b <= e.b1) e.text++
    }
  for (let i = 0; i < lineField.length; i++) {
    const entry = size.get(lineField[i])
    if (entry) entry.lines += lineInterior[i]
  }
  const valid = (f: number) => {
    const e = size.get(f)
    if (!e) return false
    return (
      e.courses >= (e.stack ? P.minStackCourses : P.minCourses) &&
      e.joints >= P.minFieldJoints &&
      e.lines >= e.courses - 1 &&
      e.text < P.maxTextShare * e.joints
    )
  }
  for (let r = 0; r < courses.length; r++) {
    if (!valid(find(r))) continue
    const course = courses[r]
    for (let k = 0; k < course.at.length; k++)
      if (course.regular[k]) for (const s of course.members[k]) out[s] = 1
  }
  for (let i = 0; i < lineOf.length; i++) if (valid(lineField[i])) out[lineOf[i]] = 1
}

/**
 * The hook in `snapClassesOf`: segments of pattern fills that came out `line`, `symbol`,
 * `annotation` or `unknown` become `hatch`; returns 1 per segment it changed. Structure,
 * dimensions, existing hatch and ignored segments keep their class, and the strokes of AutoCAD's
 * SHX annotation boxes (`shx`: a list, a set or a mask) are left out of the detection, so they are
 * still marked `shx` after this. The geometric SHX detector's strokes are not passed: a field wins
 * over them.
 */
export function applyPatternFills(
  linework: PageLinework,
  classes: Uint8Array,
  shx?: ArrayLike<number> | ReadonlySet<number>,
  text?: readonly { boxMm: PdfBox }[],
): Uint8Array {
  const n = linework.segmentCount
  const skip = new Uint8Array(n)
  for (let s = 0; s < n; s++) if (classes[s] === SNAP_CLASS.ignored) skip[s] = 1
  if (shx instanceof Uint8Array && shx.length === n) {
    for (let s = 0; s < n; s++) if (shx[s]) skip[s] = 1
  } else if (shx instanceof Set) {
    for (const s of shx) if (s >= 0 && s < n) skip[s] = 1
  } else if (shx) {
    const list = shx as ArrayLike<number>
    for (let i = 0; i < list.length; i++) if (list[i] >= 0 && list[i] < n) skip[list[i]] = 1
  }
  const fill = patternFillSegments(linework, { skip, ...(text ? { text } : {}) })
  const changed = new Uint8Array(n)
  for (let s = 0; s < n; s++) {
    if (!fill[s] || skip[s]) continue
    const k = classes[s]
    if (
      k === SNAP_CLASS.line ||
      k === SNAP_CLASS.symbol ||
      k === SNAP_CLASS.annotation ||
      k === SNAP_CLASS.unknown
    ) {
      classes[s] = SNAP_CLASS.hatch
      changed[s] = 1
    }
  }
  return changed
}
