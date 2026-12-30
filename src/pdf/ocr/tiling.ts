/**
 * Tile planning, overlap deduplication, native-text merge, and drawing-aware text cleanup for local
 * PDF OCR. Pure functions only.
 */
import { PAGE_TEXT_DESCENT, type PdfBox, type PdfTextRun } from '../../integrations/pdf'
import {
  OCR_POLICY,
  type OcrPageMode,
  type OcrTilePiece,
  type OcrTilePlan,
  type OcrTileRun,
} from './types'

const MM_PER_INCH = 25.4
const MIN_TILE_SIZE_PX = 64

export interface PlanOcrTilesOptions {
  mode?: OcrPageMode
  dpi?: number
  tileSizePx?: number
  overlapPx?: number
}

interface AxisRange {
  start: number
  end: number
}

/** Splits `totalPx` into overlapping ranges of at most `tilePx`, each adjacent pair overlapping by `overlapPx`. */
function axisRanges(totalPx: number, tilePx: number, overlapPx: number): AxisRange[] {
  if (totalPx <= tilePx) return [{ start: 0, end: totalPx }]
  const step = Math.max(1, tilePx - overlapPx)
  const ranges: AxisRange[] = []
  for (let start = 0; start < totalPx; start += step) {
    const end = Math.min(start + tilePx, totalPx)
    ranges.push({ start, end })
    if (end >= totalPx) break
  }
  return ranges
}

/** Partitions one page region (`boxMm`) into pixel-bounded tiles at `dpi`. */
export function partitionRegion(
  boxMm: PdfBox,
  dpi: number,
  tileSizePx: number,
  overlapPx: number,
): OcrTilePlan[] {
  const regionW = boxMm.maxX - boxMm.minX
  const regionH = boxMm.maxY - boxMm.minY
  if (!(regionW > 0) || !(regionH > 0)) return []
  const pxPerMm = dpi / MM_PER_INCH
  const totalW = Math.max(1, Math.round(regionW * pxPerMm))
  const totalH = Math.max(1, Math.round(regionH * pxPerMm))
  const xs = axisRanges(totalW, tileSizePx, overlapPx)
  const ys = axisRanges(totalH, tileSizePx, overlapPx)
  const plans: OcrTilePlan[] = []
  for (const [row, yr] of ys.entries()) {
    const minY = boxMm.minY + (yr.start / totalH) * regionH
    const maxY = boxMm.minY + (yr.end / totalH) * regionH
    for (const [column, xr] of xs.entries()) {
      const minX = boxMm.minX + (xr.start / totalW) * regionW
      const maxX = boxMm.minX + (xr.end / totalW) * regionW
      plans.push({
        boxMm: { minX, minY, maxX, maxY },
        widthPx: xr.end - xr.start,
        heightPx: yr.end - yr.start,
        dpi,
        // Rows run up the page.
        overlapPx: {
          left: column > 0 ? overlapPx : 0,
          right: column < xs.length - 1 ? overlapPx : 0,
          bottom: row > 0 ? overlapPx : 0,
          top: row < ys.length - 1 ? overlapPx : 0,
        },
      })
    }
  }
  return plans
}

/**
 * Plans pixel-bounded OCR tiles for a page of `widthMm × heightMm`.
 * - `'full'` (default): partitions the entire page into tiles of at most `tileSizePx` with `overlapPx` overlap.
 * - `'title-block'`: partitions only the right-edge (`titleBlockRightShare`) and bottom-edge
 *   (`titleBlockBottomShare`) strips, overlapping cleanly at their seam without duplicating the corner.
 */
