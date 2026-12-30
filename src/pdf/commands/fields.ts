/**
 * Writing field values by hand (stream F): on objects (level 2), on a count's items (level 1,
 * through item groups as `CNT-2`'s) and on edges (F10). Each write and each Reset is one undo step;
 * Reset steps one level down by removing the value held at the target's level. Measures are
 * read-only (F3) and fields the drawing reads are refused on items (F17). Zones are written by
 * stream C (`setZoneFieldMutation`, `commands/zones.ts`), defaults by stream H
 * (`setFieldDefaultMutation`, `commands/field-list.ts`).
 *
 * What a target holds: an object its `fields`, items their group's `fields` (`PdfCountItemGroup`,
 * grouped as every item value is, `countGeometryWithItemValues`), an edge its start vertex's
 * `fields` (`PdfMeasureVertex`), a Linear's picked segments as below. A value is held as its field's kind says (F1, F11): a number, a
 * length in mm above zero, yes/no, a choice's name as the field spells it, and for a field with
 * several values (copies, like Levels; tags, like edge tags) a `string[]`, which replaces what the
 * target held; an empty list is Reset. A choice name the field lacks becomes one of its choices
 * (F16, stream H's `addFieldChoiceMutation`) in the same undo step.
 *
 * Refused: nothing to write, a markup that is gone, a locked one, a kind that holds no values by
 * hand (a zone's are `zoneFields`), a field that is gone, a measure, a field that does not apply to
 * the target (objects against edges, U3), that does not reach the object's family (U1) or its
 * drawing kind (stream H's `fieldsInContext`), a read-only field (F23), and a value of the wrong kind. Reset is refused only
 * for a measure: a value that no longer counts can always be cleared (U5).
 *
 * Segments of a Linear, written by field: a tags field and an edges-only field to the edge
 * (`vertex.fields`, tags and edge values never split quantities); any other field to the segment
 * (`vertex.segment`, decision 8, `linearWithSegmentValues`), removing the `both` copy the edge
 * held. What a segment cannot hold is refused (`segmentFieldRefusal`: Waste, what the drawing
 * reads). Reset clears both. Writing a Linear's own values normalizes it, since a segment may now
 * equal them or the segments fold.
 */
import type { HistoryMutation } from '../../shell/history/document-history'
import {
  countGeometryWithItemValues,
  type PdfCountItemOwnValues,
  sameFieldValue,
} from '../model/count-geometry'
import type { PdfDocument } from '../model/document'
import {
  COUNTS_AS_FIELD_ID,
  fieldAllowsNegative,
  isPlacementField,
  OFFSET_FIELD_ID,
  PLACEMENT_FIELD_ID,
  SIDE_SLOPE_FIELD_ID,
} from '../../project-records/fixed-fields'
import { isVolumeFieldName } from '../measure/quantities'
import { fixedFieldOf, type PdfSizeRecords } from '../model/condition-inputs'
import {
  hasTaggableEdges,
  isEdgeOf,
  mappedEdgeFieldGeometry,
  type PdfEdgeRef,
  type PdfEdgeTagMarkup,
} from '../model/edge-tags'
import {
  fieldReadOnlyMessage,
  isBuiltInFieldId,
  isFieldNames,
  isMeasureFieldId,
  REPEAT_FIELD_ID,
  type PdfField,
  type PdfFieldRow,
  type PdfFieldValue,
  type PdfFieldValues,
} from '../model/field'
import { rowsValueRefusal } from '../model/field-validation'
import { rowsChoiceNamed } from '../model/rows-field'
import type { PdfMarkup, PdfMeasurementMarkup } from '../model/markup'
import {
  linearOwnRead,
  linearWithSegmentValues,
  type PdfLinearMarkup,
  segmentFieldRefusal,
} from '../model/linear-segments'
import { isTakeoffKind } from '../model/takeoff'
import { categoryKey } from '../model/zone'
import { fieldContextOf, fieldOf, fieldReachesMarkup, fieldsInContext } from '../takeoff/field-list'
import { addFieldChoiceMutation } from './field-list'
import {
  type MarkupCommandOptions,
  markupById,
  markupCommandId,
  markupCommandTime,
  refuse,
  refuseLocked,
  renormalizeLinearSegments,
  setMarkupGeometriesMutation,
} from './markups'

