/**
 * Dimension strings read from a drawing (improvement plan IM-6, IL-38 `read_dimensions`): each
 * phrase that is one length ("31' - 0"") matched to its dimension line and the two witness marks
 * around it (ticks, arrows, extension lines), so it says which two points it measures. Pure: text
 * runs and linework in page millimetres in, readings in page millimetres out.
 *
 * - **Dimension line:** a straight segment parallel to the text, just under its baseline (or
 *   through the text, for a line broken around it), whose collinear pieces reach past the text.
 * - **Witness marks:** where a short segment (a tick or arrow) or an extension line touches or
 *   crosses that line, and the line's own ends; a long line crossing it counts only when no mark
 *   is found on that side. The marks nearest the text on each side are the witness points.
 * - **Masks:** a path only filled white (the box a CAD program paints behind a dimension's text,
 *   its lower side just under the baseline) is neither a dimension line nor a mark.
 * - **Check:** the paper distance between them times the scale against the stated value; without
 *   a scale, the scale most dimensions agree on (`ratioFromDimensions`).
 */
import { dot, sub, type Point2 } from '../../geometry/vec2'
import { isSolidObjectFill, type PageLinework } from '../../integrations/pdf/linework'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import type { PdfTextRun } from '../../integrations/pdf/text'
import { scalePresetsFor } from '../../units/scale'
import { median } from './drawing-frame'
import { padBox } from './frame'
import { type BareNumberUnit, parseDrawnLength } from './drawn-lengths'
import { type SegmentIndex, segmentIndex } from './segment-index'
import { phraseCentre, type TextPhrase, textPhrases } from './text-phrases'

/** How sure a reading is: checked against the scale, unchecked, or at odds with it. */
export type ReadingConfidence = 'high' | 'medium' | 'low'

/** One dimension string and what it measures. */
export interface DimensionReading {
  text: string
  /** The stated length, mm. */
  valueMm: number
  textBox: PdfBox
  /** The two witness points on the dimension line (page mm), in the text's reading direction. */
  witness: [Point2, Point2] | null
  /** The dimension line's collinear extent (page mm). */
  line: { a: Point2; b: Point2 } | null
  /** Paper distance between the witness points, mm. */
  paperMm: number | null
  /** That distance at the scale, mm; null without a scale or witness points. */
  measuredMm: number | null
  /** The scale the dimension implies: stated / paper. */
  impliedRatio: number | null
  confidence: ReadingConfidence
}

export interface ReadDimensionsInput {
  runs: readonly PdfTextRun[]
  linework: PageLinework | null
  /** Only text in this box (page mm). */
  box?: PdfBox
  /** Real mm per paper mm, when known. */
  ratio?: number | null
  /** What a bare number means (metric drawings: mm). */
  bare?: BareNumberUnit
  /** An index built already over the same linework (shared between readers). */
  index?: SegmentIndex
}

export interface DimensionsResult {
  dimensions: DimensionReading[]
  /** The scale most dimensions agree on (snapped to a standard scale within 1.5 %), or null. */
  ratioFromDimensions: number | null
}

/** Dimensions at least this long (about 3 ft) decide the scale first. */
const LONG_DIMENSION_MM = 900

/** Directions within this sine are parallel (2°). */
const PARALLEL_SIN = Math.sin((2 * Math.PI) / 180)
/** A crossing segment must turn at least this far from the line (15°). */
const CROSSING_SIN = Math.sin((15 * Math.PI) / 180)

interface Mark {
  t: number
  strong: boolean
  /** A short square crossing: the base of an arrowhead whose tip lies beyond it. */
  base?: boolean
}

/** The dimension readings of the page's text (see the module comment). */
export function readDimensions(input: ReadDimensionsInput): DimensionsResult {
  const phrases = textPhrases(input.runs, input.box ? { box: input.box } : {})
  const index =
    input.index ??
    (input.linework
      ? segmentIndex(input.linework, { box: input.box && padBox(input.box, 20) })
      : null)
  const masks = index ? masksOf(index.linework) : null
  const readings: DimensionReading[] = []
  for (const phrase of phrases) {
    const valueMm = parseDrawnLength(phrase.text, input.bare ?? null)
    if (valueMm === null || !(valueMm > 0)) continue
    readings.push(readOne(phrase, valueMm, index, masks))
  }
  // Long dimensions first (gridline and overall strings): short inch notes scatter.
  const implied = (min: number) =>
    readings.flatMap((r) =>
      r.impliedRatio && r.confidence === 'medium' && r.valueMm >= min ? [r.impliedRatio] : [],
    )
  const ratioFromDimensions = agreedRatio(implied(LONG_DIMENSION_MM)) ?? agreedRatio(implied(0))
  const ratio = input.ratio ?? ratioFromDimensions
  for (const reading of readings) {
    if (reading.paperMm === null) {
      reading.confidence = 'low'
      continue
    }
    if (!ratio) continue
    reading.measuredMm = reading.paperMm * ratio
    const error = Math.abs(reading.valueMm - reading.measuredMm) / Math.max(reading.valueMm, 1)
    reading.confidence = error < 0.02 ? 'high' : error < 0.1 ? reading.confidence : 'low'
  }
  return { dimensions: readings, ratioFromDimensions }
}

