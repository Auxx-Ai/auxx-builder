/**
 * Edit sketch's data: between a chain measurement's saved vertices (`PdfMeasureVertex`, arcs as
 * bulges) and the builder's sketch chains (`SketchChain`, arcs as a vertex's `curve`), the session
 * policy of each kind and the PDF's own validation on Finish (since `AR-3` the filled region's: any
 * number of closed loops, nested by depth with the even-odd rule, none crossing, overlapping or
 * touching another; a polylength is one open line). Since pdf-edit-nodes.md the session also edits
 * plain polylines (one open line, as a Linear), polygons and clouds (one closed loop, which may
 * cross itself as drawn; a cloud's curves saved as straight chords, Q2). Pure; page mm.
 *
 * The bulge convention is the same on both sides (positive counterclockwise, on the vertex that
 * starts the segment; a loop's last vertex holds the closing segment's), so the round trip is
 * exact for arcs. The PDF saves no other curve: a circle drawn in the session is two arcs, and an
 * ellipse (two half-ellipses) is saved as straight chords no farther than
 * `PDF_SKETCH_ELLIPSE_CHORD_MM` from the curve (`measureVerticesOfChain`), so it opens again as a
 * polygon of those points.
 */
import type { SketchSegmentRef, SketchVertex } from '../../../model/sketch'
import { type SketchChain, chainSegments } from '../../../geometry/sketch'
import { flattenCurve } from '../../../geometry/sketch/curves'
import { splineToArcs, worldSpline } from '../../../geometry/sketch/spline'
import {
  SKETCH_DRAWING_TOOLS,
  type SketchIssue,
  type SketchPolicy,
  type SketchValidation,
  validateSketch,
} from '../../../editor/sketch/policy'
import { NUMERIC_TOLERANCE_MM } from '../../../config/editor-policy'
import type { Point2 } from '../../../geometry/vec2'
import type { PdfMarkup, PdfMarkupGeometry } from '../../model/markup'
import {
  edgeValuesByPlace,
  tidyEdgeFields,
  tidyEdgeTags,
  unionEdgeFields,
  unionEdgeTags,
  withEdgeFields,
  withEdgeValues,
} from '../../model/edge-tags'
import type { PdfFieldValues } from '../../model/field'
import type {
  PdfEdgeTags,
  PdfLinearSegment,
  PdfMeasurePolylengthGeometry,
  PdfMeasureRegionGeometry,
  PdfMeasureVertex,
} from '../../model/measurement'
import type { PdfBandJustification } from '../../model/measurement-type'
import { isOuterLoop } from '../../model/region'
import { repairRegionLoops } from '../../model/region-repair'
import { bandVertex } from '../band-sides'
import { swappedBandJustification } from '../chain'
import {
  assembleLoops,
  LOOP_MINIMUM_MESSAGE,
  loopVertices,
  measureVerticesOf,
  NOTHING_TO_FINISH_MESSAGE,
  OPEN_LOOP_MESSAGE,
  openChain,
  type PdfChainMeasureKind,
  POLYLENGTH_MINIMUM_MESSAGE,
  POLYLENGTH_ONE_LINE_MESSAGE,
  polylengthGeometry,
  sketchVerticesOf,
} from '../../tools/measure/chain/chain-geometry'

export const SKETCH_KINDS_MESSAGE =
  'Edit sketch works on areas, perimeters, Linear measurements, zones, polylines, polygons, clouds and polygon links.'
/** Edit sketch on a rectangle or ellipse: a box, not points. */
export const SKETCH_BOX_MESSAGE = 'Convert it to a polygon first.'
/** Edit sketch on a rectangle or ellipse link: its Shape turns it into a polygon. */
export const SKETCH_LINK_BOX_MESSAGE = 'Set the link’s Shape to Polygon first.'
/** A polygon's or cloud's session holds one outline (N2). */
export const SHAPE_ONE_LOOP_MESSAGE = 'A polygon or cloud is one outline.'
/** A polyline's session holds one line (N2). */
export const POLYLINE_ONE_LINE_MESSAGE = 'A polyline is one line.'
/** An open outline of a polygon or cloud (Q4: deleting an edge opens it inside the session). */
export const SHAPE_OPEN_MESSAGE = 'Close the outline before finishing.'
export const SKETCH_LOCKED_MESSAGE = 'A locked measurement cannot be edited. Unlock it first.'
export const SKETCH_MISSING_MESSAGE = 'The measurement no longer exists.'

export const isPdfSketchKind = (kind: string): kind is PdfChainMeasureKind =>
  kind === 'measure-polylength' || kind === 'measure-area' || kind === 'measure-perimeter'

/** The plain markups Edit sketch opens on. */
export type PdfSketchShapeKind = 'polyline' | 'polygon' | 'cloud'

/** A session's kind: a chain measurement's, or a plain markup's. */
export type PdfSketchKind = PdfChainMeasureKind | PdfSketchShapeKind

export const isPdfSketchShapeKind = (kind: string): kind is PdfSketchShapeKind =>
  kind === 'polyline' || kind === 'polygon' || kind === 'cloud'

/** Whether a session draws closed outlines (area, perimeter, polygon, cloud), not one line. */
export const isSketchLoopKind = (kind: PdfSketchKind): boolean =>
  kind !== 'measure-polylength' && kind !== 'polyline'

/**
 * Whether Edit sketch opens on a markup of `kind`: the chain measurements and zones (a zone's
 * session is an area's: the same loops, validation and veil), and polylines, polygons and clouds.
 */
export const isPdfSketchMarkupKind = (kind: string): boolean =>
  isPdfSketchKind(kind) || kind === 'zone' || isPdfSketchShapeKind(kind)

/**
 * Whether Edit sketch opens on `markup`: a kind of `isPdfSketchMarkupKind`, or a link whose hotspot
 * is a polygon (`ED` on links), sketched as a polygon.
 */
