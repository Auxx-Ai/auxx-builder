/**
 * Closed markups as sketch regions and back, shared by the Knife (`area-cut.ts`) and Combine shapes
 * (`combine.ts`).
 *
 * - **Reading (`markupRegionLoops`, `markupRegionInput`):** areas (`measure-area`), perimeters
 *   (`measure-perimeter`) and zones as their loops (several parts and holes); polygons and clouds as
 *   their one loop; a rectangle as its four corners; an ellipse as its outline in arcs
 *   (`ellipseVertices`). As sketch chains, loop `i` is chain `k<i>` and its vertex `j` is `k<i>v<j>`,
 *   bulges as sketch arcs (`bulgeChain`), exact.
 * - **Writing (`writeRegionResult`):** the markup with new loops, of its own kind where it still is
 *   one (CB10, the Knife's rule): a region takes its loops (and an area its hole values); a polygon
 *   or a cloud its one loop (a cloud's arcs flattened); a rectangle stays a rectangle when the loop
 *   is square to it (its rotation kept), else it becomes a polygon with exact arcs, a cloud when
 *   cloudy; an ellipse always becomes such a polygon or cloud. A default subject follows the kind.
 * - **Provenance (`pieceLoops`, `pieceHoleFields`):** each edge of a result keeps the edge tags of the
 *   input edge it is part of (`segmentSources`; a new edge has none); an area's hole keeps the kind
 *   of the input hole it comes from.
 * - **Scale (`withOriginalScale`, CB11):** a measurement whose first point now lies in another scale
 *   than the original's takes the original's scale as its own (`ownScale`), when the original had
 *   none, so no quantity changes scale by the edit.
 *
 * Pure; page mm.
 */
import {
  analyzeLoops,
  isInputSource,
  type RegionLoopSet,
  type SketchChain,
} from '../../geometry/sketch'
import { measurementFirstPoint, measurementScale, scaleAt } from '../measure/scale'
import type { PdfDocument } from '../model/document'
import { edgeValuesOf, withEdgeValues } from '../model/edge-tags'
import { boxCorners, boxToPage, pageToBox } from '../markups/geometry/box'
import {
  defaultMarkupSubject,
  type PdfMarkup,
  type PdfMarkupBox,
  type PdfMeasurementMarkup,
  type Point2,
} from '../model/markup'
import type { PdfFieldValues } from '../model/field'
import type { PdfMeasureVertex } from '../model/measurement'
import { ellipseVertices, flattenBulged } from './convert'
import { bulgeChain, chainBulges } from './line-kinds'

/** The closed markup kinds read as regions (the Knife's and Combine's). */
export const PDF_REGION_MARKUP_KINDS = [
  'measure-area',
  'measure-perimeter',
  'zone',
  'polygon',
  'cloud',
  'rectangle',
  'ellipse',
] as const
export type PdfRegionMarkupKind = (typeof PDF_REGION_MARKUP_KINDS)[number]
export type PdfRegionMarkup = Extract<PdfMarkup, { kind: PdfRegionMarkupKind }>

export const isRegionMarkupKind = (kind: string): kind is PdfRegionMarkupKind =>
  (PDF_REGION_MARKUP_KINDS as readonly string[]).includes(kind)

/** The kinds that hold several parts and holes: areas, perimeters and zones. */
export const PDF_MULTI_REGION_KINDS = ['measure-area', 'measure-perimeter', 'zone'] as const
export type PdfMultiRegionKind = (typeof PDF_MULTI_REGION_KINDS)[number]

export const isMultiRegionKind = (kind: string): kind is PdfMultiRegionKind =>
  (PDF_MULTI_REGION_KINDS as readonly string[]).includes(kind)

const loopChainId = (loop: number) => `k${loop}`
const loopVertexId = (loop: number, index: number) => `k${loop}v${index}`

/** The loop and index of an input vertex id (`loopVertexId`), or null. */
function vertexPlace(id: string): { loop: number; index: number } | null {
  const match = /^k(\d+)v(\d+)$/.exec(id)
  return match ? { loop: Number(match[1]), index: Number(match[2]) } : null
}

/** A region markup's loops as saved vertices (a box markup's outline made from its box). */
export function markupRegionLoops(markup: PdfRegionMarkup): PdfMeasureVertex[][] {
  switch (markup.kind) {
    case 'measure-area':
    case 'measure-perimeter':
    case 'zone':
      return markup.geometry.loops
    case 'polygon':
      return [markup.geometry.points]
    case 'cloud':
      return [markup.geometry.points.map(({ x, y }) => ({ x, y }))]
    case 'rectangle':
      return [boxCorners(markup.geometry.box).map(({ x, y }) => ({ x, y }))]
    case 'ellipse':
      return [ellipseVertices(markup.geometry.box)]
  }
}

