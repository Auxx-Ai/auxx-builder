/**
 * Edge picking of areas, perimeters and Linears: which edge of a markup lies under a point, which
 * edges a rectangle touches, a loop's edges, an edge's points for drawing, and the edge selection's
 * click rules. Pure, page mm. An edge is `PdfEdgeRef` (its loop, 0 for a Linear, and the vertex it
 * starts from); arcs (bulges) are measured exactly for the distance and flattened for boxes and
 * drawing.
 */
import type { PdfBox } from '../../../integrations/pdf'
import { type Point2, pointSegmentDistance } from '../../../geometry/vec2'
import { edgeChainsOf, type PdfEdgeRef, type PdfEdgeTagMarkup } from '../../model/edge-tags'
import type { PdfMeasureVertex } from '../../model/measurement'
import { bulgeArc } from '../../model/polygon'

/** Chords per quarter turn of a flattened arc edge. */
const ARC_CHORDS_PER_QUARTER = 8

const TAU = 2 * Math.PI

/** The distance from `p` to the edge from `a` to `b` (an arc when `a.bulge` is set). */
export function edgeDistance(p: Point2, a: PdfMeasureVertex, b: Point2): number {
  const bulge = a.bulge ?? 0
  if (!bulge || Math.hypot(b.x - a.x, b.y - a.y) <= 0) return pointSegmentDistance(p, a, b)
  const arc = bulgeArc(a, b, bulge)
  // Is p's direction from the center within the arc's sweep?
  let delta = Math.atan2(p.y - arc.center.y, p.x - arc.center.x) - arc.startAngle
  if (arc.sweep >= 0) delta = ((delta % TAU) + TAU) % TAU
  else delta = -(((-delta % TAU) + TAU) % TAU)
  const within = arc.sweep >= 0 ? delta <= arc.sweep : delta >= arc.sweep
  if (within) return Math.abs(Math.hypot(p.x - arc.center.x, p.y - arc.center.y) - arc.radiusMm)
  return Math.min(Math.hypot(p.x - a.x, p.y - a.y), Math.hypot(p.x - b.x, p.y - b.y))
}

/** The points of the edge from `a` to `b`, both ends included (an arc flattened). */
export function edgeSegmentPoints(a: PdfMeasureVertex, b: Point2): Point2[] {
  const bulge = a.bulge ?? 0
  if (!bulge || Math.hypot(b.x - a.x, b.y - a.y) <= 0)
    return [
      { x: a.x, y: a.y },
      { x: b.x, y: b.y },
    ]
  const arc = bulgeArc(a, b, bulge)
  const steps = Math.max(
    2,
    Math.ceil((Math.abs(arc.sweep) / (Math.PI / 2)) * ARC_CHORDS_PER_QUARTER),
  )
  const points: Point2[] = [{ x: a.x, y: a.y }]
  for (let i = 1; i < steps; i++) {
    const t = arc.startAngle + (arc.sweep * i) / steps
    points.push({
      x: arc.center.x + arc.radiusMm * Math.cos(t),
      y: arc.center.y + arc.radiusMm * Math.sin(t),
    })
  }
  points.push({ x: b.x, y: b.y })
  return points
}

/** Every edge of `markup` with its two vertices, loop by loop. */
function eachEdge(
  markup: PdfEdgeTagMarkup,
): { ref: PdfEdgeRef; a: PdfMeasureVertex; b: PdfMeasureVertex }[] {
  return edgeChainsOf(markup).flatMap((chain, loop) => {
    const { vertices, closed } = chain
    const count = closed ? vertices.length : vertices.length - 1
    return Array.from({ length: Math.max(0, count) }, (_, index) => ({
      ref: { loop, index },
      a: vertices[index],
      b: vertices[(index + 1) % vertices.length],
    }))
  })
}

