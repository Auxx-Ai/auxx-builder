/**
 * Category sets as pure queries. A category set is a zone set; its **values** are its value records
 * (`PdfZoneSet.values`) and every name its zones, hand assignments, condition defaults and edge
 * tags use, one value per name (trimmed, case-insensitive). A takeoff object's value per set comes
 * from the rule of `model/category.ts` (hand, zone, view, condition default, none), applied to
 * every part by the splits (`zone-split.ts`); this module answers the questions around it:
 *
 * - the values of a set with their swatches, zones and objects (the Categories dialog, the selects);
 * - a part's property values: a zone's own value, else the value's (its record's), else the
 *   property's default outside every value;
 * - the values a whole markup has in a set, with their origins and shares (the Inspector, Color by).
 *
 * The levels a markup covers are the values of a copies field (`copiesOf` in `repeat.ts`).
 */
import { naturalCollator } from '../../units/collation'
import { isFieldNames } from '../model/field'
import type { PdfDocument } from '../model/document'
import { setUsedByCondition } from '../model/category'
import { edgeChainsOf, hasTaggableEdges, type PdfEdgeTagMarkup } from '../model/edge-tags'
import type { PdfMarkup, PdfZoneMarkup } from '../model/markup'
import {
  categoryKey,
  categoryValueRecord,
  type PdfCategoryOrigin,
  type PdfCategoryValue,
  type PdfZoneSet,
  setAppliesToEdges,
  setAppliesToObjects,
  ZONE_COLORS,
  zoneChoiceOf,
  zoneMarkups,
} from '../model/zone'
import { isTakeoffKind } from '../model/takeoff'
import { countItemGroupsOf } from '../model/count-geometry'
import { isTakeoffMarkup, zoneSplit } from './zone-split'
import { zoneFieldsLabel } from './zones'
import { projectFieldsOf } from './field-list'
import type { PdfField, PdfFieldValue, PdfFieldValues } from '../model/field'

export { categoryKey, categoryValueRecord }

/** UI words (TK15): sets and values are "categories"; a zone is the drawn area that assigns one. */
export const CATEGORIES_LABEL = 'Categories'

/** One value of a set as the app lists it. */
export interface CategoryValueRow {
  /** The name as first written (the record's, else the first zone's or assignment's). */
  name: string
  /** Its record, when it has one (a swatch, property values, or made without a zone). */
  record?: PdfCategoryValue
  /**
   * Its swatch: the record's color, else the set's palette in turn. Never a zone's color: since
   * schema 73 that is an override over the swatch, so reading it here would go round in a circle.
   */
  color: string
  /** Its zones, in record order. */
  zones: PdfZoneMarkup[]
  /** The takeoff objects that name it by hand. */
  handMarkupIds: string[]
  /** The conditions that name it as their default. */
  defaultConditionIds: string[]
  /** The markups with an edge tagged with it, each once. */
  edgeMarkupIds: string[]
}

const valueRowsCache = new WeakMap<PdfDocument['records'], Map<string, CategoryValueRow[]>>()

/** The choice names a held value of a field names: one, or several (F11). */
const heldNames = (held: PdfFieldValue | undefined): string[] =>
  (isFieldNames(held) ? held : typeof held === 'string' ? [held] : []).filter((name) => name.trim())

/** What a record holds by field: the names by hand, then on its items, and on its edges. */
interface HeldOfMarkup {
  hand: Map<string, string[]>
  edges: Map<string, string[]>
}

const addNames = (to: Map<string, string[]>, values: PdfFieldValues | undefined) => {
  for (const fieldId of Object.keys(values ?? {})) {
    const names = heldNames(values![fieldId])
    if (!names.length) continue
    const list = to.get(fieldId)
    if (list) list.push(...names)
    else to.set(fieldId, [...names])
  }
}

/** By frozen record: an edit makes a new one. */
const heldOfMarkups = new WeakMap<PdfMarkup, HeldOfMarkup>()

