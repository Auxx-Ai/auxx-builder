/**
 * Clip plan: a clip of a plan whose outline is a zone of a zone set grown by a margin (a pour, a
 * level's part), or a polygon drawn on the page (the Clip tool in its polygon shape,
 * `board-clip.ts`). Pure, page mm.
 *
 * The zone's outer loops (holes ignored: a hole in a pour is part of its plan) are flattened (arcs
 * as chords), grown by the margin with square corners (a mitred buffer), joined, and cut to the
 * page. Zones in several pieces that stay apart after the margin become their convex hull, so the
 * clip is one polygon.
 */
import { choiceFieldsOf, zoneChoiceIn } from '../takeoff/zone-choices'
import Coordinate from 'jsts/org/locationtech/jts/geom/Coordinate.js'
import GeometryFactory, {
  type Polygon as JstsPolygon,
} from 'jsts/org/locationtech/jts/geom/GeometryFactory.js'
import BufferOp from 'jsts/org/locationtech/jts/operation/buffer/BufferOp.js'
import BufferParameters from 'jsts/org/locationtech/jts/operation/buffer/BufferParameters.js'
import OverlayOp from 'jsts/org/locationtech/jts/operation/overlay/OverlayOp.js'
import { convexHull } from '../../geometry/convex-hull'
import { pointInPolygon } from '../../geometry/vec2'
import type { BoardPagePoint, BoardRegion } from '../../board/model'
import type { PdfDocument } from '../model/document'
import type { PdfZoneMarkup } from '../model/markup'
import { flattenVertices } from '../model/polygon'
import { roundDecimals } from '../../units/numbers'

/** Adjustable constants of Clip plan. */
export const CLIP_PLAN = Object.freeze({
  /** The margin around a zone, page mm. */
  defaultMarginMm: 10,
  maxMarginMm: 500,
  /** How far a mitred corner may reach, in margins. */
  mitreLimit: 5,
})

interface Geometry extends JstsPolygon {
  getNumGeometries(): number
  getGeometryN(index: number): Geometry
  getGeometryType(): string
  isEmpty(): boolean
}

const factory = new GeometryFactory()
const polygonOf = (points: readonly BoardPagePoint[]) =>
  factory.createPolygon(
    factory.createLinearRing([...points, points[0]].map((p) => new Coordinate(p.x, p.y))),
    [],
  )

/** The outer loops of a zone (those inside no other loop), flattened, page mm. */
export function zoneOuterLoops(zone: Pick<PdfZoneMarkup, 'geometry'>): BoardPagePoint[][] {
  const loops = zone.geometry.loops
    .map((loop) => flattenVertices(loop, true))
    .filter((loop) => loop.length >= 3)
  return loops.filter(
    (loop, i) => !loops.some((other, j) => j !== i && pointInPolygon(loop[0], other)),
  )
}

/** The exterior ring of a jsts polygon, without the closing point. */
const ringPoints = (polygon: Geometry): BoardPagePoint[] => {
  const coordinates = polygon.getExteriorRing().getCoordinates()
  return coordinates.slice(0, -1).map((c) => ({ x: c.x, y: c.y }))
}

/**
 * The clip region of `zone` grown by `marginMm` and cut to a page of `widthMm` × `heightMm`; null
 * when nothing of it is on the page.
 */
export function zoneClipRegion(
  zone: Pick<PdfZoneMarkup, 'geometry'>,
  marginMm: number,
  page: { widthMm: number; heightMm: number },
): BoardRegion | null {
  const loops = zoneOuterLoops(zone)
  if (!loops.length) return null
  const margin = Math.min(CLIP_PLAN.maxMarginMm, Math.max(0, marginMm))
  const params = new BufferParameters(
    8,
    BufferParameters.CAP_FLAT,
    BufferParameters.JOIN_MITRE,
    CLIP_PLAN.mitreLimit,
  )
  let joined: Geometry | null = null
  for (const loop of loops) {
    const grown = (
      margin > 0 ? BufferOp.bufferOp(polygonOf(loop), margin, params) : polygonOf(loop)
    ) as Geometry
    joined = joined ? (OverlayOp.union(joined, grown) as Geometry) : grown
  }
  if (!joined) return null
  const sheet = polygonOf([
    { x: 0, y: 0 },
    { x: page.widthMm, y: 0 },
    { x: page.widthMm, y: page.heightMm },
    { x: 0, y: page.heightMm },
  ])
  let cut = OverlayOp.intersection(joined, sheet) as Geometry
  if (cut.isEmpty()) return null
  let points: BoardPagePoint[]
  if (cut.getGeometryType() === 'Polygon') points = ringPoints(cut)
  else {
    const all: BoardPagePoint[] = []
    for (let i = 0; i < cut.getNumGeometries(); i++) {
      const part = cut.getGeometryN(i)
      if (part.getGeometryType() === 'Polygon') all.push(...ringPoints(part))
    }
    points = convexHull(all)
    cut = polygonOf(points) as Geometry
  }
  if (points.length < 3) return null
  const round = (value: number) => roundDecimals(value, 2)
  const rounded = points.map((p) => ({ x: round(p.x), y: round(p.y) }))
  // An upright rectangle is saved as a box.
  const xs = [...new Set(rounded.map((p) => p.x))]
  const ys = [...new Set(rounded.map((p) => p.y))]
  if (rounded.length === 4 && xs.length === 2 && ys.length === 2) {
    const x = Math.min(...xs)
    const y = Math.min(...ys)
    return {
      kind: 'box',
      box: { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y },
    }
  }
  return { kind: 'polygon', points: rounded }
}

/**
 * A zone of a PDF as Clip plan offers it, by a choice field it gives: `zoneSetId` and `zoneSetName`
 * are the field's (kept under their names, which boards save).
 */
export interface ClipPlanZone {
  zoneId: string
  zoneSetId: string
  zoneSetName: string
  name: string
  pageId: string
  pageLabel: string
}

/**
 * The zones of `document` by the choice fields they give (in the list's order), each with its
 * page: a zone giving two choice fields is offered under each.
 */
export function clipPlanZones(document: PdfDocument): ClipPlanZone[] {
  const out: ClipPlanZone[] = []
  for (const field of choiceFieldsOf(document))
    for (const markup of document.records.markups) {
      if (markup.kind !== 'zone') continue
      const name = zoneChoiceIn(markup, field.id)
      if (name === undefined) continue
      const page = document.pages.find((item) => item.id === markup.pageId)
      if (!page) continue
      out.push({
        zoneId: markup.id,
        zoneSetId: field.id,
        zoneSetName: field.name,
        name,
        pageId: page.id,
        pageLabel: page.label,
      })
    }
  return out
}
