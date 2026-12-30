/**
 * Match lines on plans split over sheets (stage 1): the heavy phantom line where a plan continues
 * on another sheet, and the sheet it names. Pure: a page's linework (read with its paths, for
 * stroke widths) and text runs in page millimetres in.
 *
 * - **The line:** a joined line at least `MATCH_LINE.minLengthMm` long whose pieces leave gaps
 *   (dashed or phantom), stroked at least `minWidthMm` and at least `widthOverGrid` times the
 *   page's gridline weight (the commonest weight of the thinner long dashed lines). Plans are often
 *   drawn with the dashes as separate paths and no dash style, so the gaps decide, not the style
 *   (`lineCover`, shared with the dashed lines of `PageEdges`).
 * - **Its label:** text along it within `labelMm`: "MATCH LINE" and/or a sheet reference ("SEE
 *   S2.B7B", turned along the line on TOWER1, with no "MATCH LINE" words). With a label the line is
 *   sure (`confidence` 0.95); a heavy phantom line alone is medium (0.6).
 */
import type { Point2 } from '../../geometry/vec2'
import type { PdfTextRun } from '../../integrations/pdf'
import type { PageLinework } from '../../integrations/pdf/linework'
import { parseReference } from './references'
import { textPhrases } from './text-phrases'

/** Tuning, paper mm. */
export const MATCH_LINE = Object.freeze({
  minLengthMm: 80,
  /** A line without text must be this long to count. */
  minUnlabelledLengthMm: 150,
  minWidthMm: 0.6,
  widthOverGrid: 3,
  /** Pieces cover at most this share of the line (the rest are gaps). */
  maxCover: 0.92,
  /** Text within this of the line (across it) and of its span (along it) labels it. */
  labelMm: 15,
})

export interface MatchLine {
  a: Point2
  b: Point2
  /** The sheet the plan continues on, as written ("S2.B7B"), or null. */
  sheet: string | null
  /** The label read, or null. */
  text: string | null
  confidence: number
  /** The segments drawing it. */
  segments: number[]
}

const MATCH_WORDS = /\bMATCH\s*-?\s*LINE\b/i

