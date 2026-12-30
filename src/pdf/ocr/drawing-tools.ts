/**
 * Smart drawing tools operating over merged native, SHX-annotation, and OCR text runs:
 * - Calibrate from a dimension text run (with optional parallel dimension linework)
 * - Propose scales from scale notes on a sheet or inside a region
 * - Count text hits (whole-word or substring) ready for Count measurements
 * - Edit-text font class fallback for OCR runs
 */
import { dot } from '../../geometry/vec2'
import type { PdfBox, PdfPoint } from '../../integrations/pdf'
import {
  PAGE_TEXT_ASCENT,
  PAGE_TEXT_DESCENT,
  type PdfTextFontClass,
  type PdfTextRun,
  isWholeWordAt,
  pdfTextFontClass,
} from '../../integrations/pdf/text'
import { parseLength } from '../../units/length'
import {
  type DrawingLine,
  boxCenter,
  boxContains,
  cleanText,
  runDirection,
  runHeight,
} from '../drawing/frame'
import { type ScaleRead, scaleOfText } from '../drawing/title-block'

/** Proposed two-point calibration derived from a dimension text run. */
export interface DimensionCalibrationProposal {
  text: string
  lengthMm: number
  pointA: PdfPoint
  pointB: PdfPoint
  paperDistanceMm: number
  ratio: number
  source: 'dimension-line' | 'text-span'
  boxMm: PdfBox
}

/** A scale note found in page text, with its bounding box and text source. */
export type ScaleNoteProposal = ScaleRead & {
  boxMm: PdfBox
  source: PdfTextRun['source']
}

/** One text match positioned for placing a Count measurement. */
export interface TextCountHit {
  center: PdfPoint
  boxMm: PdfBox
  text: string
  source: PdfTextRun['source']
}

const DEFAULT_DIMENSION_RADIUS_MM = 20
const MAX_LINE_ANGLE_COS = Math.cos((15 * Math.PI) / 180)
const MAX_LINE_PERP_MM = 15
const SAME_RATIO = 1e-6

const VULGAR_FRACTIONS: Readonly<Record<string, string>> = {
  '¼': '1/4',
  '½': '1/2',
  '¾': '3/4',
  '⅛': '1/8',
  '⅜': '3/8',
  '⅝': '5/8',
  '⅞': '7/8',
  '⅓': '1/3',
  '⅔': '2/3',
  '⅙': '1/6',
  '⅚': '5/6',
}