export const isPdfSketchMarkup = (markup: PdfMarkup): boolean =>
  isPdfSketchMarkupKind(markup.kind) ||
  (markup.kind === 'link' && markup.geometry.shape === 'polygon')

/**
 * The session kind of a markup kind Edit sketch opens on (a zone sketches as an area, a polygon
 * link as a polygon).
 */
export const pdfSketchSessionKind = (kind: string): PdfSketchKind =>
  isPdfSketchKind(kind) || isPdfSketchShapeKind(kind)
    ? kind
    : kind === 'link'
      ? 'polygon'
      : 'measure-area'

/** The drawing tools of the PDF session: the builder's (an ellipse is saved as chords). */
export const PDF_SKETCH_TOOLS = SKETCH_DRAWING_TOOLS

/** How far an ellipse's saved chords may lie from the curve, page mm (`measureVerticesOfChain`). */
export const PDF_SKETCH_ELLIPSE_CHORD_MM = 0.05
/** The most chords one half-ellipse is saved as. */
export const PDF_SKETCH_ELLIPSE_MAX_CHORDS = 64

/**
 * The session policy of a kind: an area or perimeter draws closed loops that may nest (A5);
 * a polylength or polyline one open line. A polygon or cloud draws closed chains without loop
 * assembly, so an outline may cross itself as the drawing tools allow (N2); an open one is said in
 * the outline's words (`SHAPE_OPEN_MESSAGE`). Sketch dimensions are on in all.
 */
export function pdfSketchPolicy(kind: PdfSketchKind): SketchPolicy {
  if (kind === 'polygon' || kind === 'cloud') {
    const base: SketchPolicy = {
      tools: PDF_SKETCH_TOOLS,
      openChains: false,
      closedLoopsRequired: false,
      nesting: false,
    }
    return { ...base, validate: (chains) => shapeLoopValidation(base, chains) }
  }
  return isSketchLoopKind(kind)
    ? { tools: PDF_SKETCH_TOOLS, openChains: false, closedLoopsRequired: true, nesting: true }
    : { tools: PDF_SKETCH_TOOLS, openChains: true, closedLoopsRequired: false, nesting: false }
}

/** The builder's chain checks of a polygon's or cloud's session, an open chain in its words. */
function shapeLoopValidation(base: SketchPolicy, chains: readonly SketchChain[]): SketchValidation {
  const validation = validateSketch(base, chains.map(closedWhereEndsMeet))
  return {
    ...validation,
    issues: validation.issues.map((issue) =>
      issue.kind === 'open-not-allowed' ? { ...issue, message: SHAPE_OPEN_MESSAGE } : issue,
    ),
  }
}

/** Sketch chains of saved vertices (ids from `newId`; a loop is closed, a line open). */
export function sketchChainOf(
  vertices: readonly PdfMeasureVertex[],
  closed: boolean,
  newId: () => string,
): SketchChain {
  const chain = closed ? vertices : openChain(vertices)
  return { id: newId(), vertices: sketchVerticesOf(chain, newId), closed }
}

/**
 * The chains of a chain measurement: an area's or perimeter's loops in their saved order;
 * a polylength's one line (closed when its last point repeats its first, as drawn closed).
 */
export function pdfSketchChains(markup: PdfMarkup, newId: () => string): SketchChain[] {
  switch (markup.kind) {
    case 'measure-polylength': {
      const points = markup.geometry.points
      const first = points[0]
      const last = points.at(-1)
      const closed =
        points.length > 3 && !!first && !!last && first.x === last.x && first.y === last.y
      return [sketchChainOf(closed ? points.slice(0, -1) : points, closed, newId)]
    }
    case 'measure-area':
    case 'measure-perimeter':
    case 'zone':
      return markup.geometry.loops.map((loop) => sketchChainOf(loop, true, newId))
    // pdf-edit-nodes.md, N2: a polyline's one line, a polygon's or cloud's one outline.
    case 'polyline':
      return [sketchChainOf(markup.geometry.points, false, newId)]
    case 'polygon':
    case 'cloud':
      return [sketchChainOf(markup.geometry.points, true, newId)]
    // A polygon link's hotspot, one outline as a polygon's.
    case 'link':
      return markup.geometry.shape === 'polygon'
        ? [sketchChainOf(markup.geometry.points, true, newId)]
        : []
    default:
      return []
  }
}

/** What joins a half-ellipse's start vertex id and a chord's number in a chord vertex's id. */
const CHORD_ID = '~'

/**
 * The chain's vertices with every half-ellipse replaced by straight chords and every spline by arcs
 * (the PDF saves arcs only: `splineToArcs`, ends exact); the same array when it holds neither.
 */
export function withEllipsesAsChords(chain: SketchChain): readonly SketchVertex[] {
  if (!chain.vertices.some((v) => v.curve?.kind === 'half-ellipse' || v.curve?.kind === 'spline'))
    return chain.vertices
  const out: SketchVertex[] = []
  for (const segment of chainSegments(chain)) {
    const start = segment.start
    if (segment.curve?.kind === 'spline') {
      const pieces = splineToArcs(worldSpline(segment.start, segment.end, segment.curve))
      pieces.forEach((piece, i) => {
        out.push({
          id: i === 0 ? start.id : `${start.id}${CHORD_ID}s${i}`,
          x: piece.start.x,
          y: piece.start.y,
          ...(piece.bulge !== 0 ? { curve: { kind: 'arc' as const, bulge: piece.bulge } } : {}),
        })
      })
      if (!pieces.length) out.push({ id: start.id, x: start.x, y: start.y })
      continue
    }
    if (segment.curve?.kind !== 'half-ellipse') {
      out.push(start)
      continue
    }
    out.push({ id: start.id, x: start.x, y: start.y })
    const chords = flattenCurve(
      { start: segment.start, end: segment.end, curve: segment.curve },
      PDF_SKETCH_ELLIPSE_CHORD_MM,
      PDF_SKETCH_ELLIPSE_MAX_CHORDS,
    )
    chords.slice(0, -1).forEach((point, i) => {
      out.push({ id: `${start.id}${CHORD_ID}${i}`, x: point.x, y: point.y })
    })
  }
  // An open chain's last vertex starts no segment.
  const last = chain.vertices.at(-1)
  if (!chain.closed && last) out.push(last)
  return out
}

