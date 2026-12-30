/**
 * Nodes of the chain markups: polylines, polygons, clouds, Linears, areas, perimeters and zones.
 * Which node or edge lies under a point, the nearest point on an edge, and the geometry after a
 * node is added on an edge or removed. Pure; page mm. A node and an edge are both `PdfEdgeRef`
 * (`loop`, 0 for a one-chain markup; `index`, the node, or the node the edge starts from).
 *
 * A node added on an arc edge lies on the arc and splits it into two arcs of the same circle; both
 * halves keep the edge's Linear justification and edge tags. A removed node's two edges become one
 * straight edge with the union of their tags and the first edge's justification. A line keeps two
 * nodes, an outline three. The geometry is not validated here: the caller saves it with
 * `setMarkupGeometriesMutation`, whose validation refuses an area whose loops would cross or touch.
 */
import { type Point2, projectPointOnSegment } from '../../geometry/vec2'
import { edgeDistance } from '../markups/geometry/edge-hits'
import { edgeValuesOf, type PdfEdgeRef, unionEdgeValues, withEdgeValues } from '../model/edge-tags'
import type { PdfMarkup, PdfMarkupGeometry } from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'
import { bulgeArc, signedArea2 } from '../model/polygon'

/** The markup kinds whose nodes can be added and removed. */
export const PDF_NODE_KINDS = [
  'polyline',
  'polygon',
  'cloud',
  'measure-polylength',
  'measure-area',
  'measure-perimeter',
  'zone',
] as const
export type PdfNodeKind = (typeof PDF_NODE_KINDS)[number]
export type PdfNodeMarkup = Extract<PdfMarkup, { kind: PdfNodeKind }>

export const hasNodes = (kind: string): kind is PdfNodeKind =>
  (PDF_NODE_KINDS as readonly string[]).includes(kind)

/** Said when a node would leave a line with fewer than two. */
export const NODE_LINE_MINIMUM_MESSAGE = 'A line keeps at least two points.'
/** Said when a node would leave an outline with fewer than three. */
export const NODE_LOOP_MINIMUM_MESSAGE = 'An outline keeps at least three points.'
/** Said when the point to add a node at is on a node already. */
export const NODE_ON_NODE_MESSAGE = 'There is a point there already.'

/** How near a new node may come to an existing one, page mm (it is refused nearer). */
const NODE_EPSILON_MM = 1e-6
const TAU = 2 * Math.PI

/** A markup's node chains: a line's points (open), an outline's points, a region's loops. */
export function nodeChainsOf(
  markup: PdfNodeMarkup,
): { vertices: readonly PdfMeasureVertex[]; closed: boolean }[] {
  switch (markup.kind) {
    case 'polyline':
    case 'measure-polylength':
      return [{ vertices: markup.geometry.points, closed: false }]
    case 'polygon':
    case 'cloud':
      return [{ vertices: markup.geometry.points, closed: true }]
    default:
      return markup.geometry.loops.map((loop) => ({ vertices: loop, closed: true }))
  }
}

/** `markup`'s geometry with chain `loop` replaced by `vertices` (the rest of it kept). */
export function withChain(
  markup: PdfNodeMarkup,
  loop: number,
  vertices: readonly PdfMeasureVertex[],
): PdfMarkupGeometry {
  switch (markup.kind) {
    case 'polyline':
    case 'polygon':
    case 'measure-polylength':
      return { ...structuredClone(markup.geometry), points: structuredClone([...vertices]) }
    case 'cloud':
      // A cloud's points are straight.
      return {
        ...structuredClone(markup.geometry),
        points: vertices.map((v) => ({ x: v.x, y: v.y })),
      }
    default:
      return {
        ...structuredClone(markup.geometry),
        loops: markup.geometry.loops.map((chain, l) =>
          structuredClone(l === loop ? [...vertices] : chain),
        ),
      }
  }
}

/** Every edge of `markup` with its two ends. */
function* eachEdge(markup: PdfNodeMarkup) {
  const chains = nodeChainsOf(markup)
  for (let loop = 0; loop < chains.length; loop++) {
    const { vertices, closed } = chains[loop]
    const count = closed ? vertices.length : vertices.length - 1
    for (let index = 0; index < count; index++)
      yield {
        ref: { loop, index },
        a: vertices[index],
        b: vertices[(index + 1) % vertices.length],
      }
  }
}

