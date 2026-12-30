/**
 * The project's field list as pickers read it (stream H): which fields and which choices apply in a
 * context. Used by is stored on the field (`PdfField.usedBy`) and on a choice
 * (`PdfFieldChoice.usedBy`); empty means every family. The contexts that narrow are the family, the
 * drawing kind, and objects against edges (U3); sheet, view and "under a zone" do not. What does
 * not apply is hidden, with no way in from the picker (U4). Values already held are kept and do not
 * count (U5): nothing here changes a value, `fieldReachesMarkup` only says whether one counts.
 *
 * The rules, as the pickers read them:
 *
 * - **Used by** (U1, TK28 as it was for sets): a field reaches a family on its list and every family
 *   under it. A condition in no family that gives anything (Unsorted, a plain folder) sees every
 *   field (WB49), so a family not priced yet holds its place. A selection of several families sees
 *   the fields that reach every one of them.
 * - **A choice's Used by** (U2) narrows the same way within the families the field reaches.
 * - **The drawing kind** (U3): the measures a kind has (no `[Area]` on a count or a Linear, no W × L
 *   on a line). A field whose formula default reads the part's or the object's Area is area-only,
 *   and a field the drawing reads (F8) is offered to the kinds whose conditions read it (`drawFrom`:
 *   band on Linears, W × L on counts, Slope on areas); one no condition reads yet is not narrowed.
 * - **Objects against edges** (`appliesTo`): object pickers list fields for objects, edge pickers
 *   fields for edges.
 * - **A Linear's edges** also list the object fields a segment can hold (`segmentFieldRefusal`,
 *   which leaves out Waste, what the drawing reads and read-only fields), and Repeat with
 *   `context.measures`. A tags field stays an edge's. Area and Perimeter edges do not.
 * - **A zone** lists every field that applies to objects but those the drawing reads (F8, F12),
 *   whatever its families: zones are not narrowed by Used by (U3), and the value a zone gives an
 *   object its field does not reach gives it nothing (U2, U5).
 *
 * The built-in fields, as the contract says, only with `context.measures`: Repeat (F18) first, on
 * objects and zones, and after the project's fields the measures of the kinds (F3), read-only and
 * never on a zone. Without it a picker lists the project's fields alone, and one that sets Repeat
 * (the Inspector, a zone, a condition's defaults) adds `REPEAT_FIELD` itself.
 */
import { rowsTotalDefinition, rowsTotalOfFieldId } from '../model/rows-field'
import {
  COUNTS_AS_FIELD_ID,
  isOffsetField,
  isPlacementField,
  OFFSET_FIELD_ID,
  PLACEMENT_FIELD_ID,
  SIDE_SLOPE_FIELD_ID,
} from '../../project-records/fixed-fields'
import {
  countsAsFieldOf,
  offsetFieldOf,
  placementFieldOf,
  sideSlopeFieldOf,
} from '../model/condition-inputs'
import type { PdfDocument, PdfDocumentRecords } from '../model/document'
import {
  HOLE_MEASURE_KINDS,
  HOLE_MEASURE_QUANTITIES,
  type HoleMeasureKind,
  holeMeasureName,
  untaggedHoleMeasureName,
} from '../../project-records/hole-measures'
import {
  edgeLengthFieldId,
  holeMeasureFieldId,
  holeMeasureOfFieldId,
  isHoleField,
  untaggedHoleMeasureFieldId,
  sideAreaTagFieldId,
  varyingRangeOfFieldId,
  isMeasureFieldId,
  MEASURE_FIELD_IDS,
  MEASURE_KEYS_OF_KIND,
  measureFieldDefinition,
  MEASURE_FIELD_NAMES,
  MEASURE_FIELD_PREFIX,
  type PdfField,
  type PdfFieldChoice,
  type PdfFieldContext,
  type PdfMeasureFieldKey,
  REPEAT_FIELD,
  REPEAT_FIELD_ID,
} from '../model/field'
import { listedFieldOf } from '../model/field'
import { listedTypeOf, type PdfMeasurementType } from '../model/measurement-type'
import type { PdfMarkup } from '../model/markup'
import { isTakeoffKind, type PdfTakeoffFolder, type PdfTakeoffKind } from '../model/takeoff'
import { folderChain, isUsedByFamily } from '../model/condition-family'
import { segmentFieldRefusal } from '../model/linear-segments'

