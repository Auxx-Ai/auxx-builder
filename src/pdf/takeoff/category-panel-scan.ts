/**
 * The document scans of the Categories section (`category-panel.ts`) behind the file store's
 * `SheetQuery.fieldUse` (and `categoryUse`, the same answer since categories are choice fields) and
 * its category filter: imported only by the sheet store (`src/pdf/store/**`), the other scan
 * modules and tests (`.dependency-cruiser.cjs`, `document-scans-store-only`); features ask the
 * store's query.
 */
import type { PdfCalibration } from '../model/calibration'
import type { PdfDocument } from '../model/document'
import { hasTaggableEdges } from '../model/edge-tags'
import type { PdfMarkup } from '../model/markup'
import { categoryKey } from '../model/zone'
import type { CategoryUse } from '../store/types'
import { objectFieldNames, useNamed } from './category-panel'
import { fieldOnObjects } from '../model/field'
import { edgeSetIds, markupEdgeLengths, type PdfEdgeLengths } from './edge-lengths'
import { isTakeoffMarkup, zonesOnPage } from './zone-split'

// ── What one object's answer reads ──────────────────────────────────────────────────────────────

/**
 * One object's answers, kept between edits: an edit makes a new list and new records only where it
 * changed something, so an object whose answer reads nothing new keeps it. `key` stands for
 * everything the answers read but the record itself:
 *
 * - **The setup:** every list of `records` but those below, by object. That is more than an answer
 *   reads today (fields, conditions, folders, old zone sets), so that a list read tomorrow cannot go
 *   stale; an edit to any of them starts over, which the section's paced scan absorbs.
 * - **The object's page:** the page's zones and calibrations, in order (`zonesOnPage`, `scaleAt`). An
 *   edit to a zone or a scale reads again the objects of that page only.
 * - **A seam-linked item's other sheets** (`seamItemId`: `rowsWholeScopes`, `rowsWholeQuantities`):
 *   those records and each of their pages, as a Rows field reads the whole item.
 *
 * `category-panel-scan.test.ts` pins this: reading a document through a proxy shows an answer reads
 * nothing else, and over random edits each kept answer equals a fresh one.
 */
interface ObjectAnswers {
  key: object
  names: Map<string, readonly (string | null)[]>
  /** `markupEdgeLengths`; undefined: not asked yet. */
  edges?: PdfEdgeLengths | null
}

const objectAnswers = new WeakMap<PdfMarkup, ObjectAnswers>()

/** A node of the tree of `interned` sequences. */
interface Interned {
  next: WeakMap<object, Interned>
}

const NO_PARTS: Interned = { next: new WeakMap() }

/** One object per sequence of objects, whatever list they came from; holds none of them. */
function interned(parts: readonly object[]): object {
  let node = NO_PARTS
  for (const part of parts) {
    let next = node.next.get(part)
    if (!next) node.next.set(part, (next = { next: new WeakMap() }))
    node = next
  }
  return node
}

/** A value of `records` as an object: lists are themselves, absent and plain values stand in. */
const atoms = new Map<string, object>()
function atomOf(text: string): object {
  let atom = atoms.get(text)
  if (!atom) atoms.set(text, (atom = {}))
  return atom
}

/** What the page lists of `records` are rebuilt from per project window (`buildProjectView`). */
const PER_PAGE_LISTS: ReadonlySet<string> = new Set(['markups', 'groups', 'calibrations'])

/** The key of each object of a document whose lists can no longer change, or null. */
type KeyOf = (markup: PdfMarkup) => object

const keysOfDocument = new WeakMap<PdfDocument, KeyOf | null>()

/**
 * How to key the answers of `document`'s objects; null when any list it could read can still change,
 * as a document read from the library may (`withZoneScan`): its answers are read each time.
 */
function keyOfObjects(document: PdfDocument): KeyOf | null {
  const known = keysOfDocument.get(document)
  if (known !== undefined) return known
  const keyOf = makeKeyOf(document)
  keysOfDocument.set(document, keyOf)
  return keyOf
}

