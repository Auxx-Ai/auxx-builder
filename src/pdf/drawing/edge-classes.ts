/**
 * Edge classes of a page's linework: one class per segment, worked out once per page and shared by
 * slab region detection, Pick region and Fill area's face map through `PageEdges` (`./regions.ts`).
 * Pure, page mm.
 *
 * - **Page weights:** the annotation weight is the page's most used solid stroke width, the
 *   structure weight the lightest width at least `structureWeightFactor` times it that carries
 *   `structureLengthShare` of the solid strokes (TOWER1: 0.13 and 0.34 mm; Mission Bay 12E: 0.08 and
 *   0.21 mm). Arrow shafts and callout leaders never take strokes of the structure weight.
 * - **Small hatch patches:** short strokes side by side, parallel and evenly spaced, that the reader
 *   did not flag as hatch (a slab step's 20 diagonals): hatch, no edges.
 * - **Hatch fields** (`hatchFields`): strokes of any length, one style, parallel, side by side and
 *   evenly spaced over many lines, that the reader did not flag (a fill pattern drawn one path per
 *   stroke, interleaved with other paths): hatch. The field's boundary lines are no part of it and
 *   stay edges; a field between two wall faces leaves no strokes to pair into wall bodies.
 * - **Wall ticks** (`wallTicks`): short strokes slanted across a wall from one face to the other,
 *   repeated along it (a partition's fire rating drawn on 100 Main): hatch of the wall, so they
 *   are neither edges nor ends to extend across a room.
 * - **Label frames (S3):** a rectangle of strokes around a text phrase or a block of stacked
 *   phrases, at most `labelFrameMarginMm` (or `labelFrameMarginHeights` text heights along the
 *   text) larger on each side, with nothing else ending inside it (lines passing through are the
 *   drawing behind the label): annotation. Found before the
 *   callouts' leader walk, which never takes a frame.
 * - **Floating clusters:** solid lines joined end to end (within `joinMm`) into clusters; a cluster
 *   fitting in `symbolMaxPaperMm` that touches no wall fill, structural dashed line or match line,
 *   is not drawn mostly at the structure weight, holds no fill and, when closed (no free end),
 *   frames text that fills it as a tag's symbol does and has no crossing strokes (an X'd opening)
 *   is a symbol.
 * - **Repeated shapes (S7):** small clusters hashed by their normalized segments (moved to their
 *   middle, turned to their longest segment); a hash seen `repeatedCopies` times on the sheet is a
 *   symbol, unless a copy touches or holds a fill, or is closed without text (columns, openings).
 * - **Layers (S8):** segments on a content group whose name holds one of the annotation names.
 * - **Ignored:** segments or signatures the user ignored.
 * - **Steps:** lines of class `line` with a hatch family on one side are set to `step` by
 *   `PageEdges` after the clusters (see `PageEdges.steps`).
 * - **Doors:** a swing door's arc and leaf (`./doors.ts`), found before the clusters.
 * - **Symbol kinds:** a symbol cluster is a mark (it frames text, or is smaller than furniture at
 *   the scale), a fixture (within `PDF_ROOM_CLASSES.fixtureWallRealMm` of a wall or line: casework,
 *   plumbing) or furniture (floating in a room). On a page with doors, a closed cluster of
 *   annotation weight floating in a room, furniture-sized at the scale, is a furniture symbol too
 *   (`PageEdges.symbolKindOf`).
 */
import { PDF_REGION_SYMBOLS } from '../../config/pdf-policy'
import { type Point2, pointSegmentDistance } from '../../geometry/vec2'
import type { PdfBox } from '../../integrations/pdf'
import {
  LINEWORK_CURVE,
  LINEWORK_HATCH,
  type LineworkPathStyle,
  type PageLinework,
} from '../../integrations/pdf/linework'
import { padBox } from './frame'
import { lineCellGrid, type SegmentIndex, segmentIndex } from './segment-index'
import type { TextPhrase } from './text-phrases'

/**
 * The class of a segment (`PageEdges.classOf`). Edges are `line`, `wall`, `structuralDashed`,
 * `match` and `step` (and `dashed` where a callout touches it, or for mats); the others are not.
 */
export const EDGE_CLASS = Object.freeze({
  /** Nothing drawn that counts: white, unstroked, halftone, a curve that is no arc. */
  none: 0,
  /** A solid structural stroke. */
  line: 1,
  /** The edge of a filled shape (a wall, a column). */
  wall: 2,
  /** A dashed line (beams, zones): an edge only where a callout touches it, or for mats. */
  dashed: 3,
  /** A heavy, long, single dashed line (a floor plate drawn dashed, S12): an edge, drawn whole. */
  structuralDashed: 4,
  /** A match line (R2). */
  match: 5,
  /** A slab step: a solid line with hatch on its low side (`PageEdges.steps`). */
  step: 6,
  /** Annotation: arrow shafts, leaders, dimension lines and their marks, gridlines, label frames, annotation layers. */
  annotation: 7,
  /** A symbol: a floating cluster or a repeated shape. */
  symbol: 8,
  /** Hatch: flagged by the reader or a small patch. */
  hatch: 9,
  /** Ignored by the user. */
  ignored: 10,
  /**
   * A swing door's arc and leaf (`./doors.ts`): no edge; the door's jamb line is drawn as one
   * instead (`PageEdges.doors`).
   */
  door: 11,
})

export type EdgeClassName = keyof typeof EDGE_CLASS
export type EdgeClassCode = (typeof EDGE_CLASS)[EdgeClassName]

/** The names of the class codes, by code. */
export const EDGE_CLASS_NAMES: readonly EdgeClassName[] = (
  Object.entries(EDGE_CLASS) as [EdgeClassName, number][]
)
  .sort((a, b) => a[1] - b[1])
  .map(([name]) => name)

/** Segments or similar segments the user said are not edges (`SYM-4` supplies them). */
export interface EdgeIgnores {
  /** Segment indices of this page's linework. */
  segments?: ReadonlySet<number> | readonly number[]
  /** Signatures (`PageEdges.signatureOf`): a small cluster's shape hash, or a long line's style. */
  signatures?: ReadonlySet<string> | readonly string[]
}

/** A label frame around a phrase or a block of phrases (S3). */
export interface LabelFrame {
  /** The frame's rectangle, page mm. */
  box: PdfBox
  /** The text it frames. */
  textBox: PdfBox
  segments: number[]
}

