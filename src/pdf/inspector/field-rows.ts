/**
 * The rows of takeoff fields as data (with F3; mockup
 * `docs/plans/estimator/mockups/takeoff-fields.html`): one model the Inspector's Fields section
 * (`field-section.tsx`) and the Fields card on the canvas (`fields-card.tsx`) both draw, and that
 * the bar's `/` (stream E) and the zone section (stream C) may read.
 *
 * A **target** is what the rows read and write (`PdfFieldTarget`): the selected objects, the picked
 * items of one count (F17), the picked edges of one object (F10), or the picked segments of one
 * Linear (whose edge picks are its segments). The target is read as **readings**: one per object,
 * one per part of an object that zones split (F6), one per picked item, edge or segment. With no
 * segment picked a Linear's rows read and write its own values, and the notes say how many segments
 * hold their own. Each row is one field the target's context offers (`fieldsInContext`, U3), and
 * holds:
 *
 * - the value, or Mixed across the readings; across the parts of one object it reads the parts'
 *   values ("6.00 m / 3.00 m") and its description names the zones ("By zone: High bay, Office");
 * - the dot: all, some or none of the readings hold a value at the target's level (the object by
 *   hand, the item, the edge);
 * - Reset, which writes null at that level (`setFieldValueMutation`), one level down (F5);
 * - the description: the origin and the value below it ("From zone Podium · condition says Tower");
 * - the source mark (F26, F29, F32), one in the dot's slot, and through `PdfFieldRows.chain` the
 *   value's chain the mark opens (F27), with Reset and the links to where a level is set.
 *
 * Rows come in three groups, in this order: choice fields; numbers, lengths and yes/no (formula
 * defaults included, F4: they can be overridden; Repeat before the formula fields); the measures,
 * read-only and from the drawing (F3). A field the drawing reads (F8) says so, and on an item or an
 * edge it is read-only: it stays the object's (F17).
 *
 * Every read goes through stream A's resolver (`fieldValuesOfPart`, `fieldSplit`,
 * `fieldOriginText`, `fieldValueText`), every list through stream H's (`fieldsInContext`,
 * `choicesInContext`), every write through stream F's (`setFieldValueMutation`).
 */
import { fieldValueKey, isFieldNames } from '../model/field'
import type { OverrideState } from '../../ui/components/override-dot'
import type { FieldChainRow, FieldChainViewProps } from '../../ui/field-value-chain'
import type { FieldSourceMarkKind } from '../../ui/field-source-mark'
import type { DisplayPreferences } from '../../units/display'
import type { HistoryMutation } from '../../shell/history/document-history'
import { addFieldChoiceMutation } from '../commands/field-list'
import { type PdfHoleFieldTarget, setHoleFieldValuesMutation } from '../commands/hole-fields'
import { saveToConditionPlan, saveToConditionWarning } from '../commands/save-to-condition'
import {
  isEdgeHeldOnSegment,
  type PdfFieldTarget,
  resetLinearSegmentsMutation,
  setFieldValueMutation,
  setFieldValuesMutation,
} from '../commands/fields'
import { pageGridsVersion } from '../measure/page-grids'
import { countItemGroupOf, linearSegmentRead } from '../model/count-geometry'
import type { PdfDocument } from '../model/document'
import {
  edgeChainsOf,
  edgeRefsOf,
  hasTaggableEdges,
  isEdgeOf,
  type PdfEdgeRef,
  type PdfEdgeTagMarkup,
} from '../model/edge-tags'
import {
  isMeasureFieldId,
  MEASURE_FIELD_PREFIX,
  type PdfField,
  type PdfFieldDefault,
  type PdfFieldChain,
  type PdfFieldChainEntry,
  type PdfFieldChoice,
  type PdfFieldContext,
  type PdfFieldMixedMark,
  type PdfFieldOrigin,
  type PdfFieldPart,
  type PdfFieldResolved,
  type PdfFieldValue,
  type PdfFieldValues,
  REPEAT_FIELD_ID,
  varyingRangeFieldId,
} from '../model/field'
import {
  hasLinearSegments,
  linearOwnRead,
  linearSegmentsHoldingField,
  segmentFieldRefusal,
} from '../model/linear-segments'
import {
  COUNTS_AS_FIELD_ID,
  isOffsetField,
  isPlacementField,
  isViewingField,
  OFFSET_FIELD_ID,
  PLACEMENT_FIELD_ID,
  SIDE_SLOPE_FIELD_ID,
} from '../../project-records/fixed-fields'
import { fieldsBroughtInContext, leftOutAsBrought } from '../takeoff/condition-field-rows'
import { countsAsFieldOf } from '../model/condition-inputs'
import { markupTakesCountsAs } from '../takeoff/counts-as'
import { markupTakesPlacement } from '../takeoff/placement'
import type { PdfMarkup } from '../model/markup'
import { measureLengthFormat } from '../measure/format'
import { regionHoles } from '../measure/quantities'
import { isMeasurementMarkup, measurementScale } from '../measure/scale'
import { CONDITION_KIND_NAMES, conditionKindOf, isTakeoffKind } from '../model/takeoff'
import {
  choicesInContext,
  fieldContextOf,
  fieldOf,
  fieldsInContext,
  holeFieldsOf,
} from '../takeoff/field-list'
import type { PdfMeasureFormat } from '../model/calibration'
import type { FieldShownUnit } from '../takeoff/field-units'
import { fieldMayVaryOn, varyingIssueText } from '../measure/varying-read'
import {
  conditionFieldDefault,
  fieldOriginText,
  fieldSplit,
  fieldValue,
  fieldValueChain,
  documentFormat,
  fieldShownUnit,
  fieldValueText,
  fieldValuesOfPart,
  holeFieldValues,
  mixedSourceMark,
} from '../takeoff/field-values'
import { zoneFieldsLabel } from '../takeoff/zones'
import { measureLeftOutOfList } from './field-row-groups'
import type { PdfFieldState } from './markup-fields'

import { type PdfRowsTable, rowsTableOfMarkups } from './rows-table'

export type { PdfFieldTarget } from '../commands/fields'

/** Which group a row is listed in (F19). */
export type PdfFieldRowGroup = 'choice' | 'value' | 'measure'

/** What the target is, for the words of the rows and the card ("this item", "3 edges"). */
export type PdfFieldRowsScope =
  | 'object'
  | 'objects'
  | 'item'
  | 'items'
  | 'edge'
  | 'edges'
  | 'segment'
  | 'segments'
  | 'hole'
  | 'holes'

/** A value of a choice field the readings hold, on all of them or only some (Mixed). */
export interface PdfFieldChosen {
  name: string
  on: 'all' | 'some'
}

