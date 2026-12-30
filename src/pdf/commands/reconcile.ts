/**
 * The PDF command funnel's follow-up step (PDF-4 brief, decision 3 and P4-f), run by `PdfHistory`
 * after every command on its candidate, before validation:
 *
 * - **Earlier page versions read-only** (`refuseSupersededEdits`): a command that adds, changes or
 *   deletes a markup on a superseded page is refused whole.
 * - **Imported markups edited** (`imported.editedSinceImport`, plan B3): an imported markup whose
 *   saved fields changed is marked, so Export writes our keys and appearance for it. Status, layer,
 *   group, comments and the lock are not edits of the annotation's drawing and leave it unmarked
 *   (Export writes those itself). Every untouched imported markup is compared with its saved
 *   self (a structural compare, no serialization), so no command needs to remember the rule.
 * - **Empty groups pruned** (`model/group.ts`): a group the command left without markups (deleted,
 *   ungrouped, moved to another group) or whose page is gone is removed. Groups that were already
 *   empty before the command are left as they were.
 * - **Conditions placed** (schema 11): a condition without a place (added by the Measurement types
 *   dialog, the Tool Chest, a paste) becomes the last child of its parent; a folder that is not in
 *   the document is dropped (a type pasted from another PDF), and a type of another kind saves no
 *   place.
 * - **Field references kept** (`keepFieldReferences`): a value or default of a field the project
 *   list does not have (deleted, or pasted from another PDF), or of the wrong kind for its field,
 *   is dropped, and so is an opt-out of a gone field; an edge holds only fields that apply to
 *   edges, a zone none the drawing reads (F8), and only a field with `several` holds several
 *   values. Values of a field that does not reach the object's family stay (U5). Built-in fields
 *   (measures, Repeat) are never dropped; a measure is never held. A count's item groups left empty
 *   or equal to another are merged (`countGeometry`).
 * - **Hole values carried** (`model/hole-fields.ts`): an area whose loops a command changed keeps
 *   each hole's values with the loop it came from; a new hole holds none.
 * - **Condition families** (`condition-family.ts`): every condition takes the values of its
 *   family's fields it does not override; a field the command changed on a condition becomes an
 *   override; a family's ramp shades its conditions by size and their measurements follow. A family
 *   left giving nothing is a plain folder again.
 * - **Markup types** (`reconcileMarkupTypes`): a typed markup's field the command changed becomes
 *   its own; every other field takes its type's value; a type that is gone leaves its markups
 *   untyped with their look. Runs first, so the edit marks and the read-only check below see the
 *   values in force.
 * - **Varying links followed** (`varying-links.ts`): a point value linked to a neighbouring object
 *   follows it; a deleted neighbour leaves its last value.
 * - **Adopted form fields edited** (`owned-form.ts`): an adopted field the command changed loses
 *   `fileRef.unchanged`, so Export writes it from records.
 */
import { fieldOnObjects, isFieldNames, isFieldRowsValue, type PdfFieldRow } from '../model/field'
import { fittedFieldRows } from '../model/rows-field'
import type { PdfDocument } from '../model/document'
import {
  isBuiltInFieldId,
  REPEAT_FIELD_ID,
  type PdfField,
  type PdfFieldDefaults,
  type PdfFieldValue,
  type PdfFieldValues,
  type PdfFieldPlaceValue,
  isFieldFormula,
} from '../model/field'
import {
  applyConditionFamilies,
  isFamilyFolder,
  keepHostReferences,
} from '../model/condition-family'
import { applyDrawFrom } from '../model/condition-inputs'
import { countGeometry, countPointValues } from '../model/count-geometry'
import { emptyGroupIds, groupAncestry } from '../model/group'
import { carryHoleFields } from '../model/hole-fields'
import { markEditedSinceImport } from '../model/imported'
import type { PdfMarkup } from '../model/markup'
import type { PdfCountItemGroup, PdfMeasureCountGeometry } from '../model/measurement'
import { markFormFieldEdits } from '../model/owned-form'
import { reconcileVaryingLinks } from './varying-links'
import {
  allPageIds,
  isReadOnlyDocument,
  READ_ONLY_SET_MESSAGE,
  SUPERSEDED_PAGE_MESSAGE,
  supersededPageIds,
} from '../model/page-versions'
import { isTakeoffKind } from '../model/takeoff'
import { nextTakeoffOrder } from '../model/takeoff-tree'
import { isMeasurementMarkup, materializeMeasurement } from './measurement-types'
import { reconcileMarkupTypes } from './markup-types'

