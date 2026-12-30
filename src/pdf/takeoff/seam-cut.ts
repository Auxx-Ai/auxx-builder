/**
 * Cutting a measurement at the seams of a stitched plan. Pure: a shape goes to grid mm, is cut by
 * the cells (`jsts`, as `clip-plan.ts`), and each part comes back in its own sheet's page mm, ready
 * to be one ordinary markup there. The commands that write the pieces are `commands/seam-items.ts`.
 *
 * - **Who owns what:** cells are read in key order, whichever sheet is active, and the first that
 *   holds a thing takes it (`seamOwnerAt`), so a point exactly on a seam always lands on one sheet.
 * - **A region** is cut whole, holes and all. An edge of a piece that lies on no edge of the shape is
 *   the cut, marked `seamEdge` so no perimeter counts it. Edge tags and hole values stay with the
 *   edges and holes they were on. A hole the cut opens becomes a notch of each piece, its edges
 *   marked `seamHole` with its values and each run's share, so the pieces still read one hole.
 *   Arcs of a shape that is cut become chords (`flattenVertices`).
 * - **A path** is split where it enters a cell; each run is a piece, so a line crossing twice is
 *   three pieces, two on one sheet (a path has no gaps, so "one markup per sheet" cannot hold there).
 * - **Beyond the cells** (a gap, an aside's notch, past the plan's edge): the part outside goes to
 *   the nearest cell the shape already is in, and so does a sliver narrower than
 *   `SEAM_CUT.minWidthMm`; measured there, nothing of what was drawn is lost. A hairline left where
 *   two cells' edges differ by rounding is dropped. A path's outside run joins the run before it. A
 *   count point in no cell goes to the nearest cell.
 * - **Not crossing:** a shape with one owner comes back whole (`whole: true`) with its arcs, so a
 *   shape that does not cross a seam stays one ordinary markup.
 * - **Put back together** (`recutSeam*`, for a reshape): points are saved on a page grid
 *   (`MEASURE_POINT_GRID_MM`), each piece on its own page, so two ends of one seam point differ by
 *   up to `savedPlayMm` in grid mm, whatever the scale. That is the tolerance of every join, and a
 *   path's order comes from where its runs meet, never from record order.
 */
import Coordinate from 'jsts/org/locationtech/jts/geom/Coordinate.js'
import GeometryFactory from 'jsts/org/locationtech/jts/geom/GeometryFactory.js'
import BufferOp from 'jsts/org/locationtech/jts/operation/buffer/BufferOp.js'
import BufferParameters from 'jsts/org/locationtech/jts/operation/buffer/BufferParameters.js'
import DistanceOp from 'jsts/org/locationtech/jts/operation/distance/DistanceOp.js'
import OverlayOp from 'jsts/org/locationtech/jts/operation/overlay/OverlayOp.js'
import { type Point2, pointRingsDistance, pointSegmentDistance } from '../../geometry/vec2'
import { mappedArrows } from '../measure/varying-arrow'
import {
  countGeometry,
  countItemGroupOf,
  countPointValues,
  holdCountItemGroup,
} from '../model/count-geometry'
import type { PdfFieldValues } from '../model/field'
import { MEASURE_POINT_GRID_MM } from '../model/markup'
import type {
  PdfEdgeTags,
  PdfLinearSegment,
  PdfMeasureAreaGeometry,
  PdfCountItemGroup,
  PdfMeasureCountGeometry,
  PdfMeasureLengthGeometry,
  PdfMeasurePolylengthGeometry,
  PdfMeasureRegionGeometry,
  PdfMeasureVertex,
} from '../model/measurement'
import type { PdfBandJustification } from '../model/measurement-type'
import { flattenVertices, pointInPolygon } from '../model/polygon'
import { regionFilledParts } from '../model/region'
import { type OverlayGeometry, polygonsOf } from './overlay-polygons'
import { seamNotchesOf } from '../model/seam-item'

/** Adjustable constants of the cut, grid (real) mm. */
export const SEAM_CUT = Object.freeze({
  /** Two points this close are one; an edge this close to the shape's is the shape's. */
  toleranceMm: 0.01,
  /** A part narrower than this, a path run shorter, or a hole left between pieces, is noise. */
  minWidthMm: 1,
  /** Page grid steps two saved ends of one seam point can differ by (√2 at most, with room). */
  savedPlaySteps: 2,
  /** How many of the closest orders of a path's runs are tried (`runningOrder`). */
  orderSearchSteps: 20_000,
})

export const SEAM_CUT_FAILED = 'This shape could not be cut at the seam. Nothing was saved.'

/** A member's cell, in grid mm, with the maps to and from its page. */
export interface SeamCell {
  key: string
  documentId: string
  pageId: string
  sheetNumber: string | null
  polygon: readonly Point2[]
  holes: readonly (readonly Point2[])[]
  toGrid(point: Point2): Point2
  toPage(point: Point2): Point2
}

/** The plan a shape is cut by: its cells in key order, so no answer depends on the active sheet. */
export interface SeamFrame {
  groupId: string
  /** The active member. */
  activeKey: string
  cells: readonly SeamCell[]
}

/** The kinds that are cut. An angle, a radius or an arc's length stays whole on its sheet. */
export const SEAM_CUT_KINDS = [
  'measure-area',
  'measure-perimeter',
  'measure-polylength',
  'measure-length',
  'measure-count',
] as const
export type SeamCutKind = (typeof SEAM_CUT_KINDS)[number]