/**
 * Where a value by hand is held: objects, some items of one count, edges of one object, or segments
 * of one Linear (by the index of the vertex each starts from).
 */
export type PdfFieldTarget =
  | { kind: 'markups'; ids: readonly string[] }
  | { kind: 'items'; markupId: string; pointIndexes: readonly number[] }
  | { kind: 'edges'; markupId: string; edges: readonly PdfEdgeRef[] }
  | { kind: 'segments'; markupId: string; segmentIndexes: readonly number[] }

export const FIELD_NOTHING_MESSAGE = 'Select takeoff objects, items or edges to give them values.'
export const FIELD_NO_VALUES_MESSAGE = 'Name a field to set.'
export const FIELD_GONE_MESSAGE = 'That field no longer exists.'
export const FIELD_NOT_TAKEOFF_MESSAGE =
  'Only Linear, Area, Perimeter and Count objects hold field values.'
export const FIELD_ZONE_MESSAGE = 'A zone’s values are set with the zone, in its Fields.'
export const FIELD_NOT_COUNT_MESSAGE = 'Only a count’s items hold their own values.'
export const FIELD_NO_ITEMS_MESSAGE = 'Pick items of the count first.'
export const FIELD_EDGE_KINDS_MESSAGE = 'Only Area, Perimeter and Linear edges hold field values.'
export const FIELD_EDGE_GONE_MESSAGE = 'An edge no longer exists.'
export const FIELD_NO_EDGES_MESSAGE = 'Pick edges first.'
export const FIELD_NOT_LINEAR_MESSAGE = 'Only a Linear’s segments hold their own values.'
export const FIELD_NO_SEGMENTS_MESSAGE = 'Pick segments of the Linear first.'
export const FIELD_SEGMENT_GONE_MESSAGE = 'A segment no longer exists.'
export const fieldMeasureMessage = (name: string): string =>
  `${name} comes from the drawing and cannot be set. Define a field whose default is [${name}] to set another number.`
export const fieldNotEdgesMessage = (name: string): string =>
  `${name} does not apply to edges. Turn on edges for it in the Fields dialog first.`
export const fieldNotObjectsMessage = (name: string): string =>
  `${name} applies to edges only. Pick edges to give it a value.`
export const fieldDrawingReadsMessage = (name: string): string =>
  `The drawing reads ${name}, so it stays the count’s: items cannot hold their own.`
export const fieldWholeObjectMessage = (name: string): string =>
  `${name} stays on the whole object, not on its items.`
export const fieldNotUsedMessage = (name: string): string =>
  `${name} is not used by this family. Change its Used by in the Fields dialog first.`
export const fieldNotThisKindMessage = (name: string): string =>
  `${name} does not apply to this kind of takeoff.`
export const fieldOneValueMessage = (name: string): string =>
  `${name} takes one value. Turn on several values for it in the Fields dialog first.`
export const fieldValueKindMessage = (
  field: Pick<PdfField, 'id' | 'name' | 'kind' | 'templateLink'>,
): string => {
  switch (field.kind) {
    case 'number':
      return `${field.name} needs a number.`
    case 'length':
      return fieldAllowsNegative(field)
        ? `${field.name} needs a length.`
        : `${field.name} needs a length above zero.`
    case 'boolean':
      return `${field.name} needs yes or no.`
    case 'choice':
      return `${field.name} needs one of its choices.`
    case 'rows':
      return `${field.name} needs its rows.`
  }
}
export const REPEAT_VALUE_MESSAGE = 'Repeat needs a whole number of 1 or more.'

/** What a target holds a field for, as `PdfFieldContext.target` names it. */
type TargetSide = 'objects' | 'edges'

/** The name of a choice `name` of `field` as the field spells it, if it has the choice. */
const choiceSpelled = (field: PdfField, name: string): string | undefined =>
  field.choices?.find((choice) => categoryKey(choice.name) === categoryKey(name))?.name