/** Fields whose change is not an edit of the imported annotation's drawing. */
const NOT_EDITS = new Set<string>([
  'statusId',
  'layerId',
  'groupId',
  'comments',
  'locked',
  'modifiedAt',
  'imported',
])

/** Structural equality of saved (JSON) values; absent and `undefined` fields are equal. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) {
    const other = b as unknown[]
    return a.length === other.length && a.every((item, i) => sameValue(item, other[i]))
  }
  const x = a as Record<string, unknown>
  const y = b as Record<string, unknown>
  for (const key in x) if (!sameValue(x[key], y[key])) return false
  for (const key in y) if (!(key in x) && y[key] !== undefined) return false
  return true
}

/** Whether `next` differs from `before` in a field other than `NOT_EDITS`. */
export function isImportedEdit(before: PdfMarkup, next: PdfMarkup): boolean {
  const a = before as unknown as Record<string, unknown>
  const b = next as unknown as Record<string, unknown>
  for (const key in a) if (!NOT_EDITS.has(key) && !sameValue(a[key], b[key])) return true
  for (const key in b) if (!NOT_EDITS.has(key) && !(key in a) && b[key] !== undefined) return true
  return false
}

/** Marks the imported markups `candidate` edited relative to `base` (see the file's notes). */
export function markImportedEdits(base: PdfDocument, candidate: PdfDocument): void {
  let before: Map<string, PdfMarkup> | null = null
  const markups = candidate.records.markups
  for (let i = 0; i < markups.length; i++) {
    const markup = markups[i]
    if (!markup.imported || markup.imported.editedSinceImport) continue
    before ??= new Map(base.records.markups.map((item) => [item.id, item]))
    const old = before.get(markup.id)
    if (old && isImportedEdit(old, markup)) markups[i] = markEditedSinceImport(markup)
  }
}

/** Whether the command changed pages, groups or which markups are in which group (a quick test). */
function membershipChanged(base: PdfDocument, candidate: PdfDocument): boolean {
  if (base.pages.length !== candidate.pages.length) return true
  for (let i = 0; i < base.pages.length; i++)
    if (base.pages[i].id !== candidate.pages[i].id) return true
  const a = base.records
  const b = candidate.records
  if (a.groups.length !== b.groups.length || a.markups.length !== b.markups.length) return true
  for (let i = 0; i < a.groups.length; i++)
    if (
      a.groups[i].id !== b.groups[i].id ||
      a.groups[i].parentGroupId !== b.groups[i].parentGroupId
    )
      return true
  for (let i = 0; i < a.markups.length; i++)
    if (a.markups[i].id !== b.markups[i].id || a.markups[i].groupId !== b.markups[i].groupId)
      return true
  return false
}

/** Removes the groups the command emptied or whose page it deleted (see the file's notes). */
export function pruneEmptiedGroups(base: PdfDocument, candidate: PdfDocument): void {
  const groups = candidate.records.groups
  if (!groups.length || !membershipChanged(base, candidate)) return
  const pages = allPageIds(candidate)
  const emptyBefore = emptyGroupIds(base.records)
  const emptyNow = emptyGroupIds(candidate.records)
  const removed = groups.filter(
    (group) => !pages.has(group.pageId) || (emptyNow.has(group.id) && !emptyBefore.has(group.id)),
  )
  if (!removed.length) return
  const gone = new Set(removed.map((group) => group.id))
  // Groups nested in a removed one go with it (they are empty too: a member would keep it).
  candidate.records.groups = groups.filter(
    (group) => !groupAncestry(groups, group.id).some((id) => gone.has(id)),
  )
}

/** Gives conditions without a place one and drops places that cannot be (see the file's notes). */
export function placeConditions(candidate: PdfDocument): void {
  const records = candidate.records
  if (!records.takeoffFolders) return
  const folders = new Set(records.takeoffFolders.map((folder) => folder.id))
  for (const type of records.measurementTypes) {
    if (!isTakeoffKind(type.kind)) {
      delete type.folderId
      delete type.order
      delete type.hiddenQuantities
      continue
    }
    if (type.folderId !== undefined && !folders.has(type.folderId)) delete type.folderId
  }
  for (const type of records.measurementTypes)
    if (isTakeoffKind(type.kind) && type.order === undefined)
      type.order = nextTakeoffOrder(records, type.folderId ?? null)
}

