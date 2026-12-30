/**
 * Chains and loops of the measure markups (P3-j): between the sketch engine's vertices
 * (`SketchVertex` with an arc `curve`) and the saved `PdfMeasureVertex` (DXF bulge, the same
 * convention: positive counterclockwise, bulging to the right of start → end), the geometry of
 * Polylength, Area and Perimeter from a drawn chain, and the closing and region validation (A5, a
 * filled region's: closed loops that do not cross themselves or each other, nesting by depth with
 * the even-odd rule, `regionIssues`). Pure; page mm.
 */
import type { SketchVertex } from '../../../../model/sketch'
import type { Point2 } from '../../../../geometry/vec2'
import type {
  PdfMeasurePolylengthGeometry,
  PdfMeasureRegionGeometry,
  PdfMeasureVertex,
} from '../../../model/measurement'
import { flattenVertices, isSimplePolygon, POLYGON_EPSILON_MM } from '../../../model/polygon'
import { copyLoops, regionIssues } from '../../../model/region'
import { swappedBandJustification } from '../../../measure/chain'

export type PdfChainMeasureKind = 'measure-polylength' | 'measure-area' | 'measure-perimeter'

export const isLoopKind = (kind: PdfChainMeasureKind): boolean => kind !== 'measure-polylength'

const same = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y) <= POLYGON_EPSILON_MM

/** The saved vertices of sketch vertices (arcs as bulges; other curves drawn straight). */
export function measureVerticesOf(vertices: readonly SketchVertex[]): PdfMeasureVertex[] {
  return vertices.map((v) =>
    v.curve?.kind === 'arc' && v.curve.bulge
      ? { x: v.x, y: v.y, bulge: v.curve.bulge }
      : { x: v.x, y: v.y },
  )
}

/** Sketch vertices of saved vertices, with new ids. */
export function sketchVerticesOf(
  vertices: readonly PdfMeasureVertex[],
  newId: () => string,
): SketchVertex[] {
  return vertices.map((v) => ({
    id: newId(),
    x: v.x,
    y: v.y,
    ...(v.bulge ? { curve: { kind: 'arc' as const, bulge: v.bulge } } : {}),
  }))
}

/**
 * Copies without a bulge, a segment justification (B13) or edge tags (ET5) past the last vertex
 * (an open chain has no segment past its end).
 */
export function openChain(vertices: readonly PdfMeasureVertex[]): PdfMeasureVertex[] {
  return vertices.map((v, i) => {
    const out: PdfMeasureVertex = { x: v.x, y: v.y }
    if (i === vertices.length - 1) return out
    if (v.bulge) out.bulge = v.bulge
    if (v.justification) out.justification = v.justification
    if (v.edgeTags) out.edgeTags = v.edgeTags
    if (v.fields) out.fields = v.fields
    if (v.segment) out.segment = v.segment
    return out
  })
}

/** A loop's vertices without a repeated closing point (its bulge kept on the last vertex). */
export function loopVertices(vertices: readonly PdfMeasureVertex[]): PdfMeasureVertex[] {
  const copy = vertices.map((v) => ({ ...v }))
  if (copy.length > 2 && same(copy[0], copy[copy.length - 1])) copy.pop()
  return copy
}

/**
 * The reversed chain: each bulge moves to the segment's other end and is negated, and a segment's
 * own justification moves with it, Left and Right swapped (a reversed segment's left is the old
 * right). A segment without one keeps none: it follows the measurement's, which the caller swaps
 * when the band is to stay in place. Its edge tags (ET6) move with it unchanged.
 */
export function reversedChain(vertices: readonly PdfMeasureVertex[]): PdfMeasureVertex[] {
  const n = vertices.length
  return vertices.map((_, i) => {
    const v = vertices[n - 1 - i]
    const from = i < n - 1 ? vertices[n - 2 - i] : null
    const out: PdfMeasureVertex = { x: v.x, y: v.y }
    if (from?.bulge) out.bulge = -from.bulge
    if (from?.justification) out.justification = swappedBandJustification(from.justification)
    if (from?.edgeTags) out.edgeTags = from.edgeTags
    // Its edge's field values move with it as its tags do.
    if (from?.fields) out.fields = from.fields
    if (from?.segment) out.segment = from.segment
    return out
  })
}

/**
 * The polylength of a drawn chain; `closed` (closed by a click on its first point) repeats the
 * first point, as PDF-2's polyline. Null with fewer than two points.
 */
export function polylengthGeometry(
  vertices: readonly PdfMeasureVertex[],
  closed = false,
): PdfMeasurePolylengthGeometry | null {
  if (vertices.length < 2) return null
  const points = closed
    ? [...vertices.map((v) => ({ ...v })), { x: vertices[0].x, y: vertices[0].y }]
    : openChain(vertices)
  return { points: openChain(points) }
}

/** The region geometry of one closed outline (click-to-close draws one loop, owner answer 1). */
export const loopGeometry = (vertices: readonly PdfMeasureVertex[]): PdfMeasureRegionGeometry => ({
  loops: [loopVertices(vertices)],
})

// ── Validation ───────────────────────────────────────────────────────────────────────────────

export const LOOP_MINIMUM_MESSAGE = 'An outline needs at least three points.'
export const LOOP_CROSSES_MESSAGE = 'An outline cannot cross itself.'
export const OPEN_LOOP_MESSAGE = 'Close every outline before finishing.'
export const POLYLENGTH_ONE_LINE_MESSAGE = 'A polylength is one open line.'
export const POLYLENGTH_MINIMUM_MESSAGE = 'A polylength needs at least two points.'
export const NOTHING_TO_FINISH_MESSAGE = 'Draw an outline first.'

/** Whether a vertex list can close into a loop: three points, or two with a bend. */
export const canCloseLoop = (vertices: readonly PdfMeasureVertex[]): boolean =>
  vertices.length >= 3 || (vertices.length === 2 && vertices.some((v) => !!v.bulge))

/** Why one loop is not a valid outline, or null. */
export function loopIssue(vertices: readonly PdfMeasureVertex[]): string | null {
  if (!canCloseLoop(vertices)) return LOOP_MINIMUM_MESSAGE
  return isSimplePolygon(flattenVertices(vertices, true)) ? null : LOOP_CROSSES_MESSAGE
}

export type PdfLoopSet =
  | { status: 'valid'; geometry: PdfMeasureRegionGeometry }
  | { status: 'invalid'; issues: string[] }

/**
 * Loops as a filled region (A5): each closed and simple, no two crossing, overlapping, sharing a
 * segment or touching (`regionIssues`); nesting is derived by depth (even-odd), so the loops' order
 * and winding do not matter.
 */
export function assembleLoops(loops: readonly (readonly PdfMeasureVertex[])[]): PdfLoopSet {
  if (!loops.length) return { status: 'invalid', issues: [NOTHING_TO_FINISH_MESSAGE] }
  const issues: string[] = []
  for (const loop of loops) {
    const issue = loopIssue(loop)
    if (issue && !issues.includes(issue)) issues.push(issue)
  }
  if (issues.length) return { status: 'invalid', issues }
  const region = regionIssues(loops)
  if (region.length) return { status: 'invalid', issues: region }
  return { status: 'valid', geometry: { loops: copyLoops(loops) } }
}