export const isSeamCutKind = (kind: string): kind is SeamCutKind =>
  (SEAM_CUT_KINDS as readonly string[]).includes(kind)

/** One part of a shape, in its cell's page mm. */
export interface SeamPiece<G> {
  cell: SeamCell
  geometry: G
  /** The shape was not cut: this is all of it, with its arcs. */
  whole?: true
}

/** Grid mm per page mm of a map to the grid. */
const gridMmPerPageMm = (toGrid: (point: Point2) => Point2) => {
  const a = toGrid({ x: 0, y: 0 })
  const b = toGrid({ x: 1, y: 0 })
  return Math.hypot(b.x - a.x, b.y - a.y)
}

/** How far apart, grid mm, saved points of one place can be on pages read through `maps`. */
const savedPlayMm = (maps: readonly ((point: Point2) => Point2)[]) =>
  SEAM_CUT.savedPlaySteps * MEASURE_POINT_GRID_MM * Math.max(...maps.map(gridMmPerPageMm))

const byKey = (a: SeamCell, b: SeamCell) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)

/** `cells` in the order every answer here reads them. */
export const seamCellsInOrder = (cells: readonly SeamCell[]): SeamCell[] => [...cells].sort(byKey)

const holds = (cell: SeamCell, point: Point2) =>
  pointInPolygon(point, [...cell.polygon]) !== 'outside' &&
  !cell.holes.some((hole) => pointInPolygon(point, [...hole]) === 'inside')

/** The cell that owns `point` (grid mm): the first holding it, an edge counting; null: none does. */
export function seamOwnerAt(frame: Pick<SeamFrame, 'cells'>, point: Point2): SeamCell | null {
  return frame.cells.find((cell) => holds(cell, point)) ?? null
}

const ringsOf = (cell: SeamCell) => [cell.polygon, ...cell.holes]

const distanceToCell = (cell: SeamCell, point: Point2) => pointRingsDistance(point, ringsOf(cell))

/** The cell nearest `point`; the first of equals. */
function nearestCell(frame: Pick<SeamFrame, 'cells'>, point: Point2): SeamCell {
  let nearest = frame.cells[0]
  let best = Number.POSITIVE_INFINITY
  for (const cell of frame.cells) {
    const distance = distanceToCell(cell, point)
    if (distance < best - SEAM_CUT.toleranceMm) {
      best = distance
      nearest = cell
    }
  }
  return nearest
}

// ── jsts ─────────────────────────────────────────────────────────────────────────────────────

const factory = new GeometryFactory()
const openRing = (points: readonly Point2[]) => {
  const first = points[0]
  const last = points[points.length - 1]
  return points.length > 1 && first.x === last.x && first.y === last.y
    ? points.slice(0, -1)
    : points
}
const jstsRing = (points: readonly Point2[]) => {
  const open = openRing(points)
  return factory.createLinearRing([...open, open[0]].map((p) => new Coordinate(p.x, p.y)))
}
const jstsPolygon = (outer: readonly Point2[], holes: readonly (readonly Point2[])[] = []) =>
  factory.createPolygon(
    jstsRing(outer),
    holes.filter((hole) => hole.length >= 3).map(jstsRing),
  ) as OverlayGeometry

const cellPolygon = (cell: SeamCell) => jstsPolygon(cell.polygon, cell.holes)
const unionOf = (polygons: readonly OverlayGeometry[]) =>
  polygons.reduce<unknown>(
    (joined, polygon) => (joined ? OverlayOp.union(joined, polygon) : polygon),
    null,
  )
const widthOf = (polygon: OverlayGeometry) => {
  const around = polygon.getLength()
  return around > 0 ? (2 * polygon.getArea()) / around : 0
}

// ── Regions ──────────────────────────────────────────────────────────────────────────────────

/** The hole an edge bounds. */
interface HoleLabel {
  /** The hole's own values of holes fields (HF6). Absent: none. */
  fields?: PdfFieldValues
  /** The whole hole, grid mm². */
  areaMm2: number
}

/** A segment of the shape's outline, grid mm, with what its edge carries. */
interface SourceEdge {
  a: Point2
  b: Point2
  tags?: PdfEdgeTags
  /** Its field values: they go where its tags go. */
  fields?: PdfFieldValues
  hole?: HoleLabel
}

/** A region in grid mm: what is cut, and what its edges and holes carry. */
interface GridRegion {
  polygons: readonly OverlayGeometry[]
  edges: readonly SourceEdge[]
  /** How far from an edge a part's edge is still that edge (`SEAM_CUT.toleranceMm`, or a join's). */
  toleranceMm: number
}

/** The edges of a loop. `hole`: the loop is that hole's; a run of `seamHole` edges is its own. */
function loopEdges(
  loop: readonly PdfMeasureVertex[],
  skipCut: boolean,
  hole?: HoleLabel,
): SourceEdge[] {
  const labels = new Map<PdfMeasureVertex, HoleLabel>()
  for (const notch of seamNotchesOf(loop)) {
    const label = {
      ...(notch.fields ? { fields: notch.fields } : {}),
      areaMm2: notch.areaMm2 / notch.share,
    }
    for (const vertex of notch.vertices.slice(0, -1)) labels.set(vertex, label)
  }
  return loop.flatMap((vertex, index) => {
    if (skipCut && vertex.seamEdge) return []
    const next = loop[(index + 1) % loop.length]
    const chain = flattenVertices([vertex, next], false)
    const label = hole ?? labels.get(vertex)
    return chain.slice(0, -1).map((a, i) => ({
      a,
      b: chain[i + 1],
      ...(vertex.edgeTags ? { tags: vertex.edgeTags } : {}),
      ...(vertex.fields ? { fields: vertex.fields } : {}),
      ...(label ? { hole: label } : {}),
    }))
  })
}

