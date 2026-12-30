/**
 * Edge length by tag: what the tagged edges of areas, perimeters and Linears measure, as pure
 * queries for the Summary, the Markups List, the Estimator, the agent tools and the takeoff
 * formulas (`edgeLength`, `perimeter`).
 *
 * - **An edge** is a segment of a loop (every loop, holes included, ET4) or of a Linear, with the
 *   tags its start vertex saves (ET5). It is measured as lengths are: arcs exactly, each edge at
 *   the scale under its midpoint (a page with scale regions) else at the measurement's scale, with
 *   the slope the kind takes. A Linear drawn as a band is measured on its centerline (J2): its
 *   segments that are not square steps (B14) are its edges, in order.
 * - **Zones** cut an edge as they cut a Linear (`edgeZoneCells`): each piece takes the zone (and the
 *   values by hand or by default) of every set asked.
 * - **Repeat and copies** (stream G's `partCountFactor`): each piece counts Repeat × its copies
 *   (Levels), but an edge's tags count Repeat times only, once per object, not per copy: a wall
 *   template is one wall's (WB45, WB53).
 * - **Tags are fields**: an edge's tags are its values of tags fields (`PdfMeasureVertex.fields`,
 *   `edgeTagsOfVertex`), keyed by field id where a set's were, so every "set" below is a tags field
 *   (or an old set until stream B's upgrade). Edge length by tag stays a measure (F3;
 *   `edgeLengthOfChoice` for `edgeLengthFieldId`).
 * - **Lengths by tag** (`edgeLengthsOf`): per set that applies to edges, the length of each value
 *   (an edge with two values of a set counts in both) and of the edges with no value of the set;
 *   the untagged length is that of the edges with no tag at all.
 *
 * Real values are millimeters, neat (no waste). Nothing here is saved.
 */
import { isFieldNames } from '../model/field'
import { countsAsOf } from './counts-as'
import type { AgentTakeoffMeasure } from '../../agent/core/quantities'
import type { Point2 } from '../../geometry/vec2'
import { countItemPieceOf } from '../model/count-geometry'
import type { PdfDocument } from '../model/document'
import {
  edgeChainsOf,
  edgeTagsOfVertex,
  hasTaggableEdges,
  isEdgeTagField,
  type PdfEdgeTagMarkup,
  type PdfEdgeTags,
} from '../model/edge-tags'
import type { PdfField, PdfFieldOrigin, PdfFieldPart, PdfFieldResolved } from '../model/field'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import { defaultPerimeterFrom, type PdfPerimeterFrom } from '../model/measurement-type'
import { isOuterLoop } from '../model/region'
import { categoryKey, type PdfCategoryOrigin, zoneMarkups } from '../model/zone'
import { resolveMeasurementSettings } from '../measure/chain'
import {
  bulgedSegmentLength,
  polylengthSteps,
  quantityApplies,
  slopeFactor,
} from '../measure/quantities'
import { segmentMidpoint } from '../measure/region-scale'
import { calibrationsOnPage } from '../measure/calibrations-on-page'
import { bandMeasuredMarkup, measurementScale, scaleAt } from '../measure/scale'
// `partCountFactor` is stream G's (`takeoff-fields/G`); the phase 2 merge brings it in.
import {
  copiesFields,
  countsMoreThanOnce,
  isFirstCopy,
  partCountFactor,
  portionsCopy,
  type RepeatCopy,
  repeatFactorOf,
} from './repeat'
import { fieldValue } from './field-values'
import type { ZonedObjectQuantities } from './quantities'
import { edgeFieldCells, flattenSegments, type PdfZoneCellZone, zoneFieldIdsOf } from './zone-split'

/** One edge of a markup as measured. */
export interface PdfMeasuredEdge {
  /** Its loop (0 for a Linear) and the vertex it starts from, as saved (`PdfEdgeRef`). */
  loop: number
  index: number
  /** Its tags (absent: untagged). */
  tags?: PdfEdgeTags
  /** Whether its loop bounds a filled part from outside (a Linear's edges: true). */
  outer: boolean
  /** The edge as measured (a band's centerline), flattened for zone cuts, page mm. */
  points: Point2[]
  /** Its real length, mm: at the scale under its midpoint, with slope. */
  lengthMm: number
}

