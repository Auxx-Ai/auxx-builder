/**
 * A count's per-point values: `rotations` and `marks` stay index-aligned with `points` through
 * every point edit (add, move, delete, continue), and turn with Rotate and reflect with Mirror.
 * Pure; new objects. An array whose every value is its default (rotation 0, mark '') is left out,
 * so a count that never had one saves as before.
 *
 * Item groups (schema 70) travel the same way: `itemGroupIds` is one more array per point, and
 * `countGeometry` normalizes it with `itemGroups`, so every edit that goes through these helpers
 * keeps the groups and leaves none it no longer needs. What reads quantities reads a count with
 * groups as read-only pieces (`countItemPieces`).
 *
 * A group holds any field the count can (`PdfCountItemGroup.fields`), and groups of equal field
 * values are one group as for any other value, so every edit that keeps the groups keeps the items'
 * fields.
 *
 * A Linear whose segments hold values reads the same way: one piece per value set, by
 * `countItemPieces`, so what reads quantities takes both alike.
 */
import { isFieldNames } from './field'
import type { Point2 } from '../../geometry/vec2'
import { FIXED_INPUT_IDS } from '../../project-records/fixed-fields'
import { tidyEdgeFields } from './edge-tags'
import type { PdfFieldValue, PdfFieldValues } from './field'
import type { PdfMarkup, PdfMeasurementMarkup } from './markup'
import type {
  PdfCountItemGroup,
  PdfLinearSegment,
  PdfMeasureCountGeometry,
  PdfMeasureVertex,
} from './measurement'
import { categoryKey } from './zone'

const TURN = 2 * Math.PI

/** `radians` in [0, 2π), with values a hair under a full turn taken as 0. */
export function normalizeCountRotation(radians: number): number {
  if (radians >= 0 && radians < TURN - 1e-12) return radians
  const turned = ((radians % TURN) + TURN) % TURN
  return turned >= TURN - 1e-12 ? 0 : turned
}

/** A count's per-point values as full arrays, with its item groups. */
export interface PdfCountPointValues {
  rotations: number[]
  marks: string[]
  /** '' = the count's own values. */
  itemGroupIds: string[]
  itemGroups: PdfCountItemGroup[]
}

/** The count's per-point values as full arrays (defaults where absent) and its groups. */
export function countPointValues(geometry: PdfMeasureCountGeometry): PdfCountPointValues {
  const n = geometry.points.length
  return {
    rotations: Array.from({ length: n }, (_, i) => geometry.rotations?.[i] ?? 0),
    marks: Array.from({ length: n }, (_, i) => geometry.marks?.[i] ?? ''),
    itemGroupIds: Array.from({ length: n }, (_, i) => geometry.itemGroupIds?.[i] ?? ''),
    itemGroups: geometry.itemGroups ?? [],
  }
}

/** What a group holds, without its id. */
export type PdfCountItemOwnValues = Omit<PdfCountItemGroup, 'id'>

