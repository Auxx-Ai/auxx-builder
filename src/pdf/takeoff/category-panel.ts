/**
 * The Categories section of the PDF sidebar as pure queries and Select › Same categories and All
 * "<value>", on the project's choice fields (a category set is a choice field, its values the
 * field's choices; owner decision 6). Every choice field with its choices, each choice with the
 * takeoff objects that have it (by the one order, F5: item, hand, zone, view, defaults) and the
 * length of the edges holding it (F10), and a **(No value)** row per field that applies to objects
 * (TK10). An object lying in two zones of a field counts under both choices. Counts are every
 * page's (`SheetQuery.fieldUse`); each also lists the current page's.
 *
 * Nothing here is saved; the section reads it again for each query (each committed document).
 */
import { isFieldNames } from '../model/field'
import type { PdfDocument } from '../model/document'
import type { PdfField } from '../model/field'
import type { PdfMarkup } from '../model/markup'
import {
  categoryKey,
  setAppliesToEdges,
  setAppliesToObjects,
  zoneGives,
  zoneMarkups,
} from '../model/zone'
import { type CategoryValueRow, categorySetsOf, categoryValuesOf } from './categories'
import type { CategoryUse, SheetQuery } from '../store/types'
import { isTakeoffKind } from '../model/takeoff'
import type { CategoryFilters } from './category-filters'
import type { TakeoffPageScope } from './conditions-filters'
import { isTakeoffMarkup, NO_ZONE_LABEL } from './zone-split'
import { fieldSplit } from './field-values'
import { choiceReachesMarkup, fieldOf, fieldReachesMarkup } from './field-list'

export { NO_ZONE_LABEL }

/**
 * The takeoff objects of a value (or of (No value)), each with its page (`pages[i]` holds `ids[i]`'s):
 * the panel does not depend on the page being read, so scrolling does not rebuild it.
 */
export interface CategoryPanelObjects {
  ids: string[]
  pages: string[]
}

/** One choice row of the section. */
export interface CategoryPanelValue {
  name: string
  color: string
  /** The choice as `categoryValuesOf` lists it (its choice record, zones, hand and default uses). */
  row: CategoryValueRow
  /** The objects with a part in this choice (fields that apply to objects; else none). */
  objects: CategoryPanelObjects
  /** The real length of the edges holding it, mm (fields that apply to edges; else null). */
  edgeLengthMm: number | null
}

/** One choice field of the section, its choices in the field's order. */
export interface CategoryPanelSet {
  /** The choice field (`categorySetsOf`). */
  set: PdfField
  /** Its choices are given to takeoff objects (U3): it can color the page and has (No value). */
  objects: boolean
  /** Edges hold its choices (F10): its choices show their edge length. */
  edges: boolean
  values: CategoryPanelValue[]
  /** The objects with a part without a choice of the field; null for a field of edges only. */
  noValue: CategoryPanelObjects | null
}

const emptyObjects = (): CategoryPanelObjects => ({ ids: [], pages: [] })

/** The use of value `name` (null: (No value)) among `uses`, by `categoryKey`. */
export const useNamed = (
  uses: readonly CategoryUse[],
  name: string | null,
): CategoryUse | undefined => {
  const key = name === null ? null : categoryKey(name)
  return uses.find((use) =>
    key === null ? use.name === null : use.name !== null && categoryKey(use.name) === key,
  )
}

/**
 * The section's fields and rows: the choice fields of `document` (the view: the setup) with their
 * objects and edge lengths on every page of `sheets` (`fieldUse`), page counts on `pageId` (null:
 * none). With `scanned`, only those sets ask for their use and the others list their rows with no
 * objects: a collapsed set shows how many values it lists, and no object.
 */
export function categoryPanelSets(
  sheets: SheetQuery,
  document: PdfDocument,
  scanned?: ReadonlySet<string>,
): CategoryPanelSet[] {
  return categorySetsOf(document).map((set) => {
    const forObjects = setAppliesToObjects(set)
    const forEdges = setAppliesToEdges(set)
    const values = categoryValuesOf(document, set.id).map(
      (row): CategoryPanelValue => ({
        name: row.name,
        color: row.color,
        row,
        objects: emptyObjects(),
        edgeLengthMm: forEdges ? 0 : null,
      }),
    )
    const byKey = new Map(values.map((value) => [categoryKey(value.name), value]))
    const noValue = forObjects ? emptyObjects() : null
    for (const use of !scanned || scanned.has(set.id) ? sheets.fieldUse(set.id) : []) {
      const value = use.name === null ? undefined : byKey.get(categoryKey(use.name))
      const target = use.name === null ? noValue : forObjects ? value?.objects : undefined
      if (target)
        for (const object of use.objects) {
          target.ids.push(object.id)
          target.pages.push(object.pageId)
        }
      if (forEdges && value && use.edgeLengthMm)
        value.edgeLengthMm = (value.edgeLengthMm ?? 0) + use.edgeLengthMm
    }
    return { set, objects: forObjects, edges: forEdges, values, noValue }
  })
}