/**
 * The saved vertices of a sketch chain (an open chain bends nowhere past its end; half-ellipses as
 * chords, `withEllipsesAsChords`).
 */
export function measureVerticesOfChain(chain: SketchChain): PdfMeasureVertex[] {
  const vertices = measureVerticesOf(withEllipsesAsChords(chain))
  return chain.closed ? vertices : openChain(vertices)
}

// ── Values per segment: a Linear's justification (B13) and edge tags (ET5) ──────────────────

/**
 * What a session keeps of a measurement's values per segment: a Linear's segment justifications and
 * the edge tags of a Linear's, area's or perimeter's edges. A sketch vertex has no place for them,
 * so they are held beside the session by the ids of each segment's two vertices as the session
 * began (and its two points, for an area the region repair redrew), and put back on Finish
 * (`withSketchSides`, `withSketchLoopSides`).
 */
export interface PdfSketchSides {
  /** The measurement's justification: what a segment without a value follows (Linear only). */
  item: PdfBandJustification
  /** Each segment at the start: its vertices' ids and points and its own values. */
  segments: readonly PdfSketchSegmentValues[]
}

/** One segment of a session as it began, with its own values. */
export interface PdfSketchSegmentValues {
  start: string
  end: string
  /** Its end points as the session began (page mm). */
  from?: Point2
  to?: Point2
  /** Its own justification (a Linear's; absent: the measurement's). */
  justification?: PdfBandJustification
  /** Its edge tags (absent: untagged). */
  edgeTags?: PdfEdgeTags
  /** Its field values (absent: none). They go wherever its tags go. */
  fields?: PdfFieldValues
  /** A Linear's segment values (absent: the Linear's own). */
  segment?: PdfLinearSegment
}

/** What `segmentValuesBack` gives a segment. */
type SegmentValues = {
  justification?: PdfBandJustification
  edgeTags?: PdfEdgeTags
  fields?: PdfFieldValues
  segment?: PdfLinearSegment
}

/** A segment entry's values, only those it holds. */
const valuesOfEntry = (segment: PdfSketchSegmentValues): SegmentValues => ({
  ...(segment.justification ? { justification: segment.justification } : {}),
  ...(segment.edgeTags ? { edgeTags: segment.edgeTags } : {}),
  ...(segment.fields ? { fields: segment.fields } : {}),
  ...(segment.segment ? { segment: segment.segment } : {}),
})

/**
 * The values per segment of `markup` over `chains`, its session chains (`pdfSketchChains`: a
 * Linear's one line in the order of its points, an area's or perimeter's loops in their saved
 * order); `item` is a Linear's justification. Null for another kind, and for an area or perimeter
 * with no tagged edge.
 */
export function pdfSketchSides(
  markup: PdfMarkup,
  chains: readonly SketchChain[],
  item: PdfBandJustification,
): PdfSketchSides | null {
  const own = (vertex: PdfMeasureVertex | undefined) => ({
    ...(vertex?.justification ? { justification: vertex.justification } : {}),
    ...(vertex?.edgeTags ? { edgeTags: vertex.edgeTags } : {}),
    ...(vertex?.fields ? { fields: vertex.fields } : {}),
    ...(vertex?.segment ? { segment: vertex.segment } : {}),
  })
  const segmentsOf = (chain: SketchChain, vertices: readonly PdfMeasureVertex[]) =>
    chainSegments(chain).map(
      (segment): PdfSketchSegmentValues => ({
        start: segment.startVertexId,
        end: segment.endVertexId,
        from: { x: segment.start.x, y: segment.start.y },
        to: { x: segment.end.x, y: segment.end.y },
        ...own(vertices[segment.index]),
      }),
    )
  if (markup.kind === 'measure-polylength') {
    const chain = chains[0]
    return chain ? { item, segments: segmentsOf(chain, markup.geometry.points) } : null
  }
  if (markup.kind !== 'measure-area' && markup.kind !== 'measure-perimeter') return null
  const loops = markup.geometry.loops
  if (!loops.some((loop) => loop.some((vertex) => vertex.edgeTags || vertex.fields))) return null
  return {
    item,
    segments: chains.flatMap((chain, index) =>
      loops[index] ? segmentsOf(chain, loops[index]) : [],
    ),
  }
}

/** The session's segments as they began, as source edges holding values (`edgeValuesByPlace`). */
const sourceEdges = (sides: PdfSketchSides) =>
  sides.segments.flatMap((segment) =>
    segment.from && segment.to && (segment.edgeTags || segment.fields || segment.segment)
      ? [
          {
            vertices: [
              {
                ...segment.from,
                ...(segment.edgeTags ? { edgeTags: segment.edgeTags } : {}),
                ...(segment.fields ? { fields: segment.fields } : {}),
                ...(segment.segment ? { segment: segment.segment } : {}),
              },
              segment.to,
            ],
            closed: false,
          },
        ]
      : [],
  )

/**
 * The values a segment from vertex `start` to vertex `end` takes back (ids as in `sides`; `points`
 * its two points, for a segment of new vertices). A segment between the same two vertices keeps its
 * values; run the other way it keeps its tags and its side, Left and Right swapped. A segment with
 * one of them (a piece of a split, a segment whose other end was replaced or removed) takes the
 * justification of the segment that started at its start vertex, else of the one that ended at its
 * end vertex, and the tags of both (ET6: two edges merged keep the union). Of new vertices only, it
 * takes the tags of a segment it lies on (the region repair's pieces). **A segment drawn inside the
 * session has no value of its own.** Field values go as the tags go (two merged: a list united,
 * another value the first segment's). Segment values go with the segment too, but two merged keep
 * the first's whole, never a union.
 */
