/**
 * Cutting a region out of a page's content (PDF-4 Snapshot; detail board export): the operators
 * that clip what is drawn between them to a region of one or more closed loops (outer loops and
 * holes), and that blank masks inside it with paper white and an optional outline. Snapshot cuts
 * its stamp with them (`cutSnapshotPdf`) and the board's vector PDF export cuts each clip with them
 * (`board-export-pdf.ts`).
 *
 * Loops are given in page mm and written through `toTarget` (page mm → the target's user space);
 * lengths (outline widths and dashes, page mm) through `unitsPerMm`. The target content to cut is
 * drawn by the caller between `beginRegionCut` and `endRegionCut`, or handed to
 * `regionCutOperators`.
 *
 * A loop is a closed polyline (`kind: 'polyline'`, Snapshot's) or a closed chain of vertices with
 * arcs as the PDF sketch saves them (`kind: 'arcs'`, a vertex's `bulge`), written as cubic Béziers.
 * `toTarget` must be affine for the arcs to land exactly (every caller's is).
 */
import {
  appendBezierCurve,
  clip,
  clipEvenOdd,
  closePath,
  endPath,
  lineTo,
  moveTo,
  PDFOperator,
  popGraphicsState,
  pushGraphicsState,
  rgb,
  setDashPattern,
  setFillingColor,
  setGraphicsState,
  setLineWidth,
  setStrokingColor,
  stroke,
} from 'pdf-lib'
import type { Point2 } from '../../../geometry/vec2'
import { bulgeArc } from '../../model/polygon'

/** `f*`: fill with the even-odd rule (pdf-lib has no helper). */
const fillEvenOdd = () => PDFOperator.of('f*' as never)

/** A closed loop in page mm: a polyline, closed back to its first point. */
export interface RegionPolylineLoop {
  kind: 'polyline'
  points: readonly Point2[]
}
/**
 * A closed loop in page mm with arcs (DB22): a vertex's `bulge` (`tan(sweep / 4)`, positive
 * counterclockwise) makes the segment it starts an arc; the last vertex holds the closing one's.
 */
export interface RegionArcLoop {
  kind: 'arcs'
  vertices: readonly { x: number; y: number; bulge?: number }[]
}
/** One closed loop of a region or a mask. */
export type RegionLoop = RegionPolylineLoop | RegionArcLoop

/** Whether a loop encloses anything (three points, or two joined by an arc). */
const loopDrawable = (loop: RegionLoop) =>
  loop.kind === 'polyline'
    ? loop.points.length >= 3
    : loop.vertices.length >= 3 ||
      (loop.vertices.length === 2 && loop.vertices.some((v) => !!v.bulge))

/** The arc from `a` to `b` of `bulge` as cubic Béziers of at most 90° each (control points). */
export function arcBeziers(
  a: Point2,
  b: Point2,
  bulge: number,
): { c1: Point2; c2: Point2; end: Point2 }[] {
  const { center, radiusMm: r, startAngle, sweep } = bulgeArc(a, b, bulge)
  const pieces = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2) - 1e-9))
  const step = sweep / pieces
  const k = (4 / 3) * Math.tan(step / 4)
  const at = (angle: number) => ({
    x: center.x + r * Math.cos(angle),
    y: center.y + r * Math.sin(angle),
  })
  const out: { c1: Point2; c2: Point2; end: Point2 }[] = []
  for (let i = 0; i < pieces; i++) {
    const a0 = startAngle + step * i
    const a1 = a0 + step
    const p0 = at(a0)
    const p1 = i === pieces - 1 ? { x: b.x, y: b.y } : at(a1)
    out.push({
      c1: { x: p0.x - k * r * Math.sin(a0), y: p0.y + k * r * Math.cos(a0) },
      c2: { x: p1.x + k * r * Math.sin(a1), y: p1.y - k * r * Math.cos(a1) },
      end: p1,
    })
  }
  return out
}

/**
 * How loops combine: `evenodd` (default) makes every loop inside another a hole whatever its
 * direction; `nonzero` needs holes drawn the other way round from their outer loop.
 */
export type RegionFillRule = 'nonzero' | 'evenodd'

/** A mask's outline (DB23), in page mm. */
export interface RegionOutlineStyle {
  /** `#rrggbb`. */
  color: string
  widthMm: number
  /** Dash and gap lengths, page mm; absent or empty: solid. */
  dashMm?: readonly number[]
  /** 0 to 1; absent: 1. Written only when the caller names a graphics state (`opacityState`). */
  opacity?: number
}

/** A blanked patch inside the region (DB23): its loops filled paper white, optionally outlined. */
export interface RegionMask {
  loops: readonly RegionLoop[]
  outline?: RegionOutlineStyle | null
}