/**
 * Fields a document-wide edit may change on a markup of an earlier version: deleting a markup
 * layer moves its markups to the default layer, and deleting or retyping a custom column removes
 * or converts its values, wherever they are.
 */
const VERSION_REASSIGNABLE = new Set<string>([
  'layerId',
  'customValues',
  'modifiedAt',
  // A category value renamed or deleted, a set deleted, wherever its objects are.
  'categories',
  // A field deleted, a choice renamed or a kind changed, wherever it is held: an object's values by
  // hand, a zone's.
  'fields',
  'zoneFields',
])
/** And on a measurement whose type the command edited: the subject and style the type gives. */
const VERSION_TYPE_CACHE = new Set<string>([...VERSION_REASSIGNABLE, 'subject', 'style'])
/**
 * A markup type's edit or deletion writes its followers' values in force, some on the geometry
 * (line ends, arc size, leader end), and a deleted type leaves them untyped.
 */
const VERSION_MARKUP_TYPE_CACHE = new Set<string>([
  ...VERSION_TYPE_CACHE,
  'geometry',
  'markupTypeId',
  'ownStyle',
])

/**
 * What each item of a count holds besides categories and field values, in place of its groups: a
 * value renamed or deleted reaches a group's categories or fields, and may leave it empty or equal to
 * another (`countGeometry`).
 */
function itemsBesideCategories(g: Record<string, unknown>): (object | null)[] {
  const groups = (g.itemGroups ?? []) as PdfCountItemGroup[]
  const ids = (g.itemGroupIds ?? []) as string[]
  return ids.map((id) => {
    const group = groups.find((entry) => entry.id === id)
    if (!group) return null
    const { id: _id, fields: _fields, ...rest } = group
    return Object.keys(rest).length ? rest : null
  })
}

/**
 * A geometry without its edges' tags (ET5) and values (F10), and its item groups' categories and
 * values (F17), for comparing what else changed.
 */
function withoutTags(geometry: unknown): unknown {
  if (typeof geometry !== 'object' || geometry === null) return geometry
  const strip = (chain: unknown) =>
    Array.isArray(chain)
      ? chain.map((vertex) => {
          if (typeof vertex !== 'object' || vertex === null) return vertex
          const {
            edgeTags: _,
            fields: _fields,
            segment: _segment,
            ...rest
          } = vertex as Record<string, unknown>
          return rest
        })
      : chain
  const { itemGroupIds, itemGroups, ...g } = geometry as Record<string, unknown>
  const items = itemsBesideCategories({ itemGroupIds, itemGroups })
  return {
    ...g,
    ...(Array.isArray(g.points) ? { points: strip(g.points) } : {}),
    ...(Array.isArray(g.loops) ? { loops: g.loops.map(strip) } : {}),
    ...(items.some(Boolean) ? { items } : {}),
  }
}

/**
 * Refuses a command that adds, changes or deletes a markup on an earlier page version (read-only,
 * `page-versions.ts`), in one place for every markup command. Document-wide edits that reach every
 * markup stay possible: of layers and custom columns (`VERSION_REASSIGNABLE`), and of a measurement
 * type, whose subject and style are written on its measurements (`VERSION_TYPE_CACHE`). A version
 * that the command removed with its sheet (Delete pages) takes its markups along.
 *
 * A document marked read-only whole (`markReadOnlyDocument`: a project view of the set as issued)
 * refuses any change of its records, pages, statuses, layers or palettes (`READ_ONLY_SET_MESSAGE`).
 */
