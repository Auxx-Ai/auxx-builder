/**
 * Visual Search matching (Template and Matching): a template from the linework and text inside a
 * box, and its hits on one page. Pure and synchronous, the same code in the worker and the page;
 * page mm, the unrotated page.
 *
 * - **Template (`makeTemplate`):** the ink wholly inside the box: not hatch (unless nothing else is
 *   there), stroked paths only (a fill-only path is read before its clip, so its outline is not the
 *   shape drawn: Mission Bay's round columns are squares clipped by a circle; the fill is kept as
 *   `filled`), and no piece of a joined line that runs on out of the box (a gridline's dashes
 *   inside a column). Text inside is the tag (P6); a box with text and no ink is a text symbol.
 * - **Anchors and poses:** the anchor is the rarest on the searched page of the template's longest
 *   segments (pieces of its curves match pieces of the copies' curves, flattened alike), or its
 *   circle when it is one and that is rarer; each page primitive of its size
 *   gives poses (both directions, mirrored and not; a circle turned by quarter turns), scaled by
 *   the size ratio within `sizeTolerance` (or freely with Any size, P2).
 * - **Verification (P4):** samples along the posed template are covered by page ink of the same
 *   pen within `coverToleranceMm`; extra ink is unexplained ink wholly inside the posed box
 *   (lines and dashed lines passing through are not); clutter is all unexplained ink inside the
 *   box less lines crossing the whole box. A quick pass on a few samples rejects most poses.
 * - **Suppression, bands, groups:** the best hit per place (centres closer than the template's
 *   radius); bands per P5 (`PDF_VISUAL_SEARCH`, with the clutter guard on Strong); fill as a
 *   property (a filled template and an outline are only similar); hits under the bands with
 *   coverage of at least `similarCoverage` grouped by the shape of the ink inside their box (P9).
 * - The exact path of the plan (`shapeHash` clusters) is folded into verification: an exact copy
 *   scores 1 with no extra ink (Exact) whether or not it touches other linework; `hash` and
 *   `mirrorHash` are still kept on the template for saved searches and signatures.
 */
import { PDF_VISUAL_SEARCH } from '../../config/pdf-policy'
import { pointSegmentDistance } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf'
import {
  isSolidObjectFill,
  LINEWORK_FILLED,
  LINEWORK_HATCH,
  type PageLinework,
} from '../../integrations/pdf/linework'
import type { PdfPageText, PdfTextRun } from '../../integrations/pdf/text'
import type {
  VisualBand,
  VisualHit,
  VisualPageResult,
  VisualPose,
  VisualSearchOptions,
  VisualNearMiss,
  VisualSimilarGroup,
  VisualTemplate,
} from '../visual-search/model'
import { filterByTagLiteral, markHits, tagPatternOf } from '../visual-search/tags'
import { groupNearMisses } from '../visual-search/variants'
import { shapeHash } from './edge-classes'
import { type SegmentIndex, segmentIndex } from './segment-index'

const P = PDF_VISUAL_SEARCH
const TAU = 2 * Math.PI

/**
 * The matcher's pass version: a saved search searched with an earlier one is searched again on
 * every page of its scope. Raise it when a change here moves hits or bands.
 */
export const VISUAL_MATCHER_VERSION = 2

export interface VisualMatchPage {
  linework: PageLinework
  text: PdfPageText
}

// ── Per-page caches ──────────────────────────────────────────────────────────────────────────

interface PageData {
  index: SegmentIndex
  /** 1 for ink a template can match on (not hatch; stroked when paths are known). */
  ink: Uint8Array
  /** 1 for an edge of a filled shape (the reader's flag, or a solid fill on the path). */
  filled: Uint8Array
  widths: Float32Array
  /** Sorted lengths of the ink segments (pieces of flattened curves too). */
  lengths: Float64Array
  /** Sorted radii of the arcs sweeping at least a quarter turn. */
  radii: Float64Array
}