/** The real-length ratio at a point (real mm per paper mm). */
type RatioAt = (point: Point2) => number

/**
 * The edges of `markup` as measured (`PdfMeasuredEdge`), loop by loop; null for a markup without
 * taggable edges or without a scale. Arcs are measured exactly.
 */
export function measuredEdges(document: PdfDocument, markup: PdfMarkup): PdfMeasuredEdge[] | null {
  if (!hasTaggableEdges(markup.kind)) return null
  // A Linear's piece: its own segments of the record's edges, each edge in one piece only.
  const piece = countItemPieceOf(markup)
  if (piece) {
    const mine = new Set(piece.indexes)
    return measuredEdges(document, piece.record)?.filter((edge) => mine.has(edge.index)) ?? null
  }
  const measurement = markup as PdfMeasurementMarkup & PdfEdgeTagMarkup
  const scale = measurementScale(document, measurement)
  if (!scale) return null
  const settings = resolveMeasurementSettings(document, measurement)
  const slope = quantityApplies('slopeRad', measurement.kind)
    ? slopeFactor(settings.quantities.slopeRad)
    : 1
  // Per part: a chain without a scale of its own on a page with scale regions.
  const regions =
    !measurement.ownScale &&
    calibrationsOnPage(document.records.calibrations, measurement.pageId).some((c) => c.region)
  const ratioAt: RatioAt = regions
    ? (point) => (scaleAt(document, measurement.pageId, point) ?? scale).ratio
    : () => scale.ratio
  const edge = (
    loop: number,
    index: number,
    a: { x: number; y: number; bulge?: number },
    b: Point2,
    points: Point2[],
    tags: PdfEdgeTags | undefined,
    outer: boolean,
  ): PdfMeasuredEdge => ({
    loop,
    index,
    ...(tags ? { tags } : {}),
    outer,
    points,
    lengthMm: bulgedSegmentLength(a, b, a.bulge) * ratioAt(segmentMidpoint(a, b, a.bulge)) * slope,
  })
  if (measurement.kind === 'measure-polylength') {
    const saved = measurement.geometry.points
    // A band is measured on its centerline (J2): its segments other than the square steps (B14)
    // are the saved segments, in order; a line that does not pair up is measured as drawn.
    const measured = bandMeasuredMarkup(measurement, settings, scale)
    let line =
      measured.kind === 'measure-polylength'
        ? measured.geometry.points
        : measurement.geometry.points
    let steps = measured.kind === 'measure-polylength' ? polylengthSteps(measured.geometry) : []
    if (line.length - 1 - steps.length !== saved.length - 1) {
      line = saved
      steps = []
    }
    const flat = flattenSegments(line, false)
    const out: PdfMeasuredEdge[] = []
    for (let at = 0; at < line.length - 1; at++) {
      if (steps.includes(at)) continue
      const index = out.length
      out.push(
        edge(0, index, line[at], line[at + 1], flat[at], edgeTagsOfVertex(saved[index]), true),
      )
    }
    return out
  }
  const loops = measurement.geometry.loops
  return loops.flatMap((loop, l) => {
    const flat = flattenSegments(loop, true)
    const outer = isOuterLoop(loops, l)
    // A cut along a seam is no edge of the shape.
    return loop.flatMap((vertex, index) =>
      vertex.seamEdge
        ? []
        : [
            edge(
              l,
              index,
              vertex,
              loop[(index + 1) % loop.length],
              flat[index],
              edgeTagsOfVertex(vertex),
              outer && !vertex.seamHole,
            ),
          ],
    )
  })
}

/** The edges a Perimeter from setting counts (an area's or perimeter's loops, A6). */
export function perimeterEdges(
  edges: readonly PdfMeasuredEdge[],
  from: PdfPerimeterFrom,
): PdfMeasuredEdge[] {
  if (from === 'total') return [...edges]
  return edges.filter((edge) => edge.outer === (from === 'outer'))
}