type Records = Pick<PdfDocumentRecords, 'measurementTypes' | 'takeoffFolders'> &
  Partial<Pick<PdfDocumentRecords, 'fields'>>

/** The project's fields in their order (`PdfField.order`, then name), built-ins never among them. */
export function projectFieldsOf(document: { records: Pick<Records, 'fields'> }): PdfField[] {
  return [...(document.records.fields ?? [])].sort(
    (a, b) => a.order - b.order || a.name.localeCompare(b.name),
  )
}

/** A name as fields are matched by it (trimmed, case-insensitive), as `categoryKey`. */
export const fieldNameKey = (name: string): string => name.trim().toLowerCase()

/** A field's or a choice's Used by as saved, empty when absent. */
const listOf = (usedBy: readonly string[] | undefined): readonly string[] => usedBy ?? []

/**
 * Whether Used by `usedBy` reaches a condition in folder `folderId` (U1, U2): no list, a family at
 * or above the folder on the list, or no family above it that gives anything (WB49: Unsorted and
 * plain folders see every field). As `setUsedInFolder` was for sets.
 */
export function usedByReachesFolder(
  usedBy: readonly string[] | undefined,
  folders: readonly PdfTakeoffFolder[],
  folderId: string | null | undefined,
): boolean {
  const list = listOf(usedBy)
  if (!list.length) return true
  const chain = folderChain(folders, folderId)
  return chain.some((folder) => list.includes(folder.id)) || !chain.some(isUsedByFamily)
}

/** Whether `usedBy` reaches every family of `familyIds` (none: it does). */
const reachesAll = (
  usedBy: readonly string[] | undefined,
  folders: readonly PdfTakeoffFolder[],
  familyIds: readonly string[],
) => familyIds.every((id) => usedByReachesFolder(usedBy, folders, id))

// ── The drawing kind (U3) ────────────────────────────────────────────────────────────────────

/** What the Fields dialog's sidebar filter holds: nothing, a setup, or a family's folder id. */
export type FieldListFilter = 'all' | 'calculated' | 'book' | 'own' | `family:${string}`

/** Whether the sidebar's search `query` finds `field`: by its name or one of its choices' names. */
const fieldMatchesQuery = (
  field: Pick<PdfField, 'name' | 'choices' | 'variables'>,
  query: string,
) =>
  [
    field.name,
    ...(field.choices ?? []).map((choice) => choice.name),
    ...(field.variables ?? []).map((variable) => variable.name),
  ].some((name) => fieldNameKey(name).includes(query))

/**
 * The fields the Fields dialog's sidebar lists, in `fields`' order: found by `query` and kept by
 * `filter`. A family keeps what its conditions get (`usedByReachesFolder`), so a field of every
 * family is among them; a family's hidden columns (F20) still get theirs.
 */
export function fieldsInList(
  fields: readonly PdfField[],
  folders: readonly PdfTakeoffFolder[],
  query: string,
  filter: FieldListFilter,
): PdfField[] {
  const key = fieldNameKey(query)
  const familyId = filter.startsWith('family:') ? filter.slice('family:'.length) : null
  return fields.filter((field) => {
    if (key && !fieldMatchesQuery(field, key)) return false
    if (familyId !== null) return usedByReachesFolder(field.usedBy, folders, familyId)
    if (filter === 'calculated') return field.default?.kind === 'formula'
    if (filter === 'book') return !!field.templateLink
    if (filter === 'own') return !field.templateLink
    return true
  })
}

/** The kinds whose objects have edges, so edge-length measures by tag (F10). */
const EDGE_KINDS: readonly PdfTakeoffKind[] = [
  'measure-area',
  'measure-perimeter',
  'measure-polylength',
]

const MEASURE_KEYS = Object.keys(MEASURE_FIELD_IDS) as PdfMeasureFieldKey[]

/** The takeoff kinds of `kinds` (others, a zone's, narrow nothing). */
const takeoffKindsOf = (kinds: readonly string[]): PdfTakeoffKind[] =>
  [...new Set(kinds)].filter(isTakeoffKind)