const pageCache = new WeakMap<PageLinework, PageData>()

function pageData(lw: PageLinework): PageData {
  const cached = pageCache.get(lw)
  if (cached) return cached
  const n = lw.segmentCount
  const ink = new Uint8Array(n)
  const widths = new Float32Array(n).fill(Number.NaN)
  const filled = new Uint8Array(n)
  for (let s = 0; s < n; s++) {
    ink[s] = lw.segmentFlags[s] & LINEWORK_HATCH ? 0 : 1
    filled[s] = lw.segmentFlags[s] & LINEWORK_FILLED ? 1 : 0
  }
  const paths = lw.paths
  if (paths)
    for (let p = 0; p < paths.count; p++) {
      const style = paths.styles[paths.style[p]]
      for (let k = 0; k < paths.segmentCount[p]; k++) {
        const s = paths.firstSegment[p] + k
        widths[s] = style?.widthMm ?? Number.NaN
        if (!style?.stroke) ink[s] = 0
        if (style?.fill && isSolidObjectFill(style.fill)) filled[s] = 1
      }
    }
  const c = lw.coords
  const lengths: number[] = []
  for (let s = 0; s < n; s++)
    if (ink[s]) lengths.push(Math.hypot(c[4 * s + 2] - c[4 * s], c[4 * s + 3] - c[4 * s + 1]))
  const radii = lw.arcs.filter((a) => Math.abs(a.sweep) >= Math.PI / 2).map((a) => a.radiusMm)
  const data: PageData = {
    index: segmentIndex(lw, { curves: true, hatch: true, cellMm: 2 }),
    ink,
    filled,
    widths,
    lengths: Float64Array.from(lengths).sort(),
    radii: Float64Array.from(radii).sort(),
  }
  pageCache.set(lw, data)
  return data
}

/** How many of the sorted `values` lie in [lo, hi]. */
export function countBetween(values: Float64Array, lo: number, hi: number): number {
  const first = (v: number, above: boolean) => {
    let a = 0
    let b = values.length
    while (a < b) {
      const m = (a + b) >> 1
      if (values[m] < v || (above && values[m] === v)) a = m + 1
      else b = m
    }
    return a
  }
  return first(hi, true) - first(lo, false)
}

/** Whether two stroke widths are the same pen (unknown widths match). */
export const sameWidth = (a: number, b: number) =>
  !(a >= 0 && b >= 0) || Math.abs(a - b) <= Math.max(0.03, 0.3 * Math.max(a, b))

/** The distance from (px, py) to segment `t` of the coordinate array `c` (four numbers a segment). */
export const distToSegment = (px: number, py: number, c: ArrayLike<number>, t: number) =>
  pointSegmentDistance(
    { x: px, y: py },
    { x: c[4 * t], y: c[4 * t + 1] },
    { x: c[4 * t + 2], y: c[4 * t + 3] },
  )

const inBox = (box: PdfBox, x: number, y: number) =>
  x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY

// ── Template ─────────────────────────────────────────────────────────────────────────────────

/** The text runs whose middle lies in `box`. */
function runsIn(text: PdfPageText, box: PdfBox): PdfTextRun[] {
  return text.runs.filter((r) =>
    inBox(box, (r.boxMm.minX + r.boxMm.maxX) / 2, (r.boxMm.minY + r.boxMm.maxY) / 2),
  )
}

/**
 * The template boxed on a page (see the file comment); null when the box holds neither ink nor
 * text.
 */