/** The Perimeter from setting of `markup` (its own, else its type's, else the kind's). */
export function perimeterFromOf(document: PdfDocument, markup: PdfMeasurementMarkup) {
  const settings = resolveMeasurementSettings(document, markup)
  return settings.quantities.perimeterFrom ?? defaultPerimeterFrom(markup.kind)
}

/** The lengths of a set of edges by tag (`edgeLengthsOf`), real mm. */
export interface PdfEdgeLengths {
  /** Every edge. */
  totalMm: number
  /** The edges with no tag at all. */
  untaggedMm: number
  /**
   * By set id (the sets asked, in their order): each value's length by its name as first written,
   * and the length of the edges with no value of the set.
   */
  bySet: Record<string, { values: Record<string, number>; untaggedMm: number }>
}

/**
 * The lengths of `edges` by tag: in each set of `setIds`, every value's length (an edge with two
 * values counts in both) and the length without a value; the untagged length (no tag in any set).
 * `factor` multiplies each edge (a zone multiplier).
 */
export function edgeLengthsOf(
  edges: readonly Pick<PdfMeasuredEdge, 'tags' | 'lengthMm'>[],
  setIds: readonly string[],
  factor: (edge: number) => number = () => 1,
): PdfEdgeLengths {
  const out: PdfEdgeLengths = { totalMm: 0, untaggedMm: 0, bySet: {} }
  for (const setId of setIds) out.bySet[setId] = { values: {}, untaggedMm: 0 }
  edges.forEach((edge, at) => {
    const length = edge.lengthMm * factor(at)
    out.totalMm += length
    if (!edge.tags || !Object.values(edge.tags).some((names) => names.length))
      out.untaggedMm += length
    for (const setId of setIds) {
      const names = edge.tags?.[setId] ?? []
      const entry = out.bySet[setId]
      if (!names.length) {
        entry.untaggedMm += length
        continue
      }
      for (const name of names) {
        const key =
          Object.keys(entry.values).find((known) => categoryKey(known) === categoryKey(name)) ??
          name
        entry.values[key] = (entry.values[key] ?? 0) + length
      }
    }
  })
  return out
}

/** What edge tags are of (`edgeTagSources`): a tags field, or an old set that applies to edges. */
interface PdfEdgeTagSource {
  id: string
  name: string
  /** Its values' names in their order. */
  values: string[]
}

/**
 * What edges are tagged by, in order: the project's tags fields that apply to edges (takeoff-fields
 * .md F10, F11, `isEdgeTagField`).
 */
function edgeTagSources(document: Pick<PdfDocument, 'records'>): PdfEdgeTagSource[] {
  const fields = (document.records.fields ?? [])
    .filter(isEdgeTagField)
    .sort((a: PdfField, b: PdfField) => a.order - b.order)
    .map((field) => ({
      id: field.id,
      name: field.name,
      values: (field.choices ?? []).map((choice) => choice.name),
    }))
  return fields
}

/** The ids of what edges are tagged by (the tags fields), in order. */
export const edgeSetIds = (document: Pick<PdfDocument, 'records'>): string[] =>
  edgeTagSources(document).map((source) => source.id)

/**
 * The length of the edges holding choice `choiceId` of tags field `fieldId` in `lengths` (the
 * measure `edgeLengthFieldId(fieldId, choiceId)`, F3, F10), real mm; 0 when none or gone.
 */
export function edgeLengthOfChoice(
  document: Pick<PdfDocument, 'records'>,
  lengths: PdfEdgeLengths,
  fieldId: string,
  choiceId: string,
): number {
  const field = document.records.fields?.find((entry) => entry.id === fieldId)
  const choice = field?.choices?.find((entry) => entry.id === choiceId)
  if (!choice) return 0
  const values = lengths.bySet[fieldId]?.values ?? {}
  return Object.entries(values)
    .filter(([name]) => categoryKey(name) === categoryKey(choice.name))
    .reduce((sum, [, length]) => sum + length, 0)
}

/**
 * A markup's edge lengths by tag (ET10: Edge length by tag and Untagged edge length) in every set
 * that applies to edges, as drawn (not cut by zones, not multiplied); null without taggable edges
 * or without a scale. For the Inspector's Edges section and the agent's `get_markup`.
 */
