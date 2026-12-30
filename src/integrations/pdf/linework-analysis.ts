/**
 * Joined lines and hatching of one page's linework, run by `readLinework` once a page is read and
 * clipped.
 *
 * - **Hatching**: the straight segments of one source (one path, or consecutive paths with the same
 *   style under the same clip; a filled path is never a source) are split into families of parallel
 *   lines (`PDF_CONTENT_SNAP.hatchAngleRad`); a family is hatch when it holds at least
 *   `hatchMinLines` separate lines (4 under a clip that is no rectangle) at a regular spacing:
 *   every spacing is within `hatchSpacingSpread` of the median spacing or of a multiple of it, with
 *   at most two lines missing in all. Cross-hatching is two families, each hatch. Hatch segments
 *   get `LINEWORK_HATCH`.
 * - **Joined lines**: straight segments on one line (direction within `joinAngleRad`, offset along
 *   the normal within `joinOffsetMm`) with the same optional content group, the same style (width,
 *   color, dash, paint) and the same hatch flag are sorted along the line. Touching or overlapping
 *   pieces always join; pieces apart by at most `joinGapMm` join when the run looks like a dash
 *   pattern: at least three pieces, or two with the gap shorter than both. A line of two or more
 *   segments becomes a joined line; a segment alone keeps -1.
 *
 * Both are O(n log n) in the straight segments (sorts by direction, by offset and along the line).
 */
import { PDF_CONTENT_SNAP } from '../../config/pdf-policy'

/** Segment flags: the segment's start or end is a vertex of its path (as in `./linework`). */
const START_VERTEX = 1
const END_VERTEX = 2
/** Segment flag: the segment is a piece of a flattened curve (as in `./linework`). */
const CURVE = 4
/** Segment flag: the segment is hatch (exported by `./linework` as `LINEWORK_HATCH`). */
export const HATCH = 8

/** Path flag: the path is filled (fill or fill and stroke); a filled path is never hatch. */
export const PATH_FILLED = 1
/** Path flag: the path is drawn under a clip that is no axis-aligned rectangle. */
export const PATH_CLIP_NOT_RECT = 2

export interface LineworkAnalysisInput {
  segmentCount: number
  coords: Float64Array
  segmentGroups: Int32Array
  /** Read and written: `HATCH` is set on hatch segments. */
  segmentFlags: Uint8Array
  /** The path of each segment, in reading order (never decreasing). */
  segmentPaths: Int32Array
  /** Per path: its style (an index into the reader's style table), its clip and `PATH_*` flags. */
  pathStyles: Int32Array
  pathClips: Int32Array
  pathFlags: Uint8Array
}

export interface LineworkAnalysisOptions {
  joinAngleRad?: number
  joinOffsetMm?: number
  joinGapMm?: number
  hatchAngleRad?: number
  hatchMinLines?: number
  hatchSpacingSpread?: number
  tableRowEndSlackMm?: number
  tableRowMinSpacingMm?: number
}

export interface LineworkAnalysis {
  lineCount: number
  /** `[ax, ay, bx, by]` per joined line, page mm. */
  lines: Float64Array
  /** The optional content group of each joined line (that of its segments), -1 outside one. */
  lineGroups: Int32Array
  /**
   * Per joined line: `HATCH` when its segments are hatch; `START_VERTEX` (1) and `END_VERTEX` (2)
   * (the `LINEWORK_*` values) when the piece at its start or end has a path vertex there (an end
   * trimmed by a clip is none).
   */
  lineFlags: Uint8Array
  /** The joined line of each segment, -1 when it is in none. */
  segmentLines: Int32Array
  /** Joined lines that bridge at least one gap (dash-like runs), for the diagnostics. */
  dashedLines: number
  hatchSegments: number
  hatchFamilies: number
  /** Regular groups left out of hatch as table rules (`tableRows`), for the diagnostics. */
  tableGroups: number
}

/** A segment's direction in [-tol, π - tol): near-horizontal lines either way lie around 0. */
function canonicalAngle(dx: number, dy: number, tol: number): number {
  let t = Math.atan2(dy, dx)
  if (t < 0) t += Math.PI
  if (t >= Math.PI) t -= Math.PI
  if (t > Math.PI - tol) t -= Math.PI
  return t
}