function heldOfMarkup(markup: PdfMarkup): HeldOfMarkup {
  let held = heldOfMarkups.get(markup)
  if (held) return held
  held = { hand: new Map(), edges: new Map() }
  if (isTakeoffKind(markup.kind)) {
    if ('fields' in markup) addNames(held.hand, markup.fields)
    for (const group of countItemGroupsOf(markup)) addNames(held.hand, group.fields)
    if (markup.kind === 'measure-polylength')
      for (const vertex of markup.geometry.points)
        if (vertex.segment) addNames(held.hand, vertex.segment.fields)
  }
  if (hasTaggableEdges(markup.kind))
    for (const chain of edgeChainsOf(markup as PdfEdgeTagMarkup))
      for (const vertex of chain.vertices) addNames(held.edges, vertex.fields)
  heldOfMarkups.set(markup, held)
  return held
}

/** By field, the records holding its names, in list order, each with them. */
interface HeldNames {
  zones: readonly PdfZoneMarkup[]
  hand: Map<string, [string, string[]][]>
  edges: Map<string, [string, string[]][]>
}

const heldNamesOfLists = new WeakMap<readonly PdfMarkup[], HeldNames>()

/**
 * What the records of a frozen list hold by field, walked once however many sets ask: a set's rows
 * are read per set, and a list has thousands of records. Null for a list that can still change.
 */
function heldNamesOf(markups: readonly PdfMarkup[]): HeldNames | null {
  if (!Object.isFrozen(markups)) return null
  let index = heldNamesOfLists.get(markups)
  if (index) return index
  index = { zones: zoneMarkups(markups), hand: new Map(), edges: new Map() }
  const addAll = (to: HeldNames['hand'], id: string, from: Map<string, string[]>) => {
    for (const [fieldId, names] of from) {
      const list = to.get(fieldId)
      if (list) list.push([id, names])
      else to.set(fieldId, [[id, names]])
    }
  }
  for (const markup of markups) {
    const held = heldOfMarkup(markup)
    addAll(index.hand, markup.id, held.hand)
    addAll(index.edges, markup.id, held.edges)
  }
  heldNamesOfLists.set(markups, index)
  return index
}

/**
 * The values of set `setId`: its records in their order, then the other names its zones, hand
 * assignments and condition defaults use, in name order. Memoized per records object, so for a
 * committed document only (a command's candidate changes in place: `categoryValueRows`).
 */
export function categoryValuesOf(
  document: Pick<PdfDocument, 'records'>,
  setId: string,
): CategoryValueRow[] {
  const records = document.records
  let bySet = valueRowsCache.get(records)
  const cached = bySet?.get(setId)
  if (cached) return cached
  const ordered = categoryValueRows(document, setId)
  if (!bySet) valueRowsCache.set(records, (bySet = new Map()))
  bySet.set(setId, ordered)
  return ordered
}