export function markupEdgeLengths(document: PdfDocument, markup: PdfMarkup): PdfEdgeLengths | null {
  // VF3: under Volume only or Void edge lengths are measures like the rest: no side forms.
  if (countsAsOf(document, markup) !== 'areaAndVolume') return null
  const edges = measuredEdges(document, markup)
  return edges ? edgeLengthsOf(edges, edgeSetIds(document)) : null
}

/** A piece of an edge inside one zone of every set asked (`markupEdgePieces`). */
export interface PdfEdgePiece {
  loop: number
  index: number
  tags?: PdfEdgeTags
  outer: boolean
  /** Its real length, mm (not multiplied). */
  lengthMm: number
  /** How many times it counts (Repeat × copies, F18, F11), 1 for once. */
  factor: number
  /** Its place in every set asked, in their order (hand, zone, default; `name: null`: none). */
  zones: readonly PdfZoneCellZone[]
}

/**
 * The edges of `markup` cut by the zones of `setIds` (ET10), each piece with its place in `setIds`
 * and how many times it counts (`partCountFactor`); null without taggable edges or a scale.
 */
export function markupEdgePieces(
  document: PdfDocument,
  markup: PdfMarkup,
  setIds: readonly string[],
  /** F11: the one copy (a level's row) the pieces stand for; absent: every copy. */
  copy?: RepeatCopy,
): PdfEdgePiece[] | null {
  const edges = measuredEdges(document, markup)
  if (!edges) return null
  const asked = [...new Set(setIds)]
  // takeoff-fields.md F6, F10: each edge is cut by the zones of every field given on the page, so
  // each piece lies in every zone that holds it, and takes its values by the one order as a part
  // of its edge (the edge's own values first); a piece counts the Repeat of where it lies (F18).
  // Pieces of one edge with the same places and factor are one.
  // Nothing to resolve (no place asked, nothing counts more than once): one piece per edge.
  const plain = !asked.length && !countsMoreThanOnce(document)
  const fieldIds = plain
    ? []
    : [
        ...new Set(
          zoneMarkups(document.records.markups)
            .filter((zone) => zone.pageId === markup.pageId)
            .flatMap(zoneFieldIdsOf),
        ),
      ]
  const out: PdfEdgePiece[] = []
  const merged = new Map<string, PdfEdgePiece>()
  // Pieces in the same zones whose edges hold the same values read alike: resolved once.
  const chains = edgeChainsOf(markup as Parameters<typeof edgeChainsOf>[0])
  const read = new Map<string, { total: number; repeat: number; zones: PdfZoneCellZone[] }>()
  for (const cell of edgeFieldCells(document, markup, edges, fieldIds)) {
    const edge = edges[cell.edge]
    const vertex = chains[edge.loop]?.vertices[edge.index]
    // An edge's own values and its segment's value set (a Linear's) both tell its reads apart.
    const readKey = JSON.stringify([
      [...cell.zoneIds].sort(),
      vertex?.fields ?? null,
      vertex?.segment?.id ?? null,
    ])
    let place = plain ? { total: 1, repeat: 1, zones: [] } : read.get(readKey)
    if (!place) {
      const part: PdfFieldPart = {
        zoneIds: cell.zoneIds,
        edge: { chain: edge.loop, segment: edge.index },
      }
      // takeoff-fields.md F18, F11 (stream G): the piece counts Repeat × its copies; its tags
      // count Repeat times only, a wall template being one wall's (WB45, WB53).
      const total = partCountFactor(document, markup, part, copy)
      // One copy's row: its tags count on the first copy only (WB53), at most what it counts.
      const repeat = isFirstCopy(document, markup, copy, part)
        ? Math.min(total, repeatFactorOf(document, markup, part))
        : 0
      const zones = asked.map((fieldId) =>
        placeOf(fieldId, fieldValue(document, markup, fieldId, part)),
      )
      place = { total, repeat, zones }
      read.set(readKey, place)
    }
    const { total, repeat, zones } = place
    const piece = (tagged: boolean, factor: number) => {
      const key = JSON.stringify([cell.edge, tagged, factor, zones])
      const held = merged.get(key)
      if (held) {
        held.lengthMm += edge.lengthMm * cell.share
        return
      }
      const made: PdfEdgePiece = {
        loop: edge.loop,
        index: edge.index,
        ...(tagged && edge.tags ? { tags: edge.tags } : {}),
        outer: edge.outer,
        lengthMm: edge.lengthMm * cell.share,
        factor,
        zones,
      }
      merged.set(key, made)
      out.push(made)
    }
    if (total > repeat) {
      piece(true, repeat)
      piece(false, total - repeat)
    } else piece(true, total)
  }
  return out
}

