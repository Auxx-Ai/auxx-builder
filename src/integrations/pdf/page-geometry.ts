/**
 * Page geometry of a PDF, without the library: page sizes in millimetres and the conversions
 * between PDF user space, page millimetres and the page as shown (the coordinates of the PDF
 * document model).
 *
 * - **PDF user space** is the file's own frame: points (1/72 inch) times the page's `UserUnit`,
 *   Y up, its origin wherever the page box puts it.
 * - **Page millimetres** (`pageMm`) are what the PDF app saves: millimetres from the lower-left
 *   corner of the unrotated page box, Y up. A page's `/Rotate` does not change them.
 * - **Shown millimetres** (`shownMm`) are the page as drawn on screen with a rotation (the page's
 *   `/Rotate` plus the view's rotation, clockwise, a multiple of 90°): millimetres from the top-left
 *   corner of the turned page, Y down, as pdf.js draws a canvas.
 */
import { MM_PER_POINT } from '../../units/paper'

/** A quarter-turn rotation, clockwise as a PDF's `/Rotate`. */
export type PdfRotation = 0 | 90 | 180 | 270

export interface PdfPoint {
  x: number
  y: number
}

/** An axis-aligned box. */
export interface PdfBox {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/** What the conversions need of a page: its box in user space and its `UserUnit`. */
export interface PdfPageFrame {
  /** The page box `[x0, y0, x1, y1]` in PDF user space (pdf.js `PDFPageProxy.view`). */
  view: readonly [number, number, number, number] | readonly number[]
  /** The page's `UserUnit` (1 when the file names none). */
  userUnit: number
}

/** A page as the reader describes it. */
export interface PdfPageInfo {
  /** The page's position in the file, from 0. */
  pageIndex: number
  /** The page label the file gives it (`/PageLabels`), or its number from 1. */
  label: string
  /** The unrotated page box in millimetres. */
  widthMm: number
  heightMm: number
  /** The page's own `/Rotate`. */
  rotation: PdfRotation
  /** The page box and `UserUnit`, for the conversions. */
  frame: PdfPageFrame
}

/** A rotation in degrees brought to a quarter turn in [0, 360). Not a multiple of 90° reads as 0. */
export function normalizeRotation(degrees: number): PdfRotation {
  if (!Number.isFinite(degrees)) return 0
  const turns = Math.round(degrees / 90)
  if (Math.abs(turns * 90 - degrees) > 1e-9) return 0
  return ((((turns % 4) + 4) % 4) * 90) as PdfRotation
}

/** Millimetres per unit of the page's user space. */
export function mmPerUserUnit(frame: PdfPageFrame): number {
  return MM_PER_POINT * (frame.userUnit > 0 ? frame.userUnit : 1)
}

/** The unrotated page size in millimetres. */
export function pageSizeMm(frame: PdfPageFrame): { widthMm: number; heightMm: number } {
  const [x0, y0, x1, y1] = frame.view
  const mm = mmPerUserUnit(frame)
  return { widthMm: Math.abs(x1 - x0) * mm, heightMm: Math.abs(y1 - y0) * mm }
}

/** The size of the page as shown with `rotation`: width and height swap on a quarter turn. */
export function shownSizeMm(
  size: { widthMm: number; heightMm: number },
  rotation: PdfRotation,
): { widthMm: number; heightMm: number } {
  return rotation === 90 || rotation === 270
    ? { widthMm: size.heightMm, heightMm: size.widthMm }
    : { widthMm: size.widthMm, heightMm: size.heightMm }
}

/** A point of PDF user space in page millimetres. */
export function userSpaceToPageMm(frame: PdfPageFrame, point: PdfPoint): PdfPoint {
  const mm = mmPerUserUnit(frame)
  const x0 = Math.min(frame.view[0], frame.view[2])
  const y0 = Math.min(frame.view[1], frame.view[3])
  return { x: (point.x - x0) * mm, y: (point.y - y0) * mm }
}

/** A point in page millimetres in PDF user space. */
export function pageMmToUserSpace(frame: PdfPageFrame, point: PdfPoint): PdfPoint {
  const mm = mmPerUserUnit(frame)
  const x0 = Math.min(frame.view[0], frame.view[2])
  const y0 = Math.min(frame.view[1], frame.view[3])
  return { x: point.x / mm + x0, y: point.y / mm + y0 }
}

/**
 * A point in page millimetres (lower-left origin, Y up) on the page shown turned by `rotation`
 * (top-left origin, Y down). `size` is the unrotated page size. Matches pdf.js `PageViewport`.
 */
export function pageMmToShownMm(
  size: { widthMm: number; heightMm: number },
  rotation: PdfRotation,
  point: PdfPoint,
): PdfPoint {
  const { widthMm: w, heightMm: h } = size
  switch (rotation) {
    case 0:
      return { x: point.x, y: h - point.y }
    case 90:
      return { x: point.y, y: point.x }
    case 180:
      return { x: w - point.x, y: point.y }
    case 270:
      return { x: h - point.y, y: w - point.x }
  }
}

/** The inverse of `pageMmToShownMm`. */
export function shownMmToPageMm(
  size: { widthMm: number; heightMm: number },
  rotation: PdfRotation,
  point: PdfPoint,
): PdfPoint {
  const { widthMm: w, heightMm: h } = size
  switch (rotation) {
    case 0:
      return { x: point.x, y: h - point.y }
    case 90:
      return { x: point.y, y: point.x }
    case 180:
      return { x: w - point.x, y: point.y }
    case 270:
      return { x: w - point.y, y: h - point.x }
  }
}

/** A box in page millimetres as a box on the shown page. */
export function pageBoxToShownBox(
  size: { widthMm: number; heightMm: number },
  rotation: PdfRotation,
  box: PdfBox,
): PdfBox {
  const a = pageMmToShownMm(size, rotation, { x: box.minX, y: box.minY })
  const b = pageMmToShownMm(size, rotation, { x: box.maxX, y: box.maxY })
  return {
    minX: Math.min(a.x, b.x),
    minY: Math.min(a.y, b.y),
    maxX: Math.max(a.x, b.x),
    maxY: Math.max(a.y, b.y),
  }
}

/** The label of page `pageIndex`: the file's label when it has one, else its number from 1. */
export function pageLabel(labels: readonly string[] | null | undefined, pageIndex: number): string {
  const label = labels?.[pageIndex]
  return label ? label : String(pageIndex + 1)
}