/** What is read of a page before the callouts and the edges (`preparePage`). */
export interface PagePrep {
  /** Per segment its stroke width, page mm (0 when unknown or only filled). */
  widths: Float32Array
  /** Per segment its path's style, or null. */
  styles: (LineworkPathStyle | null)[]
  /** The page's annotation weight, mm, or null without styles. */
  annotationMm: number | null
  /** The page's structure weight, mm, or null when no width stands out. */
  structureMm: number | null
  /** Small hatch patches the reader did not flag. */
  hatch: Set<number>
  frames: LabelFrame[]
}

const P = PDF_REGION_SYMBOLS
const holds = (box: PdfBox, p: Point2, slack = 0) =>
  p.x >= box.minX - slack &&
  p.x <= box.maxX + slack &&
  p.y >= box.minY - slack &&
  p.y <= box.maxY + slack
const span = (box: PdfBox) => Math.max(box.maxX - box.minX, box.maxY - box.minY)

/** Each segment's path style. */
export function segmentStyles(linework: PageLinework): (LineworkPathStyle | null)[] {
  const out: (LineworkPathStyle | null)[] = new Array(linework.segmentCount).fill(null)
  const paths = linework.paths
  if (!paths) return out
  for (let p = 0; p < paths.count; p++) {
    const style = paths.styles[paths.style[p]] ?? null
    for (let k = 0; k < paths.segmentCount[p]; k++) out[paths.firstSegment[p] + k] = style
  }
  return out
}

const stroked = (style: LineworkPathStyle | null) =>
  !!style?.stroke && style.stroke !== 'none' && style.widthMm > 0
const filledStyle = (style: LineworkPathStyle | null) =>
  !!style?.fill && style.fill !== 'none' && !/^#f[0-9a-f]f[0-9a-f]f[0-9a-f]$/i.test(style.fill)

/** The page's annotation and structure weights (see the file comment). */
export function pageWeights(
  linework: PageLinework,
  styles: readonly (LineworkPathStyle | null)[],
): { annotationMm: number | null; structureMm: number | null } {
  const counts = new Map<number, number>()
  let total = 0
  for (let s = 0; s < linework.segmentCount; s++) {
    const style = styles[s]
    if (!stroked(style) || style!.dashed || filledStyle(style)) continue
    if (linework.segmentFlags[s] & (LINEWORK_HATCH | LINEWORK_CURVE)) continue
    const w = strokeWeightMm(style!.widthMm)
    counts.set(w, (counts.get(w) ?? 0) + 1)
    total++
  }
  if (!total) return { annotationMm: null, structureMm: null }
  let annotation = -1
  for (const [w, n] of counts) if (annotation < 0 || n > counts.get(annotation)!) annotation = w
  let structure: number | null = null
  for (const [w, n] of counts)
    if (
      w >= P.structureWeightFactor * annotation &&
      n >= P.structureLengthShare * total &&
      (structure === null || w < structure)
    )
      structure = w
  return { annotationMm: annotation, structureMm: structure }
}

/** The page read before its callouts and edges: weights, fills, hatch patches, label frames. */
export function preparePage(
  linework: PageLinework,
  index: SegmentIndex,
  phrases: readonly TextPhrase[],
): PagePrep {
  const styles = segmentStyles(linework)
  const widths = new Float32Array(linework.segmentCount)
  styles.forEach((style, s) => {
    if (stroked(style)) widths[s] = style!.widthMm
  })
  const { annotationMm, structureMm } = pageWeights(linework, styles)
  // Edges of filled shapes are never hatch.
  const filled = new Uint8Array(linework.segmentCount)
  styles.forEach((style, s) => {
    if (filledStyle(style)) filled[s] = 1
  })
  const hatch = smallHatch(linework, index, widths, structureMm, filled)
  for (const s of hatchFields(linework, styles, widths, structureMm, filled)) hatch.add(s)
  for (const s of wallTicks(linework, index, styles)) hatch.add(s)
  const frames = labelFrames(linework, index, phrases, hatch)
  return { widths, styles, annotationMm, structureMm, hatch, frames }
}

/**
 * A stroke width as the page's weights are counted: rounded to 0.01 mm. The nudge of 1e-4 (a
 * millionth of a millimetre) makes a float32 width round as its double does: Mission Bay 12E's
 * 0.635 mm (1/40 in) pen counts as 0.64 in `pageWeights`, but `PagePrep.widths` holds it as float32
 * 0.63499999, which without the nudge rounds to 0.63, below the weight.
 */
export const strokeWeightMm = (widthMm: number): number => Math.round(widthMm * 100 + 1e-4) / 100

/** Whether a width is at least the structure weight, compared as the weight was rounded. */
const atStructure = (widthMm: number, structureMm: number | null): boolean =>
  structureMm !== null && widthMm > 0 && strokeWeightMm(widthMm) >= structureMm

/**
 * Whether a segment is drawn at the page's structure weight (or heavier), its width rounded as
 * `pageWeights` rounds it (`strokeWeightMm`). Comparing the unrounded float32 width with the weight
 * less 0.005 mm missed every segment of a pen that rounds up (Mission Bay 12E p19: 2,502 at
 * 0.635 mm on a 0.64 mm weight). Snapping's structure class uses it too (`./snap-classes.ts`).
 */
export const heavy = (prep: Pick<PagePrep, 'widths' | 'structureMm'>, s: number): boolean =>
  atStructure(prep.widths[s], prep.structureMm)

// ── Small hatch patches ──────────────────────────────────────────────────────────────────────