/**
 * `value` as `field` holds it, or null for "nothing" (an empty list: Reset). Choice names are
 * spelled as the field spells them; a new one is added to the field (F16) through `addChoice`.
 * Refuses a value of the wrong kind.
 */
function heldValue(
  field: PdfField,
  value: PdfFieldValue,
  addChoice: (name: string) => void,
): PdfFieldValue | null {
  if (field.id === REPEAT_FIELD_ID) {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1)
      refuse(REPEAT_VALUE_MESSAGE)
    return value
  }
  switch (field.kind) {
    case 'rows':
      return heldRows(field, value)
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) refuse(fieldValueKindMessage(field))
      return value
    case 'length':
      // TP5: only Offset goes to zero or below, by hand as a zero says "no offset here".
      if (
        typeof value !== 'number' ||
        !Number.isFinite(value) ||
        (value <= 0 && !fieldAllowsNegative(field))
      )
        refuse(fieldValueKindMessage(field))
      return value
    case 'boolean':
      if (typeof value !== 'boolean') refuse(fieldValueKindMessage(field))
      return value
    case 'choice': {
      const names = typeof value === 'string' ? [value] : isFieldNames(value) ? value : null
      if (!names || names.some((name) => !name.trim())) refuse(fieldValueKindMessage(field))
      const seen = new Set<string>()
      const spelled: string[] = []
      for (const name of names) {
        const key = categoryKey(name)
        if (seen.has(key)) continue
        seen.add(key)
        let held = choiceSpelled(field, name)
        if (held === undefined) {
          if (field.id === COUNTS_AS_FIELD_ID || isPlacementField(field))
            refuse(fieldValueKindMessage(field))
          held = name.trim()
          addChoice(held)
        }
        spelled.push(held)
      }
      if (field.several) return spelled.length ? spelled : null
      if (spelled.length > 1) refuse(fieldOneValueMessage(field.name))
      return spelled[0] ?? null
    }
  }
}

/**
 * `value` as Rows field `field` holds it (OP20): each value of its variable's kind, a choice as the
 * variable spells it, nothing on a read-only variable (F23), Qty a whole number of 1 or more as Repeat
 * is, by value only (OP46). An empty list stays: it says "no rows" (OP33), and only null resets.
 */
function heldRows(field: PdfField, value: PdfFieldValue): PdfFieldRow[] {
  const refusal = rowsValueRefusal(field, value)
  if (refusal) refuse(refusal)
  return (value as PdfFieldRow[]).map((row) => {
    const values: PdfFieldValues = {}
    for (const [id, held] of Object.entries(row.values)) {
      if (id === REPEAT_FIELD_ID) {
        if (typeof held !== 'number' || !Number.isInteger(held) || held < 1)
          refuse(REPEAT_VALUE_MESSAGE)
        values[id] = held
        continue
      }
      const variable = field.variables?.find((entry) => entry.id === id)
      if (variable?.readOnly) refuse(fieldReadOnlyMessage(variable.name))
      const choice = typeof held === 'string' && variable && rowsChoiceNamed(variable, held)
      values[id] = choice ? choice.name : held
    }
    return { id: row.id, values }
  })
}

/** Whether `field` applies to `side` (U3; absent `appliesTo`: objects). Repeat: objects. */
function appliesTo(field: PdfField, side: TargetSide): boolean {
  const applies = field.appliesTo ?? 'objects'
  return applies === 'both' || applies === side
}

/** Which rule keeps a field off a target (which reports them). */
export type PdfFieldOnTargetReason = 'kind' | 'drawing-reads' | 'whole-object' | 'used-by'

/** Why `fieldOnTargetRefusal` keeps a field off a target: the rule and the writer's own message. */
export interface PdfFieldOnTargetRefusal {
  reason: PdfFieldOnTargetReason
  message: string
}

/**
 * Why `field` cannot be written on `markups` for `side`: objects against edges, the family (U1) and
 * the drawing kind (U3, stream H's `fieldsInContext`). `items` adds a field the drawing reads (F17).
 * Null when it can. The rule the writer refuses by, and that a paste filters by first (CA15).
 */