/** The match lines of a page (see the file comment). */
export function readMatchLines(
  linework: PageLinework | null,
  runs: readonly PdfTextRun[],
): MatchLine[] {
  if (!linework || linework.tooDense || !linework.lineCount) return []
  const paths = linework.paths
  const widthOf = new Float64Array(linework.segmentCount)
  const strokedDark = new Uint8Array(linework.segmentCount)
  if (paths)
    for (let p = 0; p < paths.count; p++) {
      const style = paths.styles[paths.style[p]]
      const dark = !!style.stroke && style.stroke !== 'none' && !isLight(style.stroke)
      for (let k = 0; k < paths.segmentCount[p]; k++) {
        widthOf[paths.firstSegment[p] + k] = style.widthMm
        strokedDark[paths.firstSegment[p] + k] = dark ? 1 : 0
      }
    }
  else return []
  const L = linework.lines
  const n = linework.lineCount
  const { covered } = lineCover(linework, (s) => !!strokedDark[s])
  const width = new Float64Array(n)
  const segments: number[][] = Array.from({ length: n }, () => [])
  for (let s = 0; s < linework.segmentCount; s++) {
    const l = linework.segmentLines[s]
    if (l < 0 || !strokedDark[s]) continue
    width[l] = Math.max(width[l], widthOf[s])
    segments[l].push(s)
  }
  const dashed: { l: number; length: number }[] = []
  for (let l = 0; l < n; l++) {
    if (!segments[l].length) continue
    const length = Math.hypot(L[4 * l + 2] - L[4 * l], L[4 * l + 3] - L[4 * l + 1])
    if (length < MATCH_LINE.minLengthMm || covered[l] > MATCH_LINE.maxCover * length) continue
    dashed.push({ l, length })
  }
  if (!dashed.length) return []
  // The gridline weight: the commonest width (by length) among the long dashed lines thinner
  // than a match line; none on a page with no other dashed lines.
  const byWidth = new Map<number, number>()
  for (const { l, length } of dashed) {
    if (width[l] >= MATCH_LINE.minWidthMm) continue
    const w = Math.round(width[l] * 100) / 100
    byWidth.set(w, (byWidth.get(w) ?? 0) + length)
  }
  const gridWidth = [...byWidth.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 0
  const heavy = dashed.filter(
    ({ l }) =>
      width[l] >= MATCH_LINE.minWidthMm &&
      (width[l] >= MATCH_LINE.widthOverGrid * gridWidth || width[l] > gridWidth + 0.3),
  )
  if (!heavy.length) return []
  const phrases = textPhrases(runs)
  const out: MatchLine[] = []
  for (const { l, length } of heavy) {
    const a = { x: L[4 * l], y: L[4 * l + 1] }
    const b = { x: L[4 * l + 2], y: L[4 * l + 3] }
    const dir = { x: (b.x - a.x) / length, y: (b.y - a.y) / length }
    // The label: the nearest phrase across the line with "MATCH LINE" or "SEE" and a sheet, or a
    // sheet number with a dot or dash (a bare "B4" is a beam's tag, not a sheet).
    let best: { sheet: string | null; text: string; score: number } | null = null
    for (const phrase of phrases) {
      const centre = {
        x: (phrase.box.minX + phrase.box.maxX) / 2,
        y: (phrase.box.minY + phrase.box.maxY) / 2,
      }
      const along = (centre.x - a.x) * dir.x + (centre.y - a.y) * dir.y
      const across = Math.abs((centre.x - a.x) * dir.y - (centre.y - a.y) * dir.x)
      if (across > MATCH_LINE.labelMm) continue
      if (along < -MATCH_LINE.labelMm || along > length + MATCH_LINE.labelMm) continue
      const words = phrase.text.trim()
      const matchWords = MATCH_WORDS.test(words)
      const rest = words.replace(MATCH_WORDS, '').replace(/^[\s\-–—:]+/, '')
      const reference = parseReference(rest)
      const said = matchWords || /^SEE\b/i.test(rest)
      if (!said && !(reference && /[.-]/.test(reference.sheet))) continue
      const score = across - (reference ? 10 : 0) - (said ? 5 : 0)
      if (!best || score < best.score)
        best = { sheet: reference?.sheet ?? null, text: words, score }
    }
    const sheet = best?.sheet ?? null
    const text = best?.text ?? null
    if (!text && length < MATCH_LINE.minUnlabelledLengthMm) continue
    out.push({ a, b, sheet, text, confidence: text ? 0.95 : 0.6, segments: segments[l] })
  }
  return out
}

/** Tuning of `lineCover`, paper mm. */
export const DASH_PATTERN = Object.freeze({
  /** Pieces this close along a line are one piece. */
  mergeMm: 0.05,
  /** A piece shorter than this is a dot (dash-dot lines). */
  dotMm: 1,
  /** A dash pattern found through overlapping pieces has at least this many pieces… */
  minPieces: 4,
  /** …gaps of at least this median… */
  minGapMm: 0.4,
  /** …and this share of its gaps within `gapSpread` of the median gap (or `gapSlackMm`). */
  regularShare: 0.75,
  gapSpread: 0.25,
  gapSlackMm: 0.3,
})

/** What `lineCover` gives per joined line. */
export interface LineCover {
  /** The length its pieces cover, page mm. */
  covered: Float64Array
  /** Its pieces. */
  pieces: Int32Array
  /** Its pieces shorter than `DASH_PATTERN.dotMm`. */
  dots: Int32Array
}

/**
 * How much of each joined line its segments cover (`take`: the segments counted, default all), for
 * the gaps that make a line dashed when the dashes are separate paths with no dash style (match
 * lines here, dashed lines in `PageEdges`): the sum of their lengths, their count and their dots.
 * Where pieces overlap (each dash drawn twice, a symbol's side lying on a gridline: Block 6's A2.20
 * draws its gridlines so) the sum hides the gaps; when the pieces merged along the line then leave
 * a regular pattern (`DASH_PATTERN`: enough pieces, most gaps alike) the union counts instead, with
 * the merged pieces and dots. A solid line drawn twice with one opening stays solid.
 */
export function lineCover(linework: PageLinework, take?: (s: number) => boolean): LineCover {
  const n = linework.lineCount
  const covered = new Float64Array(n)
  const pieces = new Int32Array(n)
  const dots = new Int32Array(n)
  const c = linework.coords
  const L = linework.lines
  const first = new Int32Array(n + 1)
  for (let s = 0; s < linework.segmentCount; s++) {
    const l = linework.segmentLines[s]
    if (l < 0 || (take && !take(s))) continue
    const length = Math.hypot(c[4 * s + 2] - c[4 * s], c[4 * s + 3] - c[4 * s + 1])
    covered[l] += length
    pieces[l]++
    if (length < DASH_PATTERN.dotMm) dots[l]++
    first[l + 1]++
  }
  for (let l = 0; l < n; l++) first[l + 1] += first[l]
  const members = new Int32Array(first[n])
  const next = first.slice(0, n)
  for (let s = 0; s < linework.segmentCount; s++) {
    const l = linework.segmentLines[s]
    if (l >= 0 && (!take || take(s))) members[next[l]++] = s
  }
  const spans: [number, number][] = []
  const gaps: number[] = []
  for (let l = 0; l < n; l++) {
    if (pieces[l] < DASH_PATTERN.minPieces) continue
    const ax = L[4 * l]
    const ay = L[4 * l + 1]
    const length = Math.hypot(L[4 * l + 2] - ax, L[4 * l + 3] - ay)
    if (length < 1e-9) continue
    const ux = (L[4 * l + 2] - ax) / length
    const uy = (L[4 * l + 3] - ay) / length
    spans.length = 0
    for (let k = first[l]; k < first[l + 1]; k++) {
      const s = members[k]
      const u0 = (c[4 * s] - ax) * ux + (c[4 * s + 1] - ay) * uy
      const u1 = (c[4 * s + 2] - ax) * ux + (c[4 * s + 3] - ay) * uy
      spans.push(u0 < u1 ? [u0, u1] : [u1, u0])
    }
    spans.sort((p, q) => p[0] - q[0])
    // The pieces merged along the line, and the gaps between them.
    let union = 0
    let merged = 0
    let mergedDots = 0
    let [from, to] = spans[0]
    gaps.length = 0
    const close = () => {
      union += to - from
      merged++
      if (to - from < DASH_PATTERN.dotMm) mergedDots++
    }
    for (let k = 1; k < spans.length; k++) {
      const [a, b] = spans[k]
      if (a <= to + DASH_PATTERN.mergeMm) {
        to = Math.max(to, b)
        continue
      }
      close()
      gaps.push(a - to)
      from = a
      to = b
    }
    close()
    if (union >= covered[l] - 1e-6 || merged < DASH_PATTERN.minPieces) continue
    const median = [...gaps].sort((p, q) => p - q)[Math.floor((gaps.length - 1) / 2)]
    if (median < DASH_PATTERN.minGapMm) continue
    const slack = Math.max(DASH_PATTERN.gapSlackMm, DASH_PATTERN.gapSpread * median)
    const alike = gaps.filter((gap) => Math.abs(gap - median) <= slack).length
    if (alike < DASH_PATTERN.regularShare * gaps.length) continue
    covered[l] = union
    pieces[l] = merged
    dots[l] = mergedDots
  }
  return { covered, pieces, dots }
}

/** A grey or lighter colour (every channel at least `0x99`): halftone, or white. */
export function isLight(color: string): boolean {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(color)
  return !!m && [m[1], m[2], m[3]].every((h) => Number.parseInt(h, 16) >= 0x99)
}
