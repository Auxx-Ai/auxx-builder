/**
 * The resolver of takeoff fields (stream A). One order for every field (F5), strongest first: count
 * item, object by hand, zone, view, condition default, family default, field default, none; at each
 * level a direct value beats what a picked choice brings (F7). Values are per part (F6): a wall
 * across High bay and Office is two parts, each with its own Height, and formula defaults run per
 * part, `[Area]` the part's and `[Object Area]` the object's. Fields the drawing reads skip zone
 * and view (F8), as do fields a condition or family opts out of (F9).
 *
 * Phase 0 contract: signatures every stream calls; the bodies are stream A's. Measures (F3) answer
 * with origin `drawing`; Repeat (`REPEAT_FIELD_ID`) resolves here like any number field, and stream
 * G's `repeatFactorOf` reads it.
 *
 * How the levels read:
 *
 * - **item**: the edge's own values for a part that is an edge (F10), else the values of the count
 *   item group the part's point (or the count piece passed) is in (F17). Fields the drawing reads
 *   stay per count, so items never hold them;
 * - **hand**: the object's `fields` (a zone's are `zoneFields`, never read here);
 * - **zone**: the smallest zone the part lies in that gives the field (`PdfFieldPart.zoneIds`,
 *   else the zones holding the object's middle, a count's point or an edge's middle; zones of a
 *   number field other than Repeat may overlap, `smallestZonesFirst`); a zone not upgraded yet
 *   gives its category of the set of the field's id (`zoneFieldValue`);
 * - **view**: a choice field's values by view (`PdfField.byView`) at the same place;
 * - **condition**, **family**: `fieldDefaults` of the condition, then of the nearest family folder
 *   above it that has one; **default**: the field's own.
 *
 * What a choice brings (F7) applies at the level the choice came from, and only where the choice is
 * what the object takes there (a hand value of the choice field over its zone's means the zone's
 * choice brings nothing). Chains of brings are not followed: a value brought brings nothing more.
 * Formula defaults (F4) read the part's measures (`[Area]`, `[Length]`, the drawing's others such as
 * `[Plan area]`), the whole object's (`[Object Area]`), Repeat and the other fields by name; a
 * field without a value leaves the formula without one, an unknown name or a cycle is an `error`
 * naming the fields. A field that does not reach the object's family (U5) is `notUsed`.
 *
 * Count item pieces (`countItemPieces`) are taken as they are: a piece reads its count's values with
 * its group's as level 1, and `fieldSplit` of a piece splits only its points (shares of the piece).
 * `PdfFieldPart.pointIndex` is always the point's index in the count record, never in a piece, so
 * the count at a point and its piece at that point resolve alike (stream G's `fieldTargetOf`).
 *
 * A Linear whose segments hold values reads as its pieces too: a piece reads the Linear's values
 * with its set's as level 1, and everything measured (its parts, its edges, its quantities) is its
 * own segments'. The record asked at a part naming a set or an edge reads that piece
 * (`pieceAtPart`), and `fieldSplit` of the record gives every piece's parts, named by set.
 *
 * Read-only fields and formulas everywhere (F22 to F27, F32). A read-only field (F23) skips the
 * item, hand, zone and view levels and what a choice brings; its defaults count. A zone's value and
 * what a choice brings may be formulas (F24), run per part like a default's, so `[Area]` is the
 * part's and a cycle across levels is an `error` naming the fields. A formula naming its own field
 * is an error at every level, and Repeat and fields the drawing reads run none (F25,
 * `fieldFormulaBlock`). `fieldValueChain` hands over every level (F27); `fieldSourceMark` and
 * `mixedSourceMark` are the marks (F26, F29, F32).
 *
 * Copies (F11: a choice field with `several: 'copies'`, Levels) are not parts. A part's value of
 * the copies field is every value it holds (`string[]`), and `fieldSplit` keeps the copies of a
 * part as one part. A copy is named beside the part, never in it: the part plus the copy's value by
 * field id (stream G's `RepeatCopy`, `{ [fieldId]: 'L3' }`), which is how the quantity port, the
 * Summary and the workbook name a row per level (G gives each level copy a `levelZoneId` zone entry,
 * the first level keeping the markup's row). What one copy's choice brings is that choice's
 * `brings`; the resolver's own brings from a copies field are the first of its picked choices, in
 * the field's choice order, that brings the field.
 *
 * Holes. A holes field is held by a hole, never an object: asked of an object it is `notUsed`, and
 * its levels are the hole's own (`item`, `part.hole`), the condition, the family and the field;
 * zones, views and what a choice brings do not reach it. A formula runs once per hole, on a scope
 * of its own (`scope.hole`), as a row's does (OP22): `[Hole area]` and `[Hole perimeter]` are that
 * hole's, a holes field that hole's, and every other name the whole object's through its scope
 * (`holeObjectScope`, the same work in progress, so a cycle is named). A total by value is refused
 * there (HF9), so the totals below can run each hole's formula. `holeFieldValue` and
 * `holeFieldValues` are the question for the sheet, the Inspector and the tools.
 */
import {
  evaluateFormula,
  type FormulaNode,
  type FormulaValue,
  formulaDependencies,
  parseFormula,
  scanFormula,
} from '../../formula/formula'
import { checkFormulaUnits, type FormulaUnitCheck } from '../../formula/formula-units'
import {
  type FieldShownUnit,
  fieldOwnShownUnit,
  fieldShownText,
  formulaShownUnit,
} from './field-units'
import { formulaReadKinds } from '../../project-records/formula-read-kinds'
import { isTagReadField, tagReadRef, tagReadValue } from '../../project-records/tag-reads'
import { checkWorkItemFormulaUnits, workItemFormulaValue } from '../../formula/work-item-units'
import {
  HOLE_MEASURE_KINDS,
  HOLE_MEASURE_QUANTITIES,
  holeMeasureName,
  holeMeasureRef,
  isHoleValueMeasureName,
  untaggedHoleMeasureName,
} from '../../project-records/hole-measures'
import type { Point2 } from '../../geometry/vec2'
import { markupMiddle, setUsedInFolder } from '../model/category'
import { FIELD_FORMULA_SYNTAX } from '../model/condition-formula'
import { folderChain } from '../model/condition-family'
import {
  countItemGroupOf,
  countItemPieceOf,
  countItemPieces,
  countRecordOf,
  hasCountItemPieces,
} from '../model/count-geometry'
import type { PdfDocument } from '../model/document'
import type { PdfMeasureFormat } from '../model/calibration'
import { edgeChainsOf, hasTaggableEdges, isEdgeTagField } from '../model/edge-tags'
import {
  edgeLengthFieldId,
  sideAreaTagFieldId,
  varyingRangeFieldId,
  varyingRangeOfFieldId,
  fieldFormulaBlock,
  holeMeasureFieldId,
  holeMeasureOfFieldId,
  isHoleField,
  untaggedHoleMeasureFieldId,
  DRAWN_AS_FIELD,
  DRAWN_AS_FIELD_ID,
  DRAWN_AS_FIELD_NAME,
  isFieldFormula,
  isFieldRowsValue,
  isMeasureFieldId,
  MEASURE_FIELD_IDS,
  MEASURE_FIELD_NAMES,
  MEASURE_KEYS_OF_KIND,
  measureFieldDefinition,
  measureKeyOfFieldId,
  PROTECTED_MEASURE_FIELD_NAMES,
  type PdfField,
  type PdfFieldChain,
  type PdfFieldChainEntry,
  type PdfFieldDefault,
  type PdfFieldFormula,
  type PdfFieldMixedMark,
  type PdfFieldOrigin,
  type PdfFieldPart,
  type PdfFieldSourceMark,
  type PdfFieldResolved,
  type PdfFieldValue,
  type PdfFieldValues,
  type PdfMeasureFieldKey,
  type PdfRowsVariable,
  REPEAT_FIELD,
  REPEAT_FIELD_ID,
} from '../model/field'
import { listedFieldOf } from '../model/field'
import {
  fieldChoiceNames,
  fieldChoiceResultRefusal,
  fieldValueFrom,
} from '../model/field-formula-result'
import {
  isRowsField,
  rowsBareReadMessage,
  rowsFieldHolding,
  rowsFieldsOf,
  rowsNamesRead,
  rowsTotalName,
  rowsVariableNamed,
  rowsTotalDefinition,
  rowsTotalFieldId,
  rowsTotalNamed,
  rowsTotalOfFieldId,
  rowsTotalOuterNames,
  rowsTotalsOfField,
  rowsVariableOutsideMessage,
  rowsVariablesOf,
} from '../model/rows-field'
import type { PdfMarkup, PdfMeasurementMarkup, PdfZoneMarkup } from '../model/markup'
import type { PdfCountItemGroup } from '../model/measurement'
import { listedTypeOf, type PdfMeasurementType } from '../model/measurement-type'
import { conditionKindOf, isTakeoffKind, type PdfTakeoffFolder } from '../model/takeoff'
import { copiedOf, fieldCopyOf, markupAsFieldCopy } from '../model/field-copy'
import { categoryKey, viewEntryAt } from '../model/zone'
import {
  edgeTagLengthRef,
  isFirstLevelCountName,
  isRealMeasureName,
  isSizeName,
  measureOutsideKind,
  realMeasureNamed,
  rowsShareMeasure,
  sizeNamed,
} from '../measure/condition-formulas'
import { firstLevelShare } from './repeat'
import { type RowsOuterRead, type RowsReader, rowsReader } from '../measure/rows-read'
import {
  COUNTS_AS_FIELD_ID,
  isLevelsField,
  isLevelValueName,
  isOffsetField,
  isPlacementField,
  LEVEL_DEDUCT_NAME,
  LEVEL_HAS_DEDUCT_NAME,
  LEVELS_FIELD_ID,
  OFFSET_FIELD_ID,
  PLACEMENT_FIELD_ID,
  SIDE_SLOPE_FIELD_ID,
  FIXED_INPUT_NAMES,
  fixedFieldOfName,
  isPresetFormulaText,
  thicknessAlias,
} from '../../project-records/fixed-fields'
import { formatMeasureArea, formatMeasureLength, formatMeasureVolume } from '../measure/format'
import {
  countedTypedVolume,
  isVolumeFieldName,
  type PaperMeasure,
  type RealHole,
  type RealQuantities,
  regionHoles,
  solidAreaOf,
  solidAreaSizeName,
} from '../measure/quantities'
import { choiceLevelDeduct, choiceLevelHeight } from '../../persistence/project-levels-field'
import {
  countsAsFieldOf,
  levelsFieldOf,
  offsetFieldOf,
  placementFieldOf,
  sideSlopeFieldOf,
} from '../model/condition-inputs'
import { countsAsOf } from './counts-as'
import {
  COUNT_SIZE_MEASURE_NAMES,
  countSizeMeasure,
  type CountSizeMeasureKey,
} from '../measure/count-footprint'
import {
  holeFormulaTotalMessage,
  holeMeasureOf,
  holeOwnRead,
  holeValueHolds,
  isHoleOwnName,
} from '../measure/hole-read'
import { formulaScope, measuredQuantities, summedPieceQuantities } from '../measure/scale'
import { surfaceFieldOf, varyingRead } from '../measure/varying-read'
import { varyingEdgeMean } from '../measure/varying-surface'
import { varyingEdges, varyingValueReader } from '../measure/varying-surface-input'
import { measuredEdges, type PdfMeasuredEdge } from './edge-lengths'
import { zoneFieldsLabel } from './zones'
import {
  edgeFieldCells,
  fieldLayerSplit,
  isTakeoffMarkup,
  mergedCells,
  NO_ZONE_LABEL,
  paperOfPiece,
  type PdfTakeoffMarkup,
  smallestZonesFirst,
  zoneFieldIdsOf,
  zoneFieldValue,
  zonePartQuantities,
  zonesAt,
  zonesOnPage,
} from './zone-split'

export { fieldFormulaBlock, fieldChoiceResultRefusal }

/** The levels of the one order that hold values (F5), strongest first; `drawing` is a measure's. */
type PdfFieldLevel = Exclude<PdfFieldOrigin, 'drawing'>
const FIELD_LEVELS: readonly PdfFieldLevel[] = [
  'item',
  'hand',
  'zone',
  'view',
  'condition',
  'family',
  'default',
]

/** A field's definition: the project's list, Repeat's, or a measure's (built in, never listed). */
export function fieldDefinition(
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
): PdfField | undefined {
  if (fieldId === REPEAT_FIELD_ID) return REPEAT_FIELD
  if (fieldId === DRAWN_AS_FIELD_ID) return DRAWN_AS_FIELD
  if (isMeasureFieldId(fieldId)) {
    const key = measureKeyOf(fieldId)
    if (key) return measureFieldDefinition(key)
    // OP12: `[Field · Variable]`.
    const rowsTotal = rowsTotalOfFieldId(fieldId)
    if (rowsTotal) {
      const rows = document.records.fields?.find((field) => field.id === rowsTotal.fieldId)
      return rows ? rowsTotalDefinition(rows, rowsTotal.variableId) : undefined
    }
    // VF12: `[<field> min]` and `[<field> max]`.
    const range = varyingRangeOfFieldId(fieldId)
    if (range) {
      const base = document.records.fields?.find((field) => field.id === range.fieldId)
      return base
        ? { id: fieldId, name: `${base.name} ${range.end}`, kind: 'length', order: -1 }
        : undefined
    }
    // HF10: a hole measure by value, named as a formula reads it.
    const hole = holeMeasureOfFieldId(fieldId)
    if (hole) {
      const quantity = { kind: 'number' as const, quantity: HOLE_MEASURE_QUANTITIES[hole.kind] }
      if (!('fieldId' in hole))
        return { id: fieldId, name: untaggedHoleMeasureName(hole.kind), order: -1, ...quantity }
      const field = document.records.fields?.find((each) => each.id === hole.fieldId)
      const choice = field?.choices?.find((each) => each.id === hole.choiceId)
      return field && choice
        ? {
            id: fieldId,
            name: holeMeasureName(hole.kind, field.name, choice.name),
            order: -1,
            ...quantity,
          }
        : undefined
    }
    // VF21: `[Side area]` by tag.
    const side = tagChoiceOf(document, fieldId, SIDE_AREA_PREFIX)
    if (side)
      return {
        id: fieldId,
        name: `${side.field.name} · ${side.choice.name} side area`,
        kind: 'number',
        quantity: 'area',
        order: -1,
      }
    // Edge length by tag (F3, F10): a length, named as the port names it.
    const edge = edgeLengthChoiceOf(document, fieldId)
    if (!edge) return undefined
    return {
      id: fieldId,
      name: edgeLengthName(edge.field, edge.choice),
      kind: 'length',
      order: -1,
    }
  }
  // As `fieldOf` (field-list.ts), read here so the resolver imports nothing of the list's.
  if (fieldId === COUNTS_AS_FIELD_ID) return countsAsFieldOf(document.records.fields)
  if (fieldId === SIDE_SLOPE_FIELD_ID) return sideSlopeFieldOf(document.records.fields)
  if (fieldId === PLACEMENT_FIELD_ID) return placementFieldOf(document.records.fields)
  if (fieldId === OFFSET_FIELD_ID) return offsetFieldOf(document.records.fields)
  if (fieldId === LEVELS_FIELD_ID) return levelsFieldOf(document.records.fields)
  return listedFieldOf(document.records.fields, fieldId)
}

/** The prefix of an edge length by tag's id (`edgeLengthFieldId`): `measure:edge-length:`. */
const EDGE_LENGTH_PREFIX = edgeLengthFieldId('', '').replace(/:$/, '')

/**
 * The tags field and choice of edge length by tag `fieldId` (`edgeLengthFieldId`), when the field
 * applies to edges and has the choice; undefined otherwise.
 */
function edgeLengthChoiceOf(
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
): { field: PdfField; choice: NonNullable<PdfField['choices']>[number] } | undefined {
  return tagChoiceOf(document, fieldId, EDGE_LENGTH_PREFIX)
}

/** The prefix of `[Side area]` by tag's id (`sideAreaTagFieldId`). */
const SIDE_AREA_PREFIX = sideAreaTagFieldId('', '').replace(/:$/, '')