/** What is cut: the region's loops (outer loops and holes) and the masks inside it. */
export interface RegionCut {
  loops: readonly RegionLoop[]
  fillRule?: RegionFillRule
  masks?: readonly RegionMask[]
}

export interface RegionCutTarget {
  /** Page mm → the target's user space. */
  toTarget(point: Point2): Point2
  /** Target units per page mm (outline widths and dashes). */
  unitsPerMm: number
  /** The paper colour masks are filled with, `#rrggbb` (default white). */
  paper?: string
  /** The name of an `ExtGState` with this opacity in the target's resources (mask outlines). */
  opacityState?(opacity: number): string
}

/** A `#rrggbb` colour as pdf-lib's RGB; anything else is black. */
export function regionColor(hex: string) {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  const n = match ? Number.parseInt(match[1], 16) : 0
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255)
}

/** The path of `loops` (move, lines, close per loop), not painted. */
export function loopOperators(
  loops: readonly RegionLoop[],
  toTarget: (point: Point2) => Point2,
): PDFOperator[] {
  const ops: PDFOperator[] = []
  for (const loop of loops) {
    if (!loopDrawable(loop)) continue
    if (loop.kind === 'polyline') {
      const points = loop.points
      const first = toTarget(points[0])
      ops.push(moveTo(first.x, first.y))
      for (const point of points.slice(1)) {
        const p = toTarget(point)
        ops.push(lineTo(p.x, p.y))
      }
      ops.push(closePath())
      continue
    }
    const vertices = loop.vertices
    const first = toTarget(vertices[0])
    ops.push(moveTo(first.x, first.y))
    vertices.forEach((start, index) => {
      const end = vertices[(index + 1) % vertices.length]
      const closing = index === vertices.length - 1
      if (start.bulge && (start.x !== end.x || start.y !== end.y)) {
        for (const piece of arcBeziers(start, end, start.bulge)) {
          const c1 = toTarget(piece.c1)
          const c2 = toTarget(piece.c2)
          const p = toTarget(piece.end)
          ops.push(appendBezierCurve(c1.x, c1.y, c2.x, c2.y, p.x, p.y))
        }
      } else if (!closing) {
        const p = toTarget(end)
        ops.push(lineTo(p.x, p.y))
      }
    })
    ops.push(closePath())
  }
  return ops
}

/** Whether `cut` has a loop to clip to (else nothing is drawn at all). */
export const regionCutDrawable = (cut: RegionCut) => cut.loops.some(loopDrawable)

/** Opens the cut: saves the graphics state and clips to the region's loops. */
export function beginRegionCut(cut: RegionCut, target: RegionCutTarget): PDFOperator[] {
  return [
    pushGraphicsState(),
    ...loopOperators(cut.loops, target.toTarget),
    cut.fillRule === 'nonzero' ? clip() : clipEvenOdd(),
    endPath(),
  ]
}

/** Closes the cut: paints the masks over what was drawn inside it, then restores the state. */
export function endRegionCut(cut: RegionCut, target: RegionCutTarget): PDFOperator[] {
  return [...maskOperators(cut.masks ?? [], target), popGraphicsState()]
}

/** The masks, each filled paper white (even-odd: a mask may have holes) and outlined. */
export function maskOperators(
  masks: readonly RegionMask[],
  target: RegionCutTarget,
): PDFOperator[] {
  const ops: PDFOperator[] = []
  for (const mask of masks) {
    const path = loopOperators(mask.loops, target.toTarget)
    if (!path.length) continue
    ops.push(
      pushGraphicsState(),
      setFillingColor(regionColor(target.paper ?? '#ffffff')),
      ...path,
      fillEvenOdd(),
      popGraphicsState(),
    )
    const outline = mask.outline
    if (!outline || !(outline.widthMm > 0)) continue
    const opacity = outline.opacity ?? 1
    const state = opacity < 1 && target.opacityState ? target.opacityState(opacity) : null
    ops.push(
      pushGraphicsState(),
      ...(state ? [setGraphicsState(state)] : []),
      setStrokingColor(regionColor(outline.color)),
      setLineWidth(outline.widthMm * target.unitsPerMm),
      setDashPattern(
        (outline.dashMm ?? []).map((dash) => dash * target.unitsPerMm),
        0,
      ),
      ...path,
      stroke(),
      popGraphicsState(),
    )
  }
  return ops
}

/** `content` cut to `cut`: begin, the content, the masks, end. */
export function regionCutOperators(
  cut: RegionCut,
  target: RegionCutTarget,
  content: readonly PDFOperator[],
): PDFOperator[] {
  return [...beginRegionCut(cut, target), ...content, ...endRegionCut(cut, target)]
}
