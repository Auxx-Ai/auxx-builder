/**
 * SHX text on a page's linework (and "SHX text findings (R4)"): CAD text drawn as stroked segments,
 * one painted path per glyph. Pure and worker-safe, page mm. Two sources, in this order:
 *
 * 1. **AutoCAD's SHX annotations** (`shxFromAnnotations`): AutoCAD writes an invisible `/Square`
 *    annotation per SHX string, titled `AutoCAD SHX Text`, its `/Contents` the string and its
 *    `/Rect` the box (listed by `src/pdf/import/shx-text.ts`). The short strokes inside a box are
 *    its text; long lines passing through are not.
 * 2. **The geometric detector** (`detectShxText`) where there are none:
 *    - Candidate strokes: not hatch, not filled, not dashed, not unstroked or white (MTEXT masks),
 *      at most `maxStrokeMm` long.
 *    - Glyphs: union-find over shared ends (`joinMm`), T-junctions (an end within `touchMm` of
 *      another stroke) and crossings; a glyph spans `minGlyphMm` to `maxGlyphMm` with at most
 *      `maxCurveShare` curve pieces; it is bent when its stroke directions differ by `minBendDeg`.
 *    - Rows, horizontal and vertical: neighbours within a gap of `gapHeights` H, base or top aligned
 *      within `alignHeights` H, or the smaller inside the taller's band. Loose single strokes (longer
 *      than `maxHyphenMm`, not across the row) never link to each other and are never text.
 *    - A row is text when H (75th percentile of glyph heights) is `minTextMm` to `maxGlyphMm`; it
 *      holds two bent full-height glyphs, or one and a full-height single ("A1") or two marks; its
 *      band is at most `maxBandHeights` H; at most `maxGlyphsPerHeight` glyphs per H; at most
 *      `maxNestedShare` of glyphs nest in another (sinks); its full-height glyphs are not all one
 *      shape (rebar dots, burners).
 *
 * `shxText` combines them: the annotation boxes where present, the detector on the rest.
 *
 * **Styles.** The detector needs each segment's dash and stroke color, which only a reading with
 * `paths: true` keeps (`PageLinework.paths`). `shxNoTextMask(linework)` derives the per-segment
 * mask from the paths; a caller reading without paths passes its own `noText` mask (1 where the
 * segment's path is dashed, not stroked, or stroked white). Without either, every stroke that is
 * not hatch or filled is a candidate (dashed lines then mostly fall to the loose-stroke rule).
 */
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import {
  LINEWORK_CURVE,
  LINEWORK_FILLED,
  LINEWORK_HATCH,
  type PageLinework,
} from '../../integrations/pdf/linework'

/** The detector's constants (measured on 100 Main Binding 3A and TOWER2, R4). */
export const PDF_SHX_TEXT = Object.freeze({
  /** A stroke longer than this (paper mm) is no glyph stroke. */
  maxStrokeMm: 4,
  /** Endpoints this close join strokes into one glyph. */
  joinMm: 0.02,
  /** An end this close to another stroke joins it (T-junctions of E, F, T). */
  touchMm: 0.05,
  /** A 1 mm cell holding more strokes than this is too dense for text: no T-junction search. */
  maxPerCell: 48,
  /** A glyph's larger side, paper mm. */
  minGlyphMm: 0.3,
  maxGlyphMm: 6,
  /** At most this share of a glyph's strokes are curve pieces. */
  maxCurveShare: 0.5,
  /** Stroke directions this far apart make a glyph bent (a letter, not a dash). */
  minBendDeg: 25,
  /** A single stroke along the row longer than this is a dash, not a hyphen. */
  maxHyphenMm: 1.6,
  /** Neighbours in a row: gap along the row at most this many heights. */
  gapHeights: 1,
  /** Base or top aligned within this many heights. */
  alignHeights: 0.2,
  /** A glyph smaller than this share of its neighbour may sit inside its band (lowercase). */
  heightRatio: 0.45,
  /** A row's text height H at least this, paper mm. */
  minTextMm: 0.8,
  /** A row's band at most this many heights. */
  maxBandHeights: 1.7,
  /** At most this many glyphs per height along the row. */
  maxGlyphsPerHeight: 3.5,
  /** At most this share of a row's glyphs nest in or overlap another. */
  maxNestedShare: 0.25,
  /** Margin around an annotation box, paper mm. */
  annotationMarginMm: 0.3,
})