/** The tags field and choice a measure by tag names, after its `prefix`. */
function tagChoiceOf(
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
  prefix: string,
): { field: PdfField; choice: NonNullable<PdfField['choices']>[number] } | undefined {
  if (!fieldId.startsWith(prefix)) return undefined
  const rest = fieldId.substring(prefix.length)
  const at = rest.lastIndexOf(':')
  if (at < 0) return undefined
  const field = document.records.fields?.find((each) => each.id === rest.substring(0, at))
  const choice = field?.choices?.find((each) => each.id === rest.substring(at + 1))
  return field && choice && isEdgeTagField(field) ? { field, choice } : undefined
}

/** How edge length by tag reads by name: "Edge type · Glazing length". */
const edgeLengthName = (field: PdfField, choice: { name: string }): string =>
  `${field.name} · ${choice.name} length`

/** The edge lengths by tag of the project (F3, F10): every choice of every tags field on edges. */
function edgeLengthIdsOf(document: Pick<PdfDocument, 'records'>): string[] {
  return listedFields(document)
    .filter(isEdgeTagField)
    .flatMap((field) => (field.choices ?? []).map((c) => edgeLengthFieldId(field.id, c.id)))
}

/** `[Side area]` by tag of the project (VF21): every choice of every tags field on edges. */
const sideAreaTagIdsOf = (document: Pick<PdfDocument, 'records'>): string[] =>
  listedFields(document)
    .filter(isEdgeTagField)
    .flatMap((field) => (field.choices ?? []).map((c) => sideAreaTagFieldId(field.id, c.id)))

/** The fields of the project's list in their order. */
const listedFields = (document: Pick<PdfDocument, 'records'>): readonly PdfField[] => {
  const fields = document.records.fields
  if (!fields || !Object.isFrozen(fields)) return [...(fields ?? [])].sort(byListOrder)
  let listed = listedOfFields.get(fields)
  if (!listed) listedOfFields.set(fields, (listed = [...fields].sort(byListOrder)))
  return listed
}

const byListOrder = (a: PdfField, b: PdfField) => a.order - b.order

/** `listedFields` of a frozen list: asked per level of each field, and an edit makes a new list. */
const listedOfFields = new WeakMap<readonly PdfField[], readonly PdfField[]>()

/** What the choices of the project's fields bring one field. */
interface BroughtBy {
  /** The fields with a choice that brings it, in the list's order. */
  choosers: string[]
  /** The formulas those choices bring, in the list's order. */
  formulas: PdfFieldFormula[]
}

/** `broughtIndex` of a frozen list. */
const broughtOfFields = new WeakMap<readonly PdfField[], ReadonlyMap<string, BroughtBy>>()

/** By field id, what the choices of the project's fields bring it (`layerFieldsOf`). */
function broughtIndex(document: Pick<PdfDocument, 'records'>): ReadonlyMap<string, BroughtBy> {
  const fields = document.records.fields
  const frozen = !!fields && Object.isFrozen(fields)
  const known = frozen ? broughtOfFields.get(fields) : undefined
  if (known) return known
  const index = new Map<string, BroughtBy>()
  for (const chooser of listedFields(document))
    for (const choice of chooser.choices ?? [])
      for (const [fieldId, brought] of Object.entries(choice.brings ?? {})) {
        if (brought === undefined) continue
        let entry = index.get(fieldId)
        if (!entry) index.set(fieldId, (entry = { choosers: [], formulas: [] }))
        if (entry.choosers.at(-1) !== chooser.id) entry.choosers.push(chooser.id)
        if (isFieldFormula(brought)) entry.formulas.push(brought)
      }
  if (frozen) broughtOfFields.set(fields, index)
  return index
}

const measureKeyOf = measureKeyOfFieldId

/** The field named `name` (trimmed, case aside): of the list, Repeat or a measure. */
function fieldNamed(document: Pick<PdfDocument, 'records'>, name: string): PdfField | undefined {
  const key = categoryKey(name)
  const measure = (Object.keys(MEASURE_FIELD_NAMES) as PdfMeasureFieldKey[]).find(
    (entry) => categoryKey(MEASURE_FIELD_NAMES[entry]) === key,
  )
  if (measure && PROTECTED_MEASURE_FIELD_NAMES.includes(MEASURE_FIELD_NAMES[measure]))
    return fieldDefinition(document, MEASURE_FIELD_IDS[measure])
  if (categoryKey(REPEAT_FIELD.name) === key) return REPEAT_FIELD
  const listed = document.records.fields?.find((field) => categoryKey(field.name) === key)
  if (listed) return listed
  // OP12: `[Field · Variable]`, with or without a filter; a filter narrows, so the kind is the head's.
  const rowsTotal = rowsTotalNamed<PdfRowsVariable, PdfField>(document.records.fields, name)
  if (rowsTotal && !('problem' in rowsTotal))
    return rowsTotalDefinition(rowsTotal.field, rowsTotal.variableId)
  // TP6: Placement and Offset always exist, so a formula reads them before anything set them; after
  // the list, so a company's own field of the name keeps its reads.
  if (
    categoryKey(FIXED_INPUT_NAMES.offset) === key ||
    categoryKey(FIXED_INPUT_NAMES.placement) === key
  )
    return (
      fixedFieldOfName(document.records.fields, name) ??
      fieldDefinition(
        document,
        categoryKey(FIXED_INPUT_NAMES.offset) === key ? OFFSET_FIELD_ID : PLACEMENT_FIELD_ID,
      )
    )
  // PLV1: the system field always exists, so a formula reads it before anything set it.
  if (categoryKey(FIXED_INPUT_NAMES.levels) === key)
    return fieldDefinition(document, LEVELS_FIELD_ID)
  // F48: after the list, so a saved field of this name keeps its reads.
  if (categoryKey(DRAWN_AS_FIELD_NAME) === key) return DRAWN_AS_FIELD
  // A count's size measures came after saved documents could hold a field of the name; that wins.
  if (measure) return fieldDefinition(document, MEASURE_FIELD_IDS[measure])
  for (const id of [...edgeLengthIdsOf(document), ...sideAreaTagIdsOf(document)]) {
    const field = fieldDefinition(document, id)
    if (field && categoryKey(field.name) === key) return field
  }
  // HF10: `[Hole area · Hole type: Blockout]`, `[Untagged hole area]`.
  if (isHoleValueMeasureName(name)) {
    const hole = holeMeasureRef(listedFields(document).filter(isHoleField), name)
    if (hole)
      return fieldDefinition(
        document,
        'untagged' in hole
          ? untaggedHoleMeasureFieldId(hole.kind)
          : holeMeasureFieldId(hole.kind, hole.field.id, hole.choice.id),
      )
  }
  // VF12: `[Depth min]`: the name of a length field and an end.
  const range = /^(.+) (min|max)$/i.exec(name.trim())
  // F61: an end of the fixed field a template named otherwise, as its plain name reads it (PO13: under
  // either word).
  const base = range
    ? (fieldNamed(document, range[1]) ??
      fixedFieldOfName(document.records.fields, range[1]) ??
      fieldNamed(document, thicknessAlias(range[1]) ?? range[1]))
    : undefined
  if (range && base?.kind === 'length' && !isMeasureFieldId(base.id))
    return fieldDefinition(
      document,
      varyingRangeFieldId(base.id, range[2].toLowerCase() as 'min' | 'max'),
    )
  return undefined
}

/** Whether `field` varies across the object (VF1): an area's length field, on its points. */
const variesHere = (scope: Pick<Scope, 'record'>, field: PdfField): boolean =>
  scope.record.kind === 'measure-area' &&
  field.kind === 'length' &&
  !!scope.record.geometry.varyingFieldIds?.includes(field.id)

/**
 * Where a part of an area lies (`PaperMeasure.partRings`): rings, undefined for the whole area, or
 * null for a part that misses it.
 */
function varyingPartOf(scope: Scope): Point2[][] | undefined | null {
  const part = scope.part
  if (!part?.zoneIds || part.pointIndex !== undefined) return undefined
  const paper = partPaper(scope.document, scope.record, part)
  return paper ? paper.partRings : null
}

/** A varying field for the part (VF9, VF29): its exact average, origin `drawing`. */
function varyingResolved(scope: Scope, field: PdfField): PdfFieldResolved {
  const geometry = (scope.record as Extract<PdfMarkup, { kind: 'measure-area' }>).geometry
  const edge = scope.part?.edge ? edgeOf(scope.record, scope.part.edge) : null
  if (edge) {
    const valueAt = varyingValueReader(geometry, field.id)
    return {
      fieldId: field.id,
      value: valueAt ? (valueAt(edge.from) + valueAt(edge.to)) / 2 : null,
      origin: 'drawing',
      varying: valueAt ? 'complete' : varyingRead(geometry, field.id).state,
    }
  }
  const part = varyingPartOf(scope)
  const read = part === null ? null : varyingRead(geometry, field.id, part)
  return {
    fieldId: field.id,
    value: read?.averageMm ?? null,
    origin: 'drawing',
    varying: read?.state ?? 'incomplete',
  }
}

/** `[<field> min]` or `[<field> max]` for the part (VF12); a constant field's are its value. */
function varyingRangeValue(
  scope: Scope,
  range: { fieldId: string; end: 'min' | 'max' },
): PdfFieldValue | null {
  const field = fieldDefinition(scope.document, range.fieldId)
  if (!field || !variesHere(scope, field)) {
    const held = resolveField(scope, range.fieldId).value
    return typeof held === 'number' ? held : null
  }
  const part = varyingPartOf(scope)
  if (part === null) return null
  const geometry = (scope.record as Extract<PdfMarkup, { kind: 'measure-area' }>).geometry
  const read = varyingRead(geometry, field.id, part)
  return range.end === 'min' ? read.minMm : read.maxMm
}

/**
 * `[Side area]` by tag (VF21) of the part, real mm²: each edge holding the choice, at its own average
 * depth (`varyingEdgeMean`), or its length by tag × a constant Thickness. Null without edges or a depth.
 */
function sideAreaByTagOf(scope: Scope, fieldId: string): number | null {
  const tag = tagChoiceOf(scope.document, fieldId, SIDE_AREA_PREFIX)
  const edges = scope.edges()
  if (!tag || !edges) return null
  const name = categoryKey(tag.choice.name)
  const holds = (edge: (typeof edges)[number]) =>
    (edge.tags?.[tag.field.id] ?? []).some((each) => categoryKey(each) === name)
  const depth = readName(scope, FIXED_INPUT_NAMES.depthMm, true)
  if (scope.record.kind === 'measure-area') {
    const measured = measuredQuantities(scope.document as PdfDocument, scope.record)
    const surface = surfaceFieldOf(
      scope.record,
      scope.document.records,
      measured.settings.quantities.depthMm,
    )
    if (surface) {
      const part = varyingPartOf(scope)
      const paths = varyingEdges(scope.record.geometry, surface, 1)
      if (
        part === null ||
        !paths ||
        varyingRead(scope.record.geometry, surface).state !== 'complete'
      )
        return null
      const asked = scope.part?.edge
      return edges.reduce((sum, edge) => {
        if (!holds(edge)) return sum
        if (asked && (edge.loop !== asked.chain || edge.index !== asked.segment)) return sum
        const path = paths.find((each) => each.loop === edge.loop && each.index === edge.index)
        return path ? sum + edge.lengthMm * varyingEdgeMean(path, part ?? undefined) : sum
      }, 0)
    }
  }
  if (depth.kind !== 'value' || typeof depth.value !== 'number') return null
  const length = edgeLengthOf(scope, edgeLengthFieldId(tag.field.id, tag.choice.id))
  return length === null ? null : length * depth.value
}

// ── Scope: one part of one object ───────────────────────────────────────────────────────────

/** A part's paper measure, kept for the parts `fieldSplit` gives (their `[Area]` is theirs). */
const partPapers = new WeakMap<PdfFieldPart, PaperMeasure>()

/**
 * The cells a part of `fieldSplit` is made of: the fields it was cut by and each cell's key
 * (`cellKey` of its zones of those fields), so what else is cut by the same layers (its edges) is
 * told apart by part.
 */
const partCells = new WeakMap<PdfFieldPart, { layers: readonly string[]; cells: Set<string> }>()

/** A cell's key: its zones of the layers it was cut by, in id order. */
const cellKey = (zoneIds: readonly string[]): string => [...new Set(zoneIds)].sort().join('\n')

export { fieldCopyOf, markupAsFieldCopy }

/** A cycle among formula defaults, by field id, the first repeated last (`A, B, A`). */
class FieldCycle extends Error {
  constructor(readonly ids: string[]) {
    super('field cycle')
  }
}

/** One value of the order at one level, before `PdfFieldResolved` is made of it. */
interface Candidate {
  value: PdfFieldValue | null
  origin: PdfFieldLevel
  broughtBy?: { fieldId: string; choice: string }
  zoneId?: string
  formula?: string
  error?: string
  levelSource?: string
}

/** What one part of one object reads its values from, and what it has worked out. */
interface Scope {
  /** By field id, the choice fields that can bring it (`bringersOf`); made when first asked. */
  bringers?: ReadonlyMap<string, readonly FieldBringer[]>
  document: Pick<PdfDocument, 'records' | 'pages'>
  /** The record (a count piece's count). */
  record: PdfMarkup
  /** The markup asked about (a count piece, or the record). */
  markup: PdfMarkup
  type: PdfMeasurementType | undefined
  /** The condition's folders, nearest first. */
  folders: PdfTakeoffFolder[]
  part: PdfFieldPart | undefined
  /** F17: the count item group of the part (level 1). */
  group: PdfCountItemGroup | null
  /** F10: the edge's own values (level 1, the edge first). */
  edgeValues: PdfFieldValues | undefined
  /** Where the part lies, for its zones and its view. */
  at: Point2 | null
  /** F11: the copy read (`markupAsFieldCopy`); undefined: every value. */
  copy: Readonly<Record<string, string>> | undefined
  zones: PdfZoneMarkup[]
  resolved: Map<string, PdfFieldResolved>
  inProgress: string[]
  partReal: () => RealQuantities | null
  wholeReal: () => RealQuantities | null
  /** The object's edges as measured (`measuredEdges`); null without edges or a scale. */
  edges: () => PdfMeasuredEdge[] | null
  /** OP20: the Rows fields read so far, each with its rows' results for this part. */
  rowsReaders?: Map<string, RowsReader>
  /** OP11: this part's share of the rows, once asked (`rowsShareOf`). */
  rowsShare?: number
  /** OP36: the whole object, every sheet of a seam-linked item, once asked (`rowsWholeScopes`). */
  rowsWholes?: Scope[]
  /** HF7, HF9: the hole this scope reads (`PdfFieldPart.hole`), with its own values. */
  hole?: { loop: number; values: PdfFieldValues | undefined; object?: Scope }
  /** HF10: this object's holes as scopes, by `PaperHole.loop`, once asked (`holeScopeOf`). */
  holeScopes?: Map<number, Scope>
}

/**
 * What a part of `markup` is measured on: a Linear's piece is its own segments and values; a count's
 * part is read on the count.
 */
const measuredOf = ({ record, markup }: Pick<Scope, 'record' | 'markup'>): PdfMarkup =>
  record.kind === 'measure-polylength' ? markup : record

/** `read` once, on first ask. */
function lazy<T>(read: () => T): () => T {
  let done = false
  let value: T
  return () => {
    if (!done) {
      value = read()
      done = true
    }
    return value
  }
}

/** The real quantities of a takeoff object as a whole, or null (no scale, not a takeoff object). */
function realOf(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markup: PdfMarkup,
): RealQuantities | null {
  if (!isTakeoffMarkup(markup)) return null
  const measured = (each: PdfMarkup) =>
    measuredQuantities(document as PdfDocument, each as PdfMeasurementMarkup).quantities
  // A record in pieces (their own Height, their own segments) is their sum.
  const pieces = countItemPieces(markup)
  return pieces[0] === markup ? measured(markup) : summedPieceQuantities(pieces.map(measured))
}