/** Short parallel strokes side by side, evenly spaced (see the file comment). */
export function smallHatch(
  linework: PageLinework,
  index: SegmentIndex,
  widths: Float32Array,
  structureMm: number | null,
  filled: Uint8Array,
): Set<number> {
  const c = linework.coords
  const n = linework.segmentCount
  const ok = (s: number) => {
    if (linework.segmentFlags[s] & (LINEWORK_HATCH | LINEWORK_CURVE)) return false
    if (filled[s]) return false
    if (atStructure(widths[s], structureMm)) return false
    const length = Math.hypot(c[4 * s + 2] - c[4 * s], c[4 * s + 3] - c[4 * s + 1])
    return length >= 0.5 && length <= P.hatchMaxLengthMm
  }
  const parent = new Int32Array(n).map((_, i) => i)
  const root = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  const cosParallel = Math.cos((P.hatchParallelDeg * Math.PI) / 180)
  const okSegment = new Uint8Array(n)
  for (let s = 0; s < n; s++) if (ok(s)) okSegment[s] = 1
  // The neighbours to try in an index of their own (the page's holds every stroke): those of the
  // page's index that pass.
  let near = index
  if (index.has) {
    const only = new Uint8Array(n)
    for (let s = 0; s < n; s++) if (okSegment[s] && index.has(s)) only[s] = 1
    near = segmentIndex(linework, { curves: true, hatch: true, only, cellMm: 2 })
  }
  // The neighbours of a stroke depend only on its geometry, so copies of one stroke (TOWER2's
  // logistics plans stack up to nine copies of their linework) ask the index once: sorted, the
  // first copy joins every neighbour after it and each later copy the first neighbour after it,
  // which the first copy already joined to the rest: the groups of joining per copy.
  // Copies by an open-addressing table on the coordinates, not a string per stroke.
  const firstCopy = exactRepresentatives(
    n,
    (s) => okSegment[s] === 1,
    (s) => mix(mix(mix(mix(0, c[4 * s]), c[4 * s + 1]), c[4 * s + 2]), c[4 * s + 3]),
    (s, t) =>
      c[4 * s] === c[4 * t] &&
      c[4 * s + 1] === c[4 * t + 1] &&
      c[4 * s + 2] === c[4 * t + 2] &&
      c[4 * s + 3] === c[4 * t + 3],
  )
  const neighbours: (number[] | undefined)[] = new Array(n)
  const candidates: number[] = []
  for (let s = 0; s < n; s++) {
    if (!okSegment[s]) continue
    candidates.push(s)
    const ax = c[4 * s]
    const ay = c[4 * s + 1]
    const bx = c[4 * s + 2]
    const by = c[4 * s + 3]
    const first = firstCopy[s]
    let list = neighbours[first]
    if (list) {
      let lo = 0
      let hi = list.length
      while (lo < hi) {
        const mid = (lo + hi) >> 1
        if (list[mid] <= s) lo = mid + 1
        else hi = mid
      }
      if (lo < list.length) parent[root(list[lo])] = root(s)
      continue
    }
    list = []
    const length = Math.hypot(bx - ax, by - ay)
    const u = { x: (bx - ax) / length, y: (by - ay) / length }
    const box = padBox(
      {
        minX: Math.min(ax, bx),
        minY: Math.min(ay, by),
        maxX: Math.max(ax, bx),
        maxY: Math.max(ay, by),
      },
      P.hatchMaxSpacingMm,
    )
    for (const t of near.query(box)) {
      if (!okSegment[t]) continue
      const tx = c[4 * t + 2] - c[4 * t]
      const ty = c[4 * t + 3] - c[4 * t + 1]
      const tl = Math.hypot(tx, ty)
      if (Math.abs((tx * u.x + ty * u.y) / tl) < cosParallel) continue
      if (tl < 0.6 * length || tl > length / 0.6) continue
      // Offset across and overlap along.
      const mx = (c[4 * t] + c[4 * t + 2]) / 2 - ax
      const my = (c[4 * t + 1] + c[4 * t + 3]) / 2 - ay
      const across = Math.abs(mx * u.y - my * u.x)
      if (across < 0.15 || across > P.hatchMaxSpacingMm) continue
      const along = mx * u.x + my * u.y
      if (along < -0.25 * length || along > 1.25 * length) continue
      list.push(t)
      if (t > s) parent[root(t)] = root(s)
    }
    list.sort((p, q) => p - q)
    neighbours[first] = list
  }
  const groups = new Map<number, number[]>()
  for (const s of candidates) {
    const r = root(s)
    const list = groups.get(r)
    if (list) list.push(s)
    else groups.set(r, [s])
  }
  const out = new Set<number>()
  for (const list of groups.values()) {
    if (list.length < P.hatchMinCount) continue
    // Evenly spaced: the offsets across the first stroke's direction.
    const s = list[0]
    const ax = c[4 * s]
    const ay = c[4 * s + 1]
    const l = Math.hypot(c[4 * s + 2] - ax, c[4 * s + 3] - ay)
    const u = { x: (c[4 * s + 2] - ax) / l, y: (c[4 * s + 3] - ay) / l }
    const offsets = list
      .map((t) => {
        const mx = (c[4 * t] + c[4 * t + 2]) / 2 - ax
        const my = (c[4 * t + 1] + c[4 * t + 3]) / 2 - ay
        return mx * u.y - my * u.x
      })
      .sort((a, b) => a - b)
    const gaps: number[] = []
    for (let i = 1; i < offsets.length; i++) gaps.push(offsets[i] - offsets[i - 1])
    const sorted = [...gaps].sort((a, b) => a - b)
    const median = sorted[Math.floor(sorted.length / 2)]
    if (median < 0.15) continue
    const even = gaps.filter((g) => Math.abs(g - median) <= 0.35 * median).length
    if (even < 0.7 * gaps.length) continue
    for (const t of list) out.add(t)
  }
  return out
}

/**
 * Hatch fields of any size (see the file comment): strokes of one style, parallel, side by side and
 * evenly spaced over at least `hatchFieldMinLines` lines, whatever their length (a fill pattern
 * clipped to a ceiling soffit or a concrete wall). Sorted by direction and offset, so linear in the
 * strokes but for the neighbours within a spacing.
 */