/** One field's row. */
export interface PdfFieldRow {
  field: PdfField
  group: PdfFieldRowGroup
  /** The value; null: none ("(No value)"); Mixed when the readings differ. */
  state: PdfFieldState<PdfFieldValue | null>
  /**
   * The value as it reads: its text, or while Mixed the readings' values ("6.00 m / 3.00 m");
   * a measure across several objects reads their total.
   */
  text: string
  /** Why the row is Mixed: the parts of one object (by zone), or several objects, items or edges. */
  mixedBy: 'parts' | 'targets' | null
  /** How many readings hold a value at the target's level. Always none for a measure. */
  own: OverrideState
  /**
   * The mark in the dot's slot (F26, F32): the one source the readings share, even with differing
   * values, or how many they have (F29). A row not editable here is `lock`, a measure `drawing`.
   */
  source: PdfFieldMixedMark
  /** The origin and the value below it (the row's description). */
  description: string
  /** What Reset gives back to, for the dot ("count", "object", "zone", "condition"…). */
  resetTo: string
  /** The value Reset shows ("count says 3.60 m"); absent: unknown or several. */
  resetText?: string
  /**
   * No edit here: a measure (F3), a read-only field (F23), or a field the drawing reads on an item
   * or an edge (F8, F17).
   */
  readOnly: boolean
  /** `choice`: the values offered here (`choicesInContext`, U2). Empty otherwise. */
  choices: PdfFieldChoice[]
  /** `choice`: the values the readings hold, in the field's order; Mixed ones `on: 'some'`. */
  chosen: PdfFieldChosen[]
  /** A measure of an object split by zones: its parts ("6.20 m + 3.10 m"). */
  note?: string
  /** The formula could not run (F4, a cycle names its fields). */
  error?: string
  /** A formula default reaches the field on some object (F4): the Inspector's Calculated (F40). */
  calculated: boolean
  /**
   * VF1: a length field of one area offers Constant or Varies. `on`: it varies across the object, so
   * the row reads from the drawing (VF9) and is edited in the badges on the sheet (`varying-overlay`).
   */
  varies?: { on: boolean; markupId: string }
  /** The default the objects follow below their own values, when they all follow the same one. */
  followed?: PdfFieldDefault
  /**
   * While Mixed across several objects, items or edges: the values held and how many hold each, to
   * pick from. Absent otherwise: Mixed across one object's parts, a field with several values,
   * yes/no, and a row not editable here.
   */
  mixedValues?: PdfFieldMixedValue[]
  /** What a number reads as and is typed in: its own quantity, or its formula's (PO33). */
  shown?: FieldShownUnit
  /** What each reading resolves to, with its origin (F5). Absent on a measure. */
  reads?: readonly PdfFieldResolved[]
  /**
   * Not drawn in the list, though it stays a row for all that reads them (`listedFieldRows`): a value a
   * choice brings that no reading holds at this level (CTF16), or a measure `measureLeftOutOfList` drops.
   */
  leftOutOfList?: true
}

/** The rows of one target. */
export interface PdfFieldRows {
  /**
   * The object's Rows fields as their tables: a Rows field is no row of `rows`, and stands in a
   * block of its own. On objects only (OP14); absent with none.
   */
  rowsTables?: readonly PdfRowsTable[]
  target: PdfFieldTarget
  scope: PdfFieldRowsScope
  /** Any object of the target is locked: nothing may be written. */
  locked: boolean
  /** One object's note on its typed Volume (VF13). */
  volumeNote?: string
  /** The project's units of an area or a volume, as the rows' text reads them. */
  format: PdfMeasureFormat
  /** The context the rows were listed in (U3): pickers of new fields use it (F16). */
  context: PdfFieldContext
  rows: PdfFieldRow[]
  /**
   * The target as the Fields card's place line reads it: "Item 3 of 12 · Columns 600×600",
   * "Edge 2 of 6 · Slab 200", "Segment 2 of 6 · Footing", "Slab 200 · Deck", "3 objects".
   */
  place: string
  /**
   * What Reset all gives back to: the count (items), the object (edges), the Linear (segments);
   * null: the objects.
   */
  parent: 'count' | 'object' | 'Linear' | null
  /**
   * "3 items have their own Height", "3 segments have their own Height", for the objects' own rows;
   * none on items, edges or segments.
   */
  notes: string[]
  /** With no segment picked, the Linears whose segments hold values: Reset all to Linear. */
  linearsWithSegments: string[]
  /**
   * The rows of an area's holes (`holeFieldRowsOf`): writes go here, and `target` only names the
   * area. Absent on every other target.
   */
  holes?: PdfHoleFieldTarget
  /** A row's value chain as the source mark's card draws it (F27); asked for when it opens. */
  chain(row: PdfFieldRow, actions?: PdfFieldChainActions): FieldChainViewProps
  /** The rows as the document reads them, where these are blanked (`blankDrawnFieldRows`). */
  unblanked?: PdfFieldRows
}

/** What the chain's Reset and links do; an action absent: that Reset or link is not offered. */
export interface PdfFieldChainActions {
  /** The row's Reset, one level down (F5). */
  reset?(): void
  /** Edit condition: the condition's page in the Types dialog. */
  editCondition?(typeId: string): void
  /** The zone that gave the value. */
  openZone?(zoneId: string): void
  /** The Fields dialog on the field. */
  editField?(fieldId: string): void
  /** Save to condition (CA17), beside Reset; offered only where `saveToConditionPlan` says. */
  saveToCondition?(): void
}

export { fieldValueKey }

/** What rows are read over: `PdfFieldTarget`, or some holes of one area (`holeFieldRowsOf`). */
type PdfRowsTarget = PdfFieldTarget | ({ kind: 'holes' } & PdfHoleFieldTarget)

/** One reading of the target: an object, a part of one, an item, an edge or a hole, with its values. */
interface PdfFieldReading {
  markup: PdfMarkup
  part: PdfFieldPart | undefined
  /** A part of an object split by zones: the zones it lies in ("High bay"). */
  zone?: string
  values: Record<string, PdfFieldResolved>
}

/** The words of no zone, a part of an object outside every zone that sets a field. */
const NO_ZONE = 'No zone'
const DRAWING_READS = 'The drawing reads it, so zones can’t set it'
const DRAWING_READS_HERE = 'The drawing reads it: it is the object’s, not set here'
/** The first edge chain: a Linear's path, whose edges are its segments. */
const LINEAR_CHAIN = 0
const NONE: PdfFieldResolved = { fieldId: '', value: null, origin: null }
/** A level of the chain that gives nothing. */
const CHAIN_NOTHING = 'None'

/**
 * The target of the rows for `markups` (each a takeoff object): the picked items of the one
 * selected count, the picked segments of the one selected Linear, the picked edges of the one
 * selected area or perimeter, else the objects. Null when the selection is not all takeoff objects.
 */
export function fieldRowsTarget(
  markups: readonly PdfMarkup[],
  countPoints: readonly number[] | null = null,
  edges: readonly PdfEdgeRef[] | null = null,
): PdfFieldTarget | null {
  if (!markups.length || !markups.every((markup) => isTakeoffKind(markup.kind))) return null
  if (markups.length === 1) {
    const [markup] = markups
    if (markup.kind === 'measure-count' && countPoints?.length) {
      const total = markup.geometry.points.length
      const pointIndexes = [...new Set(countPoints)]
        .filter((index) => Number.isInteger(index) && index >= 0 && index < total)
        .sort((a, b) => a - b)
      if (pointIndexes.length) return { kind: 'items', markupId: markup.id, pointIndexes }
    }
    if (hasTaggableEdges(markup.kind) && edges?.length) {
      const picked = edges.filter((edge) => isEdgeOf(markup as PdfEdgeTagMarkup, edge))
      if (picked.length && markup.kind === 'measure-polylength')
        return {
          kind: 'segments',
          markupId: markup.id,
          segmentIndexes: [...new Set(picked.map((edge) => edge.index))].sort((a, b) => a - b),
        }
      if (picked.length) return { kind: 'edges', markupId: markup.id, edges: picked }
    }
  }
  return { kind: 'markups', ids: markups.map((markup) => markup.id) }
}

/** The markups `target` names, in its order; missing ones are skipped. */
export function fieldTargetMarkups(
  document: Pick<PdfDocument, 'records'>,
  target: PdfFieldTarget,
): PdfMarkup[] {
  const ids = target.kind === 'markups' ? target.ids : [target.markupId]
  const byId = new Map(document.records.markups.map((markup) => [markup.id, markup]))
  return ids.flatMap((id) => byId.get(id) ?? [])
}

/** The values an object, an item group or an edge holds by hand (never a zone's). */
const heldValues = (holder: { fields?: PdfFieldValues } | null | undefined) => holder?.fields