/** A row of text: its box, direction, text height and strokes; `text` from an annotation. */
export interface ShxRow {
  box: PdfBox
  direction: 'h' | 'v'
  heightMm: number
  segmentCount: number
  text?: string
}

export interface ShxText {
  /** The text strokes, sorted segment indices. */
  segments: Uint32Array
  /**
   * Of `segments`, the strokes inside AutoCAD's SHX annotation boxes (`shxFromAnnotations`),
   * sorted; the rest are the geometric detector's. Absent: none (the detector found them all).
   * Pattern fills win over the detector's strokes, not over these.
   */
  boxed?: Uint32Array
  rows: ShxRow[]
}

/** An `AutoCAD SHX Text` annotation: its box in page mm and its string. */
export interface ShxAnnotationBox {
  box: PdfBox
  text: string
}

export interface ShxOptions {
  /**
   * 1 per segment that cannot be text (its path dashed, not stroked, or stroked white); derived
   * from `linework.paths` when absent (`shxNoTextMask`).
   */
  noText?: Uint8Array | null
}

const P = PDF_SHX_TEXT

/** Nearly white (every channel at least 0xF0), as MTEXT masks are. */
const whiteColor = (color: string) => {
  const hex = /^#([0-9a-f]{6})$/i.exec(color.trim())?.[1]
  return !!hex && [0, 2, 4].every((i) => Number.parseInt(hex.slice(i, i + 2), 16) >= 0xf0)
}

/** The `noText` mask from the painted paths, or null when the linework was read without them. */
export function shxNoTextMask(linework: PageLinework): Uint8Array | null {
  const paths = linework.paths
  if (!paths) return null
  const out = new Uint8Array(linework.segmentCount)
  const styleNoText = paths.styles.map(
    (s) =>
      s.dashed ||
      !s.stroke ||
      s.stroke === 'none' ||
      !(s.widthMm >= 0) ||
      (s.stroke !== 'pattern' && whiteColor(s.stroke)),
  )
  for (let p = 0; p < paths.count; p++) {
    if (!styleNoText[paths.style[p]]) continue
    const first = paths.firstSegment[p]
    for (let k = 0; k < paths.segmentCount[p]; k++) out[first + k] = 1
  }
  return out
}

const maskOf = (linework: PageLinework, options: ShxOptions) =>
  options.noText === undefined ? shxNoTextMask(linework) : options.noText

const segLength = (c: Float64Array, s: number) =>
  Math.hypot(c[4 * s + 2] - c[4 * s], c[4 * s + 3] - c[4 * s + 1])

/** An exact integer key of a grid cell (cells up to ±2^20 per axis). */
const cellKey = (x: number, y: number) => (x + 1048576) * 2097152 + (y + 1048576)

// ── Annotation boxes ─────────────────────────────────────────────────────────────────────────

/** A hash grid over boxes. */
function boxGrid(boxes: readonly PdfBox[], margin: number, cellMm = 10) {
  const grid = new Map<number, number[]>()
  boxes.forEach((b, k) => {
    for (
      let x = Math.floor((b.minX - margin) / cellMm);
      x <= Math.floor((b.maxX + margin) / cellMm);
      x++
    )
      for (
        let y = Math.floor((b.minY - margin) / cellMm);
        y <= Math.floor((b.maxY + margin) / cellMm);
        y++
      ) {
        const key = cellKey(x, y)
        const list = grid.get(key)
        if (list) list.push(k)
        else grid.set(key, [k])
      }
  })
  return (x: number, y: number): number => {
    const list = grid.get(cellKey(Math.floor(x / cellMm), Math.floor(y / cellMm)))
    if (!list) return -1
    for (const k of list) {
      const b = boxes[k]
      if (
        x >= b.minX - margin &&
        x <= b.maxX + margin &&
        y >= b.minY - margin &&
        y <= b.maxY + margin
      )
        return k
    }
    return -1
  }
}

/**
 * The strokes inside AutoCAD's SHX annotation boxes: both ends in one box (with
 * `annotationMarginMm`), not hatch or filled, not masked, and short (at most `maxStrokeMm` or the
 * box's short side), so a long line passing through is no text. One row per box.
 */