export function hatchFields(
  linework: PageLinework,
  styles: readonly (LineworkPathStyle | null)[],
  widths: Float32Array,
  structureMm: number | null,
  filled: Uint8Array,
): Set<number> {
  const c = linework.coords
  const n = linework.segmentCount
  const out = new Set<number>()
  interface Candidate {
    s: number
    key: string
    deg: number
  }
  const candidates: Candidate[] = []
  for (let s = 0; s < n; s++) {
    // Strokes the reader flagged join the fields (a stroke it missed beside them), never leave them.
    if (linework.segmentFlags[s] & LINEWORK_CURVE || filled[s]) continue
    const style = styles[s]
    if (!stroked(style) || style!.dashed) continue
    if (atStructure(widths[s], structureMm)) continue
    const dx = c[4 * s + 2] - c[4 * s]
    const dy = c[4 * s + 3] - c[4 * s + 1]
    if (Math.hypot(dx, dy) < 1) continue
    const deg = ((((Math.atan2(dy, dx) * 180) / Math.PI) % 180) + 180) % 180
    candidates.push({ s, key: `${strokeWeightMm(widths[s])}|${style!.stroke}`, deg })
  }
  // Buckets of one style and half a degree; each bucket is read with the next, so a field across a
  // bucket's edge is whole in one of the two reads (pairs differ by `hatchFieldParallelDeg` at most).
  const buckets = new Map<string, Candidate[]>()
  for (const item of candidates) {
    const key = `${item.key}|${Math.floor(item.deg * 2) % 360}`
    const list = buckets.get(key)
    if (list) list.push(item)
    else buckets.set(key, [item])
  }
  for (const [key, list] of buckets) {
    const at = key.lastIndexOf('|')
    const next = buckets.get(`${key.slice(0, at)}|${(Number(key.slice(at + 1)) + 1) % 360}`) ?? []
    if (list.length + next.length >= P.hatchFieldMinLines) fieldsOfRun([...list, ...next])
  }
  return out

  function fieldsOfRun(run: Candidate[]) {
    // The bucket pair's direction (one wraps past 180°: 179.8° and 0.1° are 0.3° apart).
    const first = run[0].deg
    const unwrap = (d: number) => (d - first > 90 ? d - 180 : first - d > 90 ? d + 180 : d)
    const deg = (run.reduce((sum, item) => sum + unwrap(item.deg), 0) / run.length + 180) % 180
    const axis = Math.min(deg % 90, 90 - (deg % 90)) <= 1
    const maxSpacing = axis ? P.hatchFieldAxisMaxSpacingMm : P.hatchFieldMaxSpacingMm
    const minLines = axis ? P.hatchFieldAxisMinLines : P.hatchFieldMinLines
    const rad = (deg * Math.PI) / 180
    const u = { x: Math.cos(rad), y: Math.sin(rad) }
    const items = run.map(({ s, deg: d }) => {
      const t0 = c[4 * s] * u.x + c[4 * s + 1] * u.y
      const t1 = c[4 * s + 2] * u.x + c[4 * s + 3] * u.y
      const o0 = c[4 * s + 1] * u.x - c[4 * s] * u.y
      const o1 = c[4 * s + 3] * u.x - c[4 * s + 2] * u.y
      return { s, d: unwrap(d), o: (o0 + o1) / 2, t0: Math.min(t0, t1), t1: Math.max(t0, t1) }
    })
    items.sort((a, b) => a.o - b.o)
    const parent = items.map((_, i) => i)
    const root = (i: number): number => {
      while (parent[i] !== i) {
        parent[i] = parent[parent[i]]
        i = parent[i]
      }
      return i
    }
    for (let i = 0; i < items.length; i++) {
      const a = items[i]
      for (let k = i + 1; k < items.length; k++) {
        const b = items[k]
        const across = b.o - a.o
        if (across > maxSpacing) break
        if (Math.abs(a.d - b.d) > P.hatchFieldParallelDeg) continue
        const overlap = Math.min(a.t1, b.t1) - Math.max(a.t0, b.t0)
        // Side by side, or pieces of one hatch line broken by what it passes.
        if (across >= 0.25 ? overlap > 0 : across <= 0.05 && overlap > -maxSpacing)
          parent[root(k)] = root(i)
      }
    }
    const groups = new Map<number, typeof items>()
    items.forEach((item, i) => {
      const r = root(i)
      const list = groups.get(r)
      if (list) list.push(item)
      else groups.set(r, [item])
    })
    for (const list of groups.values()) {
      if (list.length < minLines) continue
      // Separate lines: offsets more than 0.05 apart (the list is sorted by offset).
      const lines: number[] = []
      for (const item of list)
        if (!lines.length || item.o - lines[lines.length - 1] > 0.05) lines.push(item.o)
      if (lines.length < minLines) continue
      const gaps: number[] = []
      for (let i = 1; i < lines.length; i++) gaps.push(lines[i] - lines[i - 1])
      const median = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)]
      if (median < 0.25) continue
      const spread = P.hatchFieldSpacingSpread * median
      const single = gaps.filter((g) => Math.abs(g - median) <= spread).length
      const missing = gaps.filter((g) => Math.abs(g - 2 * median) <= spread).length
      if (single < 0.75 * gaps.length || single + missing < 0.9 * gaps.length) continue
      for (const item of list)
        if (!(linework.segmentFlags[item.s] & LINEWORK_HATCH)) out.add(item.s)
    }
  }
}

/**
 * Wall ticks (see the file comment): short strokes slanted across a wall, each end on one of its two
 * parallel faces, `wallTickMinCount` or more of one direction on a face (a partition's rating
 * pattern, often drawn as a dense bundle of thin strokes). A wall's slanted end, or an X'd opening's
 * diagonals, are one of a direction and stay.
 */