/** Whether `reading` holds a value of `fieldId` at the target's level (the dot). */
function heldAtLevel(target: PdfRowsTarget, reading: PdfFieldReading, fieldId: string): boolean {
  const { markup, part } = reading
  // Origin `item` is a hole's own value (HF7).
  if (target.kind === 'holes') return reading.values[fieldId]?.origin === 'item'
  if (target.kind === 'markups')
    return heldValues(markup as { fields?: PdfFieldValues })?.[fieldId] !== undefined
  if (target.kind === 'items') {
    if (markup.kind !== 'measure-count' || part?.pointIndex === undefined) return false
    return heldValues(countItemGroupOf(markup.geometry, part.pointIndex))?.[fieldId] !== undefined
  }
  if (!part?.edge || !hasTaggableEdges(markup.kind)) return false
  if (target.kind === 'segments' && markup.kind === 'measure-polylength') {
    const start = markup.geometry.points[part.edge.segment]
    return (
      heldValues(start?.segment)?.[fieldId] !== undefined ||
      heldValues(start)?.[fieldId] !== undefined
    )
  }
  const vertex = edgeChainsOf(markup as PdfEdgeTagMarkup)[part.edge.chain]?.vertices[
    part.edge.segment
  ]
  return heldValues(vertex)?.[fieldId] !== undefined
}

/** A zone's name for the parts texts: its fields' label (stream C), else its subject. */
function zoneNames(document: Pick<PdfDocument, 'records'>, zoneIds: readonly string[] = []) {
  const names = zoneIds.flatMap((id) => {
    const zone = document.records.markups.find((markup) => markup.id === id)
    if (!zone || zone.kind !== 'zone') return []
    return [zoneFieldsLabel(document, zone) || zone.subject || 'Zone']
  })
  return names.length ? names.join(' · ') : NO_ZONE
}

/** The readings of `target` over `fieldIds` (the fields zones may split by, F6). */
function readingsOf(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  target: PdfFieldTarget,
  markups: readonly PdfMarkup[],
  fieldIds: readonly string[],
): PdfFieldReading[] {
  if (target.kind === 'items') {
    const [markup] = markups
    return target.pointIndexes.map((pointIndex) => {
      const part: PdfFieldPart = { pointIndex }
      return { markup, part, values: fieldValuesOfPart(document, markup, part) }
    })
  }
  if (target.kind === 'edges') {
    const [markup] = markups
    return target.edges.map((edge) => {
      const part: PdfFieldPart = { edge: { chain: edge.loop, segment: edge.index } }
      const values = fieldValuesOfPart(document, markup, part)
      // VF16: Side slope always exists, and is read here before it joins the list.
      return {
        markup,
        part,
        values:
          fieldIds.includes(SIDE_SLOPE_FIELD_ID) && !values[SIDE_SLOPE_FIELD_ID]
            ? {
                ...values,
                [SIDE_SLOPE_FIELD_ID]: fieldValue(document, markup, SIDE_SLOPE_FIELD_ID, part),
              }
            : values,
      }
    })
  }
  if (target.kind === 'segments') {
    const [markup] = markups
    return target.segmentIndexes.map((segment) => {
      const part: PdfFieldPart = { edge: { chain: LINEAR_CHAIN, segment } }
      return { markup, part, values: fieldValuesOfPart(document, markup, part) }
    })
  }
  // VF16: Counts as always exists, and is read here before it joins the list.
  const valuesOf = (markup: PdfMarkup, part?: PdfFieldPart) => {
    const values = { ...fieldValuesOfPart(document, markup, part) }
    for (const id of [COUNTS_AS_FIELD_ID, SIDE_SLOPE_FIELD_ID, PLACEMENT_FIELD_ID, OFFSET_FIELD_ID])
      if (fieldIds.includes(id) && !values[id]) values[id] = fieldValue(document, markup, id, part)
    return values
  }
  return markups.flatMap((asked): PdfFieldReading[] => {
    // A Linear's rows are its own values, split by zones alone, not by what its segments hold.
    const markup = linearOwnRead(asked)
    const parts = fieldIds.length ? fieldSplit(document, markup, fieldIds) : []
    if (parts.length < 2) return [{ markup, part: undefined, values: valuesOf(markup) }]
    return parts.map(({ part }) => ({
      markup,
      part,
      zone: zoneNames(document, part.zoneIds),
      values: valuesOf(markup, part),
    }))
  })
}

/** A value on a Mixed row's list (CA12): what a pick writes, and "12' · 3 Linears". */
export interface PdfFieldMixedValue {
  value: string | number
  text: string
  /** How many objects, items or edges hold it. An object split by zones counts once per value. */
  count: number
  label: string
}

/** The heading over those values, in a row's list. */
export const MIXED_VALUES_HEADING = 'On this selection'

/**
 * The values `readings` hold, most held first and then as first read (CA12). A blank is left out: it
 * has nothing to write, and writing null would reset the items rather than make them agree. Numbers
 * reading alike are one value, the first read; two lines saying the same would be no choice.
 */
export function fieldMixedValues(
  readings: readonly { holder: string; value: PdfFieldValue | null }[],
  textOf: (value: PdfFieldValue) => string,
  noun: string,
): PdfFieldMixedValue[] {
  const lines = new Map<string, { value: string | number; text: string; holders: Set<string> }>()
  for (const { holder, value } of readings) {
    if (typeof value !== 'string' && typeof value !== 'number') continue
    if (value === '') continue
    const text = textOf(value)
    const key = typeof value === 'number' ? `number:${text}` : fieldValueKey(value)
    const line = lines.get(key) ?? { value, text, holders: new Set<string>() }
    line.holders.add(holder)
    lines.set(key, line)
  }
  return [...lines.values()]
    .map(({ value, text, holders }) => ({
      value,
      text,
      count: holders.size,
      label: `${text} · ${counted(holders.size, noun)}`,
    }))
    .sort((a, b) => b.count - a.count)
}

/** The values a row offers to pick: none while its objects are locked (CA12). */
export const fieldRowMixedValues = (
  rows: Pick<PdfFieldRows, 'locked'>,
  row: Pick<PdfFieldRow, 'mixedValues'>,
): readonly PdfFieldMixedValue[] => (rows.locked ? [] : (row.mixedValues ?? []))

/** What a Mixed row counts: the kind all its objects are, else "object"; "item", "edge", "segment". */
function mixedValueNoun(scope: PdfFieldRowsScope, readings: readonly PdfFieldReading[]): string {
  const plural = pluralOf(scope)
  if (plural !== 'objects') return plural.slice(0, -1)
  const [kind, ...others] = unique(readings.map((reading) => reading.markup.kind))
  return !others.length && kind && isTakeoffKind(kind)
    ? CONDITION_KIND_NAMES[conditionKindOf(kind)]
    : 'object'
}

/** The names a value holds, as a choice field reads them. */
const choiceNames = (value: PdfFieldValue | null): string[] =>
  isFieldNames(value) ? value : typeof value === 'string' && value ? [value] : []

/** "3 items", "1 edge". */
const counted = (count: number, noun: string) => `${count} ${noun}${count === 1 ? '' : 's'}`

/** The level a value one level down comes from, as "<level> says …" reads it. */
function levelName(origin: PdfFieldOrigin | null, scope: PdfFieldRowsScope): string {
  switch (origin) {
    case 'item':
      return scope === 'segment' || scope === 'segments'
        ? 'segment'
        : scope === 'hole' || scope === 'holes'
          ? 'hole'
          : 'item'
    case 'hand':
      // Below an item is its count; below an edge, its object; below a segment, its Linear.
      return scope === 'item' || scope === 'items'
        ? 'count'
        : scope === 'edge' || scope === 'edges'
          ? 'object'
          : scope === 'segment' || scope === 'segments'
            ? 'Linear'
            : 'set by hand'
    case 'zone':
      return 'zone'
    case 'view':
      return 'view'
    case 'condition':
      return 'condition'
    case 'family':
      return 'family'
    case 'default':
      return 'field default'
    case 'drawing':
      return 'drawing'
    default:
      return 'nothing'
  }
}

/** What Reset shows: "condition says 3.20 m", "count says L2", "nothing below". */
function belowText(
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
  below: PdfFieldResolved['below'],
  scope: PdfFieldRowsScope,
  shown?: FieldShownUnit | null,
): string | null {
  if (!below) return null
  if (below.origin === null && below.value === null) return 'nothing below'
  const value =
    below.value === null ? '(No value)' : fieldValueText(document, fieldId, below.value, shown)
  return `${levelName(below.origin, scope)} says ${value}`
}