/** The hole each loop bounds: a region's filled parts read for it. */
function holeLabels(
  parts: ReturnType<typeof regionFilledParts>,
  flat: readonly (readonly Point2[])[],
  holeFields: readonly (PdfFieldValues | null)[] | undefined,
): Map<number, HoleLabel> {
  const labels = new Map<number, HoleLabel>()
  for (const part of parts)
    for (const hole of part.holes)
      labels.set(hole, {
        ...(holeFields?.[hole] ? { fields: holeFields[hole]! } : {}),
        areaMm2: jstsPolygon(flat[hole]).getArea(),
      })
  return labels
}

const mappedLoop = (loop: readonly PdfMeasureVertex[], map: (point: Point2) => Point2) =>
  loop.map((vertex) => ({ ...vertex, ...map(vertex) }))

/** What a region brings to a cut that its pieces keep: a varying field's slope arrows. */
type ArrowSource = Partial<Pick<PdfMeasureAreaGeometry, 'varyingArrows'>>

/**
 * The slope arrows of `source` in a cell's page frame, with the fields they vary: each piece reads one
 * plane, which a seam does not break. Points' values are not carried across a cut, as before.
 */
function piecesArrows(
  source: ArrowSource,
  toGrid: (point: Point2) => Point2,
  cell: SeamCell,
): Pick<PdfMeasureAreaGeometry, 'varyingArrows' | 'varyingFieldIds'> | object {
  const arrows = source.varyingArrows
  if (!arrows) return {}
  return {
    varyingFieldIds: Object.keys(arrows),
    varyingArrows: mappedArrows(arrows, (point) => cell.toPage(toGrid(point))),
  }
}

function gridRegion(
  geometry: PdfMeasureRegionGeometry & Partial<Pick<PdfMeasureAreaGeometry, 'holeFields'>>,
  toGrid: (point: Point2) => Point2,
): GridRegion {
  const loops = geometry.loops.map((loop) => mappedLoop(loop, toGrid))
  const flat = loops.map((loop) => flattenVertices(loop, true))
  const parts = regionFilledParts(loops)
  const labels = holeLabels(parts, flat, geometry.holeFields)
  return {
    polygons: parts.map((part) =>
      jstsPolygon(
        flat[part.outer],
        part.holes.map((hole) => flat[hole]),
      ),
    ),
    edges: loops.flatMap((loop, index) => loopEdges(loop, false, labels.get(index))),
    toleranceMm: SEAM_CUT.toleranceMm,
  }
}

const sameTags = (a: PdfFieldValues | undefined, b: PdfFieldValues | undefined) =>
  a === b || JSON.stringify(a) === JSON.stringify(b)

const sameHole = (a: HoleLabel | undefined, b: HoleLabel | undefined) =>
  !!a === !!b && sameTags(a?.fields, b?.fields)

/** A ring of a piece, grid mm: each edge told from the cut, collinear runs one. */
function ringEdges(coordinates: readonly { x: number; y: number }[], region: GridRegion) {
  const { edges, toleranceMm } = region
  const open = openRing(coordinates.map((c) => ({ x: c.x, y: c.y })))
  const read = open.map((a, index) => {
    const b = open[(index + 1) % open.length]
    const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
    const source = edges.find((edge) => pointSegmentDistance(middle, edge.a, edge.b) <= toleranceMm)
    return { a, cut: !source, tags: source?.tags, fields: source?.fields, hole: source?.hole }
  })
  return read.filter((edge, index) => {
    const before = read[(index + read.length - 1) % read.length]
    const after = read[(index + 1) % read.length]
    return !(
      before.cut === edge.cut &&
      sameTags(before.tags, edge.tags) &&
      sameTags(before.fields, edge.fields) &&
      sameHole(before.hole, edge.hole) &&
      pointSegmentDistance(edge.a, before.a, after.a) <= toleranceMm
    )
  })
}

/** `edges` as saved vertices. `opened`: a hole's edges here are a notch of an outer ring. */
function ringVertices(edges: ReturnType<typeof ringEdges>, opened: boolean): PdfMeasureVertex[] {
  const vertices: PdfMeasureVertex[] = edges.map((edge) => ({
    x: edge.a.x,
    y: edge.a.y,
    ...(edge.cut ? { seamEdge: true as const } : {}),
    ...(edge.tags ? { edgeTags: edge.tags } : {}),
    ...(edge.fields ? { fields: structuredClone(edge.fields) } : {}),
    ...(opened && edge.hole
      ? {
          seamHole: {
            share: 1,
            ...(edge.hole.fields ? { fields: structuredClone(edge.hole.fields) } : {}),
          },
        }
      : {}),
  }))
  // Shares are read here, in grid mm, where one mm is one mm on every sheet.
  for (const notch of seamNotchesOf(vertices)) {
    const whole = edges[vertices.indexOf(notch.vertices[0])].hole?.areaMm2 ?? 0
    const share = whole > 0 ? notch.areaMm2 / whole : 0
    for (const vertex of notch.vertices.slice(0, -1))
      if (share)
        vertex.seamHole = {
          share,
          ...(notch.fields ? { fields: notch.fields } : {}),
        }
      else delete vertex.seamHole
  }
  return vertices
}