export function refuseSupersededEdits(base: PdfDocument, candidate: PdfDocument): void {
  if (isReadOnlyDocument(base)) {
    if (
      !sameValue(base.records, candidate.records) ||
      !sameValue(base.pages, candidate.pages) ||
      !sameValue(base.pageVersions, candidate.pageVersions) ||
      !sameValue(base.markupStatuses, candidate.markupStatuses) ||
      !sameValue(base.layers, candidate.layers) ||
      !sameValue(base.colorPalettes, candidate.colorPalettes)
    )
      throw new Error(READ_ONLY_SET_MESSAGE)
    return
  }
  if (!base.pageVersions?.length) return
  const versions = supersededPageIds(base)
  const kept = supersededPageIds(candidate)
  const before = new Map<string, PdfMarkup>()
  for (const markup of base.records.markups)
    if (versions.has(markup.pageId) && kept.has(markup.pageId)) before.set(markup.id, markup)
  let types: Map<string, unknown> | null = null
  const typeEdited = (id: string) => {
    types ??= new Map(base.records.measurementTypes.map((type) => [type.id, type]))
    const now = candidate.records.measurementTypes.find((type) => type.id === id)
    return !now || !sameValue(types.get(id), now)
  }
  let markupTypes: Map<string, unknown> | null = null
  const markupTypeEdited = (id: string) => {
    markupTypes ??= new Map((base.records.markupTypes ?? []).map((type) => [type.id, type]))
    const now = candidate.records.markupTypes?.find((type) => type.id === id)
    return !now || !sameValue(markupTypes.get(id), now)
  }
  let found = 0
  for (const markup of candidate.records.markups) {
    if (!versions.has(markup.pageId) && !before.has(markup.id)) continue
    const old = before.get(markup.id)
    if (!old || old.pageId !== markup.pageId) throw new Error(SUPERSEDED_PAGE_MESSAGE)
    found++
    if (old === markup) continue
    const a = old as unknown as Record<string, unknown>
    const b = markup as unknown as Record<string, unknown>
    const allowed =
      typeof a.typeId === 'string' && a.typeId === b.typeId && typeEdited(a.typeId)
        ? VERSION_TYPE_CACHE
        : typeof a.markupTypeId === 'string' && markupTypeEdited(a.markupTypeId)
          ? VERSION_MARKUP_TYPE_CACHE
          : VERSION_REASSIGNABLE
    for (const key of new Set([...Object.keys(a), ...Object.keys(b)]))
      if (
        !allowed.has(key) &&
        !sameValue(a[key], b[key]) &&
        // A value renamed or deleted, a set deleted, reaches the edges' tags too (ET1).
        !(key === 'geometry' && sameValue(withoutTags(a[key]), withoutTags(b[key])))
      )
        throw new Error(SUPERSEDED_PAGE_MESSAGE)
  }
  if (found !== before.size) throw new Error(SUPERSEDED_PAGE_MESSAGE)
}

/**
 * WE23: a family is a folder that places a condition on a tab, so one that gives nothing yet stays
 * a family (its conditions are not Unsorted). Only a family record that makes no family
 * (`isFamilyFolder`: Drawn as alone, a template's group) is taken off, before its conditions take
 * its values; one a command left with no value at all is saved as `{ fieldDefaults: {} }`, since
 * the validator refuses an empty family (the `WE-5` contract). Its field references are
 * `keepFieldReferences`'s.
 */
export function keepFamilyReferences(candidate: PdfDocument): void {
  for (const folder of candidate.records.takeoffFolders ?? []) {
    const family = folder.family
    if (!family) continue
    if (!isFamilyFolder(folder)) delete folder.family
    else if (!Object.values(family).some((value) => value !== undefined))
      folder.family = { fieldDefaults: {} }
  }
}

/** The family step: conditions take their families' values; restyled ones' objects follow. */
export function reconcileConditionFamilies(base: PdfDocument, candidate: PdfDocument): void {
  const restyled = new Set(applyConditionFamilies(base, candidate).map((type) => type.id))
  // WB57: the drawing reads the inputs a condition names, its family's choice included.
  for (const type of candidate.records.measurementTypes) applyDrawFrom(candidate.records, type)
  if (!restyled.size) return
  for (const markup of candidate.records.markups)
    if (isMeasurementMarkup(markup) && restyled.has(markup.typeId))
      materializeMeasurement(candidate, markup)
}

/**
 * Takes the folders `candidate` deleted off the fields' and choices' Used by (TK28, U1, U2). Only
 * those: a member PDF holds ids of the project's folders it does not show, which say nothing here.
 * A field's last family keeps its id: an empty list means every family, and a field limited to
 * Walls must not reach every family because Walls went. It applies to no family until a person
 * changes the list.
 */