/** The edge `edge` of `markup` as its start vertex and its two ends; null when there is none. */
function edgeOf(markup: PdfMarkup, edge: NonNullable<PdfFieldPart['edge']>) {
  if (!hasTaggableEdges(markup.kind)) return null
  const chain = edgeChainsOf(markup as Parameters<typeof edgeChainsOf>[0])[edge.chain]
  const from = chain?.vertices[edge.segment]
  if (!chain || !from) return null
  const next = chain.vertices[edge.segment + 1] ?? (chain.closed ? chain.vertices[0] : undefined)
  return { from, to: next ?? from }
}

/**
 * The paper measure of `part` of `record` (a Linear's piece, or any record), as `fieldSplit` gave
 * it, or worked out from its zones.
 */
function partPaper(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  record: PdfMarkup,
  part: PdfFieldPart,
): PaperMeasure | null {
  const kept = partPapers.get(part)
  if (kept) return kept
  if (part.pointIndex !== undefined) return { count: 1 }
  if (!part.zoneIds) return null
  // A part made by its caller: the cells of exactly its zones, among the layers of the fields its
  // zones give (none: of every field given on the page, the part outside them all).
  const zones = new Set(part.zoneIds)
  const fieldIds = new Set<string>()
  for (const zone of zoneMarkupsOf(document, record.pageId))
    if (!zones.size || zones.has(zone.id)) for (const id of zoneFieldIdsOf(zone)) fieldIds.add(id)
  const cells = fieldLayerSplit(document, record, [...fieldIds])?.filter(
    (cell) => cell.zoneIds.length === zones.size && cell.zoneIds.every((id) => zones.has(id)),
  )
  return cells?.length ? mergedCells(cells).paper : null
}

/** The zones on page `pageId`. */
const zoneMarkupsOf = zonesOnPage

/**
 * The piece a Linear's record is read as at `part`: the one of the value set the part names, or of
 * the segment its edge is; `markup` otherwise (no such part, or a piece already).
 */
function pieceAtPart(markup: PdfMarkup, part: PdfFieldPart | undefined): PdfMarkup {
  if (!part || markup.kind !== 'measure-polylength' || countItemPieceOf(markup)) return markup
  const groupId =
    part.segmentGroupId ??
    (part.edge ? (markup.geometry.points[part.edge.segment]?.segment?.id ?? '') : undefined)
  if (groupId === undefined) return markup
  return (
    countItemPieces(markup).find((piece) => countItemPieceOf(piece)?.groupId === groupId) ?? markup
  )
}

function scopeOf(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  asked: PdfMarkup,
  part: PdfFieldPart | undefined,
): Scope {
  // A copy (`markupAsFieldCopy`) is read on its markup, with the copy's values.
  const markup = pieceAtPart(copiedOf(asked)?.of ?? asked, part)
  const record = countRecordOf(markup)
  const piece = countItemPieceOf(markup)
  const typeId = 'typeId' in record ? record.typeId : undefined
  const type = typeId ? listedTypeOf(document.records.measurementTypes, typeId) : undefined
  const folders = folderChain(document.records.takeoffFolders, type?.folderId)
  let group: PdfCountItemGroup | null = null
  let at: Point2 | null = markupMiddle(markup)
  if (record.kind === 'measure-count' && part?.pointIndex !== undefined) {
    group = countItemGroupOf(record.geometry, part.pointIndex)
    at = record.geometry.points[part.pointIndex] ?? at
  } else if (piece) group = piece.group
  let edgeValues: PdfFieldValues | undefined
  if (part?.edge) {
    const edge = edgeOf(record, part.edge)
    if (edge) {
      edgeValues = edge.from.fields
      at = { x: (edge.from.x + edge.to.x) / 2, y: (edge.from.y + edge.to.y) / 2 }
    }
  }
  // Smallest first (`smallestZonesFirst`): where zones of a number field overlap, the part reads
  // the smallest zone holding it (the zone level takes the first zone giving the field).
  // A count's point lies where it lies: every zone holding it gives values, not only the zones of
  // the fields a split was asked by (its `zoneIds`).
  const zones =
    part?.zoneIds && part.pointIndex === undefined
      ? smallestZonesFirst(
          zoneMarkupsOf(document, record.pageId)
            .filter((zone) => part.zoneIds!.includes(zone.id))
            .sort((a, b) => part.zoneIds!.indexOf(a.id) - part.zoneIds!.indexOf(b.id)),
        )
      : at
        ? zonesAt(document, record.pageId, at)
        : []
  const hole =
    part?.hole && record.kind === 'measure-area'
      ? {
          loop: part.hole.loop,
          values: regionHoles(record.geometry).find((each) => each.loop === part.hole!.loop)
            ?.fields,
        }
      : undefined
  const wholeReal = lazy(() => realOf(document, record))
  const partReal = lazy((): RealQuantities | null => {
    if (!part || (part.zoneIds === undefined && part.pointIndex === undefined))
      return piece ? realOf(document, markup) : wholeReal()
    if (!isTakeoffMarkup(record)) return null
    // A Linear's record at a part named by its zones alone: what each piece has in those zones.
    if (record.kind === 'measure-polylength' && !piece && hasCountItemPieces(record))
      return summedPieceQuantities(
        countItemPieces(record).map((each) => scopeOf(document, each, part).partReal()),
      )
    const measured = measuredOf({ record, markup })
    const paper = partPaper(document, measured, part)
    return paper
      ? zonePartQuantities(document as PdfDocument, measured as PdfTakeoffMarkup, { paper })
      : null
  })
  return {
    document,
    record,
    markup,
    type,
    folders,
    part,
    group,
    edgeValues,
    at,
    copy: fieldCopyOf(asked),
    zones,
    resolved: new Map(),
    inProgress: [],
    partReal,
    wholeReal,
    edges: lazy(() => measuredEdges(document as PdfDocument, markup)),
    ...(hole ? { hole } : {}),
  }
}

/** What a hole's formula reads of the object (HF9): the whole of it, in the same work in progress. */
function holeObjectScope(scope: Scope): Scope {
  const hole = scope.hole!
  if (!hole.object) {
    hole.object = scopeOf(scope.document, markupAsFieldCopy(scope.record, scope.copy), undefined)
    hole.object.inProgress = scope.inProgress
  }
  return hole.object
}

/** The scope of hole `loop` of `scope`'s object, in the same work in progress, so a cycle is named. */
function holeScopeOf(scope: Scope, loop: number): Scope {
  scope.holeScopes ??= new Map()
  let held = scope.holeScopes.get(loop)
  if (!held) {
    held = scopeOf(scope.document, markupAsFieldCopy(scope.record, scope.copy), { hole: { loop } })
    held.inProgress = scope.inProgress
    scope.holeScopes.set(loop, held)
  }
  return held
}

// ── The levels ──────────────────────────────────────────────────────────────────────────────

/** Whether `field` reaches the object's family (U1, U5); built-in fields always do. */
function reaches(scope: Scope, field: PdfField): boolean {
  if (field.id === REPEAT_FIELD_ID || isMeasureFieldId(field.id)) return true
  if (!field.usedBy?.length) return true
  if (!scope.type) return true
  return setUsedInFolder(field, scope.document.records.takeoffFolders, scope.type.folderId)
}

/** F8, F9, F23: zones and views do not set `field` for this object. */
function skipsPlaces(scope: Scope, field: PdfField): boolean {
  return (
    !!field.drawingReads ||
    !!field.readOnly ||
    // HF7: a hole is in one place, and has its own value at the strongest level.
    isHoleField(field) ||
    // OP14: rows come from an object or a default, never a zone or a view.
    isRowsField(field) ||
    // VF9: read from the drawing; a zone still splits the object, each part its own average.
    variesHere(scope, field) ||
    // VF18: it says what an object is; a zone over a mat does not turn part of it into a Void.
    field.id === COUNTS_AS_FIELD_ID ||
    field.id === SIDE_SLOPE_FIELD_ID ||
    // TP1: Placement too; Offset a zone may set.
    isPlacementField(field) ||
    !!scope.type?.fieldZoneOptOut?.includes(field.id) ||
    scope.folders.some((folder) => folder.family?.fieldZoneOptOut?.includes(field.id))
  )
}

/** The default of `fieldId` the condition gives (level 5) and its nearest family (level 6). */
function defaultsOf(
  scope: Pick<Scope, 'type' | 'folders'>,
  fieldId: string,
): { condition?: PdfFieldDefault; family?: PdfFieldDefault } {
  const condition = scope.type?.fieldDefaults?.[fieldId]
  const family = scope.folders.find((folder) => folder.family?.fieldDefaults?.[fieldId])?.family
    ?.fieldDefaults?.[fieldId]
  return { condition, family }
}

/** What the object holds directly at `level` for `field`, no brings; undefined: nothing. */
type Direct =
  | { value: PdfFieldValue; zoneId?: string }
  | { default: PdfFieldDefault; zoneId?: string }

/**
 * F11: `value` of copies field `field` as the scope's copy reads it: the copy's one value when the
 * level holds it; any other value, or another field, as it is.
 */
function asCopy<V extends PdfFieldValue | null>(scope: Scope, field: PdfField, value: V): V {
  const name = isLevelsField(field) ? scope.copy?.[field.id] : undefined
  if (name === undefined || value === null) return value
  const held = choiceNames(value).find((each) => categoryKey(each) === categoryKey(name))
  return (held === undefined ? value : [held]) as V
}

function directAt(scope: Scope, field: PdfField, level: PdfFieldLevel): Direct | undefined {
  const direct = heldAt(scope, field, level)
  if (!direct || !isLevelsField(field) || !scope.copy) return direct
  if ('value' in direct) return { ...direct, value: asCopy(scope, field, direct.value) }
  return direct.default.kind === 'constant'
    ? {
        default: {
          kind: 'constant',
          value: asCopy(scope, field, direct.default.value),
        },
      }
    : direct
}

function heldAt(scope: Scope, field: PdfField, level: PdfFieldLevel): Direct | undefined {
  const id = field.id
  // F23: a read-only field takes its value from its defaults only.
  if (
    field.readOnly &&
    (level === 'item' || level === 'hand' || level === 'zone' || level === 'view')
  )
    return undefined
  const held = (values: PdfFieldValues | undefined) =>
    values && Object.hasOwn(values, id) ? { value: values[id] } : undefined
  switch (level) {
    case 'item':
      // HF7: the hole's own, and nothing else's.
      if (isHoleField(field)) return held(scope.hole?.values)
      // OP14: nor from an edge, a segment or a count's item.
      if (field.drawingReads || isRowsField(field)) return undefined
      return held(scope.edgeValues) ?? held(scope.group?.fields)
    case 'hand':
      return scope.record.kind === 'zone' || isHoleField(field)
        ? undefined
        : held('fields' in scope.record ? scope.record.fields : undefined)
    case 'zone': {
      if (skipsPlaces(scope, field)) return undefined
      for (const zone of scope.zones) {
        const value = zoneFieldValue(zone, id)
        if (value === undefined) continue
        // F24: a zone's formula runs per part, like a default's.
        return isFieldFormula(value)
          ? { default: value, zoneId: zone.id }
          : { value, zoneId: zone.id }
      }
      return undefined
    }
    case 'view': {
      if (skipsPlaces(scope, field) || !field.byView || !scope.at) return undefined
      // PLV7: a view of the system Levels field holds every level it covers.
      const view = viewEntryAt(field, scope.record.pageId, scope.at)
      if (isLevelsField(field) && (view?.names?.length ?? 0) > 1) return { value: view!.names! }
      const value = view?.name
      return value?.trim() ? { value: value.trim() } : undefined
    }
    case 'condition':
    case 'family': {
      const given = defaultsOf(scope, id)[level]
      return given ? { default: given } : undefined
    }
    case 'default':
      return field.default ? { default: field.default } : undefined
  }
}

/** The names of the choices a value of a choice field picks. */
const choiceNames = fieldChoiceNames

/**
 * F7: what a choice the object takes at `level` brings `field`: the first choice field of the list
 * (not `field`) whose value is the object's at `level` (no stronger level gives it one) and one of
 * whose picked choices brings `field`. A formula default's choice is worked out unless that would
 * read back into what is being worked out.
 */
/** A choice field with the choices that bring some field (F7). */
interface FieldBringer {
  chooser: PdfField
  bringing: NonNullable<PdfField['choices']>
}

/** `bringersOf`'s walk of a frozen list: a scope lives for one question, a list for many. */
const bringersOfFields = new WeakMap<
  readonly PdfField[],
  ReadonlyMap<string, readonly FieldBringer[]>
>()

/**
 * The choice fields that can bring `fieldId`, in the list's order. Asked at each level of every
 * field; the walk is made once per scope, which lives for one question on one document, or once per
 * frozen list, so nothing here outlives an edit.
 */
function bringersOf(scope: Scope, fieldId: string): readonly FieldBringer[] {
  if (!scope.bringers) {
    const list = scope.document.records.fields
    const frozen = !!list && Object.isFrozen(list)
    const known = frozen ? bringersOfFields.get(list) : undefined
    if (known) {
      scope.bringers = known
      return known.get(fieldId) ?? []
    }
    const all = new Map<string, FieldBringer[]>()
    for (const chooser of listedFields(scope.document)) {
      // HF7: a hole's value brings nothing to its object.
      if (chooser.kind !== 'choice' || isHoleField(chooser)) continue
      const seen = new Map<string, FieldBringer>()
      for (const choice of chooser.choices ?? [])
        for (const [broughtId, brought] of Object.entries(choice.brings ?? {})) {
          if (brought === undefined) continue
          const known = seen.get(broughtId)
          if (known) known.bringing.push(choice)
          else {
            const entry = { chooser, bringing: [choice] }
            seen.set(broughtId, entry)
            all.set(broughtId, [...(all.get(broughtId) ?? []), entry])
          }
        }
    }
    if (frozen) bringersOfFields.set(list, all)
    scope.bringers = all
  }
  return scope.bringers.get(fieldId) ?? []
}

function broughtAt(scope: Scope, field: PdfField, level: PdfFieldLevel): Candidate | undefined {
  // HF7: a hole's value comes from the hole and its defaults.
  if (field.readOnly || isHoleField(field)) return undefined
  if ((level === 'zone' || level === 'view') && skipsPlaces(scope, field)) return undefined
  for (const { chooser, bringing } of bringersOf(scope, field.id)) {
    if (chooser.id === field.id || !reaches(scope, chooser)) continue
    const stronger = FIELD_LEVELS.slice(0, FIELD_LEVELS.indexOf(level))
    if (stronger.some((above) => directAt(scope, chooser, above))) continue
    const direct = directAt(scope, chooser, level)
    if (!direct) continue
    let value: PdfFieldValue | null
    if ('value' in direct) value = direct.value
    else if (direct.default.kind === 'constant') value = direct.default.value
    else {
      if (scope.inProgress.includes(chooser.id)) continue
      const worked = resolveField(scope, chooser.id)
      value = worked.origin === level ? worked.value : null
    }
    const picked = new Set(choiceNames(value).map(categoryKey))
    const choice = bringing.find((entry) => picked.has(categoryKey(entry.name)))
    if (!choice) continue
    const brought = choice.brings![field.id]
    const place = direct.zoneId ? { zoneId: direct.zoneId } : {}
    const broughtBy = { fieldId: chooser.id, choice: choice.name }
    // F24: what a choice brings may be a formula, run per part.
    return isFieldFormula(brought)
      ? {
          ...evaluateFieldFormula(scope, field, brought.text),
          origin: level,
          broughtBy,
          ...place,
          formula: brought.text,
        }
      : { value: brought, origin: level, broughtBy, ...place }
  }
  return undefined
}