/** A loop as it is saved: a vertex that rounds onto the next one gives way to it. */
function savedLoop(loop: readonly PdfMeasureVertex[]): PdfMeasureVertex[] {
  const step = (value: number) => Math.round(value / MEASURE_POINT_GRID_MM)
  return loop.filter((vertex, index) => {
    const next = loop[(index + 1) % loop.length]
    return step(vertex.x) !== step(next.x) || step(vertex.y) !== step(next.y)
  })
}

/** The polygons of one cell as a region's geometry in its page mm. */
function regionPiece(
  cell: SeamCell,
  polygons: readonly OverlayGeometry[],
  region: GridRegion,
): PdfMeasureAreaGeometry {
  const hairline = savedPlayMm([cell.toGrid])
  const loops: PdfMeasureVertex[][] = []
  const holeFields: (PdfFieldValues | null)[] = []
  const wide = polygons.filter((polygon) => widthOf(polygon) >= hairline)
  for (const polygon of wide.length ? wide : polygons) {
    loops.push(ringVertices(ringEdges(polygon.getExteriorRing().getCoordinates(), region), true))
    holeFields.push(null)
    for (let at = 0; at < polygon.getNumInteriorRing(); at++) {
      const coordinates = polygon.getInteriorRingN(at).getCoordinates()
      if (widthOf(jstsPolygon(coordinates)) < hairline) continue
      const edges = ringEdges(coordinates, region)
      loops.push(ringVertices(edges, false))
      const hole = edges.find((edge) => edge.hole)?.hole
      holeFields.push(hole?.fields ? structuredClone(hole.fields) : null)
    }
  }
  const onPage = loops.map((loop) => savedLoop(mappedLoop(loop, cell.toPage)))
  const kept = onPage.flatMap((loop, index) => (loop.length >= 3 ? [index] : []))
  const values = kept.map((index) => holeFields[index])
  return {
    loops: kept.map((index) => onPage[index]),
    ...(values.some((entry) => entry !== null) ? { holeFields: values } : {}),
  }
}

/**
 * `polygons` with any gap under `2 × MEND_MM` between them closed: parts joined across a cell's edge
 * can stay apart by rounding, and would save as loops of their own.
 */
const MEND_MM = SEAM_CUT.toleranceMm / 2
function mended(polygons: readonly OverlayGeometry[]): OverlayGeometry[] {
  if (polygons.length < 2) return [...polygons]
  const mitred = new BufferParameters(8, BufferParameters.CAP_FLAT, BufferParameters.JOIN_MITRE, 5)
  const grown = BufferOp.bufferOp(unionOf(polygons), MEND_MM, mitred)
  return polygonsOf(BufferOp.bufferOp(grown, -MEND_MM, mitred))
}

/** `region` by cell: each part to its owner, the rest and the slivers to the nearest one's. */
function cutRegion(
  region: GridRegion,
  frame: SeamFrame,
): { cell: SeamCell; polygons: OverlayGeometry[] }[] {
  const held = new Map<SeamCell, OverlayGeometry[]>()
  const strays: OverlayGeometry[] = []
  const hairlines: OverlayGeometry[] = []
  const left = (part: OverlayGeometry) =>
    (widthOf(part) < SEAM_CUT.toleranceMm ? hairlines : strays).push(part)
  for (const polygon of region.polygons) {
    let rest: unknown = polygon
    for (const cell of frame.cells) {
      const shape = cellPolygon(cell)
      for (const part of polygonsOf(OverlayOp.intersection(rest, shape))) {
        if (widthOf(part) < SEAM_CUT.minWidthMm) left(part)
        else held.set(cell, [...(held.get(cell) ?? []), part])
      }
      rest = OverlayOp.difference(rest, shape)
    }
    polygonsOf(rest).forEach(left)
  }
  // Hairlines are where cells differ by rounding: dropped, unless they are all the shape has.
  const stray = held.size || strays.length ? strays : hairlines
  // A shape that is nothing but strays still lands somewhere.
  const reachable = held.size ? [...held.keys()] : frame.cells
  for (const part of stray) {
    let nearest = reachable[0]
    let best = Number.POSITIVE_INFINITY
    for (const cell of reachable) {
      const pieces = held.get(cell)
      const distance = DistanceOp.distance(part, pieces ? unionOf(pieces) : cellPolygon(cell))
      if (distance < best - SEAM_CUT.toleranceMm) {
        best = distance
        nearest = cell
      }
    }
    const joined = held.get(nearest)
    held.set(nearest, joined ? mended(polygonsOf(OverlayOp.union(unionOf(joined), part))) : [part])
  }
  return frame.cells.flatMap((cell) => {
    const polygons = held.get(cell)
    return polygons ? [{ cell, polygons }] : []
  })
}

/** Runs a cut: `jsts` failing on a shape refuses it. */
function cutting<T>(run: () => T): T {
  try {
    return run()
  } catch {
    throw new Error(SEAM_CUT_FAILED)
  }
}

/**
 * A region drawn on the page `toGrid` reads, by cell. `whole` keeps the geometry as it is, mapped
 * to the owner's page (arcs, tags and hole values as they are), for a shape that crosses no seam.
 */