export function shxFromAnnotations(
  linework: PageLinework,
  boxes: readonly ShxAnnotationBox[],
  options: ShxOptions = {},
): ShxText {
  const rows: ShxRow[] = boxes.map(({ box, text }) => {
    const w = box.maxX - box.minX
    const h = box.maxY - box.minY
    return { box, direction: w >= h ? 'h' : 'v', heightMm: Math.min(w, h), segmentCount: 0, text }
  })
  if (!boxes.length || !linework.segmentCount)
    return { segments: new Uint32Array(0), boxed: new Uint32Array(0), rows }
  const noText = maskOf(linework, options)
  const at = boxGrid(
    boxes.map((b) => b.box),
    P.annotationMarginMm,
  )
  const c = linework.coords
  const out: number[] = []
  for (let s = 0; s < linework.segmentCount; s++) {
    if (linework.segmentFlags[s] & (LINEWORK_HATCH | LINEWORK_FILLED)) continue
    if (noText?.[s]) continue
    const k = at(c[4 * s], c[4 * s + 1])
    if (k < 0) continue
    if (at(c[4 * s + 2], c[4 * s + 3]) !== k) {
      // The other end may lie in an overlapping box: check this box itself.
      const b = boxes[k].box
      const m = P.annotationMarginMm
      const x = c[4 * s + 2]
      const y = c[4 * s + 3]
      if (!(x >= b.minX - m && x <= b.maxX + m && y >= b.minY - m && y <= b.maxY + m)) continue
    }
    if (segLength(c, s) > Math.max(P.maxStrokeMm, rows[k].heightMm)) continue
    out.push(s)
    rows[k].segmentCount++
  }
  const segments = Uint32Array.from(out)
  return { segments, boxed: segments, rows }
}

// ── Geometric detector ───────────────────────────────────────────────────────────────────────

interface Glyph {
  minX: number
  minY: number
  maxX: number
  maxY: number
  segs: number[]
  bent: boolean
}

/** Union-find over `n` items. */
function unionFind(n: number) {
  const parent = new Int32Array(n)
  for (let i = 0; i < n; i++) parent[i] = i
  const find = (a: number): number => {
    while (parent[a] !== a) {
      parent[a] = parent[parent[a]]
      a = parent[a]
    }
    return a
  }
  const union = (a: number, b: number) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent[ra] = rb
  }
  return { find, union }
}

/** Candidate strokes joined into glyphs (shared ends, T-junctions, crossings). */
function glyphsOf(linework: PageLinework, cand: Uint8Array): Glyph[] {
  const n = linework.segmentCount
  const c = linework.coords
  const { find, union } = unionFind(n)
  // Shared ends, on a grid of `joinMm`.
  const ends = new Map<number, number>()
  const q = 1 / P.joinMm
  for (let s = 0; s < n; s++) {
    if (!cand[s]) continue
    for (const e of [0, 2]) {
      const key = cellKey(Math.round(c[4 * s + e] * q), Math.round(c[4 * s + e + 1] * q))
      const other = ends.get(key)
      if (other === undefined) ends.set(key, s)
      else union(s, other)
    }
  }
  // T-junctions and crossings, on a 1 mm grid of the strokes.
  const cells = new Map<number, number[]>()
  for (let s = 0; s < n; s++) {
    if (!cand[s]) continue
    const ax = c[4 * s]
    const ay = c[4 * s + 1]
    const bx = c[4 * s + 2]
    const by = c[4 * s + 3]
    for (let x = Math.floor(Math.min(ax, bx)); x <= Math.floor(Math.max(ax, bx)); x++)
      for (let y = Math.floor(Math.min(ay, by)); y <= Math.floor(Math.max(ay, by)); y++) {
        const key = cellKey(x, y)
        const list = cells.get(key)
        if (list) list.push(s)
        else cells.set(key, [s])
      }
  }
  const t2 = P.touchMm * P.touchMm
  for (let s = 0; s < n; s++) {
    if (!cand[s]) continue
    for (const e of [0, 2]) {
      const px = c[4 * s + e]
      const py = c[4 * s + e + 1]
      const list = cells.get(cellKey(Math.floor(px), Math.floor(py)))
      if (!list || list.length > P.maxPerCell) continue
      for (const o of list) {
        if (o === s) continue
        const ax = c[4 * o]
        const ay = c[4 * o + 1]
        const dx = c[4 * o + 2] - ax
        const dy = c[4 * o + 3] - ay
        const l2 = dx * dx + dy * dy
        let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0
        t = t < 0 ? 0 : t > 1 ? 1 : t
        const ex = ax + t * dx - px
        const ey = ay + t * dy - py
        let join = ex * ex + ey * ey <= t2
        if (!join && e === 0 && o > s) {
          // Strokes crossing each other (X, +, the bar of a 4).
          const qx = c[4 * s + 2] - px
          const qy = c[4 * s + 3] - py
          const den = qx * dy - qy * dx
          if (Math.abs(den) > 1e-12) {
            const u = ((ax - px) * dy - (ay - py) * dx) / den
            const v = ((ax - px) * qy - (ay - py) * qx) / den
            join = u > 0 && u < 1 && v > 0 && v < 1
          }
        }
        if (join) union(s, o)
      }
    }
  }
  const byRoot = new Map<number, Glyph>()
  for (let s = 0; s < n; s++) {
    if (!cand[s]) continue
    const r = find(s)
    let g = byRoot.get(r)
    if (!g) {
      g = {
        minX: Infinity,
        minY: Infinity,
        maxX: -Infinity,
        maxY: -Infinity,
        segs: [],
        bent: false,
      }
      byRoot.set(r, g)
    }
    g.minX = Math.min(g.minX, c[4 * s], c[4 * s + 2])
    g.maxX = Math.max(g.maxX, c[4 * s], c[4 * s + 2])
    g.minY = Math.min(g.minY, c[4 * s + 1], c[4 * s + 3])
    g.maxY = Math.max(g.maxY, c[4 * s + 1], c[4 * s + 3])
    g.segs.push(s)
  }
  const bend = (P.minBendDeg * Math.PI) / 180
  const glyphs: Glyph[] = []
  for (const g of byRoot.values()) {
    const span = Math.max(g.maxX - g.minX, g.maxY - g.minY)
    if (span < P.minGlyphMm || span > P.maxGlyphMm) continue
    let curves = 0
    for (const s of g.segs) if (linework.segmentFlags[s] & LINEWORK_CURVE) curves++
    if (curves > P.maxCurveShare * g.segs.length) continue
    // Bent: stroke directions spread by `minBendDeg` (a letter); a dash or a polyline circle's
    // gently turning pieces are not.
    let ref = -1
    for (const s of g.segs) {
      let d = Math.atan2(c[4 * s + 3] - c[4 * s + 1], c[4 * s + 2] - c[4 * s]) % Math.PI
      if (d < 0) d += Math.PI
      if (ref < 0) ref = d
      else {
        const diff = Math.abs(d - ref)
        if (Math.min(diff, Math.PI - diff) > bend) {
          g.bent = true
          break
        }
      }
    }
    glyphs.push(g)
  }
  return glyphs
}