export function keepUsedByFolders(base: PdfDocument, candidate: PdfDocument): void {
  const folders = candidate.records.takeoffFolders
  if (folders === base.records.takeoffFolders) return
  const left = new Set(folders.map((folder) => folder.id))
  const gone = new Set(
    base.records.takeoffFolders.flatMap((folder) => (left.has(folder.id) ? [] : [folder.id])),
  )
  if (!gone.size) return
  const kept = <T extends { usedBy?: string[] }>(held: T) => {
    if (!held.usedBy?.some((id) => gone.has(id))) return
    const left = held.usedBy.filter((id) => !gone.has(id))
    if (left.length) held.usedBy = left
  }
  for (const field of candidate.records.fields ?? []) {
    kept(field)
    for (const choice of field.choices ?? []) kept(choice)
  }
}

/** `PdfHistory`'s reconcile step. */
export function reconcilePdfDocument(base: PdfDocument, candidate: PdfDocument): void {
  reconcileMarkupTypes(base, candidate)
  keepUsedByFolders(base, candidate)
  refuseSupersededEdits(base, candidate)
  markImportedEdits(base, candidate)
  markFormFieldEdits(base, candidate)
  pruneEmptiedGroups(base, candidate)
  placeConditions(candidate)
  keepFamilyReferences(candidate)
  keepHostReferences(candidate)
  reconcileConditionFamilies(base, candidate)
  keepFieldReferences(candidate)
  carryHoleFields(base, candidate)
  reconcileVaryingLinks(candidate)
}

/** Whether `value` is one field `field` can hold (F1, F11): its kind, several only with `several`. */
export function fieldHolds(
  field: Pick<PdfField, 'kind' | 'several'>,
  value: PdfFieldValue,
): boolean {
  switch (field.kind) {
    case 'choice':
      return typeof value === 'string' || (!!field.several && isFieldNames(value))
    case 'number':
    case 'length':
      return typeof value === 'number' && Number.isFinite(value)
    case 'boolean':
      return typeof value === 'boolean'
    case 'rows':
      return isFieldRowsValue(value)
  }
}

/**
 * `values` without the entries `keep` refuses, or the same object when it keeps all; undefined when
 * nothing is left.
 */
function keptValues<T>(
  values: Readonly<Record<string, T>> | undefined,
  keep: (fieldId: string, value: T) => boolean,
): Record<string, T> | undefined {
  if (!values) return values
  const entries = Object.entries(values)
  const left = entries.filter(([fieldId, value]) => keep(fieldId, value))
  if (left.length === entries.length) return values as Record<string, T>
  return left.length ? Object.fromEntries(left) : undefined
}

/** `holder` with `key` set to `next`, or without it when undefined; `holder` itself when unchanged. */
function withHeld<T extends object, K extends keyof T>(
  holder: T,
  key: K,
  next: T[K] | undefined,
): T {
  if (holder[key] === next) return holder
  const out = { ...holder }
  if (next === undefined) delete out[key]
  else out[key] = next
  return out
}

/**
 * Takeoff-fields.md F2, F5, F8, F10, F11: drops values, defaults, opt-outs and Lines by entries of
 * fields the project list (`records.fields`) does not have, and values of the wrong kind; an edge
 * keeps only fields that apply to edges, an object and its items only fields that apply to objects,
 * a zone no field the drawing reads. Repeat is held like a number; a measure is never held (F3). A
 * count's item groups are normalized after (`countGeometry`: one left empty or equal to another
 * goes). New objects replace changed ones; nothing is edited in place.
 */
