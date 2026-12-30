/**
 * Splitting takeoff objects by zones, as pure functions. For one takeoff object and one zone set,
 * the object's geometry is clipped by the zones of that set on its page:
 *
 * - **lengths** (length, polylength, perimeter) split by the length inside each zone: every edge is
 *   cut where it crosses a zone's outline and each piece belongs to the zone holding its midpoint (a
 *   piece along a shared border to the first such zone in name order), so the parts always add up;
 *   a piece outside every zone but within `PDF_ZONES.borderSnapMm` of a zone's border (an edge
 *   traced a hair outside the zone it follows) goes to that zone;
 * - **areas** split by the area inside each zone: the filled region (A5: every filled part with its
 *   holes, even-odd) clipped as a whole (a `jsts` overlay, as `src/geometry/regions.ts` clips); a
 *   piece outside every zone no wider than `PDF_ZONES.borderSnapMm` along a zone's border (the
 *   sliver between an outline and the zone it was traced over) is folded into that zone;
 * - **counts** by the zone holding each point (a sized count's point whole, by its center: its
 *   footprint area, perimeter, contact area and volume go with it);
 * - the rest is **(No zone)** (`name: null`).
 *
 * Bulged edges are flattened at `CLIP_FLATTEN_MM` for clipping only; a part's paper measure is its
 * share of the object's exact paper measure (`paperMeasure`), so arcs keep their true length. Segment
 * counts are not split: each segment belongs to the zone holding its midpoint. Volumes and wall
 * areas follow in proportion: `zonePartQuantities` scales a part's paper measure as the whole
 * object's is scaled (`measureValue`'s `measured`, per scale region since `AR-3`) and runs it
 * through `realQuantities` with the object's settings (waste per part, counts rounded up).
 *
 * A Linear drawn as a band splits by its centerline, the line it is measured on, segment by segment
 * where its segments differ in justification (B15).
 *
 * An area's holes are not shared out: each goes whole to the part whose zone holds its center, so a
 * part's hole measures by value are its own holes'.
 *
 * Results are cached by the object's geometry and the set's zones on its page.
 *
 * `splitByPolygon` clips by one plain polygon with the same machinery (no zones, no cache): the
 * precise overlap of a markup and a changed area (`markup-in-area.ts`, SR3).
 *
 * `zoneCellSplit` clips by several sets at once: one cell per zone (or (No zone)) of each set, so
 * "deck by pour and by clear height" adds up exactly.
 *
 * Since `TK-1` a zone set is a category set, and both splits give each part its **value** by the
 * rule of `model/category.ts` (TK5): an object with a value assigned by hand in a set is one part
 * of that value (its zones of the set do not split it); the part outside every zone takes the value
 * of the view it is drawn in for a set by view (the view holding the object's middle, a count's
 * each point), else the condition's default; each part says where its value came from (`origin`).
 * The geometry is cached; the values are applied after, so assigning one costs no clipping. A
 * condition that opts out of a set's zones (takeoff-agent- followups.md) is not split by that set:
 * every object of it is one part of its default there (`origin` `default`, no zone), as a value by
 * hand is, while the other sets split it.
 *
 * A set limited to families (`PdfZoneSet.usedBy`) does not exist for an object in another family:
 * the object is one whole part with no value, `notUsed`, whatever it holds by hand and whatever
 * zones it lies in, so its quantities stay whole and every reader of a part's value reads nothing.
 * `notUsed` keeps it apart from (No value), which asks for a value.
 *
 * Several values by hand split by copy, not by geometry: a wall on three levels is three whole
 * parts of its set, share 1 each, and `multiplier.ts` counts the whole object that often.
 *
 * A count whose items hold their own values is read here as its pieces (`countItemPieces`), each an
 * ordinary count: `zoneSplit` of the record gives their parts together, for what asks where a
 * record lies. The geometric caches key on the geometry and so tell two pieces of one count apart,
 * and hold nothing a piece's values change: what height or inputs give is worked out per part from
 * the settings of the object passed in (`zonePartQuantities`).
 *
 * Takeoff fields: a zone gives fields values (`zoneFields`; a zone not upgraded yet, its categories
 * by set id), and the zones giving one field are a layer. `fieldLayerSplit` clips an object by the
 * layers of several fields at once, as `zoneCellSplit` clips by sets, and gives each cell the zones
 * it lies in; the resolver (`field-values.ts`, `fieldSplit`) gives each cell its values by the one
 * order (F5). `zonesAt` is where a whole object, a count's point or an edge lies when no split was
 * asked for.
 */
import { naturalCollator } from '../../units/collation'
import { isFieldNames } from '../model/field'
import Coordinate from 'jsts/org/locationtech/jts/geom/Coordinate.js'
import GeometryFactory, {
  type Polygon as JstsPolygon,
} from 'jsts/org/locationtech/jts/geom/GeometryFactory.js'
import OverlayOp from 'jsts/org/locationtech/jts/operation/overlay/OverlayOp.js'
import BufferOp from 'jsts/org/locationtech/jts/operation/buffer/BufferOp.js'
import IsValidOp from 'jsts/org/locationtech/jts/operation/valid/IsValidOp.js'
import { PDF_ZONES } from '../../config/pdf-policy'
import { type Point2, pointRingsDistance } from '../../geometry/vec2'
import {
  countItemPieceOf,
  countItemPieces,
  countItemPieceShare,
  hasCountItemPieces,
} from '../model/count-geometry'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'
import type { PdfField, PdfFieldPlaceValue, PdfFieldValue } from '../model/field'
import { pointInPolygon } from '../model/polygon'
import type { PdfZoneMarkup } from '../model/markup'
import {
  type PdfCategoryOrigin,
  viewCategoryAt,
  zoneChoiceOf,
  zoneGives,
  isZoneMarkup,
  zoneMarkups,
} from '../model/zone'
import {
  conditionCategoryDefaultOf,
  conditionOptsOutOf,
  handCategoryOf,
  markupMiddle,
  setAppliesToMarkup,
  setUsedInFolder,
  viewCategoryOf,
} from '../model/category'
import { folderChain } from '../model/condition-family'
import { countFootprintMeasure } from '../measure/count-footprint'
import { bandSpecOf, resolveMeasurementSettings } from '../measure/chain'
import { polygonsOf } from './overlay-polygons'
import {
  bulgeSweep,
  countedQuantities,
  type PaperHole,
  type PaperMeasure,
  paperMeasure,
  polylengthSteps,
  quantityApplies,
  type RealQuantities,
  realQuantities,
  slopeFactor,
} from '../measure/quantities'
import { withVaryingSizes } from '../measure/chain'
import {
  varyingLengthRatio,
  varyingRangesOf,
  varyingValuesOf,
  withVaryingMeasures,
} from '../measure/varying-read'
import { applyConditionFormulas } from '../measure/condition-formulas'
import { partOfSideSlope, sideSlopeOfMarkup } from '../measure/side-slope'
import { countsAsOf } from './counts-as'
import {
  bandMeasuredMarkup,
  formulaScope,
  measuredQuantities,
  measurementScale,
} from '../measure/scale'
import { defaultPerimeterFrom, type PdfPerimeterFrom } from '../model/measurement-type'
import { isOuterLoop, regionFilledParts } from '../model/region'
import {
  measureBasis,
  NO_ZONES_SPLIT,
  type StoredMeasures,
  storedMeasuresOf,
} from '../measure/stored-measures'

/** Chord tolerance of bulged edges when clipping (plan: 0.25 mm), page mm. */
export const CLIP_FLATTEN_MM = 0.25
/** Most chords one arc is flattened into. */
const MAX_ARC_SEGMENTS = 256
/** Shares below this are dropped as overlay noise. */
const SHARE_EPSILON = 1e-9

/** The takeoff kinds: what zones split. */
export const TAKEOFF_KINDS = [
  'measure-polylength',
  'measure-area',
  'measure-perimeter',
  'measure-count',
] as const
export type PdfTakeoffKind = (typeof TAKEOFF_KINDS)[number]
export type PdfTakeoffMarkup = Extract<PdfMeasurementMarkup, { kind: PdfTakeoffKind }>

export const isTakeoffMarkup = (markup: PdfMarkup): markup is PdfTakeoffMarkup =>
  (TAKEOFF_KINDS as readonly string[]).includes(markup.kind)

/**
 * The name of a part without a value in a set (TK10): outside every zone, with no value by hand or
 * by its condition's default (the Summary's and the column's label).
 */
export const NO_ZONE_LABEL = '(No value)'

/** One part of a split: a value of the set (by name), or (No value). */
export interface PdfZoneSplitPart {
  /** The part's value: its zone's name, the hand value or the condition default; `null`: none. */
  name: string | null
  /** The zone on the object's page (none for a part outside every zone or valued by hand). */
  zoneId: string | null
  /** Where `name` came from; null with `name`. */
  origin: PdfCategoryOrigin | null
  /** The set does not apply to the object (TK28): no value, and none asked for. */
  notUsed?: true
  /** Its share of the object's quantity, 0 to 1 (lengths by length, areas by area, counts by points). */
  share: number
  /** Its part of the object's paper measure (lengths, areas, counts). */
  paper: PaperMeasure
  /** Segments whose midpoint lies in it (length and polylength; 0 for the other kinds). */
  segments: number
}

export interface PdfZoneSplit {
  markupId: string
  setId: string
  /** Zones in name order, then (No zone); parts with nothing in them are left out. */
  parts: PdfZoneSplitPart[]
}

// ── Flattening ──────────────────────────────────────────────────────────────────────────────

/** The points of an arc from `a` to `b` bent by `bulge`, `a` excluded, `b` included. */
function arcPoints(a: Point2, b: Point2, bulge: number, toleranceMm: number): Point2[] {
  const chord = Math.hypot(b.x - a.x, b.y - a.y)
  if (!bulge || chord <= 1e-12) return [{ x: b.x, y: b.y }]
  const sweep = bulgeSweep(bulge)
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  const normal = { x: -(b.y - a.y) / chord, y: (b.x - a.x) / chord }
  const h = chord / 2 / Math.tan(sweep / 2)
  const center = { x: mid.x + normal.x * h, y: mid.y + normal.y * h }
  const radius = Math.hypot(a.x - center.x, a.y - center.y)
  const step = radius > toleranceMm ? 2 * Math.acos(1 - toleranceMm / radius) : Math.PI / 2
  const count = Math.min(MAX_ARC_SEGMENTS, Math.max(2, Math.ceil(Math.abs(sweep) / step)))
  const start = Math.atan2(a.y - center.y, a.x - center.x)
  const out: Point2[] = []
  for (let k = 1; k < count; k++) {
    const t = start + (sweep * k) / count
    out.push({
      x: center.x + radius * Math.cos(t),
      y: center.y + radius * Math.sin(t),
    })
  }
  out.push({ x: b.x, y: b.y })
  return out
}

/**
 * The polylines of a chain's segments flattened at `toleranceMm`: one polyline per segment (its
 * first point included), so a segment's midpoint can be found on its own.
 */
export function flattenSegments(
  vertices: readonly PdfMeasureVertex[],
  closed: boolean,
  toleranceMm = CLIP_FLATTEN_MM,
): Point2[][] {
  const out: Point2[][] = []
  const n = vertices.length
  const segments = closed ? n : n - 1
  for (let i = 0; i < segments; i++) {
    const a = vertices[i]
    const b = vertices[(i + 1) % n]
    out.push([{ x: a.x, y: a.y }, ...arcPoints(a, b, a.bulge ?? 0, toleranceMm)])
  }
  return out
}