function segmentValuesBack(
  start: string | undefined,
  end: string | undefined,
  points: readonly [PdfMeasureVertex, PdfMeasureVertex] | null,
  sides: PdfSketchSides,
): SegmentValues {
  // A chord of a half-ellipse saved as chords (`withEllipsesAsChords`: ids `<start>~<n>`) takes
  // the values of the half-ellipse's segment.
  if (start?.includes(CHORD_ID) || end?.includes(CHORD_ID)) {
    const owner = start?.split(CHORD_ID)[0]
    const segment = sides.segments.find((s) => s.start === owner)
    return segment ? valuesOfEntry(segment) : {}
  }
  const along = sides.segments.find((s) => s.start === start && s.end === end)
  if (along) return valuesOfEntry(along)
  const against = sides.segments.find((s) => s.start === end && s.end === start)
  if (against) {
    const swapped = swappedBandJustification(against.justification ?? sides.item)
    return {
      justification: swapped === sides.item ? undefined : swapped,
      edgeTags: against.edgeTags,
      ...(against.fields ? { fields: against.fields } : {}),
      ...(against.segment ? { segment: against.segment } : {}),
    }
  }
  const from = sides.segments.find((s) => s.start === start)
  const to = sides.segments.find((s) => s.end === end)
  if (from || to) {
    const fields = unionEdgeFields(from?.fields, to?.fields)
    return {
      justification: (from ?? to)?.justification,
      edgeTags: unionEdgeTags(from?.edgeTags, to?.edgeTags),
      ...(fields ? { fields } : {}),
      ...((from ?? to)?.segment ? { segment: (from ?? to)?.segment } : {}),
    }
  }
  if (!points) return {}
  const placed = edgeValuesByPlace(points[0], points[1], points[0].bulge, sourceEdges(sides))
  return placed ?? {}
}

/**
 * `geometry`, the polylength Finish makes of `chain`, with the segments' values the session began
 * with (`sides`, `segmentValuesBack`). The session's Mirror keeps the values, so it is not the
 * place to mirror a band of mixed justifications (Mirror on the measurement is).
 */
export function withSketchSides(
  geometry: PdfMeasurePolylengthGeometry,
  chain: SketchChain,
  sides: PdfSketchSides,
): PdfMeasurePolylengthGeometry {
  // Index-aligned with `geometry.points` (a closed line's repeated first point comes after them).
  const vertices = withEllipsesAsChords(chain)
  const count = vertices.length
  const values = geometry.points
    .slice(0, -1)
    .map((_, index) =>
      segmentValuesBack(vertices[index]?.id, vertices[(index + 1) % count]?.id, null, sides),
    )
  return {
    ...geometry,
    points: geometry.points.map((vertex, index) =>
      withEdgeFields(
        bandVertex(
          vertex,
          values[index]?.justification,
          values[index]?.edgeTags ?? null,
          values[index]?.fields ?? null,
          values[index]?.segment ?? null,
        ),
        values[index]?.fields,
      ),
    ),
  }
}

/**
 * `geometry`, the loops Finish makes of `chains` (an area or perimeter), with the edge tags the
 * session began with (`sides`, `segmentValuesBack`). Loops are matched to their chains by order;
 * loops the region repair redrew take the tags of the segments they lie on.
 */
export function withSketchLoopSides(
  geometry: PdfMeasureRegionGeometry,
  chains: readonly SketchChain[],
  sides: PdfSketchSides,
): PdfMeasureRegionGeometry {
  const sessions = chains.map(withEllipsesAsChords)
  const aligned =
    sessions.length === geometry.loops.length &&
    sessions.every((vertices, index) => vertices.length === geometry.loops[index].length)
  const current = aligned ? [] : currentSourceEdges(chains, sides)
  return {
    ...geometry,
    loops: geometry.loops.map((loop, l) =>
      loop.map((vertex, index) => {
        const next = loop[(index + 1) % loop.length]
        const ids = aligned ? sessions[l] : null
        const { edgeTags, fields } = ids
          ? segmentValuesBack(
              ids[index]?.id,
              ids[(index + 1) % ids.length]?.id,
              [vertex, next],
              sides,
            )
          : (edgeValuesByPlace(vertex, next, vertex.bulge, current) ?? {})
        return withEdgeValues(vertex, { edgeTags, fields })
      }),
    ),
  }
}

/**
 * The session's segments as they are now, as source edges holding the values Finish gives them: a
 * region the repair redrew is matched by place, and an edge moved in the session lies where it is
 * now, not where `PdfSketchSegmentValues.from` says it began. What an Inspector row reads (by the
 * segment's vertices, `pdfSketchSegmentFields`) is then what Finish saves.
 */
function currentSourceEdges(chains: readonly SketchChain[], sides: PdfSketchSides) {
  return chains.flatMap((chain) =>
    chainSegments(chain).map((segment) => {
      const [from, to] = segmentPoints(segment)
      return {
        vertices: [withEdgeValues(from, currentSegmentValues(segment, sides)), to],
        closed: false,
      }
    }),
  )
}

// ── Edge tags edited in the session ────────────────────────────────

/** A segment of the session's chains: its chain and the vertex it starts from. */
export interface PdfSketchSegmentRef {
  chainId: string
  startVertexId: string
}

/** Values per segment for a session that began with none (an area without a tagged edge). */
export const emptyPdfSketchSides = (item: PdfBandJustification = 'center'): PdfSketchSides => ({
  item,
  segments: [],
})