/** The accepted rows of one direction; their strokes set in `isText`. */
function rowsOf(
  glyphs: readonly Glyph[],
  vertical: boolean,
  isText: Uint8Array,
  rows: ShxRow[],
  rowSegments: number[][],
) {
  const lo = (g: Glyph) => (vertical ? g.minY : g.minX)
  const hi = (g: Glyph) => (vertical ? g.maxY : g.maxX)
  const blo = (g: Glyph) => (vertical ? g.minX : g.minY)
  const bhi = (g: Glyph) => (vertical ? g.maxX : g.maxY)
  const h = (g: Glyph) => bhi(g) - blo(g)
  // A single straight stroke along the row longer than a hyphen is a dash, an underline or a
  // tick; short ones (hyphen, quote, period) and ones across the row ("1", "I") are glyphs.
  const loose = glyphs.map((g) => {
    if (g.segs.length > 1) return false
    const along = hi(g) - lo(g)
    const cross = h(g)
    return !(Math.hypot(along, cross) <= P.maxHyphenMm || along <= 0.25 * cross)
  })
  const order = glyphs.map((_, i) => i).sort((a, b) => lo(glyphs[a]) - lo(glyphs[b]))
  const { find, union } = unionFind(glyphs.length)
  // Buckets by cross-axis band keep the neighbour search local; each is sorted by `lo`.
  const bandMm = 2
  const buckets = new Map<number, number[]>()
  for (const i of order) {
    const g = glyphs[i]
    for (let k = Math.floor(blo(g) / bandMm); k <= Math.floor(bhi(g) / bandMm); k++) {
      const list = buckets.get(k)
      if (list) list.push(i)
      else buckets.set(k, [i])
    }
  }
  const reach = P.gapHeights * P.maxGlyphMm
  for (const list of buckets.values())
    for (let a = 0; a < list.length; a++) {
      const A = glyphs[list[a]]
      const hA = h(A)
      for (let b = a + 1; b < list.length; b++) {
        const B = glyphs[list[b]]
        const hB = h(B)
        const gap = lo(B) - hi(A)
        if (gap > P.gapHeights * Math.max(hA, hB, 0.8)) {
          if (gap > reach) break
          continue
        }
        if (gap < -0.5 * Math.max(hA, hB, 0.8)) continue
        if (loose[list[a]] && loose[list[b]]) continue
        const small = Math.min(hA, hB)
        const big = Math.max(hA, hB)
        const tol = P.alignHeights * big
        const baseOk = Math.abs(blo(A) - blo(B)) <= tol
        const topOk = Math.abs(bhi(A) - bhi(B)) <= tol
        const [S, T] = hA <= hB ? [A, B] : [B, A]
        const inside =
          small < P.heightRatio * big && blo(S) >= blo(T) - tol && bhi(S) <= bhi(T) + tol
        if (baseOk || topOk || inside) union(list[a], list[b])
      }
    }
  const groups = new Map<number, number[]>()
  for (let i = 0; i < glyphs.length; i++) {
    if (loose[i]) continue
    const r = find(i)
    const g = groups.get(r)
    if (g) g.push(i)
    else groups.set(r, [i])
  }
  for (const members of groups.values()) {
    if (members.length < 2) continue
    const multi = members.filter((i) => glyphs[i].segs.length > 1)
    const hs = (multi.length ? multi : members).map((i) => h(glyphs[i])).sort((a, b) => a - b)
    const H = hs[Math.floor(hs.length * 0.75)]
    if (H < P.minTextMm || H > P.maxGlyphMm) continue
    const isFull = (i: number) => h(glyphs[i]) >= 0.6 * H
    let top = -Infinity
    for (const i of members) if (isFull(i)) top = Math.max(top, bhi(glyphs[i]))
    let rich = 0
    let fullSingles = 0
    let marks = 0
    for (const i of members) {
      const full = isFull(i)
      if (full && glyphs[i].bent) rich++
      else if (full) fullSingles++
      else if (glyphs[i].bent && bhi(glyphs[i]) >= top - 0.25 * H) marks++
    }
    if (!(rich >= 2 || (rich >= 1 && (fullSingles >= 1 || marks >= 2)))) continue
    if (rich + fullSingles < 0.4 * members.length) continue
    let rlo = Infinity
    let rhi = -Infinity
    let rblo = Infinity
    let rbhi = -Infinity
    for (const i of members) {
      const g = glyphs[i]
      rlo = Math.min(rlo, lo(g))
      rhi = Math.max(rhi, hi(g))
      rblo = Math.min(rblo, blo(g))
      rbhi = Math.max(rbhi, bhi(g))
    }
    if (rbhi - rblo > P.maxBandHeights * H) continue
    if (members.length > P.maxGlyphsPerHeight * Math.max(1, (rhi - rlo) / H)) continue
    // Identical full-height shapes repeated in a line (rebar dots, burners) are no text.
    const fulls = members.filter(isFull)
    if (fulls.length >= 3) {
      const g0 = glyphs[fulls[0]]
      const same = fulls.every((i) => {
        const g = glyphs[i]
        return (
          g.segs.length === g0.segs.length &&
          Math.abs(g.maxX - g.minX - (g0.maxX - g0.minX)) <= 0.03 * H &&
          Math.abs(g.maxY - g.minY - (g0.maxY - g0.minY)) <= 0.03 * H
        )
      })
      if (same) continue
    }
    // Glyphs nesting in or overlapping another (sinks, fixtures drawn as nested outlines).
    const sorted = [...members].sort((a, b) => lo(glyphs[a]) - lo(glyphs[b]))
    const nestedFlag = new Uint8Array(sorted.length)
    for (let a = 0; a < sorted.length; a++) {
      const A = glyphs[sorted[a]]
      const aA = Math.max(1e-6, (A.maxX - A.minX) * (A.maxY - A.minY))
      for (let b = a + 1; b < sorted.length; b++) {
        const B = glyphs[sorted[b]]
        if (lo(B) >= hi(A)) break
        const ox = Math.min(A.maxX, B.maxX) - Math.max(A.minX, B.minX)
        const oy = Math.min(A.maxY, B.maxY) - Math.max(A.minY, B.minY)
        if (ox <= 0 || oy <= 0) continue
        const aB = Math.max(1e-6, (B.maxX - B.minX) * (B.maxY - B.minY))
        const smaller = Math.min(aA, aB)
        if ((ox * oy) / smaller > 0.5 && smaller > 0.1 * H * H) {
          nestedFlag[a] = 1
          nestedFlag[b] = 1
        }
      }
    }
    let nested = 0
    for (const f of nestedFlag) nested += f
    if (nested > P.maxNestedShare * members.length) continue
    let wide = 0
    for (const i of members) if (hi(glyphs[i]) - lo(glyphs[i]) > 1.6 * H) wide++
    if (wide > 0.2 * members.length) continue
    if (rich + fullSingles === 2) {
      // Two glyphs ("A1", "SH"): about the same height.
      const fh = fulls.map((i) => h(glyphs[i]))
      if (Math.min(...fh) < 0.8 * Math.max(...fh)) continue
    }
    const segs: number[] = []
    const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
    for (const i of members) {
      const g = glyphs[i]
      box.minX = Math.min(box.minX, g.minX)
      box.minY = Math.min(box.minY, g.minY)
      box.maxX = Math.max(box.maxX, g.maxX)
      box.maxY = Math.max(box.maxY, g.maxY)
      for (const s of g.segs)
        if (!isText[s]) {
          isText[s] = 1
          segs.push(s)
        }
    }
    if (!segs.length) continue
    rows.push({ box, direction: vertical ? 'v' : 'h', heightMm: H, segmentCount: segs.length })
    rowSegments.push(segs)
  }
}