/** `categoryValuesOf` computed afresh (commands read their candidate with it). */
export function categoryValueRows(
  document: Pick<PdfDocument, 'records'>,
  setId: string,
): CategoryValueRow[] {
  const records = document.records
  // takeoff-fields.md F1, M5: a category set is the choice field of its id; its values its choices.
  const field = records.fields?.find(
    (candidate) => candidate.id === setId && candidate.kind === 'choice',
  )
  const rows = new Map<string, CategoryValueRow>()
  const rowOf = (name: string): CategoryValueRow => {
    const key = categoryKey(name)
    let row = rows.get(key)
    if (!row) {
      row = {
        name: name.trim(),
        color: '',
        zones: [],
        handMarkupIds: [],
        defaultConditionIds: [],
        edgeMarkupIds: [],
      }
      rows.set(key, row)
    }
    return row
  }
  for (const choice of field?.choices ?? [])
    rowOf(choice.name).record = {
      id: choice.id,
      name: choice.name,
      ...(choice.color ? { color: choice.color } : {}),
      ...(choice.fillPattern ? { fillPattern: choice.fillPattern } : {}),
      ...(choice.templateId ? { templateId: choice.templateId } : {}),
    }
  // A field by view lists its views' values in their order, after its choices.
  for (const view of field?.byView?.views ?? [])
    for (const name of view.names?.length ? view.names : [view.name]) if (name.trim()) rowOf(name)
  const listed = rows.size
  const extra: CategoryValueRow[] = []
  const add = (name: string): CategoryValueRow => {
    const known = rows.has(categoryKey(name))
    const row = rowOf(name)
    if (!known) extra.push(row)
    return row
  }
  const held = heldNamesOf(records.markups)
  for (const zone of held?.zones ?? zoneMarkups(records.markups)) {
    const name = zoneChoiceOf(zone, setId)
    if (name !== undefined) add(name).zones.push(zone)
  }
  // Each markup once in a row of its names, so the last one tells whether it is there yet.
  const addHand = (markupId: string, value: string) => {
    const row = add(value)
    if (row.handMarkupIds.at(-1) !== markupId) row.handMarkupIds.push(markupId)
  }
  if (held) {
    for (const [markupId, names] of held.hand.get(setId) ?? [])
      for (const name of names) addHand(markupId, name)
  } else
    for (const markup of records.markups) {
      if (!isTakeoffKind(markup.kind)) continue
      // A choice by hand in `fields`, on the object or on some of its items.
      const own = 'fields' in markup ? markup.fields?.[setId] : undefined
      const items = [
        ...countItemGroupsOf(markup),
        ...(markup.kind === 'measure-polylength'
          ? markup.geometry.points.flatMap((vertex) => vertex.segment ?? [])
          : []),
      ].flatMap((group) => heldNames(group.fields?.[setId]))
      for (const value of [...heldNames(own), ...items]) addHand(markup.id, value)
    }
  // A condition's constant default (F5 level 5).
  for (const type of records.measurementTypes) {
    const given = type.fieldDefaults?.[setId]
    if (given?.kind === 'constant')
      for (const name of heldNames(given.value)) add(name).defaultConditionIds.push(type.id)
  }
  // F10: the choices edges hold are values of the field too.
  const addEdge = (markupId: string, name: string) => {
    const row = add(name)
    if (row.edgeMarkupIds.at(-1) !== markupId) row.edgeMarkupIds.push(markupId)
  }
  if (held) {
    for (const [markupId, names] of held.edges.get(setId) ?? [])
      for (const name of names) addEdge(markupId, name)
  } else
    for (const markup of records.markups) {
      if (!hasTaggableEdges(markup.kind)) continue
      for (const chain of edgeChainsOf(markup as PdfEdgeTagMarkup))
        for (const vertex of chain.vertices)
          for (const name of heldNames(vertex.fields?.[setId])) addEdge(markup.id, name)
    }
  extra.sort((a, b) => naturalCollator.compare(a.name, b.name))
  const ordered = [...[...rows.values()].slice(0, listed), ...extra]
  const used = new Set<string>()
  for (const row of ordered) {
    const color = row.record?.color
    if (color) {
      row.color = color
      used.add(color.toLowerCase())
    }
  }
  let next = 0
  for (const row of ordered) {
    if (row.color) continue
    const free = ZONE_COLORS.find((color) => !used.has(color))
    row.color = free ?? ZONE_COLORS[next++ % ZONE_COLORS.length]
    used.add(row.color)
  }
  return ordered
}

/**
 * The value of `setId` named `name` (trimmed, case-insensitive), if the set has it; computed afresh
 * (safe on a command's candidate).
 */
export const categoryValueNamed = (
  document: Pick<PdfDocument, 'records'>,
  setId: string,
  name: string,
): CategoryValueRow | undefined =>
  categoryValueRows(document, setId).find((row) => categoryKey(row.name) === categoryKey(name))

/** The swatch of a value (`categoryValuesOf`); the first palette color for a name the set lacks. */
export function categoryColor(
  document: Pick<PdfDocument, 'records'>,
  setId: string,
  name: string,
): string {
  return (
    categoryValuesOf(document, setId).find((row) => categoryKey(row.name) === categoryKey(name))
      ?.color ?? ZONE_COLORS[0]
  )
}

/** One value a whole markup has in a set, with where it came from and its share of the markup. */
export interface MarkupCategoryValue {
  name: string | null
  origin: PdfCategoryOrigin | null
  share: number
  /** The zone it lies in (the largest share's when the value has several on the page). */
  zoneId: string | null
}

/**
 * The values markup `markup` has in set `setId`, the largest share first (ties by name); one entry
 * of `null` for (No value). Empty for a markup that is no takeoff object, or a set that does not
 * apply to it (TK28), which has no value and asks for none.
 */