/** Whether a formula default reaches `field` (F4: its own, a condition's or a family's), and the default the objects share. */
function defaultBasis(
  document: Pick<PdfDocument, 'records'>,
  field: PdfField,
  markups: readonly PdfMarkup[],
): Pick<PdfFieldRow, 'calculated' | 'followed'> {
  const followed = markups.map((markup) => {
    const typeId = 'typeId' in markup ? markup.typeId : undefined
    return (
      (typeof typeId === 'string'
        ? conditionFieldDefault(document, typeId, field.id)?.default
        : undefined) ?? field.default
    )
  })
  const first = followed[0]
  const shared = followed.every((each) => JSON.stringify(each) === JSON.stringify(first))
  return {
    calculated:
      field.default?.kind === 'formula' || followed.some((each) => each?.kind === 'formula'),
    ...(shared && first ? { followed: first } : {}),
  }
}

/** "items", "edges", "segments" or "objects": what the readings are. */
const pluralOf = (scope: PdfFieldRowsScope): string =>
  scope === 'item' || scope === 'items'
    ? 'items'
    : scope === 'edge' || scope === 'edges'
      ? 'edges'
      : scope === 'segment' || scope === 'segments'
        ? 'segments'
        : scope === 'hole' || scope === 'holes'
          ? 'holes'
          : 'objects'

/** All, some or none of `total` by `own`. */
const shareOf = (own: number, total: number): OverrideState =>
  own === 0 ? 'none' : own === total ? 'all' : 'some'

/** Joins texts once each, in order. */
const unique = (texts: readonly string[]): string[] => [...new Set(texts)]

/** A field's row over the readings. */
function valueRow(
  document: Pick<PdfDocument, 'records'>,
  field: PdfField,
  group: Exclude<PdfFieldRowGroup, 'measure'>,
  target: PdfRowsTarget,
  scope: PdfFieldRowsScope,
  context: PdfFieldContext,
  readings: readonly PdfFieldReading[],
  basis: Pick<PdfFieldRow, 'calculated' | 'followed'>,
): PdfFieldRow | null {
  const resolved = readings.map((reading) => reading.values[field.id] ?? NONE)
  if (resolved.every((entry) => entry.notUsed)) return null
  const first = resolved[0]
  const followedFormula = basis.followed?.kind === 'formula' ? basis.followed.text : undefined
  const formulas = unique(resolved.map((entry) => entry.formula ?? followedFormula ?? ''))
  const shown = fieldShownUnit(
    document,
    field,
    formulas.length === 1 ? formulas[0] : undefined,
    readings[0] && typeIdOf(readings[0].markup),
  )
  const mixed = resolved.some((entry) => fieldValueKey(entry.value) !== fieldValueKey(first.value))
  const onePartsObject =
    target.kind === 'markups' &&
    readings.every((reading) => reading.markup === readings[0].markup) &&
    readings.length > 1
  const texts = unique(
    resolved.map((entry) =>
      entry.value === null ? '(No value)' : fieldValueText(document, field.id, entry.value, shown),
    ),
  )
  const owned = readings.filter((reading) => heldAtLevel(target, reading, field.id)).length
  const belows = unique(
    resolved.map((entry) => belowText(document, field.id, entry.below, scope, shown) ?? ''),
  )
  const below = belows.length === 1 && belows[0] ? belows[0] : null
  // The level below is `below`, in this scope's words, so not again in the origin's text.
  const origins = unique(
    resolved.map((entry) =>
      target.kind === 'holes' && entry.origin === 'item' && !entry.error
        ? 'Hole value'
        : fieldOriginText(document, { ...entry, below: undefined }),
    ),
  )
  const error = resolved.find((entry) => entry.error)?.error
  let description: string
  if (error) description = error
  else if (origins.length === 1) description = below ? `${origins[0]} · ${below}` : origins[0]
  else if (onePartsObject)
    description = [
      `By zone: ${unique(readings.map((reading) => reading.zone ?? NO_ZONE)).join(', ')}`,
      ...(below ? [below] : []),
    ].join(' · ')
  else description = `Mixed: the ${pluralOf(scope)} take it in several ways`
  // Waste and the like stay the Linear's (decisions 2 and 4): a segment cannot hold them.
  const refusal =
    target.kind === 'segments' && !isEdgeHeldOnSegment(field) ? segmentFieldRefusal(field) : null
  const varyingNow = resolved.some((entry) => entry.varying)
  const readOnly =
    !!field.readOnly ||
    !!refusal ||
    varyingNow ||
    (!!field.drawingReads && target.kind !== 'markups')
  const area = readings[0]?.markup
  const offersVaries =
    target.kind === 'markups' &&
    target.ids.length === 1 &&
    field.kind === 'length' &&
    !field.readOnly &&
    !field.drawingReads &&
    area?.kind === 'measure-area' &&
    fieldMayVaryOn(document.records.fields, area.geometry, field)
  const unset = resolved.find((entry) => entry.varying && entry.varying !== 'complete')
  if (field.drawingReads)
    description = `${description} · ${readOnly ? DRAWING_READS_HERE : DRAWING_READS}`
  else if (refusal) description = `${description} · ${refusal}`
  const mixedValues =
    mixed && !onePartsObject && !readOnly && !field.several && field.kind !== 'boolean'
      ? fieldMixedValues(
          resolved.map((entry, at) => ({
            holder: target.kind === 'markups' ? readings[at].markup.id : String(at),
            value: entry.value,
          })),
          (value) => fieldValueText(document, field.id, value, shown),
          mixedValueNoun(scope, readings),
        )
      : []
  // The chosen values of a choice field: on every reading, or only on some.
  const chosen: PdfFieldChosen[] = []
  if (group === 'choice') {
    const counts = new Map<string, PdfFieldChosen & { count: number }>()
    for (const entry of resolved)
      for (const name of unique(choiceNames(entry.value))) {
        const key = name.trim().toLowerCase()
        const known = counts.get(key)
        if (known) known.count++
        else counts.set(key, { name, on: 'some', count: 1 })
      }
    const order = (name: string) => {
      const at = (field.choices ?? []).findIndex(
        (choice) => choice.name.trim().toLowerCase() === name.trim().toLowerCase(),
      )
      return at < 0 ? Number.MAX_SAFE_INTEGER : at
    }
    for (const { name, count } of [...counts.values()].sort(
      (a, b) => order(a.name) - order(b.name),
    ))
      chosen.push({ name, on: count === resolved.length ? 'all' : 'some' })
  }
  const resetTo =
    target.kind === 'items'
      ? 'count'
      : target.kind === 'edges'
        ? 'object'
        : target.kind === 'segments'
          ? 'Linear'
          : (() => {
              const levels = unique(
                resolved.flatMap((entry) =>
                  entry.below ? [levelName(entry.below.origin, scope)] : [],
                ),
              )
              return levels.length === 1 && levels[0] !== 'nothing' ? levels[0] : 'level below'
            })()
  return {
    field,
    group,
    state: mixed ? { value: undefined, mixed: true } : { value: first.value, mixed: false },
    text: mixed ? texts.join(' / ') : (texts[0] ?? '(No value)'),
    mixedBy: mixed ? (onePartsObject ? 'parts' : 'targets') : null,
    own: shareOf(owned, readings.length),
    source: varyingNow ? 'drawing' : readOnly ? 'lock' : mixedSourceMark(resolved, field),
    description,
    resetTo,
    ...(below ? { resetText: below } : {}),
    readOnly,
    choices: group === 'choice' ? choicesInContext(document, field, context) : [],
    chosen,
    ...(error ? { error } : {}),
    ...(unset?.varying ? { error: varyingIssueText(field.name, unset.varying) } : {}),
    ...basis,
    reads: resolved,
    ...(mixedValues.length ? { mixedValues } : {}),
    ...(shown ? { shown } : {}),
    ...(offersVaries ? { varies: { on: varyingNow, markupId: readings[0].markup.id } } : {}),
  }
}

/**
 * A measure's row (F3): read-only, from the drawing. Objects read their whole measure (summed
 * over several, the parts of one named in `note`); items and edges read their own, and segments each
 * their own stretch by its own values (`linearSegmentRead`).
 */