export function wallTicks(
  linework: PageLinework,
  index: SegmentIndex,
  styles: readonly (LineworkPathStyle | null)[],
): Set<number> {
  const c = linework.coords
  const n = linework.segmentCount
  const out = new Set<number>()
  const touch = P.wallTickTouchMm
  const sinMin = Math.sin((P.wallTickMinDeg * Math.PI) / 180)
  const sinMax = Math.sin((P.wallTickMaxDeg * Math.PI) / 180)
  const cosParallel = Math.cos((P.hatchParallelDeg * Math.PI) / 180)
  const length = (s: number) => Math.hypot(c[4 * s + 2] - c[4 * s], c[4 * s + 3] - c[4 * s + 1])
  // The faces to try in an index of their own, on the page index's grid so it answers in the same
  // order: the straight segments no tick is too long for (a brick field's unit edges are in the
  // page's cells by the hundred and none is a face).
  let faces = index
  if (index.has && index.grid) {
    const only = new Uint8Array(n)
    const shortest = P.wallTickFaceFactor * P.wallTickMinMm
    for (let s = 0; s < n; s++)
      if (index.has(s) && !(linework.segmentFlags[s] & LINEWORK_CURVE) && length(s) >= shortest)
        only[s] = 1
    faces = segmentIndex(linework, { curves: true, hatch: true, only, grid: index.grid })
  }
  /** The long lines `p` lies on, slanted to `u` by the ticks' angles. */
  const facesAt = (p: Point2, u: Point2, l: number, self: number): number[] => {
    const found: number[] = []
    for (const t of faces.query(padBox({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }, touch))) {
      if (t === self || linework.segmentFlags[t] & LINEWORK_CURVE) continue
      const tl = length(t)
      if (tl < P.wallTickFaceFactor * l) continue
      const v = { x: (c[4 * t + 2] - c[4 * t]) / tl, y: (c[4 * t + 3] - c[4 * t + 1]) / tl }
      const sin = Math.abs(u.x * v.y - u.y * v.x)
      if (sin < sinMin || sin > sinMax) continue
      const qx = p.x - c[4 * t]
      const qy = p.y - c[4 * t + 1]
      const along = qx * v.x + qy * v.y
      if (along < -touch || along > tl + touch) continue
      if (Math.abs(qx * v.y - qy * v.x) <= touch) found.push(t)
    }
    return found
  }
  // Per face and tick direction (whole degrees), the ticks on it.
  const byFace = new Map<string, number[]>()
  for (let s = 0; s < n; s++) {
    if (linework.segmentFlags[s] & (LINEWORK_HATCH | LINEWORK_CURVE)) continue
    if (!stroked(styles[s])) continue
    const l = length(s)
    if (l < P.wallTickMinMm || l > P.wallTickMaxMm) continue
    const a = { x: c[4 * s], y: c[4 * s + 1] }
    const b = { x: c[4 * s + 2], y: c[4 * s + 3] }
    const u = { x: (b.x - a.x) / l, y: (b.y - a.y) / l }
    const atA = facesAt(a, u, l, s)
    if (!atA.length) continue
    const atB = facesAt(b, u, l, s)
    // Two faces, parallel and apart (not one line both ends touch).
    let face = -1
    for (const f of atA) {
      const fl = length(f)
      const fu = { x: (c[4 * f + 2] - c[4 * f]) / fl, y: (c[4 * f + 3] - c[4 * f + 1]) / fl }
      for (const g of atB) {
        if (g === f) continue
        const gl = length(g)
        const cos = ((c[4 * g + 2] - c[4 * g]) * fu.x + (c[4 * g + 3] - c[4 * g + 1]) * fu.y) / gl
        if (Math.abs(cos) < cosParallel) continue
        const apart = Math.abs((c[4 * g] - c[4 * f]) * fu.y - (c[4 * g + 1] - c[4 * f + 1]) * fu.x)
        if (apart < 0.3) continue
        face = Math.min(f, g)
        break
      }
      if (face >= 0) break
    }
    if (face < 0) continue
    const deg = Math.round(((((Math.atan2(u.y, u.x) * 180) / Math.PI) % 180) + 180) % 180) % 180
    const key = `${face}|${deg}`
    const list = byFace.get(key)
    if (list) list.push(s)
    else byFace.set(key, [s])
  }
  for (const list of byFace.values())
    if (list.length >= P.wallTickMinCount) for (const s of list) out.add(s)
  return out
}

// ── Label frames ─────────────────────────────────────────────────────────────────────────────

/** Phrases stacked into blocks (lines of one label), and each phrase alone. */
function textBlocks(
  phrases: readonly TextPhrase[],
): { box: PdfBox; height: number; along: 'x' | 'y' }[] {
  const n = phrases.length
  const parent = phrases.map((_, i) => i)
  const root = (i: number): number => (parent[i] === i ? i : (parent[i] = root(parent[i])))
  for (let i = 0; i < n; i++)
    for (let k = i + 1; k < n; k++) {
      const a = phrases[i]
      const b = phrases[k]
      if (Math.abs(a.angleDeg - b.angleDeg) > 3) continue
      const h = 0.7 * Math.min(a.height, b.height)
      const ga = padBox(a.box, h)
      if (
        ga.maxX < b.box.minX ||
        b.box.maxX < ga.minX ||
        ga.maxY < b.box.minY ||
        b.box.maxY < ga.minY
      )
        continue
      parent[root(k)] = root(i)
    }
  const alongOf = (p: TextPhrase): 'x' | 'y' => (Math.abs(p.dir.x) >= Math.abs(p.dir.y) ? 'x' : 'y')
  const out = phrases.map((p) => ({ box: p.box, height: p.height, along: alongOf(p) }))
  const groups = new Map<number, number[]>()
  phrases.forEach((_, i) => {
    const r = root(i)
    const list = groups.get(r)
    if (list) list.push(i)
    else groups.set(r, [i])
  })
  for (const list of groups.values()) {
    if (list.length < 2 || list.length > 4) continue
    const boxes = list.map((i) => phrases[i].box)
    out.push({
      box: {
        minX: Math.min(...boxes.map((b) => b.minX)),
        minY: Math.min(...boxes.map((b) => b.minY)),
        maxX: Math.max(...boxes.map((b) => b.maxX)),
        maxY: Math.max(...boxes.map((b) => b.maxY)),
      },
      height: Math.min(...list.map((i) => phrases[i].height)),
      along: alongOf(phrases[list[0]]),
    })
  }
  return out
}

/** Whether the segment a→b meets the box (inside it or crossing it). */
export function segmentMeetsBox(a: Point2, b: Point2, box: PdfBox): boolean {
  let t0 = 0
  let t1 = 1
  const dx = b.x - a.x
  const dy = b.y - a.y
  for (const [p, q] of [
    [-dx, a.x - box.minX],
    [dx, box.maxX - a.x],
    [-dy, a.y - box.minY],
    [dy, box.maxY - a.y],
  ] as const) {
    if (Math.abs(p) < 1e-12) {
      if (q < 0) return false
      continue
    }
    const r = q / p
    if (p < 0) t0 = Math.max(t0, r)
    else t1 = Math.min(t1, r)
    if (t0 > t1) return false
  }
  return true
}