/** The measures every kind of `kinds` has, in the fixed order; no kinds: all of them. */
export function measureKeysOfKinds(kinds: readonly string[]): PdfMeasureFieldKey[] {
  const takeoff = takeoffKindsOf(kinds)
  return MEASURE_KEYS.filter((key) =>
    takeoff.every((kind) => MEASURE_KEYS_OF_KIND[kind].includes(key)),
  )
}

/** The names a formula reads (`[Area]`, `[Object Area]`), folded. */
const formulaNames = (text: string): string[] =>
  [...text.matchAll(/\[([^\]]+)\]/g)].map((match) => fieldNameKey(match[1]))

const AREA_NAMES = new Set([
  fieldNameKey(MEASURE_FIELD_NAMES.area),
  fieldNameKey(MEASURE_FIELD_NAMES.objectArea),
])

/** Whether `field` is area-only: its formula default reads the part's or the object's Area (U3). */
export const fieldIsAreaOnly = (field: Pick<PdfField, 'default'>): boolean =>
  field.default?.kind === 'formula' &&
  formulaNames(field.default.text).some((name) => AREA_NAMES.has(name))

/** The kinds whose conditions read each `drawFrom` key (F8, WB57). */
const DRAW_FROM_KINDS: Readonly<Record<string, readonly PdfTakeoffKind[]>> = {
  band: ['measure-polylength'],
  countWidth: ['measure-count'],
  countLength: ['measure-count'],
  slope: ['measure-area'],
}

/**
 * The kinds the drawing reads field `fieldId` for (F8): each `drawFrom` naming it, on a condition
 * or a family. Empty: no condition reads it yet.
 */
export function drawingReadKinds(
  records: Pick<Records, 'measurementTypes' | 'takeoffFolders'>,
  fieldId: string,
): PdfTakeoffKind[] {
  const out = new Set<PdfTakeoffKind>()
  const read = (drawFrom: PdfMeasurementType['drawFrom'] | undefined) => {
    for (const [key, id] of Object.entries(drawFrom ?? {}))
      if (id === fieldId) for (const kind of DRAW_FROM_KINDS[key] ?? []) out.add(kind)
  }
  for (const type of records.measurementTypes) read(type.drawFrom)
  for (const folder of records.takeoffFolders) read(folder.family?.drawFrom)
  return [...out]
}

/** Whether a project field is offered to every kind of `kinds` (U3). */
function fitsKinds(
  records: Pick<Records, 'measurementTypes' | 'takeoffFolders'>,
  field: PdfField,
  kinds: readonly PdfTakeoffKind[],
): boolean {
  if (!kinds.length) return true
  // VF3: a perimeter has no volume, so nothing for Counts as to say.
  if (field.id === COUNTS_AS_FIELD_ID && kinds.includes('measure-perimeter')) return false
  // The drawn loop is a flat bottom; nothing else has one.
  if (field.id === SIDE_SLOPE_FIELD_ID && !kinds.every((kind) => kind === 'measure-area'))
    return false
  if (fieldIsAreaOnly(field) && !kinds.every((kind) => MEASURE_KEYS_OF_KIND[kind].includes('area')))
    return false
  if (field.drawingReads) {
    const read = drawingReadKinds(records, field.id)
    if (read.length && !kinds.every((kind) => read.includes(kind))) return false
  }
  return true
}

/**
 * Whether a field applies to `target`'s side (objects, edges or holes); absent `appliesTo`:
 * objects. A holes field applies to holes alone, and holes take nothing else.
 */
export function fieldAppliesToTarget(
  field: Pick<PdfField, 'appliesTo'>,
  target: PdfFieldContext['target'],
): boolean {
  const appliesTo = field.appliesTo ?? 'objects'
  if (target === 'holes' || appliesTo === 'holes')
    return target === 'holes' && appliesTo === 'holes'
  return target === 'edges' ? appliesTo !== 'objects' : appliesTo !== 'edges'
}

/**
 * The holes fields of `markup`, an area's, that reach its family (U1), in list order: the
 * Inspector's rows, and the first is what a selected area's hole badges show. Empty for any other
 * kind, or a project with none.
 */