/** Per segment 1 when its path is only filled, white or not at all (see the module comment). */
function masksOf(linework: PageLinework): Uint8Array | null {
  const paths = linework.paths
  if (!paths) return null
  const out = new Uint8Array(linework.segmentCount)
  for (let p = 0; p < paths.count; p++) {
    const style = paths.styles[paths.style[p]]
    if (!style || (style.stroke && style.stroke !== 'none')) continue
    if (style.fill && isSolidObjectFill(style.fill)) continue
    for (let k = 0; k < paths.segmentCount[p]; k++) out[paths.firstSegment[p] + k] = 1
  }
  return out
}

/** One phrase matched to its dimension line and witness marks. */
function readOne(
  phrase: TextPhrase,
  valueMm: number,
  index: SegmentIndex | null,
  masks: Uint8Array | null,
): DimensionReading {
  const reading: DimensionReading = {
    text: phrase.text,
    valueMm,
    textBox: phrase.box,
    witness: null,
    line: null,
    paperMm: null,
    measuredMm: null,
    impliedRatio: null,
    confidence: 'low',
  }
  if (!index) return reading
  const { dir, up, height: h } = phrase
  const origin = phrase.start
  const tc = dot(sub(phraseCentre(phrase), origin), dir)
  const halfText = Math.max(dot(sub(phrase.end, origin), dir) / 2, h)
  const c = index.linework.coords
  const near = index.query({
    minX: phrase.box.minX - 2 * h,
    minY: phrase.box.minY - 2 * h,
    maxX: phrase.box.maxX + 2 * h,
    maxY: phrase.box.maxY + 2 * h,
  })
  // Parallel segments under (or through) the text, grouped by their offset from the baseline.
  const groups: { offset: number; segments: number[] }[] = []
  for (const i of near) {
    if (masks?.[i]) continue
    const a = { x: c[4 * i], y: c[4 * i + 1] }
    const b = { x: c[4 * i + 2], y: c[4 * i + 3] }
    const len = Math.hypot(b.x - a.x, b.y - a.y)
    if (len < 1e-6) continue
    const cross = ((b.x - a.x) * dir.y - (b.y - a.y) * dir.x) / len
    if (Math.abs(cross) > PARALLEL_SIN) continue
    const offset = (dot(sub(a, origin), up) + dot(sub(b, origin), up)) / 2
    if (offset < -1.6 * h || offset > 0.6 * h) continue
    const group = groups.find((g) => Math.abs(g.offset - offset) < 0.1 * h)
    if (group) group.segments.push(i)
    else groups.push({ offset, segments: [i] })
  }
  // The line just under the baseline first.
  groups.sort((g, k) => Math.abs(g.offset + 0.3 * h) - Math.abs(k.offset + 0.3 * h))
  let weak: (() => void) | null = null
  for (const group of groups) {
    const extent = collinearExtent(
      index,
      group.segments,
      origin,
      dir,
      up,
      group.offset,
      tc,
      h,
      halfText,
      masks,
    )
    if (!extent || extent.t0 > tc - halfText * 0.5 || extent.t1 < tc + halfText * 0.5) continue
    const marks = witnessMarks(index, origin, dir, up, group.offset, extent, h, masks)
    const before = nearest(marks, tc, -1, halfText * 0.3, 2 * h)
    const after = nearest(marks, tc, 1, halfText * 0.3, 2 * h)
    if (!before || !after) continue
    const at = (t: number): Point2 => ({
      x: origin.x + dir.x * t + up.x * group.offset,
      y: origin.y + dir.y * t + up.y * group.offset,
    })
    const take = () => {
      reading.witness = [at(before.t), at(after.t)]
      reading.line = { a: at(extent.t0), b: at(extent.t1) }
      reading.paperMm = after.t - before.t
      reading.impliedRatio = valueMm / reading.paperMm
      reading.confidence = before.strong && after.strong ? 'medium' : 'low'
    }
    if (before.strong && after.strong) {
      take()
      return reading
    }
    weak ??= take
  }
  weak?.()
  return reading
}