/**
 * Hatching: two neighbouring parallel lines of one source farther apart than this many median
 * spacings belong to separate groups (two hatched regions), however regular each is.
 */
const HATCH_GROUP_GAP = 3.5

/** Ids below this pack into a float64 sort key beside a 32-bit quantized value. */
const ID_SPACE = 2 ** 21

/** Below this many ids an insertion sort is faster than counting or packing. */
const SMALL_SORT = 32

/** Reusable buffers of `sortByValue`, at least as long as the largest set sorted. */
interface SortBuffers {
  keys: Float64Array
  out: Int32Array
  counts: Int32Array
}

/**
 * Sorts `ids` by `values[id]` ascending, exact to `width` (ids whose values lie within one `width`
 * may come in either order; callers pass a fraction of their tolerance). Small sets use an
 * insertion sort; large ones a counting sort over buckets of `width` when there are few enough
 * buckets, else a native numeric sort of keys packing the quantized value above the id (much faster
 * than a comparator on dense pages); ids past the id space use a comparator.
 */
function sortByValue(
  ids: Int32Array,
  values: Float64Array,
  width: number,
  buffers: SortBuffers,
  n: number,
): void {
  const length = ids.length
  if (length < 2) return
  if (length < SMALL_SORT) {
    for (let i = 1; i < length; i++) {
      const id = ids[i]
      const v = values[id]
      let j = i - 1
      while (j >= 0 && values[ids[j]] > v) {
        ids[j + 1] = ids[j]
        j--
      }
      ids[j + 1] = id
    }
    return
  }
  let min = Number.POSITIVE_INFINITY
  let max = Number.NEGATIVE_INFINITY
  for (let k = 0; k < length; k++) {
    const v = values[ids[k]]
    if (v < min) min = v
    if (v > max) max = v
  }
  const buckets = Math.floor((max - min) / width) + 1
  if (buckets <= 4 * length + 4096) {
    if (buffers.counts.length < buckets + 1) buffers.counts = new Int32Array(2 * buckets + 1)
    const counts = buffers.counts
    counts.fill(0, 0, buckets + 1)
    for (let k = 0; k < length; k++) counts[Math.floor((values[ids[k]] - min) / width) + 1]++
    for (let b = 1; b <= buckets; b++) counts[b] += counts[b - 1]
    const out = buffers.out
    for (let k = 0; k < length; k++) {
      out[counts[Math.floor((values[ids[k]] - min) / width)]++] = ids[k]
    }
    ids.set(out.subarray(0, length))
    return
  }
  if (n > ID_SPACE) {
    ids.sort((a, b) => values[a] - values[b])
    return
  }
  const q = Math.max(width, (max - min) / 2 ** 31)
  const packed = buffers.keys.subarray(0, length)
  for (let k = 0; k < length; k++) {
    packed[k] = Math.round((values[ids[k]] - min) / q) * ID_SPACE + ids[k]
  }
  packed.sort()
  for (let k = 0; k < length; k++) ids[k] = packed[k] % ID_SPACE
}

/** Sorts `ids[from, to)` with `compare`: insertion sort for short ranges (most), no allocation. */
function sortRange(
  ids: Int32Array,
  from: number,
  to: number,
  compare: (a: number, b: number) => number,
): void {
  if (to - from > 24) {
    ids.subarray(from, to).sort(compare)
    return
  }
  for (let i = from + 1; i < to; i++) {
    const v = ids[i]
    let j = i - 1
    while (j >= from && compare(ids[j], v) > 0) {
      ids[j + 1] = ids[j]
      j--
    }
    ids[j + 1] = v
  }
}

/** Mean of `values[ids[i]]` for `i` in `[from, to)`. */
function mean(values: Float64Array, ids: Int32Array, from: number, to: number): number {
  let sum = 0
  for (let i = from; i < to; i++) sum += values[ids[i]]
  return sum / (to - from)
}

/**
 * Whether sorted line offsets are regularly spaced: the median spacing (above `minSpacing`) is the
 * unit, each spacing is 1 to 3 units within `spread` of a unit, and at most two lines are missing.
 */