export function keepFieldReferences(candidate: PdfDocument): void {
  const records = candidate.records
  const byId = new Map((records.fields ?? []).map((field) => [field.id, field]))
  type Held = Pick<PdfField, 'kind' | 'several' | 'appliesTo' | 'drawingReads'>
  // Repeat is held like a number (F18); a measure never (F3).
  const fieldOfId = (fieldId: string): Held | undefined =>
    fieldId === REPEAT_FIELD_ID
      ? { kind: 'number' }
      : isBuiltInFieldId(fieldId)
        ? undefined
        : byId.get(fieldId)
  const onObjects = (fieldId: string, value: PdfFieldValue) => {
    const field = fieldOfId(fieldId)
    return !!field && fieldOnObjects(field) && fieldHolds(field, value)
  }
  const onEdges = (fieldId: string, value: PdfFieldValue) => {
    const field = fieldOfId(fieldId)
    return (
      !!field &&
      (field.appliesTo === 'edges' || field.appliesTo === 'both') &&
      fieldHolds(field, value)
    )
  }
  // HF6, HF7: only a hole holds a holes field's value, and it holds nothing else.
  const onHoles = (fieldId: string, value: PdfFieldValue) => {
    const field = fieldOfId(fieldId)
    return !!field && field.appliesTo === 'holes' && fieldHolds(field, value)
  }
  const onZones = (fieldId: string, value: PdfFieldPlaceValue) => {
    // F24: a zone's formula holds for any field a zone can set.
    const field = fieldOfId(fieldId)
    if (isFieldFormula(value)) return !!field && !field.drawingReads
    return onObjects(fieldId, value) && !field!.drawingReads && field!.kind !== 'rows'
  }
  // OP14: a count's item holds no rows.
  const onItems = (fieldId: string, value: PdfFieldValue) =>
    onObjects(fieldId, value) && fieldOfId(fieldId)?.kind !== 'rows'
  // A pasted table holds values of the variables its field has here.
  const withRowsFitted = <T extends { fields?: PdfFieldValues }>(holder: T): T => {
    const rowsIds = Object.keys(holder.fields ?? {}).filter((id) => byId.get(id)?.kind === 'rows')
    if (!rowsIds.length) return holder
    const fields = { ...holder.fields }
    for (const id of rowsIds)
      fields[id] = fittedFieldRows(byId.get(id)?.variables ?? [], fields[id] as PdfFieldRow[])
    return JSON.stringify(fields) === JSON.stringify(holder.fields) ? holder : { ...holder, fields }
  }
  const defaultHolds = (fieldId: string, value: PdfFieldDefaults[string]) => {
    const field = fieldOfId(fieldId)
    return !!field && (value.kind === 'formula' || fieldHolds(field, value.value))
  }
  const optOut = (ids: string[] | undefined) => {
    const left = ids?.filter((fieldId) => !!fieldOfId(fieldId))
    return left?.length === ids?.length ? ids : left?.length ? left : undefined
  }
  // F19: the bar's fields; an emptied list stays, since empty means none in the bar.
  const bar = (holder: { barFields?: string[] }) => {
    const ids = holder.barFields
    if (ids && !ids.every((fieldId) => !!fieldOfId(fieldId)))
      holder.barFields = ids.filter((fieldId) => !!fieldOfId(fieldId))
  }
  for (const type of records.measurementTypes) {
    const defaults = keptValues(type.fieldDefaults, defaultHolds)
    if (defaults !== type.fieldDefaults) {
      if (defaults) type.fieldDefaults = defaults
      else delete type.fieldDefaults
    }
    bar(type)
    const opted = optOut(type.fieldZoneOptOut)
    if (opted !== type.fieldZoneOptOut) {
      if (opted) type.fieldZoneOptOut = opted
      else delete type.fieldZoneOptOut
    }
  }
  for (const folder of records.takeoffFolders ?? []) {
    const family = folder.family
    if (!family) continue
    const defaults = keptValues(family.fieldDefaults, defaultHolds)
    if (defaults !== family.fieldDefaults) {
      if (defaults) family.fieldDefaults = defaults
      else delete family.fieldDefaults
    }
    bar(family)
    const opted = optOut(family.fieldZoneOptOut)
    if (opted !== family.fieldZoneOptOut) {
      if (opted) family.fieldZoneOptOut = opted
      else delete family.fieldZoneOptOut
    }
  }
  records.markups.forEach((markup, index) => {
    let next: PdfMarkup = markup
    if (next.kind === 'zone') {
      next = withHeld(next, 'zoneFields', keptValues(next.zoneFields, onZones))
    } else if ('fields' in next) {
      next = withRowsFitted(withHeld(next, 'fields', keptValues(next.fields, onObjects)))
    }
    if (next.kind === 'measure-count' && next.geometry.itemGroups) {
      const itemGroups = next.geometry.itemGroups.map((group) =>
        withHeld(group, 'fields', keptValues(group.fields, onItems)),
      )
      // A group left empty or equal to another goes (`countGeometry`, CI7).
      const geometry = countGeometry(next.geometry.points, {
        ...countPointValues(next.geometry),
        itemGroups,
      })
      const held = ({ itemGroupIds, itemGroups: groups }: PdfMeasureCountGeometry) =>
        JSON.stringify([itemGroupIds, groups])
      if (held(geometry) !== held(next.geometry)) next = { ...next, geometry }
    }
    next = keptEdgeFields(next, onEdges)
    next = keptHoleFields(next, onHoles)
    if (next !== markup) records.markups[index] = next
  })
  keepListFieldColumns(candidate)
}

