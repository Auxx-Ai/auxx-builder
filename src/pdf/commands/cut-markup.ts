/**
 * Cut a takeoff markup at a zone's edge: a row that is one zone's part of a markup becomes a markup
 * of its own, so it can go to another condition. Nothing else in the drawing moves: the piece and
 * what is left add up to the markup's quantity, or the cut is refused.
 *
 * - **An area** by the exact region boolean Combine and the Knife use: arcs stay arcs, each edge
 *   keeps its tags and each hole its kind.
 * - **A Linear** at each crossing of the zone's outline. A curved segment that crosses is refused, as
 *   is a Perimeter: a closed loop has no piece to give.
 * - **A count** by the zone holding each point, the zone split's own rule, and at a row of its
 *   items by their group: that row's items become the piece, group and all. `itemZoneId('')` is the
 *   count's own row, the items of no group.
 * - **A Linear's row of segments** at each vertex where its value set starts or ends: one piece per
 *   run, each a Linear that takes the set as its own values when written (the fold). A band whose
 *   corner a cut would change is refused by the sum.
 *
 * A piece's id names the markup it came from (`cutPieceId`), so a bid's pass and a correction, which
 * live in other histories, still find it. The first part outside the zone keeps the markup's id, so
 * its rows, passes and corrections stand as they were. Each cut is part of whatever step runs it.
 *
 * `cutCountItems` writes chosen items of a count the same way (Split, Move to condition, Split by
 * mark): what is left keeps the id and its rows, and a piece names only the item groups it took
 * whole, which are the rows that left with it (`cutRowZones`). A cut by items shares a typed number
 * by each part's items, as a count's pieces read it; a cut at a zone copies it whole.
 */
import { zoneChoiceIn } from '../takeoff/zone-choices'
import { intersectLoops, subtractLoops } from '../../geometry/sketch'
import {
  cutPieceId,
  isItemZoneId,
  ITEM_ZONE_SET_ID,
  itemGroupOfZones,
  itemZoneId,
} from '../../project-records/takeoff-rows'
import type { HistoryMutation } from '../../shell/history/document-history'
import {
  pieceHoleFields,
  pieceLoops,
  regionChains,
  withOriginalScale,
  writeRegionResult,
} from '../edit/region-markups'
import { countGeometryWithout, countItemPieces, countPointValues } from '../model/count-geometry'
import type { PdfDocument } from '../model/document'
import type { PdfMarkup, PdfMeasurementMarkup, PdfZoneMarkup } from '../model/markup'
import type { PdfMeasureVertex } from '../model/measurement'
import { pointInPolygon } from '../model/polygon'
import { takeoffObjectQuantities } from '../takeoff/quantities'
import { countPointZoneNames, flattenLoop, setZonesOnPage } from '../takeoff/zone-split'
import {
  addMarkupCopiesMutation,
  copiedMarkup,
  type MarkupCommandOptions,
  markupById,
  refuse,
  replaceMarkupsMutation,
} from './markups'

export const CUT_MESSAGES = Object.freeze({
  noZone: 'That zone no longer exists.',
  outside: 'Nothing of this markup lies in that zone.',
  kind: 'Only an Area, a Linear or a count can be cut at a zone’s edge.',
  curve: 'A curved segment crosses the zone’s edge, so this Linear cannot be cut there.',
  region: 'This area cannot be cut at that zone’s edge.',
  sum: 'Cut here, the parts would not add up to the markup, so it stays whole.',
})

type Cuttable = Extract<
  PdfMeasurementMarkup,
  { kind: 'measure-area' | 'measure-polylength' | 'measure-count' }
>

/** A zone a cut goes by, or a row of items (`itemZoneId`). */
type CutZone = { setId: string; zoneId: string }

/** The parts of one markup, as geometry: inside the zone, and left outside. */
interface Parts {
  inside: Cuttable['geometry'][]
  outside: Cuttable['geometry'][]
}

function areaParts(
  markup: Extract<Cuttable, { kind: 'measure-area' }>,
  zones: readonly PdfZoneMarkup[],
): Parts {
  const parts: Parts = { inside: [], outside: [] }
  let loops: PdfMeasureVertex[][] = markup.geometry.loops
  let values = markup.geometry.holeFields ?? []
  for (const zone of zones) {
    const input = regionChains(loops)
    const shape = regionChains(zone.geometry.loops)
    const inside = intersectLoops(input, shape)
    if (!inside.ok || !inside.loops.length) {
      if (!inside.ok && inside.key !== 'no-overlap') refuse(CUT_MESSAGES.region)
      continue
    }
    const piece = writeRegionResult(
      markup,
      pieceLoops(inside, loops),
      pieceHoleFields(inside, values),
    ) as Cuttable
    parts.inside.push(piece.geometry)
    const outside = subtractLoops(input, shape)
    if (!outside.ok) refuse(CUT_MESSAGES.region)
    const nextValues = pieceHoleFields(outside, values)
    loops = pieceLoops(outside, loops)
    values = nextValues
  }
  if (parts.inside.length && loops.length)
    parts.outside.push((writeRegionResult(markup, loops, values) as Cuttable).geometry)
  return parts
}