export function regularSpacing(offsets: readonly number[], spread: number, minSpacing: number) {
  if (offsets.length < 2) return false
  const gaps: number[] = []
  for (let i = 1; i < offsets.length; i++) gaps.push(offsets[i] - offsets[i - 1])
  const sorted = [...gaps].sort((a, b) => a - b)
  const median = sorted[Math.floor((sorted.length - 1) / 2)]
  if (!(median > minSpacing)) return false
  let missing = 0
  for (const gap of gaps) {
    const k = Math.round(gap / median)
    if (k < 1 || k > 3) return false
    if (Math.abs(gap / k - median) > spread * median) return false
    missing += k - 1
    if (missing > 2) return false
  }
  return true
}

/** Joined lines and hatching (see the module comment); sets `HATCH` in `input.segmentFlags`. */
export function analyzeLinework(
  input: LineworkAnalysisInput,
  options: LineworkAnalysisOptions = {},
): LineworkAnalysis {
  const joinAngle = options.joinAngleRad ?? PDF_CONTENT_SNAP.joinAngleRad
  const joinOffset = options.joinOffsetMm ?? PDF_CONTENT_SNAP.joinOffsetMm
  const joinGap = options.joinGapMm ?? PDF_CONTENT_SNAP.joinGapMm
  const hatchAngle = options.hatchAngleRad ?? PDF_CONTENT_SNAP.hatchAngleRad
  const hatchMinLines = options.hatchMinLines ?? PDF_CONTENT_SNAP.hatchMinLines
  const spread = options.hatchSpacingSpread ?? PDF_CONTENT_SNAP.hatchSpacingSpread
  const tableSlack = options.tableRowEndSlackMm ?? PDF_CONTENT_SNAP.tableRowEndSlackMm
  const tableSpacing = options.tableRowMinSpacingMm ?? PDF_CONTENT_SNAP.tableRowMinSpacingMm
  const { segmentCount: n, coords: c, segmentFlags: flags, segmentPaths: paths } = input
  const tol = Math.max(joinAngle, hatchAngle)

  // Direction of every straight segment.
  const theta = new Float64Array(n)
  const straight = new Int32Array(n)
  let m = 0
  for (let i = 0; i < n; i++) {
    if (flags[i] & CURVE) continue
    theta[i] = canonicalAngle(c[4 * i + 2] - c[4 * i], c[4 * i + 3] - c[4 * i + 1], tol)
    straight[m++] = i
  }
  /** Offset along the normal and interval along the direction, in the frame of a direction cluster. */
  const d = new Float64Array(n)
  const s0 = new Float64Array(n)
  const s1 = new Float64Array(n)
  const frame = (ids: Int32Array, from: number, to: number) => {
    const angle = mean(theta, ids, from, to)
    const ux = Math.cos(angle)
    const uy = Math.sin(angle)
    for (let k = from; k < to; k++) {
      const s = ids[k]
      const ax = c[4 * s]
      const ay = c[4 * s + 1]
      const bx = c[4 * s + 2]
      const by = c[4 * s + 3]
      d[s] = (-uy * (ax + bx) + ux * (ay + by)) / 2
      const pa = ax * ux + ay * uy
      const pb = bx * ux + by * uy
      s0[s] = Math.min(pa, pb)
      s1[s] = Math.max(pa, pb)
    }
    return { ux, uy }
  }
  /** Sorts are exact to an eighth of the tolerances, so clusters come out as with exact values. */
  const buffers: SortBuffers = {
    keys: new Float64Array(m),
    out: new Int32Array(m),
    counts: new Int32Array(4096),
  }
  const byTheta = (ids: Int32Array) =>
    sortByValue(ids, theta, Math.min(joinAngle, hatchAngle) / 8, buffers, n)
  const byOffset = (ids: Int32Array) => sortByValue(ids, d, joinOffset / 8, buffers, n)

  // Every straight segment by direction, once: hatch sources and joined lines take this order.
  const ids = straight.subarray(0, m)
  byTheta(ids)

  // --- Hatching: per source, families of parallel, regularly spaced lines.
  const styles = input.pathStyles
  const clips = input.pathClips
  const pathFlags = input.pathFlags
  let hatchSegments = 0
  let hatchFamilies = 0
  let tableGroups = 0
  const offsets: number[] = []
  /** Per line of a family (offset cluster): offset, extent along the family, first position. */
  const lineOffset: number[] = []
  const lineStart: number[] = []
  const lineEnd: number[] = []
  const lineFrom: number[] = []
  const flagLine = (family: Int32Array, line: number) => {
    for (let k = lineFrom[line]; k < lineFrom[line + 1]; k++) {
      const s = family[k]
      if (!(flags[s] & HATCH)) hatchSegments++
      flags[s] |= HATCH
    }
  }
  /**
   * `family`: parallel segments of one source, by offset (`frame` done). Its lines (offset
   * clusters) split into groups where two neighbours do not overlap along the family or lie more
   * than `HATCH_GROUP_GAP` median spacings apart (hatching of regions drawn one after the other);
   * a group of `minLines` regularly spaced lines (`regularSpacing`) is hatch.
   */
  const testFamily = (family: Int32Array, minLines: number) => {
    lineOffset.length = 0
    lineStart.length = 0
    lineEnd.length = 0
    lineFrom.length = 0
    let k = 0
    while (k < family.length) {
      let e = k + 1
      let start = s0[family[k]]
      let end = s1[family[k]]
      while (e < family.length && d[family[e]] - d[family[k]] <= joinOffset) {
        start = Math.min(start, s0[family[e]])
        end = Math.max(end, s1[family[e]])
        e++
      }
      lineOffset.push(d[family[k]])
      lineStart.push(start)
      lineEnd.push(end)
      lineFrom.push(k)
      k = e
    }
    lineFrom.push(family.length)
    const count = lineOffset.length
    if (count < minLines) return
    gaps.length = 0
    for (let l = 1; l < count; l++) gaps.push(lineOffset[l] - lineOffset[l - 1])
    gaps.sort((x, y) => x - y)
    const median = gaps[Math.floor((gaps.length - 1) / 2)]
    let first = 0
    for (let l = 1; l <= count; l++) {
      const split =
        l === count ||
        lineOffset[l] - lineOffset[l - 1] > HATCH_GROUP_GAP * median ||
        lineStart[l] > lineEnd[l - 1] + joinGap ||
        lineEnd[l] < lineStart[l - 1] - joinGap
      if (!split) continue
      if (l - first >= minLines) {
        offsets.length = 0
        for (let q = first; q < l; q++) offsets.push(lineOffset[q])
        if (regularSpacing(offsets, spread, 2 * joinOffset)) {
          if (tableRows(family, first, l)) {
            tableGroups++
            first = l
            continue
          }
          hatchFamilies++
          for (let q = first; q < l; q++) flagLine(family, q)
        }
      }
      first = l
    }
  }
  /**
   * Whether lines `first` to `last - 1` of `family` (a regular group) are table rules: horizontal
   * or vertical, every line starting and ending where the others do (`tableRowEndSlackMm`), at
   * least `tableRowMinSpacingMm` apart. On the owner's sheets this is every revision block and
   * schedule flagged before, and no 45° poché or room hatch (as built).
   */
  const tableRows = (family: Int32Array, first: number, last: number) => {
    const angle = theta[family[lineFrom[first]]]
    const axis = Math.min(Math.abs(angle), Math.abs(angle - Math.PI / 2))
    if (axis > hatchAngle) return false
    if ((lineOffset[last - 1] - lineOffset[first]) / (last - 1 - first) < tableSpacing) return false
    let startLow = Number.POSITIVE_INFINITY
    let startHigh = Number.NEGATIVE_INFINITY
    let endLow = Number.POSITIVE_INFINITY
    let endHigh = Number.NEGATIVE_INFINITY
    for (let q = first; q < last; q++) {
      startLow = Math.min(startLow, lineStart[q])
      startHigh = Math.max(startHigh, lineStart[q])
      endLow = Math.min(endLow, lineEnd[q])
      endHigh = Math.max(endHigh, lineEnd[q])
    }
    return startHigh - startLow <= tableSlack && endHigh - endLow <= tableSlack
  }
  const gaps: number[] = []
  /** `scratch[from, to)`: one source's straight segments, by direction. */
  const testSource = (scratch: Int32Array, from: number, to: number, notRect: boolean) => {
    const minLines = notRect ? Math.min(4, hatchMinLines) : hatchMinLines
    if (to - from < minLines) return
    let a = from
    while (a < to) {
      let b = a + 1
      while (b < to && theta[scratch[b]] - theta[scratch[a]] <= hatchAngle) b++
      if (b - a >= minLines) {
        frame(scratch, a, b)
        const family = scratch.subarray(a, b)
        byOffset(family)
        testFamily(family, minLines)
      }
      a = b
    }
  }
  {
    // Sources in reading order: a path starts one unless it follows a path of the same style
    // under the same clip; filled paths are in none (-1).
    const source = new Int32Array(n).fill(-1)
    const sizes: number[] = []
    const notRect: boolean[] = []
    let previousPath = -1
    let current = -1
    for (let i = 0; i < n; i++) {
      if (flags[i] & CURVE) continue
      const path = paths[i]
      if (path !== previousPath) {
        // Paths without straight segments in between end a source of consecutive paths.
        if (pathFlags[path] & PATH_FILLED) current = -1
        else if (
          !(
            current >= 0 &&
            path === previousPath + 1 &&
            styles[path] === styles[previousPath] &&
            clips[path] === clips[previousPath]
          )
        ) {
          current = sizes.length
          sizes.push(0)
          notRect.push(false)
        }
        if (current >= 0 && pathFlags[path] & PATH_CLIP_NOT_RECT) notRect[current] = true
        previousPath = path
      }
      if (current < 0) continue
      source[i] = current
      sizes[current]++
    }
    // Each source's segments in direction order: a stable bucket pass over the sorted ids.
    const starts = new Int32Array(sizes.length + 1)
    for (let k = 0; k < sizes.length; k++) starts[k + 1] = starts[k] + sizes[k]
    const fill = starts.slice(0, sizes.length)
    const scratch = new Int32Array(starts[sizes.length])
    for (let k = 0; k < m; k++) {
      const src = source[ids[k]]
      if (src >= 0) scratch[fill[src]++] = ids[k]
    }
    for (let k = 0; k < sizes.length; k++) testSource(scratch, starts[k], starts[k + 1], notRect[k])
  }

  // --- Joined lines: direction clusters, then offset clusters (carriers), then runs.
  const segmentLines = new Int32Array(n).fill(-1)
  let lines = new Float64Array(4 * 64)
  let lineGroups = new Int32Array(64)
  let lineFlags = new Uint8Array(64)
  let lineCount = 0
  let dashedLines = 0
  /** What must match for two pieces to join: layer group, style and hatch, as one number. */
  const joinKey = new Float64Array(n)
  {
    let styleCount = 1
    for (const style of styles) styleCount = Math.max(styleCount, style + 1)
    for (let k = 0; k < m; k++) {
      const s = ids[k]
      joinKey[s] =
        ((input.segmentGroups[s] + 1) * styleCount + styles[paths[s]]) * 2 +
        (flags[s] & HATCH ? 1 : 0)
    }
  }
  const keyCompare = (a: number, b: number) => joinKey[a] - joinKey[b] || s0[a] - s0[b]

  const emit = (
    run: Int32Array,
    from: number,
    to: number,
    ux: number,
    uy: number,
    gaps: boolean,
  ) => {
    if (to - from < 2) return
    if (lineCount === lineGroups.length) {
      const size = lineGroups.length * 2
      const grownLines = new Float64Array(4 * size)
      grownLines.set(lines)
      lines = grownLines
      const grownGroups = new Int32Array(size)
      grownGroups.set(lineGroups)
      lineGroups = grownGroups
      const grownFlags = new Uint8Array(size)
      grownFlags.set(lineFlags)
      lineFlags = grownFlags
    }
    let start = Number.POSITIVE_INFINITY
    let end = Number.NEGATIVE_INFINITY
    let weight = 0
    let offset = 0
    let first = run[from]
    let last = run[from]
    for (let k = from; k < to; k++) {
      const s = run[k]
      if (s0[s] < start) first = s
      if (s1[s] > end) last = s
      start = Math.min(start, s0[s])
      end = Math.max(end, s1[s])
      const w = Math.max(1e-9, s1[s] - s0[s])
      weight += w
      offset += w * d[s]
      segmentLines[s] = lineCount
    }
    // Whether the segment's own start (a) lies at the low end along the line.
    const forward = (s: number) =>
      c[4 * s] * ux + c[4 * s + 1] * uy <= c[4 * s + 2] * ux + c[4 * s + 3] * uy
    const vertexAt = (s: number, low: boolean) =>
      (flags[s] & (forward(s) === low ? START_VERTEX : END_VERTEX)) !== 0
    offset /= weight
    const l = lineCount++
    lines[4 * l] = start * ux - offset * uy
    lines[4 * l + 1] = start * uy + offset * ux
    lines[4 * l + 2] = end * ux - offset * uy
    lines[4 * l + 3] = end * uy + offset * ux
    lineGroups[l] = input.segmentGroups[run[from]]
    lineFlags[l] =
      (flags[run[from]] & HATCH) |
      (vertexAt(first, true) ? START_VERTEX : 0) |
      (vertexAt(last, false) ? END_VERTEX : 0)
    if (gaps) dashedLines++
  }

  /** Pieces (touching runs) of one key, as start positions in `run` with their extents. */
  const pieceFrom: number[] = []
  const pieceStart: number[] = []
  const pieceEnd: number[] = []
  const joinRuns = (run: Int32Array, from: number, to: number, ux: number, uy: number) => {
    // `run[from, to)`: one key, sorted along the line.
    pieceFrom.length = 0
    pieceStart.length = 0
    pieceEnd.length = 0
    for (let k = from; k < to; k++) {
      const s = run[k]
      const last = pieceEnd.length - 1
      if (last >= 0 && s0[s] <= pieceEnd[last] + joinOffset) {
        pieceEnd[last] = Math.max(pieceEnd[last], s1[s])
      } else {
        pieceFrom.push(k)
        pieceStart.push(s0[s])
        pieceEnd.push(s1[s])
      }
    }
    pieceFrom.push(to)
    const pieces = pieceStart.length
    let first = 0
    for (let p = 1; p <= pieces; p++) {
      if (p < pieces && pieceStart[p] - pieceEnd[p - 1] <= joinGap) continue
      // Chain of pieces `first` to `p - 1`.
      const count = p - first
      let joined = count >= 3
      if (count === 2) {
        const gap = pieceStart[first + 1] - pieceEnd[first]
        joined =
          gap < pieceEnd[first] - pieceStart[first] &&
          gap < pieceEnd[first + 1] - pieceStart[first + 1]
      }
      if (joined) emit(run, pieceFrom[first], pieceFrom[p], ux, uy, true)
      else for (let q = first; q < p; q++) emit(run, pieceFrom[q], pieceFrom[q + 1], ux, uy, false)
      first = p
    }
  }

  let a = 0
  while (a < m) {
    let b = a + 1
    while (b < m && theta[ids[b]] - theta[ids[a]] <= joinAngle) b++
    if (b - a >= 2) {
      const { ux, uy } = frame(ids, a, b)
      byOffset(ids.subarray(a, b))
      let k = a
      while (k < b) {
        let e = k + 1
        while (e < b && d[ids[e]] - d[ids[k]] <= joinOffset) e++
        if (e - k >= 2) {
          // A carrier: pieces on one line, sorted by key and along the line.
          sortRange(ids, k, e, keyCompare)
          let r = k
          while (r < e) {
            let t = r + 1
            while (t < e && joinKey[ids[t]] === joinKey[ids[r]]) t++
            if (t - r >= 2) joinRuns(ids, r, t, ux, uy)
            r = t
          }
        }
        k = e
      }
    }
    a = b
  }

  return {
    lineCount,
    lines: lines.slice(0, 4 * lineCount),
    lineGroups: lineGroups.slice(0, lineCount),
    lineFlags: lineFlags.slice(0, lineCount),
    segmentLines,
    dashedLines,
    hatchSegments,
    hatchFamilies,
    tableGroups,
  }
}