export function planOcrTiles(
  widthMm: number,
  heightMm: number,
  options: PlanOcrTilesOptions = {},
): OcrTilePlan[] {
  const mode = options.mode ?? 'full'
  const dpi = options.dpi ?? OCR_POLICY.defaultDpi
  if (!(widthMm > 0) || !(heightMm > 0) || !(dpi > 0)) return []
  const tileSizePx = Math.max(
    MIN_TILE_SIZE_PX,
    Math.floor(options.tileSizePx ?? OCR_POLICY.tileSizePx),
  )
  const overlapPx = Math.max(
    0,
    Math.min(Math.floor(options.overlapPx ?? OCR_POLICY.tileOverlapPx), Math.floor(tileSizePx / 2)),
  )
  if (mode === 'full') {
    return partitionRegion(
      { minX: 0, minY: 0, maxX: widthMm, maxY: heightMm },
      dpi,
      tileSizePx,
      overlapPx,
    )
  }
  const rightMinX = widthMm * (1 - OCR_POLICY.titleBlockRightShare)
  const bottomMaxY = heightMm * OCR_POLICY.titleBlockBottomShare
  const overlapMm = overlapPx / (dpi / MM_PER_INCH)
  const rightStrip: PdfBox = { minX: rightMinX, minY: 0, maxX: widthMm, maxY: heightMm }
  const bottomStrip: PdfBox = {
    minX: 0,
    minY: 0,
    maxX: Math.min(widthMm, rightMinX + overlapMm),
    maxY: bottomMaxY,
  }
  // The right strip is as tall as the page, so it holds whole what the bottom strip's end cuts.
  const bottom = partitionRegion(bottomStrip, dpi, tileSizePx, overlapPx).map((plan) =>
    plan.boxMm.maxX < bottomStrip.maxX
      ? plan
      : { ...plan, overlapPx: { ...plan.overlapPx, right: overlapPx } },
  )
  return [...partitionRegion(rightStrip, dpi, tileSizePx, overlapPx), ...bottom]
}

function boxArea(box: PdfBox): number {
  return Math.max(0, box.maxX - box.minX) * Math.max(0, box.maxY - box.minY)
}

/** Share of `target`'s area covered by `other`, in [0, 1]. */
export function boxOverlapShare(target: PdfBox, other: PdfBox): number {
  const area = boxArea(target)
  if (!(area > 0)) return 0
  const dx = Math.min(target.maxX, other.maxX) - Math.max(target.minX, other.minX)
  const dy = Math.min(target.maxY, other.maxY) - Math.max(target.minY, other.minY)
  if (dx <= 0 || dy <= 0) return 0
  return (dx * dy) / area
}

/** Whether `a` is preferred over `b` when both represent the same text across a tile overlap. */
function prefersRun(a: PdfTextRun, b: PdfTextRun): boolean {
  const textA = a.text.trim()
  const textB = b.text.trim()
  const confA = a.confidence ?? 0
  const confB = b.confidence ?? 0
  const lowerA = textA.toLowerCase()
  const lowerB = textB.toLowerCase()
  // When one run is a clipped fragment of the other (substring), prefer the fuller run unless its
  // confidence is substantially worse.
  if (lowerA !== lowerB) {
    if (lowerA.includes(lowerB) && confA + 0.15 >= confB) return true
    if (lowerB.includes(lowerA) && confB + 0.15 >= confA) return false
  }
  if (Math.abs(confA - confB) > 1e-6) return confA > confB
  if (textA.length !== textB.length) return textA.length > textB.length
  return boxArea(a.boxMm) >= boxArea(b.boxMm)
}

/** Reading direction of an OCR run: rightward, upward or downward. */
export type OcrReadingAngle = 0 | 90 | 270

/** The run of `text` read in `boxMm` along `angleDeg`, its baseline and height from the box. */
export function ocrRunInBox(
  boxMm: PdfBox,
  angleDeg: OcrReadingAngle,
  text: string,
  confidence: number,
): PdfTextRun {
  const { minX, minY, maxX, maxY } = boxMm
  const size = angleDeg === 0 ? maxY - minY : maxX - minX
  const descent = size * PAGE_TEXT_DESCENT
  const shared = { text, boxMm, endsLine: true, angleDeg, source: 'ocr' as const, confidence }
  if (angleDeg === 90) {
    const x = maxX - descent
    return { ...shared, startMm: { x, y: minY }, endMm: { x, y: maxY }, upMm: { x: -size, y: 0 } }
  }
  if (angleDeg === 270) {
    const x = minX + descent
    return { ...shared, startMm: { x, y: maxY }, endMm: { x, y: minY }, upMm: { x: size, y: 0 } }
  }
  const y = minY + descent
  return { ...shared, startMm: { x: minX, y }, endMm: { x: maxX, y }, upMm: { x: 0, y: size } }
}

/** A box along (`from` to `to`) and across (`low` to `high`) a reading direction, page mm. */
interface ReadingSpan {
  from: number
  to: number
  low: number
  high: number
}

function readingSpan(box: PdfBox, angleDeg: number | undefined): ReadingSpan {
  if (angleDeg === 90) return { from: box.minY, to: box.maxY, low: box.minX, high: box.maxX }
  if (angleDeg === 270) return { from: -box.maxY, to: -box.minY, low: box.minX, high: box.maxX }
  return { from: box.minX, to: box.maxX, low: box.minY, high: box.maxY }
}