/** What `direct`, held at `level`, gives: its value, or its formula worked out. */
function candidateOfDirect(
  scope: Scope,
  field: PdfField,
  level: PdfFieldLevel,
  direct: Direct,
): Candidate {
  const place = direct.zoneId ? { zoneId: direct.zoneId } : {}
  if ('value' in direct) {
    // VF13: a Void deducts a Volume typed by hand, as it does one worked out.
    const value = isVolumeFieldName(field.name)
      ? countedTypedVolume(direct.value, countsAsOf(scope.document, scope.record as PdfMarkup))
      : direct.value
    return { value, origin: level, ...place }
  }
  if (direct.default.kind === 'constant') return { value: direct.default.value, origin: level }
  const worked = evaluateFieldFormula(scope, field, direct.default.text)
  const levelSource = levelSourceOf(scope, direct.default.text)
  return {
    ...worked,
    value: asCopy(scope, field, worked.value),
    origin: level,
    ...place,
    formula: direct.default.text,
    ...(levelSource ? { levelSource } : {}),
  }
}

/** The values of `field` level by level, strongest first, one per level that gives one. */
function* candidatesOf(scope: Scope, field: PdfField): Generator<Candidate> {
  for (const level of FIELD_LEVELS) {
    const direct = directAt(scope, field, level)
    if (direct) {
      yield candidateOfDirect(scope, field, level, direct)
      continue
    }
    const brought = broughtAt(scope, field, level)
    if (brought) yield brought
  }
}

// ── Formulas ────────────────────────────────────────────────────────────────────────────────

const parsed = new Map<string, ReturnType<typeof parseFormula>>()

/** `text` parsed once in the fields' syntax. */
function parsedFormula(text: string): ReturnType<typeof parseFormula> {
  let result = parsed.get(text)
  if (!result) {
    result = parseFormula(text, FIELD_FORMULA_SYNTAX)
    if (parsed.size > 5_000) parsed.clear()
    parsed.set(text, result)
  }
  return result
}

/** "Volume reads Depth, which reads Volume." from the names of a cycle, the first repeated last. */
function cycleMessage(names: readonly string[]): string {
  if (names.length <= 2) return `${names[0]} reads itself.`
  const [first, ...rest] = names
  return `${first} reads ${rest.map((name, at) => (at ? `which reads ${name}` : name)).join(', ')}.`
}

/** A row's variable in a cycle: its name and its key, as `FieldCycle` holds ids (`rowsReaderAt`). */
const ROW_CELL_MARK = '\u0001'

const nameOfField = (document: Pick<PdfDocument, 'records'>, fieldId: string): string =>
  fieldId.startsWith(ROW_CELL_MARK)
    ? fieldId.split(ROW_CELL_MARK)[1]
    : (fieldDefinition(document, fieldId)?.name ?? fieldId)

/** A measure of the part (or, for `object…`, of the whole object), real mm, mm² or a count. */
function measureOf(scope: Scope, key: PdfMeasureFieldKey): PdfFieldValue | null {
  const size = countSizeOf(key, scope.type)
  if (size !== undefined) return size
  const whole = key.startsWith('object')
  const real = whole ? scope.wholeReal() : scope.partReal()
  if (!real) return null
  const perimeterKind = scope.record.kind === 'measure-perimeter'
  switch (key) {
    case 'area':
    case 'objectArea':
      return real.areaMm2 ?? real.enclosedAreaMm2 ?? null
    case 'length':
    case 'objectLength':
      return real.lengthMm ?? null
    case 'perimeter':
    case 'objectPerimeter':
      return real.perimeterMm ?? (perimeterKind ? real.lengthMm : undefined) ?? null
    case 'count':
    case 'objectCount':
      return real.count ?? null
    case 'solidArea': {
      const kind = scope.record.kind as Parameters<typeof solidAreaOf>[0]
      const name = solidAreaSizeName(kind)
      const size = name ? readName(scope, name) : undefined
      return (
        solidAreaOf(
          kind,
          real,
          size?.kind === 'value' ? (size.value as number | string) : undefined,
        ) ?? null
      )
    }
    case 'footprintArea':
      return real.footprintAreaMm2 ?? real.drawnAreaMm2 ?? null
    case 'footprintPerimeter':
      return real.footprintPerimeterMm ?? real.drawnPerimeterMm ?? null
    case 'bottomArea':
      return real.bottomAreaMm2 ?? null
    case 'sideArea':
      return real.sideAreaMm2 ?? null
    default:
      return null
  }
}

/** A count's size (`countSizeMeasure`); undefined for a measure that is no size, null for no size. */
function countSizeOf(
  key: PdfMeasureFieldKey,
  type: PdfMeasurementType | undefined,
): PdfFieldValue | null | undefined {
  if (!(key in COUNT_SIZE_MEASURE_NAMES)) return undefined
  return type ? countSizeMeasure(key as CountSizeMeasureKey, type) : null
}

/**
 * Edge length by tag (F3, F10; `edgeLengthFieldId`) of the part, real mm: the length of its edges
 * holding the choice, as `edge-lengths.ts` measures them (`measuredEdges`), not multiplied. An edge
 * part reads its edge; a part of `fieldSplit` the pieces of its edges in its cells (cut by the same
 * layers); a part named by its zones the pieces in exactly those zones; the whole object every
 * edge. Null without a scale, for a kind without edges, or for a tag that is gone.
 */
function edgeLengthOf(scope: Scope, fieldId: string): number | null {
  const tag = edgeLengthChoiceOf(scope.document, fieldId)
  if (!tag) return null
  const edges = scope.edges()
  if (!edges) return null
  // VF3: an edge length is a measure like the rest, so a Void adds no side forms.
  if (countsAsOf(scope.document, scope.record as PdfMarkup) !== 'areaAndVolume') return 0
  const name = categoryKey(tag.choice.name)
  const holds = (edge: (typeof edges)[number]) =>
    (edge.tags?.[tag.field.id] ?? []).some((each) => categoryKey(each) === name)
  const part = scope.part
  if (part?.edge) {
    const { chain, segment } = part.edge
    const edge = edges.find((each) => each.loop === chain && each.index === segment)
    return edge && holds(edge) ? edge.lengthMm : 0
  }
  if (!part?.zoneIds || part.pointIndex !== undefined)
    return edges.reduce((sum, edge) => sum + (holds(edge) ? edge.lengthMm : 0), 0)
  const cut = partCells.get(part) ?? {
    layers: [
      ...new Set(
        zoneMarkupsOf(scope.document, scope.record.pageId)
          .filter((zone) => part.zoneIds!.includes(zone.id))
          .flatMap(zoneFieldIdsOf),
      ),
    ],
    cells: new Set([cellKey(part.zoneIds)]),
  }
  let sum = 0
  for (const piece of edgeFieldCells(scope.document, scope.record, edges, cut.layers)) {
    const edge = edges[piece.edge]
    if (holds(edge) && cut.cells.has(cellKey(piece.zoneIds))) sum += edge.lengthMm * piece.share
  }
  return sum
}

/**
 * A hole measure by value (HF10; `holeMeasureFieldId`, `untaggedHoleMeasureFieldId`) of the part, not
 * multiplied: its holes (`RealQuantities.holes`: each whole in the part holding its center, a seam
 * notch its share) by what each holds (HF7), as `hole-measures.ts` gives the port. Null without an
 * area's holes or a scale; a hole's formula in error is the total's.
 */
function holeMeasureRead(scope: Scope, fieldId: string): { value: number | null; error?: string } {
  const hole = holeMeasureOfFieldId(fieldId)
  const holes = scope.partReal()?.holes
  if (!hole || !holes) return { value: null }
  const fields = listedFields(scope.document).filter(
    (field) => isHoleField(field) && reaches(scope, field),
  )
  let error: string | undefined
  const valueOf = (each: RealHole, fieldId: string) => {
    const read = resolveField(holeScopeOf(scope, each.loop), fieldId)
    error ??= read.error
    return read.value
  }
  const named = 'fieldId' in hole ? fields.find((field) => field.id === hole.fieldId) : undefined
  const choice = named?.choices?.find((each) => 'choiceId' in hole && each.id === hole.choiceId)
  const counts = (each: RealHole): boolean => {
    if (!('fieldId' in hole))
      return fields.every((field) => {
        const value = valueOf(each, field.id)
        return value === null || (Array.isArray(value) && !value.length)
      })
    // U5: a field that does not reach this family is held by none of its holes.
    return !!named && !!choice && holeValueHolds(valueOf(each, named.id), choice.name)
  }
  const value = holes.reduce(
    (sum, each) => (counts(each) ? sum + holeMeasureOf(each, hole.kind) : sum),
    0,
  )
  return error ? { value: null, error } : { value }
}

/**
 * What a formula of a hole's field reads for `name` (HF9): that hole's area and perimeter, its other
 * holes fields, an error for a total by value, and for anything else what the object reads.
 */
function holeScopeRead(
  scope: Scope,
  field: PdfField | undefined,
  name: string,
  preset: boolean,
): Read {
  if (isHoleValueMeasureName(name))
    return { kind: 'error', error: holeFormulaTotalMessage(field?.name ?? name, name) }
  if (isHoleOwnName(name)) {
    const real = scope.wholeReal()?.holes?.find((each) => each.loop === scope.hole!.loop)
    const value = real ? holeOwnRead(real, name) : undefined
    return value === undefined ? { kind: 'blank' } : { kind: 'value', value }
  }
  const named = fieldNamed(scope.document, name)
  if (named && isHoleField(named)) return readField(scope, named) ?? { kind: 'blank' }
  return readName(holeObjectScope(scope), name, preset)
}

/** What a formula reads for `name`: a value, none (blank), an error, or no such name. */
type Read =
  | { kind: 'value'; value: FormulaValue }
  | { kind: 'blank' }
  | { kind: 'error'; error: string }
  | { kind: 'unknown' }

/** What field `field` gives a formula of `scope`. */
function readField(scope: Scope, field: PdfField): Read | null {
  // OP12: a Rows field is read by its totals; its rows are never text (`[object Object]`).
  if (isRowsField(field)) return { kind: 'error', error: rowsBareReadMessage(field) }
  const resolved = resolveField(scope, field.id)
  if (resolved.error) return { kind: 'error', error: resolved.error }
  // U5: a field Used by other families is not this object's, so the name reads what else it can.
  if (resolved.notUsed) return null
  const value = resolved.value
  if (value === null) return { kind: 'blank' }
  if (!Array.isArray(value)) return { kind: 'value', value }
  return value.length
    ? { kind: 'value', value: fieldChoiceNames(value).join(', ') }
    : { kind: 'blank' }
}

// ── Rows ────────────────────────────────────

/** The object as a row reads its drawing: every sheet of a seam-linked item, each whole (OP36). */
function rowsWholeScopes(scope: Scope): Scope[] {
  if (scope.rowsWholes) return scope.rowsWholes
  const { record, document } = scope
  const typeOf = (markup: PdfMarkup) => (markup as { typeId?: string }).typeId
  const records = record.seamItemId
    ? document.records.markups.filter(
        (other) =>
          other.seamItemId === record.seamItemId &&
          other.kind === record.kind &&
          typeOf(other) === typeOf(record),
      )
    : [record]
  scope.rowsWholes = records.map((each) => scopeOf(document, each, undefined))
  return scope.rowsWholes
}

/** OP11, OP36: this part's share of the object's rows: by length, area or count. */
function rowsShareOf(scope: Scope): number {
  if (scope.rowsShare !== undefined) return scope.rowsShare
  const { kind } = scope.record
  const whole = rowsWholeScopes(scope).reduce(
    (sum, each) => sum + (rowsShareMeasure(kind, each.wholeReal()) ?? 0),
    0,
  )
  scope.rowsShare = whole > 0 ? (rowsShareMeasure(kind, scope.partReal()) ?? 0) / whole : 1
  return scope.rowsShare
}

/** The measures of a count's one size: a row reads them as they are, and never adds them up. */
const isSizeMeasure = (field: PdfField): boolean => {
  const key = measureKeyOf(field.id)
  return field.id === DRAWN_AS_FIELD_ID || (!!key && key in COUNT_SIZE_MEASURE_NAMES)
}

/**
 * What a row reads of the object (OP22). A field reads as this part holds it, so a Linear's piece
 * reads its own Thickness and a mat its average over the part (test case 36). The drawing's measures
 * read the whole object, since the part takes a share of the total (OP11): 101 bars on a 100' run, a
 * part of 60' taking 60 % of them (test case 38).
 */
function rowsOuterRead(scope: Scope, name: string): RowsOuterRead {
  const field = fieldNamed(scope.document, name)
  const drawn = field
    ? isMeasureFieldId(field.id) && !rowsTotalOfFieldId(field.id) && !isSizeMeasure(field)
    : isRealMeasureName(name)
  if (!drawn) return readName(scope, name)
  let sum: number | undefined
  let text: RowsOuterRead | undefined
  for (const whole of rowsWholeScopes(scope)) {
    const read = readName(whole, name)
    if (read.kind === 'value' && typeof read.value === 'number') sum = (sum ?? 0) + read.value
    else text ??= read
  }
  return sum === undefined ? (text ?? { kind: 'blank' }) : { kind: 'value', value: sum }
}

/** The reader of Rows field `field` for this part, with the rows the object takes (OP33). */
function rowsReaderAt(scope: Scope, field: PdfField): RowsReader {
  scope.rowsReaders ??= new Map()
  const known = scope.rowsReaders.get(field.id)
  if (known) return known
  const held = resolveField(scope, field.id).value
  const reader = rowsReader(field, isFieldRowsValue(held) ? held : [], {
    outer: (name) => rowsOuterRead(scope, name),
    enter: (key, name) => {
      const id = `${ROW_CELL_MARK}${name}${ROW_CELL_MARK}${key}`
      const at = scope.inProgress.indexOf(id)
      if (at >= 0) throw new FieldCycle([...scope.inProgress.slice(at), id])
      scope.inProgress.push(id)
    },
    leave: () => void scope.inProgress.pop(),
    cycleError: (error) =>
      error instanceof FieldCycle
        ? cycleMessage(error.ids.map((id) => nameOfField(scope.document, id)))
        : null,
  })
  scope.rowsReaders.set(field.id, reader)
  return reader
}

/** `[Field · Variable | …]` for this part: its total × its share (OP11); null: no Rows field named. */
function rowsTotalRead(scope: Scope, name: string): Read | null {
  const total = rowsTotalNamed<PdfRowsVariable, PdfField>(scope.document.records.fields, name)
  if (!total) return null
  if ('problem' in total) return { kind: 'error', error: total.problem }
  // U5: rows that do not reach the object's family are no rows of its.
  if (!reaches(scope, total.field)) return { kind: 'value', value: 0 }
  const { value, error } = rowsReaderAt(scope, total.field).total(total.variableId, total.filters)
  if (error) return { kind: 'error', error }
  return value === null ? { kind: 'blank' } : { kind: 'value', value: value * rowsShareOf(scope) }
}

/** What a row's value is as a part's (OP20): the row's level is `item`, its default `default`. */
function rowPartResolved(
  scope: Scope,
  at: NonNullable<PdfFieldPart['row']>,
  fieldId: string,
): PdfFieldResolved {
  const nothing: PdfFieldResolved = { fieldId, value: null, origin: null }
  const field = scope.document.records.fields?.find((entry) => entry.id === at.fieldId)
  if (!field || !isRowsField(field)) return nothing
  if (!reaches(scope, field)) return { ...nothing, notUsed: true }
  const reader = rowsReaderAt(scope, field)
  const row = reader.rows.find((entry) => entry.id === at.rowId)
  if (!row) return nothing
  if (fieldId === REPEAT_FIELD_ID) {
    const { value, origin, broughtBy } = reader.qty(row)
    return {
      fieldId,
      value,
      origin: origin ? 'item' : 'default',
      ...(broughtBy
        ? { broughtBy: { fieldId: broughtBy.variableId, choice: broughtBy.choice } }
        : {}),
    }
  }
  const variable = rowsVariablesOf(field).find((entry) => entry.id === fieldId)
  // OP22: what the row holds no variable of, it reads of the object.
  if (!variable) return resolveField(scope, fieldId)
  const cell = reader.cell(row, variable)
  return {
    fieldId,
    value: cell.value,
    origin: cell.origin === null ? null : cell.origin === 'default' ? 'default' : 'item',
    ...(cell.broughtBy
      ? { broughtBy: { fieldId: cell.broughtBy.variableId, choice: cell.broughtBy.choice } }
      : {}),
    ...(cell.formula !== undefined ? { formula: cell.formula } : {}),
    ...(cell.error ? { error: cell.error } : {}),
    ...(cell.below
      ? {
          below: {
            value: cell.below.value,
            origin: cell.below.origin === 'default' ? ('default' as const) : ('item' as const),
          },
        }
      : {}),
  }
}