/** Loops as closed chains with ids unique across the loops (the region operations need them). */
export const regionChains = (loops: readonly (readonly PdfMeasureVertex[])[]): SketchChain[] =>
  loops.map((loop, index) => {
    const chain = bulgeChain(loopChainId(index), loop, true)
    return {
      ...chain,
      vertices: chain.vertices.map((vertex, at) => ({ ...vertex, id: loopVertexId(index, at) })),
    }
  })

/** A region markup as the region operations' input: its loops as chains (`regionChains`). */
export const markupRegionInput = (markup: PdfRegionMarkup): SketchChain[] =>
  regionChains(markupRegionLoops(markup))

/**
 * A result's loops as saved vertices: each edge with the tags and field values of the input edge it
 * is part of (`segmentSources` into `source`, read as `regionChains`; a new edge has none).
 */
export function pieceLoops(
  piece: RegionLoopSet,
  source: readonly (readonly PdfMeasureVertex[])[],
): PdfMeasureVertex[][] {
  return piece.loops.map((chain) =>
    chainBulges(chain).map((vertex, index) => {
      const from = piece.segmentSources[chain.vertices[index].id]
      if (!from || !isInputSource(from)) return vertex
      const place = vertexPlace(from.startVertexId)
      return withEdgeValues(
        vertex,
        place ? edgeValuesOf(source[place.loop]?.[place.index]) : undefined,
      )
    }),
  )
}

/** The input loop most of `chain`'s segments come from (a whole loop: its own), or -1. */
function loopSource(chain: SketchChain, piece: RegionLoopSet): number {
  const whole = /^k(\d+)$/.exec(chain.id)
  const counts = new Map<number, number>()
  for (const vertex of chain.vertices) {
    const from = piece.segmentSources[vertex.id]
    if (from && isInputSource(from))
      counts.set(from.loopIndex, (counts.get(from.loopIndex) ?? 0) + 1)
  }
  let best = -1
  let most = 0
  for (const [loop, count] of counts)
    if (count > most) {
      best = loop
      most = count
    }
  return best >= 0 ? best : whole ? Number(whole[1]) : -1
}

/** Each loop's nesting depth in a loop set (even: bounds a filled part; odd: a hole). */
export function loopDepths(loops: readonly SketchChain[]): number[] {
  const depths = new Map(
    analyzeLoops(loops.map((chain) => ({ id: chain.id, vertices: chain.vertices }))).loops.map(
      (loop) => [loop.loop.id, loop.depth],
    ),
  )
  return loops.map((chain) => depths.get(chain.id) ?? 0)
}

/**
 * An area piece's hole values (HF6), index-aligned with its loops: a hole keeps those of the input
 * hole it comes from (a hole shared by two pieces keeps them in both); a loop that bounds a filled
 * part keeps null, and so does a hole with none.
 */
export function pieceHoleFields(
  piece: RegionLoopSet,
  values: readonly (PdfFieldValues | null)[],
): (PdfFieldValues | null)[] {
  const depths = loopDepths(piece.loops)
  return piece.loops.map((chain, index) => {
    if (depths[index] % 2 === 0) return null
    const held = values[loopSource(chain, piece)]
    return held ? structuredClone(held) : null
  })
}

/** How far a piece's corner may lie off the rectangle's own axes and still be a rectangle, mm. */
const RECTANGLE_PIECE_TOLERANCE_MM = 0.01

/** The extent of `points`. */
export const pointBounds = (points: readonly Point2[]) => {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity
  for (const point of points) {
    minX = Math.min(minX, point.x)
    minY = Math.min(minY, point.y)
    maxX = Math.max(maxX, point.x)
    maxY = Math.max(maxY, point.y)
  }
  return { minX, minY, maxX, maxY }
}

/**
 * `vertices` without the straight vertices that lie on a line through their neighbours (a merge
 * of two rectangles side by side leaves them on the shared edge's ends). Arcs are kept.
 */
function withoutStraightVertices(vertices: readonly PdfMeasureVertex[]): PdfMeasureVertex[] {
  let out = [...vertices]
  let changed = true
  while (changed && out.length > 3) {
    changed = false
    for (let i = 0; i < out.length; i++) {
      const prev = out[(i - 1 + out.length) % out.length]
      const here = out[i]
      const next = out[(i + 1) % out.length]
      if (prev.bulge || here.bulge) continue
      const span = Math.hypot(next.x - prev.x, next.y - prev.y)
      if (span <= RECTANGLE_PIECE_TOLERANCE_MM) continue
      const off =
        Math.abs((here.x - prev.x) * (next.y - prev.y) - (here.y - prev.y) * (next.x - prev.x)) /
        span
      const along =
        ((here.x - prev.x) * (next.x - prev.x) + (here.y - prev.y) * (next.y - prev.y)) / span
      if (off > RECTANGLE_PIECE_TOLERANCE_MM || along < 0 || along > span) continue
      out = out.filter((_, at) => at !== i)
      changed = true
      break
    }
  }
  return out
}