export function fieldOnTargetRefusal(
  candidate: Pick<PdfDocument, 'records'>,
  field: PdfField,
  markups: readonly PdfMarkup[],
  side: TargetSide,
  items: boolean,
): PdfFieldOnTargetRefusal | null {
  if (!appliesTo(field, side))
    return {
      reason: 'kind',
      message:
        side === 'edges' ? fieldNotEdgesMessage(field.name) : fieldNotObjectsMessage(field.name),
    }
  if (items && field.drawingReads)
    return { reason: 'drawing-reads', message: fieldDrawingReadsMessage(field.name) }
  // OP14: rows come from an object or a default.
  if (items && field.kind === 'rows')
    return { reason: 'whole-object', message: fieldWholeObjectMessage(field.name) }
  // TP1: Placement is the whole object's; Offset a count's item may hold.
  if (items && isPlacementField(field))
    return { reason: 'whole-object', message: fieldWholeObjectMessage(field.name) }
  for (const markup of markups) {
    if (!fieldReachesMarkup(candidate, markup, field.id))
      return { reason: 'used-by', message: fieldNotUsedMessage(field.name) }
    // Repeat and the measures are listed only with `measures`; Repeat applies to every object.
    if (isBuiltInFieldId(field.id)) continue
    const listed = fieldsInContext(candidate, fieldContextOf(candidate, [markup], side))
    if (!listed.some((entry) => entry.id === field.id))
      return { reason: 'kind', message: fieldNotThisKindMessage(field.name) }
  }
  return null
}

/** Refuses what `fieldOnTargetRefusal` says. */
function refuseFieldOn(
  candidate: PdfDocument,
  field: PdfField,
  markups: readonly PdfMarkup[],
  side: TargetSide,
  items: boolean,
): void {
  const refusal = fieldOnTargetRefusal(candidate, field, markups, side, items)
  if (refusal) refuse(refusal.message)
}

/**
 * The message `value` would be refused with on `field`, as the writer holds it (`heldValue`); null
 * when it can be held. A choice name the field lacks passes, as the writer adds it (F16): a caller
 * that must not add one checks the name itself.
 */