/**
 * The reader of Rows field `fieldId` for `part` of `markup`, for what shows a row's cells and for a
 * total's parts (`src/pdf/takeoff/field-rows.ts`). Null for a field that is no Rows field.
 */
export function fieldRowsReader(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markup: PdfMarkup,
  fieldId: string,
  part?: PdfFieldPart,
): RowsReader | null {
  const field = document.records.fields?.find((entry) => entry.id === fieldId)
  if (!field || !isRowsField(field)) return null
  const scope = scopeOf(document, markup, part)
  return rowsReaderAt(scope, field)
}

/**
 * What the port measures for the binding, read as its measure of the name gives it: `[First level
 * count]` (a count's Count on its first level, WB45, WB53) and `[Edge length · F: C]` (the part's
 * edges' length by tag, `[F · C length]`, on its first level, ET10). Blank where the kind cannot
 * have it, so `readName` reads 0 there (`measureOutsideKind`); null for any other name.
 */
function portMeasureRead(scope: Scope, name: string): Read | null {
  const kind = scope.type?.kind ?? scope.record.kind
  const share = (edges: boolean) =>
    firstLevelShare(scope.document, scope.record, scope.part, scope.copy, edges)
  if (isFirstLevelCountName(name)) {
    if (kind !== 'measure-count') return { kind: 'blank' }
    const count = readNameHeld(scope, 'Count', false)
    return count.kind === 'value' && typeof count.value === 'number'
      ? { kind: 'value', value: count.value * share(false) }
      : count
  }
  const tag = edgeTagLengthRef(listedFields(scope.document), name)
  if (!tag) return null
  const length = edgeLengthOf(scope, edgeLengthFieldId(tag.field.id, tag.choice.id))
  return length === null ? { kind: 'blank' } : { kind: 'value', value: length * share(true) }
}

/** Whether `name` is a port measure `portMeasureRead` reads in `document`. */
const isPortMeasureName = (document: Pick<PdfDocument, 'records'>, name: string): boolean =>
  isFirstLevelCountName(name) || !!edgeTagLengthRef(listedFields(document), name)

/** What a name reads with no field behind it (F61, F8): the drawing's other measures, the sizes. */
function readSize(scope: Scope, name: string): Read {
  const port = portMeasureRead(scope, name)
  if (port) return port
  if (isRealMeasureName(name)) {
    const real = scope.partReal()
    const value = real ? realMeasureNamed(real, name) : undefined
    return value === undefined ? { kind: 'blank' } : { kind: 'value', value }
  }
  if (!isSizeName(name)) return { kind: 'unknown' }
  const real = scope.partReal()
  if (!real || !isTakeoffMarkup(scope.record)) return { kind: 'blank' }
  const markup = measuredOf(scope) as PdfMeasurementMarkup
  const { settings, footprint } = measuredQuantities(scope.document as PdfDocument, markup)
  const value = sizeNamed(
    real,
    formulaScope(scope.document as PdfDocument, settings, markup, footprint),
    name,
  )
  return value === undefined ? { kind: 'blank' } : { kind: 'value', value }
}

function readName(scope: Scope, name: string, preset = false, asking?: PdfField): Read {
  if (scope.hole) return holeScopeRead(scope, asking, name, preset)
  const total = rowsTotalRead(scope, name)
  if (total) return total
  const read = readNameHeld(scope, name, preset)
  // A blank Deduct or Waste reads as none, as `sizeInForce` has it, so `volumeMm3` and the Volume
  // field stay equal (case 17): a Height with no Deduct has its whole height.
  if (read.kind !== 'blank') return read
  if (BLANK_AS_NONE.has(categoryKey(name))) return { kind: 'value', value: 0 }
  // TP1: a blank Offset is no offset. By the field, so a company's own Offset stays blank as it was.
  const field = fieldNamed(scope.document, name)
  if (field && isOffsetField(field)) return { kind: 'value', value: 0 }
  // A measure this kind cannot have reads 0 (`measureOutsideKind`); a field never does.
  const measure = !field || isMeasureFieldId(field.id)
  return measure && measureOutsideKind(name, scope.type?.kind ?? scope.record.kind)
    ? { kind: 'value', value: 0 }
    : read
}

/** The choice fields on objects a tag read can name (WE28), in the list's order. */
const tagReadFields = (document: Pick<PdfDocument, 'records'>): readonly PdfField[] =>
  listedFields(document).filter((field) => !isHoleField(field) && isTagReadField(field))

/** WE28: `[Column work: Sack finish]` for this part, 1 or 0; null for a name that is no tag read. */
function tagRead(scope: Scope, name: string): Read | null {
  const ref = tagReadRef(tagReadFields(scope.document), name)
  if (!ref) return null
  const resolved = resolveField(scope, ref.field.id)
  if (resolved.error) return { kind: 'error', error: resolved.error }
  // U5: a field that does not reach the family holds nothing here.
  return {
    kind: 'value',
    value: resolved.notUsed ? 0 : tagReadValue(resolved.value, ref.choice.name),
  }
}

/** Whether `name` is a tag read of `document` (WE28) with no field of its own. */
export const isTagReadName = (document: Pick<PdfDocument, 'records'>, name: string): boolean =>
  !fieldNamed(document, name) && !!tagReadRef(tagReadFields(document), name)

const BLANK_AS_NONE: ReadonlySet<string> = new Set([
  'deduct',
  'waste',
  LEVEL_DEDUCT_NAME.toLowerCase(),
])

/**
 * What a row says of a level's value (PLV19, PLV24): the height's Up to and discipline, or that it was
 * typed; a deduct's level, or that the level has none and the default stands. Undefined for a formula
 * reading no level.
 */