/** The label frames of a page (see the file comment); axis-aligned frames only. */
export function labelFrames(
  linework: PageLinework,
  index: SegmentIndex,
  phrases: readonly TextPhrase[],
  hatch: ReadonlySet<number>,
): LabelFrame[] {
  const c = linework.coords
  const out: LabelFrame[] = []
  const taken = new Set<number>()
  const seg = (s: number) => ({
    a: { x: c[4 * s], y: c[4 * s + 1] },
    b: { x: c[4 * s + 2], y: c[4 * s + 3] },
  })
  for (const block of textBlocks(phrases)) {
    const text = block.box
    const margin = P.labelFrameMarginMm
    const alongMargin = Math.max(margin, P.labelFrameMarginHeights * block.height)
    const mx = block.along === 'x' ? alongMargin : margin
    const my = block.along === 'y' ? alongMargin : margin
    const outer = {
      minX: text.minX - mx - 0.05,
      minY: text.minY - my - 0.05,
      maxX: text.maxX + mx + 0.05,
      maxY: text.maxY + my + 0.05,
    }
    const inner = padBox(text, -0.05)
    // Sides: straight strokes inside the outer box, outside the text, along an axis.
    const sides: { x: number[]; y: number[] } = { x: [], y: [] }
    const near = index.query(outer).filter((s) => {
      if (linework.segmentFlags[s] & (LINEWORK_HATCH | LINEWORK_CURVE) || hatch.has(s)) return false
      const { a, b } = seg(s)
      if (!holds(outer, a) || !holds(outer, b)) return false
      if (segmentMeetsBox(a, b, inner)) return false
      return true
    })
    for (const s of near) {
      const { a, b } = seg(s)
      if (Math.abs(a.x - b.x) < 0.05 && Math.abs(a.y - b.y) > 0.3) sides.x.push(s)
      else if (Math.abs(a.y - b.y) < 0.05 && Math.abs(a.x - b.x) > 0.3) sides.y.push(s)
    }
    // Per side, the stroke offset nearest the text covering it.
    const pick = (list: number[], axis: 'x' | 'y', side: -1 | 1): number | null => {
      const lo = axis === 'x' ? text.minY : text.minX
      const hi = axis === 'x' ? text.maxY : text.maxX
      const edge =
        axis === 'x' ? (side < 0 ? text.minX : text.maxX) : side < 0 ? text.minY : text.maxY
      const offsets = new Map<number, [number, number][]>()
      for (const s of list) {
        const { a, b } = seg(s)
        const at = axis === 'x' ? a.x : a.y
        if ((at - edge) * side < 0) continue
        const key = Math.round(at * 20) / 20
        const range: [number, number] =
          axis === 'x'
            ? [Math.min(a.y, b.y), Math.max(a.y, b.y)]
            : [Math.min(a.x, b.x), Math.max(a.x, b.x)]
        const known = offsets.get(key)
        if (known) known.push(range)
        else offsets.set(key, [range])
      }
      let best: number | null = null
      for (const [at, ranges] of offsets) {
        ranges.sort((p, q) => p[0] - q[0])
        let covered = 0
        let reach = lo
        for (const [r0, r1] of ranges) {
          const from = Math.max(reach, r0)
          const to = Math.min(hi, r1)
          if (to > from) covered += to - from
          reach = Math.max(reach, r1)
        }
        if (covered < 0.9 * (hi - lo)) continue
        if (best === null || Math.abs(at - edge) < Math.abs(best - edge)) best = at
      }
      return best
    }
    const left = pick(sides.x, 'x', -1)
    const right = pick(sides.x, 'x', 1)
    const bottom = pick(sides.y, 'y', -1)
    const top = pick(sides.y, 'y', 1)
    if (left === null || right === null || bottom === null || top === null) continue
    const box = { minX: left, minY: bottom, maxX: right, maxY: top }
    // Its sides, and nothing else inside it.
    const on = (s: number) => {
      const { a, b } = seg(s)
      const onX = (x: number) => Math.abs(a.x - x) < 0.06 && Math.abs(b.x - x) < 0.06
      const onY = (y: number) => Math.abs(a.y - y) < 0.06 && Math.abs(b.y - y) < 0.06
      return onX(left) || onX(right) || onY(bottom) || onY(top)
    }
    const within = padBox(box, -0.12)
    const segments: number[] = []
    let clean = true
    for (const s of index.query(padBox(box, 0.1))) {
      const { a, b } = seg(s)
      if (on(s) && holds(box, a, 0.15) && holds(box, b, 0.15)) {
        segments.push(s)
        continue
      }
      // Something drawn inside it (an end inside); a line passing through (a beam behind the
      // label, its dashes joined) is the drawing, not the label's.
      const l = linework.segmentLines[s]
      const ends =
        l >= 0
          ? [
              { x: linework.lines[4 * l], y: linework.lines[4 * l + 1] },
              { x: linework.lines[4 * l + 2], y: linework.lines[4 * l + 3] },
            ]
          : [a, b]
      if (holds(within, ends[0]) || holds(within, ends[1])) {
        clean = false
        break
      }
    }
    if (!clean || segments.length < 4 || segments.some((s) => taken.has(s))) continue
    for (const s of segments) taken.add(s)
    out.push({ box, textBox: text, segments })
  }
  return out
}

// ── Clusters ─────────────────────────────────────────────────────────────────────────────────

/** A cluster of joined solid lines (see the file comment). */
export interface EdgeCluster {
  segments: number[]
  box: PdfBox
  /** It touches a wall fill, a structural dashed line, a match line or a step. */
  touches: boolean
  /** It touches a wall fill. */
  touchesFill: boolean
  /** Ends no other line touches. */
  freeEnds: number
  /** Its shape hash (small clusters only). */
  hash: string | null
  /** What a symbol cluster is; null when it is no symbol. */
  symbol: SymbolKind | null
}

/** A symbol cluster's kind: a mark (tags, step marks), a fixture or casework, furniture. */
export type SymbolKind = 'mark' | 'fixture' | 'furniture'

const mixFloat = new Float64Array(1)
const mixWords = new Uint32Array(mixFloat.buffer)
/** A hash `h` with the number `x` mixed in (0 and -0 alike). */
function mix(h: number, x: number): number {
  mixFloat[0] = x === 0 ? 0 : x
  h = Math.imul(h ^ mixWords[0], 0x9e3779b1)
  h = Math.imul(h ^ mixWords[1], 0x85ebca6b)
  return h ^ (h >>> 15)
}

/**
 * Per item `0..count-1` taken, the first item equal to it (`same`, with `hash` equal for equal
 * items), else -1: an open-addressing table, linear in the items.
 */