/** Whether `point` lies in `zones` (on an edge counts as in). */
function inZones(
  point: { x: number; y: number },
  zones: readonly (readonly (readonly {
    x: number
    y: number
  }[])[])[],
): boolean {
  return zones.some((rings) => {
    let inside = false
    for (const ring of rings) {
      const place = pointInPolygon(point, ring)
      if (place === 'boundary') return true
      if (place === 'inside') inside = !inside
    }
    return inside
  })
}

/** The parameters in (0, 1) where segment ab crosses an edge of `ring`. */
function crossingsOf(
  a: { x: number; y: number },
  b: { x: number; y: number },
  ring: readonly { x: number; y: number }[],
): number[] {
  const out: number[] = []
  const dx = b.x - a.x
  const dy = b.y - a.y
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]
    const q = ring[(i + 1) % ring.length]
    const ex = q.x - p.x
    const ey = q.y - p.y
    const denominator = dx * ey - dy * ex
    if (Math.abs(denominator) < 1e-12) continue
    const t = ((p.x - a.x) * ey - (p.y - a.y) * ex) / denominator
    const u = ((p.x - a.x) * dy - (p.y - a.y) * dx) / denominator
    if (t > 1e-9 && t < 1 - 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) out.push(t)
  }
  return out
}

/** A vertex where a chain ends: what a vertex says of the next segment goes. */
const chainEnd = ({ x, y }: { x: number; y: number }): PdfMeasureVertex => ({ x, y })

function linearParts(
  markup: Extract<Cuttable, { kind: 'measure-polylength' }>,
  zones: readonly PdfZoneMarkup[],
): Parts {
  const areas = zones.map((zone) => zone.geometry.loops.map((loop) => flattenLoop(loop)))
  const rings = areas.flat()
  const points = markup.geometry.points
  const chains: { inside: boolean; vertices: PdfMeasureVertex[] }[] = []
  for (let at = 0; at + 1 < points.length; at++) {
    const a = points[at]
    const b = points[at + 1]
    const cuts = [...new Set(rings.flatMap((ring) => crossingsOf(a, b, ring)))].sort(
      (x, y) => x - y,
    )
    if (a.bulge && cuts.length) refuse(CUT_MESSAGES.curve)
    const stops = [0, ...cuts, 1]
    for (let k = 0; k + 1 < stops.length; k++) {
      const at0 = stops[k]
      const at1 = stops[k + 1]
      const point = (t: number) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
      const inside = a.bulge
        ? inZones(a, areas) && inZones(b, areas)
        : inZones(point((at0 + at1) / 2), areas)
      const start: PdfMeasureVertex = { ...a, ...point(at0) }
      const end = k + 2 === stops.length ? { x: b.x, y: b.y } : point(at1)
      const last = chains.at(-1)
      if (last?.inside === inside) {
        last.vertices[last.vertices.length - 1] = start
        last.vertices.push(chainEnd(end))
      } else chains.push({ inside, vertices: [start, chainEnd(end)] })
    }
  }
  const geometry = (vertices: PdfMeasureVertex[]) => ({ ...markup.geometry, points: vertices })
  return {
    inside: chains.filter((chain) => chain.inside).map((chain) => geometry(chain.vertices)),
    outside: chains.filter((chain) => !chain.inside).map((chain) => geometry(chain.vertices)),
  }
}

type CuttableCount = Extract<Cuttable, { kind: 'measure-count' }>

/** A count's items by whether `holds` them. */
function countSides({ geometry }: CuttableCount, holds: (index: number) => boolean): Parts {
  const at = (inside: boolean) =>
    geometry.points.flatMap((_, index) => (holds(index) === inside ? [index] : []))
  // Each side without the other's points, their rotations, marks and item groups going with them.
  const side = (inside: boolean) =>
    at(inside).length ? [countGeometryWithout(geometry, at(!inside))] : []
  return { inside: side(true), outside: side(false) }
}

function countParts(
  document: PdfDocument,
  markup: CuttableCount,
  setId: string,
  name: string,
): Parts {
  const names = countPointZoneNames(document, markup, setId)
  return countSides(markup, (index) => names[index] === name)
}

/**
 * The parts of a Linear at the row of value set `groupId` ('' the segments on its own values): its
 * path cut at each vertex where the set starts or ends, its runs inside, the rest outside, every
 * segment with its data. Non-adjacent segments of a set are several pieces.
 */