/** A closed loop flattened at `toleranceMm` (first point not repeated). */
export function flattenLoop(
  vertices: readonly PdfMeasureVertex[],
  toleranceMm = CLIP_FLATTEN_MM,
): Point2[] {
  return flattenSegments(vertices, true, toleranceMm).flatMap((points) => points.slice(0, -1))
}

// ── Lines ───────────────────────────────────────────────────────────────────────────────────

/**
 * A zone flattened for clipping: every loop as a ring, and its filled parts (A5). `zone` names the
 * part (a zone markup's id and its value of the set clipped by, or any area clipped as a zone,
 * `splitByPolygon`).
 */
interface ZonePolygon {
  zone: { id: string; name: string }
  /** Every loop of the zone, flattened (even-odd: inside an odd number of rings is inside). */
  rings: Point2[][]
  /** The filled parts: an outer ring index with its holes' indexes. */
  parts: { outer: number; holes: number[] }[]
}

/** A zone of set `setId` as a polygon, named by its value of that set (several since schema 74). */
function zonePolygon(zone: PdfZoneMarkup, setId: string): ZonePolygon {
  return {
    zone: { id: zone.id, name: zoneChoiceOf(zone, setId) ?? '' },
    rings: zone.geometry.loops.map((loop) => flattenLoop(loop)),
    parts: regionFilledParts(zone.geometry.loops),
  }
}

/** Where `point` lies in a zone (even-odd over its rings; on any ring: boundary). */
function placeInZone(point: Point2, zone: ZonePolygon): 'inside' | 'boundary' | 'outside' {
  let inside = false
  for (const ring of zone.rings) {
    const place = pointInPolygon(point, ring)
    if (place === 'boundary') return 'boundary'
    if (place === 'inside') inside = !inside
  }
  return inside ? 'inside' : 'outside'
}

/** The parameters in (0, 1) where segment ab crosses or touches an edge of `polygon`. */
function crossings(a: Point2, b: Point2, polygon: readonly Point2[], out: number[]): void {
  const dx = b.x - a.x
  const dy = b.y - a.y
  for (let i = 0; i < polygon.length; i++) {
    const p = polygon[i]
    const q = polygon[(i + 1) % polygon.length]
    const ex = q.x - p.x
    const ey = q.y - p.y
    const denominator = dx * ey - dy * ex
    if (Math.abs(denominator) < 1e-15) continue
    const px = p.x - a.x
    const py = p.y - a.y
    const t = (px * ey - py * ex) / denominator
    const u = (px * dy - py * dx) / denominator
    if (t > 0 && t < 1 && u >= -1e-12 && u <= 1 + 1e-12) out.push(t)
  }
}

/**
 * The parameters in (0, 1) where a vertex of `polygon` within `PDF_ZONES.borderSnapMm` of segment
 * ab projects onto it: where a piece running a hair outside a border passes from one zone's border
 * to the next, so each side snaps to its own zone (`pieceZoneIndex`).
 */
function nearVertexCuts(a: Point2, b: Point2, polygon: readonly Point2[], out: number[]): void {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const span = dx * dx + dy * dy
  if (span <= 0) return
  for (const p of polygon) {
    const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / span
    if (t <= 0 || t >= 1) continue
    if (Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)) <= PDF_ZONES.borderSnapMm)
      out.push(t)
  }
}

/** The zone holding `point` (inside first, then on a border, in name order), or -1. */
function zoneIndexAt(point: Point2, zones: readonly ZonePolygon[]): number {
  let border = -1
  for (let i = 0; i < zones.length; i++) {
    const place = placeInZone(point, zones[i])
    if (place === 'inside') return i
    if (place === 'boundary' && border < 0) border = i
  }
  return border
}

/** The distance from `point` to the nearest border (any ring) of `zone`. */
const borderDistance = (point: Point2, zone: ZonePolygon): number =>
  pointRingsDistance(point, zone.rings)

/**
 * The zone whose border lies within `PDF_ZONES.borderSnapMm` of every one of `points` (a piece
 * outside every zone: its ends and middle), the nearest; -1 for none.
 */
function zoneAlongBorder(points: readonly Point2[], zones: readonly ZonePolygon[]): number {
  let found = -1
  let nearest = Infinity
  zones.forEach((zone, index) => {
    let far = 0
    for (const point of points) {
      far = Math.max(far, borderDistance(point, zone))
      if (far > PDF_ZONES.borderSnapMm) return
    }
    if (far < nearest) {
      nearest = far
      found = index
    }
  })
  return found
}

/** The zone of the straight piece ab of an edge: the zone holding its middle, else along its border. */
function pieceZoneIndex(a: Point2, b: Point2, zones: readonly ZonePolygon[]): number {
  const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  const index = zoneIndexAt(middle, zones)
  return index >= 0 ? index : zoneAlongBorder([a, middle, b], zones)
}

/**
 * The zone a segment (a flattened polyline) counts in: the one holding its halfway point, else the
 * one whose border that point lies along.
 */
function segmentZoneIndex(points: readonly Point2[], zones: readonly ZonePolygon[]): number {
  const halfway = halfwayPoint(points)
  const index = zoneIndexAt(halfway, zones)
  return index >= 0 ? index : zoneAlongBorder([halfway], zones)
}

/**
 * Each piece of a polyline cut where it crosses the borders of any of `sets`' zones, as the piece's
 * two ends and its length: the piece lies wholly inside one zone of each set, or outside it.
 */
function forEachCutPiece(
  points: readonly Point2[],
  sets: readonly (readonly ZonePolygon[])[],
  visit: (from: Point2, to: Point2, length: number) => void,
): void {
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]
    const b = points[i + 1]
    const span = Math.hypot(b.x - a.x, b.y - a.y)
    if (span <= 0) continue
    const cuts = [0, 1]
    for (const zones of sets)
      for (const zone of zones)
        for (const ring of zone.rings) {
          crossings(a, b, ring, cuts)
          nearVertexCuts(a, b, ring, cuts)
        }
    cuts.sort((x, y) => x - y)
    for (let k = 1; k < cuts.length; k++) {
      const piece = cuts[k] - cuts[k - 1]
      if (piece <= 0) continue
      const at = (t: number) => ({ x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) })
      visit(at(cuts[k - 1]), at(cuts[k]), piece * span)
    }
  }
}

/** The length of a polyline inside each zone (index `zones.length`: outside every zone). */
function polylineLengths(points: readonly Point2[], zones: readonly ZonePolygon[]): number[] {
  const lengths = new Array<number>(zones.length + 1).fill(0)
  forEachCutPiece(points, [zones], (from, to, length) => {
    const index = pieceZoneIndex(from, to, zones)
    lengths[index < 0 ? zones.length : index] += length
  })
  return lengths
}

/** The point halfway along a polyline. */
function halfwayPoint(points: readonly Point2[]): Point2 {
  let total = 0
  for (let i = 0; i + 1 < points.length; i++)
    total += Math.hypot(points[i + 1].x - points[i].x, points[i + 1].y - points[i].y)
  let left = total / 2
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]
    const b = points[i + 1]
    const span = Math.hypot(b.x - a.x, b.y - a.y)
    if (span >= left && span > 0) {
      const t = left / span
      return { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) }
    }
    left -= span
  }
  return points[points.length - 1]
}

// ── Areas ───────────────────────────────────────────────────────────────────────────────────

const factory = new GeometryFactory()
const ring = (points: readonly Point2[]) =>
  factory.createLinearRing([...points, points[0]].map((p) => new Coordinate(p.x, p.y)))
const jstsPolygon = (outer: readonly Point2[], holes: readonly (readonly Point2[])[] = []) =>
  factory.createPolygon(ring(outer), holes.filter((hole) => hole.length >= 3).map(ring))

/**
 * The filled area of a region (its filled parts with their holes, A5) inside each zone (index
 * `zones.length`: the rest).
 */
function regionAreas(
  loops: readonly (readonly PdfMeasureVertex[])[],
  zones: readonly ZonePolygon[],
): number[] {
  const areas = new Array<number>(zones.length + 1).fill(0)
  const flat = loops.map((loop) => flattenLoop(loop))
  // The filled parts are disjoint: each is clipped on its own and the pieces add up.
  const parts = regionFilledParts(loops).map((part) => ({
    first: flat[part.outer][0],
    polygon: jstsPolygon(
      flat[part.outer],
      part.holes.map((hole) => flat[hole]),
    ),
  }))
  const total = parts.reduce((sum, part) => sum + part.polygon.getArea(), 0)
  let inside = 0
  const allClips = zones.map(zoneClips)
  zones.forEach((zone, index) => {
    // The zone's filled parts are disjoint too: each pair is clipped and the pieces add up.
    const clips = allClips[index]
    let area = 0
    for (const part of parts) {
      try {
        let inPart = 0
        for (const clip of clips)
          inPart += (OverlayOp.intersection(part.polygon, clip) as { getArea(): number }).getArea()
        area += inPart
      } catch {
        // An overlay jsts cannot node: the zone holding the part's first corner takes it all.
        if (placeInZone(part.first, zone) !== 'outside') area += part.polygon.getArea()
      }
    }
    areas[index] = area
    inside += area
  })
  let outside = Math.max(0, total - inside)
  // Slivers outside every zone along a zone's border go to that zone (`PDF_ZONES.borderSnapMm`).
  if (zones.length && outside > total * SHARE_EPSILON)
    try {
      let rest = parts.map((part) => part.polygon as JstsPolygon)
      for (const clips of allClips)
        for (const clip of clips)
          rest = rest.flatMap((polygon) => polygonsOf(OverlayOp.difference(polygon, clip)))
      for (const sliver of foldSlivers(rest, allClips).folded) {
        const area = Math.min(outside, sliver.polygon.getArea())
        areas[sliver.index] += area
        outside -= area
      }
    } catch {
      // An overlay jsts cannot node: the rest stays outside.
    }
  areas[zones.length] = outside
  return areas
}

// ── The split ───────────────────────────────────────────────────────────────────────────────

/** The zones of a frozen markups list by set and page, read once per list. */
const zonesByPage = new WeakMap<readonly PdfMarkup[], Map<string, PdfZoneMarkup[]>>()
/** The lists read during a `withZoneScan`; null outside one. */
let scanned: WeakMap<readonly PdfMarkup[], Map<string, PdfZoneMarkup[]>> | null = null

/**
 * Runs `read`, which must be synchronous and change nothing, keeping each document's zones by set
 * and page for its length, so reading thousands of parts does not scan the document per part
 * (`setZonesOnPage`). A document read from the library is not frozen, so the frozen lists' memo
 * does not reach it; here the list cannot change while the memo lives.
 */
export function withZoneScan<T>(read: () => T): T {
  const close = openZoneScan()
  try {
    return read()
  } finally {
    close()
  }
}

/**
 * `withZoneScan` for a read that gives the thread back between slices: open, read synchronously,
 * close before any `await`, so no other code ever runs inside a scan. The close of a scan already
 * open does nothing: the outer one holds it.
 */
export function openZoneScan(): () => void {
  if (scanned) return () => {}
  scanned = new WeakMap()
  return () => {
    scanned = null
  }
}