function makeKeyOf(document: PdfDocument): KeyOf | null {
  const { records } = document
  if (!Object.isFrozen(records.markups) || !Object.isFrozen(records.calibrations)) return null
  const setupParts: object[] = []
  for (const name of Object.keys(records).sort()) {
    if (PER_PAGE_LISTS.has(name)) continue
    const list = (records as unknown as Record<string, unknown>)[name]
    if (list === undefined) continue
    if (typeof list !== 'object' || list === null) {
      setupParts.push(atomOf(`${name}=${JSON.stringify(list)}`))
      continue
    }
    if (!Object.isFrozen(list)) return null
    setupParts.push(atomOf(name), list)
  }
  const setup = interned(setupParts)
  const calibrations = new Map<string, PdfCalibration[]>()
  for (const calibration of records.calibrations) {
    const list = calibrations.get(calibration.pageId)
    if (list) list.push(calibration)
    else calibrations.set(calibration.pageId, [calibration])
  }
  const pages = new Map<string, object>()
  const pageKey = (pageId: string) => {
    let key = pages.get(pageId)
    if (!key)
      pages.set(
        pageId,
        (key = interned([
          ...zonesOnPage(document, pageId),
          atomOf('calibrations'),
          ...(calibrations.get(pageId) ?? []),
        ])),
      )
    return key
  }
  // By a seam item's id, its records in list order, read once (few objects have one).
  let seamItems: Map<string, PdfMarkup[]> | null = null
  const seamKeys = new Map<string, object>()
  const seamKey = (itemId: string) => {
    let key = seamKeys.get(itemId)
    if (key) return key
    if (!seamItems) {
      seamItems = new Map()
      for (const markup of records.markups) {
        if (!markup.seamItemId) continue
        const list = seamItems.get(markup.seamItemId)
        if (list) list.push(markup)
        else seamItems.set(markup.seamItemId, [markup])
      }
    }
    const items = seamItems.get(itemId) ?? []
    key = interned(items.flatMap((item) => [item, pageKey(item.pageId)]))
    seamKeys.set(itemId, key)
    return key
  }
  const plainKeys = new Map<string, object>()
  return (markup) => {
    if (markup.seamItemId)
      return interned([setup, pageKey(markup.pageId), seamKey(markup.seamItemId)])
    let key = plainKeys.get(markup.pageId)
    if (!key) plainKeys.set(markup.pageId, (key = interned([setup, pageKey(markup.pageId)])))
    return key
  }
}

/** The answers kept of `markup` under `key`, emptied when they were of another key. */
function answersOf(markup: PdfMarkup, key: object): ObjectAnswers {
  let answers = objectAnswers.get(markup)
  if (answers?.key !== key) objectAnswers.set(markup, (answers = { key, names: new Map() }))
  return answers
}

/** `markupEdgeLengths`, kept with the object's other answers. */
function edgesOfObject(
  document: PdfDocument,
  keyOf: KeyOf | null,
  markup: PdfMarkup,
): PdfEdgeLengths | null {
  if (!keyOf) return markupEdgeLengths(document, markup)
  const answers = answersOf(markup, keyOf(markup))
  if (answers.edges === undefined) answers.edges = markupEdgeLengths(document, markup)
  return answers.edges
}

const edgeLengthsCache = new WeakMap<PdfDocument, PdfEdgeLengths[]>()

/** The edge lengths of every markup with taggable edges (memoized per document object). */
function documentEdgeLengths(document: PdfDocument): PdfEdgeLengths[] {
  let lengths = edgeLengthsCache.get(document)
  if (!lengths) {
    const keyOf = keyOfObjects(document)
    lengths = document.records.markups.flatMap((markup) => {
      if (!hasTaggableEdges(markup.kind)) return []
      const own = edgesOfObject(document, keyOf, markup)
      return own ? [own] : []
    })
    edgeLengthsCache.set(document, lengths)
  }
  return lengths
}

const fieldUseCache = new WeakMap<PdfDocument, Map<string, CategoryUse[]>>()

/** One takeoff object of a document, with its answers: fields ask 20 times, the walk is once. */
interface TakeoffObject {
  markup: PdfMarkup
  order: number
  answers: ObjectAnswers | null
}

const takeoffObjectsCache = new WeakMap<PdfDocument, TakeoffObject[]>()

/** The takeoff objects of `document` in list order, each with what is kept of it (no key: nothing). */
function takeoffObjectsOf(document: PdfDocument): TakeoffObject[] {
  let objects = takeoffObjectsCache.get(document)
  if (objects && Object.isFrozen(document.records.markups)) return objects
  const keyOf = keyOfObjects(document)
  objects = []
  for (const [order, markup] of document.records.markups.entries())
    if (isTakeoffMarkup(markup))
      objects.push({ markup, order, answers: keyOf && answersOf(markup, keyOf(markup)) })
  takeoffObjectsCache.set(document, objects)
  return objects
}

/** `objectFieldNames` of `object`, kept when `object` says what it reads. */
function namesOfTakeoffObject(
  document: PdfDocument,
  object: TakeoffObject,
  fieldId: string,
): readonly (string | null)[] {
  const { answers, markup } = object
  if (!answers) return objectFieldNames(document, markup, fieldId)
  let names = answers.names.get(fieldId)
  if (!names) answers.names.set(fieldId, (names = objectFieldNames(document, markup, fieldId)))
  return names
}

/**
 * How the takeoff of `document` uses the choices of field `fieldId` (memoized per document object,
 * each object's answer kept between edits, `ObjectAnswers`): the scan behind a store's field use
 * (`SheetQuery.fieldUse`, `file-query.ts`). Choices by `categoryKey`, in the order first met: the
 * objects' choices by the one order (F5), one per part (F6), then the edges' (F10) with their real
 * length, for a tags field on edges.
 */