/**
 * The extent (along `dir` from `origin`) of the collinear pieces at `offset` reaching the text:
 * pieces touching or overlapping join, and a gap is bridged where the text sits in it.
 */
function collinearExtent(
  index: SegmentIndex,
  seeds: readonly number[],
  origin: Point2,
  dir: Point2,
  up: Point2,
  offset: number,
  tc: number,
  h: number,
  halfText: number,
  masks: Uint8Array | null,
): { t0: number; t1: number } | null {
  const c = index.linework.coords
  const tol = Math.max(0.05 * h, 0.05)
  // Pieces on the same line anywhere near: search a strip along the seeds' reach.
  let lo = Infinity
  let hi = -Infinity
  for (const i of seeds) {
    for (const k of [0, 2]) {
      const t = dot(sub({ x: c[4 * i + k], y: c[4 * i + k + 1] }, origin), dir)
      lo = Math.min(lo, t)
      hi = Math.max(hi, t)
    }
  }
  const pieces: [number, number][] = []
  const reach = Math.max(hi - lo, 60 * h)
  const ends = [lo - reach, hi + reach].map((t) => ({
    x: origin.x + dir.x * t + up.x * offset,
    y: origin.y + dir.y * t + up.y * offset,
  }))
  const strip = index.query({
    minX: Math.min(ends[0].x, ends[1].x) - tol,
    minY: Math.min(ends[0].y, ends[1].y) - tol,
    maxX: Math.max(ends[0].x, ends[1].x) + tol,
    maxY: Math.max(ends[0].y, ends[1].y) + tol,
  })
  for (const i of strip) {
    if (masks?.[i]) continue
    const a = { x: c[4 * i], y: c[4 * i + 1] }
    const b = { x: c[4 * i + 2], y: c[4 * i + 3] }
    if (Math.abs(dot(sub(a, origin), up) - offset) > tol) continue
    if (Math.abs(dot(sub(b, origin), up) - offset) > tol) continue
    const ta = dot(sub(a, origin), dir)
    const tb = dot(sub(b, origin), dir)
    pieces.push([Math.min(ta, tb), Math.max(ta, tb)])
  }
  if (pieces.length === 0) return null
  pieces.sort((p, q) => p[0] - q[0])
  // Join touching pieces into runs; the run holding the text, or the two around a gap holding it.
  const runs: [number, number][] = []
  for (const piece of pieces) {
    const last = runs.at(-1)
    if (last && piece[0] <= last[1] + tol) last[1] = Math.max(last[1], piece[1])
    else runs.push([...piece])
  }
  const holding = runs.find((run) => run[0] <= tc && run[1] >= tc)
  if (holding) return { t0: holding[0], t1: holding[1] }
  const left = runs.filter((run) => run[1] < tc).at(-1)
  const right = runs.find((run) => run[0] > tc)
  if (left && right && right[0] - left[1] < 2 * halfText + 6 * h)
    return { t0: left[0], t1: right[1] }
  return null
}