export function setZonesOnPage(
  document: Pick<PdfDocument, 'records'>,
  setId: string,
  pageId: string,
): PdfZoneMarkup[] {
  const all = document.records.markups
  // Only a list that can no longer change (a committed document's, a query's) is kept, or one
  // inside a `withZoneScan`, for that scan only.
  const memo = Object.isFrozen(all) ? zonesByPage : scanned
  // Zones that give a value of the set (several sets per zone since schema 74), by that value.
  const byValue = (set: string) => (a: PdfZoneMarkup, b: PdfZoneMarkup) =>
    naturalCollator.compare(zoneChoiceOf(a, set) ?? '', zoneChoiceOf(b, set) ?? '')
  if (!memo)
    return zoneMarkups(all)
      .filter((zone) => zoneGives(zone, setId) && zone.pageId === pageId)
      .sort(byValue(setId))
  let byKey = memo.get(all)
  if (!byKey) {
    byKey = new Map()
    for (const zone of zoneMarkups(all))
      for (const set of Object.keys(zone.zoneFields)) {
        const key = `${set}\n${zone.pageId}`
        const list = byKey.get(key)
        if (list) list.push(zone)
        else byKey.set(key, [zone])
      }
    for (const [key, list] of byKey) list.sort(byValue(key.slice(0, key.indexOf('\n'))))
    memo.set(all, byKey)
  }
  return [...(byKey.get(`${setId}\n${pageId}`) ?? [])]
}

/**
 * A part's paper measure: lengths and areas by its share; an area's perimeter and a perimeter's
 * enclosed area (takeoff Quantity 2) in proportion too; segment counts by the segments it holds.
 */
const scaled = (paper: PaperMeasure, share: number, segments: number): PaperMeasure => ({
  ...(paper.lengthMm !== undefined ? { lengthMm: paper.lengthMm * share } : {}),
  ...(paper.areaMm2 !== undefined ? { areaMm2: paper.areaMm2 * share } : {}),
  ...(paper.perimeterMm !== undefined ? { perimeterMm: paper.perimeterMm * share } : {}),
  ...(paper.enclosedAreaMm2 !== undefined
    ? { enclosedAreaMm2: paper.enclosedAreaMm2 * share }
    : {}),
  ...(paper.segmentCount !== undefined ? { segmentCount: segments } : {}),
  ...(paper.loopLengths
    ? {
        loopLengths: {
          outerMm: paper.loopLengths.outerMm * share,
          innerMm: paper.loopLengths.innerMm * share,
          totalMm: paper.loopLengths.totalMm * share,
        },
      }
    : {}),
})

/** The parts of a split from weights per zone (last entry: (No zone)). */
function partsOf(
  zones: readonly ZonePolygon[],
  weights: readonly number[],
  paper: PaperMeasure,
  segments: readonly number[],
  counts?: readonly number[],
): PdfZoneSplitPart[] {
  const total = weights.reduce((sum, value) => sum + value, 0)
  const parts: PdfZoneSplitPart[] = []
  const indexes: number[] = []
  weights.forEach((weight, index) => {
    const share = total > 0 ? weight / total : index === zones.length ? 1 : 0
    if (share <= SHARE_EPSILON && !segments[index]) return
    const zone = zones[index]?.zone ?? null
    parts.push({
      name: zone?.name ?? null,
      zoneId: zone?.id ?? null,
      origin: zone ? 'zone' : null,
      share,
      paper: counts ? { count: counts[index] } : scaled(paper, share, segments[index] ?? 0),
      segments: segments[index] ?? 0,
    })
    indexes.push(index)
  })
  if (paper.holes) {
    const holes = holesByPart(paper.holes, parts, (hole) => {
      const at = zoneIndexAt(hole.center, zones)
      return indexes.indexOf(at < 0 ? zones.length : at)
    })
    parts.forEach((part, index) => {
      part.paper.holes = holes[index]
    })
  }
  return parts
}

/**
 * An area's holes by part (HF11): each hole whole in the part `partOf` gives it (the part whose
 * zone holds its center), else in the largest part.
 */
function holesByPart(
  holes: readonly PaperHole[],
  parts: readonly { share: number }[],
  partOf: (hole: PaperHole) => number,
): PaperHole[][] {
  const out = parts.map((): PaperHole[] => [])
  if (!parts.length) return out
  let largest = 0
  parts.forEach((part, index) => {
    if (part.share > parts[largest].share) largest = index
  })
  for (const hole of holes) {
    const at = partOf(hole)
    out[at >= 0 && at < parts.length ? at : largest].push(hole)
  }
  return out
}

/** A length's chains as measured: a perimeter's loops by its Perimeter from (A6). */
function measuredChains(
  markup: Extract<PdfTakeoffMarkup, { kind: 'measure-polylength' | 'measure-perimeter' }>,
  perimeterFrom: PdfPerimeterFrom,
): {
  chains: { vertices: PdfMeasureVertex[]; closed: boolean }[]
  steps: readonly number[]
} {
  // A perimeter's loops by its Perimeter from (A6): outer loops, holes, or every loop.
  const chains =
    markup.kind === 'measure-polylength'
      ? [{ vertices: markup.geometry.points, closed: false }]
      : markup.geometry.loops
          .filter((_, index) => {
            if (perimeterFrom === 'total') return true
            return isOuterLoop(markup.geometry.loops, index) === (perimeterFrom === 'outer')
          })
          .map((loop) => ({ vertices: loop, closed: true }))
  // A band's square steps (B14) are neither length nor segments (B15).
  const steps = markup.kind === 'measure-polylength' ? polylengthSteps(markup.geometry) : []
  return { chains, steps }
}

function computeSplit(
  markup: PdfTakeoffMarkup,
  setId: string,
  zones: readonly PdfZoneMarkup[],
  perimeterFrom: PdfPerimeterFrom,
): PdfZoneSplit {
  return splitByPolygons(
    markup,
    setId,
    zones.map((zone) => zonePolygon(zone, setId)),
    perimeterFrom,
  )
}

/**
 * The split of one takeoff object, as drawn, by one simple polygon (page mm, not closed, no bulges):
 * the zone split's machinery with the polygon as the only zone (`markup-in-area.ts`, SR3: a changed
 * area's rectangle). The part inside has `zoneId` and `name` `id`; the rest is (No zone). Not cached.
 */
export function splitByPolygon(
  markup: PdfTakeoffMarkup,
  polygon: readonly Point2[],
  perimeterFrom: PdfPerimeterFrom,
  id = 'area',
): PdfZoneSplit {
  const area: ZonePolygon = {
    zone: { id, name: id },
    rings: [[...polygon]],
    parts: [{ outer: 0, holes: [] }],
  }
  return splitByPolygons(markup, '', [area], perimeterFrom)
}

function splitByPolygons(
  markup: PdfTakeoffMarkup,
  setId: string,
  polygons: readonly ZonePolygon[],
  perimeterFrom: PdfPerimeterFrom,
): PdfZoneSplit {
  const none = polygons.length
  const paper = paperMeasure(markup, perimeterFrom)
  const result = (parts: PdfZoneSplitPart[]): PdfZoneSplit => ({
    markupId: markup.id,
    setId,
    parts,
  })
  const segmentCounts = new Array<number>(none + 1).fill(0)
  switch (markup.kind) {
    case 'measure-count': {
      const counts = new Array<number>(none + 1).fill(0)
      for (const point of markup.geometry.points) {
        const index = zoneIndexAt(point, polygons)
        counts[index < 0 ? none : index] += 1
      }
      return result(partsOf(polygons, counts, paper, segmentCounts, counts))
    }
    case 'measure-area': {
      const parts = partsOf(
        polygons,
        regionAreas(markup.geometry.loops, polygons),
        paper,
        segmentCounts,
      )
      if (markup.geometry.varyingFieldIds?.length) {
        const rings = regionCellRings(markup.geometry.loops, [polygons])
        for (const part of parts) {
          const index = polygons.findIndex((polygon) => polygon.zone.id === part.zoneId)
          const held = rings?.get(String(index < 0 ? none : index))
          if (held) part.paper.partRings = held
        }
      }
      return result(parts)
    }
    case 'measure-polylength':
    case 'measure-perimeter': {
      const { chains, steps } = measuredChains(markup, perimeterFrom)
      const lengths = new Array<number>(none + 1).fill(0)
      for (const chain of chains)
        for (const [at, segment] of flattenSegments(chain.vertices, chain.closed).entries()) {
          if (steps.includes(at)) continue
          polylineLengths(segment, polygons).forEach((value, index) => {
            lengths[index] += value
          })
          if (markup.kind !== 'measure-perimeter') {
            const index = segmentZoneIndex(segment, polygons)
            segmentCounts[index < 0 ? none : index] += 1
          }
        }
      return result(partsOf(polygons, lengths, paper, segmentCounts))
    }
  }
}

// ── Cache ───────────────────────────────────────────────────────────────────────────────────

/** Most splits kept (per object and set revision). */
const CACHE_LIMIT = 20_000
const cache = new Map<string, PdfZoneSplit>()
const zoneSignatures = new WeakMap<readonly PdfMarkup[], Map<string, string>>()

function zonesSignature(
  all: readonly PdfMarkup[],
  zones: readonly PdfZoneMarkup[],
  key: string,
): string {
  let byKey = zoneSignatures.get(all)
  if (!byKey) zoneSignatures.set(all, (byKey = new Map()))
  let signature = byKey.get(key)
  if (signature === undefined) {
    signature = JSON.stringify(zones.map((zone) => [zone.id, zone.zoneFields, zone.geometry.loops]))
    byKey.set(key, signature)
  }
  return signature
}

/** Parts summed into one (shares, paper measures and segments), named `name` from `origin`. */
function mergedPart(
  parts: readonly Omit<PdfZoneSplitPart, 'name' | 'zoneId' | 'origin'>[],
  name: string,
  origin: PdfCategoryOrigin,
): PdfZoneSplitPart {
  const paper: PaperMeasure = {}
  const out = paper as Record<string, unknown>
  for (const part of parts)
    for (const [key, value] of Object.entries(part.paper)) {
      if (typeof value === 'number') out[key] = ((out[key] as number | undefined) ?? 0) + value
      else if (key === 'holes' && Array.isArray(value))
        out[key] = [...((out[key] as PaperHole[] | undefined) ?? []), ...(value as PaperHole[])]
      else if (key === 'partRings' && Array.isArray(value))
        out[key] = [...((out[key] as Point2[][] | undefined) ?? []), ...(value as Point2[][])]
      else if (key === 'loopLengths' && value) {
        const loops = value as {
          outerMm: number
          innerMm: number
          totalMm: number
        }
        const sum = (out[key] as typeof loops | undefined) ?? {
          outerMm: 0,
          innerMm: 0,
          totalMm: 0,
        }
        out[key] = {
          outerMm: sum.outerMm + loops.outerMm,
          innerMm: sum.innerMm + loops.innerMm,
          totalMm: sum.totalMm + loops.totalMm,
        }
      }
    }
  return {
    name,
    zoneId: null,
    origin,
    share: parts.reduce((sum, part) => sum + part.share, 0),
    paper,
    segments: parts.reduce((sum, part) => sum + part.segments, 0),
  }
}

/** The place of an object in a set that does not apply to it (TK28): no value, and none asked for. */
const NOT_USED_PLACE = { name: null, zoneId: null, origin: null, notUsed: true } as const

// ── The rule of a set, read from its field ──────────────────────
//
// Since the upgrade (schema 75) a set is the choice field of its id: whether it applies (Used by,
// U1), the value by hand, the opt-out (F8, F9), the value by view and the defaults (condition, then
// family, then the field's own; F5 levels 5 to 7) are the field's. A set id that is no field (a
// document read before the upgrade) keeps the old reads of `model/category.ts`.