export function makeTemplate(
  page: VisualMatchPage,
  boxMm: PdfBox,
  documentId: string | null,
  pageIndex: number,
): VisualTemplate | null {
  const lw = page.linework
  const data = pageData(lw)
  const c = lw.coords
  const wholly = (s: number) =>
    inBox(boxMm, c[4 * s], c[4 * s + 1]) && inBox(boxMm, c[4 * s + 2], c[4 * s + 3])
  const lineInside = (s: number) => {
    const l = lw.segmentLines?.[s] ?? -1
    if (l < 0) return true
    const L = lw.lines
    return inBox(boxMm, L[4 * l], L[4 * l + 1]) && inBox(boxMm, L[4 * l + 2], L[4 * l + 3])
  }
  const inside = data.index.query(boxMm).filter(wholly)
  let chosen = inside.filter((s) => data.ink[s] && lineInside(s))
  // Hatch only when nothing else is there (a symbol filled with a pattern).
  if (chosen.length === 0) chosen = inside.filter((s) => lw.segmentFlags[s] & LINEWORK_HATCH)
  const runs = runsIn(page.text, boxMm)
  const source = { documentId, pageIndex, boxMm }
  if (chosen.length === 0) {
    if (runs.length === 0) return null
    return {
      kind: 'text',
      source,
      originMm: {
        x: (boxMm.minX + boxMm.maxX) / 2,
        y: (boxMm.minY + boxMm.maxY) / 2,
      },
      segments: [],
      arcRadii: [],
      filled: false,
      radiusMm: Math.max(boxMm.maxX - boxMm.minX, boxMm.maxY - boxMm.minY) / 2,
      hash: null,
      mirrorHash: null,
      tag: null,
      text: {
        font: runs[0].fontFamily ?? '',
        chars: runs
          .map((r) => r.text)
          .join(' ')
          .trim(),
      },
    }
  }
  let sx = 0
  let sy = 0
  let sw = 0
  for (const s of chosen) {
    const l = Math.hypot(c[4 * s + 2] - c[4 * s], c[4 * s + 3] - c[4 * s + 1]) + 1e-3
    sx += ((c[4 * s] + c[4 * s + 2]) / 2) * l
    sy += ((c[4 * s + 1] + c[4 * s + 3]) / 2) * l
    sw += l
  }
  const mx = sx / sw
  const my = sy / sw
  const segments: number[] = []
  let radiusMm = 0
  for (const s of chosen) {
    const a = [c[4 * s] - mx, c[4 * s + 1] - my, c[4 * s + 2] - mx, c[4 * s + 3] - my]
    segments.push(...a)
    radiusMm = Math.max(radiusMm, Math.hypot(a[0], a[1]), Math.hypot(a[2], a[3]))
  }
  const arcRadii = [
    ...new Set(
      chosen
        .map((s) => lw.segmentArcs[s])
        .filter((a) => a >= 0 && Math.abs(lw.arcs[a].sweep) >= Math.PI)
        .map((a) => lw.arcs[a].radiusMm),
    ),
  ].sort((a, b) => b - a)
  const mirrored = new Float64Array(segments.length)
  for (let i = 0; i < segments.length; i++) mirrored[i] = i % 2 === 0 ? -segments[i] : segments[i]
  const indices = chosen.map((_, k) => k)
  // The tag: the runs in reading order, a pattern by character class, its offset.
  const tag = tagPatternOf(runs, { x: mx, y: my })
  return {
    kind: 'vector',
    source,
    originMm: { x: mx, y: my },
    segments,
    arcRadii,
    filled: inside.some((s) => data.filled[s] === 1),
    radiusMm,
    hash: shapeHash({ coords: Float64Array.from(segments) } as PageLinework, indices),
    mirrorHash: shapeHash({ coords: mirrored } as PageLinework, indices),
    tag,
    widths: chosen.map((s) => data.widths[s]),
  }
}

// ── Matching ─────────────────────────────────────────────────────────────────────────────────

interface Prepared {
  coords: Float64Array
  widths: Float32Array
  lengthMm: number
  /** The template's own box (template frame). */
  box: PdfBox
  /** Its segments (pieces of flattened curves too: a template does not say which), longest first. */
  longest: { k: number; length: number }[]
  arcs: { cx: number; cy: number; radiusMm: number }[]
}

const prepared = new WeakMap<VisualTemplate, Prepared>()