export function cutSeamRegion(
  geometry: PdfMeasureRegionGeometry &
    Partial<Pick<PdfMeasureAreaGeometry, 'holeFields' | 'varyingArrows'>>,
  toGrid: (point: Point2) => Point2,
  frame: SeamFrame,
): SeamPiece<PdfMeasureAreaGeometry>[] {
  return cutting(() => {
    const region = gridRegion(geometry, toGrid)
    const parts = cutRegion(region, frame)
    if (parts.length === 1) {
      const { cell } = parts[0]
      return [
        {
          cell,
          geometry: {
            ...structuredClone(geometry),
            loops: geometry.loops.map((loop) => mappedLoop(mappedLoop(loop, toGrid), cell.toPage)),
            ...(geometry.varyingArrows
              ? {
                  varyingArrows: mappedArrows(geometry.varyingArrows, (point) =>
                    cell.toPage(toGrid(point)),
                  ),
                }
              : {}),
          },
          whole: true as const,
        },
      ]
    }
    return parts.map(({ cell, polygons }) => ({
      cell,
      geometry: { ...regionPiece(cell, polygons, region), ...piecesArrows(geometry, toGrid, cell) },
    }))
  })
}

/** Points of two pieces within `play` made equal, so pieces that meet share their edges exactly. */
function snapper(play: number) {
  const seen: { point: Point2; piece: number }[] = []
  return (point: Point2, piece: number): Point2 => {
    const known = seen.find(
      (each) =>
        each.piece !== piece && Math.hypot(each.point.x - point.x, each.point.y - point.y) <= play,
    )
    if (known) return known.point
    seen.push({ point, piece })
    return point
  }
}

/** Points of `others` on a cut edge put into it, so a corner of a third sheet is shared too. */
function noded(
  loop: readonly PdfMeasureVertex[],
  others: readonly Point2[],
  play: number,
): PdfMeasureVertex[] {
  return loop.flatMap((vertex, index) => {
    if (!vertex.seamEdge) return [vertex]
    const next = loop[(index + 1) % loop.length]
    const length = Math.hypot(next.x - vertex.x, next.y - vertex.y)
    const along = (point: Point2) =>
      ((point.x - vertex.x) * (next.x - vertex.x) + (point.y - vertex.y) * (next.y - vertex.y)) /
      (length * length || 1)
    const between = others
      .filter(
        (point) =>
          pointSegmentDistance(point, vertex, next) <= play &&
          Math.hypot(point.x - vertex.x, point.y - vertex.y) > play &&
          Math.hypot(point.x - next.x, point.y - next.y) > play,
      )
      .sort((a, b) => along(a) - along(b))
    return [vertex, ...between]
  })
}

/** A region's pieces, each in its page's frame, as one region in grid mm: the seams healed. */
function joinedRegion(
  pieces: readonly {
    geometry: PdfMeasureRegionGeometry & Partial<Pick<PdfMeasureAreaGeometry, 'holeFields'>>
    toGrid(point: Point2): Point2
  }[],
): GridRegion {
  const play = savedPlayMm(pieces.map((piece) => piece.toGrid))
  const snap = snapper(play)
  const each = pieces.map((piece, index) => ({
    piece,
    loops: piece.geometry.loops.map((loop) =>
      loop.map((vertex) => ({ ...vertex, ...snap(piece.toGrid(vertex), index) })),
    ),
  }))
  const polygons = each.flatMap(({ loops }) => {
    const others = each.filter((other) => other.loops !== loops).flatMap((o) => o.loops.flat())
    const flat = loops.map((loop) => flattenVertices(noded(loop, others, play), true))
    return regionFilledParts(loops).map((part) =>
      jstsPolygon(
        flat[part.outer],
        part.holes.map((hole) => flat[hole]),
      ),
    )
  })
  const rings: { ring: readonly Point2[]; areaMm2: number }[] = []
  const healed = polygonsOf(unionOf(polygons)).map((polygon) => {
    const holes: Point2[][] = []
    for (let at = 0; at < polygon.getNumInteriorRing(); at++) {
      const ring = polygon.getInteriorRingN(at).getCoordinates()
      const hole = jstsPolygon(ring)
      if (widthOf(hole) < SEAM_CUT.minWidthMm) continue
      holes.push(ring)
      rings.push({ ring: openRing(ring), areaMm2: hole.getArea() })
    }
    return jstsPolygon(polygon.getExteriorRing().getCoordinates(), holes)
  })
  const edges = each.flatMap(({ loops, piece }) => {
    const flat = loops.map((loop) => flattenVertices(loop, true))
    const labels = holeLabels(regionFilledParts(loops), flat, piece.geometry.holeFields)
    return loops.flatMap((loop, index) => loopEdges(loop, true, labels.get(index)))
  })
  // A hole healed whole again is read anew, so a reshape of it leaves its shares summing to 1.
  for (const { a, hole } of edges) {
    const healedRing = hole && rings.find(({ ring }) => onRing(a, ring, play))
    if (healedRing) hole.areaMm2 = healedRing.areaMm2
  }
  return { polygons: healed, edges, toleranceMm: play }
}

const onRing = (point: Point2, ring: readonly Point2[], play: number) =>
  ring.some((a, i) => pointSegmentDistance(point, a, ring[(i + 1) % ring.length]) <= play)