export function fieldUseInDocument(document: PdfDocument, fieldId: string): CategoryUse[] {
  let byField = fieldUseCache.get(document)
  const cached = byField?.get(fieldId)
  if (cached) return cached
  const uses = new Map<
    string,
    { name: string | null; objects: CategoryUse['objects'][number][]; edgeLengthMm: number }
  >()
  type Use = NonNullable<ReturnType<typeof uses.get>>
  // By the name as written: `categoryKey` once per spelling, not per object.
  const spelled = new Map<string | null, Use>()
  const useOf = (name: string | null) => {
    const known = spelled.get(name)
    if (known) return known
    const key = name === null ? '' : `=${categoryKey(name)}`
    let use = uses.get(key)
    if (!use)
      uses.set(
        key,
        (use = { name: name === null ? null : name.trim(), objects: [], edgeLengthMm: 0 }),
      )
    spelled.set(name, use)
    return use
  }
  // An edges-only field gives objects nothing and asks them for nothing (U3): no (No value) row.
  const field = document.records.fields?.find((entry) => entry.id === fieldId)
  const objects = !field || fieldOnObjects(field)
  if (objects)
    for (const object of takeoffObjectsOf(document)) {
      const { markup, order } = object
      for (const name of namesOfTakeoffObject(document, object, fieldId))
        useOf(name).objects.push({ id: markup.id, pageId: markup.pageId, order })
    }
  // Edge lengths are kept for the fields edges hold (`edgeSetIds`: tags fields on edges).
  if (edgeSetIds(document).includes(fieldId))
    for (const lengths of documentEdgeLengths(document))
      for (const [name, mm] of Object.entries(lengths.bySet[fieldId]?.values ?? {}))
        useOf(name).edgeLengthMm += mm
  const out = [...uses.values()]
  if (!byField) fieldUseCache.set(document, (byField = new Map()))
  byField.set(fieldId, out)
  return out
}

/** Where a paced scan of a document has got to, per field (`warmFieldUseInDocument`). */
const warmCursors = new WeakMap<PdfDocument, Map<string, number>>()

/**
 * Works out the use of `fieldIds` in `document` for about `budgetMs`, object by object, so that a
 * cold scan can give the page back between slices (`SheetQuery.warmFieldUse`). True when
 * `fieldUseInDocument` of each answers without scanning anything. Called again, it goes on from
 * where it stopped; a newer revision is another document, so a caller just stops asking.
 */
export function warmFieldUseInDocument(
  document: PdfDocument,
  fieldIds: readonly string[],
  budgetMs: number,
): boolean {
  const deadline = performance.now() + budgetMs
  const keyOf = keyOfObjects(document)
  const { markups } = document.records
  let cursors = warmCursors.get(document)
  /** Walks `items` from where `name` stopped; false: time is up. */
  const walk = <T>(name: string, items: readonly T[], read: (item: T) => void): boolean => {
    for (let at = cursors?.get(name) ?? 0; at < items.length; at++) {
      read(items[at])
      worked = true
      if (performance.now() >= deadline) {
        if (!cursors) warmCursors.set(document, (cursors = new Map()))
        cursors.set(name, at + 1)
        return false
      }
    }
    return true
  }
  // At least one object per call, so that a scan always gets to its end.
  let worked = false
  for (const fieldId of fieldIds) {
    if (fieldUseCache.get(document)?.has(fieldId)) continue
    if (worked && performance.now() >= deadline) return false
    // Without a key nothing is kept between slices: such a field is one step.
    if (keyOf) {
      const field = document.records.fields?.find((entry) => entry.id === fieldId)
      if (
        (!field || fieldOnObjects(field)) &&
        !walk(fieldId, takeoffObjectsOf(document), (object) => {
          namesOfTakeoffObject(document, object, fieldId)
        })
      )
        return false
      if (
        edgeSetIds(document).includes(fieldId) &&
        !edgeLengthsCache.has(document) &&
        !walk('\n edges', markups, (markup) => {
          if (hasTaggableEdges(markup.kind)) edgesOfObject(document, keyOf, markup)
        })
      )
        return false
    }
    fieldUseInDocument(document, fieldId)
    worked = true
  }
  return true
}

/**
 * How the takeoff of `document` uses the values of category set `setId`: since categories are
 * choice fields (a set's field keeps its id), its field's use.
 */
export const categoryUseInDocument = (document: PdfDocument, setId: string): CategoryUse[] =>
  fieldUseInDocument(document, setId)

/** `categoryValueMarkupIds` over one document (the file store's category filter; tests). */
export const categoryValueMarkupIdsInDocument = (
  document: PdfDocument,
  setId: string,
  name: string | null,
  pageId: string | null,
): string[] =>
  (useNamed(fieldUseInDocument(document, setId), name)?.objects ?? [])
    .filter((object) => pageId === null || object.pageId === pageId)
    .map((object) => object.id)