function prepare(template: VisualTemplate): Prepared {
  const done = prepared.get(template)
  if (done) return done
  const coords = Float64Array.from(template.segments)
  const n = coords.length / 4
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  let lengthMm = 0
  const longest: { k: number; length: number }[] = []
  for (let k = 0; k < n; k++) {
    const l = Math.hypot(coords[4 * k + 2] - coords[4 * k], coords[4 * k + 3] - coords[4 * k + 1])
    lengthMm += l
    longest.push({ k, length: l })
    for (const e of [0, 2]) {
      box.minX = Math.min(box.minX, coords[4 * k + e])
      box.maxX = Math.max(box.maxX, coords[4 * k + e])
      box.minY = Math.min(box.minY, coords[4 * k + e + 1])
      box.maxY = Math.max(box.maxY, coords[4 * k + e + 1])
    }
  }
  // Circles: three or more segments at one distance from a common centre are not found from the
  // segments alone; the template keeps only radii, so circle anchors use the radius about the
  // centroid when the template is round: its segments all at that distance, and none long enough
  // to be a line across the circle (an X in a circle also ends on it).
  const arcs: Prepared['arcs'] = []
  const r0 = template.arcRadii[0]
  if (r0 !== undefined) {
    let round = true
    for (let i = 0; i < coords.length && round; i += 2)
      round = Math.abs(Math.hypot(coords[i], coords[i + 1]) - r0) <= Math.max(0.05, 0.03 * r0)
    if (round && longest.every((s) => s.length < r0)) arcs.push({ cx: 0, cy: 0, radiusMm: r0 })
  }
  const widths = Float32Array.from(template.widths ?? new Array(n).fill(Number.NaN))
  const out = {
    coords,
    widths,
    lengthMm,
    box,
    longest: longest.sort((a, b) => b.length - a.length),
    arcs,
  }
  prepared.set(template, out)
  return out
}

interface Measure {
  coverage: number
  extraInk: number
  clutter: number
  filled: boolean
}