/**
 * A rectangle piece's box, square to the original (`box`'s rotation kept): four straight sides,
 * each along the box's own x or y within `RECTANGLE_PIECE_TOLERANCE_MM`; null otherwise.
 */
function squarePieceBox(
  box: PdfMarkupBox,
  vertices: readonly PdfMeasureVertex[],
): PdfMarkupBox | null {
  const corners = vertices.length === 4 ? vertices : withoutStraightVertices(vertices)
  if (corners.length !== 4 || corners.some((vertex) => vertex.bulge)) return null
  const local = corners.map((vertex) => pageToBox(box, vertex))
  const tolerance = RECTANGLE_PIECE_TOLERANCE_MM
  const square = local.every((a, index) => {
    const b = local[(index + 1) % local.length]
    return Math.abs(a.x - b.x) <= tolerance || Math.abs(a.y - b.y) <= tolerance
  })
  if (!square) return null
  const { minX, minY, maxX, maxY } = pointBounds(local)
  if (maxX - minX <= tolerance || maxY - minY <= tolerance) return null
  return {
    center: boxToPage(box, { x: (minX + maxX) / 2, y: (minY + maxY) / 2 }),
    widthMm: maxX - minX,
    heightMm: maxY - minY,
    rotationDeg: box.rotationDeg,
  }
}

/**
 * A box markup's piece that is not its own kind: a polygon (arcs kept as bulges), or a cloud when
 * the box is cloudy, its style kept and a default subject renamed to the new kind's.
 */
function boxPieceAsLoop(
  markup: Extract<PdfMarkup, { kind: 'rectangle' | 'ellipse' }>,
  vertices: readonly PdfMeasureVertex[],
): PdfMarkup {
  const { cloudy, arcLengthMm } = markup.geometry
  const kind = cloudy ? 'cloud' : 'polygon'
  const subject =
    markup.subject === defaultMarkupSubject(markup.kind)
      ? defaultMarkupSubject(kind)
      : markup.subject
  const geometry = cloudy
    ? { points: flattenBulged(vertices, true), arcLengthMm }
    : { points: vertices.map(({ x, y, bulge }) => (bulge ? { x, y, bulge } : { x, y })) }
  return { ...markup, kind, subject, geometry } as PdfMarkup
}

/**
 * `markup` with `loops` as its geometry, of its own kind where the loops still fit it (see the
 * module notes). A one-loop kind takes `loops[0]`. An area takes `holeFields` when given (else the
 * reconcile step carries what its saved self held, HF6).
 */
export function writeRegionResult(
  markup: PdfRegionMarkup,
  loops: PdfMeasureVertex[][],
  holeFields?: (PdfFieldValues | null)[],
): PdfMarkup {
  switch (markup.kind) {
    case 'measure-area': {
      const { holeFields: _values, ...geometry } = markup.geometry
      return {
        ...markup,
        geometry: {
          ...geometry,
          loops,
          ...(holeFields?.some((entry) => entry !== null) ? { holeFields } : {}),
        },
      }
    }
    case 'measure-perimeter':
    case 'zone':
      return { ...markup, geometry: { ...markup.geometry, loops } } as PdfMarkup
    case 'polygon':
      return { ...markup, geometry: { ...markup.geometry, points: loops[0] } }
    case 'cloud':
      return {
        ...markup,
        geometry: { ...markup.geometry, points: flattenBulged(loops[0], true) },
      }
    case 'rectangle': {
      const box = squarePieceBox(markup.geometry.box, loops[0])
      if (box) return { ...markup, geometry: { ...markup.geometry, box } }
      return boxPieceAsLoop(markup, loops[0])
    }
    case 'ellipse':
      return boxPieceAsLoop(markup, loops[0])
  }
}

/**
 * The scale rule (CB11): a measurement piece whose first point lies in another scale than the
 * original's takes the original's scale as its own, when the original has none of its own.
 */
export function withOriginalScale(
  document: PdfDocument,
  original: PdfMarkup,
  piece: PdfMarkup,
): PdfMarkup {
  if (piece.kind !== 'measure-area' && piece.kind !== 'measure-perimeter') return piece
  const measured = original as PdfMeasurementMarkup
  if (measured.ownScale) return piece
  const before = measurementScale(document, measured)
  if (!before) return piece
  const after = scaleAt(document, piece.pageId, measurementFirstPoint(piece))
  if (after && after.id === before.id && after.ratio === before.ratio) return piece
  return {
    ...piece,
    ownScale: { ratio: before.ratio, source: before.source, format: before.format },
  } as PdfMarkup
}