function measureRow(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  field: PdfField,
  target: PdfFieldTarget,
  readings: readonly PdfFieldReading[],
  wholes: ReadonlyMap<PdfMarkup, Record<string, PdfFieldResolved>>,
): PdfFieldRow | null {
  const reads: readonly Record<string, PdfFieldResolved>[] =
    target.kind === 'markups'
      ? [...wholes.values()]
      : target.kind === 'segments'
        ? readings.map(({ markup, part }) =>
            fieldValuesOfPart(document, linearSegmentRead(markup, part?.edge?.segment ?? -1)),
          )
        : readings.map((reading) => reading.values)
  const values = reads.map((read) => read[field.id])
  const known = values.filter((entry): entry is PdfFieldResolved => !!entry && !entry.notUsed)
  if (!known.length) return null
  const numbers = known.map((entry) => entry.value)
  const allNumbers = numbers.every((value) => typeof value === 'number')
  const value: PdfFieldValue | null =
    known.length === 1
      ? known[0].value
      : allNumbers
        ? (numbers as number[]).reduce((sum, each) => sum + each, 0)
        : null
  const mixed = !allNumbers && known.length > 1
  const text =
    value === null ? (mixed ? 'Mixed' : '(No value)') : fieldValueText(document, field.id, value)
  // One object split by zones: its parts' measures. A Linear's own read has none: its measures are
  // what its segments hold, its readings not.
  const parts =
    target.kind === 'markups' &&
    wholes.size === 1 &&
    readings.length > 1 &&
    wholes.has(readings[0].markup)
      ? readings.flatMap((reading) => {
          const part = reading.values[field.id]?.value
          return typeof part === 'number' ? [fieldValueText(document, field.id, part)] : []
        })
      : []
  const error = known.find((entry) => entry.error)?.error
  return {
    field,
    group: 'measure',
    calculated: false,
    state: mixed ? { value: undefined, mixed: true } : { value, mixed: false },
    text,
    mixedBy: null,
    own: 'none',
    source: 'drawing',
    description:
      error ??
      (known.length > 1 ? `From the drawing: the total of ${known.length}` : 'From the drawing'),
    resetTo: 'drawing',
    readOnly: true,
    choices: [],
    chosen: [],
    ...(parts.length > 1 ? { note: parts.join(' + ') } : {}),
    ...(error ? { error } : {}),
    ...(measureLeftOutOfList(field.id, reads) ? { leftOutOfList: true as const } : {}),
  }
}

/** How a level of the chain reads; below an item is its count, below an edge its object. */
function chainLevelWord(origin: PdfFieldChainEntry['origin'], scope: PdfFieldRowsScope): string {
  const onItems = scope === 'item' || scope === 'items'
  const onEdges = scope === 'edge' || scope === 'edges'
  const onSegments = scope === 'segment' || scope === 'segments'
  const onHoles = scope === 'hole' || scope === 'holes'
  switch (origin) {
    case 'item':
      return onEdges
        ? 'This edge'
        : onSegments
          ? 'This segment'
          : onHoles
            ? 'This hole'
            : 'This item'
    case 'hand':
      return onItems ? 'Count' : onEdges ? 'Object' : onSegments ? 'Linear' : 'By hand'
    case 'zone':
      return 'Zone'
    case 'view':
      return 'View'
    case 'condition':
      return 'Condition'
    case 'family':
      return 'Family'
    default:
      return 'Field default'
  }
}

/** A level's name in the chain: "Zone Podium", "Condition · High bay" for what a choice brings. */
function chainLevelName(
  entry: Pick<PdfFieldChainEntry, 'origin' | 'broughtBy' | 'zoneName'>,
  scope: PdfFieldRowsScope,
): string {
  const word = chainLevelWord(entry.origin, scope)
  const level = entry.zoneName ? `${word} ${entry.zoneName}` : word
  return entry.broughtBy ? `${level} · ${entry.broughtBy.choice}` : level
}

/** Where a level is set (F27): the zone, the condition, the field. Only a level that gives a value. */
function chainLink(
  entry: Pick<PdfFieldChainEntry, 'origin' | 'zoneId'>,
  fieldId: string,
  typeId: string | undefined,
  actions: PdfFieldChainActions,
): FieldChainRow['link'] {
  if (entry.origin === 'zone' && entry.zoneId && actions.openZone) {
    const { openZone } = actions
    const zoneId = entry.zoneId
    return { label: 'Show zone', onOpen: () => openZone(zoneId) }
  }
  if (entry.origin === 'condition' && typeId && actions.editCondition) {
    const { editCondition } = actions
    return { label: 'Edit condition', onOpen: () => editCondition(typeId) }
  }
  if (entry.origin === 'default' && actions.editField) {
    const { editField } = actions
    return { label: 'Edit field', onOpen: () => editField(fieldId) }
  }
  return undefined
}

const typeIdOf = (markup: PdfMarkup): string | undefined => {
  const typeId = 'typeId' in markup ? markup.typeId : undefined
  return typeof typeId === 'string' ? typeId : undefined
}

/** What every chain has: the title, the value, and Reset while the target holds a value here. */
function chainHead(
  row: PdfFieldRow,
  locked: boolean,
  actions: PdfFieldChainActions,
): Pick<FieldChainViewProps, 'title' | 'value' | 'onReset' | 'resetLabel'> {
  const canReset = !!actions.reset && row.own !== 'none' && !row.readOnly && !locked
  return {
    title: row.field.name,
    value: row.state.mixed && row.mixedBy !== 'parts' ? 'Mixed' : row.text,
    ...(canReset && actions.reset
      ? { onReset: actions.reset, resetLabel: `Reset to ${row.resetTo}` }
      : {}),
  }
}

/** Save to condition beside Reset (CA17), with what it says before it runs; {} where not offered. */
function chainSaveAction(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  target: PdfFieldTarget,
  row: PdfFieldRow,
  actions: PdfFieldChainActions,
): Pick<FieldChainViewProps, 'action'> {
  const run = actions.saveToCondition
  const plan = run && !row.readOnly ? saveToConditionPlan(document, target, row.field.id) : null
  if (!run || !plan) return {}
  const warning = saveToConditionWarning(plan)
  return {
    action: {
      label: 'Save to condition',
      confirmLabel: 'Save',
      onRun: run,
      ...(warning ? { warning } : {}),
    },
  }
}

/**
 * The chain of several objects, items or edges (F29): one row per source with how many take it and
 * the values they take, in the order the readings come.
 */
function breakdownChainRows(
  document: Pick<PdfDocument, 'records'>,
  fieldId: string,
  readings: readonly PdfFieldReading[],
  scope: PdfFieldRowsScope,
  actions: PdfFieldChainActions,
  shown?: FieldShownUnit,
): FieldChainRow[] {
  const groups = new Map<
    string,
    { resolved: PdfFieldResolved; count: number; values: Set<string>; typeIds: Set<string> }
  >()
  for (const reading of readings) {
    const resolved = reading.values[fieldId] ?? NONE
    const key = [
      resolved.origin,
      resolved.zoneId,
      resolved.broughtBy?.choice,
      resolved.formula !== undefined,
    ].join('|')
    const group = groups.get(key) ?? {
      resolved,
      count: 0,
      values: new Set<string>(),
      typeIds: new Set<string>(),
    }
    group.count++
    group.values.add(fieldValueText(document, fieldId, resolved.value, shown))
    const typeId = typeIdOf(reading.markup)
    if (typeId) group.typeIds.add(typeId)
    groups.set(key, group)
  }
  const noun = pluralOf(scope).slice(0, -1)
  return [...groups].map(([key, { resolved, count, values, typeIds }]) => {
    const origin = resolved.origin === 'drawing' ? null : resolved.origin
    const zoneName = resolved.zoneId ? zoneNames(document, [resolved.zoneId]) : undefined
    const entry = {
      origin: origin ?? ('default' as const),
      ...(resolved.broughtBy ? { broughtBy: resolved.broughtBy } : {}),
      ...(resolved.zoneId ? { zoneId: resolved.zoneId } : {}),
      ...(zoneName ? { zoneName } : {}),
    }
    const link = origin
      ? chainLink(entry, fieldId, typeIds.size === 1 ? [...typeIds][0] : undefined, actions)
      : undefined
    return {
      key,
      level: `${origin ? chainLevelName(entry, scope) : 'No value'} · ${counted(count, noun)}`,
      value: [...values].join(' / '),
      used: true,
      ...(link ? { link } : {}),
    }
  })
}