/** A reshaped item's region pieces joined and cut again. */
export function recutSeamRegion(
  pieces: readonly {
    geometry: PdfMeasureRegionGeometry &
      Partial<Pick<PdfMeasureAreaGeometry, 'holeFields' | 'varyingArrows'>>
    toGrid(point: Point2): Point2
  }[],
  frame: SeamFrame,
): SeamPiece<PdfMeasureAreaGeometry>[] {
  return cutting(() => {
    const region = joinedRegion(pieces)
    const parts = cutRegion(region, frame)
    const arrowed = pieces.find((piece) => piece.geometry.varyingArrows)
    return parts.map(({ cell, polygons }) => ({
      cell,
      geometry: {
        ...regionPiece(cell, polygons, region),
        ...(arrowed ? piecesArrows(arrowed.geometry, arrowed.toGrid, cell) : {}),
      },
      ...(parts.length === 1 ? { whole: true as const } : {}),
    }))
  })
}

// ── Paths ────────────────────────────────────────────────────────────────────────────────────

/** A stretch of a path inside one source segment. */
interface PathChunk {
  from: Point2
  to: Point2
  /** The source chord it is on: two chunks of one chord with one owner are one. */
  chord: number
  owner: SeamCell | null
  justification?: PdfBandJustification
  edgeTags?: PdfEdgeTags
  /** The segment's field values. */
  fields?: PdfFieldValues
  /** The segment's segment values. */
  segment?: PdfLinearSegment
}

function crossingsOf(a: Point2, b: Point2, c: Point2, d: Point2): number | null {
  const rx = b.x - a.x
  const ry = b.y - a.y
  const sx = d.x - c.x
  const sy = d.y - c.y
  const denominator = rx * sy - ry * sx
  if (Math.abs(denominator) < 1e-12) return null
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / denominator
  const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / denominator
  return t > 0 && t < 1 && u >= 0 && u <= 1 ? t : null
}

/** The path, chord by chord, cut where it meets a cell's edge, each stretch with its owner. */
function pathChunks(
  vertices: readonly PdfMeasureVertex[],
  frame: Pick<SeamFrame, 'cells'>,
): PathChunk[] {
  const rings = frame.cells.flatMap(ringsOf)
  const out: PathChunk[] = []
  let chord = 0
  for (let index = 0; index < vertices.length - 1; index++) {
    const vertex = vertices[index]
    const points = flattenVertices([vertex, vertices[index + 1]], false)
    for (let at = 0; at < points.length - 1; at++) {
      const a = points[at]
      const b = points[at + 1]
      const times = [0, 1]
      for (const ring of rings)
        ring.forEach((c, i) => {
          const t = crossingsOf(a, b, c, ring[(i + 1) % ring.length])
          if (t !== null) times.push(t)
        })
      times.sort((x, y) => x - y)
      const place = (t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
      for (let t = 0; t < times.length - 1; t++) {
        const from = place(times[t])
        const to = place(times[t + 1])
        if (Math.hypot(to.x - from.x, to.y - from.y) <= 1e-9) continue
        const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }
        out.push({
          from,
          to,
          chord,
          owner: seamOwnerAt(frame, middle),
          ...(vertex.justification ? { justification: vertex.justification } : {}),
          ...(vertex.edgeTags ? { edgeTags: vertex.edgeTags } : {}),
          ...(vertex.fields ? { fields: vertex.fields } : {}),
          ...(vertex.segment ? { segment: vertex.segment } : {}),
        })
      }
      chord++
    }
  }
  return out
}

interface PathRun {
  owner: SeamCell | null
  chunks: PathChunk[]
}

const runLength = (run: PathRun) =>
  run.chunks.reduce((sum, c) => sum + Math.hypot(c.to.x - c.from.x, c.to.y - c.from.y), 0)

const mergedRuns = (runs: readonly PathRun[]) => {
  const out: PathRun[] = []
  for (const run of runs) {
    const last = out.at(-1)
    if (last && last.owner === run.owner) last.chunks.push(...run.chunks)
    else out.push({ owner: run.owner, chunks: [...run.chunks] })
  }
  return out
}

/** The path's runs by owner, none outside the cells and none too short to be a piece. */
function pathRuns(vertices: readonly PdfMeasureVertex[], frame: SeamFrame): PathRun[] {
  const chunks = pathChunks(vertices, frame)
  let runs = mergedRuns(chunks.map((chunk) => ({ owner: chunk.owner, chunks: [chunk] })))
  // Short runs, then what is outside, take the run before them, else the one after.
  const absorbed = (dropped: (run: PathRun) => boolean) => {
    const owned = runs.filter((run) => !dropped(run))
    if (!owned.length) return
    runs = mergedRuns(
      runs.map((run, index) => {
        if (!dropped(run)) return run
        const before = runs
          .slice(0, index)
          .reverse()
          .find((each) => !dropped(each))
        const after = runs.slice(index + 1).find((each) => !dropped(each))
        return { ...run, owner: (before ?? after)!.owner }
      }),
    )
  }
  absorbed((run) => runLength(run) < SEAM_CUT.minWidthMm)
  absorbed((run) => !run.owner)
  if (runs.length === 1 && !runs[0].owner) {
    const start = { x: vertices[0].x, y: vertices[0].y }
    return [{ owner: nearestCell(frame, start), chunks: runs[0].chunks }]
  }
  return runs
}