/** The project field of id `setId`, the set's since the upgrade; undefined: none. */
const fieldOfSet = (document: Pick<PdfDocument, 'records'>, setId: string): PdfField | undefined =>
  document.records.fields?.find((field) => field.id === setId)

/** The condition of `markup` and its folders, nearest first. */
function conditionOf(document: Pick<PdfDocument, 'records'>, markup: PdfMarkup) {
  const typeId = 'typeId' in markup ? markup.typeId : undefined
  const type = typeId
    ? document.records.measurementTypes.find((entry) => entry.id === typeId)
    : undefined
  return {
    type,
    folders: folderChain(document.records.takeoffFolders, type?.folderId),
  }
}

/** A choice value's first name, a number or yes/no as text; undefined for none. */
function choiceText(value: PdfFieldValue | undefined): string | undefined {
  const name = isFieldNames(value) ? value[0] : Array.isArray(value) ? undefined : value
  if (name === undefined) return undefined
  const text = String(name).trim()
  return text || undefined
}

/** TK28, U1: whether set (field) `setId` reaches the family of `markup`. */
function appliesToMarkup(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  setId: string,
): boolean {
  const field = fieldOfSet(document, setId)
  if (!field) return setAppliesToMarkup(document, markup, setId)
  if (!field.usedBy?.length) return true
  const { type } = conditionOf(document, markup)
  return !type || setUsedInFolder(field, document.records.takeoffFolders, type.folderId)
}

/** `markup`'s value of `setId` by hand: a piece's group first (F5 level 1), then the object's. */
const heldValueOf = (markup: PdfMarkup, setId: string): PdfFieldValue | undefined =>
  markup.kind === 'zone' || !('fields' in markup)
    ? undefined
    : (countItemPieceOf(markup)?.group?.fields?.[setId] ?? markup.fields?.[setId])

/** The value `markup` holds by hand in `setId` (its first, when it holds several). */
function handValueOf(markup: PdfMarkup, setId: string): string | undefined {
  const held = heldValueOf(markup, setId)
  if (isFieldNames(held)) return choiceText(held)
  return handCategoryOf(markup, setId)
}

/**
 * The values `markup` holds by hand in `setId` when it holds several (WB59, F11): in the field's
 * choice order, others after by name; null for one value or none.
 */
function heldValuesOf(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  setId: string,
): string[] | null {
  const field = fieldOfSet(document, setId)
  const held = heldValueOf(markup, setId)
  // takeoff-fields.md M5: several values are a list in `fields`; one value or none is no copies.
  if (!field || !isFieldNames(held)) return null
  const names = [...new Set(held.map((name) => name.trim()).filter(Boolean))]
  if (names.length < 2 || !appliesToMarkup(document, markup, setId)) return null
  const order = (field.choices ?? []).map((choice) => choice.name.trim().toLowerCase())
  const rank = (name: string) => {
    const at = order.indexOf(name.toLowerCase())
    return at < 0 ? order.length : at
  }
  return names.sort((a, b) => rank(a) - rank(b) || naturalCollator.compare(a, b))
}

/** F5 levels 5 to 7: the constant default of the condition, its family, else the field's own. */
function defaultValueOf(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  setId: string,
): string | undefined {
  const field = fieldOfSet(document, setId)
  if (!field) return conditionCategoryDefaultOf(document, markup, setId)
  const { type, folders } = conditionOf(document, markup)
  const family = folders.find((folder) => folder.family?.fieldDefaults?.[setId])?.family
  const given = type?.fieldDefaults?.[setId] ?? family?.fieldDefaults?.[setId] ?? field.default
  if (given?.kind === 'constant') return choiceText(given.value)
  // A formula default is the resolver's (`field-values.ts`); a set's old default otherwise.
  return given ? undefined : conditionCategoryDefaultOf(document, markup, setId)
}

/** F8, F9 (TF4): zones and views do not set `setId` for `markup`. */
function skipsPlacesOf(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  setId: string,
): boolean {
  const field = fieldOfSet(document, setId)
  if (!field) return conditionOptsOutOf(document, markup, setId)
  const { type, folders } = conditionOf(document, markup)
  return (
    !!field.drawingReads ||
    !!type?.fieldZoneOptOut?.includes(setId) ||
    folders.some((folder) => folder.family?.fieldZoneOptOut?.includes(setId))
  )
}

/**
 * The value of `setId` by view at `at` (default: the markup's middle). One name: what a cut reads,
 * for fields whose zones cut the drawing. The system Levels field never cuts (F11, `cutsDrawing`),
 * so a by-view list (PLV7) reads whole through the resolver (`heldAt`), a cut piece as well.
 */
function viewValueOf(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  setId: string,
  at: Point2 | null = markupMiddle(markup),
): string | undefined {
  const field = fieldOfSet(document, setId)
  if (!field) return viewCategoryOf(document, markup, setId, at)
  if (!field.byView || !at) return undefined
  return viewCategoryAt(field, markup.pageId, at)?.trim() || undefined
}

/**
 * The value an object takes in `setId` whatever zones it lies in: by hand, else its default when
 * zones do not set the field for it (F8, F9; TF5); null when its zones decide.
 */
function fixedValue(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  setId: string,
): { name: string; origin: 'hand' | 'default' } | null {
  const hand = handValueOf(markup, setId)
  if (hand) return { name: hand, origin: 'hand' }
  if (!skipsPlacesOf(document, markup, setId)) return null
  const opted = defaultValueOf(document, markup, setId)
  return opted ? { name: opted, origin: 'default' } : null
}

/**
 * The value of the part outside every zone of `setId` (at `at`, default the markup's middle) and
 * where it came from: the view's, else the default (condition, family, field); null for none.
 */
function outsideValue(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  setId: string,
  at: Point2 | null = markupMiddle(markup),
): { name: string; origin: 'view' | 'default' } | null {
  const view = viewValueOf(document, markup, setId, at)
  if (view) return { name: view, origin: 'view' }
  const fallback = defaultValueOf(document, markup, setId)
  return fallback ? { name: fallback, origin: 'default' } : null
}

/**
 * The split of one takeoff object by the zones of `setId` on its page, each part with its value by
 * the rule: one part for a value assigned by hand, the view's value or else the condition's default
 * on the part outside every zone. `null` for a markup that is not a takeoff object. Ready for the
 * Summary's breakdown and the panel's Category select.
 */
export function zoneSplit(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  setId: string,
): PdfZoneSplit | null {
  if (hasCountItemPieces(markup)) return piecesZoneSplit(document, markup, setId)
  const split = geometricZoneSplit(document, markup, setId)
  if (!split) return null
  // TK28: applied after the cached geometry, so a set's list costs no clipping.
  if (!appliesToMarkup(document, markup, setId))
    return { ...split, parts: [{ ...mergedPart(split.parts, '', 'hand'), ...NOT_USED_PLACE }] }
  const fixed = fixedValue(document, markup, setId)
  if (fixed) {
    // WB59: several values are each a whole copy of the object, so their shares add up past 1.
    const names = heldValuesOf(document, markup, setId) ?? [fixed.name]
    return { ...split, parts: names.map((name) => mergedPart(split.parts, name, fixed.origin)) }
  }
  const fallback = outsideValue(document, markup, setId)
  if (!fallback) return split
  return {
    ...split,
    parts: split.parts.map((part) =>
      part.name === null ? { ...part, name: fallback.name, origin: fallback.origin } : part,
    ),
  }
}

const paperPieces = new WeakMap<PaperMeasure, PdfTakeoffMarkup>()

/**
 * `paper` (a part of a Linear's piece, as `fieldSplit` of the record gives it) as a measure that says
 * which piece it is of, so `zonePartQuantities` of the record reads the piece's values. A new object.
 */
export function paperOfPiece(paper: PaperMeasure, piece: PdfMarkup): PaperMeasure {
  const own = { ...paper }
  paperPieces.set(own, piece as PdfTakeoffMarkup)
  return own
}

/**
 * The split of a count whose items, or a Linear whose segments, hold their own values, as one record
 * reads it (its values in a set, its zones for a filter): its pieces' parts, those of one value and
 * place as one, each share of the whole record. Quantities are never read from it: a part's real
 * values are its piece's.
 */
function piecesZoneSplit(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  setId: string,
): PdfZoneSplit {
  const parts = new Map<string, PdfZoneSplitPart>()
  for (const piece of countItemPieces(markup))
    for (const part of zoneSplit(document, piece, setId)?.parts ?? []) {
      const share = part.share * countItemPieceShare(piece)
      const key = [part.zoneId, part.origin, part.name?.trim().toLowerCase()].join('\u0000')
      const held = parts.get(key)
      if (held) {
        held.share += share
        const { paper } = mergedPart([held, part], '', 'hand')
        held.paper = paper
        held.segments += part.segments
      } else parts.set(key, { ...part, share })
    }
  // Name order, then (No value), as a set's parts always are.
  const ordered = [...parts.values()].sort((a, b) =>
    a.name === null
      ? b.name === null
        ? 0
        : 1
      : b.name === null
        ? -1
        : naturalCollator.compare(a.name, b.name),
  )
  return { markupId: markup.id, setId, parts: ordered }
}

/**
 * The splits the project index keeps for `markup` (`stored-measures.ts`), when they were taken
 * under the inputs it is measured under now; undefined otherwise (measured from the geometry).
 */
function keptSplits(
  markup: PdfTakeoffMarkup,
  perimeterFrom: PdfPerimeterFrom,
  settings: ReturnType<typeof resolveMeasurementSettings>,
  scale: ReturnType<typeof measurementScale>,
): StoredMeasures['splits'] | undefined {
  const kept = storedMeasuresOf(markup)
  if (!kept?.splits) return undefined
  return kept.basis ===
    measureBasis(perimeterFrom, bandSpecOf(settings.type, markup.overrides), scale)
    ? kept.splits
    : undefined
}

/**
 * The split of one takeoff object by the zones of `setId` on its page as drawn (no hand values or
 * defaults); cached by its geometry and the zones.
 */
export function geometricZoneSplit(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  setId: string,
): PdfZoneSplit | null {
  if (!isTakeoffMarkup(markup)) return null
  const zones = setZonesOnPage(document, setId, markup.pageId)
  const settings = resolveMeasurementSettings(document, markup)
  const perimeterFrom = settings.quantities.perimeterFrom ?? defaultPerimeterFrom(markup.kind)
  // A band splits by its centerline, the geometry `measureValue` measures.
  const scale = measurementScale(document, markup)
  // A record read from a project sheet's index: its split when taken under these inputs.
  const kept = keptSplits(markup, perimeterFrom, settings, scale)
  if (kept) {
    const split = kept[zones.length ? setId : NO_ZONES_SPLIT]
    if (split) return split.setId === setId ? split : { ...split, setId }
  }
  const measured = (
    scale ? bandMeasuredMarkup(markup, settings, scale) : markup
  ) as PdfTakeoffMarkup
  const key = [
    setId,
    markup.id,
    markup.kind,
    perimeterFrom,
    JSON.stringify(measured.geometry),
    zonesSignature(document.records.markups, zones, `${setId}\n${markup.pageId}`),
  ].join('\n')
  const cached = cache.get(key)
  if (cached) return cached
  const split = computeSplit(measured, setId, zones, perimeterFrom)
  if (cache.size >= CACHE_LIMIT) cache.clear()
  cache.set(key, split)
  return split
}