export function holeFieldsOf(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
): PdfField[] {
  if (markup.kind !== 'measure-area') return []
  return projectFieldsOf(document).filter(
    (field) => isHoleField(field) && fieldReachesMarkup(document, markup, field.id),
  )
}

/** The definition of a hole measure by value (HF10): named as the formulas read it. */
function holeMeasureField(
  kind: HoleMeasureKind,
  field: PdfField,
  choice: PdfFieldChoice,
): PdfField {
  return {
    id: holeMeasureFieldId(kind, field.id, choice.id),
    name: holeMeasureName(kind, field.name, choice.name),
    kind: 'number',
    order: 3_000_000 + field.order,
    quantity: HOLE_MEASURE_QUANTITIES[kind],
  }
}

/** The definition of the holes with no value (HF10). */
const untaggedHoleMeasureField = (kind: HoleMeasureKind): PdfField => ({
  id: untaggedHoleMeasureFieldId(kind),
  name: untaggedHoleMeasureName(kind),
  kind: 'number',
  order: 3_500_000,
  quantity: HOLE_MEASURE_QUANTITIES[kind],
})

// ── The contract ─────────────────────────────────────────────────────────────────────────────

/**
 * The fields a picker in `context` lists (U1, U3, U4): the project's fields in list order; with
 * `context.measures` also Repeat first (objects and zones) and, after them, the measures of the
 * kinds and the edge lengths by tag (F3, F10; Repeat on a Linear's edges too). For objects and edges: Used by against every family, the kinds,
 * and `appliesTo`. For a zone: every object field but those the drawing reads (F8, F12), Used by
 * and the kinds aside.
 */
export function fieldsInContext(
  document: Pick<PdfDocument, 'records'>,
  context: PdfFieldContext,
): PdfField[] {
  const records = document.records
  const folders = records.takeoffFolders
  const zone = context.target === 'zone'
  const kinds = zone ? [] : takeoffKindsOf(context.kinds)
  const familyIds = zone ? [] : context.familyIds
  // Every kind a Linear: the edges are its segments as well.
  const onSegments =
    context.target === 'edges' &&
    kinds.length > 0 &&
    kinds.every((kind) => kind === 'measure-polylength')
  const own = projectFieldsOf(document).filter(
    (field) =>
      (fieldAppliesToTarget(field, context.target) ||
        (onSegments && field.several !== 'tags' && !segmentFieldRefusal(field))) &&
      (zone
        ? !field.drawingReads &&
          // OP14: rows come from an object or a default, never a zone.
          field.kind !== 'rows' &&
          field.id !== COUNTS_AS_FIELD_ID &&
          field.id !== SIDE_SLOPE_FIELD_ID &&
          !isPlacementField(field)
        : reachesAll(field.usedBy, folders, familyIds) && fitsKinds(records, field, kinds)),
  )
  // VF16: Side slope always exists on an area, and joins the list when something first sets it.
  const holes = context.target === 'holes'
  if (
    !zone &&
    !holes &&
    kinds.length &&
    kinds.every((kind) => kind === 'measure-area') &&
    !records.fields?.some((field) => field.id === SIDE_SLOPE_FIELD_ID)
  )
    own.push(sideSlopeFieldOf(records.fields))
  // TP1, TP6: Placement and Offset always exist, on objects; a zone may set Offset and not Placement.
  // Each joins the list when something first sets it, and a book's copy stands for it.
  if (context.target !== 'edges' && !holes) {
    if (!zone && !records.fields?.some(isPlacementField)) own.push(placementFieldOf(records.fields))
    if (!records.fields?.some(isOffsetField)) own.push(offsetFieldOf(records.fields))
  }
  const out: PdfField[] = []
  if (context.measures && !holes && (context.target !== 'edges' || onSegments))
    out.push({ ...REPEAT_FIELD })
  out.push(...own)
  if (context.measures && !zone) {
    out.push(...measureKeysOfKinds(kinds).map(measureFieldDefinition))
    // F10: an edge length by each tag of a tags field on edges, where the kinds have edges.
    if (!holes && (!kinds.length || kinds.every((kind) => EDGE_KINDS.includes(kind))))
      for (const field of projectFieldsOf(document)) {
        if (field.kind !== 'choice' || field.several !== 'tags') continue
        if (!fieldAppliesToTarget(field, 'edges')) continue
        if (!reachesAll(field.usedBy, folders, familyIds)) continue
        for (const choice of field.choices ?? [])
          if (reachesAll(choice.usedBy, folders, familyIds))
            out.push(
              edgeLengthField(field, choice),
              // VF21: areas have a depth along their edges.
              ...(kinds.length && kinds.every((kind) => kind === 'measure-area')
                ? [sideAreaTagField(field, choice)]
                : []),
            )
      }
    // HF10: the holes by each value of a holes field, and those with none, on areas only. A hole's own
    // formula reads no total of these (HF9).
    if (!holes && (!kinds.length || kinds.every((kind) => kind === 'measure-area'))) {
      const held = projectFieldsOf(document).filter(
        (field) => isHoleField(field) && reachesAll(field.usedBy, folders, familyIds),
      )
      for (const kind of HOLE_MEASURE_KINDS) {
        for (const field of held)
          for (const choice of field.choices ?? [])
            if (reachesAll(choice.usedBy, folders, familyIds))
              out.push(holeMeasureField(kind, field, choice))
        if (held.length) out.push(untaggedHoleMeasureField(kind))
      }
    }
  }
  return out
}