/** P4 for one pose (see the file comment); `quick` returns early when the first samples miss. */
function measure(t: Prepared, lw: PageLinework, data: PageData, pose: VisualPose): Measure | null {
  const tol = P.coverToleranceMm
  const sample = P.sampleMm
  const cos = Math.cos(pose.rotation)
  const sin = Math.sin(pose.rotation)
  const m = pose.mirrored ? -1 : 1
  const sc = pose.scale
  const n = t.coords.length / 4
  const posed = new Float64Array(t.coords.length)
  for (let i = 0; i < t.coords.length; i += 2) {
    const x = m * t.coords[i] * sc
    const y = t.coords[i + 1] * sc
    posed[i] = pose.x + x * cos - y * sin
    posed[i + 1] = pose.y + x * sin + y * cos
  }
  const c = lw.coords
  const covered = (px: number, py: number, k: number) => {
    for (const s of data.index.query({
      minX: px - tol,
      minY: py - tol,
      maxX: px + tol,
      maxY: py + tol,
    }))
      if (
        data.ink[s] &&
        sameWidth(t.widths[k], data.widths[s]) &&
        distToSegment(px, py, c, s) <= tol
      )
        return true
    return false
  }
  // Quick pass: segment middles spread over the template.
  const every = Math.max(1, Math.floor(n / P.quickSamples))
  let tried = 0
  let hit = 0
  for (let k = 0; k < n; k += every) {
    tried++
    if (
      covered((posed[4 * k] + posed[4 * k + 2]) / 2, (posed[4 * k + 1] + posed[4 * k + 3]) / 2, k)
    )
      hit++
  }
  if (hit < tried * P.similarCoverage * 0.8) return null
  let total = 0
  let found = 0
  for (let k = 0; k < n; k++) {
    const ax = posed[4 * k]
    const ay = posed[4 * k + 1]
    const dx = posed[4 * k + 2] - ax
    const dy = posed[4 * k + 3] - ay
    const l = Math.hypot(dx, dy)
    const steps = Math.max(1, Math.round(l / sample))
    for (let i = 0; i < steps; i++) {
      const f = (i + 0.5) / steps
      total += l / steps
      if (covered(ax + f * dx, ay + f * dy, k)) found += l / steps
    }
  }
  const coverage = total > 0 ? found / total : 0
  if (coverage < P.similarCoverage) return { coverage, extraInk: 0, clutter: 0, filled: false }
  // Extra ink and clutter in the template's frame.
  const box = {
    minX: t.box.minX - tol,
    minY: t.box.minY - tol,
    maxX: t.box.maxX + tol,
    maxY: t.box.maxY + tol,
  }
  const local = (x: number, y: number) => {
    const dx = (x - pose.x) / sc
    const dy = (y - pose.y) / sc
    return { x: m * (dx * cos + dy * sin), y: -dx * sin + dy * cos }
  }
  const inside = (p: { x: number; y: number }) => inBox(box, p.x, p.y)
  const r = Math.hypot(Math.max(-box.minX, box.maxX), Math.max(-box.minY, box.maxY)) * sc
  const L = lw.lines
  let extra = 0
  let clutter = 0
  let filled = false
  for (const s of data.index.query({
    minX: pose.x - r,
    minY: pose.y - r,
    maxX: pose.x + r,
    maxY: pose.y + r,
  })) {
    const a = local(c[4 * s], c[4 * s + 1])
    const b = local(c[4 * s + 2], c[4 * s + 3])
    if (
      data.filled[s] &&
      inside(local((c[4 * s] + c[4 * s + 2]) / 2, (c[4 * s + 1] + c[4 * s + 3]) / 2))
    )
      filled = true
    if (!data.ink[s]) continue
    const aIn = inside(a)
    const bIn = inside(b)
    if (!aIn && !bIn) continue // crosses the whole box, or misses it
    const line = lw.segmentLines?.[s] ?? -1
    const passes =
      !aIn ||
      !bIn ||
      (line >= 0 &&
        (!inside(local(L[4 * line], L[4 * line + 1])) ||
          !inside(local(L[4 * line + 2], L[4 * line + 3]))))
    const ax = c[4 * s]
    const ay = c[4 * s + 1]
    const dx = c[4 * s + 2] - ax
    const dy = c[4 * s + 3] - ay
    const l = Math.hypot(dx, dy)
    const steps = Math.max(1, Math.round(l / sample))
    for (let i = 0; i < steps; i++) {
      const f = (i + 0.5) / steps
      const px = ax + f * dx
      const py = ay + f * dy
      if (passes && !inside(local(px, py))) continue
      let explained = false
      for (let k = 0; k < n && !explained; k++) explained = distToSegment(px, py, posed, k) <= tol
      if (explained) continue
      clutter += l / steps
      if (!passes) extra += l / steps
    }
  }
  const len = t.lengthMm * sc
  return {
    coverage,
    extraInk: len > 0 ? extra / len : 0,
    clutter: len > 0 ? clutter / len : 0,
    filled,
  }
}

/** The band of a measure (P5 with `SSR-0`'s clutter guard), or null under the bands. */
export function visualBand(coverage: number, extraInk: number, clutter: number): VisualBand | null {
  const score = coverage - P.extraInkWeight * extraInk
  if (score >= P.exactScore && extraInk <= P.exactExtraInk) return 'exact'
  if (score >= P.strongScore && (clutter <= P.strongClutter || coverage >= P.exactScore))
    return 'strong'
  if (score >= P.reviewScore) return 'review'
  return null
}