/** The segment `ref` of `chains`, or undefined. */
function sketchSegmentOf(chains: readonly SketchChain[], ref: PdfSketchSegmentRef) {
  const chain = chains.find((candidate) => candidate.id === ref.chainId)
  return chain && chainSegments(chain).find((s) => s.startVertexId === ref.startVertexId)
}

type SessionSegment = ReturnType<typeof chainSegments>[number]

/** A session segment's two points as saved vertices (an arc's bulge on the first). */
const segmentPoints = (segment: SessionSegment): [PdfMeasureVertex, PdfMeasureVertex] => {
  const [a, b] = measureVerticesOf([
    { ...segment.start, ...(segment.curve ? { curve: segment.curve } : {}) },
    segment.end,
  ])
  return [a, b]
}

/** The values a session segment carries now: what Finish gives it (`segmentValuesBack`). */
const currentSegmentValues = (segment: SessionSegment, sides: PdfSketchSides | null | undefined) =>
  sides
    ? segmentValuesBack(segment.startVertexId, segment.endVertexId, segmentPoints(segment), sides)
    : {}

/**
 * The values segment `ref` carries now, as Finish would save them (justification, edge tags,
 * fields, a Linear's segment values; empty: none, or no such segment). Simplify compares two of
 * them.
 */
export function pdfSketchSegmentValues(
  sides: PdfSketchSides | null | undefined,
  chains: readonly SketchChain[],
  ref: PdfSketchSegmentRef,
): Readonly<SegmentValues> {
  const segment = sketchSegmentOf(chains, ref)
  return segment ? currentSegmentValues(segment, sides) : {}
}

/**
 * Segment `ref` as Finish saves it, each piece's two points (an arc's bulge on the first): one
 * piece, or a half-ellipse's chords (`withEllipsesAsChords`). None: no such segment.
 */
export function pdfSketchSegmentPieces(
  chains: readonly SketchChain[],
  ref: PdfSketchSegmentRef,
): [PdfMeasureVertex, PdfMeasureVertex][] {
  const chain = chains.find((candidate) => candidate.id === ref.chainId)
  if (!chain) return []
  const ids = withEllipsesAsChords(chain)
  const vertices = measureVerticesOf(ids)
  return ids.flatMap((vertex, index): [PdfMeasureVertex, PdfMeasureVertex][] => {
    if (vertex.id.split(CHORD_ID)[0] !== ref.startVertexId) return []
    const a = vertices[index]
    const b = vertices[index + 1 < ids.length ? index + 1 : chain.closed ? 0 : index]
    // An open chain's last vertex starts nothing; an ellipse's first chord lies on its start.
    return a.x === b.x && a.y === b.y ? [] : [[a, b]]
  })
}

/**
 * The edge tags segment `ref` carries now, as Finish would save them (undefined: untagged, or no
 * such segment).
 */
export function pdfSketchSegmentTags(
  sides: PdfSketchSides | null | undefined,
  chains: readonly SketchChain[],
  ref: PdfSketchSegmentRef,
): PdfEdgeTags | undefined {
  const segment = sketchSegmentOf(chains, ref)
  return segment ? tagsOfFields(currentSegmentValues(segment, sides).fields) : undefined
}

/**
 * The field values segment `ref` carries now, as Finish would save them (undefined: none, or no such
 * segment).
 */
export function pdfSketchSegmentFields(
  sides: PdfSketchSides | null | undefined,
  chains: readonly SketchChain[],
  ref: PdfSketchSegmentRef,
): Readonly<PdfFieldValues> | undefined {
  const segment = sketchSegmentOf(chains, ref)
  return segment ? currentSegmentValues(segment, sides).fields : undefined
}

/** The vertices segment `ref` runs between now; null: no such segment. */
export function pdfSketchSegmentEnds(
  chains: readonly SketchChain[],
  ref: PdfSketchSegmentRef,
): { start: string; end: string } | null {
  const segment = sketchSegmentOf(chains, ref)
  return segment ? { start: segment.startVertexId, end: segment.endVertexId } : null
}

/**
 * Whether segment `ref` bounds a hole (a hole's edges stay vertical): its chain lies at odd depth
 * among the session's chains, as they are drawn. An open chain counts as closed for this, so the
 * answer holds while the sketch is invalid.
 */
export function pdfSketchSegmentOnHole(
  chains: readonly SketchChain[],
  ref: PdfSketchSegmentRef,
): boolean {
  const at = chains.findIndex((chain) => chain.id === ref.chainId)
  return at >= 0 && !isOuterLoop(chains.map(measureVerticesOfChain), at)
}

/**
 * The edge tags among an edge's field values: its tags fields, the values that are lists (a copies
 * field never applies to edges); undefined: none.
 */
const tagsOfFields = (fields: Readonly<PdfFieldValues> | undefined): PdfEdgeTags | undefined =>
  tidyEdgeTags(
    Object.fromEntries(
      Object.entries(fields ?? {}).filter((entry): entry is [string, string[]] =>
        Array.isArray(entry[1]),
      ),
    ),
  )

/** `fields` with its tags (the lists) replaced by `tags`; undefined when nothing is left. */
const fieldsWithTags = (
  fields: Readonly<PdfFieldValues> | undefined,
  tags: Readonly<PdfEdgeTags> | undefined,
): PdfFieldValues | undefined => {
  const rest = Object.entries(fields ?? {}).filter(([, value]) => !Array.isArray(value))
  const next: PdfFieldValues = { ...Object.fromEntries(rest), ...structuredClone(tags ?? {}) }
  return Object.keys(next).length ? next : undefined
}

/**
 * `sides` with segment `segment`'s own values set: an entry by its current vertices and points,
 * first, so it wins over older entries that share one of its vertices; an older entry of the same
 * two vertices (either way) is replaced. Its justification and its old edge tags are kept.
 */