/** A run as saved vertices, grid mm: a vertex where the chord changes, values on the segment's. */
function runVertices(run: PathRun): PdfMeasureVertex[] {
  const chunks = run.chunks.filter(
    (chunk, index) => index === 0 || chunk.chord !== run.chunks[index - 1].chord,
  )
  const vertices: PdfMeasureVertex[] = chunks.map((chunk) => ({
    ...chunk.from,
    ...(chunk.justification ? { justification: chunk.justification } : {}),
    ...(chunk.edgeTags ? { edgeTags: chunk.edgeTags } : {}),
    ...(chunk.fields ? { fields: structuredClone(chunk.fields) } : {}),
    ...(chunk.segment ? { segment: structuredClone(chunk.segment) } : {}),
  }))
  const last = run.chunks[run.chunks.length - 1]
  return [...vertices, { ...last.to }]
}

/** The ends of a path drawn on a page, as it stands in grid mm, by run; cells own each run. */
function cutPath(
  vertices: readonly PdfMeasureVertex[],
  frame: SeamFrame,
): { cell: SeamCell; vertices: PdfMeasureVertex[] }[] {
  return pathRuns(vertices, frame).map((run) => ({
    cell: run.owner as SeamCell,
    vertices: runVertices(run),
  }))
}

/** A Linear by cell, grid mm in. One run comes back whole, with its arcs. */
function pathPieces(
  grid: readonly PdfMeasureVertex[],
  frame: SeamFrame,
): SeamPiece<PdfMeasurePolylengthGeometry>[] {
  const runs = cutPath(grid, frame)
  if (runs.length === 1)
    return [
      {
        cell: runs[0].cell,
        geometry: { points: mappedLoop(grid, runs[0].cell.toPage) },
        whole: true,
      },
    ]
  return runs.map(({ cell, vertices }) => ({
    cell,
    geometry: { points: mappedLoop(vertices, cell.toPage) },
  }))
}

export const cutSeamPath = (
  geometry: PdfMeasurePolylengthGeometry,
  toGrid: (point: Point2) => Point2,
  frame: SeamFrame,
): SeamPiece<PdfMeasurePolylengthGeometry>[] =>
  pathPieces(mappedLoop(geometry.points, toGrid), frame)

/** Paper mm of `cell`'s page per paper mm of the page `toGrid` reads. */
function pageScale(toGrid: (point: Point2) => Point2, cell: SeamCell): number {
  const a = cell.toPage(toGrid({ x: 0, y: 0 }))
  const b = cell.toPage(toGrid({ x: 1, y: 0 }))
  return Math.hypot(b.x - a.x, b.y - a.y)
}

/**
 * A dimension's two points by cell: `stringId` stays only on a dimension that was not cut. A run
 * covers the path in order, so the first piece holds `a` and `witnessAMm`, the last `b` and
 * `witnessBMm`; a cut end has a witness line starting on the measured line.
 */
export function cutSeamLength(
  geometry: PdfMeasureLengthGeometry,
  toGrid: (point: Point2) => Point2,
  frame: SeamFrame,
): SeamPiece<PdfMeasureLengthGeometry>[] {
  const grid = [toGrid(geometry.a), toGrid(geometry.b)]
  const runs = cutPath(grid, frame)
  const { stringId: _string, witnessAMm, witnessBMm, ...plain } = geometry
  return runs.map(({ cell, vertices }, index) => {
    const a = cell.toPage(vertices[0])
    const b = cell.toPage(vertices[vertices.length - 1])
    const factor = pageScale(toGrid, cell)
    const offsetMm = geometry.offsetMm * factor
    const witnesses = {
      ...(index === 0 && witnessAMm !== undefined ? { witnessAMm: witnessAMm * factor } : {}),
      ...(index === runs.length - 1 && witnessBMm !== undefined
        ? { witnessBMm: witnessBMm * factor }
        : {}),
    }
    return runs.length === 1
      ? { cell, geometry: { ...geometry, a, b, offsetMm, ...witnesses }, whole: true as const }
      : { cell, geometry: { ...plain, a, b, offsetMm, ...witnesses } }
  })
}

/**
 * `runs` in the order they ran: the order with the least gap from each end to the next start, read
 * from the points alone, as a project tab's records come by sheet. The closest step is tried first,
 * and a start nothing ends near first of all, so the search rarely goes past its first answer.
 */
function runningOrder<T extends readonly Point2[]>(runs: readonly T[]): T[] {
  const gap = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y)
  const loose = (run: T) =>
    Math.min(...runs.filter((other) => other !== run).map((other) => gap(other.at(-1)!, run[0])))
  const starts = [...runs].sort((a, b) => loose(b) - loose(a))
  let best = starts
  let leastGap = Number.POSITIVE_INFINITY
  let steps = SEAM_CUT.orderSearchSteps
  const visit = (order: readonly T[], left: readonly T[], total: number) => {
    if (total >= leastGap || steps-- <= 0) return
    if (!left.length) {
      best = [...order]
      leastGap = total
      return
    }
    const end = order[order.length - 1].at(-1)!
    for (const run of [...left].sort((a, b) => gap(end, a[0]) - gap(end, b[0])))
      visit(
        [...order, run],
        left.filter((other) => other !== run),
        total + gap(end, run[0]),
      )
  }
  for (const run of starts)
    visit(
      [run],
      starts.filter((other) => other !== run),
      0,
    )
  return best
}

/**
 * The pieces of a path in the order they run (`runningOrder`, grid mm); what does not meet (a piece
 * reshaped away from its seam) is bridged by a straight segment. Vertices joined at a seam lose the
 * double.
 */