/** Poses from the anchor: the rarest of the template's long segments or its circle. */
function poses(t: Prepared, lw: PageLinework, data: PageData, options: VisualSearchOptions) {
  const out: VisualPose[] = []
  const tolerance = (size: number) => Math.max(P.anchorToleranceMm, P.anchorTolerance * size)
  const scaleOk = (scale: number) =>
    options.anySize
      ? scale >= P.anySizeMin && scale <= 1 / P.anySizeMin
      : Math.abs(scale - 1) <= P.sizeTolerance + 1e-9
  // Without Any size the anchor's own tolerance: near-equal primitives (P2's size tolerance is
  // the symbol's; an anchor 3 % off already fails the coverage).
  const range = (size: number): [number, number] =>
    options.anySize
      ? [size * P.anySizeMin, size / P.anySizeMin]
      : [size - tolerance(size), size + tolerance(size)]
  // With Any size not the pieces of its curves: a larger copy is flattened into more of them, so
  // they do not scale as its lines do.
  const shortest = options.anySize
    ? Math.max(P.minAnchorMm, (t.longest[0]?.length ?? 0) / 2)
    : P.minAnchorMm
  const candidates = t.longest
    .filter((s, i) => i === 0 || s.length >= shortest)
    .slice(0, P.anchorCandidates)
  let best: { k: number; length: number } | null = null
  let fewest = Infinity
  for (const s of candidates) {
    const [lo, hi] = range(s.length)
    const count = countBetween(data.lengths, lo, hi)
    if (count < fewest) {
      fewest = count
      best = s
    }
  }
  const arc = t.arcs[0]
  if (arc) {
    const [lo, hi] = range(arc.radiusMm)
    const count = countBetween(data.radii, lo, hi)
    if (count <= fewest || !best) {
      for (const a of lw.arcs) {
        if (Math.abs(a.sweep) < Math.PI / 2) continue
        if (a.radiusMm < lo || a.radiusMm > hi) continue
        const scale = options.anySize ? a.radiusMm / arc.radiusMm : 1
        for (let q = 0; q < 4; q++)
          out.push({
            x: a.center.x,
            y: a.center.y,
            rotation: (q * TAU) / 4,
            mirrored: false,
            scale,
          })
      }
      return out
    }
  }
  if (!best) return out
  const k = best.k
  const tc = t.coords
  const tAngle = Math.atan2(tc[4 * k + 3] - tc[4 * k + 1], tc[4 * k + 2] - tc[4 * k])
  const tMid = { x: (tc[4 * k] + tc[4 * k + 2]) / 2, y: (tc[4 * k + 1] + tc[4 * k + 3]) / 2 }
  const [lo, hi] = range(best.length)
  const c = lw.coords
  for (let s = 0; s < lw.segmentCount; s++) {
    if (!data.ink[s]) continue
    if (!sameWidth(t.widths[k], data.widths[s])) continue
    const dx = c[4 * s + 2] - c[4 * s]
    const dy = c[4 * s + 3] - c[4 * s + 1]
    const l = Math.hypot(dx, dy)
    if (l < lo || l > hi) continue
    const scale = options.anySize ? l / best.length : 1
    if (!scaleOk(scale)) continue
    const mid = { x: (c[4 * s] + c[4 * s + 2]) / 2, y: (c[4 * s + 1] + c[4 * s + 3]) / 2 }
    const pAngle = Math.atan2(dy, dx)
    for (const mirrored of [false, true])
      for (const flip of [0, Math.PI]) {
        const from = mirrored ? Math.PI - tAngle : tAngle
        const rotation = (((pAngle + flip - from) % TAU) + TAU) % TAU
        const lx = (mirrored ? -tMid.x : tMid.x) * scale
        const ly = tMid.y * scale
        out.push({
          x: mid.x - (lx * Math.cos(rotation) - ly * Math.sin(rotation)),
          y: mid.y - (lx * Math.sin(rotation) + ly * Math.cos(rotation)),
          rotation,
          mirrored,
          scale,
        })
      }
    if (out.length >= P.maxPoses) break
  }
  return out
}