/** `[Side area]` by tag's built-in definition (VF21): "Slab edge side area". */
function sideAreaTagField(field: PdfField, choice: PdfFieldChoice): PdfField {
  return {
    id: sideAreaTagFieldId(field.id, choice.id),
    name: `${choice.name} side area`,
    kind: 'number',
    order: 2_000_001 + field.order,
    quantity: 'area',
  }
}

/** An edge length by tag's built-in definition (F3, F10): "Slab edge length". */
function edgeLengthField(field: PdfField, choice: PdfFieldChoice): PdfField {
  return {
    id: edgeLengthFieldId(field.id, choice.id),
    name: `${choice.name} length`,
    kind: 'number',
    order: 2_000_000 + field.order,
    quantity: 'length',
  }
}

/**
 * The choices of `field` offered in `context` (U2): each choice whose own Used by reaches every
 * family of the context, in the field's order. A zone's picker offers every choice (U3).
 */
export function choicesInContext(
  document: Pick<PdfDocument, 'records'>,
  field: PdfField,
  context: PdfFieldContext,
): PdfFieldChoice[] {
  const choices = field.choices ?? []
  if (context.target === 'zone') return [...choices]
  const folders = document.records.takeoffFolders
  return choices.filter((choice) => reachesAll(choice.usedBy, folders, context.familyIds))
}

/** The folder of `markup`'s condition, undefined for a markup of no condition or no folder. */
function folderIdOf(records: Pick<Records, 'measurementTypes'>, markup: PdfMarkup) {
  if (!('typeId' in markup) || !markup.typeId) return undefined
  return listedTypeOf(records.measurementTypes, markup.typeId)?.folderId
}

/**
 * The context of a selection of markups (U3): the folders of their conditions (one in no folder
 * narrows nothing, WB49) and their takeoff kinds. A zone's target ignores both.
 */
export function fieldContextOf(
  document: Pick<PdfDocument, 'records'>,
  markups: readonly PdfMarkup[],
  target: PdfFieldContext['target'],
): PdfFieldContext {
  if (target === 'zone') return { familyIds: [], kinds: [], target }
  const familyIds = new Set<string>()
  const kinds = new Set<string>()
  for (const markup of markups) {
    if (!isTakeoffKind(markup.kind)) continue
    kinds.add(markup.kind)
    const folderId = folderIdOf(document.records, markup)
    if (folderId) familyIds.add(folderId)
  }
  return { familyIds: [...familyIds], kinds: [...kinds], target }
}

/**
 * Whether field `fieldId` reaches `markup`'s family (U1, U5; today's `setAppliesToMarkup`). A
 * built-in field always does; a field that is gone says nothing against it, nor does a markup of no
 * condition (a zone, a plain shape).
 */
export function fieldReachesMarkup(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  fieldId: string,
): boolean {
  const field = fieldOf(document, fieldId)
  if (!field || !field.usedBy?.length) return true
  return usedByReachesFolder(
    field.usedBy,
    document.records.takeoffFolders,
    folderIdOf(document.records, markup),
  )
}

