/**
 * The picture `render_page` draws: which part of the page, at what scale, and how page millimetres
 * map onto it. Pure: the PDF app's host draws the page through its reader and paints the markups
 * with the thumbnails' painter (`paintMarkups`).
 */
import {
  type PdfRotation,
  pageMmToShownMm,
  PDF_MAX_CANVAS_PIXELS,
  shownMmToPageMm,
  shownSizeMm,
} from '../../integrations/pdf'
import { MM_PER_POINT } from '../../units/paper'
import { pageToCanvasAffine } from '../markups/render/canvas-markups'
import { type Affine2, tryInvertAffine } from '../../geometry/affine2'

/** A box in page millimetres (unrotated page, origin lower left, y up). */
export interface PageBoxMm {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** The layout of a page picture. */
export interface PagePictureLayout {
  /** Pixels per millimetre of paper. */
  pxPerMm: number
  /** The drawn part in pixels of the page drawn whole at `pxPerMm`, turned, origin top left. */
  regionPx: { x: number; y: number; width: number; height: number }
  /** Page millimetres → picture pixels. */
  toPx: Affine2
}

/**
 * The layout of a picture of `page` (or of `regionMm`, clamped to the page) `width` pixels wide,
 * scaled down so neither side is above `maxPx` nor the area above the reader's canvas limit.
 */
export function pagePictureLayout(
  page: { widthMm: number; heightMm: number; rotation: PdfRotation },
  width: number,
  maxPx: number,
  regionMm?: PageBoxMm,
): PagePictureLayout {
  const shown = shownSizeMm(page, page.rotation)
  let rect = { minX: 0, minY: 0, maxX: shown.widthMm, maxY: shown.heightMm }
  if (regionMm) {
    const corners = [
      { x: regionMm.minX, y: regionMm.minY },
      { x: regionMm.maxX, y: regionMm.maxY },
    ].map((p) => pageMmToShownMm(page, page.rotation, p))
    rect = {
      minX: Math.max(0, Math.min(corners[0].x, corners[1].x)),
      minY: Math.max(0, Math.min(corners[0].y, corners[1].y)),
      maxX: Math.min(shown.widthMm, Math.max(corners[0].x, corners[1].x)),
      maxY: Math.min(shown.heightMm, Math.max(corners[0].y, corners[1].y)),
    }
    if (!(rect.maxX - rect.minX > 0) || !(rect.maxY - rect.minY > 0))
      throw new Error('The region lies outside the page.')
  }
  const widthMm = rect.maxX - rect.minX,
    heightMm = rect.maxY - rect.minY
  let pxPerMm = width / widthMm
  const tallest = Math.max(widthMm, heightMm) * pxPerMm
  if (tallest > maxPx) pxPerMm *= maxPx / tallest
  const area = widthMm * heightMm * pxPerMm * pxPerMm
  if (area > PDF_MAX_CANVAS_PIXELS) pxPerMm *= Math.sqrt(PDF_MAX_CANVAS_PIXELS / area)
  const regionPx = {
    x: Math.floor(rect.minX * pxPerMm),
    y: Math.floor(rect.minY * pxPerMm),
    width: Math.max(1, Math.round(widthMm * pxPerMm)),
    height: Math.max(1, Math.round(heightMm * pxPerMm)),
  }
  const whole = pageToCanvasAffine(page, page.rotation, pxPerMm)
  return {
    pxPerMm,
    regionPx,
    toPx: [whole[0], whole[1], whole[2], whole[3], whole[4] - regionPx.x, whole[5] - regionPx.y],
  }
}

/** A map `x' = a·x + c·y + e`, `y' = b·x + d·y + f`, written out for an agent. */
export interface AffineTerms {
  a: number
  b: number
  c: number
  d: number
  e: number
  f: number
}

const termsOf = (m: Affine2, digits = 6): AffineTerms => {
  const r = (v: number) => {
    const k = 10 ** digits
    return Math.round(v * k) / k || 0
  }
  return { a: r(m[0]), b: r(m[1]), c: r(m[2]), d: r(m[3]), e: r(m[4]), f: r(m[5]) }
}

/**
 * How a picture's pixels map onto the page: pixel (x right, y down, from the picture's top-left
 * corner) to PDF points of the unrotated page (lower-left origin, y up) and back, with the page
 * rotation the picture was drawn turned by.
 */
export function pictureTransform(
  layout: PagePictureLayout,
  rotation: PdfRotation,
): { pixelToPage: AffineTerms; pageToPixel: AffineTerms; pageRotation: PdfRotation } {
  // Page points → page mm → pixels.
  const t = layout.toPx
  const toPx: Affine2 = [
    t[0] * MM_PER_POINT,
    t[1] * MM_PER_POINT,
    t[2] * MM_PER_POINT,
    t[3] * MM_PER_POINT,
    t[4],
    t[5],
  ]
  // The layout's map is a turn and a scale: never singular.
  const back = tryInvertAffine(toPx, 1e-12)!
  return { pixelToPage: termsOf(back), pageToPixel: termsOf(toPx), pageRotation: rotation }
}

/**
 * A region given on the page as shown (turned by its rotation, origin top left, y down, in
 * millimetres) as a box of the unrotated page in page millimetres.
 */
export function shownRegionToPageMm(
  page: { widthMm: number; heightMm: number; rotation: PdfRotation },
  region: PageBoxMm,
): PageBoxMm {
  const corners = [
    { x: region.minX, y: region.minY },
    { x: region.maxX, y: region.maxY },
  ].map((p) => shownMmToPageMm(page, page.rotation, p))
  return {
    minX: Math.min(corners[0].x, corners[1].x),
    minY: Math.min(corners[0].y, corners[1].y),
    maxX: Math.max(corners[0].x, corners[1].x),
    maxY: Math.max(corners[0].y, corners[1].y),
  }
}