function withSegmentEntry(
  sides: PdfSketchSides,
  segment: SessionSegment,
  fields: PdfFieldValues | undefined,
): PdfSketchSides {
  const { justification, edgeTags, segment: held } = currentSegmentValues(segment, sides)
  const [from, to] = segmentPoints(segment)
  const start = segment.startVertexId
  const end = segment.endVertexId
  const entry: PdfSketchSegmentValues = {
    start,
    end,
    from: { x: from.x, y: from.y },
    to: { x: to.x, y: to.y },
    ...(justification ? { justification } : {}),
    ...(edgeTags ? { edgeTags } : {}),
    ...(fields ? { fields } : {}),
    ...(held ? { segment: held } : {}),
  }
  return {
    ...sides,
    segments: [
      entry,
      ...sides.segments.filter(
        (s) => !((s.start === start && s.end === end) || (s.start === end && s.end === start)),
      ),
    ],
  }
}

/**
 * `sides` holding exactly the segments of `chains`, each with the values it carries now: one entry per
 * segment, none for a segment gone. An edit of one segment's values starts from this, as `sides` may
 * hold only what was edited (an area that began with none) or the whole edge a piece came from, whose
 * entries would otherwise speak for a neighbour run the other way, or for the edge joined again.
 */
function settledSides(
  sides: PdfSketchSides | null | undefined,
  chains: readonly SketchChain[],
): PdfSketchSides {
  const before = sides ?? emptyPdfSketchSides()
  const segments = chains.flatMap(chainSegments)
  const pairs = new Set(segments.map((s) => `${s.startVertexId}>${s.endVertexId}`))
  const held = (entry: PdfSketchSegmentValues) =>
    pairs.has(`${entry.start}>${entry.end}`) || pairs.has(`${entry.end}>${entry.start}`)
  const entries = segments.flatMap((segment) => {
    const { startVertexId: start, endVertexId: end } = segment
    const own = before.segments.some(
      (s) => (s.start === start && s.end === end) || (s.start === end && s.end === start),
    )
    return own
      ? []
      : withSegmentEntry(before, segment, currentSegmentValues(segment, before).fields).segments[0]
  })
  return { ...before, segments: [...entries, ...before.segments.filter(held)] }
}

/**
 * `sides` with the tags of segments `refs` passed through `change` (their tags now), or null when
 * no segment's tags changed. A tag edit of the session: kept by the session until Finish saves it.
 * The tags are the segment's values of tags fields (F10, F11), by field id, beside its other field
 * values, which stay.
 */
export function withSketchSegmentTags(
  sides: PdfSketchSides | null | undefined,
  chains: readonly SketchChain[],
  refs: readonly PdfSketchSegmentRef[],
  change: (tags: PdfEdgeTags | undefined) => PdfEdgeTags | undefined,
): PdfSketchSides | null {
  let next = settledSides(sides, chains)
  let changed = false
  for (const ref of refs) {
    const segment = sketchSegmentOf(chains, ref)
    if (!segment) continue
    const { fields } = currentSegmentValues(segment, next)
    const tags = tagsOfFields(fields)
    const after = tidyEdgeTags(change(tags))
    if (JSON.stringify(tags) === JSON.stringify(after)) continue
    next = withSegmentEntry(next, segment, fieldsWithTags(fields, after))
    changed = true
  }
  return changed ? next : null
}

/**
 * `sides` with the field values of segments `refs` passed through `change` (their values now), or
 * null when no segment's changed: a value typed in the Inspector during the session, kept until
 * Finish saves it, as `withSketchSegmentTags`. A segment gone since is skipped.
 */
export function withSketchSegmentFields(
  sides: PdfSketchSides | null | undefined,
  chains: readonly SketchChain[],
  refs: readonly PdfSketchSegmentRef[],
  change: (fields: Readonly<PdfFieldValues> | undefined) => PdfFieldValues | undefined,
): PdfSketchSides | null {
  let next = settledSides(sides, chains)
  let changed = false
  for (const ref of refs) {
    const segment = sketchSegmentOf(chains, ref)
    if (!segment) continue
    const { fields } = currentSegmentValues(segment, next)
    const after = tidyEdgeFields(change(fields))
    if (JSON.stringify(tidyEdgeFields(fields)) === JSON.stringify(after)) continue
    next = withSegmentEntry(next, segment, after)
    changed = true
  }
  return changed ? next : null
}

/**
 * `sides` with segments `refs` of `chains` holding no values of their own (no tags, fields,
 * justification or segment values), the others keeping what they carry now: the lines Connect and
 * Close gaps add. A new line may run between vertices an earlier edge ran between, or start where
 * one started, and would otherwise take that edge's values (`segmentValuesBack`). Null when `sides`
 * is none (nothing to take) or no ref is a segment.
 */
export function withSketchSegmentsPlain(
  sides: PdfSketchSides | null | undefined,
  chains: readonly SketchChain[],
  refs: readonly PdfSketchSegmentRef[],
): PdfSketchSides | null {
  if (!sides) return null
  let next = settledSides(sides, chains)
  let changed = false
  for (const ref of refs) {
    const segment = sketchSegmentOf(chains, ref)
    if (!segment) continue
    const [from, to] = segmentPoints(segment)
    const { startVertexId: start, endVertexId: end } = segment
    next = {
      ...next,
      segments: [
        { start, end, from: { x: from.x, y: from.y }, to: { x: to.x, y: to.y } },
        ...next.segments.filter(
          (s) => !((s.start === start && s.end === end) || (s.start === end && s.end === start)),
        ),
      ],
    }
    changed = true
  }
  return changed ? next : null
}

/**
 * `sides` after a drawing tool's step turned `before` into `after`: every segment it drew (a pair
 * of vertices `before` had no segment between, with a vertex `before` did not have) takes `tags`
 * (values of tags fields, F10), as the Area tool's edges take its chip's (ET7). Null when nothing
 * was drawn or `tags` is none.
 */