/** How the port and the old sets name where a value came from (`PdfZoneCellZone.origin`). */
const PLACE_ORIGINS: Readonly<Record<PdfFieldOrigin, PdfCategoryOrigin | null>> = {
  item: 'hand',
  hand: 'hand',
  zone: 'zone',
  view: 'view',
  condition: 'default',
  family: 'default',
  default: 'default',
  drawing: null,
}

/** A piece's value of field `fieldId` as a place (its first name; null for none). */
function placeOf(fieldId: string, resolved: PdfFieldResolved): PdfZoneCellZone {
  if (resolved.notUsed)
    return {
      setId: fieldId,
      name: null,
      zoneId: null,
      origin: null,
      notUsed: true,
    }
  const value = resolved.value
  const first = isFieldNames(value) ? value[0] : Array.isArray(value) ? undefined : value
  const name = first === null || first === undefined || first === '' ? null : String(first)
  return {
    setId: fieldId,
    name,
    zoneId: name !== null && resolved.origin === 'zone' ? (resolved.zoneId ?? null) : null,
    origin: name !== null && resolved.origin ? PLACE_ORIGINS[resolved.origin] : null,
  }
}

/** Whether `fieldId` is a copies field (F11: Levels), whose parts are whole copies, never cut. */
const isCopiesField = (document: Pick<PdfDocument, 'records'>, fieldId: string): boolean =>
  copiesFields(document).some((field) => field.id === fieldId)

/** The measure names of edge lengths (ET10), as `takeoffMeasures` names its quantities. */
export const EDGE_LENGTH_MEASURE = 'Edge length'
export const UNTAGGED_EDGE_LENGTH_MEASURE = 'Untagged edge length'
/** "Edge length · Edge type: Glazing system", the measure of one value. */
export const edgeLengthMeasureName = (setName: string, value: string): string =>
  `${EDGE_LENGTH_MEASURE} · ${setName}: ${value}`

/**
 * The edge lengths by tag of a takeoff object or one of its zone parts (ET10): only the pieces
 * inside the part's zones count, each multiplied by its zone multiplier as quantities are
 * (`takeoffMeasures`); every set that applies to edges. Null for an object without taggable edges
 * or without a scale.
 */
export function objectEdgeLengths(
  document: PdfDocument,
  object: ZonedObjectQuantities,
): PdfEdgeLengths | null {
  // The old sets' restrictions by name, then a field part's (`fieldClip`) by its values' keys (''
  // for none).
  const restrictions = [
    ...(object.clip ?? (object.zone ? [object.zone] : [])).map((restriction) => ({
      setId: restriction.setId,
      has: (name: string | null) => restriction.names.has(name),
    })),
    // A copies field (F11, Levels) cuts nothing: its copy is the part's `copy` below.
    ...(object.fieldClip ?? [])
      .filter((restriction) => !isCopiesField(document, restriction.fieldId))
      .map((restriction) => ({
        setId: restriction.fieldId,
        has: (name: string | null) => restriction.keys.has(name === null ? '' : categoryKey(name)),
      })),
  ]
  const pieces = markupEdgePieces(
    document,
    object.markup,
    restrictions.map((restriction) => restriction.setId),
    portionsCopy(object.portions),
  )
  if (!pieces) return null
  const inside = pieces.filter((piece) =>
    restrictions.every((restriction, at) => restriction.has(piece.zones[at].name)),
  )
  return edgeLengthsOf(inside, edgeSetIds(document), (at) => inside[at].factor)
}

/**
 * `objectEdgeLengths` summed over `objects` (a condition, a Summary line, `get_takeoff`); values
 * of one set matched by `categoryKey`, named as first met. Null when no object has taggable edges
 * with a scale.
 */