const sortedRecord = <T>(record: Readonly<Record<string, T>>): Record<string, T> =>
  Object.fromEntries(
    Object.entries(record)
      .filter(([, value]) => value !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  )

/** `values` with nothing empty left in them, every record in one key order. */
function cleanItemValues(values: PdfCountItemOwnValues): PdfCountItemOwnValues {
  const out: PdfCountItemOwnValues = {}
  if (values.quantities?.heightMm !== undefined)
    out.quantities = { heightMm: values.quantities.heightMm }
  const fields = tidyEdgeFields(values.fields)
  if (fields) out.fields = structuredClone(sortedRecord(fields))
  return out
}

/** A field value as its identity: a choice by `categoryKey`, several in any order. */
const fieldValueKey = (value: PdfFieldValue): unknown =>
  typeof value === 'string'
    ? ['s', categoryKey(value)]
    : isFieldNames(value)
      ? ['l', [...new Set(value.map(categoryKey))].sort()]
      : value

/** Whether two field values are the same value (a choice by `categoryKey`, several in any order). */
export const sameFieldValue = (
  a: PdfFieldValue | undefined,
  b: PdfFieldValue | undefined,
): boolean =>
  a === undefined || b === undefined
    ? a === b
    : JSON.stringify(fieldValueKey(a)) === JSON.stringify(fieldValueKey(b))

/** Whether `values` hold nothing. */
const isEmptyItemValues = (values: PdfCountItemOwnValues) => !Object.keys(values).length

/** Equal for equal values (a field value's identity is `fieldValueKey`, in any order). */
function itemValuesKey(values: PdfCountItemOwnValues): string {
  const clean = cleanItemValues(values)
  return JSON.stringify([
    clean.quantities?.heightMm ?? null,
    Object.entries(clean.fields ?? {}).map(([fieldId, value]) => [fieldId, fieldValueKey(value)]),
  ])
}

/**
 * The groups and ids of a count of `count` points as saved: a group no item uses is dropped, an
 * empty group's items return to '', two groups of equal values become the first of them, an id no
 * group has reads '', and both fields are left out when nothing is held.
 */
function normalizedItems(
  count: number,
  ids: readonly string[],
  groups: readonly PdfCountItemGroup[],
): Pick<PdfMeasureCountGeometry, 'itemGroupIds' | 'itemGroups'> {
  const given = Array.from({ length: count }, (_, i) => ids[i] ?? '')
  const used = new Set(given)
  const kept: PdfCountItemGroup[] = []
  const keys = new Map<string, string>()
  const idOf = new Map<string, string>()
  for (const { id, ...values } of groups) {
    if (!used.has(id) || !id || idOf.has(id)) continue
    const clean = cleanItemValues(values)
    if (isEmptyItemValues(clean)) {
      idOf.set(id, '')
      continue
    }
    const key = itemValuesKey(clean)
    const same = keys.get(key)
    idOf.set(id, same ?? id)
    if (same !== undefined) continue
    keys.set(key, id)
    kept.push({ id, ...clean })
  }
  if (!kept.length) return {}
  return {
    itemGroupIds: given.map((id) => idOf.get(id) ?? ''),
    itemGroups: kept,
  }
}

/**
 * A count geometry of `points` with `values` (index-aligned; missing entries are defaults), each
 * array left out when every value is its default, and the item groups normalized.
 */
export function countGeometry(
  points: readonly Point2[],
  values: {
    rotations?: readonly number[]
    marks?: readonly string[]
    itemGroupIds?: readonly string[]
    itemGroups?: readonly PdfCountItemGroup[]
  } = {},
): PdfMeasureCountGeometry {
  const { rotations = [], marks = [] } = values
  const out: PdfMeasureCountGeometry = {
    points: points.map((p) => ({ x: p.x, y: p.y })),
  }
  const turns = points.map((_, i) => normalizeCountRotation(rotations[i] ?? 0))
  const named = points.map((_, i) => marks[i] ?? '')
  if (turns.some((r) => r !== 0)) out.rotations = turns
  if (named.some((m) => m !== '')) out.marks = named
  return {
    ...out,
    ...normalizedItems(points.length, values.itemGroupIds ?? [], values.itemGroups ?? []),
  }
}

/** The geometry with point `index` moved to `to` (its rotation, mark and group kept). */
export function countGeometryWithPointAt(
  geometry: PdfMeasureCountGeometry,
  index: number,
  to: Point2,
): PdfMeasureCountGeometry {
  return countGeometry(
    geometry.points.map((p, i) => (i === index ? to : p)),
    countPointValues(geometry),
  )
}

/** The geometry without the points `indexes` (with their rotations, marks and groups). */
export function countGeometryWithout(
  geometry: PdfMeasureCountGeometry,
  indexes: readonly number[],
): PdfMeasureCountGeometry {
  const removed = new Set(indexes)
  const { rotations, marks, itemGroupIds, itemGroups } = countPointValues(geometry)
  const keep = (_: unknown, i: number) => !removed.has(i)
  return countGeometry(geometry.points.filter(keep), {
    rotations: rotations.filter(keep),
    marks: marks.filter(keep),
    itemGroupIds: itemGroupIds.filter(keep),
    itemGroups,
  })
}

/** Per-point values to set on some points of a count (absent: unchanged). */
export interface PdfCountPointPatch {
  /** Radians, counterclockwise; normalized into [0, 2π). */
  rotationRad?: number
  /** '' clears the mark. */
  mark?: string
}

/** The geometry with `patch` written on the points `indexes` (unknown indexes ignored). */
export function countGeometryWithValues(
  geometry: PdfMeasureCountGeometry,
  indexes: readonly number[],
  patch: PdfCountPointPatch,
): PdfMeasureCountGeometry {
  const chosen = new Set(indexes)
  const values = countPointValues(geometry)
  return countGeometry(geometry.points, {
    ...values,
    rotations: values.rotations.map((r, i) =>
      chosen.has(i) && patch.rotationRad !== undefined ? patch.rotationRad : r,
    ),
    marks: values.marks.map((m, i) => (chosen.has(i) && patch.mark !== undefined ? patch.mark : m)),
  })
}

/**
 * The saved rotations turned by `turnRad` (Rotate adds its angle) or reflected about an axis at
 * `turnRad / 2` (Mirror: a direction φ becomes `turnRad − φ`); absent stays absent for a turn of 0.
 */
export function countRotationsTransformed(
  geometry: PdfMeasureCountGeometry,
  turnRad: number,
  mirror: boolean,
): number[] | undefined {
  if (!mirror && Math.abs(normalizeCountRotation(turnRad)) < 1e-12) return geometry.rotations
  const { rotations } = countPointValues(geometry)
  const next = rotations.map((r) => normalizeCountRotation(mirror ? turnRad - r : r + turnRad))
  return next.some((r) => r !== 0) ? next : undefined
}

// ── Item values ─────────────────────────────────────────────────────────

/** The groups `markup` holds; none on anything but a count. */
export const countItemGroupsOf = (markup: PdfMarkup): PdfCountItemGroup[] =>
  markup.kind === 'measure-count' ? (markup.geometry.itemGroups ?? []) : []

/** The group of item `index`, or null: the item is on the count's own values. */
export function countItemGroupOf(
  geometry: PdfMeasureCountGeometry,
  index: number,
): PdfCountItemGroup | null {
  const id = geometry.itemGroupIds?.[index]
  return (id && geometry.itemGroups?.find((group) => group.id === id)) || null
}

/**
 * A group's own Height: its value of the fixed Height field (`fields`), else what a group saved
 * before held in its `quantities` (as the chain reads).
 */
export const countItemOwnHeightMm = (
  group: Partial<Pick<PdfCountItemGroup, 'quantities' | 'fields'>> | null,
): number | undefined => {
  const field = group?.fields?.[FIXED_INPUT_IDS.heightMm]
  return typeof field === 'number' ? field : group?.quantities?.heightMm
}

/** A count's own Height: its value of the fixed Height field by hand, else what it saved before. */
const countOwnHeightMm = (count: PdfCountOwnValues): number | undefined =>
  countItemOwnHeightMm({ fields: count.fields, quantities: count.overrides.quantities })

/**
 * The field values item `index` holds itself (F5 level 1, over the count's `fields`); undefined:
 * none. A piece (`countItemPieces`) keeps the count's own `fields`, so that the resolver tells the
 * item's level from the count's: it reads these through `pointIndex` or the piece's group
 * (`countItemPieceOf`).
 */
export const countItemFieldsOf = (
  geometry: PdfMeasureCountGeometry,
  index: number,
): PdfFieldValues | undefined => countItemGroupOf(geometry, index)?.fields

/** The fields of a count an item's values lie over. */
export type PdfCountOwnValues = Pick<PdfMeasurementMarkup, 'overrides' | 'fields'>

/** An item's Height in force; its other values are its group's `fields`, over the count's. */
export type PdfCountItemValues = { heightMm?: number }

/** `group`'s Height over the count's own (CI9: item, then count). Null: the count's own. */
export function countItemValuesOver(
  count: PdfCountOwnValues,
  group: Omit<PdfCountItemGroup, 'id'> | null,
): PdfCountItemValues {
  const heightMm = countItemOwnHeightMm(group) ?? countOwnHeightMm(count)
  return heightMm !== undefined ? { heightMm } : {}
}

/** The values in force of item `index` of `markup` (see `countItemValuesOver`). */
export const countItemValues = (
  markup: PdfCountOwnValues & { geometry: PdfMeasureCountGeometry },
  index: number,
): PdfCountItemValues => countItemValuesOver(markup, countItemGroupOf(markup.geometry, index))

/**
 * A read-only piece of a count or a Linear: what it stands for (never saved, see
 * `COUNT_ITEM_PIECE`).
 */
export interface PdfCountItemPieceOf {
  /** The record the piece is of: a count, or a Linear. */
  record: PdfMarkup
  /** The group it reads; '' = the record's own values. */
  groupId: string
  /** A count's item group, or a Linear's segment value set (`{ id, fields }`). */
  group: PdfCountItemGroup | null
  /**
   * Its items, ascending: a count's points (its points are the count's at these indexes), or a
   * Linear's segments, by the index of the vertex each starts from.
   */
  indexes: readonly number[]
  /** Its part of the record: by points for a count, by paper length for a Linear. */
  share: number
}

/**
 * Where a piece says what it is. A symbol: `JSON.stringify` and every key walk of serialization and
 * validation pass it by, and `structuredClone` drops it, so it cannot reach a saved record.
 */
export const COUNT_ITEM_PIECE = Symbol('countItemPiece')

type CountMarkup = Extract<PdfMarkup, { kind: 'measure-count' }>
type LinearMarkup = Extract<PdfMarkup, { kind: 'measure-polylength' }>
type CountPiece = CountMarkup & {
  readonly [COUNT_ITEM_PIECE]: PdfCountItemPieceOf
}
type LinearPiece = LinearMarkup & {
  readonly [COUNT_ITEM_PIECE]: PdfCountItemPieceOf
}

/** What `markup` stands for when it is a piece; undefined for a record. */
export const countItemPieceOf = (markup: PdfMarkup): PdfCountItemPieceOf | undefined =>
  (markup as Partial<CountPiece>)[COUNT_ITEM_PIECE]

/** The record `markup` stands for: a piece's count or Linear, else itself. */
export const countRecordOf = (markup: PdfMarkup): PdfMarkup =>
  countItemPieceOf(markup)?.record ?? markup

/** The piece's part of its record (1 for a record), which a typed number divides by. */
export const countItemPieceShare = (markup: PdfMarkup): number =>
  countItemPieceOf(markup)?.share ?? 1

function countItemPiece(
  count: CountMarkup,
  groupId: string,
  group: PdfCountItemGroup | null,
  indexes: readonly number[],
): CountPiece {
  const { rotations, marks } = countPointValues(count.geometry)
  const geometry = countGeometry(
    indexes.map((index) => count.geometry.points[index]),
    {
      rotations: indexes.map((index) => rotations[index]),
      marks: indexes.map((index) => marks[index]),
    },
  )
  const piece: CountMarkup = { ...count, geometry }
  // An item's Height in `fields` reaches the chain through the group (`ownValuesOf`); one a group
  // saved before holds in `quantities` stands for the field value by hand too.
  if (group && group.fields?.[FIXED_INPUT_IDS.heightMm] === undefined) {
    const heightMm = countItemOwnHeightMm(group)
    if (heightMm !== undefined)
      piece.overrides = {
        ...count.overrides,
        quantities: { ...count.overrides.quantities, heightMm },
      }
  }
  return Object.freeze({
    ...piece,
    [COUNT_ITEM_PIECE]: Object.freeze({
      record: count,
      groupId,
      group,
      indexes,
      share: indexes.length / count.geometry.points.length,
    }),
  })
}

/** The paper length of a Linear's segment from `a` to `b` (an arc by its bulge). */
function linearSegmentPaperLength(a: PdfMeasureVertex, b: Point2): number {
  const chord = Math.hypot(b.x - a.x, b.y - a.y)
  const bulge = a.bulge ?? 0
  if (!bulge || !chord) return chord
  const sweep = 4 * Math.atan(Math.abs(bulge))
  return (chord / (2 * Math.sin(sweep / 2))) * sweep
}

/**
 * One piece of a Linear: its whole path, every other set's segments named in `steps`, the segments
 * no reader counts as length or a segment (`MeasuredPolylengthGeometry`). Its own values are the
 * record's `fields`; the set's reach what reads them through the group (`ownValuesOf`, the resolver's
 * level 1), as a count item's do. Slope and Waste are the record's: a segment holds neither.
 */
function linearPiece(
  linear: LinearMarkup,
  groupId: string,
  group: PdfLinearSegment | null,
  indexes: readonly number[],
  share: number,
): LinearPiece {
  const mine = new Set(indexes)
  const steps: number[] = []
  for (let index = 0; index < linear.geometry.points.length - 1; index++)
    if (!mine.has(index)) steps.push(index)
  const geometry = { ...linear.geometry, steps } as LinearMarkup['geometry']
  return Object.freeze({
    ...linear,
    geometry,
    [COUNT_ITEM_PIECE]: Object.freeze({ record: linear, groupId, group, indexes, share }),
  })
}

/** The pieces of a Linear, or none when no segment holds a value (read as the record). */
function linearPieces(linear: LinearMarkup): readonly LinearPiece[] {
  const { points } = linear.geometry
  const sets = new Map<string, { segment: PdfLinearSegment | null; indexes: number[] }>()
  let total = 0
  const lengths = points.slice(0, -1).map((start, index) => {
    const length = linearSegmentPaperLength(start, points[index + 1])
    total += length
    // A set left with no value (a paste's remap, until written) is the Linear's own.
    const held = start.segment?.fields && Object.keys(start.segment.fields).length
    const id = held ? start.segment!.id : ''
    const set = sets.get(id)
    if (set) set.indexes.push(index)
    else sets.set(id, { segment: held ? start.segment! : null, indexes: [index] })
    return length
  })
  if (!sets.size || (sets.size === 1 && sets.has(''))) return []
  const shareOf = (indexes: readonly number[]) =>
    total > 0
      ? indexes.reduce((sum, index) => sum + lengths[index], 0) / total
      : indexes.length / lengths.length
  const own = sets.get('')
  const held = [...sets].filter(([id]) => id !== '')
  return [
    ...(own ? [linearPiece(linear, '', null, own.indexes, shareOf(own.indexes))] : []),
    ...held.map(([id, { segment, indexes }]) =>
      linearPiece(linear, id, segment, indexes, shareOf(indexes)),
    ),
  ]
}

/**
 * One segment of a Linear read alone, with the values it takes: what the Inspector's measures read
 * for picked segments, each by its own Height. Never saved; a read like the pieces.
 */
export function linearSegmentRead<M extends PdfMarkup>(markup: M, index: number): M {
  if (markup.kind !== 'measure-polylength') return markup
  const linear = markup as LinearMarkup
  const { points } = linear.geometry
  const start = points[index]
  if (!start || !points[index + 1]) return markup
  const held = start.segment?.fields && Object.keys(start.segment.fields).length
  let total = 0
  for (let at = 0; at < points.length - 1; at++)
    total += linearSegmentPaperLength(points[at], points[at + 1])
  const share = total > 0 ? linearSegmentPaperLength(start, points[index + 1]) / total : 0
  return linearPiece(
    linear,
    held ? start.segment!.id : '',
    held ? start.segment! : null,
    [index],
    share,
  ) as PdfMarkup as M
}

const piecesByRecord = new WeakMap<PdfMarkup, readonly PdfMarkup[]>()

/**
 * A count or a Linear as what reads its quantities takes it: one read-only piece per item group or
 * segment value set, those on the record's own values first. A count's piece is an ordinary count
 * of its items with its values laid over the count's (`countItemValuesOver`); a Linear's is its
 * path with the other segments as `steps` (`linearPiece`). `[markup]` itself for anything else, a
 * count without groups or a Linear without segment values among it, and for a piece, so that reads
 * exactly as it did.
 *
 * Kept per frozen record, so a piece is one object for as long as its record is (`stored-measures.ts`
 * and every other `WeakMap` on a record). A record not frozen is a command's candidate, which may
 * still change after this read, so its pieces are worked out each time (history's `shared`). A piece
 * keeps the count's `id`: anything keyed by id must also name its group (`countItemPieceOf`).
 * Drawing, picking, grips and the label keep the record.
 */
export function countItemPieces<M extends PdfMarkup>(markup: M): readonly M[] {
  if (COUNT_ITEM_PIECE in markup) return [markup]
  if (markup.kind === 'measure-polylength') {
    if (!markup.geometry.points.some((vertex) => vertex.segment)) return [markup]
    const linear = markup as LinearMarkup
    const frozen = Object.isFrozen(linear)
    let pieces = frozen ? piecesByRecord.get(linear) : undefined
    if (!pieces) {
      pieces = linearPieces(linear)
      if (frozen) piecesByRecord.set(linear, pieces)
    }
    return pieces.length ? (pieces as readonly PdfMarkup[] as readonly M[]) : [markup]
  }
  if (markup.kind !== 'measure-count' || !markup.geometry.itemGroups?.length) return [markup]
  const count = markup as CountMarkup
  const settled = Object.isFrozen(count)
  let pieces = settled ? piecesByRecord.get(count) : undefined
  if (!pieces) {
    const items = new Map<string, number[]>()
    count.geometry.points.forEach((_, index) => {
      const id = countItemGroupOf(count.geometry, index)?.id ?? ''
      const list = items.get(id)
      if (list) list.push(index)
      else items.set(id, [index])
    })
    const own = items.get('')
    if (own?.length === count.geometry.points.length || !items.size) pieces = []
    else {
      const held = (count.geometry.itemGroups ?? []).flatMap((group) => {
        const indexes = items.get(group.id)
        return indexes ? [countItemPiece(count, group.id, group, indexes)] : []
      })
      pieces = own ? [countItemPiece(count, '', null, own), ...held] : held
    }
    if (settled) piecesByRecord.set(count, pieces)
  }
  return pieces.length ? (pieces as readonly PdfMarkup[] as readonly M[]) : [markup]
}

/** Whether `markup` reads as pieces (`countItemPieces` gives more than the record). */
export const hasCountItemPieces = (markup: PdfMarkup): boolean =>
  countItemPieces(markup)[0] !== markup

/** An id `newId` gives that `taken` does not hold. */
function freshGroupId(taken: readonly PdfCountItemGroup[], newId: () => string): string {
  for (;;) {
    const id = newId()
    if (id && !taken.some((group) => group.id === id)) return id
  }
}

/**
 * The geometry with `edit` applied to the values of the items `indexes` (unknown indexes ignored),
 * by the rule of "Editing picked items": every item of a group picked, the group changes in place
 * and keeps its id; only some, they join a group that holds what they would hold, else a new one
 * by `newId`. `edit` takes and gives a group's values, and is called once per group picked.
 */
export function countGeometryWithItemValues(
  geometry: PdfMeasureCountGeometry,
  indexes: readonly number[],
  edit: (values: PdfCountItemOwnValues) => PdfCountItemOwnValues,
  newId: () => string,
): PdfMeasureCountGeometry {
  const values = countPointValues(geometry)
  const ids = [...values.itemGroupIds]
  const groups = values.itemGroups.map((group) => ({ ...group }))
  const known = new Set(groups.map((group) => group.id))
  const picked = new Map<string, number[]>()
  for (const index of new Set(indexes)) {
    if (!Number.isInteger(index) || index < 0 || index >= ids.length) continue
    const id = known.has(ids[index]) ? ids[index] : ''
    const list = picked.get(id)
    if (list) list.push(index)
    else picked.set(id, [index])
  }
  const isWhole = (id: string, items: readonly number[]) =>
    !!id && items.length === ids.filter((held) => held === id).length
  const ownValues = (id: string): PdfCountItemOwnValues => {
    const { id: _, ...own } = groups.find((group) => group.id === id) ?? { id }
    return own
  }
  // Groups in place first, so a part of another group can join what one became.
  for (const [id, items] of picked) {
    if (!isWhole(id, items)) continue
    const at = groups.findIndex((group) => group.id === id)
    groups[at] = { id, ...edit(ownValues(id)) }
  }
  for (const [id, items] of picked) {
    if (isWhole(id, items)) continue
    const wanted = cleanItemValues(edit(ownValues(id)))
    const key = itemValuesKey(wanted)
    let target = ''
    if (!isEmptyItemValues(wanted)) {
      target =
        groups.find(({ id: _, ...own }) => itemValuesKey(own) === key)?.id ??
        freshGroupId(groups, newId)
      if (!groups.some((group) => group.id === target)) groups.push({ id: target, ...wanted })
    }
    for (const index of items) ids[index] = target
  }
  return countGeometry(geometry.points, {
    ...values,
    itemGroupIds: ids,
    itemGroups: groups,
  })
}

/** The geometry with the items `indexes` back on the count's own values (unknown ones ignored). */
export function countGeometryWithItemsReset(
  geometry: PdfMeasureCountGeometry,
  indexes: readonly number[],
): PdfMeasureCountGeometry {
  const chosen = new Set(indexes)
  const values = countPointValues(geometry)
  return countGeometry(geometry.points, {
    ...values,
    itemGroupIds: values.itemGroupIds.map((id, i) => (chosen.has(i) ? '' : id)),
  })
}

/**
 * Keeps `group` among `held`, the groups of a count made from several (a seam recut's points, Join):
 * equal values share one group, and an id another group has takes a suffix, ids being scoped to
 * their count. Gives the id to use.
 */
export function holdCountItemGroup(
  held: PdfCountItemGroup[],
  { id, ...values }: PdfCountItemGroup,
): string {
  const key = itemValuesKey(values)
  const same = held.find(({ id: _, ...own }) => itemValuesKey(own) === key)
  if (same) return same.id
  let next = id
  for (let n = 2; held.some((group) => group.id === next); n++) next = `${id}-${n}`
  held.push({ id: next, ...values })
  return next
}

/**
 * `next` (a count's points written whole by something that knows nothing of items) with `before`'s
 * groups when it has the same number of points, read as the same items in the same order. Otherwise
 * `next` as it is: which item is which cannot be told.
 */
export function countGeometryKeepingItems(
  next: PdfMeasureCountGeometry,
  before: PdfMeasureCountGeometry,
): PdfMeasureCountGeometry {
  if (next.points.length !== before.points.length) return next
  const { itemGroupIds, itemGroups } = countPointValues(before)
  return countGeometry(next.points, {
    ...countPointValues(next),
    itemGroupIds,
    itemGroups,
  })
}