/** The objects of a value (or of (No value)) on page `pageId`; null: no page in view, so none. */
export const objectsOnPage = (objects: CategoryPanelObjects, pageId: string | null): string[] =>
  pageId === null ? [] : objects.ids.filter((_, at) => objects.pages[at] === pageId)

/** The objects of a value (or of (No value)) that `scope` counts, with `pageId` the page being read. */
export const scopedObjects = (
  objects: CategoryPanelObjects,
  scope: TakeoffPageScope,
  pageId: string | null,
) => (scope === 'page' ? objectsOnPage(objects, pageId) : objects.ids)

/** One set as the section lists it: its rows left by the search and the filters. */
export interface CategoryPanelShown {
  entry: CategoryPanelSet
  values: CategoryPanelValue[]
  /** Its (No value) row is listed. */
  noValue: boolean
}

/**
 * The sets and rows the search and the filters leave. A search matches a name: a set's match brings
 * its rows, as a Takeoff folder's. Used here counts objects in `scope`, and edges on All pages only
 * (an edge length has no page); Unsorted leaves the (No value) rows with objects in `scope`. A
 * `sticky` value stays listed in its set whatever they say, as the active condition does: it is
 * what new takeoff gets. A set with no row left goes, unless nothing but its own name was asked.
 */
export function narrowedCategorySets(
  sets: readonly CategoryPanelSet[],
  filter: {
    query: string
    filters: CategoryFilters
    sticky?: Readonly<Record<string, string>>
    /** The page being read; only This page reads it. */
    pageId: string | null
  },
): CategoryPanelShown[] {
  const { scope, setId, show } = filter.filters
  const needle = filter.query.trim().toLocaleLowerCase()
  const matches = (name: string) => name.toLocaleLowerCase().includes(needle)
  return sets.flatMap((entry) => {
    if (setId && entry.set.id !== setId) return []
    const named = !needle || matches(entry.set.name)
    const values = entry.values.filter((value) => {
      if (value.name === filter.sticky?.[entry.set.id]) return true
      const used =
        scopedObjects(value.objects, scope, filter.pageId).length > 0 ||
        (scope === 'all' && !!value.edgeLengthMm)
      return (named || matches(value.name)) && (show === 'all' || (show === 'used' && used))
    })
    const noValue =
      !!entry.noValue &&
      (named || matches(NO_ZONE_LABEL)) &&
      (show === 'all' || scopedObjects(entry.noValue, scope, filter.pageId).length > 0)
    return values.length || noValue || (show === 'all' && named) ? [{ entry, values, noValue }] : []
  })
}

/**
 * A takeoff object's values in every set that applies to objects, as one key: per set its names
 * (sorted, `categoryKey`), (No value) as empty. Equal keys: "the same categories".
 */
export function categorySignature(document: PdfDocument, markup: PdfMarkup): string | null {
  if (!isTakeoffMarkup(markup)) return null
  return JSON.stringify(
    categorySetsOf(document)
      .filter(setAppliesToObjects)
      .map((set) =>
        objectFieldNames(document, markup, set.id)
          .map((name) => (name === null ? '' : categoryKey(name)))
          .sort(),
      ),
  )
}

/**
 * Select › Same categories: the takeoff objects of `sheets` whose values in every set of `document`
 * (the view's setup) equal those of one of the takeoff objects of `markupIds`, on page `pageId`
 * (null: every page). Signatures as `categorySignature`, from `fieldUse`.
 */
export function sameCategoryMarkupIds(
  sheets: SheetQuery,
  document: PdfDocument,
  markupIds: readonly string[],
  pageId: string | null,
): string[] {
  const sets = categorySetsOf(document).filter(setAppliesToObjects)
  const objects = new Map<string, { pageId: string; order: number; keys: string[][] }>()
  for (const [at, set] of sets.entries())
    for (const use of sheets.fieldUse(set.id))
      for (const object of use.objects) {
        let entry = objects.get(object.id)
        if (!entry)
          objects.set(object.id, (entry = { ...object, keys: sets.map((): string[] => []) }))
        entry.keys[at].push(use.name === null ? '' : categoryKey(use.name))
      }
  if (!sets.length) {
    // No set: every takeoff object has the same (empty) values.
    const takeoff = sheets.markups().filter((row) => isTakeoffKind(row.kind))
    const chosen = new Set(markupIds)
    if (!takeoff.some((row) => chosen.has(row.id))) return []
    return takeoff.filter((row) => pageId === null || row.pageId === pageId).map((row) => row.id)
  }
  const signatureOf = (keys: readonly string[][]) =>
    JSON.stringify(keys.map((list) => [...list].sort()))
  const signatures = new Set<string>()
  for (const id of markupIds) {
    const entry = objects.get(id)
    if (entry) signatures.add(signatureOf(entry.keys))
  }
  if (!signatures.size) return []
  return [...objects]
    .filter(
      ([, entry]) =>
        (pageId === null || entry.pageId === pageId) && signatures.has(signatureOf(entry.keys)),
    )
    .sort(([, a], [, b]) => a.order - b.order)
    .map(([id]) => id)
}