/** Where marks touch or cross the dimension line, along `dir` from `origin`. */
function witnessMarks(
  index: SegmentIndex,
  origin: Point2,
  dir: Point2,
  up: Point2,
  offset: number,
  extent: { t0: number; t1: number },
  h: number,
  masks: Uint8Array | null,
): Mark[] {
  const c = index.linework.coords
  const tol = Math.max(0.15 * h, 0.3)
  const at = (t: number): Point2 => ({
    x: origin.x + dir.x * t + up.x * offset,
    y: origin.y + dir.y * t + up.y * offset,
  })
  const p0 = at(extent.t0 - tol)
  const p1 = at(extent.t1 + tol)
  const candidates = index.query({
    minX: Math.min(p0.x, p1.x) - 3 * h,
    minY: Math.min(p0.y, p1.y) - 3 * h,
    maxX: Math.max(p0.x, p1.x) + 3 * h,
    maxY: Math.max(p0.y, p1.y) + 3 * h,
  })
  const marks: Mark[] = []
  const lines = index.linework.lines
  const seenLines = new Set<number>()
  for (const i of candidates) {
    if (masks?.[i]) continue
    // A dash of a dashed line counts as its whole joined line.
    const line = index.linework.segmentLines[i]
    if (line >= 0 && seenLines.has(line)) continue
    if (line >= 0) seenLines.add(line)
    const k = line >= 0 ? lines : c
    const j = line >= 0 ? line : i
    const a = { x: k[4 * j], y: k[4 * j + 1] }
    const b = { x: k[4 * j + 2], y: k[4 * j + 3] }
    const len = Math.hypot(b.x - a.x, b.y - a.y)
    if (len < 1e-6) continue
    const cross = ((b.x - a.x) * dir.y - (b.y - a.y) * dir.x) / len
    if (Math.abs(cross) < CROSSING_SIN) continue
    const da = dot(sub(a, origin), up) - offset
    const db = dot(sub(b, origin), up) - offset
    let t: number
    if (da * db <= 0) {
      const k = da / (da - db)
      t = dot(sub(a, origin), dir) + k * dot(sub(b, a), dir)
    } else if (Math.min(Math.abs(da), Math.abs(db)) < tol) {
      const end = Math.abs(da) < Math.abs(db) ? a : b
      t = dot(sub(end, origin), dir)
    } else continue
    if (t < extent.t0 - tol || t > extent.t1 + tol) continue
    const reach = Math.max(Math.abs(da), Math.abs(db))
    // A tick or an arrow side (short, at the line) or an extension line (one end at the line) is
    // strong; a line crossing it with both ends away from it is weak.
    const tick = len < 2.5 * h && reach < 2 * h
    const extension = Math.min(Math.abs(da), Math.abs(db)) < tol
    const square = Math.abs(cross) > Math.cos((10 * Math.PI) / 180)
    const base = tick && square && da * db < 0 && Math.abs(da + db) < 0.3 * len
    marks.push({ t, strong: tick || extension, ...(base ? { base: true } : {}) })
  }
  return marks
}

/** The mark nearest `tc` on one side (`side` -1 before, 1 after), strong marks first. */
function nearest(
  marks: readonly Mark[],
  tc: number,
  side: -1 | 1,
  clear: number,
  tipReach: number,
): Mark | null {
  let best: Mark | null = null
  for (const strong of [true, false]) {
    for (const mark of marks) {
      if (mark.strong !== strong) continue
      const d = (mark.t - tc) * side
      if (d < clear) continue
      if (!best || d < (best.t - tc) * side) best = mark
    }
    // An arrowhead's base: its tip, a strong mark just beyond it, is the witness point.
    if (best?.base) {
      const from: number = (best.t - tc) * side
      const tip: Mark | undefined = marks
        .filter((m) => m.strong && !m.base && (m.t - tc) * side > from)
        .sort((m, k) => (m.t - tc) * side - (k.t - tc) * side)[0]
      if (tip && (tip.t - tc) * side - from < tipReach) best = tip
    }
    if (best) return best
  }
  return null
}

/**
 * The scale most implied ratios agree on: the largest cluster of ratios within 1.5 % of each other
 * (the largest at most 1.015 times the smallest; the real structural set's clusters are at most
 * 1.1 % wide, and 1/8" = 1'-0" and 1:100 lie 4 % apart), when it holds at least three and twice
 * as many as any other cluster (a plan's other inch notes scatter); its median, snapped to a
 * standard scale within 1.5 %.
 */
export function agreedRatio(ratios: readonly number[]): number | null {
  const sorted = ratios.filter((r) => r > 0).sort((a, b) => a - b)
  const clusters: { from: number; count: number }[] = []
  for (let i = 0, j = 0; i < sorted.length; i++) {
    j = Math.max(j, i)
    while (j + 1 < sorted.length && sorted[j + 1] <= sorted[i] * 1.015) j++
    clusters.push({ from: i, count: j - i + 1 })
  }
  clusters.sort((a, b) => b.count - a.count)
  const best = clusters[0]
  if (!best || best.count < 3) return null
  const rival = clusters.find(
    (c) => c.from >= best.from + best.count || c.from + c.count <= best.from,
  )
  if (rival && rival.count * 2 > best.count) return null
  const centre = median(sorted.slice(best.from, best.from + best.count))
  let snapped: number | null = null
  for (const preset of [...scalePresetsFor('imperial'), ...scalePresetsFor('metric')]) {
    const off = Math.abs(preset.ratio - centre) / centre
    if (off <= 0.015 && (snapped === null || off < Math.abs(snapped - centre) / centre))
      snapped = preset.ratio
  }
  return snapped ?? centre
}