const indicesOf = (flags: Uint8Array): Uint32Array => {
  let n = 0
  for (const f of flags) n += f
  const out = new Uint32Array(n)
  let k = 0
  for (let s = 0; s < flags.length; s++) if (flags[s]) out[k++] = s
  return out
}

/** The detector's candidates: short strokes, not hatch, filled, masked or excluded. */
function candidates(linework: PageLinework, noText: Uint8Array | null, exclude?: Uint8Array) {
  const c = linework.coords
  const cand = new Uint8Array(linework.segmentCount)
  for (let s = 0; s < linework.segmentCount; s++) {
    if (linework.segmentFlags[s] & (LINEWORK_HATCH | LINEWORK_FILLED)) continue
    if (noText?.[s] || exclude?.[s]) continue
    if (segLength(c, s) <= P.maxStrokeMm) cand[s] = 1
  }
  return cand
}

/** SHX text found from the linework alone (see the file comment). Linear with hash grids. */
export function detectShxText(linework: PageLinework, options: ShxOptions = {}): ShxText {
  const { isText, rows } = detect(linework, maskOf(linework, options))
  return { segments: indicesOf(isText), rows }
}

function detect(
  linework: PageLinework,
  noText: Uint8Array | null,
  exclude?: Uint8Array,
): { isText: Uint8Array; rows: ShxRow[]; rowSegments: number[][] } {
  const isText = new Uint8Array(linework.segmentCount)
  const rows: ShxRow[] = []
  const rowSegments: number[][] = []
  if (!linework.segmentCount) return { isText, rows, rowSegments }
  const glyphs = glyphsOf(linework, candidates(linework, noText, exclude))
  rowsOf(glyphs, false, isText, rows, rowSegments)
  rowsOf(glyphs, true, isText, rows, rowSegments)
  return { isText, rows, rowSegments }
}