function exactRepresentatives(
  count: number,
  take: (i: number) => boolean,
  hash: (i: number) => number,
  same: (i: number, j: number) => boolean,
): Int32Array {
  const out = new Int32Array(count).fill(-1)
  let size = 1
  while (size < 2 * count) size *= 2
  const table = new Int32Array(size).fill(-1)
  for (let i = 0; i < count; i++) {
    if (!take(i)) continue
    let h = hash(i) & (size - 1)
    for (;;) {
      const j = table[h]
      if (j < 0) {
        table[h] = i
        out[i] = i
        break
      }
      if (same(i, j)) {
        out[i] = j
        break
      }
      h = (h + 1) & (size - 1)
    }
  }
  return out
}

/**
 * The clusters of the segments of class `line` (curves of arcs included), joined where an end
 * lies within `joinMm` of another line; contact with the `contact` classes noted.
 */
export function edgeClusters(
  linework: PageLinework,
  index: SegmentIndex,
  classes: Uint8Array,
  joinMm: number,
): { clusters: EdgeCluster[]; clusterOf: Int32Array } {
  const c = linework.coords
  const n = linework.segmentCount
  const parent = new Int32Array(n).map((_, i) => i)
  const root = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]
      i = parent[i]
    }
    return i
  }
  const isLine = (s: number) => classes[s] === EDGE_CLASS.line
  const isContact = (s: number) =>
    classes[s] === EDGE_CLASS.wall ||
    classes[s] === EDGE_CLASS.structuralDashed ||
    classes[s] === EDGE_CLASS.match ||
    classes[s] === EDGE_CLASS.step
  const touched = new Uint8Array(n)
  const fill = new Uint8Array(n)
  const freeEnds = new Int32Array(n)
  // A page that stacks copies of its linework (TOWER2's logistics plans: 218k segments, 54k
  // distinct, 48k distinct ends, up to 12,885 segments within `joinMm` of one end) made asking the
  // index once per end quadratic in the copies. So the ends are grouped by their exact position and
  // each position is asked once, and copies (the same ends in the same order and the same class,
  // both in the index) are asked as one, in a grid of their own: what an end gets from its
  // neighbours depends only on its position, its own segment and the neighbours' ends and classes,
  // and every effect (a union, a flag, a count) is order-free, so the clusters are those of asking
  // per end and per segment.
  const lineOrContact = (s: number) => isLine(s) || isContact(s)
  const copies = new Int32Array(n).fill(1)
  const repOf = new Int32Array(n).fill(-1)
  let grid: { near(box: PdfBox): number[] } | null = null
  if (index.has) {
    const has = index.has
    const rep = exactRepresentatives(
      n,
      (s) => lineOrContact(s) && has(s),
      (s) => mix(mix(mix(mix(classes[s], c[4 * s]), c[4 * s + 1]), c[4 * s + 2]), c[4 * s + 3]),
      (s, t) =>
        classes[s] === classes[t] &&
        c[4 * s] === c[4 * t] &&
        c[4 * s + 1] === c[4 * t + 1] &&
        c[4 * s + 2] === c[4 * t + 2] &&
        c[4 * s + 3] === c[4 * t + 3],
    )
    const reps: number[] = []
    for (let s = 0; s < n; s++) {
      const r = rep[s]
      if (r < 0) continue
      repOf[s] = r
      if (r === s) {
        reps.push(s)
        continue
      }
      copies[r]++
      // Each copy lies within `joinMm` of the other's ends: lines join.
      if (isLine(s)) parent[root(s)] = root(r)
    }
    grid = lineCellGrid(c, reps, Math.max(2 * joinMm, 0.25))
  }
  // Ends grouped by their exact position (end `k` is end `k & 1` of segment `k >> 1`); a group is
  // listed from its first end through `next`.
  const ex = (k: number) => c[4 * (k >> 1) + 2 * (k & 1)]
  const ey = (k: number) => c[4 * (k >> 1) + 2 * (k & 1) + 1]
  const endRep = exactRepresentatives(
    2 * n,
    (k) => lineOrContact(k >> 1),
    (k) => mix(mix(0, ex(k)), ey(k)),
    (j, k) => ex(j) === ex(k) && ey(j) === ey(k),
  )
  const first: number[] = []
  const next = new Int32Array(2 * n).fill(-1)
  for (let k = 0; k < 2 * n; k++) {
    const r = endRep[k]
    if (r < 0) continue
    if (r === k) first.push(k)
    else {
      next[k] = next[r]
      next[r] = k
    }
  }
  const near: number[] = []
  for (const head of first) {
    const s0 = head >> 1
    const e0 = 2 * (head & 1)
    const p = { x: c[4 * s0 + e0], y: c[4 * s0 + e0 + 1] }
    const box = padBox({ minX: p.x, minY: p.y, maxX: p.x, maxY: p.y }, joinMm)
    near.length = 0
    let nearCount = 0
    let anyContact = false
    let anyWall = false
    let lines = 0
    let firstLine = -1
    for (const t of grid ? grid.near(box) : index.query(box)) {
      const tLine = isLine(t)
      if (!tLine && !isContact(t)) continue
      // The grid's cells are wider than the box: what misses the box is no nearer than `joinMm`.
      if (
        grid &&
        (Math.max(c[4 * t], c[4 * t + 2]) < box.minX ||
          Math.min(c[4 * t], c[4 * t + 2]) > box.maxX ||
          Math.max(c[4 * t + 1], c[4 * t + 3]) < box.minY ||
          Math.min(c[4 * t + 1], c[4 * t + 3]) > box.maxY)
      )
        continue
      if (
        pointSegmentDistance(
          p,
          { x: c[4 * t], y: c[4 * t + 1] },
          { x: c[4 * t + 2], y: c[4 * t + 3] },
        ) > joinMm
      )
        continue
      near.push(t)
      const weight = grid ? copies[t] : 1
      nearCount += weight
      if (tLine) {
        if (lines === 0) firstLine = t
        lines += weight
      } else {
        anyContact = true
        if (classes[t] === EDGE_CLASS.wall) anyWall = true
      }
    }
    // The ends at this position: a line joins every other line near it, notes the contacts near
    // it and counts a free end when nothing else is near; a contact marks every line near it.
    let joinLines = false
    let contactHere = false
    let wallHere = false
    for (let k = head; k >= 0; k = next[k]) {
      const s = k >> 1
      if (isLine(s)) {
        if (lines > 1 || (lines === 1 && firstLine !== s)) {
          joinLines = true
          parent[root(s)] = root(firstLine)
        }
        if (anyContact) touched[s] = 1
        if (anyWall) fill[s] = 1
        if (!(nearCount > 1 || (nearCount === 1 && near[0] !== s))) freeEnds[s]++
      } else {
        contactHere = true
        if (classes[s] === EDGE_CLASS.wall) wallHere = true
      }
    }
    if (joinLines) {
      const r = root(firstLine)
      for (const t of near) if (isLine(t)) parent[root(t)] = r
    }
    if (contactHere)
      for (const t of near) {
        if (!isLine(t)) continue
        touched[t] = 1
        if (wallHere) fill[t] = 1
      }
  }
  // Marks given to a copy's representative hold for every copy.
  if (grid) {
    for (let s = 0; s < n; s++) {
      const r = repOf[s]
      if (r < 0 || r === s) continue
      touched[r] |= touched[s]
      fill[r] |= fill[s]
    }
    for (let s = 0; s < n; s++) {
      const r = repOf[s]
      if (r < 0 || r === s) continue
      touched[s] = touched[r]
      fill[s] = fill[r]
    }
  }
  const clusterOf = new Int32Array(n).fill(-1)
  const clusters: EdgeCluster[] = []
  const byRoot = new Map<number, number>()
  for (let s = 0; s < n; s++) {
    if (!isLine(s)) continue
    const r = root(s)
    let k = byRoot.get(r)
    if (k === undefined) {
      k = clusters.length
      byRoot.set(r, k)
      clusters.push({
        segments: [],
        box: { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity },
        touches: false,
        touchesFill: false,
        freeEnds: 0,
        hash: null,
        symbol: null,
      })
    }
    const cluster = clusters[k]
    clusterOf[s] = k
    cluster.segments.push(s)
    cluster.touches ||= !!touched[s]
    cluster.touchesFill ||= !!fill[s]
    cluster.freeEnds += freeEnds[s]
    const b = cluster.box
    b.minX = Math.min(b.minX, c[4 * s], c[4 * s + 2])
    b.minY = Math.min(b.minY, c[4 * s + 1], c[4 * s + 3])
    b.maxX = Math.max(b.maxX, c[4 * s], c[4 * s + 2])
    b.maxY = Math.max(b.maxY, c[4 * s + 1], c[4 * s + 3])
  }
  for (const cluster of clusters)
    if (span(cluster.box) <= P.symbolMaxPaperMm)
      cluster.hash = shapeHash(linework, cluster.segments)
  return { clusters, clusterOf }
}