/** One value of the selection in a set, for Select › All "<value>". */
export interface SelectionCategoryValue {
  setId: string
  setName: string
  /** The value's name; null: (No value). */
  name: string | null
}

/**
 * The values the takeoff objects of `markupIds` have, set by set in set order, each set's values in
 * its value order with (No value) last; empty when none of them is a takeoff object.
 */
export function selectionCategoryValues(
  document: PdfDocument,
  markupIds: readonly string[],
): SelectionCategoryValue[] {
  const chosen = new Set(markupIds)
  const markups = document.records.markups.filter(
    (markup) => chosen.has(markup.id) && isTakeoffMarkup(markup),
  )
  if (!markups.length) return []
  const out: SelectionCategoryValue[] = []
  for (const set of categorySetsOf(document).filter(setAppliesToObjects)) {
    const keys = new Set<string>()
    let none = false
    for (const markup of markups)
      for (const name of objectFieldNames(document, markup, set.id))
        if (name === null) none = true
        else keys.add(categoryKey(name))
    for (const value of categoryValuesOf(document, set.id))
      if (keys.has(categoryKey(value.name)))
        out.push({ setId: set.id, setName: set.name, name: value.name })
    if (none) out.push({ setId: set.id, setName: set.name, name: null })
  }
  return out
}

/**
 * Select › All "<value>": the takeoff objects of `sheets` with a part in value `name` of `setId`
 * (null: (No value)), on page `pageId` (null: every page), in order.
 */
export function categoryValueMarkupIds(
  sheets: SheetQuery,
  setId: string,
  name: string | null,
  pageId: string | null,
): string[] {
  return (useNamed(sheets.fieldUse(setId), name)?.objects ?? [])
    .filter((object) => pageId === null || object.pageId === pageId)
    .map((object) => object.id)
}

/** The value's label in rows and menus: its name, or "(No value)". */
export const categoryValueLabel = (name: string | null): string => name ?? NO_ZONE_LABEL

/**
 * Color by's zones (a set chosen to color the page draws its zones faintly): while the Zones layer
 * is off and nothing else shows it, the zones of `setId` to draw dimmed and the other sets' zones
 * to keep hidden; null when there is nothing to change.
 */
export function colorByZones(
  markups: readonly PdfMarkup[],
  setId: string | undefined,
): { shownIds: ReadonlySet<string>; hiddenIds: ReadonlySet<string> } | null {
  if (!setId) return null
  const shownIds = new Set<string>()
  const hiddenIds = new Set<string>()
  for (const zone of zoneMarkups(markups))
    (zoneGives(zone, setId) ? shownIds : hiddenIds).add(zone.id)
  return shownIds.size ? { shownIds, hiddenIds } : null
}

// ── Fields (stream H) ────────────────────────────────────────

/**
 * The choices a takeoff object has in choice field `fieldId` (`null`: a part without a value), each
 * once: one per part of the field's split (`fieldSplit`, F6), every
 * choice of a tags or copies field. A field that does not reach the object's family gives it no
 * value and asks for none (U1, U5), and a choice whose own Used by leaves the family out gives it
 * nothing (U2), so that part reads (No value).
 */
export function objectFieldNames(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markup: PdfMarkup,
  fieldId: string,
): (string | null)[] {
  const field = fieldOf(document, fieldId)
  if (!field || field.kind !== 'choice' || !isTakeoffMarkup(markup)) return []
  if (!fieldReachesMarkup(document, markup, fieldId)) return []
  const seen = new Set<string>()
  const out: (string | null)[] = []
  const add = (name: string | null) => {
    const key = name === null ? '' : `=${categoryKey(name)}`
    if (seen.has(key)) return
    seen.add(key)
    out.push(name)
  }
  for (const part of fieldSplit(document, markup, [fieldId])) {
    const resolved = part.values[fieldId]
    if (resolved?.notUsed) continue
    const value = resolved?.value
    const names = isFieldNames(value) ? value : typeof value === 'string' ? [value] : []
    const given = names.flatMap((name) => {
      const choice = field.choices?.find((entry) => categoryKey(entry.name) === categoryKey(name))
      return choice && choiceReachesMarkup(document, markup, choice) ? [choice.name] : []
    })
    if (given.length) for (const name of given) add(name)
    else add(null)
  }
  return out.length ? out : [null]
}