/** The points of edge `ref` of `markup` (an arc flattened); empty when it has no such edge. */
export function edgePoints(markup: PdfEdgeTagMarkup, ref: PdfEdgeRef): Point2[] {
  const chain = edgeChainsOf(markup)[ref.loop]
  if (!chain) return []
  const count = chain.closed ? chain.vertices.length : chain.vertices.length - 1
  if (ref.index < 0 || ref.index >= count) return []
  return edgeSegmentPoints(
    chain.vertices[ref.index],
    chain.vertices[(ref.index + 1) % chain.vertices.length],
  )
}

/** The edge of `markup` nearest `point` within `toleranceMm`, or null. */
export function edgeAt(
  markup: PdfEdgeTagMarkup,
  point: Point2,
  toleranceMm: number,
): PdfEdgeRef | null {
  let best: { ref: PdfEdgeRef; distance: number } | null = null
  for (const { ref, a, b } of eachEdge(markup)) {
    const distance = edgeDistance(point, a, b)
    if (distance <= toleranceMm && (!best || distance < best.distance)) best = { ref, distance }
  }
  return best?.ref ?? null
}

const inBox = (p: Point2, box: PdfBox) =>
  p.x >= box.minX && p.x <= box.maxX && p.y >= box.minY && p.y <= box.maxY

/** Whether the straight segment `a`–`b` touches `box` (an end inside, or crossing a side). */
function segmentTouchesBox(a: Point2, b: Point2, box: PdfBox): boolean {
  if (inBox(a, box) || inBox(b, box)) return true
  // Liang–Barsky clipping of the segment against the box.
  const dx = b.x - a.x
  const dy = b.y - a.y
  let t0 = 0
  let t1 = 1
  const clips: [number, number][] = [
    [-dx, a.x - box.minX],
    [dx, box.maxX - a.x],
    [-dy, a.y - box.minY],
    [dy, box.maxY - a.y],
  ]
  for (const [p, q] of clips) {
    if (p === 0) {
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

/**
 * The edges of `markup` a rectangle selects (ET8: a window selects every edge it crosses): those
 * that touch `box`, inside it or crossing it.
 */
export function edgesInBox(markup: PdfEdgeTagMarkup, box: PdfBox): PdfEdgeRef[] {
  return eachEdge(markup).flatMap(({ ref, a, b }) => {
    const points = edgeSegmentPoints(a, b)
    for (let i = 0; i + 1 < points.length; i++)
      if (segmentTouchesBox(points[i], points[i + 1], box)) return [ref]
    return []
  })
}

/** Every edge of loop `loop` of `markup` (⇧ double-click on an edge selects its loop). */
export function loopEdgeRefs(markup: PdfEdgeTagMarkup, loop: number): PdfEdgeRef[] {
  return eachEdge(markup)
    .filter((edge) => edge.ref.loop === loop)
    .map((edge) => edge.ref)
}

export const sameEdge = (a: PdfEdgeRef, b: PdfEdgeRef): boolean =>
  a.loop === b.loop && a.index === b.index

/** `edges` in loop then index order, each once. */
export function sortedEdges(edges: readonly PdfEdgeRef[]): PdfEdgeRef[] {
  const out: PdfEdgeRef[] = []
  for (const edge of edges) if (!out.some((known) => sameEdge(known, edge))) out.push(edge)
  return out.sort((a, b) => a.loop - b.loop || a.index - b.index)
}

/**
 * The edge selection after a click on `edge`: alone, or with ⇧ (`additive`) toggled in the
 * current selection.
 */
export function clickedEdges(
  current: readonly PdfEdgeRef[],
  edge: PdfEdgeRef,
  additive: boolean,
): PdfEdgeRef[] {
  if (!additive) return [edge]
  return current.some((known) => sameEdge(known, edge))
    ? current.filter((known) => !sameEdge(known, edge))
    : sortedEdges([...current, edge])
}

/** The edge selection after a window or a loop pick: `picked` alone, or added with ⇧. */
export const addedEdges = (
  current: readonly PdfEdgeRef[],
  picked: readonly PdfEdgeRef[],
  additive: boolean,
): PdfEdgeRef[] => sortedEdges(additive ? [...current, ...picked] : picked)