/**
 * The values of `setId` an object has (the Markups List's category column): its zones' names in
 * name order, the hand value or the condition default, each once.
 */
export function markupZoneNames(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  setId: string,
): string[] {
  const split = zoneSplit(document, markup, setId)
  const names = split ? split.parts.flatMap((part) => (part.name === null ? [] : [part.name])) : []
  return [...new Set(names)]
}

/**
 * The zone of `setId` holding each point of a count, by name (`null`: (No zone)), index-aligned
 * with its points: the zone the split gives the point (inside first, then on a border, in name
 * order). A sized point goes whole to the zone of its center.
 */
export function countPointZoneNames(
  document: Pick<PdfDocument, 'records'>,
  markup: Extract<PdfMarkup, { kind: 'measure-count' }>,
  setId: string,
): (string | null)[] {
  if (!appliesToMarkup(document, markup, setId)) return markup.geometry.points.map(() => null)
  // Each item by its own values: a hand value may be some items' only.
  if (hasCountItemPieces(markup)) {
    const names = new Array<string | null>(markup.geometry.points.length).fill(null)
    for (const piece of countItemPieces(markup)) {
      const own = countPointZoneNames(document, piece, setId)
      countItemPieceOf(piece)?.indexes.forEach((index, at) => {
        names[index] = own[at]
      })
    }
    return names
  }
  // A hand value is every point's (and an opted-out default, TF5); a point outside the zones takes
  // its view's value, else the default.
  const fixed = fixedValue(document, markup, setId)
  if (fixed) return markup.geometry.points.map(() => fixed.name)
  const polygons = setZonesOnPage(document, setId, markup.pageId).map((zone) =>
    zonePolygon(zone, setId),
  )
  return markup.geometry.points.map((point) => {
    const index = zoneIndexAt(point, polygons)
    if (index >= 0) return polygons[index].zone.name
    return outsideValue(document, markup, setId, point)?.name ?? null
  })
}

/** `part` scaled as `whole` is to `scaledWhole`, field by field (lengths and areas). */
function scaledLike(part: PaperMeasure, whole: PaperMeasure, scaledWhole: PaperMeasure) {
  const factor = (a: number | undefined, b: number | undefined) =>
    a !== undefined && b !== undefined && a > 0 ? b / a : 1
  const out: PaperMeasure = { ...part }
  for (const key of ['lengthMm', 'areaMm2', 'perimeterMm', 'enclosedAreaMm2'] as const) {
    const value = part[key]
    if (value !== undefined) out[key] = value * factor(whole[key], scaledWhole[key])
  }
  const loops = part.loopLengths
  if (loops && whole.loopLengths && scaledWhole.loopLengths) {
    const w = whole.loopLengths
    const s = scaledWhole.loopLengths
    out.loopLengths = {
      outerMm: loops.outerMm * factor(w.outerMm, s.outerMm),
      innerMm: loops.innerMm * factor(w.innerMm, s.innerMm),
      totalMm: loops.totalMm * factor(w.totalMm, s.totalMm),
    }
  }
  // An area's holes: each as the whole object's hole of the same loop is scaled.
  if (part.holes) {
    const holes = scaledWhole.holes
    out.holes = part.holes.map((hole) => holes?.find((item) => item.loop === hole.loop) ?? hole)
  }
  return out
}

/**
 * The real quantities of one part (`realQuantities` with the object's scales and settings), or
 * null when the object needs a scale and has none. Counts and waste are per part.
 */
export function zonePartQuantities(
  document: PdfDocument,
  given: PdfTakeoffMarkup,
  part: Pick<PdfZoneSplitPart, 'paper'>,
): RealQuantities | null {
  // A part of a record's split that is a piece's (`paperOfPiece`) reads that piece's values.
  const markup = paperPieces.get(part.paper) ?? given
  const value = measuredQuantities(document, markup)
  if (markup.kind !== 'measure-count' && !value.scale) return null
  const footprint =
    markup.kind === 'measure-count' ? countFootprintMeasure(value.settings.type) : null
  // VF9: a part of an area reads its varying fields' averages over itself.
  const rings = part.paper.partRings
  const fields = document.records.fields
  const varying = rings ? varyingValuesOf(markup, fields, rings) : undefined
  const settings = withVaryingSizes(value.settings, varying, document, markup)
  // The whole object's edges are not this part's, so an edge length by tag reads blank here and the
  // row reads the field resolver's, which cuts the edges by part (`edgeLengthOf`).
  const scope = {
    ...formulaScope(document, settings, markup, footprint),
    edgeLengthByTag: undefined,
  }
  return applyConditionFormulas(
    countedQuantities(
      withVaryingMeasures(
        realQuantities(
          markup.kind,
          scaledLike(part.paper, value.paper, value.measured),
          1,
          settings.quantities,
          bandSpecOf(value.settings.type, markup.overrides),
          footprint,
          partOfSideSlope(
            sideSlopeOfMarkup(
              document,
              markup,
              value.settings.type,
              value.settings.quantities.depthMm,
              value.scale?.ratio,
            ),
            value.paper.areaMm2 ? (part.paper.areaMm2 ?? 0) / value.paper.areaMm2 : 0,
          ),
        ),
        markup,
        document.records,
        settings.quantities.depthMm,
        varyingLengthRatio(value.paper, value.measured, value.scale?.ratio),
        quantityApplies('slopeRad', markup.kind) ? slopeFactor(settings.quantities.slopeRad) : 1,
        rings,
      ),
      countsAsOf(document, markup),
    ),
    varying ? { ...scope, varying, varyingRanges: varyingRangesOf(markup, fields, rings) } : scope,
  )
}

// ── Several sets together ──────────────────────────────────────────────────────────

/** The value of one set a cell has (`name: null`: that set's (No value)), as a part's. */
export interface PdfZoneCellZone {
  setId: string
  name: string | null
  zoneId: string | null
  origin: PdfCategoryOrigin | null
  /** The set does not apply to the object (TK28): no value, and none asked for. */
  notUsed?: true
}

/**
 * One cell of a split by several zone sets: the piece of the object inside one zone (or (No zone))
 * of every set, clipped exactly. Share, paper measure and segments as a part's.
 */
export interface PdfZoneCellPart extends Omit<PdfZoneSplitPart, 'name' | 'zoneId' | 'origin'> {
  /** One per set, in the order the sets were given. */
  zones: readonly PdfZoneCellZone[]
}

export interface PdfZoneCellSplit {
  markupId: string
  setIds: readonly string[]
  /**
   * Cells ordered by the first set's zones (name order, then (No zone)), then the second's, and so
   * on; cells with nothing in them are left out. The shares add up to 1, or to the number of values
   * a markup holds in a set of `severalValues` (WB59: each is a whole copy).
   */
  parts: PdfZoneCellPart[]
}

/** Weights by cell: a cell's key is one zone index per set (`zones.length`: (No zone)). */
type CellWeights = Map<string, { key: number[]; weight: number; segments: number }>

const cellAt = (point: Point2, sets: readonly (readonly ZonePolygon[])[]): number[] =>
  sets.map((zones) => {
    const index = zoneIndexAt(point, zones)
    return index < 0 ? zones.length : index
  })

function addToCell(cells: CellWeights, key: number[], weight: number, segments = 0): void {
  const id = key.join(',')
  const cell = cells.get(id)
  if (cell) {
    cell.weight += weight
    cell.segments += segments
  } else cells.set(id, { key, weight, segments })
}

/** A polyline's length by cell: cut where it crosses any set's zones, each piece by its midpoint. */
function polylineCellLengths(
  points: readonly Point2[],
  sets: readonly (readonly ZonePolygon[])[],
  cells: CellWeights,
): void {
  forEachCutPiece(points, sets, (from, to, length) => {
    addToCell(
      cells,
      sets.map((zones) => {
        const index = pieceZoneIndex(from, to, zones)
        return index < 0 ? zones.length : index
      }),
      length,
    )
  })
}

const areaOf = (polygons: readonly JstsPolygon[]) =>
  polygons.reduce((sum, polygon) => sum + polygon.getArea(), 0)

/** `zoneClips` by polygon: never changed, and a layer's polygons are kept per list (`layerSets`). */
const clipsOfPolygons = new WeakMap<ZonePolygon, JstsPolygon[]>()

/** A zone's filled parts as `jsts` polygons (disjoint, A5). */
function zoneClips(zone: ZonePolygon): JstsPolygon[] {
  let clips = clipsOfPolygons.get(zone)
  if (!clips) {
    clips = zone.parts.map((clip) =>
      jstsPolygon(
        zone.rings[clip.outer],
        clip.holes.map((hole) => zone.rings[hole]),
      ),
    )
    clipsOfPolygons.set(zone, clips)
  }
  return clips
}

const validPolygons = new WeakMap<JstsPolygon, boolean>()

function validPolygon(polygon: JstsPolygon): boolean {
  let valid = validPolygons.get(polygon)
  if (valid === undefined) {
    valid = IsValidOp.isValid(polygon as never)
    validPolygons.set(polygon, valid)
  }
  return valid
}

/**
 * The overlap of two polygons. Most zones of a page are nowhere near an object, so those are not
 * overlaid: the result is empty. Only for valid polygons, as an overlay of a broken one can throw
 * wherever the other lies, and what throws decides the part (`regionCellAreas`).
 */
function overlapOf(polygon: JstsPolygon, clip: JstsPolygon): JstsPolygon[] {
  const a = (polygon as unknown as Enveloped).getEnvelopeInternal()
  const b = (clip as unknown as Enveloped).getEnvelopeInternal()
  if (!a.intersects(b) && validPolygon(polygon) && validPolygon(clip)) return []
  return polygonsOf(OverlayOp.intersection(polygon, clip))
}

interface Enveloped {
  getEnvelopeInternal(): { intersects(other: unknown): boolean }
}

/**
 * The slivers of `rest` (a region outside every zone of a set) along the zones' borders, folded
 * into them: a piece of `rest` no wider than `PDF_ZONES.borderSnapMm` (twice its area over its
 * perimeter) goes, zone by zone in order, to each zone (`clips[index]`, its filled parts) for what
 * lies within that distance of it. `rest` is what is left outside every zone.
 */
function foldSlivers(
  rest: readonly JstsPolygon[],
  clips: readonly (readonly JstsPolygon[])[],
): { folded: { polygon: JstsPolygon; index: number }[]; rest: JstsPolygon[] } {
  const tolerance = PDF_ZONES.borderSnapMm
  const folded: { polygon: JstsPolygon; index: number }[] = []
  const kept: JstsPolygon[] = []
  let grown: unknown[][] | null = null
  for (const polygon of rest) {
    const area = polygon.getArea()
    const perimeter = (polygon as unknown as { getLength(): number }).getLength()
    if (!(area > 0) || (2 * area) / perimeter > tolerance) {
      kept.push(polygon)
      continue
    }
    grown ??= clips.map((zone) => zone.map((clip) => BufferOp.bufferOp(clip, tolerance)))
    let left = [polygon]
    grown.forEach((zone, index) => {
      for (const halo of zone) {
        if (!left.length) return
        const inside = left.flatMap((piece) => polygonsOf(OverlayOp.intersection(piece, halo)))
        if (!inside.length) continue
        for (const piece of inside) folded.push({ polygon: piece, index })
        left = left.flatMap((piece) => polygonsOf(OverlayOp.difference(piece, halo)))
      }
    })
    kept.push(...left)
  }
  return { folded, rest: kept }
}