function joinedPath(
  pieces: readonly { vertices: readonly PdfMeasureVertex[]; toGrid(point: Point2): Point2 }[],
): PdfMeasureVertex[] {
  const play = savedPlayMm(pieces.map((piece) => piece.toGrid))
  const same = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y) <= play
  const ordered = runningOrder(pieces.map((piece) => mappedLoop(piece.vertices, piece.toGrid)))
  const out: PdfMeasureVertex[] = [...ordered[0]]
  for (const piece of ordered.slice(1)) {
    const joins = same(out[out.length - 1], piece[0])
    out.push(...(joins ? piece.slice(1) : piece))
  }
  return out
}

/** A reshaped Linear's pieces joined and cut again. */
export function recutSeamPath(
  pieces: readonly { geometry: PdfMeasurePolylengthGeometry; toGrid(point: Point2): Point2 }[],
  frame: SeamFrame,
): SeamPiece<PdfMeasurePolylengthGeometry>[] {
  return pathPieces(
    joinedPath(pieces.map((piece) => ({ vertices: piece.geometry.points, toGrid: piece.toGrid }))),
    frame,
  )
}

/** A reshaped dimension's pieces joined and cut again, from its first end to its last. */
export function recutSeamLength(
  pieces: readonly { geometry: PdfMeasureLengthGeometry; toGrid(point: Point2): Point2 }[],
  frame: SeamFrame,
): SeamPiece<PdfMeasureLengthGeometry>[] {
  const path = joinedPath(
    pieces.map((piece) => ({
      vertices: [piece.geometry.a, piece.geometry.b],
      toGrid: piece.toGrid,
    })),
  )
  const gridScale = (toGrid: (point: Point2) => Point2) => {
    const origin = toGrid({ x: 0, y: 0 })
    const unit = toGrid({ x: 1, y: 0 })
    return Math.hypot(unit.x - origin.x, unit.y - origin.y)
  }
  const first = path[0]
  const last = path[path.length - 1]
  const at = (p: Point2, q: Point2) => p.x === q.x && p.y === q.y
  // Each witness start comes from the piece that holds that end of the joined path, if one does.
  const holdsA = pieces.find((piece) => at(piece.toGrid(piece.geometry.a), first))
  const holdsB = pieces.find((piece) => at(piece.toGrid(piece.geometry.b), last))
  const witnessA = holdsA?.geometry.witnessAMm
  const witnessB = holdsB?.geometry.witnessBMm
  // Read from grid mm, so its offset and witness starts are in grid mm too.
  return cutSeamLength(
    {
      a: first,
      b: last,
      offsetMm: pieces[0].geometry.offsetMm * gridScale(pieces[0].toGrid),
      ...(holdsA && witnessA !== undefined
        ? { witnessAMm: witnessA * gridScale(holdsA.toGrid) }
        : {}),
      ...(holdsB && witnessB !== undefined
        ? { witnessBMm: witnessB * gridScale(holdsB.toGrid) }
        : {}),
    },
    (point) => point,
    frame,
  )
}

// ── Counts ───────────────────────────────────────────────────────────────────────────────────

/** How far `cell`'s page is turned from the page `toGrid` reads, radians. */
function pageTurn(toGrid: (point: Point2) => Point2, cell: SeamCell): number {
  const a = cell.toPage(toGrid({ x: 0, y: 0 }))
  const b = cell.toPage(toGrid({ x: 1, y: 0 }))
  return Math.atan2(b.y - a.y, b.x - a.x)
}

/** A count's points on one page or several, each to the sheet that owns it. */
export function recutSeamCount(
  pieces: readonly { geometry: PdfMeasureCountGeometry; toGrid(point: Point2): Point2 }[],
  frame: SeamFrame,
): SeamPiece<PdfMeasureCountGeometry>[] {
  const held = new Map<
    SeamCell,
    {
      points: Point2[]
      rotations: number[]
      marks: string[]
      itemGroupIds: string[]
      itemGroups: PdfCountItemGroup[]
    }
  >()
  for (const { geometry, toGrid } of pieces) {
    const values = countPointValues(geometry)
    geometry.points.forEach((point, index) => {
      const grid = toGrid(point)
      const cell = seamOwnerAt(frame, grid) ?? nearestCell(frame, grid)
      let bucket = held.get(cell)
      if (!bucket)
        held.set(
          cell,
          (bucket = { points: [], rotations: [], marks: [], itemGroupIds: [], itemGroups: [] }),
        )
      bucket.points.push(cell.toPage(grid))
      bucket.rotations.push(values.rotations[index] + pageTurn(toGrid, cell))
      bucket.marks.push(values.marks[index])
      // Pieces are counts of their own: their groups' ids may meet here with other values.
      const group = countItemGroupOf(geometry, index)
      bucket.itemGroupIds.push(group ? holdCountItemGroup(bucket.itemGroups, group) : '')
    })
  }
  return frame.cells.flatMap((cell) => {
    const bucket = held.get(cell)
    return bucket
      ? [
          {
            cell,
            geometry: countGeometry(bucket.points, bucket),
            ...(held.size === 1 ? { whole: true as const } : {}),
          },
        ]
      : []
  })
}

export const cutSeamCount = (
  geometry: PdfMeasureCountGeometry,
  toGrid: (point: Point2) => Point2,
  frame: SeamFrame,
): SeamPiece<PdfMeasureCountGeometry>[] => recutSeamCount([{ geometry, toGrid }], frame)