/** The node of `markup` within `toleranceMm` of `point`, the nearest; null when none is. */
export function nodeAt(
  markup: PdfNodeMarkup,
  point: Point2,
  toleranceMm: number,
): PdfEdgeRef | null {
  let best: { ref: PdfEdgeRef; distance: number } | null = null
  nodeChainsOf(markup).forEach(({ vertices }, loop) => {
    vertices.forEach((vertex, index) => {
      const distance = Math.hypot(point.x - vertex.x, point.y - vertex.y)
      if (distance <= toleranceMm && (!best || distance < best.distance))
        best = { ref: { loop, index }, distance }
    })
  })
  return (best as { ref: PdfEdgeRef } | null)?.ref ?? null
}

/** The edge of `markup` within `toleranceMm` of `point`, the nearest; null when none is. */
export function nodeEdgeAt(
  markup: PdfNodeMarkup,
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

/** The two ends of edge `edge` of `markup`, or null when it has no such edge. */
function edgeEnds(markup: PdfNodeMarkup, edge: PdfEdgeRef) {
  const chain = nodeChainsOf(markup)[edge.loop]
  if (!chain) return null
  const count = chain.closed ? chain.vertices.length : chain.vertices.length - 1
  if (edge.index < 0 || edge.index >= count) return null
  return {
    chain,
    a: chain.vertices[edge.index],
    b: chain.vertices[(edge.index + 1) % chain.vertices.length],
  }
}

/**
 * Where on the edge from `a` to `b` (an arc when `a.bulge` is set) a node at `point` goes: the
 * nearest point on it, and for an arc the sweep from `a` to there (radians, the arc's sign).
 */
export function pointOnEdge(
  a: PdfMeasureVertex,
  b: Point2,
  point: Point2,
): { point: Point2; sweep?: number; total?: number } {
  const bulge = a.bulge ?? 0
  if (!bulge || (b.x === a.x && b.y === a.y))
    return { point: projectPointOnSegment(point, a, b).point }
  const arc = bulgeArc(a, b, bulge)
  let delta = Math.atan2(point.y - arc.center.y, point.x - arc.center.x) - arc.startAngle
  if (arc.sweep >= 0) delta = ((delta % TAU) + TAU) % TAU
  else delta = -(((-delta % TAU) + TAU) % TAU)
  const within = arc.sweep >= 0 ? delta <= arc.sweep : delta >= arc.sweep
  if (!within) {
    // Past the arc: the nearer end.
    const toStart = Math.hypot(point.x - a.x, point.y - a.y)
    const toEnd = Math.hypot(point.x - b.x, point.y - b.y)
    delta = toStart <= toEnd ? 0 : arc.sweep
  }
  const angle = arc.startAngle + delta
  return {
    point: {
      x: arc.center.x + arc.radiusMm * Math.cos(angle),
      y: arc.center.y + arc.radiusMm * Math.sin(angle),
    },
    sweep: delta,
    total: arc.sweep,
  }
}

/** What a node edit gives: the new geometry, or why it is refused. */
export type PdfNodeEdit = { geometry: PdfMarkupGeometry } | { refusal: string }

/**
 * `markup`'s geometry with a node added on edge `edge` at the point on it nearest `point` (N4, N7
 * Add node here). An arc edge splits into two arcs of its circle. Refused on an existing node.
 */
export function insertMarkupNode(
  markup: PdfNodeMarkup,
  edge: PdfEdgeRef,
  point: Point2,
): PdfNodeEdit {
  const ends = edgeEnds(markup, edge)
  if (!ends) return { refusal: NODE_ON_NODE_MESSAGE }
  const { chain, a, b } = ends
  const at = pointOnEdge(a, b, point)
  const near = (p: Point2) => Math.hypot(p.x - at.point.x, p.y - at.point.y) <= NODE_EPSILON_MM
  if (near(a) || near(b)) return { refusal: NODE_ON_NODE_MESSAGE }
  const first: PdfMeasureVertex = { ...a }
  const added: PdfMeasureVertex = { x: at.point.x, y: at.point.y }
  if (a.justification) added.justification = a.justification
  if (a.edgeTags) added.edgeTags = structuredClone(a.edgeTags)
  if (a.fields) added.fields = structuredClone(a.fields)
  if (a.segment) added.segment = structuredClone(a.segment)
  if (at.sweep !== undefined && at.total !== undefined) {
    first.bulge = Math.tan(at.sweep / 4)
    added.bulge = Math.tan((at.total - at.sweep) / 4)
  }
  const vertices = [...chain.vertices]
  vertices.splice(edge.index, 1, first, added)
  return { geometry: withChain(markup, edge.loop, vertices) }
}

/**
 * `markup`'s geometry without node `node` (N5, N8 Delete node): its two edges become one straight
 * edge with the union of their tags. Refused below two nodes on a line, three on an outline.
 */
export function deleteMarkupNode(markup: PdfNodeMarkup, node: PdfEdgeRef): PdfNodeEdit {
  const chain = nodeChainsOf(markup)[node.loop]
  if (!chain || node.index < 0 || node.index >= chain.vertices.length)
    return { refusal: NODE_LINE_MINIMUM_MESSAGE }
  const count = chain.vertices.length
  if (chain.closed ? count <= 3 : count <= 2)
    return { refusal: chain.closed ? NODE_LOOP_MINIMUM_MESSAGE : NODE_LINE_MINIMUM_MESSAGE }
  const vertices = chain.vertices.map((v) => ({ ...v }))
  const removed = vertices[node.index]
  const previous = chain.closed
    ? (node.index - 1 + count) % count
    : node.index > 0 && node.index < count - 1
      ? node.index - 1
      : -1
  if (previous >= 0) {
    // The merged edge: straight, the tags and field values of both edges (F10: a list united, a
    // number the first edge's), the first edge's justification and segment values.
    const { bulge: _bulge, ...rest } = vertices[previous]
    vertices[previous] = withEdgeValues(
      rest,
      unionEdgeValues(edgeValuesOf(vertices[previous]), edgeValuesOf(removed)),
    )
  }
  vertices.splice(node.index, 1)
  if (!chain.closed) {
    // An open line's last node starts no edge.
    const last = vertices.length - 1
    const {
      bulge: _b,
      justification: _j,
      edgeTags: _t,
      fields: _f,
      segment: _s,
      ...end
    } = vertices[last]
    vertices[last] = end
  }
  return { geometry: withChain(markup, node.loop, vertices) }
}

/** The bulge Make arc gives a straight edge (a shallow arc, sweep about 56°). */
export const MAKE_ARC_BULGE = 0.25

/**
 * `markup`'s geometry with edge `edge` an arc of bulge `bulge`, or straight without one (N7, Make
 * arc / Straighten). Null when it has no such edge or is a cloud (straight points only).
 */
export function edgeWithBulge(
  markup: PdfNodeMarkup,
  edge: PdfEdgeRef,
  bulge: number | undefined,
): PdfMarkupGeometry | null {
  if (markup.kind === 'cloud') return null
  const ends = edgeEnds(markup, edge)
  if (!ends) return null
  const vertices = ends.chain.vertices.map((v) => ({ ...v }))
  const { bulge: _old, ...start } = vertices[edge.index]
  vertices[edge.index] = bulge ? { ...start, bulge } : start
  return withChain(markup, edge.loop, vertices)
}

/**
 * The bulge of Make arc on edge `edge`: `MAKE_ARC_BULGE`, bowing out of an outline (a positive bulge
 * bows to the right of the edge's direction, outward of a counterclockwise outline); on a line, to
 * the right of its direction.
 */
export function makeArcBulge(markup: PdfNodeMarkup, edge: PdfEdgeRef): number {
  const chain = nodeChainsOf(markup)[edge.loop]
  if (!chain?.closed) return MAKE_ARC_BULGE
  return signedArea2(chain.vertices) >= 0 ? MAKE_ARC_BULGE : -MAKE_ARC_BULGE
}

/** Whether edge `edge` of `markup` is an arc. */
export function edgeIsArc(markup: PdfNodeMarkup, edge: PdfEdgeRef): boolean {
  return !!edgeEnds(markup, edge)?.a.bulge
}

/** Whether node `node` of `markup` is an end of an open line (it has one edge). */
export function nodeIsLineEnd(markup: PdfNodeMarkup, node: PdfEdgeRef): boolean {
  const chain = nodeChainsOf(markup)[node.loop]
  return !!chain && !chain.closed && (node.index === 0 || node.index === chain.vertices.length - 1)
}