/**
 * A region's filled area by cell. Set by set, every piece so far is intersected with each zone of
 * the next set, and what lies in none of them is the piece minus its zones (its area by
 * subtraction, exact since one set's zones on a page do not overlap); the last set's remainders
 * need no geometry.
 */
function regionCellAreas(
  loops: readonly (readonly PdfMeasureVertex[])[],
  sets: readonly (readonly ZonePolygon[])[],
  cells: CellWeights,
): void {
  const flat = loops.map((loop) => flattenLoop(loop))
  const filled = regionFilledParts(loops).map((part) =>
    jstsPolygon(
      flat[part.outer],
      part.holes.map((hole) => flat[hole]),
    ),
  )
  interface Piece {
    key: number[]
    polygons: JstsPolygon[]
    area: number
  }
  let pieces: Piece[] = [{ key: [], polygons: filled, area: areaOf(filled) }]
  const noise = pieces[0].area * SHARE_EPSILON
  sets.forEach((zones, at) => {
    const last = at === sets.length - 1
    const clips = zones.map(zoneClips)
    const next: Piece[] = []
    for (const piece of pieces) {
      let children: Piece[] = []
      try {
        let inside = 0
        let rest = piece.polygons
        zones.forEach((_, index) => {
          const polygons = piece.polygons.flatMap((polygon) =>
            clips[index].flatMap((clip) => overlapOf(polygon, clip)),
          )
          const area = areaOf(polygons)
          inside += area
          if (area > noise) children.push({ key: [...piece.key, index], polygons, area })
          if (!last)
            for (const clip of clips[index])
              rest = rest.flatMap((polygon) => polygonsOf(OverlayOp.difference(polygon, clip)))
        })
        let area = Math.max(0, piece.area - inside)
        // Slivers outside every zone along a zone's border go to that zone (`PDF_ZONES`).
        if (area > noise && zones.length) {
          if (last)
            for (const clip of clips.flat())
              rest = rest.flatMap((polygon) => polygonsOf(OverlayOp.difference(polygon, clip)))
          const slivers = foldSlivers(rest, clips)
          for (const sliver of slivers.folded) {
            const share = Math.min(area, sliver.polygon.getArea())
            area -= share
            const key = [...piece.key, sliver.index]
            const child = children.find((other) => other.key.join(',') === key.join(','))
            if (child) {
              child.area += share
              // Joined to the zone's piece, so the next set sees no sliver of its own.
              child.polygons = polygonsOf(
                child.polygons.reduce<unknown>(
                  (joined, polygon) => OverlayOp.union(joined, polygon),
                  sliver.polygon,
                ),
              )
            } else children.push({ key, polygons: [sliver.polygon], area: share })
          }
          rest = slivers.rest
        }
        if (area > noise)
          children.push({
            key: [...piece.key, zones.length],
            polygons: last ? [] : rest,
            area,
          })
      } catch {
        // An overlay jsts cannot node: the zone holding the piece's first corner takes it all.
        const corner = piece.polygons[0]?.getExteriorRing().getCoordinates()[0]
        const index = corner ? zoneIndexAt({ x: corner.x, y: corner.y }, zones) : -1
        children = [{ ...piece, key: [...piece.key, index < 0 ? zones.length : index] }]
      }
      next.push(...children)
    }
    pieces = next
  })
  for (const piece of pieces) addToCell(cells, piece.key, piece.area)
}

/**
 * Where each cell of a region lies, as even-odd rings, by cell key (VF9: a part of an area with varying
 * fields reads its own exact average; slivers along a border stay where they fall, too thin to move an
 * average). Null for an overlay jsts cannot node: the parts then read the whole object's.
 */
function regionCellRings(
  loops: readonly (readonly PdfMeasureVertex[])[],
  sets: readonly (readonly ZonePolygon[])[],
): Map<string, Point2[][]> | null {
  const flat = loops.map((loop) => flattenLoop(loop))
  const ringOf = (ring: { getCoordinates(): { x: number; y: number }[] }): Point2[] =>
    ring
      .getCoordinates()
      .slice(0, -1)
      .map((at) => ({ x: at.x, y: at.y }))
  try {
    let pieces: { key: number[]; polygons: JstsPolygon[] }[] = [
      {
        key: [],
        polygons: regionFilledParts(loops).map((part) =>
          jstsPolygon(
            flat[part.outer],
            part.holes.map((hole) => flat[hole]),
          ),
        ),
      },
    ]
    for (const zones of sets) {
      const clips = zones.map(zoneClips)
      pieces = pieces.flatMap((piece) => {
        let rest = piece.polygons
        const inside = clips.map((zone, index) => {
          const polygons = piece.polygons.flatMap((polygon) =>
            zone.flatMap((clip) => polygonsOf(OverlayOp.intersection(polygon, clip))),
          )
          for (const clip of zone)
            rest = rest.flatMap((polygon) => polygonsOf(OverlayOp.difference(polygon, clip)))
          return { key: [...piece.key, index], polygons }
        })
        return [...inside, { key: [...piece.key, zones.length], polygons: rest }]
      })
    }
    return new Map(
      pieces.map((piece) => [
        piece.key.join(','),
        piece.polygons.flatMap((polygon) => {
          const rings = [ringOf(polygon.getExteriorRing())]
          for (let i = 0; i < polygon.getNumInteriorRing(); i++)
            rings.push(ringOf(polygon.getInteriorRingN(i)))
          return rings
        }),
      ]),
    )
  } catch {
    return null
  }
}

function computeCells(
  markup: PdfTakeoffMarkup,
  setIds: readonly string[],
  sets: readonly (readonly ZonePolygon[])[],
  perimeterFrom: PdfPerimeterFrom,
): PdfZoneCellSplit {
  const outside = sets.map((zones) => zones.length)
  const cells: CellWeights = new Map()
  // Outside every zone first, so an empty object is all (No zone) as `zoneSplit` gives it.
  addToCell(cells, outside, 0)
  switch (markup.kind) {
    case 'measure-count':
      for (const point of markup.geometry.points) addToCell(cells, cellAt(point, sets), 1)
      break
    case 'measure-area':
      regionCellAreas(markup.geometry.loops, sets, cells)
      break
    case 'measure-polylength':
    case 'measure-perimeter': {
      const { chains, steps } = measuredChains(markup, perimeterFrom)
      for (const chain of chains)
        for (const [at, segment] of flattenSegments(chain.vertices, chain.closed).entries()) {
          if (steps.includes(at)) continue
          polylineCellLengths(segment, sets, cells)
          if (markup.kind !== 'measure-perimeter')
            addToCell(
              cells,
              sets.map((zones) => {
                const index = segmentZoneIndex(segment, zones)
                return index < 0 ? zones.length : index
              }),
              0,
              1,
            )
        }
      break
    }
  }
  const paper = paperMeasure(markup, perimeterFrom)
  const ordered = [...cells.values()].sort((a, b) => {
    for (let i = 0; i < a.key.length; i++) if (a.key[i] !== b.key[i]) return a.key[i] - b.key[i]
    return 0
  })
  const total = ordered.reduce((sum, cell) => sum + cell.weight, 0)
  const parts: PdfZoneCellPart[] = []
  const keys: string[] = []
  for (const cell of ordered) {
    const isOutside = cell.key.every((index, at) => index === outside[at])
    const share = total > 0 ? cell.weight / total : isOutside ? 1 : 0
    if (share <= SHARE_EPSILON && !cell.segments) continue
    parts.push({
      share,
      paper:
        markup.kind === 'measure-count'
          ? { count: cell.weight }
          : scaled(paper, share, cell.segments),
      segments: cell.segments,
      zones: cell.key.map((index, at) => {
        const zone = sets[at][index]?.zone
        return {
          setId: setIds[at],
          name: zone?.name ?? null,
          zoneId: zone?.id ?? null,
          origin: zone ? ('zone' as const) : null,
        }
      }),
    })
    keys.push(cell.key.join(','))
  }
  if (paper.holes) {
    const holes = holesByPart(paper.holes, parts, (hole) =>
      keys.indexOf(cellAt(hole.center, sets).join(',')),
    )
    parts.forEach((part, index) => {
      part.paper.holes = holes[index]
    })
  }
  if (markup.kind === 'measure-area' && markup.geometry.varyingFieldIds?.length) {
    const rings = regionCellRings(markup.geometry.loops, sets)
    parts.forEach((part, index) => {
      const held = rings?.get(keys[index])
      if (held) part.paper.partRings = held
    })
  }
  return { markupId: markup.id, setIds, parts }
}

const cellCache = new Map<string, PdfZoneCellSplit>()

/**
 * The split of one takeoff object by several zone sets at once: one cell per combination of a zone
 * (or (No zone)) of each set, clipped exactly as `zoneSplit` clips by one set (lengths at every
 * set's zone edges, areas by `jsts` intersections, counts by point). `null` for a markup that is
 * not a takeoff object. One set gives `zoneSplit`'s parts; repeated set ids count once. Cached as
 * `zoneSplit` is.
 */
export function zoneCellSplit(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  setIds: readonly string[],
): PdfZoneCellSplit | null {
  if (!isTakeoffMarkup(markup)) return null
  const ids = [...new Set(setIds)]
  // TK28: a set that does not apply does not clip, and no rule gives a value in it.
  const notUsed = new Set(ids.filter((setId) => !appliesToMarkup(document, markup, setId)))
  // A set with a value by hand (or one the condition opts out of, TF5) does not clip; the others
  // do, then every cell takes its values by the rule (the hand value, the zone's, the default
  // outside the zones).
  const hands = new Map<string, { name: string; origin: 'hand' | 'default' }>()
  for (const setId of ids) {
    if (notUsed.has(setId)) continue
    const fixed = fixedValue(document, markup, setId)
    if (fixed) hands.set(setId, fixed)
  }
  const clipped = ids.filter((setId) => !hands.has(setId) && !notUsed.has(setId))
  const defaults = new Map(clipped.map((setId) => [setId, outsideValue(document, markup, setId)]))
  // Nothing to apply: the cached split as drawn.
  if (clipped.length > 1 && !hands.size && !notUsed.size && ![...defaults.values()].some(Boolean))
    return geometricCellSplit(document, markup, clipped)
  const geometric =
    clipped.length > 1
      ? geometricCellSplit(document, markup, clipped)
      : (() => {
          const split = geometricZoneSplit(document, markup, clipped[0] ?? ids[0])
          if (!split) return null
          const parts = clipped.length ? split.parts : [mergedPart(split.parts, '', 'hand')]
          return {
            markupId: markup.id,
            setIds: clipped,
            parts: parts.map(({ name, zoneId, origin, ...part }) => ({
              ...part,
              zones: clipped.length ? [{ setId: clipped[0], name, zoneId, origin }] : [],
            })),
          }
        })()
  if (!geometric) return null
  // WB59: a set holding several values gives a whole copy of each cell per value.
  const heldSet = ids.find((setId) => heldValuesOf(document, markup, setId))
  const held = heldSet ? heldValuesOf(document, markup, heldSet)! : [null]
  return {
    markupId: markup.id,
    setIds: ids,
    parts: geometric.parts.flatMap((part) =>
      held.map((value) => ({
        ...part,
        zones: ids.map((setId): PdfZoneCellZone => {
          if (notUsed.has(setId)) return { setId, ...NOT_USED_PLACE }
          const hand = hands.get(setId)
          if (hand)
            return {
              setId,
              name: setId === heldSet ? value : hand.name,
              zoneId: null,
              origin: hand.origin,
            }
          const zone = part.zones[clipped.indexOf(setId)]
          const fallback = defaults.get(setId)
          return zone.name === null && fallback
            ? { ...zone, name: fallback.name, origin: fallback.origin }
            : zone
        }),
      })),
    ),
  }
}