function linearItemParts(
  markup: Extract<Cuttable, { kind: 'measure-polylength' }>,
  groupId: string,
): Parts {
  const { points } = markup.geometry
  const holds = (index: number) => {
    const segment = points[index].segment
    const id = segment?.fields && Object.keys(segment.fields).length ? segment.id : ''
    return id === groupId
  }
  const parts: Parts = { inside: [], outside: [] }
  let start = 0
  for (let index = 1; index < points.length; index++) {
    if (index < points.length - 1 && holds(index) === holds(start)) continue
    const vertices = [...points.slice(start, index), chainEnd(points[index])]
    ;(holds(start) ? parts.inside : parts.outside).push({ ...markup.geometry, points: vertices })
    start = index
  }
  return parts
}

/** The parts of `markup` at the row of item group `groupId`. */
function itemParts(markup: Cuttable, groupId: string): Parts {
  if (markup.kind === 'measure-polylength') return linearItemParts(markup, groupId)
  if (markup.kind !== 'measure-count') refuse(CUT_MESSAGES.outside)
  const count = markup as CuttableCount
  const { itemGroupIds } = countPointValues(count.geometry)
  return countSides(count, (index) => itemGroupIds[index] === groupId)
}

const isCuttable = (markup: PdfMarkup): markup is Cuttable =>
  markup.kind === 'measure-area' ||
  markup.kind === 'measure-polylength' ||
  markup.kind === 'measure-count'

/** The quantity a cut must keep: the condition's first (area, length, count). */
const firstQuantity = (document: PdfDocument, markup: PdfMeasurementMarkup) => {
  const values = countItemPieces(markup).flatMap((piece) => {
    const value = takeoffObjectQuantities(document, piece)?.values[1]
    return value === undefined ? [] : [value]
  })
  return values.length ? values.reduce((sum, value) => sum + value, 0) : undefined
}

/** The parts of `held` at a zone's value. */
function zoneParts(
  candidate: PdfDocument,
  held: Cuttable,
  zoneRef: { setId: string; zoneId: string },
): Parts {
  // `setId` is the choice field the zone gives; `setZonesOnPage` lists the zones giving it
  // (`zoneFields`).
  const onPage = setZonesOnPage(candidate, zoneRef.setId, held.pageId)
  const zone = onPage.find((entry) => entry.id === zoneRef.zoneId)
  if (!zone) refuse(CUT_MESSAGES.noZone)
  const name = zoneChoiceIn(zone as PdfZoneMarkup, zoneRef.setId) ?? ''
  const zones = onPage.filter((entry) => zoneChoiceIn(entry, zoneRef.setId) === name)
  return held.kind === 'measure-area'
    ? areaParts(held, zones)
    : held.kind === 'measure-polylength'
      ? linearParts(held, zones)
      : countParts(candidate, held, zoneRef.setId, name)
}

/** `part` with its share of the numbers typed on `held`, by items; a Whole column keeps its value. */
function withItemShare(document: PdfDocument, held: Cuttable, part: Cuttable): Cuttable {
  if (held.kind !== 'measure-count' || part.kind !== 'measure-count' || !held.customValues)
    return part
  const share = part.geometry.points.length / held.geometry.points.length
  const customValues = { ...held.customValues }
  for (const column of document.records.markupsList.customColumns) {
    const value = customValues[column.id]
    if (column.kind === 'number' && column.split !== 'whole' && typeof value === 'number')
      customValues[column.id] = value * share
  }
  return { ...part, customValues }
}

/**
 * Writes the parts of `held` as a step's part: `kept` stays on its id and `others` become pieces,
 * each by `zones` (`cutPieceId`), or nothing is cut: the parts must add up to the markup. `byItems`:
 * the parts are items of a count, each taking its share of a typed number.
 */
function writeParts(
  candidate: PdfDocument,
  base: PdfDocument,
  held: Cuttable,
  kept: Cuttable['geometry'],
  others: readonly { geometry: Cuttable['geometry']; zones: readonly CutZone[] }[],
  options?: MarkupCommandOptions & { byItems?: boolean },
): string[] {
  const whole = firstQuantity(candidate, held)
  const typed = (part: Cuttable) => (options?.byItems ? withItemShare(candidate, held, part) : part)
  const made = others.map(({ geometry, zones }) => {
    const copy = copiedMarkup(held, options) as Cuttable
    return scaled(
      candidate,
      held,
      typed({ ...copy, id: cutPieceId(held.id, copy.id, zones), geometry } as Cuttable),
    )
  })
  const rest = scaled(candidate, held, typed({ ...held, geometry: kept } as Cuttable))
  replaceMarkupsMutation([rest], options)(candidate, base)
  addMarkupCopiesMutation(
    made.map(() => held),
    made,
    options,
  )(candidate, base)
  if (whole !== undefined) {
    const sum = [rest, ...made].reduce(
      (total, part) => total + (firstQuantity(candidate, part) ?? 0),
      0,
    )
    if (Math.abs(sum - whole) > 1e-6 * Math.max(1, Math.abs(whole))) refuse(CUT_MESSAGES.sum)
  }
  return made.map((copy) => copy.id)
}