/**
 * SHX text of a page: the strokes inside AutoCAD's SHX annotation boxes (`boxes`, when the file
 * has them), and the detector's rows on the other strokes, but for rows whose middle lies in an
 * annotation box (already that box's text).
 */
export function shxText(
  linework: PageLinework,
  boxes: readonly ShxAnnotationBox[] = [],
  options: ShxOptions = {},
): ShxText {
  const noText = maskOf(linework, options)
  if (!boxes.length) {
    const { isText, rows } = detect(linework, noText)
    return { segments: indicesOf(isText), rows }
  }
  const fromBoxes = shxFromAnnotations(linework, boxes, { noText })
  const isText = new Uint8Array(linework.segmentCount)
  for (const s of fromBoxes.segments) isText[s] = 1
  const detected = detect(linework, noText, isText.slice())
  const inBox = boxGrid(
    boxes.map((b) => b.box),
    0,
  )
  const rows = [...fromBoxes.rows]
  detected.rows.forEach((row, r) => {
    if (inBox((row.box.minX + row.box.maxX) / 2, (row.box.minY + row.box.maxY) / 2) >= 0) return
    rows.push(row)
    for (const s of detected.rowSegments[r]) isText[s] = 1
  })
  return { segments: indicesOf(isText), boxed: fromBoxes.segments, rows }
}