/** `zoneCellSplit` by two or more sets as drawn (no hand values or defaults); cached. */
export function geometricCellSplit(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfTakeoffMarkup,
  ids: readonly string[],
): PdfZoneCellSplit | null {
  const zonesBySet = ids.map((setId) => setZonesOnPage(document, setId, markup.pageId))
  const settings = resolveMeasurementSettings(document, markup)
  const perimeterFrom = settings.quantities.perimeterFrom ?? defaultPerimeterFrom(markup.kind)
  const scale = measurementScale(document, markup)
  // A record read from a project sheet's index: its cells when taken over these sets.
  const cells = keptSplits(markup, perimeterFrom, settings, scale)
    ? storedMeasuresOf(markup)?.cells
    : undefined
  if (cells && cells.setIds.length === ids.length && cells.setIds.every((id, i) => id === ids[i]))
    return cells
  const measured = (
    scale ? bandMeasuredMarkup(markup, settings, scale) : markup
  ) as PdfTakeoffMarkup
  const key = [
    ids.join(','),
    markup.id,
    markup.kind,
    perimeterFrom,
    JSON.stringify(measured.geometry),
    ...ids.map((setId, at) =>
      zonesSignature(document.records.markups, zonesBySet[at], `${setId}\n${markup.pageId}`),
    ),
  ].join('\n')
  const cached = cellCache.get(key)
  if (cached) return cached
  const split = computeCells(
    measured,
    ids,
    zonesBySet.map((zones, at) => zones.map((zone) => zonePolygon(zone, ids[at]))),
    perimeterFrom,
  )
  if (cellCache.size >= CACHE_LIMIT) cellCache.clear()
  cellCache.set(key, split)
  return split
}

// ── Edges by zones ──────────────────────────────────────────────────

/** A piece of an edge inside one zone (or (No value)) of every set, as a cell's. */
export interface PdfEdgeCellPiece {
  /** The edge's index in the list given. */
  edge: number
  /** Its share of the edge's length, 0 to 1. */
  share: number
  /** One per set, in the order the sets were given, valued by the rule (hand, zone, default). */
  zones: readonly PdfZoneCellZone[]
}

/**
 * The pieces of the edges `edges` (each a flattened polyline, page mm) of takeoff object `markup`
 * by the zones of `setIds` on its page (ET10: zones cut an edge as they cut a Linear): each edge is
 * cut where it crosses any set's zones and each piece takes the zone holding its midpoint, then
 * every piece its values by the rule of `zoneCellSplit` (a value by hand is the whole object's, the
 * condition's default outside every zone). No sets: one piece per edge. Empty for a markup that is
 * not a takeoff object.
 */
export function edgeZoneCells(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  edges: readonly { points: readonly Point2[] }[],
  setIds: readonly string[],
): PdfEdgeCellPiece[] {
  if (!isTakeoffMarkup(markup)) return []
  const ids = [...new Set(setIds)]
  const notUsed = new Set(ids.filter((setId) => !appliesToMarkup(document, markup, setId)))
  // A value by hand, or a set the condition opts out of (TF5), is every piece's.
  const hands = new Map<string, { name: string; origin: 'hand' | 'default' }>()
  for (const setId of ids) {
    if (notUsed.has(setId)) continue
    const fixed = fixedValue(document, markup, setId)
    if (fixed) hands.set(setId, fixed)
  }
  const clipped = ids.filter((setId) => !hands.has(setId) && !notUsed.has(setId))
  const sets = clipped.map((setId) =>
    setZonesOnPage(document, setId, markup.pageId).map((zone) => zonePolygon(zone, setId)),
  )
  const defaults = new Map(clipped.map((setId) => [setId, outsideValue(document, markup, setId)]))
  const out: PdfEdgeCellPiece[] = []
  edges.forEach((edge, index) => {
    const cells: CellWeights = new Map()
    polylineCellLengths(edge.points, sets, cells)
    const total = [...cells.values()].reduce((sum, cell) => sum + cell.weight, 0)
    // A zero-length edge is one piece outside every zone.
    if (total <= 0)
      addToCell(
        cells,
        sets.map((zones) => zones.length),
        1,
      )
    const whole = total > 0 ? total : 1
    for (const cell of cells.values()) {
      const share = cell.weight / whole
      if (share <= SHARE_EPSILON) continue
      out.push({
        edge: index,
        share,
        zones: ids.map((setId): PdfZoneCellZone => {
          if (notUsed.has(setId)) return { setId, ...NOT_USED_PLACE }
          const hand = hands.get(setId)
          if (hand) return { setId, name: hand.name, zoneId: null, origin: hand.origin }
          const at = clipped.indexOf(setId)
          const zone = sets[at][cell.key[at]]?.zone
          if (zone) return { setId, name: zone.name, zoneId: zone.id, origin: 'zone' }
          const fallback = defaults.get(setId)
          return fallback
            ? { setId, name: fallback.name, zoneId: null, origin: fallback.origin }
            : { setId, name: null, zoneId: null, origin: null }
        }),
      })
    }
  })
  return out
}

// ── Splits by fields ─────────────────────────────────────────────

/**
 * A zone's value of field `fieldId` (F12): its `zoneFields`; a zone not upgraded yet (no
 * `zoneFields`) gives its category of the set of that id, as the old model has it. Undefined: none.
 */
export const zoneFieldValue = (
  zone: Pick<PdfZoneMarkup, 'zoneFields'>,
  fieldId: string,
): PdfFieldPlaceValue | undefined =>
  Object.hasOwn(zone.zoneFields, fieldId) ? zone.zoneFields[fieldId] : undefined

/** The fields a zone gives a value of directly (`zoneFieldValue`), in its record's order. */
export const zoneFieldIdsOf = (zone: Pick<PdfZoneMarkup, 'zoneFields'>): string[] =>
  Object.keys(zone.zoneFields)

/** A value as the text zones of one field are ordered by. */
const fieldValueKey = (value: PdfFieldPlaceValue | undefined): string =>
  value === undefined ? '' : isFieldNames(value) ? value.join(', ') : String(value)

/** A zone as a polygon of field `fieldId`, named by its value of it. */
function fieldZonePolygon(zone: PdfZoneMarkup, fieldId: string): ZonePolygon {
  return {
    zone: { id: zone.id, name: fieldValueKey(zoneFieldValue(zone, fieldId)) },
    rings: zone.geometry.loops.map((loop) => flattenLoop(loop)),
    parts: regionFilledParts(zone.geometry.loops),
  }
}

/** The zones of a frozen markups list by field and page, read once per list. */
const fieldZonesByPage = new WeakMap<readonly PdfMarkup[], Map<string, PdfZoneMarkup[]>>()

/** Zones of field `fieldId` by its value, then by id. */
const byFieldValue =
  (fieldId: string) =>
  (a: PdfZoneMarkup, b: PdfZoneMarkup): number =>
    naturalCollator.compare(
      fieldValueKey(zoneFieldValue(a, fieldId)),
      fieldValueKey(zoneFieldValue(b, fieldId)),
    ) || naturalCollator.compare(a.id, b.id)

/**
 * The zones on page `pageId` that give field `fieldId` a value directly (F12), by that value (then
 * by id), so a piece along a shared border goes to the first, as `setZonesOnPage` orders a set's.
 * Zones of a choice field and of Repeat never overlap; those of another number field may, and
 * `fieldLayerSplit` gives what lies in several of them to the smallest (`smallestZonesFirst`).
 */
export function fieldZonesOnPage(
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
  pageId: string,
): PdfZoneMarkup[] {
  const all = document.records.markups
  if (!Object.isFrozen(all))
    return zoneMarkups(all)
      .filter((zone) => zone.pageId === pageId && zoneFieldValue(zone, fieldId) !== undefined)
      .sort(byFieldValue(fieldId))
  let byKey = fieldZonesByPage.get(all)
  if (!byKey) {
    byKey = new Map()
    for (const zone of zoneMarkups(all))
      for (const field of zoneFieldIdsOf(zone)) {
        const key = `${field}\n${zone.pageId}`
        const list = byKey.get(key)
        if (list) list.push(zone)
        else byKey.set(key, [zone])
      }
    for (const [key, list] of byKey) list.sort(byFieldValue(key.slice(0, key.indexOf('\n'))))
    fieldZonesByPage.set(all, byKey)
  }
  return [...(byKey.get(`${fieldId}\n${pageId}`) ?? [])]
}

/** The zones of a frozen markups list by page, in record order, read once per list. */
const zonesOfPages = new WeakMap<readonly PdfMarkup[], Map<string, readonly PdfZoneMarkup[]>>()

/**
 * The zones on page `pageId` in record order, whatever fields they give. Not to be changed: a
 * committed list's answer is shared, so that reading thousands of parts does not walk every markup
 * per part. A list that can still change is walked each time.
 */
export function zonesOnPage(
  document: Pick<PdfDocument, 'records'>,
  pageId: string,
): readonly PdfZoneMarkup[] {
  const all = document.records.markups
  if (!Object.isFrozen(all))
    return all.filter(
      (markup): markup is PdfZoneMarkup => isZoneMarkup(markup) && markup.pageId === pageId,
    )
  let byPage = zonesOfPages.get(all)
  if (!byPage) {
    const lists = new Map<string, PdfZoneMarkup[]>()
    for (const zone of zoneMarkups(all)) {
      const list = lists.get(zone.pageId)
      if (list) list.push(zone)
      else lists.set(zone.pageId, [zone])
    }
    zonesOfPages.set(all, (byPage = lists))
  }
  return byPage.get(pageId) ?? NO_ZONES
}

const NO_ZONES: readonly PdfZoneMarkup[] = Object.freeze([])

/** A zone's polygon as a place, by frozen zone record (`zonesAt`, asked per part per object). */
const zonePlaces = new WeakMap<PdfZoneMarkup, ZonePolygon>()

function zonePlaceOf(zone: PdfZoneMarkup): ZonePolygon {
  if (!Object.isFrozen(zone)) return fieldZonePolygon(zone, '')
  let polygon = zonePlaces.get(zone)
  if (!polygon) zonePlaces.set(zone, (polygon = fieldZonePolygon(zone, '')))
  return polygon
}

/** Zone areas by zone record (a record never changes; an edit makes a new one). */
const zoneAreas = new WeakMap<PdfZoneMarkup, number>()

/** A zone's filled area, page mm² (its filled parts less their holes, A5). */
export function zoneAreaOf(zone: PdfZoneMarkup): number {
  let area = zoneAreas.get(zone)
  if (area === undefined) {
    area = areaOf(zoneClips(fieldZonePolygon(zone, '')))
    zoneAreas.set(zone, area)
  }
  return area
}

/**
 * `zones` smallest first by filled area (`zoneAreaOf`), ties in their order (owner decision on
 * overlap): zones of a number field other than Repeat may overlap, and a part (or point) in several
 * reads the value of the SMALLEST zone holding it, so the resolver (`field-values.ts`) takes the
 * first zone of this order that gives the field. Choice fields and Repeat never overlap, so the
 * order changes nothing for them.
 */