/** The posed template's box as four corners, page mm. */
function outline(t: Prepared, pose: VisualPose): { x: number; y: number }[] {
  const cos = Math.cos(pose.rotation)
  const sin = Math.sin(pose.rotation)
  const m = pose.mirrored ? -1 : 1
  return [
    [t.box.minX, t.box.minY],
    [t.box.maxX, t.box.minY],
    [t.box.maxX, t.box.maxY],
    [t.box.minX, t.box.maxY],
  ].map(([x, y]) => {
    const px = m * x * pose.scale
    const py = y * pose.scale
    return { x: pose.x + px * cos - py * sin, y: pose.y + px * sin + py * cos }
  })
}

/** P9: a signature of the ink wholly inside a pose's box, in the template's frame. */
function signature(t: Prepared, lw: PageLinework, data: PageData, pose: VisualPose): string {
  const cos = Math.cos(pose.rotation)
  const sin = Math.sin(pose.rotation)
  const m = pose.mirrored ? -1 : 1
  const q = P.signatureMm
  const corners = outline(t, pose)
  const box = {
    minX: Math.min(...corners.map((p) => p.x)),
    minY: Math.min(...corners.map((p) => p.y)),
    maxX: Math.max(...corners.map((p) => p.x)),
    maxY: Math.max(...corners.map((p) => p.y)),
  }
  const c = lw.coords
  const key = (x: number, y: number) => {
    const dx = (x - pose.x) / pose.scale
    const dy = (y - pose.y) / pose.scale
    return `${Math.round((m * (dx * cos + dy * sin)) / q)},${Math.round((-dx * sin + dy * cos) / q)}`
  }
  const parts: string[] = []
  for (const s of data.index.query(box)) {
    if (!data.ink[s]) continue
    if (!inBox(box, c[4 * s], c[4 * s + 1]) || !inBox(box, c[4 * s + 2], c[4 * s + 3])) continue
    const a = key(c[4 * s], c[4 * s + 1])
    const b = key(c[4 * s + 2], c[4 * s + 3])
    parts.push(a < b ? `${a};${b}` : `${b};${a}`)
  }
  const text = parts.sort().join('|')
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return `${parts.length}:${(h >>> 0).toString(16)}`
}

const hitId = (documentId: string, pageIndex: number, pose: VisualPose) =>
  `${documentId}:${pageIndex}:${Math.round(pose.x)}:${Math.round(pose.y)}`

const angleOff = (a: number, b: number) => {
  const d = Math.abs((((a - b) % TAU) + TAU) % TAU)
  return Math.min(d, TAU - d)
}

/** The text symbol path: runs of the template's font and characters. */
function matchText(
  page: VisualMatchPage & { documentId: string; pageIndex: number },
  template: VisualTemplate,
  options: VisualSearchOptions,
): VisualHit[] {
  const want = template.text
  if (!want?.chars) return []
  const hits: VisualHit[] = []
  for (const r of page.text.runs) {
    if (r.text.trim() !== want.chars) continue
    if (want.font && r.fontFamily && r.fontFamily !== want.font) continue
    const rotation = (((r.angleDeg ?? 0) * Math.PI) / 180 + TAU) % TAU
    if (options.sameRotation && angleOff(rotation, 0) > P.sameRotationRad) continue
    const pose: VisualPose = {
      x: (r.boxMm.minX + r.boxMm.maxX) / 2,
      y: (r.boxMm.minY + r.boxMm.maxY) / 2,
      rotation,
      mirrored: false,
      scale: 1,
    }
    hits.push({
      id: hitId(page.documentId, page.pageIndex, pose),
      documentId: page.documentId,
      pageIndex: page.pageIndex,
      pose,
      score: 1,
      band: 'exact',
      source: 'text',
      outlineMm: [
        { x: r.boxMm.minX, y: r.boxMm.minY },
        { x: r.boxMm.maxX, y: r.boxMm.minY },
        { x: r.boxMm.maxX, y: r.boxMm.maxY },
        { x: r.boxMm.minX, y: r.boxMm.maxY },
      ],
    })
  }
  return hits
}