export function fieldHeldValueRefusal(field: PdfField, value: PdfFieldValue): string | null {
  try {
    heldValue(field, value, () => {})
    return null
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

/** A takeoff object that holds values by hand (not a zone, not a dimension). */
export const isFieldObject = (markup: PdfMarkup): markup is PdfMeasurementMarkup =>
  isTakeoffKind(markup.kind) && 'typeId' in markup

/** Whether a segment pick writes `field` to the edge, not the segment: a tags or edges-only field. */
export const isEdgeHeldOnSegment = (field: Pick<PdfField, 'appliesTo' | 'several'>): boolean =>
  field.several === 'tags' || field.appliesTo === 'edges'

/** The markups of `target`, refused when gone, of the wrong kind or locked. */
function targetMarkups(candidate: PdfDocument, target: PdfFieldTarget): PdfMarkup[] {
  if (target.kind === 'markups') {
    if (!target.ids.length) refuse(FIELD_NOTHING_MESSAGE)
    const wanted = new Set(target.ids)
    const markups = candidate.records.markups.filter((markup) => wanted.has(markup.id))
    if (markups.length !== wanted.size) refuse('A markup no longer exists.')
    if (markups.some((markup) => markup.kind === 'zone')) refuse(FIELD_ZONE_MESSAGE)
    if (!markups.every(isFieldObject)) refuse(FIELD_NOT_TAKEOFF_MESSAGE)
    refuseLocked(markups)
    return markups
  }
  const markup = markupById(candidate, target.markupId)
  if (target.kind === 'items') {
    if (markup.kind !== 'measure-count' || !isFieldObject(markup)) refuse(FIELD_NOT_COUNT_MESSAGE)
    if (!target.pointIndexes.length) refuse(FIELD_NO_ITEMS_MESSAGE)
  } else if (target.kind === 'segments') {
    if (markup.kind !== 'measure-polylength' || !isFieldObject(markup))
      refuse(FIELD_NOT_LINEAR_MESSAGE)
    if (!target.segmentIndexes.length) refuse(FIELD_NO_SEGMENTS_MESSAGE)
    const count = markup.geometry.points.length - 1
    if (!target.segmentIndexes.every((i) => Number.isInteger(i) && i >= 0 && i < count))
      refuse(FIELD_SEGMENT_GONE_MESSAGE)
  } else {
    if (!hasTaggableEdges(markup.kind) || !isFieldObject(markup)) refuse(FIELD_EDGE_KINDS_MESSAGE)
    if (!target.edges.length) refuse(FIELD_NO_EDGES_MESSAGE)
    if (!target.edges.every((ref) => isEdgeOf(markup as PdfEdgeTagMarkup, ref)))
      refuse(FIELD_EDGE_GONE_MESSAGE)
  }
  refuseLocked([markup])
  return [markup]
}

/** `fields` with `changes` written (null removes); undefined when nothing is left. */
function withFieldChanges(
  fields: Readonly<PdfFieldValues> | undefined,
  changes: ReadonlyMap<string, PdfFieldValue | null>,
): PdfFieldValues | undefined {
  const next: PdfFieldValues = { ...(fields ?? {}) }
  for (const [fieldId, value] of changes)
    if (value === null) delete next[fieldId]
    else next[fieldId] = Array.isArray(value) ? structuredClone(value) : value
  return Object.keys(next).length ? next : undefined
}

/** Whether two values records hold the same values as saved (a new spelling is a change). */
function sameFields(
  a: Readonly<PdfFieldValues> | undefined,
  b: Readonly<PdfFieldValues> | undefined,
): boolean {
  const ids = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])
  return [...ids].every((fieldId) => JSON.stringify(a?.[fieldId]) === JSON.stringify(b?.[fieldId]))
}

/**
 * Writes `values` on `target` in `candidate`: checks every field and value first, then writes.
 * The body of both mutations.
 */