export function markupCategoryValues(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  setId: string,
): MarkupCategoryValue[] {
  if (!isTakeoffMarkup(markup)) return []
  const split = zoneSplit(document, markup, setId)
  if (!split || split.parts.some((part) => part.notUsed)) return []
  const byName = new Map<string, MarkupCategoryValue>()
  for (const part of split.parts) {
    const key = `${part.origin ?? ''}\n${part.name === null ? '' : categoryKey(part.name)}`
    const known = byName.get(key)
    if (known) {
      if (part.share > known.share && part.zoneId) known.zoneId = part.zoneId
      known.share += part.share
    } else
      byName.set(key, {
        name: part.name,
        origin: part.origin,
        share: part.share,
        zoneId: part.zoneId,
      })
  }
  return [...byName.values()].sort(
    (a, b) => b.share - a.share || naturalCollator.compare(a.name ?? '', b.name ?? ''),
  )
}

/**
 * The document's category sets in order: its choice fields (a set became the choice field of its
 * id), in the list's order.
 */
export const categorySetsOf = (document: Pick<PdfDocument, 'records'>): PdfField[] =>
  projectFieldsOf(document).filter((field) => field.kind === 'choice')

/**
 * The sets that apply to objects (Objects, Objects and edges), in order: the rows of every object
 * picker (the Inspector's Categories, the condition's defaults, the Categories chip, Draw zone,
 * right-click › Category).
 */
export const objectCategorySetsOf = (document: Pick<PdfDocument, 'records'>): PdfField[] =>
  categorySetsOf(document).filter(setAppliesToObjects)

/**
 * Whether `set` applies to objects of condition `conditionId` (TK28). No condition or no family
 * means it does (WB49), as does a set with an empty or absent `usedBy`.
 */
export const categorySetAppliesToCondition = (
  document: Pick<PdfDocument, 'records'>,
  set: Pick<PdfZoneSet, 'usedBy'>,
  conditionId: string | null | undefined,
): boolean => setUsedByCondition(document, set, conditionId ?? undefined)

/** Whether `set` applies to `markup` (TK28), by its condition. */
export const categorySetAppliesToMarkup = (
  document: Pick<PdfDocument, 'records'>,
  set: Pick<PdfZoneSet, 'usedBy'>,
  markup: PdfMarkup,
): boolean =>
  categorySetAppliesToCondition(document, set, 'typeId' in markup ? markup.typeId : undefined)

/** The object sets that apply to every one of `markups` (TK28): what a picker offers them. */
export const categorySetsForMarkups = (
  document: Pick<PdfDocument, 'records'>,
  markups: readonly PdfMarkup[],
): PdfField[] =>
  objectCategorySetsOf(document).filter((set) =>
    markups.every((markup) => categorySetAppliesToMarkup(document, set, markup)),
  )

/** The sets that apply to edges (ET2: Edges, Objects and edges), in order: the edge pickers' rows. */
export const edgeCategorySetsOf = (document: Pick<PdfDocument, 'records'>): PdfField[] =>
  categorySetsOf(document).filter(setAppliesToEdges)

/** A zone's label in the document's field order (`zoneFieldsLabel`, F12). */
const zoneLabel = (document: Pick<PdfDocument, 'records'>, zone: PdfZoneMarkup): string =>
  zoneFieldsLabel(document, zone)

/** Where a value came from, as the Inspector's tooltip says it ("From zone Podium · Pour 3"). */
export function categoryOriginText(
  document: Pick<PdfDocument, 'records'>,
  value: Pick<MarkupCategoryValue, 'name' | 'origin' | 'zoneId'>,
): string {
  switch (value.origin) {
    case 'hand':
      return 'Set by hand'
    case 'zone': {
      const zone = document.records.markups.find((markup) => markup.id === value.zoneId)
      return zone?.kind === 'zone' ? `From zone ${zoneLabel(document, zone)}` : 'From a zone'
    }
    case 'view':
      return 'From the view it is drawn in'
    case 'default':
      return 'From the condition’s default'
    default:
      return 'No value: not in a zone, none by hand or by the condition'
  }
}

/** "Category 1", "Category 2", …: the first not taken in the set. */
export function newCategoryName(document: PdfDocument, setId: string): string {
  const taken = new Set(categoryValuesOf(document, setId).map((value) => categoryKey(value.name)))
  for (let n = 1; ; n++) if (!taken.has(`category ${n}`)) return `Category ${n}`
}