/** Cuts `id` at one zone's value, or at a row of items; the ids of the pieces inside it. */
function cutAtZone(
  candidate: PdfDocument,
  base: PdfDocument,
  id: string,
  zoneRef: CutZone,
  options?: MarkupCommandOptions,
): string[] {
  const markup = markupById(candidate, id)
  if (!isCuttable(markup)) refuse(CUT_MESSAGES.kind)
  const held = markup as Cuttable
  if (held.locked) refuse('A locked markup cannot be changed. Unlock it first.')
  const groupId = itemGroupOfZones([zoneRef])
  const parts = groupId === null ? zoneParts(candidate, held, zoneRef) : itemParts(held, groupId)
  if (!parts.inside.length) refuse(CUT_MESSAGES.outside)
  // All of it lies inside: there is nothing to cut, and the markup is the row.
  if (!parts.outside.length && parts.inside.length === 1) return [id]
  const [kept, ...others] = parts.outside.length
    ? [...parts.outside.map((geometry) => ({ geometry, inside: false })), ...insideOf(parts)]
    : insideOf(parts)
  const ids = writeParts(
    candidate,
    base,
    held,
    kept.geometry,
    others.map(({ geometry, inside }) => ({ geometry, zones: inside ? [zoneRef] : [] })),
    { ...options, byItems: groupId !== null },
  )
  const inside = ids.filter((_, at) => others[at].inside)
  return kept.inside ? [id, ...inside] : inside
}

const insideOf = (parts: Parts) => parts.inside.map((geometry) => ({ geometry, inside: true }))

const scaled = (document: PdfDocument, original: Cuttable, piece: Cuttable) =>
  withOriginalScale(document, original, piece) as Cuttable

/**
 * Cuts markup `markupId` at `zones` (one per set the row is split by, in turn), keeping the same
 * step as whatever runs it. `onCut` gets the ids of the pieces in all of them: the row.
 */
export function cutMarkupAtZonesMutation(
  markupId: string,
  zones: readonly { setId: string; zoneId: string }[],
  options?: MarkupCommandOptions & { onCut?: (ids: string[]) => void },
): HistoryMutation<PdfDocument> {
  return (candidate, base) => {
    let pieces = [markupId]
    const listed = zones.filter((entry) => entry.zoneId)
    // A Linear's piece at a zone may fold, so its set's row is cut first.
    const linear = markupById(candidate, markupId).kind === 'measure-polylength'
    const inTurn = linear
      ? [
          ...listed.filter((entry) => isItemZoneId(entry.zoneId)),
          ...listed.filter((entry) => !isItemZoneId(entry.zoneId)),
        ]
      : listed
    for (const zone of inTurn)
      pieces = pieces.flatMap((id) => cutAtZone(candidate, base, id, zone, options))
    options?.onCut?.(pieces)
  }
}

/**
 * Takes `pieces`, lists of item indexes, out of the count `id` as new counts in a step's part: each
 * has the count's own values and its items with their rotations, marks and groups. What is left keeps
 * the id, and must hold an item. The new ids, in the order of `pieces`.
 */
export function cutCountItems(
  candidate: PdfDocument,
  base: PdfDocument,
  count: Extract<PdfMarkup, { kind: 'measure-count' }>,
  pieces: readonly (readonly number[])[],
  options?: MarkupCommandOptions,
): string[] {
  const { geometry } = count
  const every = geometry.points.map((_, index) => index)
  const { itemGroupIds } = countPointValues(geometry)
  const taken = new Set(pieces.flat())
  const pieceOf = (indexes: readonly number[]) => {
    const held = new Set(indexes)
    const groups = [...new Set(indexes.map((index) => itemGroupIds[index]))].filter(
      (id) => id && itemGroupIds.every((other, index) => other !== id || held.has(index)),
    )
    return {
      geometry: countGeometryWithout(
        geometry,
        every.filter((index) => !held.has(index)),
      ),
      zones: groups.map((id) => ({ setId: ITEM_ZONE_SET_ID, zoneId: itemZoneId(id) })),
    }
  }
  return writeParts(
    candidate,
    base,
    count,
    countGeometryWithout(geometry, [...taken]),
    pieces.map(pieceOf),
    { ...options, byItems: true },
  )
}