function writeFieldValues(
  candidate: PdfDocument,
  base: PdfDocument,
  target: PdfFieldTarget,
  values: Readonly<Record<string, PdfFieldValue | null>>,
  options: MarkupCommandOptions | undefined,
): void {
  const markups = targetMarkups(candidate, target)
  if (!Object.keys(values).length) refuse(FIELD_NO_VALUES_MESSAGE)
  // VF16: Counts as always exists, and joins the list when something first sets it.
  if (values[COUNTS_AS_FIELD_ID] != null)
    fixedFieldOf(candidate.records as PdfSizeRecords, 'countsAs')
  if (values[SIDE_SLOPE_FIELD_ID] != null)
    fixedFieldOf(candidate.records as PdfSizeRecords, 'sideSlope')
  // TP1: as Counts as.
  if (values[PLACEMENT_FIELD_ID] != null)
    fixedFieldOf(candidate.records as PdfSizeRecords, 'placement')
  if (values[OFFSET_FIELD_ID] != null) fixedFieldOf(candidate.records as PdfSizeRecords, 'offset')
  const side: TargetSide = target.kind === 'edges' ? 'edges' : 'objects'
  const newChoices: { fieldId: string; name: string }[] = []
  const changes = new Map<string, PdfFieldValue | null>()
  /** Of a segment pick, the fields set on the edge. */
  const onEdges = new Set<string>()
  for (const [fieldId, value] of Object.entries(values)) {
    if (isMeasureFieldId(fieldId))
      refuse(fieldMeasureMessage(fieldOf(candidate, fieldId)?.name ?? fieldId))
    if (value === null) {
      changes.set(fieldId, null)
      continue
    }
    const field = fieldOf(candidate, fieldId) ?? refuse(FIELD_GONE_MESSAGE)
    if (field.readOnly) refuse(fieldReadOnlyMessage(field.name))
    if (target.kind === 'segments') {
      const onEdge = isEdgeHeldOnSegment(field)
      const refusal = onEdge ? null : segmentFieldRefusal(field)
      if (refusal) refuse(refusal)
      if (onEdge) onEdges.add(field.id)
      refuseFieldOn(candidate, field, markups, onEdge ? 'edges' : 'objects', false)
    } else refuseFieldOn(candidate, field, markups, side, target.kind === 'items')
    const addChoice = (name: string) => {
      const key = categoryKey(name)
      const known = newChoices.some(
        (entry) => entry.fieldId === field.id && categoryKey(entry.name) === key,
      )
      if (!known) newChoices.push({ fieldId: field.id, name })
    }
    changes.set(field.id, heldValue(field, value, addChoice))
  }
  // New choices first (F16), in the same undo step as the values that name them.
  for (const { fieldId, name } of newChoices) addFieldChoiceMutation(fieldId, name)(candidate, base)
  const now = markupCommandTime(options)
  if (target.kind === 'markups') {
    for (const markup of markups as PdfMeasurementMarkup[]) {
      const next = withFieldChanges(markup.fields, changes)
      // A Side slope set on the object is every edge's, so no edge keeps its own.
      if (changes.get(SIDE_SLOPE_FIELD_ID) != null && markup.kind === 'measure-area') {
        const geometry = mappedEdgeFieldGeometry(markup, (own) => {
          const { [SIDE_SLOPE_FIELD_ID]: _, ...others } = own ?? {}
          return Object.keys(others).length ? others : undefined
        })
        if (geometry) {
          markup.geometry = geometry as typeof markup.geometry
          markup.modifiedAt = now
        }
      }
      if (sameFields(next, markup.fields)) continue
      if (next) markup.fields = next
      else delete markup.fields
      // VF13: a note says why a Volume was typed, so it goes with it.
      for (const [fieldId, value] of changes)
        if (value === null && isVolumeFieldName(fieldOf(candidate, fieldId)?.name ?? ''))
          delete markup.volumeNote
      markup.modifiedAt = now
      renormalizeLinearSegments(candidate, markup)
    }
    writeSeamRows(candidate, markups as PdfMeasurementMarkup[], changes, now)
    return
  }
  if (target.kind === 'segments') {
    const linear = markups[0] as PdfLinearMarkup
    const picks = new Set(target.segmentIndexes)
    // A value set on the segment takes the edge's `both` copy with it; Reset clears both.
    const edgeChanges = new Map(
      [...changes].map(([fieldId, value]) => [fieldId, onEdges.has(fieldId) ? value : null]),
    )
    const segmentChanges = new Map(
      [...changes].filter(([fieldId, value]) => !onEdges.has(fieldId) || value === null),
    )
    const geometry = mappedEdgeFieldGeometry(linear, (fields, ref) =>
      picks.has(ref.index) ? withFieldChanges(fields, edgeChanges) : fields,
    )
    const withEdges = geometry ? ({ ...linear, geometry } as PdfLinearMarkup) : linear
    const next = segmentChanges.size
      ? linearWithSegmentValues(
          withEdges,
          [...picks],
          (fields) => withFieldChanges(fields, segmentChanges),
          () => markupCommandId(options),
        )
      : withEdges
    if (next === linear) return
    const index = candidate.records.markups.indexOf(linear)
    candidate.records.markups[index] = { ...next, modifiedAt: now }
    return
  }
  if (target.kind === 'items') {
    const count = markups[0] as Extract<PdfMeasurementMarkup, { kind: 'measure-count' }>
    // A value equal to the count's own is the count's: the item does not hold it.
    const edit = (own: PdfCountItemOwnValues): PdfCountItemOwnValues => {
      const itemChanges = new Map(
        [...changes].map(([fieldId, value]) => [
          fieldId,
          value !== null && sameFieldValue(value, count.fields?.[fieldId]) ? null : value,
        ]),
      )
      const fields = withFieldChanges(own.fields, itemChanges)
      const { fields: _, ...rest } = own
      return fields ? { ...rest, fields } : rest
    }
    const next = countGeometryWithItemValues(count.geometry, target.pointIndexes, edit, () =>
      markupCommandId(options),
    )
    if (JSON.stringify(next) === JSON.stringify(count.geometry)) return
    setMarkupGeometriesMutation([{ id: count.id, geometry: next }], options)(candidate, base)
    return
  }
  const markup = markups[0] as PdfEdgeTagMarkup
  const keys = new Set(target.edges.map(edgeKey))
  const geometry = mappedEdgeFieldGeometry(markup, (fields, ref) =>
    keys.has(edgeKey(ref)) ? withFieldChanges(fields, changes) : fields,
  )
  if (!geometry) return
  const index = candidate.records.markups.findIndex((entry) => entry.id === markup.id)
  candidate.records.markups[index] = { ...markup, geometry, modifiedAt: now } as PdfMarkup
}