/** `markup` with only the hole values `holds` keeps, a seam notch's too (HF6); itself when all stay. */
function keptHoleFields(
  markup: PdfMarkup,
  holds: (fieldId: string, value: PdfFieldValue) => boolean,
): PdfMarkup {
  if (markup.kind !== 'measure-area') return markup
  const { holeFields, loops } = markup.geometry
  const entries = holeFields?.map((entry) => (entry ? (keptValues(entry, holds) ?? null) : null))
  const nextLoops = loops.map((loop) => {
    const vertices = loop.map((vertex) => {
      const own = vertex.seamHole?.fields
      if (!own) return vertex
      const kept = keptValues(own, holds)
      if (kept === own) return vertex
      const { fields: _, ...seamHole } = vertex.seamHole!
      return { ...vertex, seamHole: kept ? { ...seamHole, fields: kept } : seamHole }
    })
    return vertices.some((vertex, at) => vertex !== loop[at]) ? vertices : loop
  })
  const sameEntries = entries?.every((entry, at) => entry === (holeFields![at] ?? null)) ?? true
  if (sameEntries && nextLoops.every((loop, at) => loop === loops[at])) return markup
  return {
    ...markup,
    geometry: {
      ...markup.geometry,
      loops: nextLoops,
      ...(entries ? { holeFields: entries } : {}),
    },
  }
}

/**
 * The Markups List after a field is deleted: its column, a sort by it and its filter entries go.
 */
function keepListFieldColumns(candidate: PdfDocument): void {
  const records = candidate.records
  const known = new Set((records.fields ?? []).map((field) => field.id))
  // A field's column key is `zone:<fieldId>` (`fieldColumnKey`, `list/columns.ts`).
  const gone = (key: string) => key.startsWith('zone:') && !known.has(key.slice('zone:'.length))
  const list = records.markupsList
  if (list.columns.some((column) => gone(column.id))) {
    const columns = list.columns.filter((column) => !gone(column.id))
    // At least one column stays shown.
    if (columns.length) list.columns = columns
  }
  if (list.sort && gone(list.sort.columnId)) list.sort = null
  const zones = list.filter.zones
  if (zones?.some((zone) => !known.has(zone.fieldId))) {
    const kept = zones.filter((zone) => known.has(zone.fieldId))
    if (kept.length) list.filter.zones = kept
    else delete list.filter.zones
  }
}

/** `markup` with each edge's values (`PdfMeasureVertex.fields`, F10) kept by `keep`. */
function keptEdgeFields(
  markup: PdfMarkup,
  keep: (fieldId: string, value: PdfFieldValue) => boolean,
): PdfMarkup {
  if (!('geometry' in markup) || !markup.geometry || typeof markup.geometry !== 'object')
    return markup
  const geometry = markup.geometry as {
    points?: { fields?: PdfFieldValues }[]
    loops?: { fields?: PdfFieldValues }[][]
  }
  const chain = <V extends { fields?: PdfFieldValues }>(vertices: V[]) => {
    const out = vertices.map((vertex) =>
      withHeld(vertex, 'fields', keptValues(vertex.fields, keep)),
    )
    return out.some((vertex, i) => vertex !== vertices[i]) ? out : vertices
  }
  const points = Array.isArray(geometry.points) ? chain(geometry.points) : geometry.points
  const loops = Array.isArray(geometry.loops)
    ? (() => {
        const out = geometry.loops.map(chain)
        return out.some((loop, i) => loop !== geometry.loops![i]) ? out : geometry.loops
      })()
    : geometry.loops
  if (points === geometry.points && loops === geometry.loops) return markup
  return {
    ...markup,
    geometry: {
      ...geometry,
      ...(points ? { points } : {}),
      ...(loops ? { loops } : {}),
    },
  } as PdfMarkup
}