function levelSourceOf(scope: Scope, text: string): string | undefined {
  if (!/\[\s*level /i.test(text)) return undefined
  const field = fieldDefinition(scope.document, LEVELS_FIELD_ID)
  const [held] = fieldChoiceNames(resolveField(scope, LEVELS_FIELD_ID).value)
  const choice =
    held === undefined
      ? undefined
      : field?.choices?.find((each) => categoryKey(each.name) === categoryKey(held))
  if (/\[\s*level deduct/i.test(text) || /\[\s*level has deduct/i.test(text))
    return choiceLevelDeduct(choice?.level) === null
      ? `${held ?? 'No level'} has no deduct`
      : `from ${held}`
  const discipline = scope.at
    ? viewEntryAt(field, scope.record.pageId, scope.at)?.discipline
    : undefined
  const height = choiceLevelHeight(choice?.level, discipline)
  if (!height) return held === undefined ? 'no level' : `${held} has no height`
  return height.source === 'typed' ? `typed on ${held}` : `to ${height.upTo}, ${height.discipline}`
}

/**
 * What a copy's level gives a formula (PLV17): `[Level height]` for the sheet's discipline (PLV12,
 * PLV19), `[Level deduct]`, and `[Level has deduct]`, so a template can keep its own where a level has
 * none (PLV24). Read off the level the part takes, by the one order (a hand value over its sheet's);
 * whole, its first (the 3D tile's read, accepted). A Reference or no level has neither.
 */
function readLevelValue(scope: Scope, name: string): Read {
  const key = categoryKey(name)
  const field = fieldDefinition(scope.document, LEVELS_FIELD_ID)
  const resolved = resolveField(scope, LEVELS_FIELD_ID)
  const [held] = resolved.notUsed ? [] : fieldChoiceNames(resolved.value)
  const choice =
    held === undefined
      ? undefined
      : field?.choices?.find((each) => categoryKey(each.name) === categoryKey(held))
  if (key === categoryKey(LEVEL_HAS_DEDUCT_NAME))
    return { kind: 'value', value: choiceLevelDeduct(choice?.level) !== null }
  if (key === categoryKey(LEVEL_DEDUCT_NAME)) {
    const deduct = choiceLevelDeduct(choice?.level)
    return deduct === null ? { kind: 'blank' } : { kind: 'value', value: deduct }
  }
  const discipline = scope.at
    ? viewEntryAt(field, scope.record.pageId, scope.at)?.discipline
    : undefined
  const height = choiceLevelHeight(choice?.level, discipline)
  return height ? { kind: 'value', value: height.heightMm } : { kind: 'blank' }
}

function readNameHeld(scope: Scope, name: string, preset: boolean): Read {
  if (isLevelValueName(name)) return readLevelValue(scope, name)
  const fields = scope.document.records.fields
  const fixed = fixedFieldOfName(fields, name)
  // F61: a preset's text means the fixed fields, whatever they are named.
  const held = preset && fixed ? readField(scope, fixed) : null
  if (held && held.kind !== 'blank') return held
  const field = fieldNamed(scope.document, name)
  // WE28: a name with no field of its own may be a tag read; a field named with the colon wins.
  if (!field) {
    const tag = tagRead(scope, name)
    if (tag) return tag
  }
  const read = field ? readField(scope, field) : null
  // PO13: the size under its other word, where this word's field is absent or blank: a template's
  // own Depth beside a blank fixed Thickness holds the value.
  const alias = thicknessAlias(name)
  const other = alias ? fieldNamed(scope.document, alias) : undefined
  if (other && other !== field && (!read || read.kind === 'blank')) {
    const named = readField(scope, other)
    if (named && named.kind !== 'blank') return named
  }
  if (read) return read
  // F61: no field of this name counts here, so it reads the fixed field, whatever that is named.
  if (fixed && fixed !== field) {
    const other = readField(scope, fixed)
    if (other) return other
  }
  if (held) return held
  // F61: a Width reads the field a band of it would read (a wall's Thickness), so an object's own value
  // counts here as the assembly counts it, while the band stays the condition's (A20).
  const band = categoryKey(name) === 'width' ? scope.type?.drawFrom?.band : undefined
  const drawn = band ? fieldDefinition(scope.document, band) : undefined
  // The band's own field reading `[Width]` has no value yet: it reads the band (`condition-formulas.ts`).
  const width = drawn && !scope.inProgress.includes(drawn.id) ? readField(scope, drawn) : null
  if (width?.kind === 'value' && typeof width.value === 'number' && width.value > 0) return width
  const size = readSize(scope, name)
  if (size.kind === 'blank' && width) return width
  return field && size.kind === 'unknown' ? { kind: 'blank' } : size
}

/** What a work item's names read as (WE29), where `scope` works its formulas out. */
function workItemReadKinds(scope: Pick<Scope, 'document' | 'type' | 'folders'>) {
  return formulaReadKinds(
    (name) => fieldNamed(scope.document, name),
    (field) => {
      const { condition, family } = defaultsOf(scope, field.id)
      const given = condition ?? family ?? field.default
      return given?.kind === 'formula' ? given.text : undefined
    },
    { workItem: true, isTagRead: (name) => isTagReadName(scope.document, name) },
  )
}

/** `text` worked out as `field`'s formula default over the part (F4). */
function evaluateFieldFormula(
  scope: Scope,
  field: PdfField,
  text: string,
): { value: PdfFieldValue | null; error?: string } {
  // F3, F25: Repeat and what the drawing reads never run a formula.
  const block = fieldFormulaBlock(field)
  if (block) return { value: null, error: block }
  const result = parsedFormula(text)
  if (!result.ok) return { value: null, error: `${field.name}: ${result.error}` }
  const preset = isPresetFormulaText(text)
  const reads = new Map<string, FormulaValue>()
  let blank = false
  try {
    for (const name of formulaDependencies(result.ast)) {
      // F25: refused at every level, whatever a stronger level has already given the field.
      if (fieldNamed(scope.document, name)?.id === field.id)
        return { value: null, error: cycleMessage([field.name, field.name]) }
      const read = readName(scope, name, preset, field)
      if (read.kind === 'unknown')
        return { value: null, error: `${field.name} reads [${name}], which is no field.` }
      if (read.kind === 'error') return { value: null, error: read.error }
      if (read.kind === 'blank') blank = true
      else reads.set(name, read.value)
    }
  } catch (error) {
    if (!(error instanceof FieldCycle)) throw error
    return {
      value: null,
      error: cycleMessage(error.ids.map((id) => nameOfField(scope.document, id))),
    }
  }
  // A field without a value leaves the formula without one (WB77), not in error.
  if (blank) return { value: null }
  // WE29: a work item's formula converts as written, its names read with their units.
  if (field.workItem) {
    const kinds = workItemReadKinds(scope)
    const worked = workItemFormulaValue(
      result.ast as FormulaNode,
      (name) => {
        const value = reads.get(name)
        return value === undefined ? undefined : { value, unit: kinds(name) }
      },
      { quantity: field.quantity, unit: field.unit },
    )
    if (!worked.ok) return { value: null, error: `${field.name}: ${worked.error}` }
    return fieldValueFrom(field, worked.value)
  }
  const evaluated = evaluateFormula(result.ast as FormulaNode, (name) => reads.get(name))
  if (!evaluated.ok) return { value: null, error: `${field.name}: ${evaluated.error}` }
  return fieldValueFrom(field, evaluated.value)
}

// ── Resolving ───────────────────────────────────────────────────────────────────────────────

function resolveField(scope: Scope, fieldId: string): PdfFieldResolved {
  const known = scope.resolved.get(fieldId)
  if (known) return known
  const field = fieldDefinition(scope.document, fieldId)
  if (!field) return { fieldId, value: null, origin: null }
  // HF4, HF9: a hole's scope holds the holes fields, and an object's holds none of them.
  if (scope.hole && !isHoleField(field)) return resolveField(holeObjectScope(scope), fieldId)
  if (!scope.hole && isHoleField(field)) {
    const resolved: PdfFieldResolved = { fieldId, value: null, origin: null, notUsed: true }
    scope.resolved.set(fieldId, resolved)
    return resolved
  }
  if (holeMeasureOfFieldId(fieldId)) {
    const resolved: PdfFieldResolved = {
      fieldId,
      origin: 'drawing',
      ...holeMeasureRead(scope, fieldId),
    }
    scope.resolved.set(fieldId, resolved)
    return resolved
  }
  if (fieldId === DRAWN_AS_FIELD_ID) {
    // F48: what the part's condition is drawn as; blank where there is no condition kind.
    const kind = scope.type?.kind
    const resolved: PdfFieldResolved = {
      fieldId,
      value: kind && isTakeoffKind(kind) ? conditionKindOf(kind) : null,
      origin: 'drawing',
    }
    scope.resolved.set(fieldId, resolved)
    return resolved
  }
  const rowsTotal = rowsTotalOfFieldId(fieldId)
  if (rowsTotal) {
    const rows = scope.document.records.fields?.find((entry) => entry.id === rowsTotal.fieldId)
    const worked = !rows
      ? { value: null }
      : reaches(scope, rows)
        ? rowsReaderAt(scope, rows).total(rowsTotal.variableId)
        : { value: 0 }
    const resolved: PdfFieldResolved = {
      fieldId,
      value: worked.value === null ? null : worked.value * rowsShareOf(scope),
      origin: 'drawing',
      ...('error' in worked && worked.error ? { error: worked.error } : {}),
    }
    scope.resolved.set(fieldId, resolved)
    return resolved
  }
  if (isMeasureFieldId(fieldId)) {
    const key = measureKeyOf(fieldId)
    const range = varyingRangeOfFieldId(fieldId)
    const resolved: PdfFieldResolved = {
      fieldId,
      value: key
        ? measureOf(scope, key)
        : range
          ? varyingRangeValue(scope, range)
          : fieldId.startsWith(SIDE_AREA_PREFIX)
            ? sideAreaByTagOf(scope, fieldId)
            : edgeLengthOf(scope, fieldId),
      origin: 'drawing',
    }
    scope.resolved.set(fieldId, resolved)
    return resolved
  }
  if (!reaches(scope, field)) {
    const resolved: PdfFieldResolved = { fieldId, value: null, origin: null, notUsed: true }
    scope.resolved.set(fieldId, resolved)
    return resolved
  }
  if (variesHere(scope, field)) {
    const resolved = varyingResolved(scope, field)
    scope.resolved.set(fieldId, resolved)
    return resolved
  }
  const at = scope.inProgress.indexOf(fieldId)
  if (at >= 0) throw new FieldCycle([...scope.inProgress.slice(at), fieldId])
  scope.inProgress.push(fieldId)
  const candidates = candidatesOf(scope, field)
  let resolved: PdfFieldResolved
  try {
    const first = candidates.next()
    resolved = first.done
      ? { fieldId, value: null, origin: null }
      : resolvedOf(fieldId, first.value)
    // Level 1 on a Linear is its edge's value, else its segment's (the origin shown).
    if (
      resolved.origin === 'item' &&
      scope.record.kind === 'measure-polylength' &&
      !(scope.edgeValues && Object.hasOwn(scope.edgeValues, fieldId))
    )
      resolved.segment = true
  } finally {
    scope.inProgress.pop()
  }
  scope.resolved.set(fieldId, resolved)
  // F5: the value one level down, what Reset shows; worked out with this value known, so a
  // formula below that reads this field reads what it is now.
  if (resolved.origin) {
    const next = candidates.next()
    if (!next.done) resolved.below = { value: next.value.value, origin: next.value.origin }
  }
  return resolved
}

function resolvedOf(fieldId: string, candidate: Candidate): PdfFieldResolved {
  return {
    fieldId,
    value: candidate.value,
    origin: candidate.origin,
    ...(candidate.broughtBy ? { broughtBy: candidate.broughtBy } : {}),
    ...(candidate.zoneId ? { zoneId: candidate.zoneId } : {}),
    ...(candidate.formula !== undefined ? { formula: candidate.formula } : {}),
    ...(candidate.error ? { error: candidate.error } : {}),
    ...(candidate.levelSource ? { levelSource: candidate.levelSource } : {}),
  }
}

/** The measures an object of `kind` has (F3), part and whole. */
const measureKeysOf = (kind: string): readonly PdfMeasureFieldKey[] =>
  (MEASURE_KEYS_OF_KIND as Readonly<Record<string, readonly PdfMeasureFieldKey[]>>)[kind] ?? []

/**
 * The value of field `fieldId` for `part` of `markup` (the whole object when absent) by the one
 * order, with its origin and the value below it (F5). A field that does not reach the object's
 * family is `notUsed` (U5). Stream A.
 */
export function fieldValue(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markup: PdfMarkup,
  fieldId: string,
  part?: PdfFieldPart,
): PdfFieldResolved {
  const scope = scopeOf(document, markup, part)
  return part?.row ? rowPartResolved(scope, part.row, fieldId) : resolveField(scope, fieldId)
}

/**
 * The value of holes field `fieldId` for hole `loop` of area `markup` (HF7), with its origin and
 * the value below it (F5, what Reset shows): origin `item` for the hole's own, then `condition`,
 * `family`, `default`, null for none. `loop` is `RealHole.loop` (`PaperHole.loop`): an index in
 * `loops`, below 0 a seam notch. `notUsed`: the field does not reach the area's family; a formula's
 * problem is `error`. What the sheet's badges, the Inspector's rows and the agent's tools ask.
 */
export function holeFieldValue(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markup: PdfMarkup,
  loop: number,
  fieldId: string,
): PdfFieldResolved {
  return fieldValue(document, markup, fieldId, { hole: { loop } })
}

/** Every holes field's value of hole `loop` of `markup`, by field id (`holeFieldValue`). */
export function holeFieldValues(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markup: PdfMarkup,
  loop: number,
): Record<string, PdfFieldResolved> {
  return fieldValuesOfPart(document, markup, { hole: { loop } })
}

/**
 * What `name`, a bracket such as `Field · Variable | Filter = value`, reads on `part` of `markup`: the
 * total × the part's share (OP11, OP42). Null: blank, a problem, or no Rows field named.
 */
export function rowsTotalAtPart(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markup: PdfMarkup,
  name: string,
  part?: PdfFieldPart,
): number | null {
  const read = rowsTotalRead(scopeOf(document, markup, part), name)
  return read?.kind === 'value' && typeof read.value === 'number' ? read.value : null
}

/**
 * What `text`, a formula of field `fieldId` at any level, works out to for `part` of `markup`,
 * whatever a stronger level gives the object (a row shows its own formula's result). `notUsed`: the
 * field does not reach the object's family.
 */
export function fieldFormulaValue(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markup: PdfMarkup,
  fieldId: string,
  text: string,
  part?: PdfFieldPart,
): { value: PdfFieldValue | null; error?: string; notUsed?: true } {
  const scope = scopeOf(document, markup, part)
  if (part?.row) {
    // A row's variable: its formula runs in the row (OP22).
    const rows = document.records.fields?.find((entry) => entry.id === part.row!.fieldId)
    const variable = rows && rowsVariablesOf(rows).find((entry) => entry.id === fieldId)
    if (rows && variable) {
      if (!reaches(scope, rows)) return { value: null, notUsed: true }
      const reader = rowsReaderAt(scope, rows)
      const row = reader.rows.find((entry) => entry.id === part.row!.rowId)
      if (!row) return { value: null }
      const { value, error } = reader.evaluate(row, variable, text)
      return { value, ...(error ? { error } : {}) }
    }
  }
  const field = fieldDefinition(document, fieldId)
  if (!field) return { value: null }
  if (!reaches(scope, field)) return { value: null, notUsed: true }
  return evaluateFieldFormula(scope, field, text)
}

/**
 * Every field value of `part` of `markup`, by field id: each project field that reaches its family,
 * Repeat, and the measures of its kind (origin `drawing`). Formula defaults run in dependency order;
 * a cycle gives each field in it an `error`. Stream A.
 */
export function fieldValuesOfPart(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markup: PdfMarkup,
  part?: PdfFieldPart,
): Record<string, PdfFieldResolved> {
  const scope = scopeOf(document, markup, part)
  const out: Record<string, PdfFieldResolved> = {}
  // HF7: a hole's values are its holes fields'.
  if (part?.hole) {
    for (const field of listedFields(document))
      if (isHoleField(field) && reaches(scope, field)) out[field.id] = resolveField(scope, field.id)
    return out
  }
  // OP20: a row's values are its variables' and its Repeat.
  if (part?.row) {
    const rows = document.records.fields?.find((entry) => entry.id === part.row!.fieldId)
    for (const variable of rows ? rowsVariablesOf(rows) : [])
      out[variable.id] = rowPartResolved(scope, part.row, variable.id)
    out[REPEAT_FIELD_ID] = rowPartResolved(scope, part.row, REPEAT_FIELD_ID)
    return out
  }
  for (const field of listedFields(document)) {
    if (isHoleField(field) || !reaches(scope, field)) continue
    out[field.id] = resolveField(scope, field.id)
  }
  out[REPEAT_FIELD_ID] = resolveField(scope, REPEAT_FIELD_ID)
  // OP12: each total a Rows field gives this object, as a measure.
  for (const rows of rowsFieldsOf(document.records.fields)) {
    if (!reaches(scope, rows)) continue
    for (const { variableId } of rowsTotalsOfField(rows)) {
      const id = rowsTotalFieldId(rows.id, variableId)
      out[id] = resolveField(scope, id)
    }
  }
  for (const key of measureKeysOf(countRecordOf(markup).kind))
    out[MEASURE_FIELD_IDS[key]] = resolveField(scope, MEASURE_FIELD_IDS[key])
  // VF12: a varying field's least and greatest, once it varies.
  if (scope.record.kind === 'measure-area')
    for (const id of scope.record.geometry.varyingFieldIds ?? [])
      for (const end of ['min', 'max'] as const) {
        const rangeId = varyingRangeFieldId(id, end)
        if (fieldDefinition(document, rangeId)) out[rangeId] = resolveField(scope, rangeId)
      }
  // Edge length by tag (F3, F10), of each tag some edge of the object holds.
  const edgeLengthIds = hasTaggableEdges(scope.record.kind) ? edgeLengthIdsOf(document) : []
  if (edgeLengthIds.length && scope.edges()?.some((edge) => edge.tags))
    for (const id of edgeLengthIds) {
      const whole = fieldValue(document, scope.record, id)
      if (typeof whole.value === 'number' && whole.value > 0) out[id] = resolveField(scope, id)
    }
  // HF10: the holes by each value some hole of an area holds.
  if (scope.record.kind === 'measure-area' && scope.wholeReal()?.holes?.length) {
    const object = part ? scopeOf(document, scope.record, undefined) : scope
    for (const hole of listedFields(document).filter(isHoleField))
      for (const choice of hole.choices ?? [])
        for (const kind of HOLE_MEASURE_KINDS) {
          const id = holeMeasureFieldId(kind, hole.id, choice.id)
          const whole = resolveField(object, id)
          if (typeof whole.value === 'number' && whole.value > 0) out[id] = resolveField(scope, id)
        }
  }
  // VF21: `[Side area]` by each tag some edge of an area holds.
  if (scope.record.kind === 'measure-area' && scope.edges()?.some((edge) => edge.tags))
    for (const id of sideAreaTagIdsOf(document)) {
      const whole = fieldValue(document, scope.record, id)
      if (typeof whole.value === 'number' && whole.value > 0) out[id] = resolveField(scope, id)
    }
  return out
}

/** One part of an object split by fields (F6): where it lies and its share of the object. */
export interface PdfFieldSplitPart {
  part: PdfFieldPart
  /** Its share of the object's quantity, 0 to 1 (as `PdfZoneSplitPart.share`). */
  share: number
  /** Its part of the object's paper measure. */
  paper: PaperMeasure
  /** Its values of the fields split by, by field id. */
  values: Record<string, PdfFieldResolved>
}

/**
 * The fields whose zones can change `fieldIds` for this object (F6, F7, F4): each field a zone may
 * set (not held by hand, not read from the drawing, not opted out), the choice fields that bring
 * them, and what their formula defaults read; in the order met.
 */
function layerFieldsOf(scope: Scope, fieldIds: readonly string[]): string[] {
  const out = new Set<string>()
  const seen = new Set<string>()
  const broughtBy = broughtIndex(scope.document)
  const visit = (fieldId: string): void => {
    if (seen.has(fieldId)) return
    seen.add(fieldId)
    // OP12: a total reads what its rows' formulas read of the object.
    const rowsTotal = rowsTotalOfFieldId(fieldId)
    if (rowsTotal) {
      const rows = scope.document.records.fields?.find((entry) => entry.id === rowsTotal.fieldId)
      for (const name of rows ? rowsTotalOuterNames(rows, rowsTotal.variableId) : []) {
        const read = fieldNamed(scope.document, name)
        if (read) visit(read.id)
      }
      return
    }
    const field = fieldDefinition(scope.document, fieldId)
    if (!field || isMeasureFieldId(fieldId) || !reaches(scope, field)) return
    // A value by hand is the whole object's: its zones do not split it.
    if (directAt(scope, field, 'hand')) return
    if (!skipsPlaces(scope, field)) {
      out.add(fieldId)
      for (const chooser of broughtBy.get(fieldId)?.choosers ?? []) visit(chooser)
    }
    const visitFormula = (formula: PdfFieldFormula) => {
      const result = parsedFormula(formula.text)
      if (!result.ok) return
      for (const name of formulaDependencies(result.ast)) {
        const read = fieldNamed(scope.document, name)
        if (read) visit(read.id)
      }
    }
    const { condition, family } = defaultsOf(scope, fieldId)
    for (const given of [condition, family, field.default])
      if (given?.kind === 'formula') visitFormula(given)
    if (skipsPlaces(scope, field)) return
    // F24: what the formulas of its zones and of what choices bring read splits it too.
    for (const zone of zoneMarkupsOf(scope.document, scope.record.pageId)) {
      const held = zoneFieldValue(zone, fieldId)
      if (isFieldFormula(held)) visitFormula(held)
    }
    for (const formula of broughtBy.get(fieldId)?.formulas ?? []) visitFormula(formula)
  }
  fieldIds.forEach(visit)
  return [...out]
}

/** A key of resolved values: parts with equal values are one. */
const valuesKey = (values: Record<string, PdfFieldResolved>, fieldIds: readonly string[]) =>
  JSON.stringify(fieldIds.map((id) => [values[id]?.value ?? null, values[id]?.notUsed ?? false]))

/**
 * `markup` split into parts by the zones that set any of `fieldIds` (F6; `zone-split.ts`'s clipping,
 * by field in place of by set): one part per combination of values, a part with no zone included.
 * Empty `fieldIds`: one part, the whole object (unless zones of Repeat cut it, below). Readers of
 * quantities per value (Summary, Markups
 * List, the quantity port, Color by) call this. Stream A.
 *
 * Fields set by hand, read from the drawing or opted out of zones do not clip; a choice field that
 * brings one of `fieldIds`, a field a formula default reads, and Repeat (F18: parts of different
 * factors stay apart, so `repeatFactorOf` of a part is its own) do. A count splits by its points,
 * each with its item's values (F17). A part's `zoneIds` are every zone of the parts it joins; its
 * `[Area]` is its own (`fieldValue` of the part reads it). Not a takeoff object: no parts.
 */
export function fieldSplit(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markup: PdfMarkup,
  fieldIds: readonly string[],
): PdfFieldSplitPart[] {
  const record = countRecordOf(markup)
  if (!isTakeoffMarkup(record)) return []
  const plain = copiedOf(markup)?.of ?? markup
  if (plain.kind === 'measure-polylength' && hasCountItemPieces(plain))
    return linearPiecesFieldSplit(document, plain, fieldCopyOf(markup), fieldIds)
  const ids = [...new Set(fieldIds)]
  const whole = scopeOf(document, markup, undefined)
  // F18: Repeat counts per part whatever the split is by, so its zones always clip.
  const layers = layerFieldsOf(whole, [...ids, REPEAT_FIELD_ID])
  const merged = new Map<
    string,
    PdfFieldSplitPart & { holders: Map<string, number>; cells: Set<string> }
  >()
  const add = (
    part: PdfFieldPart,
    paper: PaperMeasure,
    share: number,
    group = '',
    holders: ReadonlyMap<string, number> = new Map(),
  ) => {
    // The cell reads every zone holding most of it (`heldCells`); the part it joins, below, those
    // holding most of the part.
    const own: PdfFieldPart = {
      ...part,
      zoneIds: [...(part.zoneIds ?? []), ...holdingZones(holders, share)],
    }
    const cell = cellKey(part.zoneIds ?? [])
    partPapers.set(own, paper)
    partCells.set(own, { layers, cells: new Set([cell]) })
    const values: Record<string, PdfFieldResolved> = {}
    const scope = scopeOf(document, markup, own)
    for (const fieldId of ids) values[fieldId] = resolveField(scope, fieldId)
    const repeat = resolveField(scope, REPEAT_FIELD_ID).value
    const key = `${group}\n${JSON.stringify(repeat)}\n${valuesKey(values, ids)}`
    const held = merged.get(key)
    if (!held) {
      merged.set(key, {
        part,
        share,
        paper,
        values,
        holders: new Map(holders),
        cells: new Set([cell]),
      })
      return
    }
    held.cells.add(cell)
    // Segments ride in the paper measures (`segmentCount`), which are summed.
    const sum = mergedCells([
      { share: held.share, paper: held.paper, segments: 0 },
      { share, paper, segments: 0 },
    ])
    const zoneIds = [...new Set([...(held.part.zoneIds ?? []), ...(part.zoneIds ?? [])])]
    for (const [id, inside] of holders) held.holders.set(id, (held.holders.get(id) ?? 0) + inside)
    held.part = { ...held.part, zoneIds }
    held.share = sum.share
    held.paper = sum.paper
  }
  // Each part with the zones that hold most of it (`PdfFieldPart.zoneIds`), its paper kept.
  const parts = () =>
    [...merged.values()].map(({ holders, cells, ...entry }): PdfFieldSplitPart => {
      const extra = holdingZones(holders, entry.share).filter(
        (id) => !entry.part.zoneIds?.includes(id),
      )
      const part: PdfFieldPart = extra.length
        ? {
            ...entry.part,
            zoneIds: [...(entry.part.zoneIds ?? []), ...extra],
          }
        : entry.part
      partPapers.set(part, entry.paper)
      partCells.set(part, { layers, cells })
      return { ...entry, part }
    })
  if (record.kind === 'measure-count') {
    // F17: each point with its item's values and the zones it lies in.
    const piece = countItemPieceOf(markup)
    const indexes = piece ? piece.indexes : record.geometry.points.map((_, index) => index)
    const layerSet = new Set(layers)
    for (const index of indexes) {
      const point = record.geometry.points[index]
      const zoneIds = zonesAt(document, record.pageId, point)
        .filter((zone) => zoneFieldIdsOf(zone).some((id) => layerSet.has(id)))
        .map((zone) => zone.id)
      const groupId = countItemGroupOf(record.geometry, index)?.id ?? ''
      add({ zoneIds, pointIndex: index }, { count: 1 }, 1 / indexes.length, groupId)
    }
    return parts()
  }
  // `markup`: a Linear's piece is cut alone, its other segments left out (`steps`).
  for (const cell of heldCells(document, markup, layers))
    add({ zoneIds: cell.zoneIds }, cell.paper, cell.share, '', cell.holders)
  return parts()
}

/**
 * `fieldSplit` of a Linear whose segments hold values, as one record reads it: every piece's parts,
 * each naming its value set (`segmentGroupId`) and its share of the whole Linear. Its paper says
 * which piece it is of, so what it measures (`zonePartQuantities`) reads that piece's values.
 */
function linearPiecesFieldSplit(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  linear: PdfMarkup,
  copy: Readonly<Record<string, string>> | undefined,
  fieldIds: readonly string[],
): PdfFieldSplitPart[] {
  return countItemPieces(linear).flatMap((piece) => {
    const held = countItemPieceOf(piece)
    return fieldSplit(document, markupAsFieldCopy(piece, copy), fieldIds).map((entry) => {
      const part: PdfFieldPart = { ...entry.part, segmentGroupId: held?.groupId ?? '' }
      const paper = paperOfPiece(entry.paper, piece)
      partPapers.set(part, paper)
      const cells = partCells.get(entry.part)
      if (cells) partCells.set(part, cells)
      return { ...entry, part, paper, share: entry.share * (held?.share ?? 1) }
    })
  })
}

/**
 * The cells of `record` split by the zones of `layers`, each with every zone that holds it: its
 * zones of `layers`, then the zones of the other fields given on the page that hold most of it
 * (so a slab inside a Location zone split by Production still reads its Location; a part split
 * evenly between two zones of a field it was not split by reads neither). Read from the finer
 * split by every field given on the page, grouped back by the zones of `layers`.
 */
function heldCells(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  record: PdfMarkup,
  layers: readonly string[],
): {
  zoneIds: string[]
  holders: Map<string, number>
  paper: PaperMeasure
  share: number
}[] {
  const layerSet = new Set(layers)
  const zones = zoneMarkupsOf(document, record.pageId)
  const others = new Set<string>()
  for (const zone of zones)
    for (const id of zoneFieldIdsOf(zone)) if (!layerSet.has(id)) others.add(id)
  if (!others.size)
    return (fieldLayerSplit(document, record, layers) ?? []).map((cell) => ({
      zoneIds: cell.zoneIds,
      holders: new Map(),
      paper: cell.paper,
      share: cell.share,
    }))
  const layerZone = new Set(
    zones
      .filter((zone) => zoneFieldIdsOf(zone).some((id) => layerSet.has(id)))
      .map((zone) => zone.id),
  )
  const fine = fieldLayerSplit(document, record, [...layers, ...others]) ?? []
  const groups = new Map<string, typeof fine>()
  for (const cell of fine) {
    const key = cell.zoneIds
      .filter((id) => layerZone.has(id))
      .sort()
      .join('\n')
    const group = groups.get(key)
    if (group) group.push(cell)
    else groups.set(key, [cell])
  }
  return [...groups.values()].map((cells) => {
    const sum = mergedCells(cells)
    const holders = new Map<string, number>()
    for (const cell of cells)
      for (const id of cell.zoneIds)
        if (!layerZone.has(id)) holders.set(id, (holders.get(id) ?? 0) + cell.share)
    return {
      zoneIds: cells[0].zoneIds.filter((id) => layerZone.has(id)),
      holders,
      paper: sum.paper,
      share: sum.share,
    }
  })
}

/** The zones among `holders` (zone id → share held) holding more than half of `share`. */
const holdingZones = (holders: ReadonlyMap<string, number>, share: number): string[] =>
  [...holders].filter(([, held]) => held > share / 2).map(([id]) => id)

/**
 * The default a condition (`typeId`) gives field `fieldId`, its own over its family's, and which
 * one gave it; null: neither (F5 levels 5 and 6). Stream A.
 */
export function conditionFieldDefault(
  document: Pick<PdfDocument, 'records'>,
  typeId: string,
  fieldId: string,
): { default: PdfFieldDefault; from: 'condition' | 'family' } | null {
  const type = document.records.measurementTypes.find((entry) => entry.id === typeId)
  if (!type) return null
  const folders = folderChain(document.records.takeoffFolders, type.folderId)
  const { condition, family } = defaultsOf({ type, folders }, fieldId)
  if (condition) return { default: condition, from: 'condition' }
  return family ? { default: family, from: 'family' } : null
}

/**
 * Why `text` cannot be the formula default of field `fieldId` (F4): an unknown name, a value of the
 * wrong kind, or a cycle, the message naming the fields ("Volume reads Depth, which reads Volume.");
 * null when it can. `typeId` scopes the fields and measures a condition's formula may read. Stream A.
 *
 * F24, F25: the check of a formula at any level, Repeat and fields the drawing reads refused
 * (`fieldFormulaBlock`), a formula naming its own field refused, a literal result none of a choice
 * field's choices refused. Cycles run through defaults and through the formulas of zones and of what
 * choices bring. `everywhere` (a zone's or a brought formula, which reach many conditions): through
 * every condition's and family's default, not one condition's. The resolver holds it per part
 * (`error`), since a part may lie in no such zone.
 */
export function fieldFormulaRefusal(
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
  text: string,
  typeId?: string,
  options?: {
    everywhere?: boolean
    /** The text already saved at this place: the unit rule refuses only what is newly typed. */
    saved?: string
  },
): string | null {
  const field = fieldDefinition(document, fieldId)
  const name = field?.name ?? fieldId
  if (isMeasureFieldId(fieldId)) return `${name} is read from the drawing.`
  const block = field && fieldFormulaBlock(field)
  if (block) return block
  if (!text.trim()) return `${name} needs a formula.`
  const result = parsedFormula(text)
  if (!result.ok) return result.error
  const type = typeId
    ? document.records.measurementTypes.find((entry) => entry.id === typeId)
    : undefined
  const folders = folderChain(document.records.takeoffFolders, type?.folderId)
  // The names each field's formula reads, where `typeId` would work it out: `text` for `fieldId`.
  const readsOf = (id: string): string[] => {
    if (id === fieldId) return formulaDependencies(result.ast)
    return fieldReadsOf(document, id, { type, folders }, options?.everywhere)
  }
  const list = document.records.fields
  for (const read of formulaDependencies(result.ast)) {
    const problem = rowsReadProblem(list, read)
    if (problem) return `${name}: ${problem}`
  }
  for (const read of formulaDependencies(result.ast))
    if (
      !fieldNamed(document, read) &&
      !isRealMeasureName(read) &&
      !isSizeName(read) &&
      !isLevelValueName(read) &&
      !isTagReadName(document, read) &&
      !isPortMeasureName(document, read)
    )
      return `${name} reads [${read}], which is no field.`
  // HF9: a hole's formula reads no total by value, which would read it.
  if (field && isHoleField(field))
    for (const read of formulaDependencies(result.ast))
      if (isHoleValueMeasureName(read)) return holeFormulaTotalMessage(name, read)
  // A text result for a field that holds a number or yes/no.
  if (field && field.kind !== 'choice' && result.ast.type === 'text')
    return `${name} needs ${field.kind === 'boolean' ? 'yes or no' : 'a number'}, not text.`
  // F25: a literal result (a branch of `if` too) that is none of the choices.
  if (field?.kind === 'choice')
    for (const literal of literalResults(result.ast)) {
      const refusal = fieldChoiceResultRefusal(field, literal)
      if (refusal) return refusal
    }
  // A cycle through `fieldId`: a path of reads from it back to it.
  const path: string[] = [fieldId]
  const seen = new Set<string>()
  const back = (id: string): boolean => {
    for (const read of readsOf(id)) {
      const next = fieldNamed(document, read)
      if (!next) continue
      if (next.id === fieldId) {
        path.push(fieldId)
        return true
      }
      if (seen.has(next.id)) continue
      seen.add(next.id)
      path.push(next.id)
      if (back(next.id)) return true
      path.pop()
    }
    return false
  }
  if (back(fieldId)) return cycleMessage(path.map((id) => nameOfField(document, id)))
  // PO32, PO35: refused as it is typed. Text already saved here keeps reading (`options.saved`).
  if (options?.saved === text) return null
  const units = fieldFormulaUnitCheck(document, text, typeId, fieldId)
  return units && !units.ok ? units.error : null
}

/**
 * Why `text` cannot be a formula of variable `variableId` of Rows field `fieldId` (OP22, test case
 * 40): a parse error, the variable reading itself through its own formulas, a name that is nothing,
 * a total it cannot read, a cycle through the object's fields, or what the unit rule refuses (PO32).
 * Null when it can.
 */
export function rowsVariableFormulaRefusal(
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
  variableId: string,
  text: string,
  typeId?: string,
  options?: { saved?: string },
): string | null {
  const rows = document.records.fields?.find((entry) => entry.id === fieldId)
  if (!rows || !isRowsField(rows)) return null
  const variable = rowsVariablesOf(rows).find((entry) => entry.id === variableId)
  const name = variable?.name ?? variableId
  if (!text.trim()) return `${name} needs a formula.`
  const result = parsedFormula(text)
  if (!result.ok) return result.error
  const reads = formulaDependencies(result.ast)
  if (reads.some((read) => categoryKey(read) === categoryKey(name)))
    return cycleMessage([name, name])
  const { variables, outer } = rowsNamesRead(rows, reads)
  if (variable && variables.some((entry) => entry.id === variable.id))
    return `${name} would read itself through another variable.`
  for (const read of outer) {
    const problem = rowsReadProblem(document.records.fields, read)
    if (problem) return `${name}: ${problem}`
    if (
      !fieldNamed(document, read) &&
      !isRealMeasureName(read) &&
      !isSizeName(read) &&
      !isLevelValueName(read) &&
      !isTagReadName(document, read) &&
      !isPortMeasureName(document, read)
    )
      return `${name} reads [${read}], which is no field.`
  }
  // A cycle: a path from what it reads of the object back to a total that reads this variable.
  const type = typeId
    ? document.records.measurementTypes.find((entry) => entry.id === typeId)
    : undefined
  const folders = folderChain(document.records.takeoffFolders, type?.folderId)
  const readsThis = (id: string) => {
    const total = rowsTotalOfFieldId(id)
    if (!total || total.fieldId !== rows.id) return false
    const of = rowsVariablesOf(rows).find((entry) => entry.id === total.variableId)
    return (
      !!of &&
      (of.id === variableId ||
        rowsNamesRead(rows, [of.name]).variables.some((entry) => entry.id === variableId))
    )
  }
  const path: string[] = [rowsTotalName(rows, name)]
  const seen = new Set<string>()
  const back = (names: readonly string[]): boolean => {
    for (const read of names) {
      const next = fieldNamed(document, read)
      if (!next) continue
      if (readsThis(next.id)) {
        path.push(next.name)
        return true
      }
      if (seen.has(next.id)) continue
      seen.add(next.id)
      path.push(next.name)
      if (back(fieldReadsOf(document, next.id, { type, folders }, true))) return true
      path.pop()
    }
    return false
  }
  if (back(outer)) return cycleMessage(path)
  if (options?.saved === text) return null
  const kinds = formulaReadKinds<
    Pick<PdfField, 'id' | 'kind' | 'quantity'> & { default?: PdfFieldDefault }
  >(
    (read) => rowsVariableNamed<PdfRowsVariable>(rows, read) ?? fieldNamed(document, read),
    (entry) => (entry.default?.kind === 'formula' ? entry.default.text : undefined),
    { isTagRead: (read) => isTagReadName(document, read) },
  )
  const units = checkFormulaUnits(result.ast as FormulaNode, kinds)
  return units.ok ? null : units.error
}

/**
 * The problem of a name of a formula outside a row that reads something of a Rows field (OP22, OP42,
 * test cases 16 and 18): a total it cannot read, the field by its bare name, or a variable by its own.
 * Null: no such problem. A variable's name also held by a field or a measure reads that (test case 17).
 */
export function rowsReadProblem(
  list: readonly PdfField[] | undefined,
  name: string,
): string | null {
  const total = rowsTotalNamed<PdfRowsVariable, PdfField>(list, name)
  if (total) return 'problem' in total ? total.problem : null
  const key = categoryKey(name)
  const named = list?.find((entry) => categoryKey(entry.name) === key)
  if (named) return isRowsField(named) ? rowsBareReadMessage(named) : null
  if (isRealMeasureName(name) || isSizeName(name)) return null
  if ((Object.values(MEASURE_FIELD_NAMES) as string[]).some((each) => categoryKey(each) === key))
    return null
  if (categoryKey(REPEAT_FIELD.name) === key || categoryKey(DRAWN_AS_FIELD_NAME) === key)
    return null
  const holder = rowsFieldHolding(list, name)
  return holder ? rowsVariableOutsideMessage(holder, name.trim()) : null
}

/**
 * The names field `id`'s formulas read where `at` would work them out (`everywhere`: through every
 * condition's and family's default): its defaults, zones' and what choices bring; a total, what its
 * rows read of the object. A cycle's path goes through these.
 */
function fieldReadsOf(
  document: Pick<PdfDocument, 'records'>,
  id: string,
  at: Pick<Scope, 'type' | 'folders'>,
  everywhere?: boolean,
): string[] {
  const rowsTotal = rowsTotalOfFieldId(id)
  if (rowsTotal) {
    const rows = document.records.fields?.find((entry) => entry.id === rowsTotal.fieldId)
    return rows ? rowsTotalOuterNames(rows, rowsTotal.variableId) : []
  }
  // HF9: a hole's measure by value reads what its holes hold.
  const hole = holeMeasureOfFieldId(id)
  if (hole) {
    const holes = (document.records.fields ?? []).filter(isHoleField)
    const named = 'fieldId' in hole ? holes.filter((field) => field.id === hole.fieldId) : holes
    return named.map((field) => field.name)
  }
  const { condition, family } = defaultsOf(at, id)
  const given: unknown[] = everywhere
    ? [
        fieldDefinition(document, id)?.default,
        ...document.records.measurementTypes.map((entry) => entry.fieldDefaults?.[id]),
        ...document.records.takeoffFolders.map((folder) => folder.family?.fieldDefaults?.[id]),
      ]
    : [condition ?? family ?? fieldDefinition(document, id)?.default]
  for (const markup of document.records.markups)
    if (markup.kind === 'zone') given.push(zoneFieldValue(markup, id))
  for (const chooser of document.records.fields ?? [])
    for (const choice of chooser.choices ?? []) given.push(choice.brings?.[id])
  return given.filter(isFieldFormula).flatMap((formula) => {
    const other = parsedFormula(formula.text)
    return other.ok ? formulaDependencies(other.ast) : []
  })
}

/**
 * What `text` works out to in `document`'s fields (PO32), for a condition `typeId` where given; null
 * for text that does not parse. `{ ok: false }` is what the unit rule refuses (PO35): a formula saved
 * that way keeps reading, and only a typed one is refused. The formula of field `fieldId`, where it is
 * a work item (WE29), is checked in the `workItem` mode: what converts is not refused, and a result of
 * another dimension than the work item's unit is (`checkWorkItemFormulaUnits`).
 */
export function fieldFormulaUnitCheck(
  document: Pick<PdfDocument, 'records'>,
  text: string,
  typeId?: string,
  fieldId?: string,
): FormulaUnitCheck | null {
  const result = parsedFormula(text)
  if (!result.ok) return null
  const type = typeId
    ? document.records.measurementTypes.find((entry) => entry.id === typeId)
    : undefined
  const folders = folderChain(document.records.takeoffFolders, type?.folderId)
  const own = fieldId ? fieldDefinition(document, fieldId) : undefined
  if (own?.workItem)
    return checkWorkItemFormulaUnits(
      result.ast as FormulaNode,
      workItemReadKinds({ document: document as Scope['document'], type, folders }),
      { quantity: own.quantity, unit: own.unit },
    )
  const kinds = formulaReadKinds(
    (name) => fieldNamed(document, name),
    (field) => {
      const { condition, family } = defaultsOf({ type, folders }, field.id)
      const given = condition ?? family ?? field.default
      return given?.kind === 'formula' ? given.text : undefined
    },
    { isTagRead: (name) => isTagReadName(document, name) },
  )
  return checkFormulaUnits(result.ast as FormulaNode, kinds)
}

/** The text literals a formula can result in: itself, or the branches of `if` (`? :` reads as it). */
function literalResults(ast: FormulaNode): string[] {
  if (ast.type === 'text') return ast.value.trim() ? [ast.value] : []
  if (ast.type === 'call' && ast.fn === 'if')
    return ast.args.slice(1).flatMap((branch) => literalResults(branch))
  return []
}

/** How the origin of a value at a level reads after "From …" (F7: "From High bay (zone)"). */
const LEVEL_WORDS: Readonly<Record<PdfFieldLevel, string>> = {
  item: 'item',
  hand: 'by hand',
  zone: 'zone',
  view: 'view',
  condition: 'condition',
  family: 'family',
  default: 'field default',
}

/** How a level reads as the one below ("condition says 3.2 m"). */
const BELOW_WORDS: Readonly<Record<PdfFieldOrigin, string>> = {
  item: 'item',
  hand: 'hand',
  zone: 'zone',
  view: 'view',
  condition: 'condition',
  family: 'family',
  default: 'field default',
  drawing: 'drawing',
}

/** A zone's name in an origin: its label (`zoneFieldsLabel`, stream C), else its id. */
function zoneNameOf(document: Pick<PdfDocument, 'records'>, zoneId: string): string {
  const zone = document.records.markups.find(
    (markup): markup is PdfZoneMarkup => markup.kind === 'zone' && markup.id === zoneId,
  )
  return (zone && zoneFieldsLabel(document, zone)) || zoneId
}

/**
 * The origin text of a resolved value (F5, F7): "From zone Podium", "From High bay (zone)",
 * "Condition default", "(drawing)". Shown by the Inspector, the bar and the tooltips. Stream A.
 *
 * The value below follows when there is one ("From zone High bay · condition says 3.2 m"); a
 * formula default says so ("Condition default (formula)"); an error is the text itself.
 */
export function fieldOriginText(
  document: Pick<PdfDocument, 'records'>,
  resolved: PdfFieldResolved,
): string {
  if (resolved.notUsed) return 'Not used by this family'
  if (resolved.error) return resolved.error
  // OP12: a total comes from the object's rows, not from the drawing.
  if (rowsTotalOfFieldId(resolved.fieldId)) return 'From rows'
  // VF9, VF29, VF4: a varying field reads from the drawing, and says what it still needs.
  if (resolved.varying)
    return resolved.varying === 'complete'
      ? 'From drawing'
      : resolved.varying === 'needs-fold'
        ? 'From drawing · off one plane: set a fold'
        : resolved.varying === 'needs-scale'
          ? 'From drawing · its slope arrow needs a scale'
          : resolved.varying === 'below-zero'
            ? 'From drawing · reads below 0'
            : 'From drawing · needs more values'
  if (resolved.origin === 'drawing') return '(drawing)'
  if (!resolved.origin) return NO_ZONE_LABEL
  const origin: PdfFieldLevel = resolved.origin
  let text = resolved.broughtBy
    ? `From ${resolved.broughtBy.choice} (${LEVEL_WORDS[origin]})`
    : origin === 'zone' && resolved.zoneId
      ? `From zone ${zoneNameOf(document, resolved.zoneId)}`
      : resolved.segment
        ? 'Segment value'
        : ORIGIN_TEXTS[origin]
  if (resolved.formula !== undefined && !resolved.broughtBy) text += ' (formula)'
  const below = resolved.below
  if (below?.origin) {
    const value = fieldValueText(document, resolved.fieldId, below.value)
    text += ` · ${BELOW_WORDS[below.origin]} says ${value}`
  }
  if (resolved.levelSource) text = `${text} · ${resolved.levelSource}`
  return text
}

/** How a direct value's origin reads. */
const ORIGIN_TEXTS: Readonly<Record<PdfFieldLevel, string>> = {
  item: 'Item value',
  hand: 'Set by hand',
  zone: 'From zone',
  view: 'From view',
  condition: 'Condition default',
  family: 'Family default',
  default: 'Field default',
}

// ── The chain and the marks (F26, F27, F29, F32) ────────────────────────────────────────────────

/** `text` with each name it reads replaced by the value it reads there, as a row writes it (F27). */
function filledFormula(scope: Scope, text: string): string {
  let out = text
  const names = scanFormula(text, FIELD_FORMULA_SYNTAX).filter((token) => token.kind === 'name')
  for (const token of names.reverse()) {
    const name = token.name ?? ''
    const field = fieldNamed(scope.document, name)
    let written: string | undefined
    // A total as the part reads it: a filter, its share.
    const total = rowsTotalRead(scope, name)
    if (total && field)
      written =
        total.kind === 'value' && typeof total.value === 'number'
          ? fieldValueText(scope.document, field.id, total.value)
          : NO_ZONE_LABEL
    else if (field) {
      const read = resolveField(scope, field.id)
      written = read.notUsed ? NO_ZONE_LABEL : fieldValueText(scope.document, field.id, read.value)
    } else if (isRealMeasureName(name)) {
      const real = scope.partReal()
      const value = real ? realMeasureNamed(real, name) : undefined
      written = value === undefined ? NO_ZONE_LABEL : plainNumber(value)
    }
    if (written !== undefined) out = out.slice(0, token.from) + written + out.slice(token.to)
  }
  return out
}

/** One entry of a chain from what a level gives. */
function chainEntry(scope: Scope, candidate: Candidate, used: boolean): PdfFieldChainEntry {
  return {
    origin: candidate.origin,
    given: true,
    value: candidate.value,
    used,
    ...(candidate.broughtBy ? { broughtBy: candidate.broughtBy } : {}),
    ...(candidate.zoneId
      ? { zoneId: candidate.zoneId, zoneName: zoneNameOf(scope.document, candidate.zoneId) }
      : {}),
    ...(candidate.formula !== undefined
      ? { formula: candidate.formula, filled: filledFormula(scope, candidate.formula) }
      : {}),
    ...(candidate.error ? { error: candidate.error } : {}),
  }
}

/**
 * Every level of field `fieldId` for `part` of `markup` (F27): the order's seven strongest first,
 * each with what it gives, the one the part takes `used`, formulas with their numbers filled in, and
 * under a level's direct value what a choice brings there. A value that differs by part (no `part`
 * asked) lists its `parts`. A measure, a field that is gone or does not reach the family: no levels.
 */
export function fieldValueChain(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markup: PdfMarkup,
  fieldId: string,
  part?: PdfFieldPart,
): PdfFieldChain {
  const scope = scopeOf(document, markup, part)
  // A row's variable has one place of values, the row, shown by its cell (`field-rows.ts`).
  if (part?.row)
    return {
      fieldId,
      name: fieldId,
      resolved: rowPartResolved(scope, part.row, fieldId),
      levels: [],
    }
  const resolved = resolveField(scope, fieldId)
  const field = fieldDefinition(document, fieldId)
  const chain: PdfFieldChain = { fieldId, name: field?.name ?? fieldId, resolved, levels: [] }
  if (!field || resolved.notUsed || isMeasureFieldId(fieldId)) return chain
  // What the part takes is `resolved`, worked out with the field in progress (a cycle shows there).
  let usedOpen = resolved.origin !== null
  const useIt = (candidate: Candidate): Candidate => {
    if (!usedOpen) return candidate
    const { error: _error, ...rest } = candidate
    return {
      ...rest,
      value: resolved.value,
      ...(resolved.error ? { error: resolved.error } : {}),
    }
  }
  for (const level of FIELD_LEVELS) {
    const direct = directAt(scope, field, level)
    const brought = broughtAt(scope, field, level)
    if (!direct && !brought) {
      chain.levels.push({ origin: level, given: false, value: null, used: false })
      continue
    }
    for (const candidate of [
      direct ? candidateOfDirect(scope, field, level, direct) : undefined,
      brought,
    ]) {
      if (!candidate) continue
      chain.levels.push(chainEntry(scope, useIt(candidate), usedOpen))
      usedOpen = false
    }
  }
  if (part) return chain
  const split = fieldSplit(document, markup, [fieldId])
  if (split.length > 1)
    chain.parts = split.map((entry) => {
      const own = entry.values[fieldId]
      return {
        part: entry.part,
        share: entry.share,
        resolved: own,
        ...(own.zoneId ? { zoneName: zoneNameOf(document, own.zoneId) } : {}),
        ...(own.formula !== undefined
          ? { filled: filledFormula(scopeOf(document, markup, entry.part), own.formula) }
          : {}),
      }
    })
  return chain
}

/**
 * A value's source mark (F26, F32): lock, dot, zone or view icon, ƒ, in that order; none for a plain
 * default. A zone's own formula is `place`; a default's formula that reads a zone's value `formula`.
 */
export function fieldSourceMark(
  resolved: PdfFieldResolved,
  field: Pick<PdfField, 'readOnly'> | null | undefined,
): PdfFieldSourceMark | null {
  if (resolved.notUsed) return null
  if (resolved.origin === 'drawing') return 'drawing'
  if (field?.readOnly) return 'lock'
  switch (resolved.origin) {
    case 'item':
    case 'hand':
      return 'hand'
    case 'zone':
    case 'view':
      return 'place'
    case 'condition':
    case 'family':
    case 'default':
      return resolved.formula !== undefined ? 'formula' : null
    default:
      return null
  }
}

/**
 * A selection's mark (F29): objects sharing one source show its mark, even with differing values;
 * else `{ count }` for "3 sources", the breakdown in the chain. A source is what the mark tells apart
 * (two zones are one source, the zone icon), and none (a plain default) counts as one.
 */
export function mixedSourceMark(
  resolveds: readonly PdfFieldResolved[],
  field: Pick<PdfField, 'readOnly'> | null | undefined,
): PdfFieldMixedMark {
  const marks = new Set(resolveds.map((resolved) => fieldSourceMark(resolved, field)))
  if (marks.size <= 1) return marks.values().next().value ?? null
  return { count: marks.size }
}

/** The measure format values are written in: the first page scale's, else feet and inches. */
export function documentFormat(document: Pick<PdfDocument, 'records'>): PdfMeasureFormat {
  const calibrations = document.records.calibrations
  return (
    (calibrations.find((calibration) => !calibration.region) ?? calibrations[0])?.format ??
    FALLBACK_FORMAT
  )
}

/** As `defaultMeasureFormat('imperial')` (`factory.ts`), the fallback of `fallbackMeasureFormat`. */
const FALLBACK_FORMAT: PdfMeasureFormat = Object.freeze({
  length: { units: 'imperial', imperialDenominator: 16 },
  areaUnit: 'ft2',
  areaDecimals: 2,
  volumeUnit: 'ft3',
  volumeDecimals: 2,
  angleDecimals: 1,
  slopeFormat: 'rise-12',
}) as PdfMeasureFormat

const plainNumber = (value: number): string => String(Number(value.toFixed(6)))

const shownUnits = new WeakMap<object, Map<string, FieldShownUnit | null>>()

/**
 * What a held number of `field` reads as: its own quantity, or for a number field with no unit what
 * `formula`, the formula it follows, works out to (PO32 to PO34). A label unit (lb, %) stays a label.
 */
export function fieldShownUnit(
  document: Pick<PdfDocument, 'records'>,
  field: PdfField,
  formula?: string,
  typeId?: string,
): FieldShownUnit | null {
  if (field.quantity || field.kind !== 'number') return fieldOwnShownUnit(field)
  if (field.unit || !formula) return null
  // A list asks for every cell: once per formula and condition until the records change.
  let known = shownUnits.get(document.records)
  if (!known) shownUnits.set(document.records, (known = new Map()))
  const key = `${typeId ?? ''}\n${formula}`
  const held = known.get(key)
  if (held !== undefined) return held
  const check = fieldFormulaUnitCheck(document, formula, typeId)
  const shown =
    !check?.ok || check.unit === 'unknown'
      ? null
      : formulaShownUnit(check.unit, documentFormat(document))
  known.set(key, shown)
  return shown
}

/**
 * `fieldShownUnit` of one object's value: the formula it reads (`formula`, `PdfFieldResolved.formula`),
 * else under a typed value the default it follows, the condition's or family's before the field's.
 */
export function fieldMarkupShownUnit(
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  fieldId: string,
  formula?: string,
): FieldShownUnit | null {
  const field = fieldDefinition(document, fieldId)
  if (!field) return null
  if (field.quantity || field.kind !== 'number') return fieldOwnShownUnit(field)
  if (field.unit) return null
  const typeId = 'typeId' in markup && typeof markup.typeId === 'string' ? markup.typeId : undefined
  const given =
    (typeId && conditionFieldDefault(document, typeId, fieldId)?.default) || field.default
  return fieldShownUnit(
    document,
    field,
    formula ?? (given?.kind === 'formula' ? given.text : undefined),
    typeId,
  )
}

/** One object's resolved value as text, in what its formula works out to where it has no unit. */
export const fieldResolvedText = (
  document: Pick<PdfDocument, 'records'>,
  markup: PdfMarkup,
  fieldId: string,
  resolved: Pick<PdfFieldResolved, 'value' | 'formula'>,
): string =>
  fieldValueText(
    document,
    fieldId,
    resolved.value,
    fieldMarkupShownUnit(document, markup, fieldId, resolved.formula),
  )

/**
 * A value as text for rows and labels ("6 m", "Podium", "Yes", "L3, L4"). Stream A. `shown`: what a
 * number with no quantity of its own reads as (`fieldShownUnit`).
 */
export function fieldValueText(
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
  value: PdfFieldValue | null,
  shown?: FieldShownUnit | null,
): string {
  if (value === null) return NO_ZONE_LABEL
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  // OP20: rows read as how many; a choice list as its names.
  if (isFieldRowsValue(value) && fieldDefinition(document, fieldId)?.kind === 'rows')
    return value.length ? `${value.length} ${value.length === 1 ? 'row' : 'rows'}` : 'No rows'
  if (Array.isArray(value)) return value.length ? fieldChoiceNames(value).join(', ') : NO_ZONE_LABEL
  if (typeof value === 'string') return value
  const field = fieldDefinition(document, fieldId)
  const format = documentFormat(document)
  if (shown && !field?.quantity && field?.kind === 'number')
    return fieldShownText(value, shown, format)
  const measure = measureKeyOf(fieldId)
  if (measure) {
    if (field?.quantity === 'count') return plainNumber(value)
    return field?.quantity === 'area'
      ? formatMeasureArea(value, format)
      : formatMeasureLength(value, format)
  }
  if (field?.kind === 'length') return formatMeasureLength(value, format)
  if (field?.kind === 'number') {
    switch (field.quantity) {
      case 'length':
        return formatMeasureLength(value, format)
      case 'area':
        return formatMeasureArea(value, format)
      case 'volume':
        return formatMeasureVolume(value, format)
      default:
        return field.unit ? `${plainNumber(value)} ${field.unit}` : plainNumber(value)
    }
  }
  return plainNumber(value)
}