/**
 * The row's chain (F27): every level in order with its value, the one used marked, a formula with
 * its numbers filled in, what a formula gives under an override, a value split by zones with each
 * part. Several objects, items or edges have no one chain: the breakdown by source (F29).
 */
function chainOfRow(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  target: PdfRowsTarget,
  markups: readonly PdfMarkup[],
  readings: readonly PdfFieldReading[],
  scope: PdfFieldRowsScope,
  locked: boolean,
  row: PdfFieldRow,
  actions: PdfFieldChainActions,
): FieldChainViewProps {
  const fieldId = row.field.id
  const head = {
    ...chainHead(row, locked, actions),
    // A hole's value is the hole's: nothing to save to its condition.
    ...(target.kind === 'holes' ? {} : chainSaveAction(document, target, row, actions)),
  }
  const one = target.kind === 'markups' ? markups.length === 1 : readings.length === 1
  if (!one)
    return {
      ...head,
      rows: breakdownChainRows(document, fieldId, readings, scope, actions, row.shown),
    }
  const [reading] = readings
  const chain = fieldValueChain(
    document,
    reading.markup,
    fieldId,
    target.kind === 'markups' ? undefined : reading.part,
  )
  return {
    ...head,
    ...fieldChainBody(document, chain, scope, typeIdOf(reading.markup), actions, row.shown),
  }
}

/**
 * One chain as its card lists it (F27), for the Inspector's rows and the Markups List's cells alike:
 * every level in order with its value, the one used marked, a formula with its numbers filled in,
 * what a formula gives under an override, a value split by zones with each part.
 */
export function fieldChainBody(
  document: Pick<PdfDocument, 'records'>,
  chain: PdfFieldChain,
  scope: PdfFieldRowsScope,
  typeId: string | undefined,
  actions: PdfFieldChainActions,
  shown?: FieldShownUnit,
): Pick<FieldChainViewProps, 'rows' | 'parts' | 'formulaGives'> {
  const { fieldId } = chain
  const usedAt = chain.levels.findIndex((entry) => entry.used)
  const used = chain.levels[usedAt]
  // An override over a formula: what the formula would give (Reset goes back to it, F4, F30).
  const under =
    used && used.formula === undefined
      ? chain.levels
          .slice(usedAt + 1)
          .find(
            (entry) =>
              entry.given && entry.formula !== undefined && !entry.error && entry.value !== null,
          )
      : undefined
  const rows = chain.levels.map((entry, index): FieldChainRow => {
    const link = entry.given ? chainLink(entry, fieldId, typeId, actions) : undefined
    const formula = entry.filled ?? entry.formula
    return {
      key: `${entry.origin}-${index}`,
      level: chainLevelName(entry, scope),
      value:
        entry.error ??
        (entry.given ? fieldValueText(document, fieldId, entry.value, shown) : CHAIN_NOTHING),
      used: entry.used,
      ...(formula ? { formula } : {}),
      ...(link ? { link } : {}),
    }
  })
  const parts = chain.parts?.map(({ part, resolved }) => ({
    label: zoneNames(document, part.zoneIds),
    value: resolved.error ?? fieldValueText(document, fieldId, resolved.value, shown),
  }))
  return {
    rows,
    ...(parts ? { parts } : {}),
    ...(under ? { formulaGives: fieldValueText(document, fieldId, under.value, shown) } : {}),
  }
}

/** The mark of a row as `FieldSourceMark` takes it: a kind, or a count of sources (F29). */
export function fieldRowMark(source: PdfFieldMixedMark): {
  mark: FieldSourceMarkKind | null
  count?: number
} {
  return source !== null && typeof source === 'object'
    ? { mark: null, count: source.count }
    : { mark: source }
}

/** The mark's name and tooltip: the field and where its value comes from. */
export const fieldRowMarkLabel = (row: Pick<PdfFieldRow, 'field' | 'description'>): string =>
  `${row.field.name}: ${row.description}`

/** The measures a row is listed for: not the whole object's twins (`[Object Area]`), F6. */
const listsMeasure = (fieldId: string) => !fieldId.startsWith(`${MEASURE_FIELD_PREFIX}object-`)

/** The name of `markup`'s condition, and its family's. */
function conditionNames(document: Pick<PdfDocument, 'records'>, markup: PdfMarkup) {
  const typeId = 'typeId' in markup ? markup.typeId : undefined
  const type = document.records.measurementTypes.find((entry) => entry.id === typeId)
  const family = type?.folderId
    ? document.records.takeoffFolders.find((folder) => folder.id === type.folderId)
    : undefined
  return { condition: type?.name ?? 'Object', family: family?.name }
}

/** The card's place line for `target` (mockup: "Item 3 of 12 · Columns 600×600"). */
function placeOf(
  document: Pick<PdfDocument, 'records'>,
  target: PdfFieldTarget,
  markups: readonly PdfMarkup[],
): string {
  const [markup] = markups
  const { condition, family } = conditionNames(document, markup)
  if (target.kind === 'items') {
    const total = markup.kind === 'measure-count' ? markup.geometry.points.length : 0
    const [only, ...more] = target.pointIndexes
    const which = more.length
      ? `${counted(target.pointIndexes.length, 'item')} of ${total}`
      : `Item ${only + 1} of ${total}`
    return `${which} · ${condition}`
  }
  if (target.kind === 'edges') {
    const all = hasTaggableEdges(markup.kind) ? edgeRefsOf(markup as PdfEdgeTagMarkup) : []
    const [only, ...more] = target.edges
    const at = all.findIndex((edge) => edge.loop === only.loop && edge.index === only.index)
    const which = more.length
      ? `${counted(target.edges.length, 'edge')} of ${all.length}`
      : `Edge ${at + 1} of ${all.length}`
    return `${which} · ${condition}`
  }
  if (target.kind === 'segments') {
    const total = markup.kind === 'measure-polylength' ? markup.geometry.points.length - 1 : 0
    const [only, ...more] = target.segmentIndexes
    const which = more.length
      ? `${counted(target.segmentIndexes.length, 'segment')} of ${total}`
      : `Segment ${only + 1} of ${total}`
    return `${which} · ${condition}`
  }
  if (markups.length > 1) return counted(markups.length, 'object')
  return family ? `${condition} · ${family}` : condition
}

/** How many items of the counts among `markups` hold their own value of `fieldId` (F17). */
export function countItemsHoldingField(markups: readonly PdfMarkup[], fieldId: string): number {
  let total = 0
  for (const markup of markups) {
    if (markup.kind !== 'measure-count') continue
    const { geometry } = markup
    for (let index = 0; index < geometry.points.length; index++)
      if (heldValues(countItemGroupOf(geometry, index))?.[fieldId] !== undefined) total++
  }
  return total
}

/** "3 items have their own Height"; null for none. */
const ownItemsNote = (items: number, name: string): string | null =>
  !items
    ? null
    : items === 1
      ? `1 item has its own ${name}`
      : `${items} items have their own ${name}`

/** "3 segments have their own Height"; null for none. */
const ownSegmentsNote = (segments: number, name: string): string | null =>
  !segments
    ? null
    : segments === 1
      ? `1 segment has its own ${name}`
      : `${segments} segments have their own ${name}`

/** The scope of `target` over `markups`. */
function scopeOf(target: PdfFieldTarget, markups: readonly PdfMarkup[]): PdfFieldRowsScope {
  if (target.kind === 'items') return target.pointIndexes.length > 1 ? 'items' : 'item'
  if (target.kind === 'edges') return target.edges.length > 1 ? 'edges' : 'edge'
  if (target.kind === 'segments') return target.segmentIndexes.length > 1 ? 'segments' : 'segment'
  return markups.length > 1 ? 'objects' : 'object'
}

