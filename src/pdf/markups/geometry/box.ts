/**
 * Rotated boxes (decision 4): rectangles, ellipses, text boxes and callout boxes, a centre, a size
 * and a counter-clockwise turn in page mm. Box-local coordinates have their origin at the centre,
 * x along the box's width.
 */
import type { Point2 } from '../../../geometry/vec2'
import type { PdfMarkupBox } from '../../model/markup'
import { MARKUP_GEOMETRY } from './policy'

const DEG = Math.PI / 180

/** A box-local point on the page. */
export function boxToPage(box: PdfMarkupBox, local: Point2): Point2 {
  const a = box.rotationDeg * DEG
  const c = Math.cos(a)
  const s = Math.sin(a)
  return {
    x: box.center.x + local.x * c - local.y * s,
    y: box.center.y + local.x * s + local.y * c,
  }
}

/** A page point in box-local coordinates. */
export function pageToBox(box: PdfMarkupBox, point: Point2): Point2 {
  const a = box.rotationDeg * DEG
  const c = Math.cos(a)
  const s = Math.sin(a)
  const dx = point.x - box.center.x
  const dy = point.y - box.center.y
  return { x: dx * c + dy * s, y: -dx * s + dy * c }
}

/** The four corners, counter-clockwise from the box's own lower-left. */
export function boxCorners(box: PdfMarkupBox): [Point2, Point2, Point2, Point2] {
  const w = box.widthMm / 2
  const h = box.heightMm / 2
  return [
    boxToPage(box, { x: -w, y: -h }),
    boxToPage(box, { x: w, y: -h }),
    boxToPage(box, { x: w, y: h }),
    boxToPage(box, { x: -w, y: h }),
  ]
}

/** The side midpoints: bottom, right, top, left (box-local order). */
export function boxSideMidpoints(box: PdfMarkupBox): [Point2, Point2, Point2, Point2] {
  const w = box.widthMm / 2
  const h = box.heightMm / 2
  return [
    boxToPage(box, { x: 0, y: -h }),
    boxToPage(box, { x: w, y: 0 }),
    boxToPage(box, { x: 0, y: h }),
    boxToPage(box, { x: -w, y: 0 }),
  ]
}

/** Pieces for a full ellipse of these radii within the flattening tolerance. */
export function ellipsePieces(rx: number, ry: number): number {
  const r = Math.max(Math.abs(rx), Math.abs(ry))
  const { curveToleranceMm: tolerance, maxCurvePieces } = MARKUP_GEOMETRY
  if (!(r > tolerance)) return 8
  // Sagitta of a chord of angle θ on radius r: r (1 − cos(θ / 2)).
  const step = 2 * Math.acos(1 - tolerance / r)
  return Math.min(maxCurvePieces, Math.max(16, Math.ceil((2 * Math.PI) / step)))
}

/**
 * The ellipse inscribed in the box as a closed ring (no repeated first point), counter-clockwise,
 * starting at the box-local +x axis.
 */
export function ellipseRing(box: PdfMarkupBox, pieces?: number): Point2[] {
  const rx = box.widthMm / 2
  const ry = box.heightMm / 2
  const n = pieces ?? ellipsePieces(rx, ry)
  const ring: Point2[] = []
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / n
    ring.push(boxToPage(box, { x: rx * Math.cos(t), y: ry * Math.sin(t) }))
  }
  return ring
}

/** The box with its corners on `a` and `b` (box-local axes turned by `rotationDeg`). */
export function boxFromCorners(a: Point2, b: Point2, rotationDeg = 0): PdfMarkupBox {
  const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  const local = pageToBox({ center, widthMm: 0, heightMm: 0, rotationDeg }, b)
  return {
    center,
    widthMm: Math.abs(local.x) * 2,
    heightMm: Math.abs(local.y) * 2,
    rotationDeg,
  }
}