export function smallestZonesFirst<Z extends PdfZoneMarkup>(zones: readonly Z[]): Z[] {
  return zones
    .map((zone, index) => ({ zone, index, area: zoneAreaOf(zone) }))
    .sort((a, b) => a.area - b.area || a.index - b.index)
    .map((entry) => entry.zone)
}

/**
 * The zones on page `pageId` that hold `point` (inside or on the border), whatever fields they
 * give, smallest first (`smallestZonesFirst`): where a whole object (its middle), a count's point or
 * an edge's middle lies (`PdfFieldPart` without `zoneIds`).
 */
export function zonesAt(
  document: Pick<PdfDocument, 'records'>,
  pageId: string,
  point: Point2,
): PdfZoneMarkup[] {
  return smallestZonesFirst(
    zonesOnPage(document, pageId).filter(
      (zone) => placeInZone(point, zonePlaceOf(zone)) !== 'outside',
    ),
  )
}

/** The bounding box of a zone polygon's rings. */
function ringsBox(zone: ZonePolygon) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const ring of zone.rings)
    for (const point of ring) {
      minX = Math.min(minX, point.x)
      minY = Math.min(minY, point.y)
      maxX = Math.max(maxX, point.x)
      maxY = Math.max(maxY, point.y)
    }
  return { minX, minY, maxX, maxY }
}

/** A zone polygon made of `jsts` pieces (disjoint polygons with their holes), named `zone`. */
function polygonOfPieces(zone: ZonePolygon['zone'], pieces: readonly JstsPolygon[]): ZonePolygon {
  const points = (ring: { getCoordinates(): { x: number; y: number }[] }): Point2[] =>
    ring
      .getCoordinates()
      .slice(0, -1)
      .map((at) => ({ x: at.x, y: at.y }))
  const rings: Point2[][] = []
  const parts: ZonePolygon['parts'] = []
  for (const piece of pieces) {
    const outer = rings.length
    rings.push(points(piece.getExteriorRing()))
    const holes: number[] = []
    for (let i = 0; i < piece.getNumInteriorRing(); i++) {
      holes.push(rings.length)
      rings.push(points(piece.getInteriorRingN(i)))
    }
    parts.push({ outer, holes })
  }
  return { zone, rings, parts }
}

/**
 * One field's layer of zones as disjoint polygons, in the layer's order: each zone less every
 * smaller zone of the layer it overlaps (ties: less the earlier ones), so what lies in several zones
 * of a number field goes to the smallest (`smallestZonesFirst`). A layer that does not overlap (any
 * choice field's, Repeat's) is the zones as drawn.
 */
function disjointLayer(zones: readonly PdfZoneMarkup[], fieldId: string): ZonePolygon[] {
  const polygons = zones.map((zone) => fieldZonePolygon(zone, fieldId))
  if (polygons.length < 2) return polygons
  const boxes = polygons.map(ringsBox)
  const meets = (a: number, b: number) =>
    boxes[a].minX < boxes[b].maxX &&
    boxes[b].minX < boxes[a].maxX &&
    boxes[a].minY < boxes[b].maxY &&
    boxes[b].minY < boxes[a].maxY
  const areas = zones.map(zoneAreaOf)
  return polygons.map((polygon, index) => {
    const smaller = polygons.flatMap((_, other) =>
      other !== index &&
      meets(index, other) &&
      (areas[other] < areas[index] || (areas[other] === areas[index] && other < index))
        ? [other]
        : [],
    )
    if (!smaller.length) return polygon
    const whole = zoneClips(polygon)
    let pieces = whole
    try {
      for (const other of smaller)
        for (const clip of zoneClips(polygons[other]))
          pieces = pieces.flatMap((piece) => polygonsOf(OverlayOp.difference(piece, clip)))
    } catch {
      // An overlay jsts cannot node: the zone as drawn (its first place wins, as before).
      return polygon
    }
    if (areaOf(pieces) >= areaOf(whole) * (1 - SHARE_EPSILON)) return polygon
    return polygonOfPieces(polygon.zone, pieces)
  })
}

/** One cell of a split by fields: the piece inside one zone (or none) of every field's layer. */
export interface PdfFieldLayerCell {
  /** Its share of the object's quantity, 0 to 1, as a part's. */
  share: number
  /** Its part of the object's paper measure. */
  paper: PaperMeasure
  /** Segments whose midpoint lies in it (lengths and polylengths). */
  segments: number
  /** The zones it lies in, one per layer that has one there, each once, in layer order. */
  zoneIds: string[]
}

const layerCache = new Map<string, PdfFieldLayerCell[]>()

/** `JSON.stringify` of a frozen geometry (a record's; a band's centerline is made per read). */
const geometryTexts = new WeakMap<object, string>()

function geometryText(geometry: object): string {
  if (!Object.isFrozen(geometry)) return JSON.stringify(geometry)
  let text = geometryTexts.get(geometry)
  if (text === undefined) geometryTexts.set(geometry, (text = JSON.stringify(geometry)))
  return text
}

/** The layers' disjoint polygons of a frozen markups list, by page and fields. */
const layerSetsOfLists = new WeakMap<readonly PdfMarkup[], Map<string, ZonePolygon[][]>>()

function layerSets(
  all: readonly PdfMarkup[],
  pageId: string,
  ids: readonly string[],
  layers: readonly (readonly PdfZoneMarkup[])[],
): ZonePolygon[][] {
  const sets = () => layers.map((zones, at) => disjointLayer(zones, ids[at]))
  if (!Object.isFrozen(all)) return sets()
  let byKey = layerSetsOfLists.get(all)
  if (!byKey) layerSetsOfLists.set(all, (byKey = new Map()))
  const key = `${pageId}\n${ids.join('\n')}`
  let known = byKey.get(key)
  if (!known) byKey.set(key, (known = sets()))
  return known
}

/** `layersText` of a frozen markups list, by page and fields. */
const layerTexts = new WeakMap<readonly PdfMarkup[], Map<string, string>>()

/** The layers' zones as a key: their ids, values and outlines, once per list, page and fields. */
function layersText(
  all: readonly PdfMarkup[],
  pageId: string,
  ids: readonly string[],
  layers: readonly (readonly PdfZoneMarkup[])[],
): string {
  const text = () =>
    JSON.stringify(
      layers.map((zones, at) =>
        zones.map((zone) => [zone.id, zoneFieldValue(zone, ids[at]), zone.geometry.loops]),
      ),
    )
  if (!Object.isFrozen(all)) return text()
  let byKey = layerTexts.get(all)
  if (!byKey) layerTexts.set(all, (byKey = new Map()))
  const key = `${pageId}\n${ids.join('\n')}`
  let known = byKey.get(key)
  if (known === undefined) byKey.set(key, (known = text()))
  return known
}

/**
 * The split of one takeoff object by layers of zones as drawn (F6): one layer per field of
 * `fieldIds`, the zones giving it a value directly (`fieldZonesOnPage`), clipped together exactly as
 * `zoneCellSplit` clips by several sets. No zones in any layer: one cell, the whole object. `null`
 * for a markup that is not a takeoff object. Cached by the geometry and the layers' zones. Values
 * are the resolver's to give (`field-values.ts`, `fieldSplit`).
 */
export function fieldLayerSplit(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  fieldIds: readonly string[],
): PdfFieldLayerCell[] | null {
  if (!isTakeoffMarkup(markup)) return null
  const asked = [...new Set(fieldIds)]
  const settings = resolveMeasurementSettings(document, markup)
  const perimeterFrom = settings.quantities.perimeterFrom ?? defaultPerimeterFrom(markup.kind)
  // A band splits by its centerline, as `geometricZoneSplit`.
  const scale = measurementScale(document, markup)
  const measured = (
    scale ? bandMeasuredMarkup(markup, settings, scale) : markup
  ) as PdfTakeoffMarkup
  // A first layer without zones cuts nothing and leaves every piece as it is, so fields that differ
  // only there share one clipping: the Categories scan asks for every choice field of each object.
  const firstUsed = asked.findIndex(
    (fieldId) => fieldZonesOnPage(document, fieldId, markup.pageId).length > 0,
  )
  const ids = firstUsed < 0 ? asked : asked.slice(firstUsed)
  const layers = ids.map((fieldId) => fieldZonesOnPage(document, fieldId, markup.pageId))
  if (!layers.some((zones) => zones.length)) {
    const paper = paperMeasure(measured, perimeterFrom)
    const segments = markup.kind === 'measure-perimeter' ? 0 : (paper.segmentCount ?? 0)
    return [{ share: 1, paper, segments, zoneIds: [] }]
  }
  const key = [
    ids.join(','),
    markup.id,
    markup.kind,
    perimeterFrom,
    geometryText(measured.geometry),
    layersText(document.records.markups, markup.pageId, ids, layers),
  ].join('\n')
  const cached = layerCache.get(key)
  if (cached) return cached
  const sets = layerSets(document.records.markups, markup.pageId, ids, layers)
  const cells = computeCells(measured, ids, sets, perimeterFrom).parts.map((part) => ({
    share: part.share,
    paper: part.paper,
    segments: part.segments,
    zoneIds: [
      ...new Set(part.zones.flatMap((zone) => (zone.zoneId === null ? [] : [zone.zoneId]))),
    ],
  }))
  if (layerCache.size >= CACHE_LIMIT) layerCache.clear()
  layerCache.set(key, cells)
  return cells
}

/** A piece of an edge inside one zone (or none) of every field's layer (`edgeFieldCells`). */
export interface PdfEdgeFieldPiece {
  /** The edge's index in the list given. */
  edge: number
  /** Its share of the edge's length, 0 to 1. */
  share: number
  /** The zones it lies in, one per layer that has one there, each once, in layer order. */
  zoneIds: string[]
}

/**
 * The pieces of the edges `edges` (each a flattened polyline, page mm) of `markup` by layers of
 * zones as drawn, one per field of `fieldIds` (F6, F10), as `fieldLayerSplit` clips the object: each
 * edge cut where it crosses any layer's zones, each piece in the zones holding its midpoint. Values
 * are the resolver's to give. No layers: one piece per edge.
 */
export function edgeFieldCells(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  edges: readonly { points: readonly Point2[] }[],
  fieldIds: readonly string[],
): PdfEdgeFieldPiece[] {
  const ids = [...new Set(fieldIds)]
  const sets = ids.map((fieldId) =>
    disjointLayer(fieldZonesOnPage(document, fieldId, markup.pageId), fieldId),
  )
  const out: PdfEdgeFieldPiece[] = []
  edges.forEach((edge, index) => {
    const cells: CellWeights = new Map()
    polylineCellLengths(edge.points, sets, cells)
    const total = [...cells.values()].reduce((sum, cell) => sum + cell.weight, 0)
    if (total <= 0) {
      out.push({ edge: index, share: 1, zoneIds: [] })
      return
    }
    for (const cell of cells.values()) {
      const share = cell.weight / total
      if (share <= SHARE_EPSILON) continue
      const zoneIds = cell.key.flatMap((at, layer) => {
        const zone = sets[layer][at]?.zone
        return zone ? [zone.id] : []
      })
      out.push({ edge: index, share, zoneIds: [...new Set(zoneIds)] })
    }
  })
  return out
}

/** Cells (or parts) summed into one: their shares, paper measures and segments. */
export function mergedCells(
  cells: readonly Pick<PdfFieldLayerCell, 'share' | 'paper' | 'segments'>[],
): Pick<PdfFieldLayerCell, 'share' | 'paper' | 'segments'> {
  const { share, paper, segments } = mergedPart(cells, '', 'hand')
  return { share, paper, segments }
}