/** The template's hits on one page (see the file comment). */
export function matchTemplate(
  page: VisualMatchPage & { documentId: string; pageIndex: number },
  template: VisualTemplate,
  options: VisualSearchOptions,
): VisualPageResult {
  const start = performance.now()
  const result = (
    hits: VisualHit[],
    similar: VisualSimilarGroup[] = [],
    notSearched?: VisualPageResult['notSearched'],
  ): VisualPageResult => ({
    documentId: page.documentId,
    pageIndex: page.pageIndex,
    hits,
    similar,
    ...(notSearched ? { notSearched } : {}),
    ms: performance.now() - start,
  })
  if (template.kind === 'text') return result(matchText(page, template, options))
  const lw = page.linework
  if (lw.tooDense) return result([], [], 'too-dense')
  if (lw.segmentCount === 0) return result([], [], 'no-linework')
  if (template.kind !== 'vector' || template.segments.length === 0) return result([])
  const t = prepare(template)
  const data = pageData(lw)
  type Found = { pose: VisualPose; m: Measure; band: VisualBand | null; score: number }
  const found: Found[] = []
  for (const pose of poses(t, lw, data, options)) {
    if (options.sameRotation && (pose.mirrored || angleOff(pose.rotation, 0) > P.sameRotationRad))
      continue
    const m = measure(t, lw, data, pose)
    if (!m || m.coverage < P.similarCoverage) continue
    let band = visualBand(m.coverage, m.extraInk, m.clutter)
    // Fill is a property: a filled template and an outline (or the other way) are only similar.
    if (band && m.filled !== template.filled) band = null
    found.push({ pose, m, band, score: m.coverage - P.extraInkWeight * m.extraInk })
  }
  // Suppression: the best per place; banded hits before near-misses.
  const rank = (f: Found) => (f.band ? 1 : 0) * 10 + f.score
  found.sort((a, b) => rank(b) - rank(a))
  const kept: Found[] = []
  for (const f of found) {
    const near = template.radiusMm * f.pose.scale
    if (!kept.some((k) => Math.hypot(k.pose.x - f.pose.x, k.pose.y - f.pose.y) < near)) kept.push(f)
  }
  const toHit = (f: Found, band: VisualBand): VisualHit => ({
    id: hitId(page.documentId, page.pageIndex, f.pose),
    documentId: page.documentId,
    pageIndex: page.pageIndex,
    pose: f.pose,
    score: Math.max(0, Math.min(1, f.score)),
    band,
    source: f.band === 'exact' && f.m.coverage >= 0.999 && f.m.extraInk === 0 ? 'hash' : 'coverage',
    outlineMm: outline(t, f.pose),
    metrics: { coverage: f.m.coverage, extraInk: f.m.extraInk, clutter: f.m.clutter },
  })
  // Tags: each hit's mark read from the text inside it; text that does not fit the template's
  // pattern lowers the hit to Review ("Different tag"); the literal filter when set.
  const runs = page.text.runs
  const hits = filterByTagLiteral(
    markHits(
      runs,
      kept.filter((f) => f.band).map((f) => toHit(f, f.band as VisualBand)),
      template,
    ),
    options.tagLiteral,
  )
  // Near-misses (P9), signed by the ink inside their box (their own shape, touching linework or
  // not) and grouped by `SSR-3`'s `groupNearMisses`; their hits carry the Review band.
  const misses = kept.filter((f) => !f.band)
  const missHits = markHits(
    runs,
    misses.map((f) => toHit(f, 'review')),
    template,
  )
  const nearMisses: VisualNearMiss[] = misses.map((f, i) => ({
    hit: missHits[i],
    hash: signature(t, lw, data, f.pose),
    coverage: f.m.coverage,
    extraInk: null,
  }))
  const similar = groupNearMisses(nearMisses).slice(0, P.maxSimilarGroups)
  return { ...result(hits, similar), nearMisses }
}