export function objectsEdgeLengths(
  document: PdfDocument,
  objects: readonly ZonedObjectQuantities[],
): PdfEdgeLengths | null {
  let out: PdfEdgeLengths | null = null
  for (const object of objects) {
    const lengths = objectEdgeLengths(document, object)
    if (!lengths) continue
    out = out ? addEdgeLengths(out, lengths) : lengths
  }
  return out
}

/** `a` and `b` added (a new record). */
export function addEdgeLengths(a: PdfEdgeLengths, b: PdfEdgeLengths): PdfEdgeLengths {
  const out: PdfEdgeLengths = {
    totalMm: a.totalMm + b.totalMm,
    untaggedMm: a.untaggedMm + b.untaggedMm,
    bySet: {},
  }
  for (const setId of new Set([...Object.keys(a.bySet), ...Object.keys(b.bySet)])) {
    const left = a.bySet[setId] ?? { values: {}, untaggedMm: 0 }
    const right = b.bySet[setId] ?? { values: {}, untaggedMm: 0 }
    const values = { ...left.values }
    for (const [name, length] of Object.entries(right.values)) {
      const known = Object.keys(values).find((key) => categoryKey(key) === categoryKey(name))
      values[known ?? name] = (values[known ?? name] ?? 0) + length
    }
    out.bySet[setId] = {
      values,
      untaggedMm: left.untaggedMm + right.untaggedMm,
    }
  }
  return out
}

/** One tag's length (`edgeTagLengths`): a value of a set that applies to edges. */
export interface PdfEdgeTagLength {
  setId: string
  setName: string
  value: string
  lengthMm: number
}

/**
 * The lengths of `lengths` per tag as rows, sets in their order and each set's values in the
 * set's value order (values the set does not list after, by name); zero lengths left out.
 */
export function edgeTagLengths(
  document: Pick<PdfDocument, 'records'>,
  lengths: PdfEdgeLengths,
): PdfEdgeTagLength[] {
  const out: PdfEdgeTagLength[] = []
  for (const set of edgeTagSources(document)) {
    const values = lengths.bySet[set.id]?.values ?? {}
    const order = set.values.map(categoryKey)
    const rank = (name: string) => {
      const at = order.indexOf(categoryKey(name))
      return at < 0 ? order.length : at
    }
    const names = Object.keys(values).sort(
      (a, b) => rank(a) - rank(b) || a.localeCompare(b, undefined, { numeric: true }),
    )
    for (const name of names)
      if (values[name] > 0)
        out.push({
          setId: set.id,
          setName: set.name,
          value: name,
          lengthMm: values[name],
        })
  }
  return out
}

/** `lengths` as the measures ET10 names (`edgeLengthMeasures`). */
export function edgeLengthsAsMeasures(
  document: Pick<PdfDocument, 'records'>,
  lengths: PdfEdgeLengths,
): AgentTakeoffMeasure[] {
  return [
    { name: EDGE_LENGTH_MEASURE, quantity: 'length', value: lengths.totalMm },
    {
      name: UNTAGGED_EDGE_LENGTH_MEASURE,
      quantity: 'length',
      value: lengths.untaggedMm,
    },
    ...edgeTagLengths(document, lengths).map(
      (tag): AgentTakeoffMeasure => ({
        name: edgeLengthMeasureName(tag.setName, tag.value),
        quantity: 'length',
        value: tag.lengthMm,
      }),
    ),
  ]
}

/**
 * The edge length measures of a takeoff object or one of its zone parts (the Estimator's Edge
 * length measures through `takeoffMeasures`): Edge length (every edge), Untagged edge length, and
 * one per value of each set that applies to edges with a length there (`edgeLengthMeasureName`).
 * Only the pieces inside the part's zones count, each multiplied by its zone multiplier as
 * quantities are (`objectEdgeLengths`). Empty for an object without taggable edges or without a
 * scale.
 */
export function edgeLengthMeasures(
  document: PdfDocument,
  object: ZonedObjectQuantities,
): AgentTakeoffMeasure[] {
  const lengths = objectEdgeLengths(document, object)
  return lengths ? edgeLengthsAsMeasures(document, lengths) : []
}