/** Whether both spans lie on one text line, with letters of about one height. */
function sameLine(a: ReadingSpan, b: ReadingSpan): boolean {
  const heightA = a.high - a.low
  const heightB = b.high - b.low
  const least = Math.min(heightA, heightB)
  const shared = Math.min(a.high, b.high) - Math.max(a.low, b.low)
  return shared >= 0.6 * least && Math.max(heightA, heightB) <= 1.8 * least
}

/**
 * Where to pass from the first text to the second: after letter `first` of one and before letter
 * `second` of the other. A letter both read at one place, amid other such letters, is the seam;
 * without one it is the middle of the stretch both cover.
 */
function seamOf(
  a: OcrTileRun & { piece: OcrTilePiece },
  b: OcrTileRun & { piece: OcrTilePiece },
  from: number,
  to: number,
  size: number,
): { first: number; second: number } {
  const same = (i: number, j: number) =>
    i >= 0 &&
    j >= 0 &&
    i < a.text.length &&
    j < b.text.length &&
    a.text[i] === b.text[j] &&
    Math.abs(a.piece.charsMm[i]! - b.piece.charsMm[j]!) < 0.4 * size
  const middle = (from + to) / 2
  let best: { first: number; second: number; score: number } | null = null
  for (let i = 0; i < a.text.length; i++) {
    if (a.piece.charsMm[i]! < from - size) continue
    for (let j = 0; j < b.text.length && b.piece.charsMm[j]! < to + size; j++) {
      if (!same(i, j)) continue
      const agreeing = [-2, -1, 1, 2].filter((step) => same(i + step, j + step)).length
      const score = agreeing - Math.abs(a.piece.charsMm[i]! - middle) / Math.max(size, to - from)
      if (!best || score > best.score) best = { first: i + 1, second: j + 1, score }
    }
  }
  if (best) return best
  const first = a.piece.charsMm.findIndex((at) => at >= middle)
  const second = b.piece.charsMm.findIndex((at) => at >= middle)
  return {
    first: first < 0 ? a.text.length : first,
    second: second < 0 ? b.text.length : second,
  }
}

/** Joins two readings of one line that a tile border cut, or null when they are not that. */
function joinCutRuns(a: OcrTileRun, b: OcrTileRun): OcrTileRun | null {
  if (!a.piece || !b.piece || a.angleDeg !== b.angleDeg) return null
  const spanA = readingSpan(a.boxMm, a.angleDeg)
  const spanB = readingSpan(b.boxMm, b.angleDeg)
  if (!sameLine(spanA, spanB)) return null
  if (spanB.from < spanA.from) return joinCutRuns(b, a)
  const size = Math.min(spanA.high - spanA.low, spanB.high - spanB.low)
  // Only a line cut at the border continues in the next tile, and only past that border.
  if (!a.piece.cutEnd && !b.piece.cutStart) return null
  if (spanB.from >= spanA.to || spanB.to <= spanA.to + 0.3 * size) return null
  if (spanB.from <= spanA.from + 0.3 * size && !b.piece.cutStart) return null

  const seam = seamOf(
    a as OcrTileRun & { piece: OcrTilePiece },
    b as OcrTileRun & { piece: OcrTilePiece },
    spanB.from,
    spanA.to,
    size,
  )
  const text = a.text.slice(0, seam.first) + b.text.slice(seam.second)
  const total = Math.max(1, a.text.length + b.text.length)
  const confidence =
    ((a.confidence ?? 0) * a.text.length + (b.confidence ?? 0) * b.text.length) / total
  const boxMm: PdfBox = {
    minX: Math.min(a.boxMm.minX, b.boxMm.minX),
    minY: Math.min(a.boxMm.minY, b.boxMm.minY),
    maxX: Math.max(a.boxMm.maxX, b.boxMm.maxX),
    maxY: Math.max(a.boxMm.maxY, b.boxMm.maxY),
  }
  return {
    ...ocrRunInBox(boxMm, (a.angleDeg ?? 0) as OcrReadingAngle, text, confidence),
    piece: {
      charsMm: [...a.piece.charsMm.slice(0, seam.first), ...b.piece.charsMm.slice(seam.second)],
      cutStart: a.piece.cutStart,
      cutEnd: b.piece.cutEnd,
    },
  }
}