/** A cluster's shape, normalized (moved to its middle, turned to its longest segment), hashed. */
export function shapeHash(linework: PageLinework, segments: readonly number[]): string {
  const c = linework.coords
  let longest = segments[0]
  let longestLength = -1
  let sx = 0
  let sy = 0
  let sw = 0
  for (const s of segments) {
    const l = Math.hypot(c[4 * s + 2] - c[4 * s], c[4 * s + 3] - c[4 * s + 1])
    if (l > longestLength) {
      longestLength = l
      longest = s
    }
    sx += ((c[4 * s] + c[4 * s + 2]) / 2) * (l + 1e-3)
    sy += ((c[4 * s + 1] + c[4 * s + 3]) / 2) * (l + 1e-3)
    sw += l + 1e-3
  }
  const mid = { x: sx / sw, y: sy / sw }
  const angle = Math.atan2(
    c[4 * longest + 3] - c[4 * longest + 1],
    c[4 * longest + 2] - c[4 * longest],
  )
  const q = P.shapeHashMm
  const keyAt = (turn: number) => {
    const cos = Math.cos(-turn)
    const sin = Math.sin(-turn)
    const point = (x: number, y: number) => {
      const dx = x - mid.x
      const dy = y - mid.y
      return `${Math.round((dx * cos - dy * sin) / q)},${Math.round((dx * sin + dy * cos) / q)}`
    }
    return segments
      .map((s) => {
        const a = point(c[4 * s], c[4 * s + 1])
        const b = point(c[4 * s + 2], c[4 * s + 3])
        return a < b ? `${a};${b}` : `${b};${a}`
      })
      .sort()
      .join('|')
  }
  const one = keyAt(angle)
  const other = keyAt(angle + Math.PI)
  const key = one < other ? one : other
  let h = 0x811c9dc5
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return `${segments.length}:${(h >>> 0).toString(16)}`
}

/** Whether two of the segments cross inside both (an X), not at their ends. */
export function crossesItself(linework: PageLinework, segments: readonly number[]): boolean {
  const c = linework.coords
  if (segments.length > 60) return false
  for (let i = 0; i < segments.length; i++)
    for (let k = i + 1; k < segments.length; k++) {
      const p = segments[i]
      const q = segments[k]
      const rx = c[4 * p + 2] - c[4 * p]
      const ry = c[4 * p + 3] - c[4 * p + 1]
      const sx = c[4 * q + 2] - c[4 * q]
      const sy = c[4 * q + 3] - c[4 * q + 1]
      const den = rx * sy - ry * sx
      if (Math.abs(den) < 1e-9) continue
      const qx = c[4 * q] - c[4 * p]
      const qy = c[4 * q + 1] - c[4 * p + 1]
      const t = (qx * sy - qy * sx) / den
      const u = (qx * ry - qy * rx) / den
      if (t > 0.1 && t < 0.9 && u > 0.1 && u < 0.9) return true
    }
  return false
}

/** Whether a content group's layer names one of `names` (S8). */
export function annotationGroups(
  linework: PageLinework,
  names: readonly string[],
  layerNames?: ReadonlyMap<string, string> | Readonly<Record<string, string>>,
): Uint8Array {
  const out = new Uint8Array(linework.groups.length)
  if (!names.length) return out
  const upper = names.map((name) => name.toUpperCase()).filter(Boolean)
  const nameOf = (id: string) =>
    (layerNames instanceof Map
      ? layerNames.get(id)
      : (layerNames as Readonly<Record<string, string>> | undefined)?.[id]) ?? id
  linework.groups.forEach((group, g) => {
    if (group.layerIds.some((id) => upper.some((name) => nameOf(id).toUpperCase().includes(name))))
      out[g] = 1
  })
  return out
}
