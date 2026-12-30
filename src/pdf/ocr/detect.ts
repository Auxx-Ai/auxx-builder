/**
 * Pure detection of whether a PDF page needs local OCR (scanned raster page or stroked CAD/SHX
 * vector text) and title-block edge-strip regions for fast intake OCR (sections 2 and 5).
 */
import type { PageLinework } from '../../integrations/pdf/linework'
import type { PdfBox } from '../../integrations/pdf/page-geometry'
import type { PageImagePlacement } from '../../integrations/pdf/page-images'
import type { PdfTextRun } from '../../integrations/pdf/text'
import { type ShxText, detectShxText, shxNoTextMask } from '../drawing/shx-text'
import { OCR_DETECT, OCR_POLICY, type OcrNeedResult } from './types'

interface Point2D {
  x: number
  y: number
}

/** Sutherland-Hodgman clip of a polygon against one half-plane (`inside(p)` true to keep). */
function clipHalfPlane(
  poly: readonly Point2D[],
  inside: (p: Point2D) => boolean,
  intersect: (a: Point2D, b: Point2D) => Point2D,
): Point2D[] {
  const n = poly.length
  if (n === 0) return []
  const out: Point2D[] = []
  let prev = poly[n - 1]
  let prevIn = inside(prev)
  for (let i = 0; i < n; i++) {
    const curr = poly[i]
    const currIn = inside(curr)
    if (currIn) {
      if (!prevIn) out.push(intersect(prev, curr))
      out.push(curr)
    } else if (prevIn) {
      out.push(intersect(prev, curr))
    }
    prev = curr
    prevIn = currIn
  }
  return out
}

const intersectX = (a: Point2D, b: Point2D, x: number): Point2D => {
  const t = (x - a.x) / (b.x - a.x)
  return { x, y: a.y + t * (b.y - a.y) }
}

const intersectY = (a: Point2D, b: Point2D, y: number): Point2D => {
  const t = (y - a.y) / (b.y - a.y)
  return { x: a.x + t * (b.x - a.x), y }
}

function polygonArea(poly: readonly Point2D[]): number {
  const n = poly.length
  if (n < 3) return 0
  let sum = 0
  for (let i = 0; i < n; i++) {
    const a = poly[i]
    const b = poly[(i + 1) % n]
    sum += a.x * b.y - b.x * a.y
  }
  return Math.abs(sum) * 0.5
}

/**
 * Fraction in `[0, 1]` of the page covered by painted raster images (`PageImagePlacement`s are in
 * page fractions `[0, 1]`). Each placement's parallelogram is clipped to its `clip` (when present)
 * and the page bounds `[0, 1] × [0, 1]`; overlapping placements are capped at `1`.
 */
export function imageAreaShareOf(images: readonly PageImagePlacement[]): number {
  let total = 0
  for (const img of images) {
    const rawArea = Math.abs(img.edgeS.x * img.edgeT.y - img.edgeS.y * img.edgeT.x)
    if (!(rawArea > 0) || !Number.isFinite(rawArea)) continue
    const minX = img.clip ? Math.max(0, img.clip.minX) : 0
    const minY = img.clip ? Math.max(0, img.clip.minY) : 0
    const maxX = img.clip ? Math.min(1, img.clip.maxX) : 1
    const maxY = img.clip ? Math.min(1, img.clip.maxY) : 1
    if (!(maxX > minX && maxY > minY)) continue

    const p0: Point2D = { x: img.origin.x, y: img.origin.y }
    const p1: Point2D = { x: p0.x + img.edgeS.x, y: p0.y + img.edgeS.y }
    const p2: Point2D = { x: p1.x + img.edgeT.x, y: p1.y + img.edgeT.y }
    const p3: Point2D = { x: p0.x + img.edgeT.x, y: p0.y + img.edgeT.y }

    let poly: Point2D[] = [p0, p1, p2, p3]
    poly = clipHalfPlane(
      poly,
      (p) => p.x >= minX,
      (a, b) => intersectX(a, b, minX),
    )
    poly = clipHalfPlane(
      poly,
      (p) => p.x <= maxX,
      (a, b) => intersectX(a, b, maxX),
    )
    poly = clipHalfPlane(
      poly,
      (p) => p.y >= minY,
      (a, b) => intersectY(a, b, minY),
    )
    poly = clipHalfPlane(
      poly,
      (p) => p.y <= maxY,
      (a, b) => intersectY(a, b, maxY),
    )

    total += polygonArea(poly)
    if (total >= 1) return 1
  }
  return Math.min(1, Math.max(0, total))
}

export interface DetectOcrNeedInput {
  widthMm: number
  heightMm: number
  runs: readonly PdfTextRun[]
  images?: readonly PageImagePlacement[]
  linework?: PageLinework | null
  shx?: ShxText | null
}

/**
 * Classifies whether a PDF page needs local OCR:
 * - `'scan'` when raster images cover at least `OCR_DETECT.minScanImageAreaShare` of the page and
 *   non-empty text runs are fewer than `OCR_DETECT.maxScanRealRuns`.
 * - `'shx'` when geometrically detected SHX rows reach `OCR_DETECT.minShxRows` and exceed
 *   `OCR_DETECT.shxToRealLineRatio * Math.max(1, realRuns)`.
 * - `{ needed: false }` otherwise.
 */
export function detectOcrNeed(input: DetectOcrNeedInput): OcrNeedResult {
  let realRuns = 0
  for (const run of input.runs) {
    if (run.text.trim().length > 0) realRuns++
  }

  if (input.images && input.images.length > 0) {
    const imageAreaShare = imageAreaShareOf(input.images)
    if (
      imageAreaShare >= OCR_DETECT.minScanImageAreaShare &&
      realRuns < OCR_DETECT.maxScanRealRuns
    ) {
      return { needed: true, reason: 'scan', imageAreaShare }
    }
  }

  let shx: ShxText | null = null
  if (input.shx !== undefined) {
    shx = input.shx
  } else if (input.linework && !input.linework.tooDense) {
    shx = detectShxText(input.linework, { noText: shxNoTextMask(input.linework) })
  }

  if (shx) {
    const shxRowCount = shx.rows.length
    if (
      shxRowCount >= OCR_DETECT.minShxRows &&
      shxRowCount >= OCR_DETECT.shxToRealLineRatio * Math.max(1, realRuns)
    ) {
      return { needed: true, reason: 'shx', shxRowCount }
    }
  }

  return { needed: false }
}

/**
 * Non-overlapping right-edge (`OCR_POLICY.titleBlockRightShare`) and bottom-edge
 * (`OCR_POLICY.titleBlockBottomShare`) strips in page mm for fast title-block OCR at intake.
 * The bottom strip stops at the right strip's left edge so the bottom-right corner is OCR'd once.
 */
export function titleBlockStripBoxes(widthMm: number, heightMm: number): PdfBox[] {
  if (!(widthMm > 0 && heightMm > 0) || !Number.isFinite(widthMm + heightMm)) return []
  const rightMinX = widthMm * (1 - OCR_POLICY.titleBlockRightShare)
  const bottomMaxY = heightMm * OCR_POLICY.titleBlockBottomShare
  const strips: PdfBox[] = [{ minX: rightMinX, minY: 0, maxX: widthMm, maxY: heightMm }]
  if (rightMinX > 0 && bottomMaxY > 0) {
    strips.push({ minX: 0, minY: 0, maxX: rightMinX, maxY: bottomMaxY })
  }
  return strips
}