/**
 * Makes one list of the runs of all tiles: joins the halves of a line that a tile border cut
 * (runs with a `piece`), and of text read twice where tiles overlap keeps the higher-confidence /
 * longer run, in the original order.
 */
export function mergeTiledRuns(
  runs: readonly OcrTileRun[],
  overlapDropShare: number = OCR_POLICY.overlapDropShare,
): PdfTextRun[] {
  const kept: { index: number; run: OcrTileRun }[] = []
  runs.forEach((run, index) => {
    let candidate = { index, run }
    // A joined run is compared again: a long line can span more than two tiles.
    for (let j = 0; j < kept.length; j++) {
      const joined = joinCutRuns(kept[j]!.run, candidate.run)
      if (!joined) continue
      candidate = { index: Math.min(kept[j]!.index, candidate.index), run: joined }
      kept.splice(j, 1)
      j = -1
    }
    for (let j = 0; j < kept.length; j++) {
      const existing = kept[j]!.run
      const overlap = Math.max(
        boxOverlapShare(candidate.run.boxMm, existing.boxMm),
        boxOverlapShare(existing.boxMm, candidate.run.boxMm),
      )
      if (overlap <= overlapDropShare) continue
      if (!prefersRun(candidate.run, existing)) return
      kept.splice(j, 1)
      j--
    }
    kept.push(candidate)
  })
  kept.sort((a, b) => a.index - b.index)
  return kept.map(({ run: { piece: _piece, ...run } }) => run)
}

/**
 * Merges OCR runs with native (and SHX-annotation) runs: keeps every native run and appends only
 * OCR runs whose box does not overlap any native run by more than `overlapDropShare` (0.5).
 */
export function mergeWithNativeRuns(
  native: readonly PdfTextRun[],
  ocr: readonly PdfTextRun[],
  overlapDropShare: number = OCR_POLICY.overlapDropShare,
): PdfTextRun[] {
  if (ocr.length === 0) return [...native]
  if (native.length === 0) return [...ocr]
  const keptOcr = ocr.filter(
    (run) => !native.some((nat) => boxOverlapShare(run.boxMm, nat.boxMm) > overlapDropShare),
  )
  return [...native, ...keptOcr]
}

/**
 * Drawing-aware cleanup of one OCR text string without inventing text:
 * - normalizes prime / curly quotes (`12′-6″` → `12'-6"`) and feet-inch dashes (`12'–6"` → `12'-6"`),
 * - trims stray spaces around `/` in callouts (`3 / A-501` → `3/A-501`) and fractions (`1 / 2"` → `1/2"`),
 * - collapses repeated whitespace while preserving drawing symbols (`Ø`, `±`, `°`, `@`, `#`).
 */
export function cleanupOcrText(text: string): string {
  let out = text
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .replace(/[\u201C\u201D\u2033]/g, '"')
    // Normalize en/em dashes between feet and inches (e.g. 12'–6" -> 12'-6").
    .replace(/'\s*[\u2013\u2014]\s*(?=\d)/g, "'-")
    // Trim stray whitespace around `/` in detail/sheet callouts (e.g. "3 / A-501" -> "3/A-501").
    .replace(/\b([A-Z0-9]{1,4})\s*\/\s*([A-Z]{1,3}[-.]?\d{2,4}[A-Z0-9.-]*)\b/gi, '$1/$2')
    // Trim stray whitespace around `/` in fractional inches/scales (e.g. "1 / 2" -> "1/2").
    .replace(/\b(\d{1,2})\s*\/\s*(\d{1,2})\b/g, '$1/$2')
    .replace(/[ \t]+/g, ' ')
    .trim()
  // Normalize stray spaces around the hyphen inside feet-inch dimensions ("12' - 6\"" -> "12'-6\"").
  out = out.replace(/(\d+)\s*'\s*-\s*(\d)/g, "$1'-$2")
  return out
}

/** Applies `cleanupOcrText` to every run, dropping any run whose cleaned text is empty. */
export function cleanupOcrRuns(runs: readonly PdfTextRun[]): PdfTextRun[] {
  const result: PdfTextRun[] = []
  for (const run of runs) {
    const cleaned = cleanupOcrText(run.text)
    if (!cleaned) continue
    result.push(cleaned === run.text ? { ...run } : { ...run, text: cleaned })
  }
  return result
}