export function withDrawnSegmentTags(
  sides: PdfSketchSides | null | undefined,
  before: readonly SketchChain[],
  after: readonly SketchChain[],
  tags: PdfEdgeTags | undefined,
): PdfSketchSides | null {
  if (!tidyEdgeTags(tags)) return null
  const vertices = new Set(before.flatMap((chain) => chain.vertices.map((v) => v.id)))
  const pairs = new Set(
    before.flatMap((chain) =>
      chainSegments(chain).map((s) => `${s.startVertexId}>${s.endVertexId}`),
    ),
  )
  let next = sides ?? emptyPdfSketchSides()
  let changed = false
  for (const chain of after)
    for (const segment of chainSegments(chain)) {
      const { startVertexId: start, endVertexId: end } = segment
      if (pairs.has(`${start}>${end}`) || pairs.has(`${end}>${start}`)) continue
      if (vertices.has(start) && vertices.has(end)) continue
      next = withSegmentEntry(next, segment, fieldsWithTags(undefined, tags))
      changed = true
    }
  return changed ? next : null
}

export type PdfSketchValidation =
  | { status: 'valid'; geometry: PdfMarkupGeometry }
  | { status: 'invalid'; issues: string[] }

/**
 * The markup geometry of the session's chains, or why they are not one: an area or perimeter needs
 * closed, simple loops that make a filled region (A5, `assembleLoops`); a polylength one line of
 * two points at least (a closed one repeats its first point).
 */
export function validatePdfSketch(
  kind: PdfSketchKind,
  chains: readonly SketchChain[],
): PdfSketchValidation {
  if (!chains.length) return { status: 'invalid', issues: [NOTHING_TO_FINISH_MESSAGE] }
  if (isPdfSketchShapeKind(kind)) return validateShapeSketch(kind, chains)
  if (kind === 'measure-polylength') {
    if (chains.length > 1) return { status: 'invalid', issues: [POLYLENGTH_ONE_LINE_MESSAGE] }
    const geometry = polylengthGeometry(measureVerticesOfChain(chains[0]), chains[0].closed)
    return geometry
      ? { status: 'valid', geometry }
      : { status: 'invalid', issues: [POLYLENGTH_MINIMUM_MESSAGE] }
  }
  if (chains.some((c) => !c.closed)) return { status: 'invalid', issues: [OPEN_LOOP_MESSAGE] }
  const loops = assembleLoops(chains.map(measureVerticesOfChain))
  return loops.status === 'valid' ? loops : { status: 'invalid', issues: loops.issues }
}

/**
 * A polyline's, polygon's or cloud's geometry of the session's chains: a polyline one line of two
 * points at least (a closed one repeats its first point, as a Linear's); a polygon or cloud one
 * closed outline of three points at least, a cloud's curves as straight chords (Q2). Only `points`:
 * the caller keeps the markup's other geometry (a cloud's scallop).
 */
function validateShapeSketch(
  kind: PdfSketchShapeKind,
  chains: readonly SketchChain[],
): PdfSketchValidation {
  const chain = chains[0]
  if (kind === 'polyline') {
    if (chains.length > 1) return { status: 'invalid', issues: [POLYLINE_ONE_LINE_MESSAGE] }
    const geometry = polylengthGeometry(measureVerticesOfChain(chain), chain.closed)
    return geometry
      ? { status: 'valid', geometry }
      : { status: 'invalid', issues: [POLYLENGTH_MINIMUM_MESSAGE] }
  }
  if (chains.length > 1) return { status: 'invalid', issues: [SHAPE_ONE_LOOP_MESSAGE] }
  const outline = closedWhereEndsMeet(chain)
  if (!outline.closed) return { status: 'invalid', issues: [SHAPE_OPEN_MESSAGE] }
  const points =
    kind === 'cloud'
      ? loopVertices(chordPointsOfChain(outline))
      : loopVertices(measureVerticesOfChain(outline))
  if (points.length < 3) return { status: 'invalid', issues: [LOOP_MINIMUM_MESSAGE] }
  return { status: 'valid', geometry: { points } as PdfMarkupGeometry }
}

/**
 * `chain` closed when it is open and its last point lies on its first (an outline opened by a
 * deleted edge and drawn shut again), as the region analysis takes such a chain for a loop;
 * otherwise `chain` itself.
 */
export function closedWhereEndsMeet(chain: SketchChain): SketchChain {
  const first = chain.vertices[0]
  const last = chain.vertices.at(-1)
  if (chain.closed || chain.vertices.length < 4 || !first || !last) return chain
  if (Math.hypot(first.x - last.x, first.y - last.y) > NUMERIC_TOLERANCE_MM) return chain
  return { ...chain, vertices: chain.vertices.slice(0, -1), closed: true }
}

/**
 * A closed chain's points with every curve as straight chords no farther than
 * `PDF_SKETCH_ELLIPSE_CHORD_MM` from it (a cloud saves straight points only).
 */
export function chordPointsOfChain(chain: SketchChain): Point2[] {
  const out: Point2[] = []
  for (const segment of chainSegments(chain)) {
    out.push({ x: segment.start.x, y: segment.start.y })
    if (!segment.curve) continue
    const chords = flattenCurve(
      { start: segment.start, end: segment.end, curve: segment.curve },
      PDF_SKETCH_ELLIPSE_CHORD_MM,
      PDF_SKETCH_ELLIPSE_MAX_CHORDS,
    )
    for (const point of chords.slice(1, -1)) out.push({ x: point.x, y: point.y })
  }
  return out
}

// ── Live validation ───────────────────────────────────────

/**
 * The PDF's own rule over chains the builder's loop analysis accepts: the geometry of the kind, or
 * its issues. `validatePdfSketch`: the filled-region rule for areas and perimeters (loops nested by
 * depth), one line for a polylength.
 */
export type PdfSketchRule = (
  kind: PdfSketchKind,
  chains: readonly SketchChain[],
) => PdfSketchValidation