/** Normalize dimension text punctuation/fractions before delegating to `parseLength`. */
function normalizeDimensionText(raw: string): string {
  return cleanText(raw)
    .replace(
      /(\d)\s*([¼½¾⅛⅜⅝⅞⅓⅔⅙⅚])/g,
      (_m, digit: string, f: string) => `${digit} ${VULGAR_FRACTIONS[f]}`,
    )
    .replace(/[¼½¾⅛⅜⅝⅞⅓⅔⅙⅚]/g, (f) => VULGAR_FRACTIONS[f] ?? f)
    .replace(/[⁄∕]/g, '/')
    .replace(/[″“”„]|''/g, '"')
    .replace(/[′‘’‚´`]/g, "'")
    .replace(/(\d)-(\d+\/\d+)/g, '$1 $2')
}

/** Parse a dimension run's text into a positive real length in mm, or null. */
function parsePositiveDimensionMm(raw: string): number | null {
  const normalized = normalizeDimensionText(raw)
  if (!normalized) return null
  const parsed = parseLength(normalized, 'mm')
  if (!parsed.ok || !(parsed.millimeters > 0)) return null
  return parsed.millimeters
}

/** Euclidean distance from a point to an axis-aligned box (0 when inside). */
function pointToBoxDistance(point: PdfPoint, box: PdfBox): number {
  const dx = Math.max(box.minX - point.x, 0, point.x - box.maxX)
  const dy = Math.max(box.minY - point.y, 0, point.y - box.maxY)
  return Math.hypot(dx, dy)
}

/** Find the nearest dimension line segment roughly parallel to `run` that spans at least its width. */
function findDimensionLine(run: PdfTextRun, lines: readonly DrawingLine[]): DrawingLine | null {
  if (!lines.length) return null
  const dir = runDirection(run)
  const center = boxCenter(run.boxMm)
  const textWidth = Math.hypot(run.endMm.x - run.startMm.x, run.endMm.y - run.startMm.y)
  const tStart = dot(run.startMm, dir)
  const tEnd = dot(run.endMm, dir)
  const textMin = Math.min(tStart, tEnd)
  const textMax = Math.max(tStart, tEnd)

  let best: { line: DrawingLine; perpDist: number; midDist: number } | null = null
  for (const line of lines) {
    const dx = line.b.x - line.a.x
    const dy = line.b.y - line.a.y
    const length = Math.hypot(dx, dy)
    if (length <= 1e-6 || length + 1e-6 < textWidth) continue

    const ux = dx / length
    const uy = dy / length
    if (Math.abs(ux * dir.x + uy * dir.y) < MAX_LINE_ANGLE_COS) continue

    const lStart = dot(line.a, dir)
    const lEnd = dot(line.b, dir)
    const lineMin = Math.min(lStart, lEnd)
    const lineMax = Math.max(lStart, lEnd)
    if (lineMax < textMin || lineMin > textMax) continue

    const perpDist = Math.abs((center.x - line.a.x) * -uy + (center.y - line.a.y) * ux)
    if (perpDist > MAX_LINE_PERP_MM) continue

    const midX = (line.a.x + line.b.x) / 2
    const midY = (line.a.y + line.b.y) / 2
    const midDist = Math.hypot(center.x - midX, center.y - midY)
    if (
      !best ||
      perpDist < best.perpDist - 1e-6 ||
      (Math.abs(perpDist - best.perpDist) <= 1e-6 && midDist < best.midDist)
    ) {
      best = { line, perpDist, midDist }
    }
  }
  return best?.line ?? null
}

/**
 * Propose a calibration from the nearest dimension text run within `radiusMm` (default 20 mm) of
 * `clickMm`. Uses a matching parallel dimension line segment when available, otherwise falls back
 * to the text run's baseline span.
 */
export function proposeCalibrationFromDimension(
  runs: readonly PdfTextRun[],
  clickMm: PdfPoint,
  options?: { lines?: readonly DrawingLine[]; radiusMm?: number },
): DimensionCalibrationProposal | null {
  const radiusMm = options?.radiusMm ?? DEFAULT_DIMENSION_RADIUS_MM
  let best: {
    run: PdfTextRun
    lengthMm: number
    boxDist: number
    centerDist: number
  } | null = null

  for (const run of runs) {
    const boxDist = pointToBoxDistance(clickMm, run.boxMm)
    if (boxDist > radiusMm) continue
    const lengthMm = parsePositiveDimensionMm(run.text)
    if (lengthMm === null) continue
    const center = boxCenter(run.boxMm)
    const centerDist = Math.hypot(clickMm.x - center.x, clickMm.y - center.y)
    if (
      !best ||
      boxDist < best.boxDist - 1e-6 ||
      (Math.abs(boxDist - best.boxDist) <= 1e-6 && centerDist < best.centerDist)
    ) {
      best = { run, lengthMm, boxDist, centerDist }
    }
  }
  if (!best) return null

  const { run, lengthMm } = best
  const matchedLine = options?.lines ? findDimensionLine(run, options.lines) : null
  const pointA = matchedLine ? matchedLine.a : run.startMm
  const pointB = matchedLine ? matchedLine.b : run.endMm
  const paperDistanceMm = Math.hypot(pointB.x - pointA.x, pointB.y - pointA.y)
  if (!(paperDistanceMm > 1e-9)) return null

  return {
    text: cleanText(run.text),
    lengthMm,
    pointA,
    pointB,
    paperDistanceMm,
    ratio: lengthMm / paperDistanceMm,
    source: matchedLine ? 'dimension-line' : 'text-span',
    boxMm: run.boxMm,
  }
}

/** Reading-order comparator for PDF page mm coordinates (top-to-bottom, then left-to-right). */
function compareReadingOrder(a: PdfTextRun, b: PdfTextRun): number {
  const ca = boxCenter(a.boxMm)
  const cb = boxCenter(b.boxMm)
  const lineTolerance = Math.max(runHeight(a), runHeight(b), 2) * 0.5
  if (Math.abs(ca.y - cb.y) > lineTolerance) return cb.y - ca.y
  return ca.x - cb.x
}

/**
 * Scan text runs (optionally filtered to `regionMm`) for scale notes with numeric ratios,
 * returning deduplicated proposals in reading order.
 */
export function proposeScalesFromNotes(
  runs: readonly PdfTextRun[],
  regionMm?: PdfBox | null,
): ScaleNoteProposal[] {
  const candidates = regionMm
    ? runs.filter((run) => boxContains(regionMm, boxCenter(run.boxMm)))
    : [...runs]
  candidates.sort(compareReadingOrder)

  const proposals: ScaleNoteProposal[] = []
  for (const run of candidates) {
    const read = scaleOfText(run.text)
    if (!read || read.ratio === null) continue
    const ratio = read.ratio
    if (
      proposals.some(
        (kept) => kept.ratio !== null && Math.abs(kept.ratio - ratio) <= SAME_RATIO * kept.ratio,
      )
    )
      continue
    proposals.push({
      ...read,
      boxMm: run.boxMm,
      source: run.source,
    })
  }
  return proposals
}

/** Compute the bounding box of a character slice `[start, end)` within a run. */
function sliceBox(run: PdfTextRun, start: number, end: number): PdfBox {
  const len = run.text.length
  if (len <= 0 || (start <= 0 && end >= len)) return run.boxMm
  const from = start / len
  const to = end / len
  const p = {
    x: run.startMm.x + (run.endMm.x - run.startMm.x) * from,
    y: run.startMm.y + (run.endMm.y - run.startMm.y) * from,
  }
  const q = {
    x: run.startMm.x + (run.endMm.x - run.startMm.x) * to,
    y: run.startMm.y + (run.endMm.y - run.startMm.y) * to,
  }
  const xs: number[] = []
  const ys: number[] = []
  for (const base of [p, q]) {
    for (const k of [-PAGE_TEXT_DESCENT, PAGE_TEXT_ASCENT]) {
      xs.push(base.x + run.upMm.x * k)
      ys.push(base.y + run.upMm.y * k)
    }
  }
  return {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
  }
}

/**
 * Find all occurrences of `query` across `runs` (default `wholeWord: true`, `caseSensitive: false`,
 * optionally filtered to `regionMm`), returning one hit per match ready to place a Count marker.
 */
export function countHitsFromText(
  runs: readonly PdfTextRun[],
  query: string,
  options?: { wholeWord?: boolean; caseSensitive?: boolean; regionMm?: PdfBox | null },
): TextCountHit[] {
  const trimmed = query.trim()
  if (!trimmed) return []
  const wholeWord = options?.wholeWord ?? true
  const caseSensitive = options?.caseSensitive ?? false
  const regionMm = options?.regionMm ?? null
  const needle = caseSensitive ? trimmed : trimmed.toLowerCase()

  const hits: TextCountHit[] = []
  for (const run of runs) {
    const haystack = caseSensitive ? run.text : run.text.toLowerCase()
    let from = 0
    for (;;) {
      const at = haystack.indexOf(needle, from)
      if (at < 0) break
      const end = at + needle.length
      if (!wholeWord || isWholeWordAt(run.text, at, end)) {
        const boxMm = sliceBox(run, at, end)
        const center = boxCenter(boxMm)
        if (!regionMm || boxContains(regionMm, center)) {
          hits.push({
            center,
            boxMm,
            text: run.text.slice(at, end),
            source: run.source,
          })
        }
        from = end
      } else {
        from = at + 1
      }
    }
  }
  return hits
}

/**
 * Font class fallback for Edit Text: OCR runs have no embedded font (scanned image or stroked SHX)
 * and always fall back to `'sans'`; native/SHX-annotation runs delegate to `pdfTextFontClass`.
 */
export function ocrEditFontClass(run: Pick<PdfTextRun, 'fontFamily' | 'source'>): PdfTextFontClass {
  if (run.source === 'ocr') return 'sans'
  return pdfTextFontClass(run.fontFamily)
}