const edgeKey = (ref: PdfEdgeRef): string => `${ref.loop}:${ref.index}`

/**
 * OP36: a seam-linked item has one table, so what is written of a Rows field on a piece goes to every
 * piece of the item, in the same step. A locked piece refuses it, as the piece itself would.
 */
function writeSeamRows(
  candidate: PdfDocument,
  markups: readonly PdfMeasurementMarkup[],
  changes: ReadonlyMap<string, PdfFieldValue | null>,
  now: string,
): void {
  const rows = new Map(
    [...changes].filter(([fieldId]) => fieldOf(candidate, fieldId)?.kind === 'rows'),
  )
  if (!rows.size) return
  const written = new Set(markups.map((markup) => markup.id))
  const items = new Set(markups.flatMap((markup) => markup.seamItemId ?? []))
  const others = candidate.records.markups.filter(
    (markup) => !!markup.seamItemId && items.has(markup.seamItemId) && !written.has(markup.id),
  )
  refuseLocked(others)
  for (const other of others as PdfMeasurementMarkup[]) {
    const next = withFieldChanges(other.fields, rows)
    if (sameFields(next, other.fields)) continue
    if (next) other.fields = next
    else delete other.fields
    other.modifiedAt = now
  }
}

/**
 * Sets field `fieldId` to `value` on `target`, or with null removes what the target holds (Reset,
 * one level down). A tags field's `string[]` replaces the target's tags. One undo step. Stream F.
 */
export function setFieldValueMutation(
  target: PdfFieldTarget,
  fieldId: string,
  value: PdfFieldValue | null,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) =>
    writeFieldValues(candidate, base, target, { [fieldId]: value }, options)
}

/**
 * The note on a Volume typed by hand (VF13), encouraged and never required: blank removes it. One
 * undo step.
 */
export function setVolumeNoteMutation(
  markupId: string,
  note: string,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const [markup] = targetMarkups(candidate, { kind: 'markups', ids: [markupId] }) as [
      PdfMeasurementMarkup,
    ]
    const text = note.trim()
    if ((markup.volumeNote ?? '') === text) return
    if (text) markup.volumeNote = text
    else delete markup.volumeNote
    markup.modifiedAt = markupCommandTime(options)
  }
}

/** Several fields at once on `target` (the Fields card, paste), one undo step. Stream F. */
export function setFieldValuesMutation(
  target: PdfFieldTarget,
  values: Readonly<Record<string, PdfFieldValue | null>>,
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate, base) => writeFieldValues(candidate, base, target, values, options)
}

/**
 * Reset all to Linear: every segment value of the Linears `markupIds`, gone in one undo step. Edge
 * values and tags (`vertex.fields`) stay: they are not the segments' (LS5).
 */
export function resetLinearSegmentsMutation(
  markupIds: readonly string[],
  options?: MarkupCommandOptions,
): HistoryMutation<PdfDocument> {
  return (candidate) => {
    const now = markupCommandTime(options)
    for (const markupId of markupIds) {
      const markup = markupById(candidate, markupId)
      if (markup.kind !== 'measure-polylength') refuse(FIELD_NOT_LINEAR_MESSAGE)
      refuseLocked([markup])
      const index = candidate.records.markups.indexOf(markup)
      candidate.records.markups[index] = { ...linearOwnRead(markup), modifiedAt: now }
    }
  }
}