/** The session's state as Finish would see it, checked after every change. */
export interface PdfSketchCheck {
  valid: boolean
  /** The first problem; '' when valid. */
  message: string
  /** The segments the problem is about (drawn in the error color). */
  offending: SketchSegmentRef[]
  /** Loose ends of open chains where loops are required. */
  looseEnds: Point2[]
  /** What Finish saves when valid. */
  geometry: PdfMarkupGeometry | null
  /**
   * The sketch core's issues when its analysis refuses (Show issue, Fix, the auto-close on Finish);
   * absent when the PDF's own rule refuses or the check passes.
   */
  issues?: readonly SketchIssue[]
  /**
   * What Finish repairs in a valid check (touching holes merged, a hole at the edge made a notch),
   * one sentence each; absent when nothing is repaired.
   */
  repairs?: string[]
}

const chainRefs = (chain: SketchChain): SketchSegmentRef[] =>
  chainSegments(chain).map((s) => ({ chainId: chain.id, startVertexId: s.startVertexId }))

/**
 * The chains the PDF rule's message is about: the extra lines of a polylength or polyline, the extra
 * outlines of a polygon or cloud. A region's problems are
 * the builder's analysis's (crossing, touching, overlapping loops), highlighted by it already.
 */
function ruleOffending(
  kind: PdfSketchKind,
  chains: readonly SketchChain[],
  message: string,
): SketchChain[] {
  if (!isSketchLoopKind(kind) || isPdfSketchShapeKind(kind))
    return message === POLYLENGTH_ONE_LINE_MESSAGE ||
      message === POLYLINE_ONE_LINE_MESSAGE ||
      message === SHAPE_ONE_LOOP_MESSAGE
      ? chains.slice(1)
      : []
  return []
}

/**
 * The live check of a session (A3): the builder's analysis of the kind's policy first (closed
 * loops, crossing, touching and shared segments, zero lengths, with the offending segments), then
 * the PDF's `rule` on what it accepts. The first problem is shown in the bar and Finish is
 * disabled while it stands. `sides`: an edited measurement's values per segment (a Linear's
 * justifications, every edge's tags), put back on the geometry (`withSketchSides`,
 * `withSketchLoopSides`).
 */
export function checkPdfSketch(
  kind: PdfSketchKind,
  chains: readonly SketchChain[],
  rule: PdfSketchRule = validatePdfSketch,
  sides?: PdfSketchSides | null,
): PdfSketchCheck {
  const analysis = validateSketch(pdfSketchPolicy(kind), chains)
  if (!analysis.valid) {
    const repaired = repairedSketch(kind, chains, analysis.issues)
    if (repaired)
      return repaired.geometry
        ? { ...repaired, geometry: withSides(kind, repaired.geometry, chains, sides) }
        : repaired
    return {
      valid: false,
      message: analysis.issues[0]?.message ?? 'The sketch is not valid',
      offending: analysis.offending,
      looseEnds: analysis.looseEnds,
      geometry: null,
      issues: analysis.issues,
    }
  }
  // A region's rule takes the loops the analysis assembled: open chains whose ends meet (a gap
  // closed by Trim/Extend, a line drawn to the other end) are a loop, as the analysis said.
  const loops = isSketchLoopKind(kind) ? analysis.analysis?.loops : undefined
  const checked: readonly SketchChain[] = loops
    ? loops.map(({ loop }) => ({ id: loop.id, vertices: loop.vertices, closed: true }))
    : chains
  const own = rule(kind, checked)
  if (own.status === 'valid') {
    // A Linear's segments take their justifications back (B13), every edge its tags (ET5).
    const geometry = withSides(kind, own.geometry, checked, sides)
    return { valid: true, message: '', offending: [], looseEnds: [], geometry }
  }
  const message = own.issues[0] ?? 'The sketch is not valid'
  return {
    valid: false,
    message,
    offending: ruleOffending(kind, chains, message).flatMap(chainRefs),
    looseEnds: [],
    geometry: null,
  }
}

/** `geometry` with the session's values per segment put back (`sides`; none: as it is). */
function withSides(
  kind: PdfSketchKind,
  geometry: PdfMarkupGeometry,
  chains: readonly SketchChain[],
  sides: PdfSketchSides | null | undefined,
): PdfMarkupGeometry {
  if (!sides) return geometry
  if (kind === 'measure-polylength' && 'points' in geometry)
    return withSketchSides(geometry as PdfMeasurePolylengthGeometry, chains[0], sides)
  if ('loops' in geometry)
    return withSketchLoopSides(geometry as PdfMeasureRegionGeometry, chains, sides)
  return geometry
}

/** The builder's issues the region repair can answer: loops that meet or touch. */
const REPAIRABLE_ISSUES: ReadonlySet<string> = new Set([
  'crossing',
  'touching',
  'overlap',
  'branch',
])

/**
 * The check of closed loops the builder refuses only because they touch, share a segment or meet an
 * edge, when the region repair makes one valid region of them: valid, with the repaired loops as
 * what Finish saves and the repairs said; null when that does not apply.
 */
function repairedSketch(
  kind: PdfSketchKind,
  chains: readonly SketchChain[],
  issues: readonly { kind: string }[],
): PdfSketchCheck | null {
  if (
    isPdfSketchShapeKind(kind) ||
    !isSketchLoopKind(kind) ||
    !chains.length ||
    chains.some((chain) => !chain.closed)
  )
    return null
  if (!issues.length || issues.some((issue) => !REPAIRABLE_ISSUES.has(issue.kind))) return null
  const repair = repairRegionLoops(chains.map(measureVerticesOfChain))
  if (repair.status !== 'repaired') return null
  return {
    valid: true,
    message: '',
    offending: [],
    looseEnds: [],
    geometry: { loops: repair.loops },
    repairs: repair.repairs,
  }
}