/**
 * Whether choice `choice` of a field reaches `markup`'s family (U2): a zone's value that does not
 * apply to an object gives it nothing. A choice of no Used by reaches every family the field does.
 */
export function choiceReachesMarkup(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  choice: Pick<PdfFieldChoice, 'usedBy'>,
): boolean {
  return usedByReachesFolder(
    choice.usedBy,
    document.records.takeoffFolders,
    folderIdOf(document.records, markup),
  )
}

/**
 * The field `fieldId` of the project's list, or Repeat's or a measure's built-in definition (an edge
 * length by tag while its field and choice exist); undefined when gone.
 */
export function fieldOf(
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
): PdfField | undefined {
  if (fieldId === REPEAT_FIELD_ID) return { ...REPEAT_FIELD }
  if (fieldId === COUNTS_AS_FIELD_ID) return countsAsFieldOf(document.records.fields)
  if (fieldId === SIDE_SLOPE_FIELD_ID) return sideSlopeFieldOf(document.records.fields)
  if (fieldId === PLACEMENT_FIELD_ID) return placementFieldOf(document.records.fields)
  if (fieldId === OFFSET_FIELD_ID) return offsetFieldOf(document.records.fields)
  if (isMeasureFieldId(fieldId)) {
    const key = MEASURE_KEYS.find((entry) => MEASURE_FIELD_IDS[entry] === fieldId)
    if (key) return measureFieldDefinition(key)
    // OP12: `[Field · Variable]`.
    const rowsTotal = rowsTotalOfFieldId(fieldId)
    if (rowsTotal) {
      const rows = document.records.fields?.find((entry) => entry.id === rowsTotal.fieldId)
      return rows ? rowsTotalDefinition(rows, rowsTotal.variableId) : undefined
    }
    // VF12: a varying field's least and greatest.
    const range = varyingRangeOfFieldId(fieldId)
    if (range) {
      const base = document.records.fields?.find((entry) => entry.id === range.fieldId)
      return base
        ? { id: fieldId, name: `${base.name} ${range.end}`, kind: 'length', order: base.order }
        : undefined
    }
    // HF10: `measure:hole-<kind>:<field>:<choice>`, and the holes with none.
    const hole = holeMeasureOfFieldId(fieldId)
    if (hole) {
      if (!('fieldId' in hole)) return untaggedHoleMeasureField(hole.kind)
      const field = document.records.fields?.find((entry) => entry.id === hole.fieldId)
      const choice = field?.choices?.find((entry) => entry.id === hole.choiceId)
      return field && choice ? holeMeasureField(hole.kind, field, choice) : undefined
    }
    const edge = `${MEASURE_FIELD_PREFIX}edge-length:`
    const side = `${MEASURE_FIELD_PREFIX}side-area:`
    const sideTag = fieldId.startsWith(side)
    if (!sideTag && !fieldId.startsWith(edge)) return undefined
    const rest = fieldId.slice((sideTag ? side : edge).length)
    // Field ids are the document's (no colon); the choice id is what follows the first colon.
    const at = rest.indexOf(':')
    if (at < 0) return undefined
    const field = document.records.fields?.find((entry) => entry.id === rest.slice(0, at))
    const choice = field?.choices?.find((entry) => entry.id === rest.slice(at + 1))
    if (!field || !choice) return undefined
    return sideTag ? sideAreaTagField(field, choice) : edgeLengthField(field, choice)
  }
  return listedFieldOf(document.records.fields, fieldId)
}

/**
 * The fields family `folderId` uses as its dialog shows them (U1: "Fields: Phase, Height"): the
 * project's fields whose Used by names it or a family above it. Fields of no Used by reach every
 * family and are not listed here, the family's side showing only what names it.
 */
export function fieldsNamingFamily(
  document: Pick<PdfDocument, 'records'>,
  folderId: string,
): PdfField[] {
  const chain = folderChain(document.records.takeoffFolders, folderId).map((folder) => folder.id)
  return projectFieldsOf(document).filter((field) =>
    listOf(field.usedBy).some((id) => chain.includes(id)),
  )
}