/**
 * `listed` (a Linear's segments' fields) with the object fields a segment cannot hold, Waste and
 * Thickness among them, which stay in the rows as the Linear's, read-only; the measures last.
 */
function withLinearOnlyFields(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markups: readonly PdfMarkup[],
  listed: readonly PdfField[],
): PdfField[] {
  const known = new Set(listed.map((field) => field.id))
  const linearOnly = fieldsInContext(document, fieldContextOf(document, markups, 'objects')).filter(
    (field) => !known.has(field.id) && !!segmentFieldRefusal(field) && !isViewingField(field),
  )
  const settable = listed.filter((field) => !isMeasureFieldId(field.id))
  return [
    ...[...settable, ...linearOnly].sort((a, b) => a.order - b.order),
    ...listed.filter((field) => isMeasureFieldId(field.id)),
  ]
}

/**
 * The rows of `target`, in their groups' order (F19); null when it names no takeoff object or no
 * field applies.
 */
function buildFieldRows(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  target: PdfFieldTarget,
): PdfFieldRows | null {
  const markups = fieldTargetMarkups(document, target)
  if (!markups.length || !markups.every((markup) => isTakeoffKind(markup.kind))) return null
  const onEdges = target.kind === 'edges' || target.kind === 'segments'
  const context = fieldContextOf(document, markups, onEdges ? 'edges' : 'objects')
  // A Linear's edges list what its segments hold too: rows of its `segments` target, not of `edges`.
  const edgeRowsOnly = target.kind === 'edges' && markups[0].kind === 'measure-polylength'
  // VF3: Counts as is the whole object's, on what is drawn with a volume, set or not yet.
  const takesCountsAs =
    target.kind === 'markups' && markups.every((markup) => markupTakesCountsAs(document, markup))
  // TP1: Placement and Offset on what can have a solid; Placement is the whole object's.
  const takesViewing = markups.every((markup) => markupTakesPlacement(document, markup))
  const takesPlacement = takesViewing && target.kind === 'markups'
  const listed = fieldsInContext(document, { ...context, measures: true }).filter(
    (field) =>
      (isMeasureFieldId(field.id)
        ? listsMeasure(field.id)
        : !edgeRowsOnly || field.appliesTo === 'edges' || field.appliesTo === 'both') &&
      (field.id !== COUNTS_AS_FIELD_ID || takesCountsAs) &&
      (!isPlacementField(field) || takesPlacement) &&
      (!isOffsetField(field) || takesViewing),
  )
  const fields =
    target.kind === 'segments'
      ? withLinearOnlyFields(document, markups, listed)
      : takesCountsAs && !listed.some((field) => field.id === COUNTS_AS_FIELD_ID)
        ? [...listed, countsAsFieldOf(document.records.fields)]
        : listed
  if (!fields.length) return null
  const scope = scopeOf(target, markups)
  const settable = fields.filter((field) => !isMeasureFieldId(field.id))
  const readings = readingsOf(
    document,
    target,
    markups,
    settable.map((field) => field.id),
  )
  if (!readings.length) return null
  // The whole objects' values, for their measures (one read per object).
  const wholes = new Map<PdfMarkup, Record<string, PdfFieldResolved>>()
  if (target.kind === 'markups')
    for (const markup of markups)
      wholes.set(
        markup,
        readings.find((reading) => reading.markup === markup && !reading.part)?.values ??
          fieldValuesOfPart(document, markup),
      )
  const choices: PdfFieldRow[] = []
  const plain: PdfFieldRow[] = []
  const repeat: PdfFieldRow[] = []
  const formulas: PdfFieldRow[] = []
  const measures: PdfFieldRow[] = []
  const brought = fieldsBroughtInContext(document, context)
  for (const field of fields) {
    if (isMeasureFieldId(field.id)) {
      const row = measureRow(document, field, target, readings, wholes)
      if (row) measures.push(row)
      continue
    }
    // OP32: a block of its own, below.
    if (field.kind === 'rows') continue
    const group = field.kind === 'choice' ? 'choice' : 'value'
    const basis = defaultBasis(document, field, markups)
    const row = valueRow(document, field, group, target, scope, context, readings, basis)
    if (!row) continue
    // CTF16: set on the choice. A value no choice gave, or a field varying across the object, stays a
    // row. What is read, not `own`: a count item's `own` says nothing of what its object holds.
    if (
      leftOutAsBrought(field, brought) &&
      row.own === 'none' &&
      !row.varies?.on &&
      !row.reads?.some((read) => read.value !== null && !read.broughtBy)
    )
      row.leftOutOfList = true
    if (group === 'choice') choices.push(row)
    else if (field.id === REPEAT_FIELD_ID) repeat.push(row)
    else if (basis.calculated) formulas.push(row)
    else plain.push(row)
  }
  // VF12: a varying field's least and greatest, once it varies.
  if (target.kind === 'markups')
    for (const row of plain) {
      if (!row.varies?.on) continue
      for (const end of ['min', 'max'] as const) {
        const field = fieldOf(document, varyingRangeFieldId(row.field.id, end))
        const range = field && measureRow(document, field, target, readings, wholes)
        if (range) measures.push(range)
      }
    }
  const rows = [...choices, ...plain, ...repeat, ...formulas, ...measures]
  const rowsFields =
    target.kind === 'markups' ? fields.filter((field) => field.kind === 'rows') : []
  const rowsTables = rowsFields.flatMap((field) => {
    const table = rowsTableOfMarkups(
      document,
      markups,
      field,
      fieldRowsLength(document, { target }),
      documentFormat(document),
    )
    return table ? [table] : []
  })
  if (!rows.length && !rowsTables.length) return null
  const locked = markups.some((markup) => markup.locked)
  return {
    target,
    scope,
    locked,
    format: documentFormat(document),
    context,
    rows,
    ...(rowsTables.length ? { rowsTables } : {}),
    ...(markups.length === 1 && 'volumeNote' in markups[0] && markups[0].volumeNote
      ? { volumeNote: markups[0].volumeNote }
      : {}),
    place: placeOf(document, target, markups),
    parent:
      target.kind === 'items'
        ? 'count'
        : target.kind === 'edges'
          ? 'object'
          : target.kind === 'segments'
            ? 'Linear'
            : null,
    notes:
      target.kind === 'markups'
        ? settable.flatMap((field) =>
            [
              ownItemsNote(countItemsHoldingField(markups, field.id), field.name),
              ownSegmentsNote(linearSegmentsHoldingField(markups, field.id), field.name),
            ].flatMap((note) => note ?? []),
          )
        : [],
    linearsWithSegments:
      target.kind === 'markups'
        ? markups.flatMap((markup) =>
            markup.kind === 'measure-polylength' && hasLinearSegments(markup.geometry.points)
              ? [markup.id]
              : [],
          )
        : [],
    chain: (row, actions = {}) =>
      chainOfRow(document, target, markups, readings, scope, locked, row, actions),
  }
}

/** The targets one revision keeps; a revision is asked about one selection, or a few while picking. */
const ROWS_KEPT_PER_REVISION = 16
const rowsPerRecords = new WeakMap<
  object,
  { pages: object; grids: number; byTarget: Map<string, PdfFieldRows | null> }
>()

/**
 * The rows of `target` (F19), built once per selection and revision: the Inspector, the bar, the
 * card and Copy each ask, up to four times a commit. Kept per frozen `records` with `pages` and the
 * page grids (which round what a measure reads) compared, so any commit builds anew. A document
 * that is not frozen is built each time. The answer is shared: nothing may write to it.
 */
export function fieldRowsOf(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  target: PdfFieldTarget,
): PdfFieldRows | null {
  const { records, pages } = document
  if (!Object.isFrozen(records) || !Object.isFrozen(records.markups) || !Object.isFrozen(pages))
    return buildFieldRows(document, target)
  const grids = pageGridsVersion()
  let held = rowsPerRecords.get(records)
  if (!held || held.pages !== pages || held.grids !== grids) {
    held = { pages, grids, byTarget: new Map() }
    rowsPerRecords.set(records, held)
  }
  const key = JSON.stringify(target)
  const found = held.byTarget.get(key)
  if (found !== undefined) return found
  const built = buildFieldRows(document, target)
  if (held.byTarget.size >= ROWS_KEPT_PER_REVISION) held.byTarget.clear()
  held.byTarget.set(key, built)
  return built
}

/**
 * The rows of the holes fields of one area, one row per field, in list order: over `picked`
 * (`PaperHole.loop`s of this area, others left out), or with none picked every hole, seam notches
 * too, Mixed where they differ. Each write is `setHoleFieldValuesMutation` on those holes, Reset
 * back to what they inherit. Null for any other markup, an area with no holes, or no holes field
 * reaching its family (HF1).
 */
export function holeFieldRowsOf(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markup: PdfMarkup,
  picked: readonly number[] = [],
): PdfFieldRows | null {
  if (markup.kind !== 'measure-area') return null
  const holes = regionHoles(markup.geometry)
  const fields = holeFieldsOf(document, markup)
  if (!holes.length || !fields.length) return null
  const all = holes.map((hole) => hole.loop)
  const asked = picked.filter((loop) => all.includes(loop))
  const loops = asked.length ? asked : all
  const holeTarget: PdfHoleFieldTarget = { markupId: markup.id, loops }
  const target: PdfRowsTarget = { kind: 'holes', ...holeTarget }
  const scope: PdfFieldRowsScope = loops.length > 1 ? 'holes' : 'hole'
  const context = fieldContextOf(document, [markup], 'holes')
  const readings = loops.map(
    (loop): PdfFieldReading => ({
      markup,
      part: { hole: { loop } },
      values: holeFieldValues(document, markup, loop),
    }),
  )
  const rows = fields.flatMap((field) => {
    const basis = defaultBasis(document, field, [markup])
    const row = valueRow(document, field, 'choice', target, scope, context, readings, basis)
    return row ? [row] : []
  })
  if (!rows.length) return null
  const number = (loop: number) => all.indexOf(loop) + 1
  const which = asked.length
    ? `${asked.length === 1 ? 'Hole' : 'Holes'} ${asked.map(number).join(', ')}`
    : `Every hole of the area (${all.length})`
  const { condition, family } = conditionNames(document, markup)
  return {
    target: { kind: 'markups', ids: [markup.id] },
    holes: holeTarget,
    scope,
    locked: markup.locked,
    format: documentFormat(document),
    context,
    rows,
    place: `${which} · ${family ? `${condition} · ${family}` : condition}`,
    parent: null,
    notes: [asked.length ? which : `${which}; click a hole's corner to pick one.`],
    linearsWithSegments: [],
    chain: (row, actions = {}) =>
      chainOfRow(document, target, [markup], readings, scope, markup.locked, row, actions),
  }
}

/**
 * The rows the drawing decides blank, while Edit sketch's sketch is invalid: the measures and a
 * formula's result (F4). A value typed by hand, at any level, keeps showing.
 */
export function blankDrawnFieldRows(rows: PdfFieldRows): PdfFieldRows {
  return {
    ...rows,
    unblanked: rows,
    rows: rows.rows.map((row) => {
      if (row.group !== 'measure' && !(row.calculated && row.own === 'none')) return row
      const { note: _note, error: _error, mixedValues: _mixedValues, ...kept } = row
      return { ...kept, text: '', mixedBy: null, state: { value: null, mixed: false } }
    }),
  }
}

/** The rows of `markups` with their picked items and edges (`fieldRowsTarget`); null: none. */
export function fieldRowsForSelection(
  document: Pick<PdfDocument, 'records' | 'pages'>,
  markups: readonly PdfMarkup[],
  countPoints: readonly number[] | null = null,
  edges: readonly PdfEdgeRef[] | null = null,
): PdfFieldRows | null {
  const target = fieldRowsTarget(markups, countPoints, edges)
  return target ? fieldRowsOf(document, target) : null
}

/** Real lengths without a scale: feet and inches to 1/16″ (as the Inspector's other rows). */
const REAL_LENGTH: DisplayPreferences = { displayUnits: 'imperial', imperialDenominator: 16 }

/** The units the rows' lengths are typed and shown in: the first object's scale, else REAL_LENGTH. */
export function fieldRowsLength(
  document: Pick<PdfDocument, 'records'>,
  rows: Pick<PdfFieldRows, 'target'>,
): DisplayPreferences {
  const markup = fieldTargetMarkups(document, rows.target).find(isMeasurementMarkup)
  const scale = markup ? measurementScale(document, markup) : null
  return scale ? measureLengthFormat(scale.format) : REAL_LENGTH
}

// ── Writes ──────────────────────────────────────────────────────────────────────────────────

/** Sets field `fieldId` on the rows' target; null: Reset, one level down (F5). One undo step. */
export const fieldRowWriteMutation = (
  rows: Pick<PdfFieldRows, 'target' | 'holes'>,
  fieldId: string,
  value: PdfFieldValue | null,
): HistoryMutation<PdfDocument> =>
  rows.holes
    ? setHoleFieldValuesMutation(rows.holes, { [fieldId]: value })
    : setFieldValueMutation(rows.target, fieldId, value)

/** Reset of one row: removes what the target holds at its level. One undo step. */
export const fieldRowResetMutation = (
  rows: Pick<PdfFieldRows, 'target' | 'holes'>,
  fieldId: string,
): HistoryMutation<PdfDocument> => fieldRowWriteMutation(rows, fieldId, null)

/** The rows "Reset all" clears: those any reading holds at the target's level. */
export const fieldRowsOwned = (rows: Pick<PdfFieldRows, 'rows'>): PdfFieldRow[] =>
  rows.rows.filter((row) => row.group !== 'measure' && !row.readOnly && row.own !== 'none')

/**
 * Reset all (the Fields card's footer): every value the target holds at its level, back to its
 * parent (the count, the object) in one undo step; null when it holds none.
 */
export function fieldRowsResetAllMutation(
  rows: Pick<PdfFieldRows, 'target' | 'rows'>,
): HistoryMutation<PdfDocument> | null {
  const owned = fieldRowsOwned(rows)
  if (!owned.length) return null
  return setFieldValuesMutation(
    rows.target,
    Object.fromEntries(owned.map((row) => [row.field.id, null])),
  )
}

/** Reset all to Linear: what the segments of the rows' Linears hold, gone. One undo step. */
export const fieldRowsResetSegmentsMutation = (
  rows: Pick<PdfFieldRows, 'linearsWithSegments'>,
): HistoryMutation<PdfDocument> => resetLinearSegmentsMutation(rows.linearsWithSegments)

/**
 * The value a choice row writes when `name` is picked: the name; on a field with several values
 * (F11), the chosen ones with `name` added (`on`) or taken off.
 */
export function choiceRowValue(row: PdfFieldRow, name: string, on = true): PdfFieldValue {
  if (!row.field.several) return name
  const key = name.trim().toLowerCase()
  const held = row.chosen
    .filter((chosen) => chosen.on === 'all')
    .map((chosen) => chosen.name)
    .filter((each) => each.trim().toLowerCase() !== key)
  return on ? [...held, name] : held
}

/**
 * Create (a choice row's picker): adds choice `name` to the field (F16: no Used by of its own) and
 * gives it to the target, in one undo step.
 */
export function fieldRowCreateChoiceMutation(
  rows: Pick<PdfFieldRows, 'target' | 'holes'>,
  row: PdfFieldRow,
  name: string,
): HistoryMutation<PdfDocument> {
  const value = choiceRowValue(row, name.trim())
  return (candidate, base) => {
    addFieldChoiceMutation(row.field.id, name.trim())(candidate, base)
    fieldRowWriteMutation(rows, row.field.id, value)(candidate, base)
  }
}
